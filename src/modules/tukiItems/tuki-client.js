const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const {
    ROOT_DIR,
    TUKI_SHEET_ID,
    TUKI_SHEET_NAME,
    TUKI_SHEET_FILE,
} = require('../../config/env');
const { withRetry } = require('../../core/retry');
const { graphqlRequest } = require('../../services/wp-graphql');

const TUKI_ITEM_NODE_FRAGMENT = `
  fragment TukiItemNodeFields on TukiItem {
    id
    databaseId
    title
    slug
    status
    fitgearTukiItemMeta {
      info {
        maHang
        nhomHang
        dvt
        tenMatHang
        giaBan
        tonKho
        tonDemo
        isDemoCode
        lastSyncedAt
        ghiChuKho
      }
      link {
        linkStatus
        legacyProductId
        legacyColorId
        legacySizeId
        ghiChu
      }
      shopee1 {
        itemId
        variationId
        tonKho
        tenSanPham
        thongTinPhanLoai
        giaBan
      }
      tiktok {
        productId
        skuId
        tonKho
        tenSanPham
        thongTinPhanLoai
        giaBan
      }
    }
  }
`;

const GET_TUKI_ITEMS_PAGE_QUERY = `
  ${TUKI_ITEM_NODE_FRAGMENT}
  query GetTukiItemsPage($first: Int!, $after: String) {
    tukiItems(first: $first, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ...TukiItemNodeFields
      }
    }
  }
`;

const GET_TUKI_ITEM_BY_MA_HANG_QUERY = `
  ${TUKI_ITEM_NODE_FRAGMENT}
  query GetTukiItemByMaHang($maHang: ID!) {
    tukiItem(id: $maHang, idType: MA_HANG) {
      ...TukiItemNodeFields
    }
  }
`;

const GET_TUKI_ITEMS_BY_MA_HANGS_QUERY = `
  ${TUKI_ITEM_NODE_FRAGMENT}
  query GetTukiItemsByMaHangs($first: Int!, $maHangs: [String]!) {
    tukiItems(
      first: $first
      where: { fitgearTukiItemMeta: { maHang: $maHangs } }
    ) {
      nodes {
        ...TukiItemNodeFields
      }
    }
  }
`;

const GET_TUKI_ITEMS_SUMMARY_BY_MA_HANGS_QUERY = `
  query GetTukiItemsSummaryByMaHangs($first: Int!, $maHangs: [String]!) {
    tukiItems(
      first: $first
      where: { fitgearTukiItemMeta: { maHang: $maHangs } }
    ) {
      nodes {
        id
        databaseId
        title
        slug
        status
        fitgearTukiItemMeta {
          info {
            maHang
          }
        }
      }
    }
  }
`;

const CREATE_TUKI_ITEM_MUTATION = `
  mutation CreateTukiItem($input: CreateTukiItemInput!) {
    createTukiItem(input: $input) {
      tukiItem {
        id
        databaseId
        title
        slug
        status
        fitgearTukiItemMeta {
          info {
            maHang
            nhomHang
            tonKho
            tonDemo
          }
          link {
            linkStatus
          }
        }
      }
    }
  }
`;

const UPDATE_TUKI_ITEM_MUTATION = `
  mutation UpdateTukiItem($input: UpdateTukiItemInput!) {
    updateTukiItem(input: $input) {
      tukiItem {
        id
        databaseId
        title
        slug
        status
        fitgearTukiItemMeta {
          info {
            maHang
            nhomHang
            tonKho
            tonDemo
          }
          link {
            linkStatus
          }
        }
      }
    }
  }
`;

function extractSpreadsheetId(rawIdOrUrl = '') {
    const clean = String(rawIdOrUrl || '').trim();
    if (!clean) return '';

    const urlMatch = clean.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/i);
    if (urlMatch && urlMatch[1]) {
        return urlMatch[1];
    }
    return clean;
}

function resolveLocalSheetPath(rawFilePath = '') {
    const clean = String(rawFilePath || '').trim();
    if (!clean) return '';
    return path.isAbsolute(clean) ? clean : path.resolve(ROOT_DIR, clean);
}

