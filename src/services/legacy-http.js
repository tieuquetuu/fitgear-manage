const fs = require('fs');
const path = require('path');
const {
    LEGACY_BASE_URL,
    LEGACY_LOGIN_URL,
    LEGACY_ENDPOINTS,
    LEGACY_CREDENTIALS,
    COOKIE_CACHE_FILE,
    LEGACY_ROOT_COOKIE_FILE,
} = require('../config/env');
const { ensureDir } = require('../core/transform');
const { withRetry, sleep } = require('../core/retry');

const DEFAULT_HEADERS = {
    Accept: 'application/json, text/javascript, */*; q=0.01',
    'X-Requested-With': 'XMLHttpRequest',
    Origin: LEGACY_BASE_URL,
    Referer: `${LEGACY_BASE_URL}/admincp`,
    'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

let activeCookieHeader = '';

function parseSetCookieHeaders(res) {
    const rawList =
        typeof res.headers.getSetCookie === 'function'
            ? res.headers.getSetCookie()
            : res.headers.get('set-cookie')
                ? [res.headers.get('set-cookie')]
                : [];

    const jar = {};
    for (const raw of rawList) {
        if (!raw) continue;
        const firstPart = raw.split(';')[0].trim();
        const eqIdx = firstPart.indexOf('=');
        if (eqIdx > 0) {
            const name = firstPart.slice(0, eqIdx).trim();
            const value = firstPart.slice(eqIdx + 1).trim();
            if (value && value !== 'deleted') {
                jar[name] = value;
            }
        }
    }
    return jar;
}

function buildCookieHeader(cookiesObj = {}) {
    return Object.entries(cookiesObj)
        .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
}

function loadSavedCookies() {
    const candidateFiles = [COOKIE_CACHE_FILE, LEGACY_ROOT_COOKIE_FILE];
    for (const filePath of candidateFiles) {
        if (!fs.existsSync(filePath)) continue;
        try {
            const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            if (parsed && typeof parsed.cookies === 'object' && Object.keys(parsed.cookies).length > 0) {
                return parsed;
            }
        } catch (_) {}
    }
    return null;
}

function saveCookies(cookiesObj) {
    ensureDir(path.dirname(COOKIE_CACHE_FILE));
    const payload = {
        updatedAt: new Date().toISOString(),
        loginUrl: LEGACY_LOGIN_URL,
        cookies: cookiesObj,
    };
    fs.writeFileSync(COOKIE_CACHE_FILE, JSON.stringify(payload, null, 2), 'utf8');
    return payload;
}

async function isSessionAlive(cookiesObj) {
    const header = buildCookieHeader(cookiesObj);
    if (!header) return false;
    try {
        const res = await fetch(LEGACY_ENDPOINTS.GET_SIZE, {
            method: 'POST',
            headers: {
                ...DEFAULT_HEADERS,
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                Cookie: header,
            },
            body: 'id=0',
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return false;
        const json = JSON.parse(await res.text());
        return Array.isArray(json?.rows);
    } catch (_) {
        return false;
    }
}

async function loginLegacy(logger = null) {
    const { username, password } = LEGACY_CREDENTIALS;
    if (!username || !password) {
        throw new Error('Thiếu LEGACY_USERNAME hoặc LEGACY_PASSWORD trong file .env');
    }

    if (logger) {
        logger.auth(`Đang đăng nhập web cũ: POST ${LEGACY_LOGIN_URL} (user: ${username})...`);
    }

    const body = new URLSearchParams({ username, password });
    const res = await fetch(LEGACY_LOGIN_URL, {
        method: 'POST',
        headers: {
            ...DEFAULT_HEADERS,
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        },
        body: body.toString(),
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
    });

    const cookies = parseSetCookieHeaders(res);
    const respText = await res.text();

    if (Object.keys(cookies).length === 0) {
        throw new Error(
            `Đăng nhập web cũ thất bại, không nhận được Set-Cookie (HTTP ${res.status}): ${respText.slice(0, 200)}`
        );
    }

    saveCookies(cookies);
    activeCookieHeader = buildCookieHeader(cookies);
    if (logger) {
        logger.auth(`Đăng nhập thành công -> đã lưu cookie tại cache/${path.basename(COOKIE_CACHE_FILE)}`);
    }
    return activeCookieHeader;
}

async function ensureLegacySession({ forceRefresh = false, logger = null } = {}) {
    if (!forceRefresh) {
        if (activeCookieHeader) {
            return activeCookieHeader;
        }
        const saved = loadSavedCookies();
        if (saved?.cookies) {
            const alive = await isSessionAlive(saved.cookies);
            if (alive) {
                activeCookieHeader = buildCookieHeader(saved.cookies);
                if (logger) {
                    logger.auth(`Tái sử dụng session cookie local (cache/${path.basename(COOKIE_CACHE_FILE)})`);
                }
                return activeCookieHeader;
            }
            if (logger) {
                logger.warn('Session cookie web cũ đã hết hạn, đang đăng nhập lại...');
            }
        }
    }

    return loginLegacy(logger);
}

async function postLegacyForm(url, formParams = {}, { logger = null, label = url } = {}) {
    if (!url) {
        throw new Error('Endpoint web cũ chưa được cấu hình.');
    }

    return withRetry(
        async () => {
            const cookieHeader = await ensureLegacySession({ forceRefresh: false, logger });
            const body = new URLSearchParams(formParams);

            const res = await fetch(url, {
                method: 'POST',
                headers: {
                    ...DEFAULT_HEADERS,
                    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                    Cookie: cookieHeader,
                },
                body: body.toString(),
                signal: AbortSignal.timeout(30000),
            });

            const text = await res.text();
            if (!res.ok) {
                throw new Error(`HTTP ${res.status} từ ${url}: ${text.slice(0, 200)}`);
            }

            let parsed = null;
            try {
                parsed = JSON.parse(text);
            } catch (_) {
                if (logger) {
                    logger.warn(`Phản hồi không phải JSON tại ${label} (có thể hết session) -> làm mới cookie...`);
                }
                await ensureLegacySession({ forceRefresh: true, logger });
                const err = new Error(`Session expired tại ${url}`);
                err.retryable = true;
                throw err;
            }

            return parsed;
        },
        { logger, label }
    );
}

async function fetchLegacyPaginatedRows(
    endpointUrl,
    {
        rowsPerPage = 1000,
        delayMs = 250,
        onlyId = '',
        limit = 0,
        logger = null,
        labelPrefix = 'LegacyFetch',
    } = {}
) {
    const firstPage = await postLegacyForm(
        endpointUrl,
        { page: '1', rows: String(rowsPerPage) },
        { logger, label: `${labelPrefix}(page=1, rows=${rowsPerPage})` }
    );

    const firstRows = Array.isArray(firstPage?.rows)
        ? firstPage.rows
        : Array.isArray(firstPage?.data)
            ? firstPage.data
            : Array.isArray(firstPage)
                ? firstPage
                : [];

    const total = Number(firstPage?.total || firstRows.length);
    const totalPages = Math.max(1, Math.ceil(total / rowsPerPage));

    const itemMap = new Map();
    for (const item of firstRows) {
        const key = String(item.id ?? item._old_id ?? itemMap.size).trim();
        itemMap.set(key, item);
    }

    if (logger) {
        logger.progress(
            `Trang 1/${totalPages}: nhận ${firstRows.length} dòng | Tổng hệ thống cũ: ${total}`
        );
    }

    for (let page = 2; page <= totalPages; page++) {
        if (onlyId && itemMap.has(onlyId)) {
            if (logger) logger.info(`Đã tìm thấy ID=${onlyId} ở trang trước, dừng tải thêm trang.`);
            break;
        }
        if (limit > 0 && itemMap.size >= limit && !onlyId) {
            if (logger) logger.info(`Đã đạt giới hạn --limit=${limit}, dừng tải thêm trang.`);
            break;
        }

        await sleep(delayMs);
        const pageData = await postLegacyForm(
            endpointUrl,
            { page: String(page), rows: String(rowsPerPage) },
            { logger, label: `${labelPrefix}(page=${page}, rows=${rowsPerPage})` }
        );

        const rows = Array.isArray(pageData?.rows)
            ? pageData.rows
            : Array.isArray(pageData?.data)
                ? pageData.data
                : [];

        for (const item of rows) {
            const key = String(item.id ?? item._old_id ?? itemMap.size).trim();
            itemMap.set(key, item);
        }

        if (logger) {
            logger.progress(
                `Trang ${page}/${totalPages}: nhận ${rows.length} dòng | Đã gom: ${itemMap.size}/${total}`
            );
        }

        if (rows.length === 0) break;
    }

    let results = Array.from(itemMap.values());
    if (onlyId) {
        results = results.filter((item) => String(item.id ?? item._old_id ?? '').trim() === onlyId);
    } else if (limit > 0) {
        results = results.slice(0, limit);
    }

    return results;
}

module.exports = {
    ensureLegacySession,
    postLegacyForm,
    fetchLegacyPaginatedRows,
};
