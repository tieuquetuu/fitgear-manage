const fs = require('fs');
const {
    PRODUCT_FILES,
    VARIATION_CONCURRENCY,
    VARIATION_DELAY_MS,
} = require('../../../config/env');
const { fetchProductVariantsAndImages } = require('../product-client');
const { readJsonSafe, writeJsonAtomic, formatDuration } = require('../../../core/transform');
const { sleep } = require('../../../core/retry');

async function runStep2EnrichVariations({
    logger,
    concurrency = VARIATION_CONCURRENCY,
    delayMs = VARIATION_DELAY_MS,
    onlyId = '',
    limit = 0,
    resetVariations = false,
} = {}) {
    const startedAt = Date.now();
    logger.step(
        2,
        `Lấy biến thể getColor, getSize & getProductFile cho từng sản phẩm -> legacy-products-enriched.json`
    );

    if (!fs.existsSync(PRODUCT_FILES.LEGACY_PRODUCTS)) {
        throw new Error(`Không tìm thấy ${PRODUCT_FILES.LEGACY_PRODUCTS}. Hãy chạy Bước 1 (--step=fetch) trước.`);
    }

    let baseProducts = readJsonSafe(PRODUCT_FILES.LEGACY_PRODUCTS, []);
    if (!Array.isArray(baseProducts)) {
        throw new Error(`Dữ liệu ${PRODUCT_FILES.LEGACY_PRODUCTS} không hợp lệ (không phải mảng JSON).`);
    }

    if (onlyId) {
        baseProducts = baseProducts.filter((p) => String(p.id ?? p._old_id ?? '').trim() === onlyId);
    } else if (limit > 0) {
        baseProducts = baseProducts.slice(0, limit);
    }

    const cpState =
        resetVariations && !onlyId
            ? { updatedAt: null, items: {} }
            : readJsonSafe(PRODUCT_FILES.VARIATIONS_CHECKPOINT, { updatedAt: null, items: {} });
    if (!cpState.items || typeof cpState.items !== 'object') {
        cpState.items = {};
    }
    if (resetVariations && onlyId && cpState.items[onlyId]) {
        delete cpState.items[onlyId];
    }

    const total = baseProducts.length;
    let completed = 0;
    let cachedCount = 0;
    let fetchedCount = 0;
    let errorCount = 0;

    logger.info(
        `Tổng sản phẩm cần xử lý: ${total} | Luồng song song: ${concurrency} | Đã có trong checkpoint: ${Object.keys(cpState.items).length}`
    );

    const results = new Array(total);
    let cursor = 0;

    async function worker() {
        while (true) {
            const idx = cursor++;
            if (idx >= total) break;

            const raw = baseProducts[idx];
            const legacyId = String(raw.id ?? raw._old_id ?? '').trim();
            const title = String(raw._title || raw._title_2 || '').trim();

            if (!resetVariations && legacyId && cpState.items[legacyId]) {
                const cached = cpState.items[legacyId];
                results[idx] = {
                    ...raw,
                    sizes: cached.sizes || [],
                    colors: cached.colors || [],
                };
                cachedCount++;
                completed++;
                if (completed % 250 === 0 || completed === total) {
                    logger.progress(
                        `Tiến độ biến thể: ${completed}/${total} (mới tải: ${fetchedCount}, từ cache: ${cachedCount}, lỗi: ${errorCount})`
                    );
                }
                continue;
            }

            try {
                const variants = await fetchProductVariantsAndImages(legacyId, logger);
                results[idx] = {
                    ...raw,
                    sizes: variants.sizes,
                    colors: variants.colors,
                };

                if (legacyId) {
                    cpState.items[legacyId] = {
                        sizes: variants.sizes,
                        colors: variants.colors,
                        fetchedAt: new Date().toISOString(),
                    };
                }

                fetchedCount++;
                completed++;

                const totalColorImages = variants.colors.reduce(
                    (acc, c) => acc + (Array.isArray(c.images) ? c.images.length : 0),
                    0
                );

                if (total <= 30 || completed % 25 === 0 || completed === total) {
                    logger.progress(
                        `[${completed}/${total}] ID=${legacyId} (${title}) -> ${variants.colors.length} màu (${totalColorImages} ảnh), ${variants.sizes.length} size`
                    );
                }

                if (fetchedCount % 25 === 0) {
                    cpState.updatedAt = new Date().toISOString();
                    writeJsonAtomic(PRODUCT_FILES.VARIATIONS_CHECKPOINT, cpState);
                }
            } catch (err) {
                errorCount++;
                completed++;
                logger.error(`Lỗi tải biến thể sản phẩm ID=${legacyId} (${title}): ${err.message}`);
                results[idx] = {
                    ...raw,
                    sizes: [],
                    colors: [],
                    _variationError: err.message,
                };
            }

            if (delayMs > 0) {
                await sleep(delayMs);
            }
        }
    }

    const workers = Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, () =>
        worker()
    );
    await Promise.all(workers);

    cpState.updatedAt = new Date().toISOString();
    writeJsonAtomic(PRODUCT_FILES.VARIATIONS_CHECKPOINT, cpState);
    writeJsonAtomic(PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED, results);

    logger.success(
        `Bước 2 hoàn tất: Đã lưu ${results.length} sản phẩm kèm biến thể vào ${PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED} (mới tải: ${fetchedCount}, cache: ${cachedCount}, lỗi: ${errorCount}) - ${formatDuration(Date.now() - startedAt)}`
    );

    return results;
}

module.exports = {
    runStep2EnrichVariations,
};
