const fs = require('fs');
const {
    TUKI_SHEET_ID,
    TUKI_SHEET_NAME,
    TUKI_SHEET_FILE,
    TUKI_ITEM_FILES,
} = require('../../config/env');
const { createLogger, colorize, ANSI } = require('../../core/logger');
const { readJsonSafe, toCleanString, formatDuration } = require('../../core/transform');
const { ensureGraphQLAuthenticated } = require('../../services/wp-graphql');
const { stepFetchSheet } = require('./steps/01-fetch-sheet');
const { stepTransformSheet } = require('./steps/02-transform');
const { stepFetchWp } = require('./steps/03-fetch-wp');
const { stepDiff } = require('./steps/04-diff');
const { stepPushWp } = require('./steps/05-push-wp');

function resetModuleFiles(log) {
    const targets = [
        TUKI_ITEM_FILES.RAW_SHEET,
        TUKI_ITEM_FILES.TRANSFORMED_ITEMS,
        TUKI_ITEM_FILES.WP_TUKI_ITEMS,
        TUKI_ITEM_FILES.TUKI_ITEMS_DIFF,
        TUKI_ITEM_FILES.PUSH_CHECKPOINT,
        TUKI_ITEM_FILES.TUKI_ITEMS_CHECKPOINT,
    ];
    let removed = 0;
    for (const filePath of targets) {
        if (filePath && fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            removed += 1;
        }
    }
    log.warn(`Đã xóa ${removed} tệp cache/checkpoint cũ của module tukiItems (--reset).`);
}

function readRecordsFromFile(filePath, keyName, stepHint) {
    const parsed = readJsonSafe(filePath, null);
    if (!parsed || !Array.isArray(parsed[keyName])) {
        throw new Error(
            `Không tìm thấy dữ liệu hợp lệ tại ${filePath}. Hãy chạy "--step=${stepHint}" trước.`
        );
    }
    return parsed[keyName];
}

