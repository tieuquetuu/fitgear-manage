const { VARIATION_CONCURRENCY, VARIATION_DELAY_MS } = require('../../../config/env');
const {
    readJsonSafe,
    writeJsonAtomic,
    toCleanString,
    normalizePriceNumber,
    formatDuration,
} = require('../../../core/transform');
const { sleep } = require('../../../core/retry');
const {
    fetchLegacyProductSizes,
    fetchLegacyProductColors,
    fetchLegacyProductFiles,
} = require('../product-client');
const { attachVariationsToProduct, resolveSalePrice } = require('../product-mapper');

function loadVariationCache(checkpointFile) {
    if (!checkpointFile) return {};
    const parsed = readJsonSafe(checkpointFile, null);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed.byLegacyId && typeof parsed.byLegacyId === 'object' ? { ...parsed.byLegacyId } : {};
}

function applyFallbackPricesFromVariations(product, sizes = [], colors = []) {
    let wpRegularPrice = normalizePriceNumber(product?.regularPrice);
    let wpSalePrice = resolveSalePrice(wpRegularPrice, product?.salePrice);

    if (wpRegularPrice === null) {
        const defaultSize = sizes.find((s) => s?.default === '1') || sizes[0] || null;
        const defaultColor = colors.find((c) => c?.default === '1') || colors[0] || null;
        const fallbackSource =
            normalizePriceNumber(defaultSize?.priceRegular) || normalizePriceNumber(defaultSize?.price)
                ? defaultSize
                : defaultColor;

        if (fallbackSource) {
            wpRegularPrice =
                normalizePriceNumber(fallbackSource.priceRegular) ??
                normalizePriceNumber(fallbackSource.price);
            wpSalePrice = resolveSalePrice(wpRegularPrice, fallbackSource.priceSale);
        }
    }

    return {
        regularPrice: wpRegularPrice,
        salePrice: wpSalePrice,
    };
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

    const targetId = toCleanString(onlyId);
    const hasScopedFilter = Boolean(targetId) || Number(limit) > 0;

    let targetItems = targetId
        ? legacyItems.filter((item) => toCleanString(item.legacyId) === targetId)
        : [...legacyItems];

    if (!targetId && Number(limit) > 0) {
        targetItems = targetItems.slice(0, Number(limit));
    }

    const cacheTag = resetVariations ? (hasScopedFilter ? 'reset-partial' : 'reset-all') : 'on';
    log?.step?.(
        2,
        `Tải biến thể Sizes, Colors & Files cho sản phẩm (concurrency=${maxWorkers}, cache=${cacheTag})`
    );

    let cacheById = {};
    let cacheDirty = false;
    let clearedCount = 0;

    if (resetVariations) {
        if (hasScopedFilter) {
            cacheById = loadVariationCache(variationsCheckpointFile);
            for (const product of targetItems) {
                const lid = toCleanString(product.legacyId);
                if (lid && Object.prototype.hasOwnProperty.call(cacheById, lid)) {
                    delete cacheById[lid];
                    clearedCount += 1;
                }
            }
            if (clearedCount > 0) {
                cacheDirty = true;
            }
            log?.dim?.(
                `Chế độ cache: reset cục bộ ${targetItems.length} mã (đã xóa ${clearedCount} mục cache cũ, giữ nguyên ${Object.keys(cacheById).length} mã khác).`
            );
        } else {
            cacheById = {};
            log?.dim?.('Chế độ cache: tắt (--reset-variations: tải mới toàn bộ biến thể).');
        }
    } else {
        cacheById = loadVariationCache(variationsCheckpointFile);
        log?.dim?.(
            `Chế độ cache: bật (${Object.keys(cacheById).length} mã sẵn có trong variations-checkpoint.json).`
        );
    }

    if (targetItems.length === 0) {
        log?.warn?.(
            targetId
                ? `Không tìm thấy sản phẩm có legacyId="${targetId}" trong danh sách đầu vào Bước 2.`
                : 'Danh sách sản phẩm đầu vào Bước 2 đang rỗng.'
        );
    }

    let cachedHits = 0;
    let fetchedCount = 0;
    let failedCount = 0;
    const failedIds = [];

    const enrichedItems = new Array(targetItems.length);
    let cursor = 0;

    async function worker() {
        while (true) {
            const idx = cursor;
            cursor += 1;
            if (idx >= targetItems.length) break;

            const product = targetItems[idx];
            const lid = toCleanString(product.legacyId);

            if (
                cacheById[lid] &&
                Array.isArray(cacheById[lid].sizes) &&
                Array.isArray(cacheById[lid].colors)
            ) {
                const cachedSizes = cacheById[lid].sizes;
                const cachedColors = cacheById[lid].colors;
                const cachedStandaloneFiles = Array.isArray(cacheById[lid].standaloneFiles)
                    ? cacheById[lid].standaloneFiles
                    : [];
                const { regularPrice, salePrice } = applyFallbackPricesFromVariations(
                    product,
                    cachedSizes,
                    cachedColors
                );

                enrichedItems[idx] = {
                    ...product,
                    regularPrice,
                    salePrice,
                    sizes: cachedSizes,
                    colors: cachedColors,
                    standaloneFiles: cachedStandaloneFiles,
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
                cacheDirty = true;
                fetchedCount += 1;

                if (fetchedCount % 25 === 0) {
                    log?.progress?.(
                        `Đã tải biến thể ${fetchedCount + cachedHits}/${targetItems.length} sản phẩm (mới=${fetchedCount}, cache=${cachedHits}, lỗi=${failedCount})`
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
                failedIds.push(lid);
                log?.error?.(
                    `Lỗi tải biến thể sản phẩm #${lid} "${product.name}": ${err.message}`,
                    err
                );
                enrichedItems[idx] = {
                    ...product,
                    _variationFetchFailed: true,
                    _variationFetchError: err?.message || String(err),
                };
            }
        }
    }

    const workers = Array.from(
        { length: Math.min(maxWorkers, Math.max(1, targetItems.length)) },
        () => worker()
    );
    await Promise.all(workers);

    if (variationsCheckpointFile && cacheDirty) {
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
        resetVariations: Boolean(resetVariations),
        total: enrichedItems.length,
        fetchedCount,
        cachedHits,
        failedCount,
        failedIds,
        withSizes,
        withColors,
        withColorFiles,
        items: enrichedItems,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, payload);
        log?.dim?.(`Đã lưu dữ liệu sản phẩm kèm biến thể tại: ${outputFile}`);
    }

    if (fetchedCount === 0 && cachedHits > 0 && !resetVariations) {
        log?.info?.(
            'Toàn bộ biến thể đang dùng cache cũ (variations-checkpoint.json). Truyền "--reset-variations" khi muốn tải lại biến thể mới nhất từ website cũ.'
        );
    }

    if (failedCount > 0) {
        log?.warn?.(
            `Có ${failedCount} sản phẩm tải biến thể lỗi (đã gắn _variationFetchFailed=true, không lưu rỗng vào cache): ${failedIds.slice(0, 10).join(', ')}${failedIds.length > 10 ? '...' : ''}. Nên kiểm tra lại trước khi push để tránh ghi đè mảng biến thể rỗng.`
        );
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
    applyFallbackPricesFromVariations,
};