const { getModulePaths, SHARED_FILES, PUSH_DELAY_MS } = require('../../../config/env');
const { readJsonSafe, writeJsonAtomic, toCleanString } = require('../../../core/transform');
const { sleep } = require('../../../core/retry');
const { ensureGraphQLAuthenticated } = require('../../../services/wp-graphql');
const { ensureWpMediaAsset } = require('../../../services/media-sync');
const { createNewCategoryClient } = require('../new-category-client');
const {
    collectCategoryMediaUrls,
    buildCategoryMutationInput,
    mapWpCategoryNode,
} = require('../new-category-mapper');
const { detectCategoryFieldChanges, sortCategoriesParentFirst } = require('./03-diff');

/**
 * Tải ảnh của danh mục từ hệ thống cũ (${LEGACY_BASE_URL}/files/category/...)
 * và upload lên WP Media Library.
 * Dữ liệu gốc trong fitgearLegacyNewCategoryMeta vẫn được giữ nguyên.
 */
async function syncCategoryMediaAssets(
    mappedItem,
    mediaCache,
    { dryRun = false, debugPayload = false, logger = null } = {}
) {
    const mediaAssets = collectCategoryMediaUrls(mappedItem);
    const stats = {
        total: mediaAssets.length,
        cached: 0,
        uploaded: 0,
        failed: 0,
        resolvedUrls: [],
    };

    if (mediaAssets.length === 0) {
        return stats;
    }

    if (debugPayload && logger) {
        logger.info(
            `[DEBUG-PAYLOAD] Media assets của danh mục ID=${mappedItem.legacyId}:\n${JSON.stringify(mediaAssets, null, 2)}`
        );
    }

    for (const asset of mediaAssets) {
        if (dryRun) {
            const cachedEntry = mediaCache?.[asset.downloadUrl] || null;
            if (cachedEntry?.wpMediaId) {
                stats.cached += 1;
                stats.resolvedUrls.push({
                    field: asset.field,
                    sourceUrl: asset.downloadUrl,
                    wpMediaId: cachedEntry.wpMediaId,
                    wpUrl: cachedEntry.wpUrl,
                    status: 'cached',
                });
            } else {
                stats.uploaded += 1;
                stats.resolvedUrls.push({
                    field: asset.field,
                    sourceUrl: asset.downloadUrl,
                    status: 'will-upload',
                });
            }
            continue;
        }

        try {
            const uploaded = await ensureWpMediaAsset(asset.downloadUrl, mediaCache, logger);
            if (uploaded.fromCache) {
                stats.cached += 1;
            } else {
                stats.uploaded += 1;
            }
            stats.resolvedUrls.push({
                field: asset.field,
                sourceUrl: asset.downloadUrl,
                wpMediaId: uploaded.wpMediaId,
                wpUrl: uploaded.wpUrl,
                status: uploaded.fromCache ? 'cached' : 'uploaded',
            });
        } catch (err) {
            stats.failed += 1;
            if (logger) {
                logger.warn(
                    `Không thể upload ảnh [${asset.field}] (${asset.downloadUrl}) cho danh mục ID=${mappedItem.legacyId}: ${err.message}`
                );
            }
        }
    }

    return stats;
}

function updateSharedCheckpointEntry(sharedCheckpoint, mappedWpItem) {
    if (!mappedWpItem?.legacyId || !mappedWpItem?.databaseId) return;

    if (!sharedCheckpoint.byLegacyId || typeof sharedCheckpoint.byLegacyId !== 'object') {
        sharedCheckpoint.byLegacyId = {};
    }
    if (!sharedCheckpoint.map || typeof sharedCheckpoint.map !== 'object') {
        sharedCheckpoint.map = {};
    }

    sharedCheckpoint.byLegacyId[mappedWpItem.legacyId] = {
        legacyId: mappedWpItem.legacyId,
        databaseId: mappedWpItem.databaseId,
        globalId: mappedWpItem.id,
        name: mappedWpItem.wpCore.name,
        slug: mappedWpItem.wpCore.slug,
        parentLegacyId: mappedWpItem.parentLegacyId || '0',
        parentDatabaseId: mappedWpItem.wpCore.parentDatabaseId || 0,
    };
    sharedCheckpoint.map[mappedWpItem.legacyId] = mappedWpItem.databaseId;
    sharedCheckpoint.totalMapped = Object.keys(sharedCheckpoint.map).length;
    sharedCheckpoint.updatedAt = new Date().toISOString();
}

