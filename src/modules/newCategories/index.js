const fs = require('fs');
const { getModulePaths } = require('../../config/env');
const { createLogger } = require('../../core/logger');
const { formatDuration, toCleanString } = require('../../core/transform');
const { runStepFetchLegacy } = require('./steps/01-fetch-legacy');
const { runStepFetchWp } = require('./steps/02-fetch-wp');
const { runStepDiff } = require('./steps/03-diff');
const { runStepPushWp } = require('./steps/04-push-wp');

const VALID_STEPS = ['all', 'fetch', 'wp', 'diff', 'push'];

function resetModuleFiles(paths, logger = null) {
    const filesToClear = [
        paths.legacyRawFile,
        paths.wpRawFile,
        paths.diffFile,
        paths.pushCheckpointFile,
        paths.checkpointFile,
    ];

    for (const filePath of filesToClear) {
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            if (logger) {
                logger.dim(`Đã xóa file cache/checkpoint cũ: ${filePath}`);
            }
        }
    }
}

async function runNewCategoriesModule(options = {}) {
    const startTime = Date.now();
    const step = String(options.step || 'all').trim().toLowerCase();

    if (!VALID_STEPS.includes(step)) {
        throw new Error(
            `Bước "${step}" không hợp lệ cho module newCategories. Các bước hợp lệ: ${VALID_STEPS.join(', ')}`
        );
    }

    const logger = options.logger || createLogger('newCategories', step);
    const paths = getModulePaths('newCategories');

    const activeFlags = [
        `step=${step}`,
        options.dryRun ? 'dry-run' : '',
        options.force ? 'force' : '',
        toCleanString(options.onlyMode) ? `mode=${toCleanString(options.onlyMode)}` : '',
        toCleanString(options.onlyId) ? `id=${toCleanString(options.onlyId)}` : '',
        Number(options.limit || 0) > 0 ? `limit=${Number(options.limit)}` : '',
        options.debugPayload ? 'debug-payload' : '',
        options.reset ? 'reset' : '',
        options.resetPush && !options.reset ? 'reset-push' : '',
    ].filter(Boolean);

    logger.banner(`MODULE: NEW CATEGORIES (DANH MỤC BÀI VIẾT) | ${activeFlags.join(' | ')}`);

    if (options.reset) {
        logger.warn('Đang chạy với --reset: xóa toàn bộ dữ liệu trung gian và checkpoint của newCategories...');
        resetModuleFiles(paths, logger);
    }

    const results = {};

    try {
        if (step === 'all' || step === 'fetch') {
            results.fetch = await runStepFetchLegacy(options, logger);
        }

        if (step === 'all' || step === 'wp') {
            results.wp = await runStepFetchWp(options, logger);
        }

        if (step === 'all' || step === 'diff') {
            results.diff = await runStepDiff(options, logger);
        }

        if (step === 'all' || step === 'push') {
            results.push = await runStepPushWp(options, logger);
        }

        const elapsed = formatDuration(Date.now() - startTime);
        logger.success(`Module newCategories hoàn tất sau ${elapsed}. Log: ${logger.logFilePath}`);

        return {
            module: 'newCategories',
            step,
            elapsed,
            results,
        };
    } catch (err) {
        const elapsed = formatDuration(Date.now() - startTime);
        logger.error(`Module newCategories dừng do lỗi nghiêm trọng sau ${elapsed}: ${err.message}`, err);
        throw err;
    }
}

module.exports = {
    runNewCategoriesModule,
    run: runNewCategoriesModule,
};