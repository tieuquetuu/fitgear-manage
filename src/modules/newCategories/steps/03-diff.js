const { getModulePaths } = require('../../../config/env');
const { readJsonSafe, writeJsonAtomic, toCleanString } = require('../../../core/transform');
const {
    INFO_FIELDS,
    GOOGLE_FIELDS,
    normalizeLegacySlug,
} = require('../new-category-mapper');

/**
 * Sắp xếp danh mục theo thứ tự cha -> con (Topological / Level-order Sort)
 * để đảm bảo danh mục gốc luôn được tạo trước danh mục con.
 */
function sortCategoriesParentFirst(items, logger = null) {
    const itemById = new Map();
    for (const item of items) {
        itemById.set(item.legacyId, item);
    }

    const depthMemo = new Map();

    function computeDepth(legacyId, visiting = new Set()) {
        if (depthMemo.has(legacyId)) {
            return depthMemo.get(legacyId);
        }

        const item = itemById.get(legacyId);
        if (!item || !item.parentLegacyId || item.parentLegacyId === legacyId) {
            depthMemo.set(legacyId, 0);
            return 0;
        }

        if (visiting.has(legacyId)) {
            if (logger) {
                logger.warn(`Phát hiện vòng lặp quan hệ cha-con tại danh mục ID=${legacyId} -> đặt về cấp gốc.`);
            }
            depthMemo.set(legacyId, 0);
            return 0;
        }

        if (!itemById.has(item.parentLegacyId)) {
            depthMemo.set(legacyId, 0);
            return 0;
        }

        visiting.add(legacyId);
        const parentDepth = computeDepth(item.parentLegacyId, visiting);
        visiting.delete(legacyId);

        const depth = parentDepth + 1;
        depthMemo.set(legacyId, depth);
        return depth;
    }

    return items
        .map((item) => ({
            ...item,
            treeDepth: computeDepth(item.legacyId),
        }))
        .sort((a, b) => {
            if (a.treeDepth !== b.treeDepth) {
                return a.treeDepth - b.treeDepth;
            }
            const ordA = Number(a.meta?.info?.ordering);
            const ordB = Number(b.meta?.info?.ordering);
            if (!Number.isNaN(ordA) && !Number.isNaN(ordB) && ordA !== ordB) {
                return ordA - ordB;
            }
            const idA = Number(a.legacyId);
            const idB = Number(b.legacyId);
            if (!Number.isNaN(idA) && !Number.isNaN(idB) && idA !== idB) {
                return idA - idB;
            }
            return a.legacyId.localeCompare(b.legacyId);
        });
}

/**
 * Đối chiếu chi tiết từng trường giữa dữ liệu cũ và bản ghi WP hiện tại.
 */
