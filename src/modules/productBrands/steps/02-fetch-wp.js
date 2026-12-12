const { WP_PAGE_SIZE, WP_GRAPHQL_URL } = require('../../../config/env');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');
const { fetchWpBrandsPage } = require('../product-brand-client');
const { mapWpBrand } = require('../product-brand-mapper');

async function stepFetchWp({ outputFile, pageSize = WP_PAGE_SIZE, log } = {}) {
    const startedAt = performance.now();
    const first = Number(pageSize || WP_PAGE_SIZE || 100);
    const nodes = [];
    let after = null;
    let hasNextPage = true;
    let page = 1;

    log?.step?.(2, 'Tải danh sách product_brand hiện có trên WordPress CMS');
    log?.dim?.(`GraphQL: ${WP_GRAPHQL_URL} (pageSize=${first})`);

    while (hasNextPage) {
        const conn = await fetchWpBrandsPage({ first, after, logger: log });
        const pageNodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
        nodes.push(...pageNodes);

        log?.progress?.(`Trang ${page}: nhận ${pageNodes.length} thương hiệu (tổng tích lũy: ${nodes.length})`);

        hasNextPage = Boolean(conn?.pageInfo?.hasNextPage);
        after = conn?.pageInfo?.endCursor || null;
        page += 1;
    }

    const items = nodes.map(mapWpBrand);
    const mappedLegacyCount = items.filter((b) => Boolean(b.info.id)).length;

    const payload = {
        fetchedAt: new Date().toISOString(),
        source: 'wp-graphql',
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
        `Hoàn tất Bước 2: ${items.length} thương hiệu trên WordPress (${mappedLegacyCount} đã gắn legacy ID) [${elapsed}]`
    );

    return payload;
}

module.exports = {
    stepFetchWp,
    fetchWpBrands: stepFetchWp,
};