/**
 * Xây dựng hàng đợi cho bước push, hỗ trợ bổ sung các bản ghi unchanged khi chạy --step=push --force.
 */
function buildPushQueue(diffData, wpSnapshot, { force = false, onlyMode = '', onlyId = '', limit = 0, logger = null } = {}) {
    const baseEntries = Array.isArray(diffData?.orderedQueue) ? diffData.orderedQueue.slice() : [];

    if (force && Array.isArray(diffData?.unchanged) && diffData.unchanged.length > 0) {
        const existingIds = new Set(baseEntries.map((e) => e.legacyId));
        const wpByLegacyId = new Map(
            (wpSnapshot?.items || [])
                .filter((w) => w.legacyId)
                .map((w) => [w.legacyId, w])
        );

        const promotedItems = [];
        for (const u of diffData.unchanged) {
            if (!u?.legacyId || existingIds.has(u.legacyId) || !u.item) continue;

            const wpRec = wpByLegacyId.get(u.legacyId) || null;
            const wpTarget = u.wpTarget || (wpRec
                ? {
                    id: wpRec.id,
                    databaseId: wpRec.databaseId,
                    currentParentDatabaseId: wpRec.wpCore?.parentDatabaseId || 0,
                }
                : null);

            if (!wpTarget?.id) continue;

            promotedItems.push({
                action: 'update',
                legacyId: u.legacyId,
                parentLegacyId: u.parentLegacyId || u.item.parentLegacyId || '',
                treeDepth: u.treeDepth ?? 0,
                name: u.item.wpCore.name,
                slug: u.item.wpCore.slug,
                wpTarget,
                changedFields: [{ field: '__force__', from: null, to: 'force=true' }],
                item: u.item,
            });
        }

        if (promotedItems.length > 0) {
            const combined = [...baseEntries, ...promotedItems];
            const sortedOrder = sortCategoriesParentFirst(
                combined.map((e) => e.item),
                logger
            );
            const entryById = new Map(combined.map((e) => [e.legacyId, e]));
            baseEntries.length = 0;
            for (const sortedItem of sortedOrder) {
                const matchedEntry = entryById.get(sortedItem.legacyId);
                if (matchedEntry) {
                    baseEntries.push({
                        ...matchedEntry,
                        treeDepth: sortedItem.treeDepth,
                    });
                }
            }
        }
    }

    let queue = baseEntries;

    if (onlyMode === 'create' || onlyMode === 'update') {
        queue = queue.filter((entry) => entry.action === onlyMode);
    } else if (onlyMode !== '') {
        throw new Error(`Giá trị --mode="${onlyMode}" không hợp lệ. Chỉ chấp nhận: create | update`);
    }

    if (onlyId) {
        queue = queue.filter((entry) => entry.legacyId === onlyId);
    }

    if (limit > 0) {
        queue = queue.slice(0, limit);
    }

    return queue;
}

