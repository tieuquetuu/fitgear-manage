const fs = require('fs');
const { getModulePaths } = require('../../../config/env');
const { readJsonSafe, writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');
const { normalizeLegacyNewCategory } = require('../new-category-mapper');

const PATHS = getModulePaths('newCategories');

async function runStep3Diff({ logger, onlyId = '', limit = 0 } = {}) {
    const startedAt = Date.now();
    logger.step(3, 'Đối chiếu danh mục tin tức 2 bên -> newCategories-diff.json');

    if (!fs.existsSync(PATHS.legacyRawFile)) {
        throw new Error(`Không tìm thấy ${PATHS.legacyRawFile}. Hãy chạy --step=fetch trước.`);
    }
    if (!fs.existsSync(PATHS.wpRawFile)) {
        throw new Error(`Không tìm thấy ${PATHS.wpRawFile}. Hãy chạy --step=wp trước.`);
    }

    let legacyRows = readJsonSafe(PATHS.legacyRawFile, []);
    const wpNodes = readJsonSafe(PATHS.wpRawFile, []);
    const cp = readJsonSafe(PATHS.checkpointFile, { synced: {} });

    if (onlyId) {
        legacyRows = legacyRows.filter((item) => toCleanString(item.id) === onlyId);
    } else if (limit > 0) {
        legacyRows = legacyRows.slice(0, limit);
    }

    const wpBySlug = new Map();
    for (const wp of wpNodes) {
        if (wp.slug) wpBySlug.set(String(wp.slug).toLowerCase(), wp);
    }

    const createList = [];
    const updateList = [];
    const skipList = [];

    for (const raw of legacyRows) {
        const legacyId = toCleanString(raw.id);
        const parentLegacyId = toCleanString(raw._parent ?? raw.parent, '0');
        const wpParentId =
            parentLegacyId && parentLegacyId !== '0'
                ? cp.synced?.[parentLegacyId]?.wpId || null
                : null;

        const normalized = normalizeLegacyNewCategory(raw, { wpParentId });
        const syncedEntry = cp.synced?.[legacyId];
        const existingWp =
            (syncedEntry?.wpId && wpNodes.find((n) => Number(n.databaseId) === Number(syncedEntry.wpId))) ||
            (normalized.slug ? wpBySlug.get(normalized.slug.toLowerCase()) : null) ||
            null;

        if (!existingWp) {
            createList.push({
                action: 'create',
                legacyId,
                name: normalized.name,
                normalized,
            });
            continue;
        }

        const changedFields = [];
        if (toCleanString(existingWp.name) !== normalized.name) changedFields.push('name');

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
