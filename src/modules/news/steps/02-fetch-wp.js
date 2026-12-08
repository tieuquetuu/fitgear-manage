const { getModulePaths, WP_PAGE_SIZE } = require('../../../config/env');
const { graphqlRequest, ensureGraphQLAuthenticated } = require('../../../services/wp-graphql');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');

const PATHS = getModulePaths('news');

const GET_WP_POSTS_QUERY = `
  query GetAllWpPosts($first: Int!, $after: String) {
    posts(first: $first, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        databaseId
        title
        slug
        status
        date
        content(format: RAW)
        excerpt(format: RAW)
        categories(first: 20) {
          nodes {
            id
            databaseId
            name
            slug
          }
        }
      }
    }
  }
`;

async function runStep2FetchWp({ logger, pageSize = WP_PAGE_SIZE, limit = 0 } = {}) {
    const startedAt = Date.now();
    logger.step(2, 'Lấy danh sách bài viết (posts) trên WPGraphQL -> wp-news.json');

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
            GET_WP_POSTS_QUERY,
            { first: batchSize, after },
            { logger, label: `GetWpPosts(page=${pageNum})` }
        );

        const conn = data?.posts;
        const pageNodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
        nodes.push(...pageNodes);

        hasNextPage = Boolean(conn?.pageInfo?.hasNextPage);
        after = conn?.pageInfo?.endCursor || null;

        logger.progress(`Trang WP #${pageNum}: nhận ${pageNodes.length} bài viết | Tổng: ${nodes.length}`);
        if (pageNodes.length === 0) break;
    }

    writeJsonAtomic(PATHS.wpRawFile, nodes);
    logger.success(
        `Bước 2 hoàn tất: Đã lưu ${nodes.length} bài viết web mới vào ${PATHS.wpRawFile} (${formatDuration(Date.now() - startedAt)})`
    );
    return nodes;
}

module.exports = {
    runStep2FetchWp,
};
