const { createLogger } = require('../../core/logger');
const { formatDuration } = require('../../core/transform');
const { runStep1FetchLegacy } = require('./steps/01-fetch-legacy');
const { runStep2FetchWp } = require('./steps/02-fetch-wp');
const { runStep3Diff } = require('./steps/03-diff');
const { runStep4PushWp } = require('./steps/04-push-wp');

const VALID_STEPS = new Set(['all', 'fetch', 'wp', 'diff', 'push']);

async function runProductCategoriesModule(opts = {}) {
    const step = opts.step || 'all';
    if (!VALID_STEPS.has(step)) {
        throw new Error(
            `Bước không hợp lệ cho module productCategories: "${step}". Các bước hợp lệ: ${[...VALID_STEPS].join(', ')}`
        );
    }

    const logger = createLogger('productCategories', step);
    const totalStart = Date.now();

    logger.banner(`FITGEAR-MANAGE [PRODUCT_CATEGORIES] (step=${step}, dryRun=${opts.dryRun || false})`);
    logger.info(`File log chi tiết: ${logger.logFilePath}`);

    if (step === 'all' || step === 'fetch') {
        await runStep1FetchLegacy({ logger, onlyId: opts.onlyId, limit: opts.limit });
    }
    if (step === 'all' || step === 'wp') {
        await runStep2FetchWp({ logger, limit: opts.onlyId ? 0 : opts.limit });
    }
    if (step === 'all' || step === 'diff') {
        await runStep3Diff({ logger, onlyId: opts.onlyId, limit: opts.limit });
    }
    if (step === 'all' || step === 'push') {
        await runStep4PushWp({
            logger,
            dryRun: opts.dryRun,
            onlyMode: opts.onlyMode,
            onlyId: opts.onlyId,
            limit: opts.limit,
            resetPush: opts.resetPush,
            debugPayload: opts.debugPayload,
        });
    }

    logger.success(`Hoàn tất module [productCategories] trong ${formatDuration(Date.now() - totalStart)}.`);
}

module.exports = {
    runProductCategoriesModule,
};
