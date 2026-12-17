const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..', '..');

function loadEnvFile(envPath = path.join(ROOT_DIR, '.env')) {
    if (!fs.existsSync(envPath)) return;
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx <= 0) continue;

        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if (
            (val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))
        ) {
            val = val.slice(1, -1);
        }
        if (!(key in process.env)) {
            process.env[key] = val;
        }
    }
}

loadEnvFile();

const LEGACY_BASE_URL = (process.env.LEGACY_BASE_URL || 'https://fitgearshop.vn').replace(/\/+$/, '');
const WP_GRAPHQL_URL = (process.env.WP_GRAPHQL_URL || 'http://fitgearshopcms.local/graphql').trim();
const WP_BASE_URL = (
    process.env.WP_BASE_URL ||
    WP_GRAPHQL_URL.replace(/\/graphql\/?$/, '')
).replace(/\/+$/, '');

const CACHE_DIR = path.join(ROOT_DIR, 'cache');
const CHECKPOINTS_DIR = path.join(ROOT_DIR, 'checkpoints');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const LOGS_DIR = path.join(ROOT_DIR, 'logs');

const AVAILABLE_MODULES = [
    'productCategories',
    'productBrands',
    'products',
    'newCategories',
    'news',
    'tukiItems',
    'tukiReconcile',
];

const MODULE_ALIASES = {
    products: 'products',
    product: 'products',
    productcategories: 'productCategories',
    'product-categories': 'productCategories',
    categories: 'productCategories',
    productbrands: 'productBrands',
    'product-brands': 'productBrands',
    brands: 'productBrands',
    news: 'news',
    newcategories: 'newCategories',
    'new-categories': 'newCategories',
    newscategories: 'newCategories',
    'news-categories': 'newCategories',
    tukiitems: 'tukiItems',
    'tuki-items': 'tukiItems',
    tukiitem: 'tukiItems',
    'tuki-item': 'tukiItems',
    tuki: 'tukiItems',
    tukireconcile: 'tukiReconcile',
    'tuki-reconcile': 'tukiReconcile',
    reconcile: 'tukiReconcile',
    doisoat: 'tukiReconcile',
    'doi-soat': 'tukiReconcile',
    all: 'all',
};

function resolveModuleName(rawName = '') {
    const key = String(rawName || '').trim().toLowerCase();
    return MODULE_ALIASES[key] || null;
}

function getModulePaths(moduleName) {
    const modDataDir = path.join(DATA_DIR, moduleName);
    const modLogsDir = path.join(LOGS_DIR, moduleName);
    return {
        dataDir: modDataDir,
        logsDir: modLogsDir,
        checkpointFile: path.join(CHECKPOINTS_DIR, `${moduleName}-checkpoint.json`),
        pushCheckpointFile: path.join(modDataDir, 'push-checkpoint.json'),
        legacyRawFile: path.join(modDataDir, `legacy-${moduleName}.json`),
        wpRawFile: path.join(modDataDir, `wp-${moduleName}.json`),
        diffFile: path.join(modDataDir, `${moduleName}-diff.json`),
    };
}

