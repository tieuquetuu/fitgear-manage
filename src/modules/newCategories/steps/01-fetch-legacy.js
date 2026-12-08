const { getModulePaths, LEGACY_PAGE_ROWS } = require('../../../config/env');
const { fetchLegacyNewCategories } = require('../new-category-client');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');

const PATHS = getModulePaths('newCategories');

async function runStep1FetchLegacy({ logger, onlyId = '', limit = 0 } = {}) {
    const startedAt = Date.now();
    logger.step(1, 'Tải danh sách danh mục tin tức từ website cũ -> legacy-newCategories.json');

    const rows = await fetchLegacyNewCategories({
        rowsPerPage: LEGACY_PAGE_ROWS,
        onlyId,
        limit,
        logger,
    });

    writeJsonAtomic(PATHS.legacyRawFile, rows);
    logger.success(
        `Bước 1 hoàn tất: Đã lưu ${rows.length} danh mục tin tức vào ${PATHS.legacyRawFile} (${formatDuration(Date.now() - startedAt)})`
    );
    return rows;
}

module.exports = {
    runStep1FetchLegacy,
};
