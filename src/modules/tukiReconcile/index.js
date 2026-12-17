const fs = require('fs');
const {
    TUKI_ITEM_FILES,
    PRODUCT_FILES,
    TUKI_RECONCILE_FILES,
} = require('../../config/env');
const { createLogger, colorize, ANSI } = require('../../core/logger');
const { readJsonSafe, toCleanString, formatDuration } = require('../../core/transform');
const { stepLoadLocalData } = require('./steps/01-load-local');
const { stepMatchVariations } = require('./steps/02-match-variations');
const { stepReconcileStock } = require('./steps/03-reconcile-stock');
const { stepExportReport } = require('./steps/04-report-export');

function resetReconcileFiles(log) {
    const targets = [
        TUKI_RECONCILE_FILES.MERGED_CATALOG,
        TUKI_RECONCILE_FILES.MATCH_RESULT,
        TUKI_RECONCILE_FILES.RECONCILE_REPORT,
    ];
    let removed = 0;
    for (const filePath of targets) {
        if (filePath && fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            removed += 1;
        }
    }
    log.warn(`Đã xóa ${removed} tệp dữ liệu trung gian của module tukiReconcile (--reset).`);
}

function readCachedStepFile(filePath, stepHint) {
    const parsed = readJsonSafe(filePath, null);
    if (!parsed || typeof parsed !== 'object') {
        throw new Error(
            `Không tìm thấy dữ liệu hợp lệ tại ${filePath}. Hãy chạy "--step=${stepHint}" trước.`
        );
    }
    return parsed;
}