function detectCategoryFieldChanges(legacyItem, wpItem, wpByLegacyId, legacyIdSet) {
    const changes = [];

    // 1. Đối chiếu các trường chuẩn của WordPress Category
    if (toCleanString(legacyItem.wpCore.name) !== toCleanString(wpItem.wpCore.name)) {
        changes.push({
            field: 'wp.name',
            from: wpItem.wpCore.name,
            to: legacyItem.wpCore.name,
        });
    }

    if (legacyItem.wpCore.slug) {
        const expectedSlug = normalizeLegacySlug(legacyItem.wpCore.slug);
        const currentSlug = normalizeLegacySlug(wpItem.wpCore.slug);
        if (expectedSlug && expectedSlug !== currentSlug) {
            changes.push({
                field: 'wp.slug',
                from: wpItem.wpCore.slug,
                to: legacyItem.wpCore.slug,
            });
        }
    }

    if (toCleanString(legacyItem.wpCore.description) !== toCleanString(wpItem.wpCore.description)) {
        changes.push({
            field: 'wp.description',
            from: wpItem.wpCore.description,
            to: legacyItem.wpCore.description,
        });
    }

    // Kiểm tra thay đổi quan hệ cha - con
    const currentWpParentDbId = Number(wpItem.wpCore.parentDatabaseId || 0);
    if (!legacyItem.parentLegacyId) {
        if (currentWpParentDbId > 0) {
            changes.push({
                field: 'wp.parentDatabaseId',
                from: currentWpParentDbId,
                to: 0,
            });
        }
    } else {
        const parentOnWp = wpByLegacyId.get(legacyItem.parentLegacyId);
        if (parentOnWp && parentOnWp.databaseId > 0) {
            if (currentWpParentDbId !== parentOnWp.databaseId) {
                changes.push({
                    field: 'wp.parentDatabaseId',
                    from: currentWpParentDbId,
                    to: parentOnWp.databaseId,
                });
            }
        } else if (legacyIdSet.has(legacyItem.parentLegacyId)) {
            changes.push({
                field: 'wp.parentDatabaseId',
                from: currentWpParentDbId,
                to: `pending_parent:${legacyItem.parentLegacyId}`,
            });
        }
    }

    // 2. Đối chiếu nhóm ACF fitgearLegacyNewCategoryMeta.info
    for (const field of INFO_FIELDS) {
        const oldVal = toCleanString(wpItem.meta?.info?.[field]);
        const newVal = toCleanString(legacyItem.meta?.info?.[field]);
        if (oldVal !== newVal) {
            changes.push({
                field: `meta.info.${field}`,
                from: oldVal,
                to: newVal,
            });
        }
    }

    // 3. Đối chiếu nhóm ACF fitgearLegacyNewCategoryMeta.google
    for (const field of GOOGLE_FIELDS) {
        const oldVal = toCleanString(wpItem.meta?.google?.[field]).replace(/\r\n/g, '\n');
        const newVal = toCleanString(legacyItem.meta?.google?.[field]).replace(/\r\n/g, '\n');
        if (oldVal !== newVal) {
            changes.push({
                field: `meta.google.${field}`,
                from: oldVal,
                to: newVal,
            });
        }
    }

    return changes;
}

