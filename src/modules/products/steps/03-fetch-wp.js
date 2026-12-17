const { WP_PAGE_SIZE, WP_GRAPHQL_URL } = require('../../../config/env');
const { writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');
const {
    MAX_WP_BATCH_SIZE,
    fetchWpProductsPage,
    fetchWpProductByLegacyId,
    fetchWpProductsByLegacyIds,
} = require('../product-client');
const { mapWpProduct } = require('../product-mapper');

function dedupeNodes(nodes = []) {
    const seen = new Set();
    const out = [];
    for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        const dbId = Number(node.databaseId);
        const key = Number.isInteger(dbId) && dbId > 0 ? `db:${dbId}` : `id:${toCleanString(node.id)}`;
        if (!key || key === 'id:' || seen.has(key)) continue;
        seen.add(key);
        out.push(node);
    }
    return out;
}

async function stepFetchWp({
                               outputFile,
                               pageSize = WP_PAGE_SIZE,
                               onlyId = '',
                               legacyIds = [],
                               force = false,
                               log,
                           } = {}) {
    const startedAt = performance.now();
    const effectivePageSize = Math.max(
        1,
        Math.min(Number(pageSize || WP_PAGE_SIZE || MAX_WP_BATCH_SIZE), MAX_WP_BATCH_SIZE)
    );
    const cleanOnlyId = toCleanString(onlyId);
    const filteredLegacyIds = [...new Set(legacyIds.map((id) => toCleanString(id)).filter(Boolean))];
    const fetchMode = force ? 'full' : 'light';

    log?.step?.(3, `Tải danh sách sản phẩm hiện có trên WordPress CMS [mode=${fetchMode}]`);

    let rawNodes = [];
    let strategy = 'batch-where-legacy-ids';

    if (cleanOnlyId) {
        strategy = 'single-legacy-id';
        log?.dim?.(
            `Chiến lược truy vấn: product(id: "${cleanOnlyId}", idType: LEGACY_PRODUCT_ID) | fetchMode=${fetchMode}`
        );
        const singleNode = await fetchWpProductByLegacyId(cleanOnlyId, {
            full: Boolean(force),
            logger: log,
        });
        if (singleNode) {
            rawNodes.push(singleNode);
        }
    } else if (filteredLegacyIds.length > 0) {
        strategy = 'batch-where-legacy-ids';
        const totalBatches = Math.ceil(filteredLegacyIds.length / effectivePageSize);
        log?.dim?.(
            `GraphQL: ${WP_GRAPHQL_URL} | batchSize=${effectivePageSize} | fetchMode=${fetchMode}`
        );
        log?.dim?.(
            `Chiến lược truy vấn: products(where: { fitgearLegacyProductMeta: { id: [...] } }) cho ${filteredLegacyIds.length} ID (${totalBatches} batch)`
        );

        rawNodes = await fetchWpProductsByLegacyIds(filteredLegacyIds, {
            batchSize: effectivePageSize,
            full: Boolean(force),
            logger: log,
            onBatchComplete: ({
                                  batchIndex,
                                  totalBatches: batches,
                                  batchIdsCount,
                                  batchNodesCount,
                                  totalCollected,
                              }) => {
                log?.progress?.(
                    `Batch ${batchIndex}/${batches} (${batchIdsCount} ID): nhận ${batchNodesCount} sản phẩm (tổng tích lũy: ${totalCollected})`
                );
            },
        });
    } else {
        strategy = 'full-pagination';
        log?.warn?.(
            `Không có danh sách legacyIds từ Bước 2 -> fallback phân trang toàn bộ (fetchMode=${fetchMode}). Nên chạy "--step=variations" trước để lọc theo ID nhanh hơn.`
        );
        log?.dim?.(`GraphQL: ${WP_GRAPHQL_URL} (pageSize=${effectivePageSize})`);

        let after = null;
        let hasNextPage = true;
        let page = 1;

        while (hasNextPage) {
            const conn = await fetchWpProductsPage({
                first: effectivePageSize,
                after,
                full: Boolean(force),
                logger: log,
            });
            const pageNodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
            rawNodes.push(...pageNodes);

            log?.progress?.(
                `Trang ${page}: nhận ${pageNodes.length} sản phẩm (tổng tích lũy: ${rawNodes.length})`
            );

            const nextCursor = conn?.pageInfo?.endCursor ? String(conn.pageInfo.endCursor) : null;
            hasNextPage = Boolean(conn?.pageInfo?.hasNextPage) && Boolean(nextCursor) && nextCursor !== after;
            after = nextCursor;
            page += 1;
        }
    }

    const dedupedNodes = dedupeNodes(rawNodes);
    const items = dedupedNodes.map(mapWpProduct);
    const mappedLegacyCount = items.filter((p) => Boolean(p.info.id)).length;

    const payload = {
        fetchedAt: new Date().toISOString(),
        source: 'wp-graphql',
        strategy,
        fetchMode,
        pageSize: effectivePageSize,
        requestedLegacyIdsCount: cleanOnlyId ? 1 : filteredLegacyIds.length,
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
        `Hoàn tất Bước 3 [${strategy} | ${fetchMode}]: ${items.length} sản phẩm trên WordPress (${mappedLegacyCount} đã gắn legacy ID) [${elapsed}]`
    );

    return payload;
}

module.exports = {
    stepFetchWp,
    fetchWpProducts: stepFetchWp,
};