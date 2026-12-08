const { getModulePaths, WP_PAGE_SIZE } = require('../../../config/env');
const { graphqlRequest, ensureGraphQLAuthenticated } = require('../../../services/wp-graphql');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');

const PATHS = getModulePaths('productCategories');

const GET_WP_PRODUCT_CATEGORIES_QUERY = `
  query GetAllWpProductCategories($first: Int!, $after: String) {
    productCategories(first: $first, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        databaseId
        name
        slug
        parentDatabaseId
        fitgearLegacyProductCategoryMeta {
          info {
            id
            name
            key
            type
            parent
            published
            isSale
            home
            ordering
            image
            ads
            icon
            icon2
          }
          google {
            title
            keywords
            description
          }
        }
      }
    }
  }
`;

async function runStep2FetchWp({ logger, pageSize = WP_PAGE_SIZE, limit = 0 } = {}) {
    const startedAt = Date.now();
    logger.step(2, 'Lấy danh sách danh mục sản phẩm trên web mới qua WooGraphQL -> wp-productCategories.json');

    await ensureGraphQLAuthenticated(logger);

    const nodes = [];
    let after = null;
    let hasNextPage = true;
    let pageNum = 0;

    while (hasNextPage) {
        pageNum++;
        const batchSize = limit > 0 ? Math.min(pageSize, limit - nodes.length) : pageSize;
        if (batchSize <= 0) break;

        const data = await graphqlRequest(
            GET_WP_PRODUCT_CATEGORIES_QUERY,
            { first: batchSize, after },
            { logger, label: `GetWpProductCategories(page=${pageNum})` }
        );

        const conn = data?.productCategories;
        const pageNodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
        nodes.push(...pageNodes);

        hasNextPage = Boolean(conn?.pageInfo?.hasNextPage);
        after = conn?.pageInfo?.endCursor || null;

        logger.progress(`Trang WP #${pageNum}: nhận ${pageNodes.length} danh mục | Tổng: ${nodes.length}`);
        if (pageNodes.length === 0) break;
    }

    writeJsonAtomic(PATHS.wpRawFile, nodes);
    logger.success(
        `Bước 2 hoàn tất: Đã lưu ${nodes.length} danh mục web mới vào ${PATHS.wpRawFile} (${formatDuration(Date.now() - startedAt)})`
    );
    return nodes;
}

module.exports = {
    runStep2FetchWp,
};
