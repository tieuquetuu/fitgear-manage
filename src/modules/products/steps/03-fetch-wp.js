const { WP_PAGE_SIZE, WP_GRAPHQL_URL } = require('../../../config/env');
const { writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');
const {
    fetchWpProductsPage,
    fetchWpProductByLegacyId,
    fetchWpProductsByLegacyIds,
} = require('../product-client');
const { mapWpProduct } = require('../product-mapper');

async function stepFetchWp({
                               outputFile,
                               pageSize = WP_PAGE_SIZE,
                               onlyId = '',
                               legacyIds = [],
                               log,
                           } = {}) {
    const startedAt = performance.now();
    const first = Number(pageSize || WP_PAGE_SIZE || 100);
    const cleanOnlyId = toCleanString(onlyId);
    const filteredLegacyIds = [...new Set(legacyIds.map((id) => toCleanString(id)).filter(Boolean))];

    log?.step?.(3, 'Tải danh sách sản phẩm hiện có trên WordPress CMS');

    let rawNodes = [];
    let strategy = 'full-pagination';

    if (cleanOnlyId) {
        strategy = 'single-legacy-id';
        log?.dim?.(`Chiến lược truy vấn: product(id: "${cleanOnlyId}", idType: LEGACY_PRODUCT_ID)`);
        const singleNode = await fetchWpProductByLegacyId(cleanOnlyId, { logger: log });
        if (singleNode) {
            rawNodes.push(singleNode);
        }
    } else if (filteredLegacyIds.length > 0 && filteredLegacyIds.length <= 200) {
        strategy = 'batch-where-legacy-ids';
        log?.dim?.(
            `Chiến lược truy vấn: products(where: { fitgearLegacyProductMeta: { id: [...] } }) cho ${filteredLegacyIds.length} IDs`
        );
        rawNodes = await fetchWpProductsByLegacyIds(filteredLegacyIds, { batchSize: 50, logger: log });
    } else {
        strategy = 'full-pagination';
        log?.dim?.(`GraphQL: ${WP_GRAPHQL_URL} (pageSize=${first})`);
        let after = null;
        let hasNextPage = true;
        let page = 1;

        while (hasNextPage) {
            const conn = await fetchWpProductsPage({ first, after, logger: log });
            const pageNodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
            rawNodes.push(...pageNodes);

            log?.progress?.(`Trang ${page}: nhận ${pageNodes.length} sản phẩm (tổng tích lũy: ${rawNodes.length})`);

            hasNextPage = Boolean(conn?.pageInfo?.hasNextPage);
            after = conn?.pageInfo?.endCursor || null;
            page += 1;
        }
    }

    const items = rawNodes.map(mapWpProduct);
    const mappedLegacyCount = items.filter((p) => Boolean(p.info.id)).length;

    const payload = {
        fetchedAt: new Date().toISOString(),
        source: 'wp-graphql',
        strategy,
        total: items.length,
        mappedLegacyCount,
        items,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, payload);
        log?.dim?.(`Đã lưu dữ liệu WordPress tại: ${outputFile}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 3 [${strategy}]: ${items.length} sản phẩm trên WordPress (${mappedLegacyCount} đã gắn legacy ID) [${elapsed}]`
    );

    return payload;
}

module.exports = {
    stepFetchWp,
    fetchWpProducts: stepFetchWp,
};