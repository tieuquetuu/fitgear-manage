const { createLogger } = require('../../core/logger');
const { formatDuration } = require('../../core/transform');
const { runStep1FetchLegacyProducts } = require('./steps/01-fetch-legacy');
const { runStep2EnrichVariations } = require('./steps/02-enrich-variations');
const { runStep3FetchWpProducts } = require('./steps/03-fetch-wp');
const { runStep4DiffProducts } = require('./steps/04-diff');
const { runStep5PushToWp } = require('./steps/05-push-wp');

const VALID_STEPS = new Set(['all', 'fetch', 'variations', 'wp', 'diff', 'push']);

async function runProductsModule(opts = {}) {
    const step = opts.step || 'all';
    if (!VALID_STEPS.has(step)) {
        throw new Error(
            `Bước không hợp lệ cho module products: "${step}". Các bước hợp lệ: ${[...VALID_STEPS].join(', ')}`
        );
    }

    const logger = createLogger('products', step);
    const totalStart = Date.now();

    logger.banner(`FITGEAR-MANAGE [PRODUCTS] (step=${step}, dryRun=${opts.dryRun || false})`);
    logger.info(`File log chi tiết: ${logger.logFilePath}`);

    if (step === 'all' || step === 'fetch') {
        await runStep1FetchLegacyProducts({
            logger,
            onlyId: opts.onlyId,
            limit: opts.limit,
        });
    }

    if (step === 'all' || step === 'variations') {
        await runStep2EnrichVariations({
            logger,
            concurrency: opts.concurrency,
            onlyId: opts.onlyId,
            limit: opts.limit,
            resetVariations: opts.resetVariations,
        });
    }

    if (step === 'all' || step === 'wp') {
        await runStep3FetchWpProducts({
            logger,
            limit: opts.onlyId ? 0 : opts.limit,
        });
    }

    if (step === 'all' || step === 'diff') {
        await runStep4DiffProducts({
            logger,
            onlyId: opts.onlyId,
            limit: opts.limit,
        });
    }

    if (step === 'all' || step === 'push') {
        await runStep5PushToWp({
            logger,
            dryRun: opts.dryRun,
            onlyMode: opts.onlyMode,
            onlyId: opts.onlyId,
            limit: opts.limit,
            resetPush: opts.resetPush,
            debugPayload: opts.debugPayload,
            skipMeta: opts.skipMeta,
        });
    }

    logger.success(`Hoàn tất module [products] trong ${formatDuration(Date.now() - totalStart)}.`);
}

module.exports = {
    runProductsModule,
};
