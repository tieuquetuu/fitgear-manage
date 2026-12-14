const fs = require('fs');
const { getModulePaths } = require('../../config/env');
const { createLogger } = require('../../core/logger');
const { formatDuration } = require('../../core/transform');
const { step01FetchLegacy } = require('./steps/01-fetch-legacy');
const { step02FetchWp } = require('./steps/02-fetch-wp');
const { step03Diff } = require('./steps/03-diff');
const { step04PushWp } = require('./steps/04-push-wp');

const VALID_STEPS = ['all', 'fetch', 'wp', 'diff', 'push'];

function cleanupModuleCheckpoints(paths, logger) {
    const filesToRemove = [
        paths.pushCheckpointFile,
        paths.diffFile,
    ];
    for (const filePath of filesToRemove) {
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            if (logger) {
                logger.warn(`Đã xóa tệp tạm/checkpoint: ${filePath}`);
            }
        }
    }
}

async function runNewsModule(opts = {}) {
    const step = String(opts.step || 'all').trim().toLowerCase();
    if (!VALID_STEPS.includes(step)) {
        throw new Error(
            `Bước không hợp lệ cho module news: "${step}". Các bước hợp lệ: ${VALID_STEPS.join(', ')}`
        );
    }

    const startTime = Date.now();
    const paths = getModulePaths('news');
    const logger = createLogger('news', step);

    logger.banner(`ĐỒNG BỘ TIN TỨC / BÀI VIẾT (MODULE: NEWS | STEP: ${step.toUpperCase()})`);
    logger.dim(`File log chi tiết: ${logger.logFilePath}`);

    if (opts.reset) {
        cleanupModuleCheckpoints(paths, logger);
    }

    const result = {
        module: 'news',
        step,
        dryRun: Boolean(opts.dryRun),
    };

    try {
        if (step === 'all' || step === 'fetch') {
            result.fetch = await step01FetchLegacy(opts, logger);
        }

        if (step === 'all' || step === 'wp') {
            result.wp = await step02FetchWp(opts, logger);
        }

        if (step === 'all' || step === 'diff') {
            result.diff = await step03Diff(opts, logger);
        }

        if (step === 'all' || step === 'push') {
            result.push = await step04PushWp(opts, logger);
        }

        logger.banner(`KẾT THÚC MODULE NEWS (${formatDuration(Date.now() - startTime)})`);
        return result;
    } catch (err) {
        logger.error(`Module news dừng đột ngột ở bước "${step}": ${err.message}`, err);
        throw err;
    }
}

module.exports = {
    runNewsModule,
    run: runNewsModule,
    runNews: runNewsModule,
    syncNews: runNewsModule,
};