const { PUSH_DELAY_MS } = require('../../../config/env');
const { readJsonSafe, writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');
const { sleep } = require('../../../core/retry');
const {
    fetchWpTukiItemByMaHang,
    fetchWpTukiItemsSummaryByMaHangs,
    createWpTukiItem,
    updateWpTukiItem,
    isUncertainCreateTimeoutError,
} = require('../tuki-client');
const {
    mapWpTukiItem,
    buildCreateTukiItemInput,
    buildUpdateTukiItemInput,
} = require('../tuki-mapper');

const DEFERRED_STABILIZE_MIN_MS = 15000;

function loadExistingCheckpointMap(checkpointFile) {
    const parsed = readJsonSafe(checkpointFile, null);
    if (!parsed || typeof parsed !== 'object') {
        return {};
    }

    if (parsed.byMaHang && typeof parsed.byMaHang === 'object' && !Array.isArray(parsed.byMaHang)) {
        return { ...parsed.byMaHang };
    }

    return {};
}

function loadCompletedPushCodes(pushCheckpointFile, resetPush = false) {
    if (resetPush) return new Set();
    const prev = readJsonSafe(pushCheckpointFile, null);
    if (!prev || prev.dryRun) return new Set();

    const doneCodes = new Set();
    for (const item of [...(prev.created || []), ...(prev.updated || [])]) {
        if (item?.maHang) {
            doneCodes.add(toCleanString(item.maHang));
        }
    }
    return doneCodes;
}

async function resolveCreateQueueDuplicates(queue, { dryRun = false, log = null } = {}) {
    const createItems = queue.filter((item) => item.action === 'create');
    if (createItems.length === 0) {
        return queue;
    }

    const createCodes = createItems.map((item) => toCleanString(item.maHang)).filter(Boolean);
    let existingNodes = [];

    try {
        existingNodes = await fetchWpTukiItemsSummaryByMaHangs(createCodes, {
            batchSize: 50,
            logger: log,
        });
    } catch (err) {
        log?.warn?.(`Không thể chạy pre-check trùng maHang trước khi tạo mới: ${err.message}`);
        return queue;
    }

    if (existingNodes.length === 0) {
        return queue;
    }

    const existingByMaHang = new Map();
    for (const node of existingNodes) {
        const mapped = mapWpTukiItem(node);
        const code = toCleanString(mapped?.info?.maHang);
        if (code && !existingByMaHang.has(code)) {
            existingByMaHang.set(code, mapped);
        }
    }

    if (existingByMaHang.size === 0) {
        return queue;
    }

    log?.warn?.(
        `Phát hiện ${existingByMaHang.size} mã hàng trong danh sách tạo mới đã tồn tại trên WordPress -> tự động chuyển sang UPDATE để chống trùng lặp.`
    );

    return queue.map((item) => {
        if (item.action !== 'create') return item;
        const foundWp = existingByMaHang.get(toCleanString(item.maHang));
        if (!foundWp) return item;

        return {
            ...item,
            action: 'update',
            wpId: foundWp.wpId,
            databaseId: foundWp.databaseId,
            existingWp: foundWp,
            changes: [{ field: '_dedup_reclassified', oldValue: 'create', newValue: `update (WP #${foundWp.databaseId})` }],
            dryRun,
        };
    });
}

async function reconcileRecoveredTukiItem(deferredItem, existingNode, { log } = {}) {
    const existingWp = mapWpTukiItem(existingNode);
    if (!existingWp.wpId) {
        throw new Error(`Không xác định được wpId hợp lệ cho mã hàng ${deferredItem.maHang}`);
    }

    const syncInput = buildUpdateTukiItemInput(deferredItem.data, existingWp.wpId, existingWp, {
        syncedAt: new Date().toISOString(),
    });

    const saved = await updateWpTukiItem(syncInput, { logger: log });
    return {
        wpId: saved?.id || existingWp.wpId,
        databaseId: Number(saved?.databaseId || existingWp.databaseId) || null,
        title: saved?.title || existingWp.title || deferredItem.title,
        slug: saved?.slug || existingWp.slug || '',
    };
}

async function stepPushWp(
    diffResult,
    {
        dryRun = false,
        force = false,
        onlyMode = '',
        onlyId = '',
        limit = 0,
        resetPush = false,
        debugPayload = false,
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
    log?.step?.(5, `Đồng bộ mã hàng kho Tuki lên WordPress CMS [${modeLabel}]`);

    const normalizedMode = toCleanString(onlyMode).toLowerCase();
    let rawQueue = [];
    if (normalizedMode === 'create') {
        rawQueue = [...(diffResult?.toCreate || [])];
        log?.info?.(`Chế độ --mode=create: chỉ xử lý ${rawQueue.length} mã hàng tạo mới.`);
    } else if (normalizedMode === 'update') {
        rawQueue = [...(diffResult?.toUpdate || [])];
        log?.info?.(`Chế độ --mode=update: chỉ xử lý ${rawQueue.length} mã hàng cập nhật.`);
    } else {
        rawQueue = [...(diffResult?.toCreate || []), ...(diffResult?.toUpdate || [])];
    }

    const cleanOnlyId = toCleanString(onlyId);
    if (cleanOnlyId) {
        rawQueue = rawQueue.filter(
            (item) => toCleanString(item.maHang).toLowerCase() === cleanOnlyId.toLowerCase()
        );
        log?.info?.(`Lọc bước push theo --id=${cleanOnlyId}: còn ${rawQueue.length} mã hàng.`);
    }

    const completedCodes =
        dryRun || force ? new Set() : loadCompletedPushCodes(pushCheckpointFile, resetPush);
    if (completedCodes.size > 0) {
        log?.info?.(
            `Phát hiện push-checkpoint trước đó (${completedCodes.size} mã hàng đã đồng bộ). Dùng --reset-push nếu muốn đẩy lại từ đầu.`
        );
    }

    const pendingQueue = rawQueue.filter((item) => !completedCodes.has(toCleanString(item.maHang)));
    const resumedSkippedCount = rawQueue.length - pendingQueue.length;
    const slicedQueue = Number(limit) > 0 ? pendingQueue.slice(0, Number(limit)) : pendingQueue;

    const queue = await resolveCreateQueueDuplicates(slicedQueue, { dryRun, log });

    const unchangedItems = cleanOnlyId
        ? (diffResult?.unchanged || []).filter(
            (item) => toCleanString(item.maHang).toLowerCase() === cleanOnlyId.toLowerCase()
        )
        : diffResult?.unchanged || [];
    const delayMs = Number(PUSH_DELAY_MS ?? 250);

    const byMaHang = loadExistingCheckpointMap(sharedCheckpointFile);
    for (const item of unchangedItems) {
        if (item?.maHang) {
            byMaHang[item.maHang] = {
                maHang: item.maHang,
                wpId: item.wpId || byMaHang[item.maHang]?.wpId || null,
                databaseId: Number(item.databaseId || byMaHang[item.maHang]?.databaseId) || null,
                title: item.title,
                syncedAt: byMaHang[item.maHang]?.syncedAt || new Date().toISOString(),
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
            skipped: unchangedItems.length + resumedSkippedCount,
            failed: 0,
        },
        created: [],
        updated: [],
        failed: [],
        byMaHang,
    };

    const persistReport = () => {
        report.syncedAt = new Date().toISOString();
        if (pushCheckpointFile) {
            writeJsonAtomic(pushCheckpointFile, report);
        }
        if (sharedCheckpointFile) {
            writeJsonAtomic(sharedCheckpointFile, report);
        }
    };

    if (dryRun) {
        log?.warn?.(
            `[DRY-RUN] Không ghi dữ liệu lên WordPress. Hàng đợi dự kiến: ${queue.length} mã hàng.`
        );
        for (let i = 0; i < queue.length; i += 1) {
            const item = queue[i];
            const isUpdate = item.action === 'update';
            const input = isUpdate
                ? buildUpdateTukiItemInput(item.data, item.wpId, item.existingWp)
                : buildCreateTukiItemInput(item.data);

            const tag = isUpdate
                ? `${force ? 'UPDATE-FORCE' : 'UPDATE'} WP #${item.databaseId || '?'}`
                : 'CREATE';
            const infoMeta = input.fitgearTukiItemMeta?.info || {};
            const stockNote = `tồn=${infoMeta.tonKho}, demo=${infoMeta.tonDemo}, giá=${infoMeta.giaBan ?? 'null'}`;
            log?.dim?.(`[${i + 1}/${queue.length}] [${tag}] ${item.maHang} — ${item.title} | ${stockNote}`);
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
        log?.skip?.('Không có mã hàng kho Tuki mới hoặc thay đổi nào cần đẩy lên WordPress.');
        if (sharedCheckpointFile) {
            writeJsonAtomic(sharedCheckpointFile, report);
        }
        return report;
    }

    const deferredCreateQueue = [];

    for (let i = 0; i < queue.length; i += 1) {
        const item = queue[i];
        const isUpdate = item.action === 'update';
        const prefix = `[${i + 1}/${queue.length}]`;
        const itemStartedAt = performance.now();

        try {
            const syncedAt = new Date().toISOString();
            const input = isUpdate
                ? buildUpdateTukiItemInput(item.data, item.wpId, item.existingWp, { syncedAt })
                : buildCreateTukiItemInput(item.data, { syncedAt });

            if (debugPayload) {
                log?.dim?.(
                    `${prefix} GraphQL Input (${item.maHang} — ${item.title}):\n${JSON.stringify(input, null, 2)}`
                );
            }

            const saved = isUpdate
                ? await updateWpTukiItem(input, { logger: log })
                : await createWpTukiItem(input, { logger: log });

            if (!saved?.databaseId && !saved?.id) {
                throw new Error('WPGraphQL không trả về thông tin tukiItem sau khi lưu.');
            }

            const itemElapsed = formatDuration(performance.now() - itemStartedAt);
            const record = {
                maHang: item.maHang,
                wpId: saved.id || item.wpId || null,
                databaseId: Number(saved.databaseId || item.databaseId) || null,
                title: saved.title || item.title,
                slug: saved.slug || item.slug || '',
                duration: itemElapsed,
                syncedAt,
            };

            byMaHang[item.maHang] = record;

            if (isUpdate) {
                report.updated.push({ ...record, changes: item.changes || [] });
                report.summary.updated += 1;
                log?.success?.(
                    `${prefix} Cập nhật [${item.maHang}] "${item.title}" -> WP #${record.databaseId} [${itemElapsed}]`
                );
                const changedFields = (item.changes || []).map((c) => c.field).join(', ');
                if (changedFields) {
                    log?.dim?.(`Trường đã cập nhật: ${changedFields}`);
                }
            } else {
                report.created.push(record);
                report.summary.created += 1;
                const nhom = item.data?.info?.nhomHang || '(Không nhóm)';
                log?.success?.(
                    `${prefix} Tạo mới [${item.maHang}] "${item.title}" -> WP #${record.databaseId} (Nhóm: ${nhom}) [${itemElapsed}]`
                );
            }
        } catch (err) {
            const itemElapsed = formatDuration(performance.now() - itemStartedAt);
            const message = err?.message || String(err);

            if (!isUpdate && (err?.isDeferredCreateCandidate || isUncertainCreateTimeoutError(err))) {
                log?.warn?.(
                    `${prefix} Tạm hoãn [${item.maHang}] "${item.title}" [${itemElapsed}] do lỗi mạng/timeout (${message}) -> chuyển sang hậu kiểm cuối phiên.`
                );
                deferredCreateQueue.push({
                    ...item,
                    deferredAt: Date.now(),
                    initialError: message,
                });
            } else {
                report.failed.push({
                    action: item.action,
                    maHang: item.maHang,
                    title: item.title,
                    duration: itemElapsed,
                    error: message,
                });
                report.summary.failed += 1;
                log?.error?.(
                    `${prefix} Lỗi [${item.maHang}] "${item.title}" [${itemElapsed}]: ${message}`,
                    err
                );
            }
        }

        persistReport();

        if (i < queue.length - 1 && delayMs > 0) {
            await sleep(delayMs);
        }
    }

    if (deferredCreateQueue.length > 0) {
        log?.info?.(
            `Bắt đầu hậu kiểm ${deferredCreateQueue.length} mã hàng tạm hoãn sau lỗi mạng/timeout...`
        );

        for (let d = 0; d < deferredCreateQueue.length; d += 1) {
            const deferredItem = deferredCreateQueue[d];
            const defPrefix = `[Hậu kiểm ${d + 1}/${deferredCreateQueue.length}]`;
            const defStartedAt = performance.now();

            const waitSinceTimeout = Date.now() - deferredItem.deferredAt;
            if (waitSinceTimeout < DEFERRED_STABILIZE_MIN_MS) {
                const remainMs = DEFERRED_STABILIZE_MIN_MS - waitSinceTimeout;
                log?.dim?.(
                    `${defPrefix} Đợi thêm ${formatDuration(remainMs)} để tiến trình PHP ngầm của [${deferredItem.maHang}] hoàn tất...`
                );
                await sleep(remainMs);
            }

            try {
                const existingNode = await fetchWpTukiItemByMaHang(deferredItem.maHang, {
                    logger: log,
                });

                if (existingNode) {
                    log?.info?.(
                        `${defPrefix} Phát hiện [${deferredItem.maHang}] "${deferredItem.title}" đã tồn tại trên CMS (WP #${existingNode.databaseId}) -> gọi updateTukiItem để đồng bộ đầy đủ trường.`
                    );

                    const synced = await reconcileRecoveredTukiItem(deferredItem, existingNode, {
                        log,
                    });

                    const defElapsed = formatDuration(performance.now() - defStartedAt);
                    const record = {
                        maHang: deferredItem.maHang,
                        wpId: synced.wpId,
                        databaseId: synced.databaseId,
                        title: synced.title,
                        slug: synced.slug,
                        recoveredAfterTimeout: true,
                        duration: defElapsed,
                        syncedAt: new Date().toISOString(),
                    };

                    byMaHang[deferredItem.maHang] = record;
                    report.created.push(record);
                    report.summary.created += 1;
                    log?.success?.(
                        `${defPrefix} Khôi phục & đồng bộ đủ trường [${deferredItem.maHang}] "${deferredItem.title}" -> WP #${record.databaseId} [${defElapsed}]`
                    );
                } else {
                    log?.info?.(
                        `${defPrefix} Xác nhận [${deferredItem.maHang}] "${deferredItem.title}" chưa tồn tại trên CMS -> thực hiện tạo mới lại (createTukiItem).`
                    );

                    const retryInput = buildCreateTukiItemInput(deferredItem.data, {
                        syncedAt: new Date().toISOString(),
                    });

                    let saved = null;
                    try {
                        saved = await createWpTukiItem(retryInput, { logger: log });
                    } catch (retryErr) {
                        if (isUncertainCreateTimeoutError(retryErr)) {
                            await sleep(DEFERRED_STABILIZE_MIN_MS);
                            const lateNode = await fetchWpTukiItemByMaHang(deferredItem.maHang, {
                                logger: log,
                            });
                            if (lateNode) {
                                saved = await reconcileRecoveredTukiItem(deferredItem, lateNode, {
                                    log,
                                });
                            } else {
                                throw retryErr;
                            }
                        } else {
                            throw retryErr;
                        }
                    }

                    if (!saved?.databaseId && !saved?.id) {
                        throw new Error('WPGraphQL không trả về thông tin tukiItem sau khi tạo lại.');
                    }

                    const defElapsed = formatDuration(performance.now() - defStartedAt);
                    const record = {
                        maHang: deferredItem.maHang,
                        wpId: saved.id || saved.wpId || null,
                        databaseId: Number(saved.databaseId) || null,
                        title: saved.title || deferredItem.title,
                        slug: saved.slug || '',
                        retriedAfterTimeout: true,
                        duration: defElapsed,
                        syncedAt: new Date().toISOString(),
                    };

                    byMaHang[deferredItem.maHang] = record;
                    report.created.push(record);
                    report.summary.created += 1;
                    log?.success?.(
                        `${defPrefix} Tạo mới thành công sau hậu kiểm [${deferredItem.maHang}] "${deferredItem.title}" -> WP #${record.databaseId} [${defElapsed}]`
                    );
                }
            } catch (err) {
                const defElapsed = formatDuration(performance.now() - defStartedAt);
                const message = err?.message || String(err);
                report.failed.push({
                    action: 'create',
                    maHang: deferredItem.maHang,
                    title: deferredItem.title,
                    duration: defElapsed,
                    error: message,
                });
                report.summary.failed += 1;
                log?.error?.(
                    `${defPrefix} Lỗi [${deferredItem.maHang}] "${deferredItem.title}" [${defElapsed}]: ${message}`,
                    err
                );
            }

            persistReport();

            if (d < deferredCreateQueue.length - 1 && delayMs > 0) {
                await sleep(delayMs);
            }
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
    pushTukiItemsToWp: stepPushWp,
};