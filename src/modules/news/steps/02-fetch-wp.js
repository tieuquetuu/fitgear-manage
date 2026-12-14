const {
    WP_GRAPHQL_URL,
    SHARED_FILES,
    getModulePaths,
} = require('../../../config/env');
const {
    toCleanString,
    writeJsonAtomic,
    formatDuration,
} = require('../../../core/transform');
const { ensureGraphQLAuthenticated } = require('../../../services/wp-graphql');
const { fetchAllWpPosts, DEFAULT_POSTS_PAGE_SIZE } = require('../news-client');

async function step02FetchWp(opts = {}, logger = null) {
    const startTime = Date.now();
    const paths = getModulePaths('news');

    if (logger) {
        logger.step(2, 'Tải danh sách bài viết hiện có trên WordPress CMS');
        logger.dim(`GraphQL: ${WP_GRAPHQL_URL} (pageSize=${DEFAULT_POSTS_PAGE_SIZE})`);
    }

    await ensureGraphQLAuthenticated(logger);

    const posts = await fetchAllWpPosts({
        pageSize: DEFAULT_POSTS_PAGE_SIZE,
        logger,
    });

    const legacyToWpMap = {};
    let unmappedCount = 0;

    for (const post of posts) {
        const legacyId = toCleanString(post?.fitgearLegacyNewMeta?.info?.id);
        const dbId = Number(post?.databaseId || 0);
        if (legacyId && dbId > 0) {
            legacyToWpMap[legacyId] = dbId;
        } else {
            unmappedCount += 1;
        }
    }

    const wpPayload = {
        fetchedAt: new Date().toISOString(),
        graphqlUrl: WP_GRAPHQL_URL,
        total: posts.length,
        mappedCount: Object.keys(legacyToWpMap).length,
        unmappedCount,
        items: posts,
    };

    writeJsonAtomic(paths.wpRawFile, wpPayload);

    const checkpointPayload = {
        updatedAt: new Date().toISOString(),
        totalMapped: Object.keys(legacyToWpMap).length,
        map: legacyToWpMap,
    };
    writeJsonAtomic(SHARED_FILES.NEWS_CHECKPOINT, checkpointPayload);

    if (logger) {
        logger.success(
            `Đã tải ${posts.length} bài viết từ WordPress (khớp ${Object.keys(legacyToWpMap).length} legacyId, ${unmappedCount} bài chưa gắn legacyId) (${formatDuration(Date.now() - startTime)})`
        );
    }

    return {
        wpPayload,
        legacyToWpMap,
    };
}

module.exports = {
    step02FetchWp,
};