function isUncertainCreateTimeoutError(err) {
    const message = String(err?.message || err || '');
    const code = String(err?.code || err?.cause?.code || '');
    const combined = `${code} ${message}`;

    return (
        /\b(?:502|503|504)\b/i.test(combined) ||
        /gateway\s*time-?out|bad\s*gateway|service\s*unavailable/i.test(combined) ||
        /ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|UND_ERR_CONNECT_TIMEOUT/i.test(
            combined
        ) ||
        /socket\s*hang\s*up|fetch\s*failed|network\s*error|timeout|aborted/i.test(combined) ||
        /đã tồn tại trên hệ thống/i.test(combined)
    );
}

async function loadTukiWorkbook({ sheetId = TUKI_SHEET_ID, sheetFile = TUKI_SHEET_FILE, logger = null } = {}) {
    const resolvedLocalFile = resolveLocalSheetPath(sheetFile);
    if (resolvedLocalFile) {
        if (!fs.existsSync(resolvedLocalFile)) {
            throw new Error(`Không tìm thấy file Excel Tuki tại đường dẫn: ${resolvedLocalFile}`);
        }
        logger?.dim?.(`Đọc file Excel nội bộ: ${resolvedLocalFile}`);
        const workbook = XLSX.readFile(resolvedLocalFile, {
            cellText: true,
            cellDates: false,
        });
        return {
            workbook,
            sourceType: 'local-file',
            sourceLocation: resolvedLocalFile,
        };
    }

    const spreadsheetId = extractSpreadsheetId(sheetId);
    if (!spreadsheetId) {
        throw new Error(
            'Thiếu cấu hình nguồn dữ liệu Tuki. Hãy thiết lập TUKI_SHEET_ID hoặc TUKI_SHEET_FILE trong file .env'
        );
    }

    const exportUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/export?format=xlsx`;
    logger?.dim?.(`Tải Google Sheet: ${exportUrl}`);

    const buffer = await withRetry(
        async () => {
            const res = await fetch(exportUrl, {
                method: 'GET',
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) fitgear-manage/1.0',
                    Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*',
                },
                redirect: 'follow',
                signal: AbortSignal.timeout(45000),
            });

            if (!res.ok) {
                const err = new Error(
                    `Không thể tải Google Sheet (HTTP ${res.status}). Kiểm tra quyền chia sẻ (Anyone with the link - Viewer) hoặc TUKI_SHEET_ID.`
                );
                if (res.status === 401 || res.status === 403 || res.status === 404) {
                    err.nonRetryable = true;
                }
                throw err;
            }

            const contentType = String(res.headers.get('content-type') || '').toLowerCase();
            const arrayBuf = await res.arrayBuffer();
            const buf = Buffer.from(arrayBuf);

            if (contentType.includes('text/html') || buf.subarray(0, 15).toString('utf8').toLowerCase().includes('<!doctype html')) {
                const err = new Error(
                    'Google Sheets trả về trang HTML đăng nhập thay vì file XLSX. Hãy mở quyền chia sẻ "Bất kỳ ai có đường liên kết đều có thể xem".'
                );
                err.nonRetryable = true;
                throw err;
            }

            return buf;
        },
        {
            logger,
            label: `DownloadTukiSheet(${spreadsheetId})`,
        }
    );

    const workbook = XLSX.read(buffer, {
        type: 'buffer',
        cellText: true,
        cellDates: false,
    });

    return {
        workbook,
        sourceType: 'google-sheets',
        sourceLocation: exportUrl,
    };
}

async function fetchTukiSheetRows({
                                      sheetId = TUKI_SHEET_ID,
                                      sheetName = TUKI_SHEET_NAME,
                                      sheetFile = TUKI_SHEET_FILE,
                                      logger = null,
                                  } = {}) {
    const targetSheetName = String(sheetName || TUKI_SHEET_NAME || 'TONGHOP').trim();
    const { workbook, sourceType, sourceLocation } = await loadTukiWorkbook({
        sheetId,
        sheetFile,
        logger,
    });

    const availableSheets = Array.isArray(workbook.SheetNames) ? workbook.SheetNames : [];
    const matchedName =
        availableSheets.find((name) => name === targetSheetName) ||
        availableSheets.find((name) => name.trim().toLowerCase() === targetSheetName.toLowerCase());

    if (!matchedName) {
        throw new Error(
            `Không tìm thấy tab sheet "${targetSheetName}". Các tab hiện có trong file: [${availableSheets.join(', ')}]`
        );
    }

    const worksheet = workbook.Sheets[matchedName];
    const matrix = XLSX.utils.sheet_to_json(worksheet, {
        header: 1,
        raw: false,
        defval: '',
        blankrows: false,
    });

    const headers = {
        groupRow: Array.isArray(matrix[0]) ? matrix[0].slice(0, 22).map((v) => String(v ?? '').trim()) : [],
        columnRow: Array.isArray(matrix[1]) ? matrix[1].slice(0, 22).map((v) => String(v ?? '').trim()) : [],
    };

    const dataRows = [];
    for (let idx = 2; idx < matrix.length; idx += 1) {
        const rawCells = Array.isArray(matrix[idx]) ? matrix[idx] : [];
        const cells = Array.from({ length: 22 }, (_, colIdx) => String(rawCells[colIdx] ?? '').trim());
        const hasAnyContent = cells.some((val) => val !== '');
        if (!hasAnyContent) {
            continue;
        }
        dataRows.push({
            rowNumber: idx + 1,
            cells,
        });
    }

    return {
        sourceType,
        sourceLocation,
        sheetName: matchedName,
        headers,
        totalRawRows: Math.max(0, matrix.length - 2),
        rows: dataRows,
    };
}

async function fetchWpTukiItemsPage({ first = 100, after = null, logger = null } = {}) {
    let currentFirst = Math.max(1, Number(first) || 100);

    while (true) {
        try {
            const data = await graphqlRequest(
                GET_TUKI_ITEMS_PAGE_QUERY,
                { first: currentFirst, after },
                {
                    logger,
                    label: `FetchWpTukiItemsPage(first=${currentFirst})`,
                    maxAttempts: currentFirst > 20 ? 1 : 3,
                }
            );

            return (
                data?.tukiItems || {
                    nodes: [],
                    pageInfo: { hasNextPage: false, endCursor: null },
                }
            );
        } catch (err) {
            const isGatewayOrTimeout = /HTTP 502|HTTP 504|timeout|ECONNRESET|socket hang up/i.test(
                String(err?.message || '')
            );
            if (isGatewayOrTimeout && currentFirst > 10) {
                const nextFirst = Math.max(10, Math.floor(currentFirst / 2));
                logger?.warn?.(
                    `Trang tukiItems quá nặng (first=${currentFirst}), tự động giảm xuống first=${nextFirst} và thử lại...`
                );
                currentFirst = nextFirst;
                continue;
            }
            throw err;
        }
    }
}

async function fetchWpTukiItemByMaHang(maHang, { logger = null } = {}) {
    const cleanCode = String(maHang || '').trim();
    if (!cleanCode) return null;

    try {
        const data = await graphqlRequest(
            GET_TUKI_ITEM_BY_MA_HANG_QUERY,
            { maHang: cleanCode },
            { logger, label: `FetchWpTukiItemByMaHang(${cleanCode})`, timeoutMs: 45000 }
        );
        return data?.tukiItem || null;
    } catch (err) {
        if (/no tukiitem was found|not found|không tìm thấy/i.test(String(err?.message || ''))) {
            return null;
        }
        throw err;
    }
}

async function fetchWpTukiItemsByMaHangs(maHangs = [], { batchSize = 40, logger = null } = {}) {
    const uniqueCodes = [...new Set(maHangs.map((c) => String(c || '').trim()).filter(Boolean))];
    if (uniqueCodes.length === 0) return [];

    const safeBatchSize = Math.max(1, Math.min(Number(batchSize) || 40, 50));

    async function fetchChunkWithAdaptiveSplit(chunk) {
        if (chunk.length === 0) return [];

        const first = Math.max(chunk.length * 2, 40);
        try {
            const data = await graphqlRequest(
                GET_TUKI_ITEMS_BY_MA_HANGS_QUERY,
                { first, maHangs: chunk },
                {
                    logger,
                    label: `FetchWpTukiItemsByMaHangs(batch=${chunk.length})`,
                    timeoutMs: 45000,
                    retries: chunk.length > 1 ? 0 : 1,
                }
            );
            return Array.isArray(data?.tukiItems?.nodes) ? data.tukiItems.nodes : [];
        } catch (err) {
            const isGatewayOrTimeout = /\b(?:502|503|504)\b|timeout|aborted|socket\s*hang\s*up/i.test(
                String(err?.message || '')
            );

            if (isGatewayOrTimeout && chunk.length > 1) {
                const mid = Math.ceil(chunk.length / 2);
                logger?.warn?.(
                    `Batch ${chunk.length} mã Tuki gây quá tải PHP-FPM -> tự động chia nhỏ thành ${mid} + ${chunk.length - mid}...`
                );
                const leftNodes = await fetchChunkWithAdaptiveSplit(chunk.slice(0, mid));
                const rightNodes = await fetchChunkWithAdaptiveSplit(chunk.slice(mid));
                return [...leftNodes, ...rightNodes];
            }

            if (chunk.length === 1) {
                logger?.warn?.(
                    `Truy vấn batch 1 mã (${chunk[0]}) lỗi -> chuyển sang truy vấn đơn lẻ MA_HANG...`
                );
                const singleNode = await fetchWpTukiItemByMaHang(chunk[0], { logger });
                return singleNode ? [singleNode] : [];
            }

            throw err;
        }
    }

    const allNodes = [];
    for (let i = 0; i < uniqueCodes.length; i += safeBatchSize) {
        const batch = uniqueCodes.slice(i, i + safeBatchSize);
        const nodes = await fetchChunkWithAdaptiveSplit(batch);
        allNodes.push(...nodes);
    }

    return allNodes;
}

async function fetchWpTukiItemsSummaryByMaHangs(
    maHangs = [],
    { batchSize = 50, logger = null } = {}
) {
    const uniqueCodes = [...new Set(maHangs.map((c) => String(c || '').trim()).filter(Boolean))];
    if (uniqueCodes.length === 0) return [];

    const allNodes = [];
    for (let i = 0; i < uniqueCodes.length; i += batchSize) {
        const batch = uniqueCodes.slice(i, i + batchSize);
        const first = Math.max(batch.length * 2, 50);
        const data = await graphqlRequest(
            GET_TUKI_ITEMS_SUMMARY_BY_MA_HANGS_QUERY,
            { first, maHangs: batch },
            {
                logger,
                label: `FetchWpTukiItemsSummaryByMaHangs(batch=${batch.length})`,
                timeoutMs: 45000,
            }
        );
        const nodes = Array.isArray(data?.tukiItems?.nodes) ? data.tukiItems.nodes : [];
        allNodes.push(...nodes);
    }

    return allNodes;
}

async function createWpTukiItem(input, { logger = null, timeoutMs = 120000 } = {}) {
    const maHang = input?.fitgearTukiItemMeta?.info?.maHang || '';
    const label = `CreateTukiItem(${maHang}: ${input?.title || ''})`;

    try {
        const data = await graphqlRequest(
            CREATE_TUKI_ITEM_MUTATION,
            { input },
            {
                logger,
                label,
                timeoutMs,
                maxAttempts: 1,
                retries: 0,
                retryAttempts: 0,
            }
        );
        return data?.createTukiItem?.tukiItem || null;
    } catch (err) {
        if (isUncertainCreateTimeoutError(err)) {
            err.isDeferredCreateCandidate = true;
        }
        throw err;
    }
}

async function updateWpTukiItem(input, { logger = null, timeoutMs = 120000 } = {}) {
    const maHang = input?.fitgearTukiItemMeta?.info?.maHang || '';
    const targetId = input?.id || '';
    const label = `UpdateTukiItem(${maHang} -> WP ${targetId}: ${input?.title || ''})`;

    const data = await graphqlRequest(
        UPDATE_TUKI_ITEM_MUTATION,
        { input },
        {
            logger,
            label,
            timeoutMs,
            maxAttempts: 1,
            retries: 0,
            retryAttempts: 0,
        }
    );
    return data?.updateTukiItem?.tukiItem || null;
}

module.exports = {
    GET_TUKI_ITEMS_PAGE_QUERY,
    GET_TUKI_ITEM_BY_MA_HANG_QUERY,
    GET_TUKI_ITEMS_BY_MA_HANGS_QUERY,
    GET_TUKI_ITEMS_SUMMARY_BY_MA_HANGS_QUERY,
    CREATE_TUKI_ITEM_MUTATION,
    UPDATE_TUKI_ITEM_MUTATION,
    extractSpreadsheetId,
    resolveLocalSheetPath,
    isUncertainCreateTimeoutError,
    fetchTukiSheetRows,
    fetchWpTukiItemsPage,
    fetchWpTukiItemByMaHang,
    fetchWpTukiItemsByMaHangs,
    fetchWpTukiItemsSummaryByMaHangs,
    createWpTukiItem,
    updateWpTukiItem,
};