async function runStepDiff(options = {}, logger = null) {
    const paths = getModulePaths('newCategories');
    const forceUpdate = Boolean(options.force);
    const debugPayload = Boolean(options.debugPayload);
    const onlyId = toCleanString(options.onlyId);
    const limit = Math.max(0, Number(options.limit || 0));

    if (logger) {
        logger.step(3, `Phân tầng cha-con & đối chiếu thay đổi dữ liệu (Diff)${forceUpdate ? ' [FORCE]' : ''}`);
    }

    const legacyData = readJsonSafe(paths.legacyRawFile, null);
    if (!legacyData || !Array.isArray(legacyData.items)) {
        throw new Error(
            `Không tìm thấy dữ liệu cũ tại ${paths.legacyRawFile}. Hãy chạy bước fetch trước.`
        );
    }

    const wpData = readJsonSafe(paths.wpRawFile, null);
    if (!wpData || !Array.isArray(wpData.items)) {
        throw new Error(
            `Không tìm thấy dữ liệu WordPress tại ${paths.wpRawFile}. Hãy chạy bước wp trước.`
        );
    }

    const wpByLegacyId = new Map();
    const wpBySlug = new Map();
    for (const wpItem of wpData.items) {
        if (wpItem.legacyId) {
            wpByLegacyId.set(wpItem.legacyId, wpItem);
        }
        const normSlug = normalizeLegacySlug(wpItem.wpCore?.slug);
        if (normSlug && !wpBySlug.has(normSlug)) {
            wpBySlug.set(normSlug, wpItem);
        }
    }

    // Sắp xếp toàn bộ cây cha -> con trước khi áp dụng bộ lọc --id / --limit
    const fullSortedItems = sortCategoriesParentFirst(legacyData.items, logger);
    const legacyIdSet = new Set(fullSortedItems.map((i) => i.legacyId));

    let targetItems = fullSortedItems;
    if (onlyId) {
        targetItems = targetItems.filter((item) => item.legacyId === onlyId);
        if (logger) {
            logger.info(`Diff lọc theo --id=${onlyId}: ${targetItems.length} danh mục.`);
        }
    } else if (limit > 0) {
        targetItems = targetItems.slice(0, limit);
        if (logger) {
            logger.info(`Diff lọc theo --limit=${limit}: ${targetItems.length} danh mục.`);
        }
    }

    const createList = [];
    const updateList = [];
    const unchangedList = [];
    const orderedQueue = [];

    for (const item of targetItems) {
        const existingWp = wpByLegacyId.get(item.legacyId) || null;

        if (!existingWp) {
            const normSlug = normalizeLegacySlug(item.wpCore.slug);
            const slugCollision = normSlug ? wpBySlug.get(normSlug) : null;
            if (slugCollision && !slugCollision.legacyId && logger) {
                logger.warn(
                    `Danh mục mới "${item.wpCore.name}" (legacyId=${item.legacyId}) có slug "${item.wpCore.slug}" trùng với WP Category chưa gắn legacyId (databaseId=${slugCollision.databaseId}).`
                );
            }

            const entry = {
                action: 'create',
                legacyId: item.legacyId,
                parentLegacyId: item.parentLegacyId,
                treeDepth: item.treeDepth,
                name: item.wpCore.name,
                slug: item.wpCore.slug,
                wpTarget: null,
                changedFields: [],
                item,
            };
            createList.push(entry);
            orderedQueue.push(entry);
            continue;
        }

        const changes = detectCategoryFieldChanges(item, existingWp, wpByLegacyId, legacyIdSet);
        const wpTarget = {
            id: existingWp.id,
            databaseId: existingWp.databaseId,
            currentParentDatabaseId: existingWp.wpCore.parentDatabaseId || 0,
        };

        if (changes.length > 0 || forceUpdate) {
            const entry = {
                action: 'update',
                legacyId: item.legacyId,
                parentLegacyId: item.parentLegacyId,
                treeDepth: item.treeDepth,
                name: item.wpCore.name,
                slug: item.wpCore.slug,
                wpTarget,
                changedFields: changes.length > 0
                    ? changes
                    : [{ field: '__force__', from: null, to: 'force=true' }],
                item,
            };
            updateList.push(entry);
            orderedQueue.push(entry);
        } else {
            unchangedList.push({
                action: 'unchanged',
                legacyId: item.legacyId,
                parentLegacyId: item.parentLegacyId,
                treeDepth: item.treeDepth,
                name: item.wpCore.name,
                slug: item.wpCore.slug,
                wpDatabaseId: existingWp.databaseId,
                wpTarget,
                item,
            });
        }
    }

    if (debugPayload && logger) {
        for (const entry of orderedQueue) {
            logger.info(
                `[DEBUG-PAYLOAD] Diff ${entry.action.toUpperCase()} ID=${entry.legacyId} ("${entry.name}"):\n${JSON.stringify(
                    {
                        action: entry.action,
                        wpTarget: entry.wpTarget,
                        changedFields: entry.changedFields,
                    },
                    null,
                    2
                )}`
            );
        }
    }

    const diffPayload = {
        generatedAt: new Date().toISOString(),
        forceMode: forceUpdate,
        summary: {
            totalLegacy: targetItems.length,
            toCreate: createList.length,
            toUpdate: updateList.length,
            unchanged: unchangedList.length,
        },
        orderedQueue,
        create: createList,
        update: updateList,
        unchanged: unchangedList,
    };

    writeJsonAtomic(paths.diffFile, diffPayload);

    if (logger) {
        logger.success(
            `Kết quả Diff: Tạo mới=${createList.length} | Cập nhật=${updateList.length} | Không đổi=${unchangedList.length} -> ${paths.diffFile}`
        );
    }

    return diffPayload;
}

module.exports = {
    runStepDiff,
    sortCategoriesParentFirst,
    detectCategoryFieldChanges,
};