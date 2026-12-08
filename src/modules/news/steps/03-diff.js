const fs = require('fs');
const { getModulePaths, SHARED_FILES, WP_BASE_URL } = require('../../../config/env');
const {
    readJsonSafe,
    writeJsonAtomic,
    toCleanString,
    normalizeHtmlForCompare,
    formatDuration,
} = require('../../../core/transform');
const { normalizeLegacyNews } = require('../news-mapper');

const PATHS = getModulePaths('news');

async function runStep3Diff({ logger, onlyId = '', limit = 0 } = {}) {
    const startedAt = Date.now();
    logger.step(3, 'Đối chiếu tin tức 2 bên -> news-diff.json');

    if (!fs.existsSync(PATHS.legacyRawFile)) {
        throw new Error(`Không tìm thấy ${PATHS.legacyRawFile}. Hãy chạy --step=fetch trước.`);
    }
    if (!fs.existsSync(PATHS.wpRawFile)) {
        throw new Error(`Không tìm thấy ${PATHS.wpRawFile}. Hãy chạy --step=wp trước.`);
    }

    let legacyRows = readJsonSafe(PATHS.legacyRawFile, []);
    const wpNodes = readJsonSafe(PATHS.wpRawFile, []);
    const newsCp = readJsonSafe(PATHS.checkpointFile, { synced: {} });
    const newCatCp = readJsonSafe(SHARED_FILES.NEW_CATEGORIES_CHECKPOINT, { synced: {} });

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
        const catLegacyId = toCleanString(raw._category_id ?? raw.category_id);
        const wpCategoryId = catLegacyId ? newCatCp.synced?.[catLegacyId]?.wpId || null : null;

        const normalized = normalizeLegacyNews(raw, { wpCategoryId });
        const syncedEntry = newsCp.synced?.[legacyId];
        const existingWp =
            (syncedEntry?.wpId && wpNodes.find((n) => Number(n.databaseId) === Number(syncedEntry.wpId))) ||
            (normalized.slug ? wpBySlug.get(normalized.slug.toLowerCase()) : null) ||
            null;

        if (!existingWp) {
            createList.push({
                action: 'create',
                legacyId,
                name: normalized.title,
                normalized,
            });
            continue;
        }

        const changedFields = [];
        if (toCleanString(existingWp.title) !== normalized.title) changedFields.push('title');
        if (
            normalizeHtmlForCompare(existingWp.content || '', WP_BASE_URL) !==
            normalizeHtmlForCompare(normalized.content || '', WP_BASE_URL)
        ) {
            changedFields.push('content');
        }

        if (changedFields.length === 0) {
            skipList.push({ legacyId, wpId: existingWp.databaseId, name: normalized.title });
        } else {
            updateList.push({
                action: 'update',
                legacyId,
                wpId: existingWp.databaseId,
                globalId: existingWp.id,
                name: normalized.title,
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
