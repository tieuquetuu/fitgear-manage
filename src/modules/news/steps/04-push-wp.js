const {
    PUSH_DELAY_MS,
    SHARED_FILES,
    getModulePaths,
} = require('../../../config/env');
const {
    readJsonSafe,
    writeJsonAtomic,
    formatDuration,
} = require('../../../core/transform');
const { sleep } = require('../../../core/retry');
const { ensureGraphQLAuthenticated } = require('../../../services/wp-graphql');
const { createWpPost, updateWpPost } = require('../news-client');
const {
    extractCheckpointIdMap,
    buildPostMutationInput,
} = require('../news-mapper');

async function step04PushWp(opts = {}, logger = null) {
    const startTime = Date.now();
    const paths = getModulePaths('news');

    if (logger) {
        logger.step(
            4,
            `Đẩy dữ liệu tin tức lên WordPress CMS${opts.dryRun ? ' [CHẾ ĐỘ MÔ PHỎNG --dry-run]' : ''}`
        );
    }

    const diffData = readJsonSafe(paths.diffFile, null);
    if (!diffData || !diffData.counts) {
        throw new Error('Chưa có tệp data/news/news-diff.json. Hãy chạy bước 3 (--step=diff) trước.');
    }

    if (!opts.dryRun) {
        await ensureGraphQLAuthenticated(logger);
    }

    // Nạp checkpoint bài viết đã đồng bộ & tiến độ push
    const rawNewsCheckpoint = readJsonSafe(SHARED_FILES.NEWS_CHECKPOINT, {});
    const legacyToWpMap = extractCheckpointIdMap(rawNewsCheckpoint);

    // Nạp bổ sung trạng thái featuredImage từ wp-news.json phòng trường hợp chạy --step=push độc lập
    const wpData = readJsonSafe(paths.wpRawFile, { items: [] });
    const wpFeaturedImageByLegacyId = {};
    if (Array.isArray(wpData?.items)) {
        for (const post of wpData.items) {
            const lid = String(post?.fitgearLegacyNewMeta?.info?.id || '').trim();
            const featId = Number(post?.featuredImage?.node?.databaseId || 0);
            if (lid && featId > 0) {
                wpFeaturedImageByLegacyId[lid] = featId;
            }
        }
    }

    const pushCheckpoint = opts.resetPush
        ? { updatedAt: new Date().toISOString(), completed: {} }
        : readJsonSafe(paths.pushCheckpointFile, { updatedAt: null, completed: {} });

    if (!pushCheckpoint.completed || typeof pushCheckpoint.completed !== 'object') {
        pushCheckpoint.completed = {};
    }

    let createQueue = Array.isArray(diffData.create) ? [...diffData.create] : [];
    let updateQueue = Array.isArray(diffData.update) ? [...diffData.update] : [];

    // Hỗ trợ chạy kèm --force trực tiếp ở --step=push mà không cần chạy lại diff
    if (opts.force) {
        if (Array.isArray(diffData.skipped) && diffData.skipped.length > 0) {
            updateQueue.push(
                ...diffData.skipped.map((item) => ({
                    ...item,
                    reasons: [...(item.reasons || []), 'forced_at_push'],
                }))
            );
        }
        if (opts.onlyId && Array.isArray(diffData.unchanged)) {
            updateQueue.push(
                ...diffData.unchanged.map((item) => ({
                    ...item,
                    reasons: ['forced_at_push'],
                }))
            );
        }
    }

    if (opts.onlyMode === 'create') {
        updateQueue = [];
    } else if (opts.onlyMode === 'update') {
        createQueue = [];
    }

    let tasks = [
        ...createQueue.map((item) => ({ ...item, queueAction: 'create' })),
        ...updateQueue.map((item) => ({ ...item, queueAction: 'update' })),
    ];

    if (opts.onlyId) {
        tasks = tasks.filter((t) => String(t.legacyId) === String(opts.onlyId));
    } else if (opts.limit > 0) {
        tasks = tasks.slice(0, opts.limit);
    }

    if (tasks.length === 0) {
        if (logger) {
            logger.info('Không có bài viết nào cần tạo mới hoặc cập nhật.');
        }
        return {
            created: 0,
            updated: 0,
            skippedFromCache: 0,
            failed: 0,
            errors: [],
        };
    }

    if (logger) {
        logger.info(
            `Tổng số bài viết trong hàng đợi xử lý: ${tasks.length} (Tạo mới: ${tasks.filter((t) => t.queueAction === 'create').length}, Cập nhật: ${tasks.filter((t) => t.queueAction === 'update').length})`
        );
    }

    let created = 0;
    let updated = 0;
    let skippedFromCache = 0;
    let failed = 0;
    const errors = [];

    for (let i = 0; i < tasks.length; i++) {
        const task = tasks[i];
        const legacyId = String(task.legacyId);
        const progressTag = `[${i + 1}/${tasks.length}]`;

        // Bỏ qua nếu đã hoàn thành trong push-checkpoint (trừ khi --force hoặc --dry-run)
        if (!opts.dryRun && !opts.force && pushCheckpoint.completed[legacyId]) {
            skippedFromCache += 1;
            if (logger) {
                logger.skip(`${progressTag} ID=${legacyId} đã được xử lý trong push-checkpoint trước đó.`);
            }
            continue;
        }

        // Xác định lại action thực tế dựa trên checkpoint mới nhất (tránh lỗi trùng fg_info_id)
        const knownWpId = Number(task.wpId || legacyToWpMap[legacyId] || 0) || null;
        const effectiveAction = knownWpId ? 'update' : 'create';
        const existingWpFeaturedImageId =
            Number(task.wpFeaturedImageId || wpFeaturedImageByLegacyId[legacyId] || 0) || null;

        try {
            const mutationInput = await buildPostMutationInput(task.normalized, {
                wpPostId: knownWpId,
                existingWpFeaturedImageId,
                force: Boolean(opts.force),
                dryRun: opts.dryRun,
                logger,
            });

            if (opts.debugPayload && logger) {
                logger.dim(
                    `Payload ${effectiveAction.toUpperCase()} ID=${legacyId}:\n${JSON.stringify(mutationInput, null, 2)}`
                );
            }

            if (opts.dryRun) {
                if (effectiveAction === 'create') {
                    created += 1;
                } else {
                    updated += 1;
                }
                const imageFlag = mutationInput.image
                    ? mutationInput.image.id
                        ? `id:${mutationInput.image.id}`
                        : 'src'
                    : 'skip';
                if (logger) {
                    logger.info(
                        `${progressTag} [DRY-RUN] ${effectiveAction.toUpperCase()} ID=${legacyId} | "${task.title}" | status=${mutationInput.status} | date=${mutationInput.date || 'now'} | tags=${task.tagCount} | image=${imageFlag} | lý do: ${(task.reasons || []).join(', ')}`
                    );
                }
                continue;
            }

            let savedPost = null;
            if (effectiveAction === 'create') {
                savedPost = await createWpPost(mutationInput, { logger });
                created += 1;
            } else {
                savedPost = await updateWpPost(mutationInput, { logger });
                updated += 1;
            }

            const savedDbId = Number(savedPost?.databaseId || knownWpId || 0);
            if (savedDbId > 0) {
                legacyToWpMap[legacyId] = savedDbId;
                writeJsonAtomic(SHARED_FILES.NEWS_CHECKPOINT, {
                    updatedAt: new Date().toISOString(),
                    totalMapped: Object.keys(legacyToWpMap).length,
                    map: legacyToWpMap,
                });
            }

            if (mutationInput.image?.id) {
                wpFeaturedImageByLegacyId[legacyId] = mutationInput.image.id;
            }

            pushCheckpoint.updatedAt = new Date().toISOString();
            pushCheckpoint.completed[legacyId] = {
                action: effectiveAction,
                wpId: savedDbId || null,
                pushedAt: new Date().toISOString(),
            };
            writeJsonAtomic(paths.pushCheckpointFile, pushCheckpoint);

            if (logger) {
                logger.success(
                    `${progressTag} ${effectiveAction === 'create' ? 'Tạo mới' : 'Cập nhật'} thành công ID=${legacyId} -> WP ID=${savedDbId} | "${task.title}"`
                );
            }

            if (i < tasks.length - 1 && PUSH_DELAY_MS > 0) {
                await sleep(PUSH_DELAY_MS);
            }
        } catch (err) {
            failed += 1;
            const errMsg = `ID=${legacyId} ("${task.title}"): ${err.message}`;
            errors.push({ legacyId, title: task.title, error: err.message });
            if (logger) {
                logger.error(`${progressTag} Lỗi đồng bộ bài viết ${errMsg}`, err);
            }
        }
    }

    if (logger) {
        logger.success(
            `Hoàn tất bước Push (${formatDuration(Date.now() - startTime)}): Tạo mới=${created} | Cập nhật=${updated} | Bỏ qua từ cache=${skippedFromCache} | Lỗi=${failed}`
        );
    }

    return {
        created,
        updated,
        skippedFromCache,
        failed,
        errors,
    };
}

module.exports = {
    step04PushWp,
};