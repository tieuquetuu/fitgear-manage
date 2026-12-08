const fs = require('fs');
const { getModulePaths } = require('../../../config/env');
const { readJsonSafe, writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');
const { flattenCategoryTree, normalizeLegacyProductCategory } = require('../product-category-mapper');

const PATHS = getModulePaths('productCategories');

async function runStep3Diff({ logger, onlyId = '', limit = 0 } = {}) {
    const startedAt = Date.now();
    logger.step(3, 'Đối chiếu danh mục sản phẩm 2 bên -> productCategories-diff.json');

    if (!fs.existsSync(PATHS.legacyRawFile)) {
        throw new Error(`Không tìm thấy ${PATHS.legacyRawFile}. Hãy chạy --step=fetch trước.`);
    }
    if (!fs.existsSync(PATHS.wpRawFile)) {
        throw new Error(`Không tìm thấy ${PATHS.wpRawFile}. Hãy chạy --step=wp trước.`);
    }

    const legacyRaw = readJsonSafe(PATHS.legacyRawFile, []);
    const wpNodes = readJsonSafe(PATHS.wpRawFile, []);
    const cp = readJsonSafe(PATHS.checkpointFile, { synced: {} });

    let flatItems = flattenCategoryTree(legacyRaw);
    if (onlyId) {
        flatItems = flatItems.filter((item) => toCleanString(item.raw.id) === onlyId);
    } else if (limit > 0) {
        flatItems = flatItems.slice(0, limit);
    }

    const wpByLegacyId = new Map();
    for (const wp of wpNodes) {
        const legId = toCleanString(wp?.fitgearLegacyProductCategoryMeta?.info?.id);
        if (legId) wpByLegacyId.set(legId, wp);
    }

    const createList = [];
    const updateList = [];
    const skipList = [];

    for (const item of flatItems) {
        const legacyId = toCleanString(item.raw.id);
        const wpParentId =
            item.parentLegacyId && item.parentLegacyId !== '0'
                ? cp.synced?.[item.parentLegacyId]?.wpId || wpByLegacyId.get(item.parentLegacyId)?.databaseId || null
                : null;

        const normalized = normalizeLegacyProductCategory(item.raw, { wpParentId });
        const existingWp = wpByLegacyId.get(legacyId) || null;

        if (!existingWp) {
            createList.push({
                action: 'create',
                legacyId,
                name: normalized.name,
                depth: item.depth,
                normalized,
            });
            continue;
        }

        const wpInfo = existingWp.fitgearLegacyProductCategoryMeta?.info || {};
        const changedFields = [];
        if (toCleanString(existingWp.name) !== normalized.name) changedFields.push('name');
        if (toCleanString(wpInfo.published) !== normalized.published) changedFields.push('published');
        if (toCleanString(wpInfo.ordering) !== normalized.ordering) changedFields.push('ordering');
        if (toCleanString(wpInfo.home) !== normalized.home) changedFields.push('home');
        if (toCleanString(wpInfo.isSale) !== normalized.isSale) changedFields.push('isSale');

        if (changedFields.length === 0) {
            skipList.push({ legacyId, wpId: existingWp.databaseId, name: normalized.name });
        } else {
            updateList.push({
                action: 'update',
                legacyId,
                wpId: existingWp.databaseId,
                globalId: existingWp.id,
                name: normalized.name,
                changedFields,
                normalized,
            });
        }
    }

    const diffReport = {
        summary: {
            generatedAt: new Date().toISOString(),
            createCount: createList.length,
            updateCount: updateList.length,
            skipCount: skipList.length,
        },
        create: createList,
        update: updateList,
        skip: skipList,
    };

    writeJsonAtomic(PATHS.diffFile, diffReport);
    logger.success(
        `Bước 3 hoàn tất: Tạo mới=${createList.length} | Cập nhật=${updateList.length} | Bỏ qua=${skipList.length} (${formatDuration(Date.now() - startedAt)})`
    );
    return diffReport;
}

module.exports = {
    runStep3Diff,
};
