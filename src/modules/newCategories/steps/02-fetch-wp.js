const { getModulePaths } = require('../../../config/env');
const { writeJsonAtomic } = require('../../../core/transform');
const { ensureGraphQLAuthenticated } = require('../../../services/wp-graphql');
const { createNewCategoryClient } = require('../new-category-client');
const { mapWpCategoryNode } = require('../new-category-mapper');

function buildSharedCheckpointPayload(mappedWpItems) {
    const byLegacyId = {};
    const map = {};

    for (const item of mappedWpItems) {
        if (!item.legacyId || !item.databaseId) continue;
        byLegacyId[item.legacyId] = {
            legacyId: item.legacyId,
            databaseId: item.databaseId,
            globalId: item.id,
            name: item.wpCore.name,
            slug: item.wpCore.slug,
            parentLegacyId: item.parentLegacyId || '0',
            parentDatabaseId: item.wpCore.parentDatabaseId || 0,
        };
        map[item.legacyId] = item.databaseId;
    }

    return {
        updatedAt: new Date().toISOString(),
        totalMapped: Object.keys(map).length,
        byLegacyId,
        map,
    };
}

async function runStepFetchWp(options = {}, logger = null) {
    const paths = getModulePaths('newCategories');
    const client = createNewCategoryClient({ logger });

    if (logger) {
        logger.step(2, 'Tải danh mục bài viết hiện có từ WordPress (WPGraphQL)');
    }

    await ensureGraphQLAuthenticated(logger, false);

    const rawWpNodes = await client.fetchAllWpCategories();
    const mappedItems = rawWpNodes.map((node) => mapWpCategoryNode(node));

    const mappedWithLegacyId = mappedItems.filter((item) => item.legacyId !== '');
    const unmappedItems = mappedItems.filter((item) => item.legacyId === '');

    const outputPayload = {
        fetchedAt: new Date().toISOString(),
        totalWpCategories: mappedItems.length,
        totalMappedLegacy: mappedWithLegacyId.length,
        totalUnmapped: unmappedItems.length,
        items: mappedItems,
    };

    writeJsonAtomic(paths.wpRawFile, outputPayload);

    const checkpointPayload = buildSharedCheckpointPayload(mappedWithLegacyId);
    writeJsonAtomic(paths.checkpointFile, checkpointPayload);

    if (logger) {
        logger.success(
            `Đã tải ${mappedItems.length} WP Categories (${mappedWithLegacyId.length} đã gắn legacyId, ${unmappedItems.length} chưa gắn) -> ${paths.wpRawFile}`
        );
    }

    return outputPayload;
}

module.exports = {
    runStepFetchWp,
    buildSharedCheckpointPayload,
};