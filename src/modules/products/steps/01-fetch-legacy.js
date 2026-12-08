const { PRODUCT_FILES, LEGACY_PAGE_ROWS } = require('../../../config/env');
const { fetchLegacyProductPage } = require('../product-client');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');
const { sleep } = require('../../../core/retry');

async function runStep1FetchLegacyProducts({
    logger,
    rowsPerPage = LEGACY_PAGE_ROWS,
    delayMs = 250,
    onlyId = '',
    limit = 0,
} = {}) {
    const startedAt = Date.now();
    logger.step(1, `Tải danh sách sản phẩm từ website cũ (tối đa ${rowsPerPage} rows/request) -> legacy-products.json`);

    const firstPage = await fetchLegacyProductPage(1, rowsPerPage, logger);
    const total = firstPage.total;
    const totalPages = Math.max(1, Math.ceil(total / rowsPerPage));

    const productMap = new Map();
    for (const item of firstPage.rows) {
        const key = String(item.id ?? item._old_id ?? productMap.size).trim();
        productMap.set(key, item);
    }

    logger.progress(
        `Trang 1/${totalPages}: nhận ${firstPage.rows.length} dòng | Tổng hệ thống cũ: ${total} sản phẩm`
    );

    for (let page = 2; page <= totalPages; page++) {
        if (onlyId && productMap.has(onlyId)) {
            logger.info(`Đã tìm thấy sản phẩm ID=${onlyId} ở trang trước, dừng tải thêm trang.`);
            break;
        }
        if (limit > 0 && productMap.size >= limit && !onlyId) {
            logger.info(`Đã đạt giới hạn --limit=${limit}, dừng tải thêm trang.`);
            break;
        }

        await sleep(delayMs);
        const pageData = await fetchLegacyProductPage(page, rowsPerPage, logger);
        for (const item of pageData.rows) {
            const key = String(item.id ?? item._old_id ?? productMap.size).trim();
            productMap.set(key, item);
        }

        logger.progress(
            `Trang ${page}/${totalPages}: nhận ${pageData.rows.length} dòng | Đã gom: ${productMap.size}/${total}`
        );

        if (pageData.rows.length === 0) break;
    }

    let allProducts = Array.from(productMap.values());
    if (onlyId) {
        allProducts = allProducts.filter((p) => String(p.id ?? p._old_id ?? '').trim() === onlyId);
    } else if (limit > 0) {
        allProducts = allProducts.slice(0, limit);
    }

    writeJsonAtomic(PRODUCT_FILES.LEGACY_PRODUCTS, allProducts);
    logger.success(
        `Bước 1 hoàn tất: Đã lưu ${allProducts.length} sản phẩm vào ${PRODUCT_FILES.LEGACY_PRODUCTS} (${formatDuration(Date.now() - startedAt)})`
    );

    return allProducts;
}

module.exports = {
    runStep1FetchLegacyProducts,
};
