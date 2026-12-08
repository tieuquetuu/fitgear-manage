const fs = require('fs');
const path = require('path');

function saveJson(filePath, data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function computeChanges(legacy, wp) {
    const wpHasImage = Boolean(String(wp?.info?.image ?? '').trim());

    const pairs = [
        ['name', legacy.name, wp.name],
        ['info.name', legacy.info.name, wp.info.name],
        ['info.id', legacy.info.id, wp.info.id],
        ['info.key', legacy.info.key, wp.info.key],
        ['info.published', legacy.info.published, wp.info.published],
        ['info.isSale', legacy.info.isSale, wp.info.isSale],
        ['info.link', legacy.info.link, wp.info.link],
        ['info.parent', legacy.info.parent, wp.info.parent],
        ['google.title', legacy.google.title, wp.google.title],
        ['google.keywords', legacy.google.keywords, wp.google.keywords],
        ['google.description', legacy.google.description, wp.google.description],
    ];

    // Chỉ so sánh image nếu thương hiệu trên WordPress chưa có ảnh
    if (!wpHasImage) {
        pairs.push(['info.image', legacy.info.image, wp.info.image]);
    }

    const changes = [];
    for (const [field, nextVal, prevVal] of pairs) {
        if (String(nextVal ?? '') !== String(prevVal ?? '')) {
            changes.push({
                field,
                from: prevVal ?? '',
                to: nextVal ?? '',
            });
        }
    }
    return changes;
}

function stepDiff(legacyItems = [], wpItems = [], { outputFile, onlyId = null, force = false, log } = {}) {
    const byLegacyId = new Map();
    const bySlug = new Map();

    for (const wp of wpItems) {
        if (wp?.info?.id) {
            byLegacyId.set(String(wp.info.id).trim(), wp);
        }
        if (wp?.slug) {
            bySlug.set(String(wp.slug).trim().toLowerCase(), wp);
        }
    }

    const targetItems = onlyId
        ? legacyItems.filter((item) => item.legacyId === String(onlyId).trim())
        : legacyItems;

    const toCreate = [];
    const toUpdate = [];
    const skipped = [];

    for (const legacy of targetItems) {
        const matched =
            byLegacyId.get(legacy.legacyId) ||
            bySlug.get(legacy.slug.toLowerCase()) ||
            null;

        if (!matched) {
            toCreate.push({
                action: 'create',
                legacyId: legacy.legacyId,
                name: legacy.name,
                slug: legacy.slug,
                data: legacy,
            });
            continue;
        }

        const changes = computeChanges(legacy, matched);
        if (changes.length === 0 && !force) {
            skipped.push({
                action: 'skip',
                legacyId: legacy.legacyId,
                wpId: matched.wpId,
                databaseId: matched.databaseId,
                name: legacy.name,
                slug: matched.slug || legacy.slug,
            });
        } else {
            toUpdate.push({
                action: 'update',
                legacyId: legacy.legacyId,
                wpId: matched.wpId,
                databaseId: matched.databaseId,
                name: legacy.name,
                slug: matched.slug || legacy.slug,
                changes: changes.length > 0 ? changes : [{ field: '_force', from: '', to: 'true' }],
                existingWp: matched,
                data: legacy,
            });
        }
    }

    const diffResult = {
        generatedAt: new Date().toISOString(),
        summary: {
            totalLegacy: targetItems.length,
            totalWp: wpItems.length,
            create: toCreate.length,
            update: toUpdate.length,
            skip: skipped.length,
        },
        toCreate,
        toUpdate,
        skipped,
    };

    if (outputFile) {
        saveJson(outputFile, diffResult);
    }

    log?.info?.(
        `Kết quả diff: tạo mới=${toCreate.length}, cập nhật=${toUpdate.length}, bỏ qua=${skipped.length}`
    );

    return diffResult;
}

module.exports = {
    stepDiff,
    diffBrands: stepDiff,
};