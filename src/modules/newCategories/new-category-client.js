const { LEGACY_ENDPOINTS, LEGACY_PAGE_ROWS } = require('../../config/env');
const { fetchLegacyPaginatedRows } = require('../../services/legacy-http');

async function fetchLegacyNewCategories({
    rowsPerPage = LEGACY_PAGE_ROWS,
    onlyId = '',
    limit = 0,
    logger = null,
} = {}) {
    const endpoint = LEGACY_ENDPOINTS.GET_NEW_CATEGORIES;
    if (!endpoint) {
        throw new Error(
            'Chưa cấu hình LEGACY_NEW_CATEGORIES_ENDPOINT trong file .env (ví dụ: https://fitgearshop.vn/post/getNewsCategory).'
        );
    }

    return fetchLegacyPaginatedRows(endpoint, {
        rowsPerPage,
        onlyId,
        limit,
        logger,
        labelPrefix: 'getNewCategories',
    });
}

module.exports = {
    fetchLegacyNewCategories,
};
