const fs = require('fs');
const {
    PRODUCT_FILES,
    SHARED_FILES,
    VARIATION_CONCURRENCY,
} = require('../../config/env');
const { createLogger, colorize, ANSI } = require('../../core/logger');
const { readJsonSafe, toCleanString, formatDuration } = require('../../core/transform');
const {
    ensureGraphQLAuthenticated,
    fetchTaxonomyLookupFromWp,
} = require('../../services/wp-graphql');
const { stepFetchLegacy } = require('./steps/01-fetch-legacy');
const { stepEnrichVariations } = require('./steps/02-enrich-variations');
const { stepFetchWp } = require('./steps/03-fetch-wp');
const { stepDiff } = require('./steps/04-diff');
const { stepPushWp } = require('./steps/05-push-wp');

function resetModuleFiles(log) {
    const targets = [
        PRODUCT_FILES.LEGACY_PRODUCTS,
        PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED,
        PRODUCT_FILES.WP_PRODUCTS,
        PRODUCT_FILES.PRODUCTS_DIFF,
        PRODUCT_FILES.VARIATIONS_CHECKPOINT,
        PRODUCT_FILES.PUSH_CHECKPOINT,
        PRODUCT_FILES.PRODUCTS_CHECKPOINT,
    ];
    let removed = 0;
    for (const filePath of targets) {
        if (filePath && fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            removed += 1;
        }
    }
    log.warn(`Đã xóa ${removed} tệp cache/checkpoint cũ của module products (--reset).`);
}

function readItemsFromFile(filePath, stepHint) {
    const parsed = readJsonSafe(filePath, null);
    if (!parsed || !Array.isArray(parsed.items)) {
        throw new Error(`Không tìm thấy dữ liệu hợp lệ tại ${filePath}. Hãy chạy "--step=${stepHint}" trước.`);
    }
    return parsed.items;
}

function extractLegacyToWpIdMap(checkpointFile) {
    const parsed = readJsonSafe(checkpointFile, null);
    const map = {};
    if (!parsed || typeof parsed !== 'object') return map;

    const source = parsed.byLegacyId && typeof parsed.byLegacyId === 'object' ? parsed.byLegacyId : parsed;
    for (const [legacyId, entry] of Object.entries(source)) {
        const dbId = Number(entry?.databaseId);
        if (/^\d+$/.test(legacyId) && Number.isInteger(dbId) && dbId > 0) {
            map[legacyId] = dbId;
        }
    }
    return map;
}

async function resolveTaxonomyMaps({ dryRun = false, log = null } = {}) {
    const categoryMap = extractLegacyToWpIdMap(SHARED_FILES.PRODUCT_CATEGORIES_CHECKPOINT);
    const brandMap = extractLegacyToWpIdMap(SHARED_FILES.PRODUCT_BRANDS_CHECKPOINT);

    const hasCatCheckpoint = Object.keys(categoryMap).length > 0;
    const hasBrandCheckpoint = Object.keys(brandMap).length > 0;

    if ((!hasCatCheckpoint || !hasBrandCheckpoint) && !dryRun) {
        log?.info?.('Bổ sung ánh xạ product_cat / product_brand từ WPGraphQL...');
        const liveLookup = await fetchTaxonomyLookupFromWp(log);
        Object.assign(categoryMap, liveLookup.categoryMap || {});
        Object.assign(brandMap, liveLookup.brandMap || {});
    }

    log?.dim?.(
        `Ánh xạ taxonomy sẵn sàng: ${Object.keys(categoryMap).length} danh mục, ${Object.keys(brandMap).length} thương hiệu.`
    );

    return { categoryMap, brandMap };
}

