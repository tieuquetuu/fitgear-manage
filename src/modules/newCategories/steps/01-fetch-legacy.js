const { getModulePaths, LEGACY_ENDPOINTS } = require('../../../config/env');
const { writeJsonAtomic, toCleanString } = require('../../../core/transform');
const { createNewCategoryClient } = require('../new-category-client');
const { flattenLegacyCategories, mapLegacyCategoryItem } = require('../new-category-mapper');

async function runStepFetchLegacy(options = {}, logger = null) {
    const paths = getModulePaths('newCategories');
    const client = createNewCategoryClient({ logger });
    const debugPayload = Boolean(options.debugPayload);

    if (logger) {
        logger.step(1, `Tải danh mục bài viết từ hệ thống cũ (${LEGACY_ENDPOINTS.GET_NEW_CATEGORIES})`);
    }

    const rawResponse = await client.fetchLegacyCategories();
    const flatRawItems = flattenLegacyCategories(rawResponse);

    if (flatRawItems.length === 0) {
        if (logger) {
            logger.warn(`API ${LEGACY_ENDPOINTS.GET_NEW_CATEGORIES} trả về 0 bản ghi.`);
        }
    } else if (logger) {
        logger.dim(`Cấu trúc keys bản ghi đầu tiên từ API cũ: [${Object.keys(flatRawItems[0]).join(', ')}]`);
    }

    let mappedItems = flatRawItems.map((raw) => mapLegacyCategoryItem(raw));

    const onlyId = toCleanString(options.onlyId);
    const limit = Math.max(0, Number(options.limit || 0));

    if (onlyId) {
        mappedItems = mappedItems.filter((item) => item.legacyId === onlyId);
        if (logger) {
            logger.info(`Áp dụng bộ lọc --id=${onlyId}: còn ${mappedItems.length} danh mục.`);
        }
    } else if (limit > 0) {
        mappedItems = mappedItems.slice(0, limit);
        if (logger) {
            logger.info(`Áp dụng bộ lọc --limit=${limit}: lấy ${mappedItems.length} danh mục đầu tiên.`);
        }
    }

    if (debugPayload && logger && mappedItems.length > 0) {
        logger.info(`[DEBUG-PAYLOAD] Dữ liệu đã ánh xạ (mẫu ${Math.min(3, mappedItems.length)} bản ghi):\n${JSON.stringify(mappedItems.slice(0, 3), null, 2)}`);
    }

    const rootCount = mappedItems.filter((item) => item.isRoot).length;
    const childCount = mappedItems.length - rootCount;

    const outputPayload = {
        fetchedAt: new Date().toISOString(),
        endpoint: LEGACY_ENDPOINTS.GET_NEW_CATEGORIES,
        totalRaw: flatRawItems.length,
        totalSelected: mappedItems.length,
        rootCount,
        childCount,
        items: mappedItems,
    };

    writeJsonAtomic(paths.legacyRawFile, outputPayload);

    if (logger) {
        logger.success(
            `Đã lưu ${mappedItems.length} danh mục cũ (${rootCount} gốc, ${childCount} con) -> ${paths.legacyRawFile}`
        );
    }

    return outputPayload;
}

module.exports = {
    runStepFetchLegacy,
};