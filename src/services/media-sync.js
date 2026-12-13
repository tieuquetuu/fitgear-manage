const path = require('path');
const {
    LEGACY_BASE_URL,
    WP_BASE_URL,
    WP_GRAPHQL_TOKEN,
    WP_GRAPHQL_USERNAME,
    WP_GRAPHQL_PASSWORD,
    WP_APP_PASSWORD,
    SHARED_FILES,
} = require('../config/env');
const { readJsonSafe, writeJsonAtomic, decodeHtmlEntities, cleanLegacyEditorHtml } = require('../core/transform');
const { ensureLegacySession } = require('./legacy-http');

function buildWpRestAuthHeader() {
    if (WP_GRAPHQL_TOKEN) return `Bearer ${WP_GRAPHQL_TOKEN.trim()}`;
    const pass = WP_APP_PASSWORD || WP_GRAPHQL_PASSWORD || '';
    if (WP_GRAPHQL_USERNAME && pass) {
        return `Basic ${Buffer.from(`${WP_GRAPHQL_USERNAME}:${pass}`).toString('base64')}`;
    }
    return '';
}

function normalizeLegacyUrl(rawUrl) {
    let url = String(rawUrl || '').trim();
    if (!url) return '';
    if (url.startsWith('//')) url = `https:${url}`;
    else if (url.startsWith('/')) url = `${LEGACY_BASE_URL}${url}`;
    return url;
}

function isLegacyImageUrl(url) {
    const normalized = normalizeLegacyUrl(url);
    if (!normalized.startsWith(LEGACY_BASE_URL)) return false;
    return /\.(jpe?g|png|gif|webp|svg|bmp)(\?.*)?$/i.test(normalized);
}

function isLegacySiteHref(rawHref) {
    const trimmed = String(rawHref || '').trim();
    if (!trimmed) return false;
    if (/^(#|mailto:|tel:|javascript:)/i.test(trimmed)) return false;
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;

    const normalized = normalizeLegacyUrl(trimmed);
    return normalized.startsWith(LEGACY_BASE_URL);
}

async function downloadAndUploadToWpMedia(imageUrl, mediaCache, logger = null) {
    const fullUrl = normalizeLegacyUrl(imageUrl);
    if (!fullUrl) return imageUrl;

    if (mediaCache[fullUrl]?.wpUrl) {
        return mediaCache[fullUrl].wpUrl;
    }

    const cookieHeader = await ensureLegacySession({ forceRefresh: false, logger });

    const imgRes = await fetch(fullUrl, {
        method: 'GET',
        headers: {
            Cookie: cookieHeader,
            Referer: `${LEGACY_BASE_URL}/`,
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        signal: AbortSignal.timeout(25000),
    });

    if (!imgRes.ok) {
        throw new Error(`Không tải được ảnh ${fullUrl} (HTTP ${imgRes.status})`);
    }

    const buffer = Buffer.from(await imgRes.arrayBuffer());
    const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
    const rawFilename = path.basename(new URL(fullUrl).pathname) || `image-${Date.now()}.jpg`;
    const safeFilename = rawFilename.replace(/[^a-zA-Z0-9._-]/g, '-');

    const wpMediaUrl = `${WP_BASE_URL}/wp-json/wp/v2/media`;
    const uploadRes = await fetch(wpMediaUrl, {
        method: 'POST',
        headers: {
            Authorization: buildWpRestAuthHeader(),
            'Content-Type': contentType,
            'Content-Disposition': `attachment; filename="${safeFilename}"`,
        },
        body: buffer,
        signal: AbortSignal.timeout(30000),
    });

    const uploadText = await uploadRes.text();
    if (!uploadRes.ok) {
        throw new Error(`Upload WP Media thất bại (${uploadRes.status}): ${uploadText.slice(0, 200)}`);
    }

    const mediaJson = JSON.parse(uploadText);
    const newSourceUrl = mediaJson?.source_url;
    if (!newSourceUrl) {
        throw new Error(`WP Media không trả về source_url cho ${safeFilename}`);
    }

    mediaCache[fullUrl] = {
        wpMediaId: mediaJson.id,
        wpUrl: newSourceUrl,
        syncedAt: new Date().toISOString(),
    };
    writeJsonAtomic(SHARED_FILES.MEDIA_CHECKPOINT, mediaCache);

    return newSourceUrl;
}

async function rewriteDescriptionHtml(
    html = '',
    { dryRun = false, stripLegacyAnchors = false, logger = null } = {}
) {
    const cleaned = cleanLegacyEditorHtml(html);
    if (!cleaned) return '';

    let processedHtml = decodeHtmlEntities(cleaned);
    const mediaCache = readJsonSafe(SHARED_FILES.MEDIA_CHECKPOINT, {});

    if (stripLegacyAnchors) {
        processedHtml = processedHtml.replace(
            /<a\b([^>]*?)>([\s\S]*?)<\/a>/gi,
            (fullTag, attrs, innerHtml) => {
                const hrefMatch = attrs.match(/\bhref\s*=\s*(["'])(.*?)\1/i);
                const hrefVal = hrefMatch ? hrefMatch[2] : '';
                if (isLegacySiteHref(hrefVal)) {
                    return innerHtml;
                }
                return fullTag;
            }
        );
    }

    const attrRegex = /\b(src|href)\s*=\s*(["'])(.*?)\2/gi;
    const matches = [...processedHtml.matchAll(attrRegex)];

    const imageUrlsToMigrate = new Set();
    for (const m of matches) {
        const url = m[3];
        if (isLegacyImageUrl(url)) {
            imageUrlsToMigrate.add(url);
        }
    }

    const replacementMap = new Map();
    for (const rawUrl of imageUrlsToMigrate) {
        if (dryRun) {
            const cached = mediaCache[normalizeLegacyUrl(rawUrl)]?.wpUrl;
            replacementMap.set(rawUrl, cached || `[DRY-RUN-MEDIA]/${path.basename(rawUrl)}`);
            continue;
        }

        try {
            const wpUrl = await downloadAndUploadToWpMedia(rawUrl, mediaCache, logger);
            replacementMap.set(rawUrl, wpUrl);
        } catch (err) {
            if (logger) {
                logger.warn(`Bỏ qua ảnh nội dung ${rawUrl}: ${err.message}`);
            }
        }
    }

    processedHtml = processedHtml.replace(attrRegex, (full, attr, quote, rawUrl) => {
        if (replacementMap.has(rawUrl)) {
            return `${attr}=${quote}${replacementMap.get(rawUrl)}${quote}`;
        }

        const normalized = normalizeLegacyUrl(rawUrl);
        if (
            !stripLegacyAnchors &&
            attr.toLowerCase() === 'href' &&
            normalized.startsWith(LEGACY_BASE_URL) &&
            !isLegacyImageUrl(normalized)
        ) {
            const relativePath = normalized.slice(LEGACY_BASE_URL.length) || '/';
            return `${attr}=${quote}${relativePath}${quote}`;
        }

        return full;
    });

    return processedHtml;
}

module.exports = {
    downloadAndUploadToWpMedia,
    rewriteDescriptionHtml,
};