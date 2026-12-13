const { PUSH_DELAY_MS } = require('../../../config/env');
const { readJsonSafe, writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');
const { sleep } = require('../../../core/retry');
const {
    fetchWpProductsByLegacyIds,
    createWpProduct,
    updateWpProduct,
} = require('../product-client');
const {
    mapWpProduct,
    buildCreateProductInput,
    buildUpdateProductInput,
} = require('../product-mapper');

function loadExistingLegacyMap(checkpointFile) {
    const parsed = readJsonSafe(checkpointFile, null);
    if (!parsed || typeof parsed !== 'object') {
        return {};
    }

    if (parsed.byLegacyId && typeof parsed.byLegacyId === 'object' && !Array.isArray(parsed.byLegacyId)) {
        return { ...parsed.byLegacyId };
    }

    if (!Array.isArray(parsed)) {
        const map = {};
        for (const [key, val] of Object.entries(parsed)) {
            if (/^\d+$/.test(key) && val && typeof val === 'object') {
                map[key] = val;
            }
        }
        return map;
    }

    return {};
}

function loadCompletedPushIds(pushCheckpointFile, resetPush = false) {
    if (resetPush) return new Set();
    const prev = readJsonSafe(pushCheckpointFile, null);
    if (!prev || prev.dryRun) return new Set();

    const doneIds = new Set();
    for (const item of [...(prev.created || []), ...(prev.updated || [])]) {
        if (item?.legacyId) {
            doneIds.add(toCleanString(item.legacyId));
        }
    }
    return doneIds;
}

async function resolveCreateQueueDuplicates(queue, { dryRun = false, log = null } = {}) {
    const createItems = queue.filter((item) => item.action === 'create');
    if (createItems.length === 0) {
        return queue;
    }

    const createIds = createItems.map((item) => toCleanString(item.legacyId)).filter(Boolean);
    let existingNodes = [];

    try {
        existingNodes = await fetchWpProductsByLegacyIds(createIds, { batchSize: 50, logger: log });
    } catch (err) {
        log?.warn?.(`Không thể chạy pre-check trùng legacyId trước khi tạo mới: ${err.message}`);
        return queue;
    }

    if (existingNodes.length === 0) {
        return queue;
    }

    const existingByLegacyId = new Map();
    for (const node of existingNodes) {
        const mapped = mapWpProduct(node);
        const lid = toCleanString(mapped?.info?.id);
        if (lid && !existingByLegacyId.has(lid)) {
            existingByLegacyId.set(lid, mapped);
        }
    }

    if (existingByLegacyId.size === 0) {
        return queue;
    }

    log?.warn?.(
        `Phát hiện ${existingByLegacyId.size} sản phẩm trong danh sách tạo mới đã tồn tại trên WordPress -> tự động chuyển sang UPDATE để chống trùng lặp.`
    );

    return queue.map((item) => {
        if (item.action !== 'create') return item;
        const foundWp = existingByLegacyId.get(toCleanString(item.legacyId));
        if (!foundWp) return item;

        return {
            ...item,
            action: 'update',
            wpId: foundWp.wpId,
            databaseId: foundWp.databaseId,
            existingWp: foundWp,
            changes: [{ field: '_dedup_reclassified', from: 'create', to: `update (WP #${foundWp.databaseId})` }],
            dryRun,
        };
    });
}

async function stepPushWp(
    diffResult,
    {
        dryRun = false,
        force = false,
        onlyMode = '',
        limit = 0,
        resetPush = false,
        debugPayload = false,
        skipMeta = false,
        categoryMap = {},
        brandMap = {},
        pushCheckpointFile = null,
        sharedCheckpointFile = null,
        log,
    } = {}
) {
    const startedAt = performance.now();
    const modeLabel = dryRun
        ? 'DRY-RUN (Mô phỏng)'
        : force
            ? 'LIVE + FORCE (Ghi đè toàn bộ)'
            : 'LIVE (Ghi lên WordPress)';
    log?.step?.(5, `Đồng bộ sản phẩm lên WordPress CMS [${modeLabel}]`);

    const normalizedMode = toCleanString(onlyMode).toLowerCase();
    let rawQueue = [];
    if (normalizedMode === 'create') {
        rawQueue = [...(diffResult?.toCreate || [])];
        log?.info?.(`Chế độ --mode=create: chỉ xử lý ${rawQueue.length} sản phẩm tạo mới.`);
    } else if (normalizedMode === 'update') {
        rawQueue = [...(diffResult?.toUpdate || [])];
        log?.info?.(`Chế độ --mode=update: chỉ xử lý ${rawQueue.length} sản phẩm cập nhật.`);
    } else {
        rawQueue = [...(diffResult?.toCreate || []), ...(diffResult?.toUpdate || [])];
    }

    const completedIds = dryRun || force ? new Set() : loadCompletedPushIds(pushCheckpointFile, resetPush);
    if (completedIds.size > 0) {
        log?.info?.(
            `Phát hiện push-checkpoint trước đó (${completedIds.size} sản phẩm đã đồng bộ). Dùng --reset-push nếu muốn đẩy lại từ đầu.`
        );
    }

    const pendingQueue = rawQueue.filter((item) => !completedIds.has(toCleanString(item.legacyId)));
    const resumedSkippedCount = rawQueue.length - pendingQueue.length;
    const slicedQueue = Number(limit) > 0 ? pendingQueue.slice(0, Number(limit)) : pendingQueue;

    const queue = await resolveCreateQueueDuplicates(slicedQueue, { dryRun, log });

    const diffSkipped = diffResult?.skipped || [];
    const delayMs = Number(PUSH_DELAY_MS ?? 250);

    const byLegacyId = loadExistingLegacyMap(sharedCheckpointFile);
    for (const item of diffSkipped) {
        if (item?.legacyId) {
            byLegacyId[item.legacyId] = {
                legacyId: item.legacyId,
                wpId: item.wpId || byLegacyId[item.legacyId]?.wpId || null,
                databaseId: Number(item.databaseId || byLegacyId[item.legacyId]?.databaseId) || null,
                name: item.name,
                slug: item.slug,
                syncedAt: byLegacyId[item.legacyId]?.syncedAt || new Date().toISOString(),
            };
        }
    }

    const report = {
        syncedAt: new Date().toISOString(),
        dryRun: Boolean(dryRun),
        force: Boolean(force),
        mode: normalizedMode || 'all',
        summary: {
            totalQueued: queue.length,
            created: 0,
            updated: 0,
            skipped: diffSkipped.length + resumedSkippedCount,
            failed: 0,
        },
        created: [],
        updated: [],
        failed: [],
        byLegacyId,
    };

    if (dryRun) {
        log?.warn?.(
            `[DRY-RUN] Không ghi dữ liệu lên WordPress. Hàng đợi dự kiến: ${queue.length} sản phẩm.`
        );
        for (let i = 0; i < queue.length; i += 1) {
            const item = queue[i];
            const isUpdate = item.action === 'update';
            const targetDatabaseId = Number(item.databaseId || item.existingWp?.databaseId) || 0;
            const input = isUpdate
                ? await buildUpdateProductInput(item.data, targetDatabaseId, item.existingWp, {
                    categoryMap,
                    brandMap,
                    force,
                    dryRun: true,
                    skipMeta,
                    logger: log,
                })
                : await buildCreateProductInput(item.data, {
                    categoryMap,
                    brandMap,
                    dryRun: true,
                    skipMeta,
                    logger: log,
                });

            const tag = isUpdate
                ? `${force ? 'UPDATE-FORCE' : 'UPDATE'} WP #${targetDatabaseId}`
                : 'CREATE';
            const taxNote = `cats=[${(input.categories || []).join(',')}] brands=[${(input.brands || []).join(',')}]`;
            const imgNote = input.images ? `images=${input.images.length}` : 'images=none';
            log?.dim?.(`[${i + 1}/${queue.length}] [${tag}] #${item.legacyId} ${item.name} | ${taxNote} | ${imgNote}`);
            if (debugPayload) {
                log?.dim?.(JSON.stringify(input, null, 2));
            }
        }
        if (pushCheckpointFile) {
            writeJsonAtomic(pushCheckpointFile, report);
        }
        return report;
    }

    if (queue.length === 0) {
        log?.skip?.('Không có sản phẩm mới hoặc thay đổi nào cần đẩy lên WordPress.');
        if (sharedCheckpointFile) {
            writeJsonAtomic(sharedCheckpointFile, report);
        }
        return report;
    }

    for (let i = 0; i < queue.length; i += 1) {
        const item = queue[i];
        const isUpdate = item.action === 'update';
        const targetDatabaseId = Number(item.databaseId || item.existingWp?.databaseId) || 0;
        const prefix = `[${i + 1}/${queue.length}]`;
        const itemStartedAt = performance.now();

        try {
            const input = isUpdate
                ? await buildUpdateProductInput(item.data, targetDatabaseId, item.existingWp, {
                    categoryMap,
                    brandMap,
                    force,
                    dryRun: false,
                    skipMeta,
                    logger: log,
                })
                : await buildCreateProductInput(item.data, {
                    categoryMap,
                    brandMap,
                    dryRun: false,
                    skipMeta,
                    logger: log,
                });

            if (debugPayload) {
                log?.dim?.(
                    `${prefix} GraphQL Input (#${item.legacyId} ${item.name}):\n${JSON.stringify(input, null, 2)}`
                );
            }

            const saved = isUpdate
                ? await updateWpProduct(input, { logger: log })
                : await createWpProduct(input, { logger: log });

            if (!saved?.databaseId && !saved?.id) {
                throw new Error('WPGraphQL không trả về thông tin product sau khi lưu.');
            }

            const itemElapsed = formatDuration(performance.now() - itemStartedAt);
            const record = {
                legacyId: item.legacyId,
                wpId: saved.id || item.wpId || null,
                databaseId: Number(saved.databaseId || targetDatabaseId) || null,
                name: saved.name || item.name,
                slug: saved.slug || item.slug,
                duration: itemElapsed,
                syncedAt: new Date().toISOString(),
            };

            byLegacyId[item.legacyId] = record;

            if (isUpdate) {
                report.updated.push({ ...record, changes: item.changes || [], htmlDiffs: item.htmlDiffs || [] });
                report.summary.updated += 1;
                log?.success?.(
                    `${prefix} Cập nhật #${item.legacyId} "${item.name}" -> WP #${record.databaseId} (${record.slug}) [${itemElapsed}]`
                );
                const changedFields = (item.changes || []).map((c) => c.field).join(', ');
                if (changedFields) {
                    log?.dim?.(`Trường đã cập nhật: ${changedFields}`);
                }
            } else {
                report.created.push(record);
                report.summary.created += 1;
                const detailNote = `cats=${(input.categories || []).length}, brands=${(input.brands || []).length}, imgs=${(input.images || []).length}, attrs=${(input.attributes || []).length}`;
                log?.success?.(
                    `${prefix} Tạo mới #${item.legacyId} "${item.name}" -> WP #${record.databaseId} (${record.slug} | ${detailNote}) [${itemElapsed}]`
                );
            }
        } catch (err) {
            const itemElapsed = formatDuration(performance.now() - itemStartedAt);
            const message = err?.message || String(err);
            report.failed.push({
                action: item.action,
                legacyId: item.legacyId,
                name: item.name,
                slug: item.slug,
                duration: itemElapsed,
                error: message,
            });
            report.summary.failed += 1;
            log?.error?.(`${prefix} Lỗi #${item.legacyId} "${item.name}" [${itemElapsed}]: ${message}`, err);
        }

        report.syncedAt = new Date().toISOString();
        if (pushCheckpointFile) {
            writeJsonAtomic(pushCheckpointFile, report);
        }
        if (sharedCheckpointFile) {
            writeJsonAtomic(sharedCheckpointFile, report);
        }

        if (i < queue.length - 1 && delayMs > 0) {
            await sleep(delayMs);
        }
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.info?.(
        `Hoàn tất Bước 5 [${elapsed}]: Tạo mới=${report.summary.created}, Cập nhật=${report.summary.updated}, Bỏ qua=${report.summary.skipped}, Lỗi=${report.summary.failed}`
    );

    return report;
}

module.exports = {
    stepPushWp,
    pushProductsToWp: stepPushWp,
};