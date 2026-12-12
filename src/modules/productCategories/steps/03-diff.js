const { writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');

function computeChanges(legacy, wp, wpByLegacyId) {
    const wpHasThumbnail = Boolean(Number(wp?.thumbnailId) > 0 || toCleanString(wp?.thumbnailUrl));
    const wpHasMetaImage = Boolean(toCleanString(wp?.info?.image));

    const pairs = [
        ['name', legacy.name, wp.name],
        ['info.name', legacy.info.name, wp.info.name],
        ['info.id', legacy.info.id, wp.info.id],
        ['info.key', legacy.info.key, wp.info.key],
        ['info.type', legacy.info.type, wp.info.type],
        ['info.parent', legacy.info.parent, wp.info.parent],
        ['info.published', legacy.info.published, wp.info.published],
        ['info.isSale', legacy.info.isSale, wp.info.isSale],
        ['info.home', legacy.info.home, wp.info.home],
        ['info.ordering', legacy.info.ordering, wp.info.ordering],
        ['info.ads', legacy.info.ads, wp.info.ads],
        ['info.icon', legacy.info.icon, wp.info.icon],
        ['info.icon2', legacy.info.icon2, wp.info.icon2],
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

    if (legacy.parentLegacyId && legacy.parentLegacyId !== '0') {
        const expectedParentWp = wpByLegacyId.get(toCleanString(legacy.parentLegacyId));
        if (
            expectedParentWp?.databaseId &&
            Number(wp.parentDatabaseId) !== Number(expectedParentWp.databaseId)
        ) {
            changes.push({
                field: 'parentId',
                from: String(wp.parentDatabaseId || 0),
                to: `${expectedParentWp.databaseId} (legacy #${legacy.parentLegacyId})`,
            });
        }
    } else if (Number(wp.parentDatabaseId) > 0) {
        changes.push({
            field: 'parentId',
            from: String(wp.parentDatabaseId),
            to: '0',
        });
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
    log?.step?.(3, 'Đối chiếu dữ liệu danh mục Legacy <-> WordPress (Diff)');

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

    // Khớp toàn bộ cây trước để tránh xung đột slug giữa cha/con (ví dụ #519 và #520 đều có _key="mam-dia-than")
    const claimedWpDatabaseIds = new Set();
    const matchedByLegacyId = new Map();

    for (const legacy of legacyItems) {
        const directMatch = byLegacyId.get(toCleanString(legacy.legacyId));
        if (directMatch) {
            matchedByLegacyId.set(legacy.legacyId, directMatch);
            if (directMatch.databaseId) {
                claimedWpDatabaseIds.add(directMatch.databaseId);
            }
        }
    }

    for (const legacy of legacyItems) {
        if (matchedByLegacyId.has(legacy.legacyId)) {
            continue;
        }
        const slugCandidate = bySlug.get(toCleanString(legacy.slug).toLowerCase());
        if (
            slugCandidate &&
            !slugCandidate.info?.id &&
            !claimedWpDatabaseIds.has(slugCandidate.databaseId)
        ) {
            matchedByLegacyId.set(legacy.legacyId, slugCandidate);
            if (slugCandidate.databaseId) {
                claimedWpDatabaseIds.add(slugCandidate.databaseId);
            }
        }
    }

    const targetId = toCleanString(onlyId);
    const targetItems = targetId
        ? legacyItems.filter((item) => toCleanString(item.legacyId) === targetId)
        : legacyItems;

    if (targetId) {
        log?.info?.(`Lọc theo --id=${targetId}: tìm thấy ${targetItems.length}/${legacyItems.length} danh mục.`);
        if (targetItems.length === 0) {
            log?.warn?.(`Không tìm thấy danh mục có ID=${targetId} trong dữ liệu website cũ.`);
        }
    }

    const toCreate = [];
    const toUpdate = [];
    const skipped = [];

    for (const legacy of targetItems) {
        const matched = matchedByLegacyId.get(legacy.legacyId) || null;

        if (!matched) {
            toCreate.push({
                action: 'create',
                legacyId: legacy.legacyId,
                parentLegacyId: legacy.parentLegacyId,
                depth: legacy.depth,
                name: legacy.name,
                slug: legacy.slug,
                data: legacy,
            });
            continue;
        }

        const changes = computeChanges(legacy, matched, matchedByLegacyId);
        if (changes.length === 0 && !force) {
            skipped.push({
                action: 'skip',
                legacyId: legacy.legacyId,
                parentLegacyId: legacy.parentLegacyId,
                wpId: matched.wpId,
                databaseId: matched.databaseId,
                name: legacy.name,
                slug: matched.slug || legacy.slug,
            });
        } else {
            toUpdate.push({
                action: 'update',
                legacyId: legacy.legacyId,
                parentLegacyId: legacy.parentLegacyId,
                depth: legacy.depth,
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
        log?.info?.(`Chi tiết ${toUpdate.length} danh mục cần cập nhật:`);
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
            .map((c) => `#${c.legacyId} ${c.name} (parent=#${c.parentLegacyId})`)
            .join(', ');
        const more = toCreate.length > 10 ? ` ... (+${toCreate.length - 10} danh mục khác)` : '';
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
    diffCategories: stepDiff,
};