const { VARIATION_CONCURRENCY, VARIATION_DELAY_MS } = require('../../../config/env');
const { readJsonSafe, writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');
const { sleep } = require('../../../core/retry');
const {
    fetchLegacyProductSizes,
    fetchLegacyProductColors,
    fetchLegacyProductFiles,
} = require('../product-client');
const { attachVariationsToProduct } = require('../product-mapper');

function loadVariationCache(checkpointFile, resetVariations = false) {
    if (resetVariations || !checkpointFile) return {};
    const parsed = readJsonSafe(checkpointFile, null);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed.byLegacyId && typeof parsed.byLegacyId === 'object' ? { ...parsed.byLegacyId } : {};
}

async function stepEnrichVariations(
    legacyItems = [],
    {
        outputFile,
        variationsCheckpointFile = null,
        concurrency = VARIATION_CONCURRENCY,
        resetVariations = false,
        onlyId = '',
        limit = 0,
        log,
    } = {}
) {
    const startedAt = performance.now();
    const maxWorkers = Math.max(1, Number(concurrency) || VARIATION_CONCURRENCY || 5);
    const delayMs = Math.max(0, Number(VARIATION_DELAY_MS ?? 120));

    log?.step?.(2, `Tải biến thể Sizes, Colors & Files cho sản phẩm (concurrency=${maxWorkers})`);

    const targetId = toCleanString(onlyId);
    let targetItems = targetId
        ? legacyItems.filter((item) => toCleanString(item.legacyId) === targetId)
        : [...legacyItems];

    if (!targetId && Number(limit) > 0) {
        targetItems = targetItems.slice(0, Number(limit));
    }

    const cacheById = loadVariationCache(variationsCheckpointFile, resetVariations);
    let cachedHits = 0;
    let fetchedCount = 0;
    let failedCount = 0;

    const enrichedItems = new Array(targetItems.length);
    let cursor = 0;

    async function worker() {
        while (true) {
            const idx = cursor;
            cursor += 1;
            if (idx >= targetItems.length) break;

            const product = targetItems[idx];
            const lid = toCleanString(product.legacyId);

            if (cacheById[lid] && Array.isArray(cacheById[lid].sizes) && Array.isArray(cacheById[lid].colors)) {
                enrichedItems[idx] = {
                    ...product,
                    sizes: cacheById[lid].sizes,
                    colors: cacheById[lid].colors,
                    standaloneFiles: cacheById[lid].standaloneFiles || [],
                };
                cachedHits += 1;
                continue;
            }

            try {
                const [sizeRows, colorRows] = await Promise.all([
                    fetchLegacyProductSizes(lid, { logger: log }),
                    fetchLegacyProductColors(lid, { logger: log }),
                ]);

                const fileRowsByColorId = {};
                const colorIds = [
                    ...new Set(
                        (Array.isArray(colorRows) ? colorRows : [])
                            .map((c) => toCleanString(c?.id ?? c?._id))
                            .filter((cid) => cid && cid !== '0')
                    ),
                ];

                if (colorIds.length > 0) {
                    const colorFileResults = await Promise.all(
                        colorIds.map(async (cid) => {
                            const rows = await fetchLegacyProductFiles(cid, { logger: log });
                            return [cid, rows];
                        })
                    );
                    for (const [cid, rows] of colorFileResults) {
                        fileRowsByColorId[cid] = rows;
                    }
                }

                const enriched = attachVariationsToProduct(product, {
                    sizeRows,
                    colorRows,
                    fileRowsByColorId,
                });

                enrichedItems[idx] = enriched;
                cacheById[lid] = {
                    sizes: enriched.sizes,
                    colors: enriched.colors,
                    standaloneFiles: enriched.standaloneFiles,
                    updatedAt: new Date().toISOString(),
                };
                fetchedCount += 1;

                if (fetchedCount % 25 === 0) {
                    log?.progress?.(
                        `Đã tải biến thể ${fetchedCount + cachedHits}/${targetItems.length} sản phẩm (mới=${fetchedCount}, cache=${cachedHits})`
                    );
                    if (variationsCheckpointFile) {
                        writeJsonAtomic(variationsCheckpointFile, {
                            updatedAt: new Date().toISOString(),
                            byLegacyId: cacheById,
                        });
                    }
                }

                if (delayMs > 0) {
                    await sleep(delayMs);
                }
            } catch (err) {
                failedCount += 1;
                log?.error?.(`Lỗi tải biến thể sản phẩm #${lid} "${product.name}": ${err.message}`, err);
                enrichedItems[idx] = product;
            }
        }
    }

    const workers = Array.from({ length: Math.min(maxWorkers, Math.max(1, targetItems.length)) }, () =>
        worker()
    );
    await Promise.all(workers);

    if (variationsCheckpointFile) {
        writeJsonAtomic(variationsCheckpointFile, {
            updatedAt: new Date().toISOString(),
            byLegacyId: cacheById,
        });
    }

    const withSizes = enrichedItems.filter((p) => (p.sizes?.length || 0) > 0).length;
    const withColors = enrichedItems.filter((p) => (p.colors?.length || 0) > 0).length;
    const withColorFiles = enrichedItems.filter((p) =>
        (p.colors || []).some((c) => (c.files?.length || 0) > 0)
    ).length;

    const payload = {
        enrichedAt: new Date().toISOString(),
        total: enrichedItems.length,
        fetchedCount,
        cachedHits,
        failedCount,
        withSizes,
        withColors,
        withColorFiles,
        items: enrichedItems,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, payload);
        log?.dim?.(`Đã lưu dữ liệu sản phẩm kèm biến thể tại: ${outputFile}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 2: ${enrichedItems.length} sản phẩm (mới tải=${fetchedCount}, từ cache=${cachedHits}, lỗi=${failedCount} | ${withSizes} có size, ${withColors} có màu, ${withColorFiles} có ảnh màu) [${elapsed}]`
    );

    return payload;
}

module.exports = {
    stepEnrichVariations,
    enrichProductVariations: stepEnrichVariations,
};