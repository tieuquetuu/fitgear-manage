const { writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');

function computeChanges(legacy, wp) {
    const wpHasThumbnail = Boolean(Number(wp?.thumbnailId) > 0 || toCleanString(wp?.thumbnailUrl));
    const wpHasMetaImage = Boolean(toCleanString(wp?.info?.image));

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

    if (!wpHasMetaImage) {
        pairs.push(['info.image', legacy.info.image, wp.info.image]);
    }

    const changes = [];
    for (const [field, nextVal, prevVal] of pairs) {
        if (toCleanString(nextVal) !== toCleanString(prevVal)) {
            changes.push({
                field,
                from: prevVal ?? '',
                to: nextVal ?? '',
            });
        }
    }

    if (!wpHasThumbnail && toCleanString(legacy.info.image)) {
        changes.push({
            field: 'image.src',
            from: '',
            to: legacy.info.image,
        });
    }

    return changes;
}

function stepDiff(legacyItems = [], wpItems = [], { outputFile, onlyId = '', force = false, log } = {}) {
    const startedAt = performance.now();
    log?.step?.(3, 'Đối chiếu dữ liệu Legacy <-> WordPress (Diff)');

    const byLegacyId = new Map();
    const bySlug = new Map();

    for (const wp of wpItems) {
        if (wp?.info?.id) {
            byLegacyId.set(toCleanString(wp.info.id), wp);
        }
        if (wp?.slug) {
            bySlug.set(toCleanString(wp.slug).toLowerCase(), wp);
        }
    }

    const targetId = toCleanString(onlyId);
    const targetItems = targetId
        ? legacyItems.filter((item) => toCleanString(item.legacyId) === targetId)
        : legacyItems;

    if (targetId) {
        log?.info?.(`Lọc theo --id=${targetId}: tìm thấy ${targetItems.length}/${legacyItems.length} thương hiệu.`);
        if (targetItems.length === 0) {
            log?.warn?.(`Không tìm thấy thương hiệu có ID=${targetId} trong dữ liệu website cũ.`);
        }
    }

    const toCreate = [];
    const toUpdate = [];
    const skipped = [];

    for (const legacy of targetItems) {
        const matched =
            byLegacyId.get(toCleanString(legacy.legacyId)) ||
            bySlug.get(toCleanString(legacy.slug).toLowerCase()) ||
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
        writeJsonAtomic(outputFile, diffResult);
        log?.dim?.(`Đã lưu báo cáo diff tại: ${outputFile}`);
    }

    if (toUpdate.length > 0) {
        log?.info?.(`Chi tiết ${toUpdate.length} thương hiệu cần cập nhật:`);
        for (const item of toUpdate) {
            const diffText = item.changes
                .map((c) => `${c.field}: "${c.from}" -> "${c.to}"`)
                .join(' | ');
            log?.dim?.(`~ #${item.legacyId} ${item.name} (WP #${item.databaseId}): ${diffText}`);
        }
    }

    if (toCreate.length > 0) {
        const preview = toCreate
            .slice(0, 10)
            .map((c) => `#${c.legacyId} ${c.name} (${c.slug})`)
            .join(', ');
        const more = toCreate.length > 10 ? ` ... (+${toCreate.length - 10} thương hiệu khác)` : '';
        log?.dim?.(`+ Danh sách tạo mới (${toCreate.length}): ${preview}${more}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 3: Tạo mới=${toCreate.length} | Cập nhật=${toUpdate.length} | Không đổi=${skipped.length} [${elapsed}]`
    );

    return diffResult;
}

module.exports = {
    stepDiff,
    diffBrands: stepDiff,
};