async function runTukiReconcileModule(options = {}) {
    const opts = typeof options === 'object' && options !== null ? options : {};
    const step = toCleanString(opts.step, 'all').toLowerCase();
    const source = toCleanString(opts.source, 'local').toLowerCase();
    const exportFormat = toCleanString(opts.exportFormat).toLowerCase();
    const minScore = Number(opts.minScore) > 0 && Number(opts.minScore) <= 1 ? Number(opts.minScore) : 0.78;
    const onlyId = toCleanString(opts.id || opts.onlyId);
    const limit = Number(opts.limit) > 0 ? Number(opts.limit) : 0;
    const reset = Boolean(opts.reset);

    if (source !== 'local') {
        throw new Error(`Nguồn dữ liệu --source="${source}" chưa được hỗ trợ. Hiện chỉ hỗ trợ --source=local.`);
    }

    const startedAt = performance.now();
    const log = createLogger('tukiReconcile', step);

    const flagsSummary = [
        `step=${step}`,
        `source=${source}`,
        `minScore=${minScore}`,
        exportFormat ? `export=${exportFormat}` : 'export=log+json',
        onlyId ? `id=${onlyId}` : '',
        limit > 0 ? `limit=${limit}` : '',
        reset ? 'reset=true' : '',
    ]
        .filter(Boolean)
        .join(' | ');

    log.banner(`ĐỐI SOÁT DỮ LIỆU KHO TUKI & BIẾN THỂ SẢN PHẨM\n  Cấu hình: ${flagsSummary}`);
    log.dim(`File log chi tiết: ${log.logFilePath}`);

    if (reset) {
        resetReconcileFiles(log);
    }

    if (step === 'load') {
        return stepLoadLocalData({
            tukiFile: TUKI_ITEM_FILES.TRANSFORMED_ITEMS,
            enrichedProductsFile: PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED,
            variationsCheckpointFile: PRODUCT_FILES.VARIATIONS_CHECKPOINT,
            outputFile: TUKI_RECONCILE_FILES.MERGED_CATALOG,
            onlyId,
            limit,
            log,
        });
    }

    if (step === 'match') {
        const merged = readCachedStepFile(TUKI_RECONCILE_FILES.MERGED_CATALOG, 'load');
        return stepMatchVariations(merged.tukiItems || [], merged.products || [], {
            outputFile: TUKI_RECONCILE_FILES.MATCH_RESULT,
            minScore,
            log,
        });
    }

    if (step === 'reconcile') {
        const merged = readCachedStepFile(TUKI_RECONCILE_FILES.MERGED_CATALOG, 'load');
        const matched = readCachedStepFile(TUKI_RECONCILE_FILES.MATCH_RESULT, 'match');
        return stepReconcileStock(matched.autoMatched || [], merged.products || [], {
            log,
        });
    }

    if (step === 'report') {
        const merged = readCachedStepFile(TUKI_RECONCILE_FILES.MERGED_CATALOG, 'load');
        const matched = readCachedStepFile(TUKI_RECONCILE_FILES.MATCH_RESULT, 'match');
        const stockResult = stepReconcileStock(matched.autoMatched || [], merged.products || [], {
            log,
        });
        return stepExportReport({
            source,
            loadResult: merged,
            matchResult: matched,
            stockResult,
            exportFormat,
            outputJsonFile: TUKI_RECONCILE_FILES.RECONCILE_REPORT,
            log,
        });
    }

    if (step !== 'all') {
        throw new Error(
            `Bước không hợp lệ cho module tukiReconcile: "${step}". Các bước hợp lệ: all, load, match, reconcile, report`
        );
    }

    // Pipeline đầy đủ: 01-load-local -> 02-match-variations -> 03-reconcile-stock -> 04-report-export
    const loadResult = stepLoadLocalData({
        tukiFile: TUKI_ITEM_FILES.TRANSFORMED_ITEMS,
        enrichedProductsFile: PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED,
        variationsCheckpointFile: PRODUCT_FILES.VARIATIONS_CHECKPOINT,
        outputFile: TUKI_RECONCILE_FILES.MERGED_CATALOG,
        onlyId,
        limit,
        log,
    });

    const matchResult = stepMatchVariations(loadResult.tukiItems, loadResult.products, {
        outputFile: TUKI_RECONCILE_FILES.MATCH_RESULT,
        minScore,
        log,
    });

    const stockResult = stepReconcileStock(
        matchResult._runtimeAutoMatched || matchResult.autoMatched,
        loadResult.products,
        { log }
    );

    const reportResult = stepExportReport({
        source,
        loadResult,
        matchResult,
        stockResult,
        exportFormat,
        outputJsonFile: TUKI_RECONCILE_FILES.RECONCILE_REPORT,
        log,
    });

    const totalElapsed = formatDuration(performance.now() - startedAt);
    const totalProcessed = loadResult.stats.totalTukiLoaded ?? loadResult.stats.commercialTukiCount;
    console.log('');
    log.banner(
        `TỔNG KẾT ĐỐI SOÁT TUKI (${source.toUpperCase()}) — ${totalElapsed}\n` +
        `  • Mã Tuki xử lý: ${colorize(totalProcessed, ANSI.brightCyan)} (${loadResult.stats.commercialTukiCount} thương mại, ${loadResult.stats.demoTukiCount ?? 0} mã demo)\n` +
        `  • Ghép cặp biến thể: ${colorize(matchResult.summary.autoMatchedCount, ANSI.brightGreen)} tự động (${matchResult.summary.autoMatchRatePercent}%) | ${colorize(matchResult.summary.needsReviewCount, ANSI.yellow)} cần duyệt | ${colorize(matchResult.summary.unmatchedCount, ANSI.red)} chưa khớp\n` +
        `  • Đối soát tồn kho: ${colorize(stockResult.summary.matchInStock + stockResult.summary.matchOutOfStock, ANSI.brightGreen)} khớp | ${colorize(stockResult.mismatchItems.length, stockResult.mismatchItems.length > 0 ? ANSI.red : ANSI.dim)} lệch (Tuki còn-Web hết=${stockResult.summary.mismatchTukiHasWebOos}, Tuki hết-Web còn=${stockResult.summary.mismatchTukiOosWebHas}, Lệch SL=${stockResult.summary.mismatchQty})\n` +
        `  • File log: ${log.logFilePath}\n` +
        `  • Báo cáo JSON: ${reportResult.reportJsonFile}` +
        (reportResult.exportedXlsxFile ? `\n  • File Excel: ${reportResult.exportedXlsxFile}` : '')
    );

    return {
        module: 'tukiReconcile',
        source,
        summary: {
            load: loadResult.stats,
            match: matchResult.summary,
            stock: stockResult.summary,
        },
        files: {
            logFile: log.logFilePath,
            reportJson: reportResult.reportJsonFile,
            reportXlsx: reportResult.exportedXlsxFile || null,
        },
    };
}

module.exports = {
    runTukiReconcileModule,
    reconcileTukiItems: runTukiReconcileModule,
    run: runTukiReconcileModule,
    stepLoadLocalData,
    stepMatchVariations,
    stepReconcileStock,
    stepExportReport,
};