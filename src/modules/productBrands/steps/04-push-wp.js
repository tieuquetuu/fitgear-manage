const fs = require('fs');
const path = require('path');
const rawConfig = require('../../../config/env');
const retryUtil = require('../../../core/retry');
const { createWpBrand, updateWpBrand } = require('../product-brand-client');
const { buildBrandMutationInput } = require('../product-brand-mapper');

const config = rawConfig?.config || rawConfig || {};
const withRetry =
    retryUtil?.withRetry ||
    retryUtil?.retryAsync ||
    (typeof retryUtil === 'function' ? retryUtil : null);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function saveJson(filePath, data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function loadExistingLegacyMap(checkpointFile) {
    if (!checkpointFile || !fs.existsSync(checkpointFile)) {
        return {};
    }

    try {
        const parsed = JSON.parse(fs.readFileSync(checkpointFile, 'utf8'));
        if (parsed && typeof parsed.byLegacyId === 'object' && parsed.byLegacyId !== null) {
            return { ...parsed.byLegacyId };
        }
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const map = {};
            for (const [key, val] of Object.entries(parsed)) {
                if (/^\d+$/.test(key) && v && typeof v === 'object') {
                    map[key] = val;
                }
            }
            return map;
        }
    } catch (_) {
        return {};
    }

    return {};
}

async function stepPushWp(
    diffResult,
    { dryRun = false, limit = null, pushCheckpointFile = null, sharedCheckpointFile = null, log } = {}
) {
    const rawQueue = [...(diffResult?.toCreate || []), ...(diffResult?.toUpdate || [])];
    const queue = Number(limit) > 0 ? rawQueue.slice(0, Number(limit)) : rawQueue;
    const skipped = diffResult?.skipped || [];
    const delayMs = Number(config.PUSH_DELAY_MS ?? process.env.PUSH_DELAY_MS ?? 150);

    const byLegacyId = loadExistingLegacyMap(sharedCheckpointFile);
    for (const item of skipped) {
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
        summary: {
            totalQueued: queue.length,
            created: 0,
            updated: 0,
            skipped: skipped.length,
            failed: 0,
        },
        created: [],
        updated: [],
        failed: [],
        byLegacyId,
    };

    if (dryRun) {
        log?.info?.(
            `[DRY-RUN] Sẽ tạo mới ${diffResult?.toCreate?.length || 0}, cập nhật ${diffResult?.toUpdate?.length || 0} thương hiệu.`
        );
        if (pushCheckpointFile) {
            saveJson(pushCheckpointFile, report);
        }
        return report;
    }

    for (let i = 0; i < queue.length; i += 1) {
        const item = queue[i];
        const isUpdate = item.action === 'update';

        try {
            const input = buildBrandMutationInput(
                item.data,
                isUpdate ? item.wpId : null,
                isUpdate ? item.existingWp : null
            );
            const execute = () => (isUpdate ? updateWpBrand(input) : createWpBrand(input));
            const saved = typeof withRetry === 'function' ? await withRetry(execute) : await execute();

            const record = {
                legacyId: item.legacyId,
                wpId: saved?.id || item.wpId || null,
                databaseId: Number(saved?.databaseId || item.databaseId) || null,
                name: saved?.name || item.name,
                slug: saved?.slug || item.slug,
                syncedAt: new Date().toISOString(),
            };

            byLegacyId[item.legacyId] = record;

            if (isUpdate) {
                report.updated.push({ ...record, changes: item.changes || [] });
                report.summary.updated += 1;
                log?.info?.(
                    `[${i + 1}/${queue.length}] Cập nhật brand #${item.legacyId} (${item.name}) -> WP #${record.databaseId}`
                );
            } else {
                report.created.push(record);
                report.summary.created += 1;
                log?.info?.(
                    `[${i + 1}/${queue.length}] Tạo mới brand #${item.legacyId} (${item.name}) -> WP #${record.databaseId}`
                );
            }
        } catch (err) {
            const message = err?.message || String(err);
            report.failed.push({
                action: item.action,
                legacyId: item.legacyId,
                name: item.name,
                slug: item.slug,
                error: message,
            });
            report.summary.failed += 1;
            log?.error?.(`[${i + 1}/${queue.length}] Lỗi brand #${item.legacyId} (${item.name}): ${message}`);
        }

        report.syncedAt = new Date().toISOString();
        if (pushCheckpointFile) {
            saveJson(pushCheckpointFile, report);
        }
        if (sharedCheckpointFile) {
            saveJson(sharedCheckpointFile, report);
        }

        if (i < queue.length - 1 && delayMs > 0) {
            await sleep(delayMs);
        }
    }

    if (queue.length === 0 && sharedCheckpointFile) {
        saveJson(sharedCheckpointFile, report);
    }

    return report;
}

module.exports = {
    stepPushWp,
    pushBrandsToWp: stepPushWp,
};