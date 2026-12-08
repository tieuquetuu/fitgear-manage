const { LEGACY_ENDPOINTS, LEGACY_PAGE_ROWS } = require('../../config/env');
const { fetchLegacyPaginatedRows } = require('../../services/legacy-http');

async function fetchLegacyProductCategories({
    rowsPerPage = LEGACY_PAGE_ROWS,
    onlyId = '',
    limit = 0,
    logger = null,
} = {}) {
    const endpoint = LEGACY_ENDPOINTS.GET_PRODUCT_CATEGORIES;
    if (!endpoint) {
        throw new Error(
            'Chưa cấu hình LEGACY_PRODUCT_CATEGORIES_ENDPOINT trong file .env (ví dụ: https://fitgearshop.vn/post/getProductCategory).'
        );
    }

    return fetchLegacyPaginatedRows(endpoint, {
        rowsPerPage,
        onlyId,
        limit,
        logger,
        labelPrefix: 'getProductCategories',
    });
}

module.exports = {
    fetchLegacyProductCategories,
};