async function runStepPushWp(options = {}, logger = null) {
    const paths = getModulePaths('newCategories');
    const dryRun = Boolean(options.dryRun);
    const force = Boolean(options.force);
    const debugPayload = Boolean(options.debugPayload);
    const onlyMode = toCleanString(options.onlyMode).toLowerCase();
    const onlyId = toCleanString(options.onlyId);
    const limit = Math.max(0, Number(options.limit || 0));

    if (logger) {
        const flags = [
            dryRun ? 'DRY-RUN' : '',
            force ? 'FORCE' : '',
            onlyId ? `id=${onlyId}` : '',
            limit > 0 ? `limit=${limit}` : '',
            debugPayload ? 'DEBUG-PAYLOAD' : '',
        ].filter(Boolean);
        logger.step(
            4,
            `Đẩy dữ liệu danh mục bài viết lên WordPress${flags.length ? ` [${flags.join(' | ')}]` : ''}`
        );
    }

    const diffData = readJsonSafe(paths.diffFile, null);
    if (!diffData || !Array.isArray(diffData.orderedQueue)) {
        throw new Error(
            `Không tìm thấy file diff tại ${paths.diffFile}. Hãy chạy bước diff trước.`
        );
    }

    await ensureGraphQLAuthenticated(logger, false);

    const client = createNewCategoryClient({ logger });
    const wpSnapshot = readJsonSafe(paths.wpRawFile, { items: [] });
    if (Array.isArray(wpSnapshot?.items)) {
        client.primeLookupCache(wpSnapshot.items);
    }

    const pushCheckpoint = options.resetPush
        ? { updatedAt: null, pushed: {} }
        : readJsonSafe(paths.pushCheckpointFile, { updatedAt: null, pushed: {} });

    if (!pushCheckpoint.pushed || typeof pushCheckpoint.pushed !== 'object') {
        pushCheckpoint.pushed = {};
    }

    const sharedCheckpoint = readJsonSafe(paths.checkpointFile, {
        updatedAt: null,
        totalMapped: 0,
        byLegacyId: {},
        map: {},
    });

    const mediaCache = readJsonSafe(SHARED_FILES.MEDIA_CHECKPOINT, {});

    const queue = buildPushQueue(diffData, wpSnapshot, {
        force,
        onlyMode,
        onlyId,
        limit,
        logger,
    });

    const stats = {
        totalQueue: queue.length,
        created: 0,
        updated: 0,
        skipped: 0,
        failed: 0,
        mediaUploaded: 0,
        mediaCached: 0,
        mediaFailed: 0,
    };

    const dryRunCreatedSet = new Set();

    for (let idx = 0; idx < queue.length; idx += 1) {
        const entry = queue[idx];
        const { legacyId, item } = entry;
        const prefix = `[${idx + 1}/${queue.length}] ID=${legacyId} ("${item.wpCore.name}")`;

        // Bỏ qua nếu đã push trong phiên trước (khi không bật --force)
        if (!dryRun && !force && pushCheckpoint.pushed[legacyId]) {
            stats.skipped += 1;
            if (logger) {
                logger.skip(`${prefix} — đã có trong push-checkpoint.json, bỏ qua (dùng --force để ghi đè).`);
            }
            continue;
        }

        try {
            // 1. Đồng bộ các file ảnh (image, banner, icon, icon2, ads) từ /files/category/ lên WP Media
            const mediaStats = await syncCategoryMediaAssets(item, mediaCache, {
                dryRun,
                debugPayload,
                logger,
            });
            stats.mediaUploaded += mediaStats.uploaded;
            stats.mediaCached += mediaStats.cached;
            stats.mediaFailed += mediaStats.failed;

            // 2. Tra cứu parentDatabaseId qua idType: LEGACY_NEW_CATEGORY_ID
            const parentResolution = await client.resolveParentDatabaseId(item.parentLegacyId, {
                dryRun,
                dryRunCreatedSet,
            });

            if (item.parentLegacyId && parentResolution.source === 'missing' && logger) {
                logger.warn(
                    `${prefix} — không tìm thấy danh mục cha legacyId=${item.parentLegacyId} qua LEGACY_NEW_CATEGORY_ID, sẽ gán về danh mục gốc.`
                );
            }

            // 3. Kiểm tra lại trên WordPress trước khi tạo mới để tránh trùng lặp fg_info_id
            let effectiveAction = entry.action;
            let wpTarget = entry.wpTarget;

            if (effectiveAction === 'create' && !dryRun) {
                const liveExisting = await client.findWpCategoryByLegacyId(legacyId, { bypassCache: true });
                if (liveExisting && liveExisting.databaseId > 0) {
                    effectiveAction = 'update';
                    wpTarget = {
                        id: liveExisting.id,
                        databaseId: liveExisting.databaseId,
                        currentParentDatabaseId: 0,
                    };
                    if (logger) {
                        logger.info(
                            `${prefix} — phát hiện đã tồn tại trên WP (databaseId=${liveExisting.databaseId}), chuyển sang updateCategory.`
                        );
                    }
                }
            }

            // Nếu không bật --force, kiểm tra lại lần cuối xem có thay đổi thực tế trên WP hay không
            if (effectiveAction === 'update' && !dryRun && !force && wpTarget?.id) {
                const liveWpRecord = (wpSnapshot.items || []).find((w) => w.legacyId === legacyId);
                if (liveWpRecord) {
                    const currentChanges = detectCategoryFieldChanges(
                        item,
                        liveWpRecord,
                        new Map(
                            (wpSnapshot.items || [])
                                .filter((w) => w.legacyId)
                                .map((w) => [w.legacyId, w])
                        ),
                        new Set(queue.map((q) => q.legacyId))
                    );

                    const resolvedParentDb = parentResolution.parentDatabaseId || 0;
                    const wpParentDb = Number(wpTarget.currentParentDatabaseId || 0);
                    if (currentChanges.length === 0 && resolvedParentDb === wpParentDb) {
                        stats.skipped += 1;
                        if (logger) {
                            logger.skip(`${prefix} — dữ liệu không có thay đổi thực tế, bỏ qua updateCategory.`);
                        }
                        continue;
                    }
                }
            }

            const isUpdate = effectiveAction === 'update';
            const mutationInput = buildCategoryMutationInput(item, {
                parentDatabaseId: parentResolution.parentDatabaseId,
                isUpdate,
                wpGlobalId: wpTarget?.id || '',
                currentWpParentDatabaseId: wpTarget?.currentParentDatabaseId || 0,
                clientMutationId: `fg-newcat-${effectiveAction}-${legacyId}-${Date.now()}`,
            });

            if (debugPayload && logger) {
                const mutationOpName = isUpdate ? 'updateCategory' : 'createCategory';
                logger.info(
                    `[DEBUG-PAYLOAD] ${prefix} -> Mutation ${mutationOpName} variables:\n${JSON.stringify(
                        { input: mutationInput },
                        null,
                        2
                    )}`
                );
            }

            if (dryRun) {
                if (effectiveAction === 'create') {
                    stats.created += 1;
                    dryRunCreatedSet.add(legacyId);
                } else {
                    stats.updated += 1;
                }

                if (logger) {
                    const parentInfo = item.parentLegacyId
                        ? ` | parentLegacy=${item.parentLegacyId} -> wpParentDb=${parentResolution.parentDatabaseId ?? parentResolution.source}`
                        : ' | cấp gốc';
                    const diffSummary = isUpdate && entry.changedFields?.length
                        ? ` | fields: ${entry.changedFields.map((c) => c.field).join(', ')}`
                        : '';
                    logger.info(`[DRY-RUN] ${prefix} -> ${effectiveAction.toUpperCase()}${parentInfo}${diffSummary}`);
                }
                continue;
            }

            const savedNode = isUpdate
                ? await client.updateCategory(mutationInput)
                : await client.createCategory(mutationInput);

            const mappedSaved = mapWpCategoryNode(savedNode);

            if (isUpdate) {
                stats.updated += 1;
            } else {
                stats.created += 1;
            }

            pushCheckpoint.updatedAt = new Date().toISOString();
            pushCheckpoint.pushed[legacyId] = {
                legacyId,
                action: effectiveAction,
                databaseId: mappedSaved.databaseId,
                globalId: mappedSaved.id,
                parentDatabaseId: mappedSaved.wpCore.parentDatabaseId || 0,
                pushedAt: new Date().toISOString(),
            };
            writeJsonAtomic(paths.pushCheckpointFile, pushCheckpoint);

            updateSharedCheckpointEntry(sharedCheckpoint, mappedSaved);
            writeJsonAtomic(paths.checkpointFile, sharedCheckpoint);

            if (logger) {
                logger.success(
                    `${prefix} -> ${effectiveAction.toUpperCase()} thành công (WP databaseId=${mappedSaved.databaseId}, parentDatabaseId=${mappedSaved.wpCore.parentDatabaseId || 0})`
                );
            }

            if (PUSH_DELAY_MS > 0 && idx < queue.length - 1) {
                await sleep(PUSH_DELAY_MS);
            }
        } catch (err) {
            stats.failed += 1;
            if (logger) {
                logger.error(`${prefix} -> Thất bại (${entry.action}): ${err.message}`, err);
            }
        }
    }

    if (logger) {
        logger.banner(
            `HOÀN TẤT PUSH NEW CATEGORIES${dryRun ? ' [DRY-RUN]' : ''}: Tạo=${stats.created} | Cập nhật=${stats.updated} | Bỏ qua=${stats.skipped} | Lỗi=${stats.failed} | Ảnh upload=${stats.mediaUploaded} (cache=${stats.mediaCached}, lỗi=${stats.mediaFailed})`
        );
    }

    return stats;
}

module.exports = {
    runStepPushWp,
    buildPushQueue,
};