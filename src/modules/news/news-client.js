const { LEGACY_ENDPOINTS, LEGACY_PAGE_ROWS } = require('../../config/env');
const { fetchLegacyPaginatedRows } = require('../../services/legacy-http');

async function fetchLegacyNews({
    rowsPerPage = LEGACY_PAGE_ROWS,
    onlyId = '',
    limit = 0,
    logger = null,
} = {}) {
    const endpoint = LEGACY_ENDPOINTS.GET_NEWS;
    if (!endpoint) {
        throw new Error(
            'Chưa cấu hình LEGACY_NEWS_ENDPOINT trong file .env (ví dụ: https://fitgearshop.vn/post/getNews).'
        );
    }

    return fetchLegacyPaginatedRows(endpoint, {
        rowsPerPage,
        onlyId,
        limit,
        logger,
        labelPrefix: 'getNews',
    });
}

module.exports = {
    fetchLegacyNews,
};
