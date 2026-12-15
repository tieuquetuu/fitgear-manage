const { WP_PAGE_SIZE, WP_GRAPHQL_URL } = require('../../../config/env');
const { writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');
const {
    fetchWpTukiItemsPage,
    fetchWpTukiItemByMaHang,
    fetchWpTukiItemsByMaHangs,
} = require('../tuki-client');
const { mapWpTukiItem } = require('../tuki-mapper');

async function stepFetchWp({
                               outputFile,
                               pageSize = WP_PAGE_SIZE,
                               onlyId = '',
                               maHangs = [],
                               log,
                           } = {}) {
    const startedAt = performance.now();
    const first = Number(pageSize || WP_PAGE_SIZE || 100);
    const cleanOnlyId = toCleanString(onlyId);
    const uniqueMaHangs = [...new Set(maHangs.map((c) => toCleanString(c)).filter(Boolean))];

    log?.step?.(3, 'Tải danh sách mã hàng kho (tuki_item) hiện có trên WordPress CMS');

    let rawNodes = [];
    let strategy = 'full-pagination';

    if (cleanOnlyId) {
        strategy = 'single-ma-hang';
        log?.dim?.(`Chiến lược truy vấn: tukiItem(id: "${cleanOnlyId}", idType: MA_HANG)`);
        const singleNode = await fetchWpTukiItemByMaHang(cleanOnlyId, { logger: log });
        if (singleNode) {
            rawNodes.push(singleNode);
        }
    } else if (uniqueMaHangs.length > 0 && uniqueMaHangs.length <= 200) {
        strategy = 'batch-where-ma-hangs';
        log?.dim?.(
            `Chiến lược truy vấn: tukiItems(where: { fitgearTukiItemMeta: { maHang: [...] } }) cho ${uniqueMaHangs.length} mã hàng`
        );
        rawNodes = await fetchWpTukiItemsByMaHangs(uniqueMaHangs, { batchSize: 40, logger: log });
    } else {
        strategy = 'full-pagination';
        log?.dim?.(`GraphQL: ${WP_GRAPHQL_URL} (pageSize=${first})`);
        let after = null;
        let hasNextPage = true;
        let page = 1;

        while (hasNextPage) {
            const conn = await fetchWpTukiItemsPage({ first, after, logger: log });
            const pageNodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
            rawNodes.push(...pageNodes);

            log?.progress?.(
                `Trang ${page}: nhận ${pageNodes.length} mã hàng (tổng tích lũy: ${rawNodes.length})`
            );

            hasNextPage = Boolean(conn?.pageInfo?.hasNextPage);
            after = conn?.pageInfo?.endCursor || null;
            page += 1;
        }
    }

    const items = rawNodes.map(mapWpTukiItem);
    const mappedCodeCount = items.filter((i) => Boolean(i.info.maHang)).length;

    const payload = {
        fetchedAt: new Date().toISOString(),
        source: 'wp-graphql',
        strategy,
        total: items.length,
        mappedCodeCount,
        items,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, payload);
        log?.dim?.(`Đã lưu dữ liệu WordPress tại: ${outputFile}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 3 [${strategy}]: ${items.length} bản ghi tuki_item trên WordPress (${mappedCodeCount} có maHang) [${elapsed}]`
    );

    return payload;
}

module.exports = {
    stepFetchWp,
    fetchWpTukiItems: stepFetchWp,
};