async function runTukiItemsModule(options = {}) {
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
    const log = createLogger('tukiItems', step);

    const flagsSummary = [
        `step=${step}`,
        dryRun ? 'DRY-RUN' : 'LIVE',
        `sheet=${TUKI_SHEET_NAME || 'TONGHOP'}`,
        onlyMode ? `mode=${onlyMode}` : '',
        onlyId ? `id=${onlyId}` : '',
        limit > 0 ? `limit=${limit}` : '',
        force ? 'force=true' : '',
        reset ? 'reset=true' : '',
    ]
        .filter(Boolean)
        .join(' | ');

    log.banner(`ĐỒNG BỘ MÃ HÀNG KHO TUKI (TUKI ITEMS)\n  Cấu hình: ${flagsSummary}`);
    log.dim(`File log chi tiết: ${log.logFilePath}`);

    if (reset) {
        resetModuleFiles(log);
    }

    if (step === 'fetch' || step === 'sheet') {
        return stepFetchSheet({
            outputFile: TUKI_ITEM_FILES.RAW_SHEET,
            sheetId: TUKI_SHEET_ID,
            sheetName: TUKI_SHEET_NAME,
            sheetFile: TUKI_SHEET_FILE,
            log,
        });
    }

    if (step === 'transform') {
        const rawRows = readRecordsFromFile(TUKI_ITEM_FILES.RAW_SHEET, 'rows', 'fetch');
        return stepTransformSheet(rawRows, {
            outputFile: TUKI_ITEM_FILES.TRANSFORMED_ITEMS,
            onlyId,
            limit,
            log,
        });
    }

    if (step === 'diff') {
        const sheetItems = readRecordsFromFile(
            TUKI_ITEM_FILES.TRANSFORMED_ITEMS,
            'items',
            'transform'
        );
        const wpItems = readRecordsFromFile(TUKI_ITEM_FILES.WP_TUKI_ITEMS, 'items', 'wp');
        return stepDiff(sheetItems, wpItems, {
            outputFile: TUKI_ITEM_FILES.TUKI_ITEMS_DIFF,
            onlyId,
            force,
            log,
        });
    }

    if (step === 'wp' || step === 'all' || (step === 'push' && !dryRun)) {
        await ensureGraphQLAuthenticated(log);
    }

    if (step === 'wp') {
        const transformedParsed = readJsonSafe(TUKI_ITEM_FILES.TRANSFORMED_ITEMS, null);
        const maHangs = Array.isArray(transformedParsed?.items)
            ? transformedParsed.items.map((i) => i.maHang)
            : [];
        return stepFetchWp({
            outputFile: TUKI_ITEM_FILES.WP_TUKI_ITEMS,
            onlyId,
            maHangs,
            log,
        });
    }

    if (step === 'push') {
        const diff = readJsonSafe(TUKI_ITEM_FILES.TUKI_ITEMS_DIFF, null);
        if (!diff) {
            throw new Error(
                `Không tìm thấy file diff: ${TUKI_ITEM_FILES.TUKI_ITEMS_DIFF}. Hãy chạy "--step=diff" trước.`
            );
        }
        return stepPushWp(diff, {
            dryRun,
            force,
            onlyMode,
            onlyId,
            limit,
            resetPush,
            debugPayload,
            pushCheckpointFile: TUKI_ITEM_FILES.PUSH_CHECKPOINT,
            sharedCheckpointFile: TUKI_ITEM_FILES.TUKI_ITEMS_CHECKPOINT,
            log,
        });
    }

    if (step !== 'all') {
        throw new Error(
            `Bước không hợp lệ cho module tukiItems: "${step}". Các bước hợp lệ: all, fetch, transform, wp, diff, push`
        );
    }

    // Pipeline đầy đủ: 01-fetch-sheet -> 02-transform -> 03-fetch-wp -> 04-diff -> 05-push-wp
    const rawSheet = await stepFetchSheet({
        outputFile: TUKI_ITEM_FILES.RAW_SHEET,
        sheetId: TUKI_SHEET_ID,
        sheetName: TUKI_SHEET_NAME,
        sheetFile: TUKI_SHEET_FILE,
        log,
    });

    const transformed = stepTransformSheet(rawSheet.rows, {
        outputFile: TUKI_ITEM_FILES.TRANSFORMED_ITEMS,
        onlyId,
        limit,
        log,
    });

    const wp = await stepFetchWp({
        outputFile: TUKI_ITEM_FILES.WP_TUKI_ITEMS,
        onlyId,
        maHangs: transformed.items.map((i) => i.maHang),
        log,
    });

    const diff = stepDiff(transformed.items, wp.items, {
        outputFile: TUKI_ITEM_FILES.TUKI_ITEMS_DIFF,
        onlyId,
        force,
        log,
    });

    const push = await stepPushWp(diff, {
        dryRun,
        force,
        onlyMode,
        onlyId,
        limit,
        resetPush,
        debugPayload,
        pushCheckpointFile: TUKI_ITEM_FILES.PUSH_CHECKPOINT,
        sharedCheckpointFile: TUKI_ITEM_FILES.TUKI_ITEMS_CHECKPOINT,
        log,
    });

    const totalElapsed = formatDuration(performance.now() - startedAt);
    console.log('');
    log.banner(
        `TỔNG KẾT TUKI ITEMS (${dryRun ? 'DRY-RUN' : 'HOÀN TẤT'}) — ${totalElapsed}\n` +
        `  • Sheet (${rawSheet.sheetName}): ${colorize(transformed.total, ANSI.brightCyan)} mã hàng | WordPress trước sync: ${colorize(wp.total, ANSI.brightCyan)}\n` +
        `  • Tạo mới: ${colorize(push.summary.created, ANSI.brightGreen)} | Cập nhật: ${colorize(push.summary.updated, ANSI.brightBlue)} | Bỏ qua: ${colorize(push.summary.skipped, ANSI.yellow)} | Lỗi: ${colorize(push.summary.failed, push.summary.failed > 0 ? ANSI.red : ANSI.dim)}\n` +
        `  • Checkpoint: ${TUKI_ITEM_FILES.TUKI_ITEMS_CHECKPOINT}`
    );

    return {
        module: 'tukiItems',
        dryRun,
        summary: {
            sheet: transformed.total,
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
    runTukiItemsModule,
    syncTukiItems: runTukiItemsModule,
    run: runTukiItemsModule,
    stepFetchSheet,
    stepTransformSheet,
    stepFetchWp,
    stepDiff,
    stepPushWp,
};