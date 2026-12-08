const fs = require('fs');
const path = require('path');
const rawConfig = require('../../config/env');
const loggerModule = require('../../core/logger');
const { stepFetchLegacy } = require('./steps/01-fetch-legacy');
const { stepFetchWp } = require('./steps/02-fetch-wp');
const { stepDiff } = require('./steps/03-diff');
const { stepPushWp } = require('./steps/04-push-wp');

const config = rawConfig?.config || rawConfig || {};
const ROOT_DIR = path.resolve(__dirname, '../../..');

function createLogger() {
    if (typeof loggerModule?.createModuleLogger === 'function') {
        return loggerModule.createModuleLogger('productBrands');
    }
    const base = loggerModule?.logger || loggerModule || console;
    return {
        info: (...args) => (base.info ? base.info('[productBrands]', ...args) : console.log('[productBrands]', ...args)),
        warn: (...args) => (base.warn ? base.warn('[productBrands]', ...args) : console.warn('[productBrands]', ...args)),
        error: (...args) => (base.error ? base.error('[productBrands]', ...args) : console.error('[productBrands]', ...args)),
    };
}

function resolvePaths() {
    const modPaths = typeof config.getModulePaths === 'function' ? config.getModulePaths('productBrands') : {};
    const dataDir = modPaths.dataDir || path.join(ROOT_DIR, 'data', 'productBrands');

    return {
        dataDir,
        legacyFile: modPaths.legacyRawFile || path.join(dataDir, '01-legacy-brands.json'),
        wpFile: modPaths.wpRawFile || path.join(dataDir, '02-wp-brands.json'),
        diffFile: modPaths.diffFile || path.join(dataDir, '03-diff-brands.json'),
        pushCheckpointFile: modPaths.pushCheckpointFile || path.join(dataDir, '04-push-checkpoint.json'),
        sharedCheckpointFile:
            config.SHARED_FILES?.PRODUCT_BRANDS_CHECKPOINT ||
            config.CHECKPOINTS?.PRODUCT_BRANDS ||
            path.join(ROOT_DIR, 'checkpoints', 'productBrands-checkpoint.json'),
    };
}

function readItemsFromFile(filePath) {
    if (!fs.existsSync(filePath)) {
        throw new Error(`Không tìm thấy file trung gian: ${filePath}. Hãy chạy bước fetch trước.`);
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed?.items) ? parsed.items : [];
}

async function runProductBrandsModule(options = {}) {
    const opts = typeof options === 'object' && options !== null ? options : {};
    const step = String(opts.step || 'all').toLowerCase();
    const dryRun = Boolean(opts.dryRun);
    const force = Boolean(opts.force);
    const limit = opts.limit ? Number(opts.limit) : null;
    const onlyId = opts.id || opts.onlyId || null;

    const log = createLogger();
    const paths = resolvePaths();

    if (step === 'fetch') {
        const [legacy, wp] = await Promise.all([
            stepFetchLegacy({ outputFile: paths.legacyFile, log }),
            stepFetchWp({ outputFile: paths.wpFile, log }),
        ]);
        return { legacy, wp };
    }

    if (step === 'legacy') {
        return stepFetchLegacy({ outputFile: paths.legacyFile, log });
    }

    if (step === 'wp') {
        return stepFetchWp({ outputFile: paths.wpFile, log });
    }

    if (step === 'diff') {
        const legacyItems = readItemsFromFile(paths.legacyFile);
        const wpItems = readItemsFromFile(paths.wpFile);
        return stepDiff(legacyItems, wpItems, {
            outputFile: paths.diffFile,
            onlyId,
            force,
            log,
        });
    }

    if (step === 'push') {
        if (!fs.existsSync(paths.diffFile)) {
            throw new Error(`Không tìm thấy file diff: ${paths.diffFile}. Hãy chạy bước diff trước.`);
        }
        const diff = JSON.parse(fs.readFileSync(paths.diffFile, 'utf8'));
        return stepPushWp(diff, {
            dryRun,
            limit,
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
        limit,
        pushCheckpointFile: paths.pushCheckpointFile,
        sharedCheckpointFile: paths.sharedCheckpointFile,
        log,
    });

    return {
        module: 'productBrands',
        dryRun,
        summary: {
            legacy: legacy.total,
            wpBefore: wp.total,
            created: push.summary.created,
            updated: push.summary.updated,
            skipped: diff.summary.skip,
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