function resolveEndpointUrl(rawVal, defaultPath = '') {
    const val = String(rawVal || '').trim();
    if (!val) {
        return defaultPath ? `${LEGACY_BASE_URL}${defaultPath}` : '';
    }
    if (/^https?:\/\//i.test(val)) return val;
    return `${LEGACY_BASE_URL}/${val.replace(/^\/+/, '')}`;
}

const PRODUCT_PATHS = getModulePaths('products');
const TUKI_ITEM_PATHS = getModulePaths('tukiItems');
const TUKI_RECONCILE_PATHS = getModulePaths('tukiReconcile');

module.exports = {
    ROOT_DIR,
    CACHE_DIR,
    CHECKPOINTS_DIR,
    DATA_DIR,
    LOGS_DIR,

    AVAILABLE_MODULES,
    resolveModuleName,
    getModulePaths,

    // Legacy endpoints & auth
    LEGACY_BASE_URL,
    LEGACY_LOGIN_URL: resolveEndpointUrl(
        process.env.LEGACY_LOGIN_URL || process.env.LEGACY_LOGIN_ENDPOINT,
        '/admincp/login'
    ),
    LEGACY_ENDPOINTS: {
        GET_PRODUCT: resolveEndpointUrl(
            process.env.LEGACY_GET_PRODUCT_ENDPOINT || process.env.LEGACY_PRODUCTS_ENDPOINT,
            '/post/getProduct'
        ),
        GET_SIZE: resolveEndpointUrl(
            process.env.LEGACY_GET_SIZE_ENDPOINT || process.env.LEGACY_SIZE_ENDPOINT,
            '/post/getSize'
        ),
        GET_COLOR: resolveEndpointUrl(
            process.env.LEGACY_GET_COLOR_ENDPOINT || process.env.LEGACY_COLOR_ENDPOINT,
            '/post/getColor'
        ),
        GET_PRODUCT_FILE: resolveEndpointUrl(
            process.env.LEGACY_GET_PRODUCT_FILE_ENDPOINT || process.env.LEGACY_PRODUCT_FILE_ENDPOINT,
            '/post/getProductFile'
        ),
        GET_PRODUCT_CATEGORIES: resolveEndpointUrl(
            process.env.LEGACY_PRODUCT_CATEGORIES_ENDPOINT,
            '/category/getProductTypeTree'
        ),
        GET_PRODUCT_BRANDS: resolveEndpointUrl(
            process.env.LEGACY_PRODUCT_BRANDS_ENDPOINT,
            '/category/getBrandTypeRoot'
        ),
        GET_NEWS: resolveEndpointUrl(
            process.env.LEGACY_NEWS_ENDPOINT,
            '/post/getNews'
        ),
        GET_NEW_CATEGORIES: resolveEndpointUrl(
            process.env.LEGACY_NEW_CATEGORIES_ENDPOINT,
            '/combobox/getNewsCategory?type=all'
        ),
    },
    LEGACY_CREDENTIALS: {
        username: process.env.LEGACY_USERNAME || '',
        password: process.env.LEGACY_PASSWORD || '',
    },
    COOKIE_CACHE_FILE: path.join(CACHE_DIR, 'legacy-session-cookies.json'),
    LEGACY_ROOT_COOKIE_FILE: path.join(ROOT_DIR, 'fitgearshop-session-cookies.json'),

    // Google Sheets / Excel Tuki source
    TUKI_SHEET_ID: (process.env.TUKI_SHEET_ID || '').trim(),
    TUKI_SHEET_NAME: (process.env.TUKI_SHEET_NAME || 'TONGHOP').trim(),
    TUKI_SHEET_FILE: (process.env.TUKI_SHEET_FILE || '').trim(),

    // WordPress / WooGraphQL
    WP_GRAPHQL_URL,
    WP_BASE_URL,
    WP_GRAPHQL_TOKEN: (process.env.WP_GRAPHQL_TOKEN || '').replace(/^Bearer\s+/i, '').trim(),
    WP_GRAPHQL_USERNAME: process.env.WP_GRAPHQL_USERNAME || '',
    WP_GRAPHQL_PASSWORD: process.env.WP_GRAPHQL_PASSWORD || '',
    WP_APP_PASSWORD: process.env.WP_APP_PASSWORD || '',

    // Shared checkpoints
    SHARED_FILES: {
        MEDIA_CHECKPOINT: path.join(CHECKPOINTS_DIR, 'media-checkpoint.json'),
        PRODUCT_CATEGORIES_CHECKPOINT: path.join(CHECKPOINTS_DIR, 'productCategories-checkpoint.json'),
        PRODUCT_BRANDS_CHECKPOINT: path.join(CHECKPOINTS_DIR, 'productBrands-checkpoint.json'),
        PRODUCTS_CHECKPOINT: path.join(CHECKPOINTS_DIR, 'products-checkpoint.json'),
        NEWS_CHECKPOINT: path.join(CHECKPOINTS_DIR, 'news-checkpoint.json'),
        NEW_CATEGORIES_CHECKPOINT: path.join(CHECKPOINTS_DIR, 'newCategories-checkpoint.json'),
        TUKI_ITEMS_CHECKPOINT: path.join(CHECKPOINTS_DIR, 'tukiItems-checkpoint.json'),
    },

    // Product-specific intermediate files
    PRODUCT_FILES: {
        LEGACY_PRODUCTS: PRODUCT_PATHS.legacyRawFile,
        LEGACY_PRODUCTS_ENRICHED: path.join(PRODUCT_PATHS.dataDir, 'legacy-products-enriched.json'),
        WP_PRODUCTS: PRODUCT_PATHS.wpRawFile,
        PRODUCTS_DIFF: PRODUCT_PATHS.diffFile,
        VARIATIONS_CHECKPOINT: path.join(PRODUCT_PATHS.dataDir, 'variations-checkpoint.json'),
        PUSH_CHECKPOINT: PRODUCT_PATHS.pushCheckpointFile,
        PRODUCTS_CHECKPOINT: PRODUCT_PATHS.checkpointFile,
    },

    // TukiItem-specific intermediate files
    TUKI_ITEM_FILES: {
        RAW_SHEET: path.join(TUKI_ITEM_PATHS.dataDir, 'tonghop-raw.json'),
        TRANSFORMED_ITEMS: path.join(TUKI_ITEM_PATHS.dataDir, 'tuki-items-transformed.json'),
        WP_TUKI_ITEMS: TUKI_ITEM_PATHS.wpRawFile,
        TUKI_ITEMS_DIFF: TUKI_ITEM_PATHS.diffFile,
        PUSH_CHECKPOINT: TUKI_ITEM_PATHS.pushCheckpointFile,
        TUKI_ITEMS_CHECKPOINT: TUKI_ITEM_PATHS.checkpointFile,
    },

    // TukiReconcile-specific files
    TUKI_RECONCILE_FILES: {
        DATA_DIR: TUKI_RECONCILE_PATHS.dataDir,
        LOGS_DIR: TUKI_RECONCILE_PATHS.logsDir,
        MERGED_CATALOG: path.join(TUKI_RECONCILE_PATHS.dataDir, 'merged-catalog.json'),
        MATCH_RESULT: path.join(TUKI_RECONCILE_PATHS.dataDir, 'tuki-variation-matches.json'),
        RECONCILE_REPORT: path.join(TUKI_RECONCILE_PATHS.dataDir, 'tuki-reconcile-report.json'),
    },

    // Limits & concurrency
    LEGACY_PAGE_ROWS: Math.min(1000, Math.max(1, Number(process.env.LEGACY_PAGE_ROWS || 1000))),
    WP_PAGE_SIZE: Math.min(100, Math.max(1, Number(process.env.WP_PAGE_SIZE || 100))),
    VARIATION_CONCURRENCY: Math.max(1, Number(process.env.VARIATION_CONCURRENCY || 5)),
    VARIATION_DELAY_MS: Math.max(0, Number(process.env.VARIATION_DELAY_MS || 120)),
    PUSH_DELAY_MS: Math.max(0, Number(process.env.PUSH_DELAY_MS || 250)),
    MAX_RETRY_ATTEMPTS: Math.max(1, Number(process.env.MAX_RETRY_ATTEMPTS || 3)),
    RETRY_BASE_DELAY_MS: Math.max(200, Number(process.env.RETRY_BASE_DELAY_MS || 2000)),
};