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
const { withRetry } = require('../core/retry');
const { ensureLegacySession } = require('./legacy-http');

const inFlightUploads = new Map();

function parseMediaIdInt(rawId) {
    const num = Number(String(rawId ?? '').trim());
    return Number.isInteger(num) && num > 0 ? num : null;
}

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

function findCachedMediaEntry(mediaCache, fullUrl) {
    if (!mediaCache || typeof mediaCache !== 'object') return null;

    if (parseMediaIdInt(mediaCache[fullUrl]?.wpMediaId) && mediaCache[fullUrl]?.wpUrl) {
        return mediaCache[fullUrl];
    }

    for (const entry of Object.values(mediaCache)) {
        if (entry && entry.wpUrl === fullUrl && parseMediaIdInt(entry.wpMediaId)) {
            return entry;
        }
    }

    return null;
}

async function ensureWpMediaAsset(imageUrl, mediaCache = null, logger = null) {
    const fullUrl = normalizeLegacyUrl(imageUrl);
    if (!fullUrl) {
        throw new Error('URL ảnh rỗng');
    }

    const cache = mediaCache || readJsonSafe(SHARED_FILES.MEDIA_CHECKPOINT, {});
    const cached = findCachedMediaEntry(cache, fullUrl);
    if (cached) {
        return {
            wpMediaId: parseMediaIdInt(cached.wpMediaId),
            wpUrl: cached.wpUrl,
            fromCache: true,
        };
    }

    if (inFlightUploads.has(fullUrl)) {
        return inFlightUploads.get(fullUrl);
    }

    const uploadPromise = (async () => {
        try {
            const cookieHeader = fullUrl.startsWith(LEGACY_BASE_URL)
                ? await ensureLegacySession({ forceRefresh: false, logger })
                : '';

            const result = await withRetry(
                async () => {
                    const downloadHeaders = {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    };
                    if (cookieHeader) {
                        downloadHeaders.Cookie = cookieHeader;
                        downloadHeaders.Referer = `${LEGACY_BASE_URL}/`;
                    }

                    const imgRes = await fetch(fullUrl, {
                        method: 'GET',
                        headers: downloadHeaders,
                        signal: AbortSignal.timeout(25000),
                    });

                    if (!imgRes.ok) {
                        const err = new Error(`Không tải được ảnh ${fullUrl} (HTTP ${imgRes.status})`);
                        if (imgRes.status === 404 || imgRes.status === 403 || imgRes.status === 410) {
                            err.nonRetryable = true;
                        }
                        throw err;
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
                    const mediaId = parseMediaIdInt(mediaJson?.id);
                    if (!newSourceUrl || !mediaId) {
                        throw new Error(`WP Media không trả về id/source_url hợp lệ cho ${safeFilename}`);
                    }

                    return { wpMediaId: mediaId, wpUrl: newSourceUrl };
                },
                {
                    logger,
                    label: `UploadMedia(${path.basename(fullUrl)})`,
                    maxRetries: 2,
                    baseDelayMs: 1000,
                }
            );

            cache[fullUrl] = {
                wpMediaId: result.wpMediaId,
                wpUrl: result.wpUrl,
                syncedAt: new Date().toISOString(),
            };
            writeJsonAtomic(SHARED_FILES.MEDIA_CHECKPOINT, cache);

            return {
                wpMediaId: result.wpMediaId,
                wpUrl: result.wpUrl,
                fromCache: false,
            };
        } finally {
            inFlightUploads.delete(fullUrl);
        }
    })();

    inFlightUploads.set(fullUrl, uploadPromise);
    return uploadPromise;
}

async function downloadAndUploadToWpMedia(imageUrl, mediaCache, logger = null) {
    const fullUrl = normalizeLegacyUrl(imageUrl);
    if (!fullUrl) return imageUrl;

    const asset = await ensureWpMediaAsset(fullUrl, mediaCache, logger);
    return asset.wpUrl;
}

async function syncProductImagesBatch(
    rawImages = [],
    { dryRun = false, concurrency = 4, logger = null } = {}
) {
    if (!Array.isArray(rawImages) || rawImages.length === 0) {
        return {
            images: [],
            stats: { total: 0, cached: 0, uploaded: 0, failed: 0 },
        };
    }

    const mediaCache = readJsonSafe(SHARED_FILES.MEDIA_CHECKPOINT, {});
    const normalizedEntries = rawImages
        .map((entry) => {
            if (typeof entry === 'string') {
                return { id: null, src: normalizeLegacyUrl(entry), name: '', alt: '' };
            }
            if (!entry || typeof entry !== 'object') return null;
            return {
                id: parseMediaIdInt(entry.id),
                src: normalizeLegacyUrl(entry.src || entry.sourceUrl || ''),
                name: String(entry.name || '').trim(),
                alt: String(entry.alt || '').trim(),
            };
        })
        .filter((e) => e && (e.id !== null || e.src));

    const stats = {
        total: normalizedEntries.length,
        cached: 0,
        uploaded: 0,
        failed: 0,
    };

    if (dryRun) {
        const previewImages = [];
        const seenKeys = new Set();

        for (const entry of normalizedEntries) {
            if (entry.id !== null) {
                if (!seenKeys.has(`id:${entry.id}`)) {
                    seenKeys.add(`id:${entry.id}`);
                    stats.cached += 1;
                    previewImages.push({
                        id: entry.id,
                        ...(entry.name ? { name: entry.name } : {}),
                        ...(entry.alt ? { alt: entry.alt } : {}),
                    });
                }
                continue;
            }

            const cached = findCachedMediaEntry(mediaCache, entry.src);
            const cachedId = parseMediaIdInt(cached?.wpMediaId);
            if (cachedId !== null) {
                const key = `id:${cachedId}`;
                if (!seenKeys.has(key)) {
                    seenKeys.add(key);
                    stats.cached += 1;
                    previewImages.push({
                        id: cachedId,
                        ...(entry.name ? { name: entry.name } : {}),
                        ...(entry.alt ? { alt: entry.alt } : {}),
                    });
                }
            } else {
                const key = `src:${entry.src}`;
                if (!seenKeys.has(key)) {
                    seenKeys.add(key);
                    stats.uploaded += 1;
                    previewImages.push({
                        src: entry.src,
                        ...(entry.name ? { name: entry.name } : {}),
                        ...(entry.alt ? { alt: entry.alt } : {}),
                    });
                }
            }
        }

        return { images: previewImages, stats };
    }

    const resolvedSlots = new Array(normalizedEntries.length).fill(null);
    let cursor = 0;
    const workerCount = Math.max(1, Math.min(concurrency, normalizedEntries.length));

    async function worker() {
        while (true) {
            const idx = cursor;
            cursor += 1;
            if (idx >= normalizedEntries.length) break;

            const entry = normalizedEntries[idx];
            if (entry.id !== null) {
                resolvedSlots[idx] = {
                    id: entry.id,
                    ...(entry.name ? { name: entry.name } : {}),
                    ...(entry.alt ? { alt: entry.alt } : {}),
                };
                stats.cached += 1;
                continue;
            }

            try {
                const asset = await ensureWpMediaAsset(entry.src, mediaCache, logger);
                const mediaId = parseMediaIdInt(asset.wpMediaId);
                if (mediaId === null) {
                    throw new Error(`wpMediaId không hợp lệ cho ${entry.src}: ${asset.wpMediaId}`);
                }

                if (asset.fromCache) {
                    stats.cached += 1;
                } else {
                    stats.uploaded += 1;
                }

                resolvedSlots[idx] = {
                    id: mediaId,
                    ...(entry.name ? { name: entry.name } : {}),
                    ...(entry.alt ? { alt: entry.alt } : {}),
                };
            } catch (err) {
                stats.failed += 1;
                logger?.warn?.(`Bỏ qua ảnh sản phẩm lỗi (${entry.src}): ${err.message}`);
            }
        }
    }

    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    const dedupedImages = [];
    const seenIds = new Set();
    for (const slot of resolvedSlots) {
        if (!slot || !Number.isInteger(slot.id) || slot.id <= 0) continue;
        if (seenIds.has(slot.id)) continue;
        seenIds.add(slot.id);
        dedupedImages.push(slot);
    }

    return { images: dedupedImages, stats };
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
            const cached = findCachedMediaEntry(mediaCache, normalizeLegacyUrl(rawUrl))?.wpUrl;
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
    ensureWpMediaAsset,
    downloadAndUploadToWpMedia,
    syncProductImagesBatch,
    rewriteDescriptionHtml,
};