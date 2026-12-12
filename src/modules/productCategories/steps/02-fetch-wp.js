const { WP_PAGE_SIZE } = require('../../../config/env');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');
const { fetchWpCategoriesPage } = require('../product-category-client');
const { mapWpCategory } = require('../product-category-mapper');

async function stepFetchWp({ outputFile, pageSize = WP_PAGE_SIZE || 100, log } = {}) {
    const startedAt = performance.now();
    log?.step?.(2, 'Tải danh mục product_cat hiện có trên WordPress CMS');

    const nodes = [];
    let after = null;
    let page = 0;

    while (true) {
        page += 1;
        const conn = await fetchWpCategoriesPage({ first: Number(pageSize) || 100, after, logger: log });
        const pageNodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
        nodes.push(...pageNodes);
        log?.progress?.(`Trang ${page}: nhận ${pageNodes.length} danh mục (tổng tích lũy: ${nodes.length})`);

        if (!conn?.pageInfo?.hasNextPage || !conn?.pageInfo?.endCursor) {
            break;
        }
        after = conn.pageInfo.endCursor;
    }

    const items = nodes.map(mapWpCategory);
    const linkedLegacyCount = items.filter((item) => Boolean(item.info.id)).length;

    const result = {
        fetchedAt: new Date().toISOString(),
        total: items.length,
        linkedLegacyCount,
        items,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, result);
        log?.dim?.(`Đã lưu dữ liệu WordPress tại: ${outputFile}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 2: ${result.total} danh mục trên WordPress (${linkedLegacyCount} đã gắn legacy ID) [${elapsed}]`
    );

    return result;
}

module.exports = {
    stepFetchWp,
    fetchWpCategories: stepFetchWp,
};