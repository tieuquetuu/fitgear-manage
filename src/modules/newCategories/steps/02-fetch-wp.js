const { getModulePaths, WP_PAGE_SIZE } = require('../../../config/env');
const { graphqlRequest, ensureGraphQLAuthenticated } = require('../../../services/wp-graphql');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');

const PATHS = getModulePaths('newCategories');

const GET_WP_CATEGORIES_QUERY = `
  query GetAllWpCategories($first: Int!, $after: String) {
    categories(first: $first, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        databaseId
        name
        slug
        description
        parentDatabaseId
      }
    }
  }
`;

async function runStep2FetchWp({ logger, pageSize = WP_PAGE_SIZE, limit = 0 } = {}) {
    const startedAt = Date.now();
    logger.step(2, 'Lấy danh sách chuyên mục bài viết (categories) trên WPGraphQL -> wp-newCategories.json');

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
            GET_WP_CATEGORIES_QUERY,
            { first: batchSize, after },
            { logger, label: `GetWpCategories(page=${pageNum})` }
        );

        const conn = data?.categories;
        const pageNodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
        nodes.push(...pageNodes);

        hasNextPage = Boolean(conn?.pageInfo?.hasNextPage);
        after = conn?.pageInfo?.endCursor || null;

        logger.progress(`Trang WP #${pageNum}: nhận ${pageNodes.length} chuyên mục | Tổng: ${nodes.length}`);
        if (pageNodes.length === 0) break;
    }

    writeJsonAtomic(PATHS.wpRawFile, nodes);
    logger.success(
        `Bước 2 hoàn tất: Đã lưu ${nodes.length} chuyên mục web mới vào ${PATHS.wpRawFile} (${formatDuration(Date.now() - startedAt)})`
    );
    return nodes;
}

module.exports = {
    runStep2FetchWp,
};
