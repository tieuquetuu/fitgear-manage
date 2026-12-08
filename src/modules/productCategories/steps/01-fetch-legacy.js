const { getModulePaths, LEGACY_PAGE_ROWS } = require('../../../config/env');
const { fetchLegacyProductCategories } = require('../product-category-client');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');

const PATHS = getModulePaths('productCategories');

async function runStep1FetchLegacy({ logger, onlyId = '', limit = 0 } = {}) {
    const startedAt = Date.now();
    logger.step(1, 'Tải danh sách danh mục sản phẩm từ website cũ -> legacy-productCategories.json');

    const rows = await fetchLegacyProductCategories({
        rowsPerPage: LEGACY_PAGE_ROWS,
        onlyId,
        limit,
        logger,
    });

    writeJsonAtomic(PATHS.legacyRawFile, rows);
    logger.success(
        `Bước 1 hoàn tất: Đã lưu ${rows.length} danh mục sản phẩm vào ${PATHS.legacyRawFile} (${formatDuration(Date.now() - startedAt)})`
    );
    return rows;
}

module.exports = {
    runStep1FetchLegacy,
};
