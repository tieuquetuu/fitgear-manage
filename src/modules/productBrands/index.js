const fs = require('fs');
const { getModulePaths, SHARED_FILES } = require('../../config/env');
const { createLogger, colorize, ANSI } = require('../../core/logger');
const { readJsonSafe, toCleanString, formatDuration } = require('../../core/transform');
const { ensureGraphQLAuthenticated } = require('../../services/wp-graphql');
const { stepFetchLegacy } = require('./steps/01-fetch-legacy');
const { stepFetchWp } = require('./steps/02-fetch-wp');
const { stepDiff } = require('./steps/03-diff');
const { stepPushWp } = require('./steps/04-push-wp');

function resolvePaths() {
    const modPaths = getModulePaths('productBrands');
    return {
        dataDir: modPaths.dataDir,
        legacyFile: modPaths.legacyRawFile,
        wpFile: modPaths.wpRawFile,
        diffFile: modPaths.diffFile,
        pushCheckpointFile: modPaths.pushCheckpointFile,
        sharedCheckpointFile: SHARED_FILES.PRODUCT_BRANDS_CHECKPOINT || modPaths.checkpointFile,
    };
}

function resetModuleFiles(paths, log) {
    const targets = [
        paths.legacyFile,
        paths.wpFile,
        paths.diffFile,
        paths.pushCheckpointFile,
        paths.sharedCheckpointFile,
    ];
    let removed = 0;
    for (const filePath of targets) {
        if (filePath && fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            removed += 1;
        }
    }
    log.warn(`Đã xóa ${removed} tệp cache/checkpoint cũ của module productBrands (--reset).`);
}

function readItemsFromFile(filePath, stepHint) {
    const parsed = readJsonSafe(filePath, null);
    if (!parsed || !Array.isArray(parsed.items)) {
        throw new Error(`Không tìm thấy dữ liệu hợp lệ tại ${filePath}. Hãy chạy "--step=${stepHint}" trước.`);
    }
    return parsed.items;
}

async function runProductBrandsModule(options = {}) {
    const opts = typeof options === 'object' && options !== null ? options : {};
    const step = toCleanString(opts.step, 'all').toLowerCase();
    const dryRun = Boolean(opts.dryRun);
    const force = Boolean(opts.force);
    const reset = Boolean(opts.reset);
    const resetPush = Boolean(opts.resetPush);
    const debugPayload = Boolean(opts.debugPayload);
    const onlyMode = toCleanString(opts.onlyMode);
    const limit = Number(opts.limit) > 0 ? Number(opts.limit) : 0;
    const onlyId = toCleanString(opts.id || opts.onlyId);

    const startedAt = performance.now();
    const log = createLogger('productBrands', step);
    const paths = resolvePaths();

    const flagsSummary = [
        `step=${step}`,
        dryRun ? 'DRY-RUN' : 'LIVE',
        onlyMode ? `mode=${onlyMode}` : '',
        onlyId ? `id=${onlyId}` : '',
        limit > 0 ? `limit=${limit}` : '',
        force ? 'force=true' : '',
        reset ? 'reset=true' : '',
    ]
        .filter(Boolean)
        .join(' | ');

    log.banner(`ĐỒNG BỘ THƯƠNG HIỆU SẢN PHẨM (PRODUCT BRANDS)\n  Cấu hình: ${flagsSummary}`);
    log.dim(`File log chi tiết: ${log.logFilePath}`);

    if (reset) {
        resetModuleFiles(paths, log);
    }

    if (step === 'legacy') {
        return stepFetchLegacy({ outputFile: paths.legacyFile, log });
    }

    if (step === 'diff') {
        const legacyItems = readItemsFromFile(paths.legacyFile, 'legacy');
        const wpItems = readItemsFromFile(paths.wpFile, 'wp');
        return stepDiff(legacyItems, wpItems, {
            outputFile: paths.diffFile,
            onlyId,
            force,
            log,
        });
    }

    // Các bước làm việc với WPGraphQL (wp, fetch, push, all) đều xác thực trước
    if (step === 'wp' || step === 'fetch' || step === 'all' || (step === 'push' && !dryRun)) {
        await ensureGraphQLAuthenticated(log);
    }

    if (step === 'wp') {
        return stepFetchWp({ outputFile: paths.wpFile, log });
    }

    if (step === 'fetch') {
        const [legacy, wp] = await Promise.all([
            stepFetchLegacy({ outputFile: paths.legacyFile, log }),
            stepFetchWp({ outputFile: paths.wpFile, log }),
        ]);
        return { legacy, wp };
    }

    if (step === 'push') {
        const diff = readJsonSafe(paths.diffFile, null);
        if (!diff) {
            throw new Error(`Không tìm thấy file diff: ${paths.diffFile}. Hãy chạy "--step=diff" trước.`);
        }
        return stepPushWp(diff, {
            dryRun,
            force,
            onlyMode,
            limit,
            resetPush,
            debugPayload,
            pushCheckpointFile: paths.pushCheckpointFile,
            sharedCheckpointFile: paths.sharedCheckpointFile,
            log,
        });
    }

    // Pipeline đầy đủ: 01-fetch-legacy & 02-fetch-wp -> 03-diff -> 04-push-wp
    const [legacy, wp] = await Promise.all([
        stepFetchLegacy({ outputFile: paths.legacyFile, log }),
        stepFetchWp({ outputFile: paths.wpFile, log }),
    ]);

    const diff = stepDiff(legacy.items, wp.items, {
        outputFile: paths.diffFile,
        onlyId,
        force,
        log,
    });

    const push = await stepPushWp(diff, {
        dryRun,
        force,
        onlyMode,
        limit,
        resetPush,
        debugPayload,
        pushCheckpointFile: paths.pushCheckpointFile,
        sharedCheckpointFile: paths.sharedCheckpointFile,
        log,
    });

    const totalElapsed = formatDuration(performance.now() - startedAt);
    console.log('');
    log.banner(
        `TỔNG KẾT PRODUCT BRANDS (${dryRun ? 'DRY-RUN' : 'HOÀN TẤT'}) — ${totalElapsed}\n` +
        `  • Legacy: ${colorize(legacy.total, ANSI.brightCyan)} | WordPress trước sync: ${colorize(wp.total, ANSI.brightCyan)}\n` +
        `  • Tạo mới: ${colorize(push.summary.created, ANSI.brightGreen)} | Cập nhật: ${colorize(push.summary.updated, ANSI.brightBlue)} | Bỏ qua: ${colorize(push.summary.skipped, ANSI.yellow)} | Lỗi: ${colorize(push.summary.failed, push.summary.failed > 0 ? ANSI.red : ANSI.dim)}\n` +
        `  • Checkpoint: ${paths.sharedCheckpointFile}`
    );

    return {
        module: 'productBrands',
        dryRun,
        summary: {
            legacy: legacy.total,
            wpBefore: wp.total,
            created: push.summary.created,
            updated: push.summary.updated,
            skipped: push.summary.skipped,
            failed: push.summary.failed,
        },
        diff,
        push,
    };
}

module.exports = {
    runProductBrandsModule,
    syncProductBrands: runProductBrandsModule,
    run: runProductBrandsModule,
    stepFetchLegacy,
    stepFetchWp,
    stepDiff,
    stepPushWp,
};