async function runProductsModule(options = {}) {
    const opts = typeof options === 'object' && options !== null ? options : {};
    const step = toCleanString(opts.step, 'all').toLowerCase();
    const dryRun = Boolean(opts.dryRun);
    const force = Boolean(opts.force);
    const reset = Boolean(opts.reset);
    const resetVariations = Boolean(opts.resetVariations);
    const resetPush = Boolean(opts.resetPush);
    const debugPayload = Boolean(opts.debugPayload);
    const skipMeta = Boolean(opts.skipMeta);
    const onlyMode = toCleanString(opts.onlyMode);
    const limit = Number(opts.limit) > 0 ? Number(opts.limit) : 0;
    const onlyId = toCleanString(opts.id || opts.onlyId);
    const concurrency = Math.max(1, Number(opts.concurrency) || VARIATION_CONCURRENCY);

    const startedAt = performance.now();
    const log = createLogger('products', step);

    const flagsSummary = [
        `step=${step}`,
        dryRun ? 'DRY-RUN' : 'LIVE',
        onlyMode ? `mode=${onlyMode}` : '',
        onlyId ? `id=${onlyId}` : '',
        limit > 0 ? `limit=${limit}` : '',
        `concurrency=${concurrency}`,
        force ? 'force=true' : '',
        skipMeta ? 'skipMeta=true' : '',
        reset ? 'reset=true' : '',
    ]
        .filter(Boolean)
        .join(' | ');

    log.banner(`ĐỒNG BỘ SẢN PHẨM (PRODUCTS)\n  Cấu hình: ${flagsSummary}`);
    log.dim(`File log chi tiết: ${log.logFilePath}`);

    if (reset) {
        resetModuleFiles(log);
    }

    if (step === 'legacy') {
        return stepFetchLegacy({
            outputFile: PRODUCT_FILES.LEGACY_PRODUCTS,
            onlyId,
            limit,
            log,
        });
    }

    if (step === 'variations') {
        const legacyItems = readItemsFromFile(PRODUCT_FILES.LEGACY_PRODUCTS, 'legacy');
        return stepEnrichVariations(legacyItems, {
            outputFile: PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED,
            variationsCheckpointFile: PRODUCT_FILES.VARIATIONS_CHECKPOINT,
            concurrency,
            resetVariations,
            onlyId,
            limit,
            log,
        });
    }

    if (step === 'diff') {
        const enrichedItems = readItemsFromFile(PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED, 'variations');
        const wpItems = readItemsFromFile(PRODUCT_FILES.WP_PRODUCTS, 'wp');
        return stepDiff(enrichedItems, wpItems, {
            outputFile: PRODUCT_FILES.PRODUCTS_DIFF,
            onlyId,
            force,
            log,
        });
    }

    if (step === 'wp' || step === 'fetch' || step === 'all' || (step === 'push' && !dryRun)) {
        await ensureGraphQLAuthenticated(log);
    }

    if (step === 'wp') {
        const enrichedParsed = readJsonSafe(PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED, null);
        const legacyIds = Array.isArray(enrichedParsed?.items)
            ? enrichedParsed.items.map((i) => i.legacyId)
            : [];
        return stepFetchWp({
            outputFile: PRODUCT_FILES.WP_PRODUCTS,
            onlyId,
            legacyIds,
            log,
        });
    }

    if (step === 'fetch') {
        const legacy = await stepFetchLegacy({
            outputFile: PRODUCT_FILES.LEGACY_PRODUCTS,
            onlyId,
            limit,
            log,
        });
        const enriched = await stepEnrichVariations(legacy.items, {
            outputFile: PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED,
            variationsCheckpointFile: PRODUCT_FILES.VARIATIONS_CHECKPOINT,
            concurrency,
            resetVariations,
            onlyId,
            limit,
            log,
        });
        const wp = await stepFetchWp({
            outputFile: PRODUCT_FILES.WP_PRODUCTS,
            onlyId,
            legacyIds: enriched.items.map((i) => i.legacyId),
            log,
        });
        return { legacy, enriched, wp };
    }

    if (step === 'push') {
        const diff = readJsonSafe(PRODUCT_FILES.PRODUCTS_DIFF, null);
        if (!diff) {
            throw new Error(`Không tìm thấy file diff: ${PRODUCT_FILES.PRODUCTS_DIFF}. Hãy chạy "--step=diff" trước.`);
        }
        const { categoryMap, brandMap } = await resolveTaxonomyMaps({ dryRun, log });
        return stepPushWp(diff, {
            dryRun,
            force,
            onlyMode,
            onlyId,
            limit,
            resetPush,
            debugPayload,
            skipMeta,
            categoryMap,
            brandMap,
            pushCheckpointFile: PRODUCT_FILES.PUSH_CHECKPOINT,
            sharedCheckpointFile: PRODUCT_FILES.PRODUCTS_CHECKPOINT,
            log,
        });
    }

    // Pipeline đầy đủ: 01-fetch-legacy -> 02-enrich-variations -> 03-fetch-wp -> 04-diff -> 05-push-wp
    const legacy = await stepFetchLegacy({
        outputFile: PRODUCT_FILES.LEGACY_PRODUCTS,
        onlyId,
        limit,
        log,
    });

    const enriched = await stepEnrichVariations(legacy.items, {
        outputFile: PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED,
        variationsCheckpointFile: PRODUCT_FILES.VARIATIONS_CHECKPOINT,
        concurrency,
        resetVariations,
        onlyId,
        limit,
        log,
    });

    const wp = await stepFetchWp({
        outputFile: PRODUCT_FILES.WP_PRODUCTS,
        onlyId,
        legacyIds: enriched.items.map((i) => i.legacyId),
        log,
    });

    const diff = stepDiff(enriched.items, wp.items, {
        outputFile: PRODUCT_FILES.PRODUCTS_DIFF,
        onlyId,
        force,
        log,
    });

    const { categoryMap, brandMap } = await resolveTaxonomyMaps({ dryRun, log });

    const push = await stepPushWp(diff, {
        dryRun,
        force,
        onlyMode,
        onlyId,
        limit,
        resetPush,
        debugPayload,
        skipMeta,
        categoryMap,
        brandMap,
        pushCheckpointFile: PRODUCT_FILES.PUSH_CHECKPOINT,
        sharedCheckpointFile: PRODUCT_FILES.PRODUCTS_CHECKPOINT,
        log,
    });

    const totalElapsed = formatDuration(performance.now() - startedAt);
    console.log('');
    log.banner(
        `TỔNG KẾT PRODUCTS (${dryRun ? 'DRY-RUN' : 'HOÀN TẤT'}) — ${totalElapsed}\n` +
        `  • Legacy: ${colorize(enriched.total, ANSI.brightCyan)} | WordPress trước sync: ${colorize(wp.total, ANSI.brightCyan)}\n` +
        `  • Tạo mới: ${colorize(push.summary.created, ANSI.brightGreen)} | Cập nhật: ${colorize(push.summary.updated, ANSI.brightBlue)} | Bỏ qua: ${colorize(push.summary.skipped, ANSI.yellow)} | Lỗi: ${colorize(push.summary.failed, push.summary.failed > 0 ? ANSI.red : ANSI.dim)}\n` +
        `  • Checkpoint: ${PRODUCT_FILES.PRODUCTS_CHECKPOINT}`
    );

    return {
        module: 'products',
        dryRun,
        summary: {
            legacy: enriched.total,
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
    runProductsModule,
    syncProducts: runProductsModule,
    run: runProductsModule,
    stepFetchLegacy,
    stepEnrichVariations,
    stepFetchWp,
    stepDiff,
    stepPushWp,
};