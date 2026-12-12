const { PUSH_DELAY_MS } = require('../../../config/env');
const { readJsonSafe, writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');
const { sleep } = require('../../../core/retry');
const { createWpCategory, updateWpCategory } = require('../product-category-client');
const { buildCategoryMutationInput } = require('../product-category-mapper');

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

function resolveParentWpId(parentLegacyId, byLegacyId, wpItems = []) {
    const cleanParentId = toCleanString(parentLegacyId);
    if (!cleanParentId || cleanParentId === '0') {
        return null;
    }

    const fromMap = byLegacyId[cleanParentId];
    if (fromMap?.wpId) {
        return fromMap.wpId;
    }
    if (Number(fromMap?.databaseId) > 0) {
        return String(fromMap.databaseId);
    }

    const fromWp = wpItems.find((w) => toCleanString(w?.info?.id) === cleanParentId);
    if (fromWp?.wpId) {
        return fromWp.wpId;
    }
    if (Number(fromWp?.databaseId) > 0) {
        return String(fromWp.databaseId);
    }

    return null;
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
        wpItems = [],
        pushCheckpointFile = null,
        sharedCheckpointFile = null,
        log,
    } = {}
) {
    const startedAt = performance.now();
    const modeLabel = dryRun ? 'DRY-RUN (Mô phỏng)' : 'LIVE (Ghi lên WordPress)';
    log?.step?.(4, `Đồng bộ danh mục sản phẩm lên WordPress CMS [${modeLabel}]`);

    const normalizedMode = toCleanString(onlyMode).toLowerCase();
    let rawQueue = [];
    if (normalizedMode === 'create') {
        rawQueue = [...(diffResult?.toCreate || [])];
        log?.info?.(`Chế độ --mode=create: chỉ xử lý ${rawQueue.length} danh mục tạo mới.`);
    } else if (normalizedMode === 'update') {
        rawQueue = [...(diffResult?.toUpdate || [])];
        log?.info?.(`Chế độ --mode=update: chỉ xử lý ${rawQueue.length} danh mục cập nhật.`);
    } else {
        rawQueue = [...(diffResult?.toCreate || []), ...(diffResult?.toUpdate || [])];
    }

    const completedIds = dryRun || force ? new Set() : loadCompletedPushIds(pushCheckpointFile, resetPush);
    if (completedIds.size > 0) {
        log?.info?.(
            `Phát hiện push-checkpoint trước đó (${completedIds.size} danh mục đã đồng bộ). Dùng --reset-push nếu muốn đẩy lại từ đầu.`
        );
    }

    const pendingQueue = rawQueue.filter((item) => !completedIds.has(toCleanString(item.legacyId)));
    const resumedSkippedCount = rawQueue.length - pendingQueue.length;
    const queue = Number(limit) > 0 ? pendingQueue.slice(0, Number(limit)) : pendingQueue;
    const diffSkipped = diffResult?.skipped || [];
    const delayMs = Number(PUSH_DELAY_MS ?? 250);

    // Nạp ánh xạ legacyId -> wpId hiện có từ checkpoint + WP hiện tại để cấp con tra cứu được cấp cha
    const byLegacyId = loadExistingLegacyMap(sharedCheckpointFile);
    for (const wp of wpItems) {
        const lid = toCleanString(wp?.info?.id);
        if (lid) {
            byLegacyId[lid] = {
                legacyId: lid,
                wpId: wp.wpId || byLegacyId[lid]?.wpId || null,
                databaseId: Number(wp.databaseId || byLegacyId[lid]?.databaseId) || null,
                name: wp.name,
                slug: wp.slug,
                syncedAt: byLegacyId[lid]?.syncedAt || new Date().toISOString(),
            };
        }
    }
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
            `[DRY-RUN] Không ghi dữ liệu lên WordPress. Hàng đợi dự kiến: ${queue.length} danh mục (Tạo mới: ${diffResult?.toCreate?.length || 0}, Cập nhật: ${diffResult?.toUpdate?.length || 0}).`
        );
        for (let i = 0; i < queue.length; i += 1) {
            const item = queue[i];
            const isUpdate = item.action === 'update';
            const parentWpId = resolveParentWpId(item.parentLegacyId, byLegacyId, wpItems);
            const input = buildCategoryMutationInput(item.data, {
                wpId: isUpdate ? item.wpId : null,
                existingWp: isUpdate ? item.existingWp : null,
                parentWpId,
            });
            const tag = isUpdate ? 'UPDATE' : 'CREATE';
            const parentNote =
                item.parentLegacyId && item.parentLegacyId !== '0'
                    ? `parent=#${item.parentLegacyId}${parentWpId ? ` (${parentWpId})` : ' (pending)'}`
                    : 'root';
            const imgInfo = input.image?.src ? `image="${input.image.src}"` : 'image=none';
            log?.dim?.(`[${i + 1}/${queue.length}] [${tag}] #${item.legacyId} ${item.name} | ${parentNote} | ${imgInfo}`);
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
        log?.skip?.('Không có danh mục mới hoặc thay đổi nào cần đẩy lên WordPress.');
        if (sharedCheckpointFile) {
            writeJsonAtomic(sharedCheckpointFile, report);
        }
        return report;
    }

    for (let i = 0; i < queue.length; i += 1) {
        const item = queue[i];
        const isUpdate = item.action === 'update';
        const prefix = `[${i + 1}/${queue.length}]`;
        const itemStartedAt = performance.now();

        try {
            const parentWpId = resolveParentWpId(item.parentLegacyId, byLegacyId, wpItems);
            const input = buildCategoryMutationInput(item.data, {
                wpId: isUpdate ? item.wpId : null,
                existingWp: isUpdate ? item.existingWp : null,
                parentWpId,
            });

            if (debugPayload) {
                log?.dim?.(
                    `${prefix} GraphQL Input (#${item.legacyId} ${item.name}):\n${JSON.stringify(input, null, 2)}`
                );
            }

            const saved = isUpdate
                ? await updateWpCategory(input, { logger: log })
                : await createWpCategory(input, { logger: log });

            if (!saved?.databaseId && !saved?.id) {
                throw new Error('WPGraphQL không trả về thông tin productCategory sau khi lưu.');
            }

            const itemElapsed = formatDuration(performance.now() - itemStartedAt);
            const record = {
                legacyId: item.legacyId,
                parentLegacyId: item.parentLegacyId || '0',
                wpId: saved.id || item.wpId || null,
                databaseId: Number(saved.databaseId || item.databaseId) || null,
                parentDatabaseId: Number(saved.parentDatabaseId) || 0,
                name: saved.name || item.name,
                slug: saved.slug || item.slug,
                duration: itemElapsed,
                syncedAt: new Date().toISOString(),
            };

            byLegacyId[item.legacyId] = record;

            const parentTag =
                record.parentDatabaseId > 0 ? `, parent WP #${record.parentDatabaseId}` : '';

            if (isUpdate) {
                report.updated.push({ ...record, changes: item.changes || [] });
                report.summary.updated += 1;
                log?.success?.(
                    `${prefix} Cập nhật #${item.legacyId} "${item.name}" -> WP #${record.databaseId} (${record.slug}${parentTag}) [${itemElapsed}]`
                );
                const changedFields = (item.changes || []).map((c) => c.field).join(', ');
                if (changedFields) {
                    log?.dim?.(`Trường đã cập nhật: ${changedFields}`);
                }
            } else {
                report.created.push(record);
                report.summary.created += 1;
                const imgNote = input.image?.src ? 'kèm ảnh đại diện' : 'không ảnh';
                log?.success?.(
                    `${prefix} Tạo mới #${item.legacyId} "${item.name}" -> WP #${record.databaseId} (${record.slug}${parentTag}, ${imgNote}) [${itemElapsed}]`
                );
            }
        } catch (err) {
            const itemElapsed = formatDuration(performance.now() - itemStartedAt);
            const message = err?.message || String(err);
            report.failed.push({
                action: item.action,
                legacyId: item.legacyId,
                parentLegacyId: item.parentLegacyId || '0',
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
        `Hoàn tất Bước 4 [${elapsed}]: Tạo mới=${report.summary.created}, Cập nhật=${report.summary.updated}, Bỏ qua=${report.summary.skipped}, Lỗi=${report.summary.failed}`
    );

    return report;
}

module.exports = {
    stepPushWp,
    pushCategoriesToWp: stepPushWp,
};