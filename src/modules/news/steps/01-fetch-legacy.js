const { getModulePaths, LEGACY_PAGE_ROWS } = require('../../../config/env');
const { fetchLegacyNews } = require('../news-client');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');

const PATHS = getModulePaths('news');

async function runStep1FetchLegacy({ logger, onlyId = '', limit = 0 } = {}) {
    const startedAt = Date.now();
    logger.step(1, 'Tải danh sách tin tức / bài viết từ website cũ -> legacy-news.json');

    const rows = await fetchLegacyNews({
        rowsPerPage: LEGACY_PAGE_ROWS,
        onlyId,
        limit,
        logger,
    });

    writeJsonAtomic(PATHS.legacyRawFile, rows);
    logger.success(
        `Bước 1 hoàn tất: Đã lưu ${rows.length} bài viết vào ${PATHS.legacyRawFile} (${formatDuration(Date.now() - startedAt)})`
    );
    return rows;
}

module.exports = {
    runStep1FetchLegacy,
};
