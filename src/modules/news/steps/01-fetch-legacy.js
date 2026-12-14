const {
    LEGACY_ENDPOINTS,
    LEGACY_PAGE_ROWS,
    getModulePaths,
} = require('../../../config/env');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');
const { fetchLegacyPaginatedRows } = require('../../../services/legacy-http');

async function step01FetchLegacy(opts = {}, logger = null) {
    const startTime = Date.now();
    const paths = getModulePaths('news');

    if (logger) {
        logger.step(1, 'Tải danh sách tin tức từ hệ thống cũ (/post/getNews)');
        logger.dim(`Endpoint: ${LEGACY_ENDPOINTS.GET_NEWS}`);
    }

    const rows = await fetchLegacyPaginatedRows(LEGACY_ENDPOINTS.GET_NEWS, {
        rowsPerPage: LEGACY_PAGE_ROWS,
        delayMs: 250,
        onlyId: opts.onlyId || '',
        limit: opts.limit || 0,
        logger,
        labelPrefix: 'FetchLegacyNews',
    });

    if (opts.onlyId && rows.length === 0) {
        throw new Error(`Không tìm thấy bài viết có ID=${opts.onlyId} trên hệ thống cũ.`);
    }

    const payload = {
        fetchedAt: new Date().toISOString(),
        endpoint: LEGACY_ENDPOINTS.GET_NEWS,
        total: rows.length,
        items: rows,
    };

    writeJsonAtomic(paths.legacyRawFile, payload);

    if (logger) {
        logger.success(
            `Đã tải ${rows.length} bài viết từ web cũ -> lưu tại data/news/legacy-news.json (${formatDuration(Date.now() - startTime)})`
        );
    }

    return payload;
}

module.exports = {
    step01FetchLegacy,
};