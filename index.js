const { parseCliArgs, printHelp } = require('./src/core/cli');
const { LEGACY_ENDPOINTS } = require('./src/config/env');
const { runProductsModule } = require('./src/modules/products');
const { runProductCategoriesModule } = require('./src/modules/productCategories');
const { runProductBrandsModule } = require('./src/modules/productBrands');
const { runNewsModule } = require('./src/modules/news');
const { runNewCategoriesModule } = require('./src/modules/newCategories');

const MODULE_RUNNERS = {
    products: runProductsModule,
    productCategories: runProductCategoriesModule,
    productBrands: runProductBrandsModule,
    news: runNewsModule,
    newCategories: runNewCategoriesModule,
};

const ALL_EXECUTION_ORDER = [
    { name: 'productCategories', endpointKey: 'GET_PRODUCT_CATEGORIES' },
    { name: 'productBrands', endpointKey: 'GET_PRODUCT_BRANDS' },
    { name: 'products', endpointKey: 'GET_PRODUCT' },
    { name: 'newCategories', endpointKey: 'GET_NEW_CATEGORIES' },
    { name: 'news', endpointKey: 'GET_NEWS' },
];

async function main() {
    const opts = parseCliArgs();

    if (opts.help) {
        printHelp();
        return;
    }

    if (opts.moduleName === 'all') {
        for (const item of ALL_EXECUTION_ORDER) {
            if (!LEGACY_ENDPOINTS[item.endpointKey]) {
                console.log(
                    `\x1b[33m[SKIP MODULE]\x1b[0m Bỏ qua "${item.name}" do chưa cấu hình ${item.endpointKey} trong .env`
                );
                continue;
            }
            const runner = MODULE_RUNNERS[item.name];
            await runner(opts);
        }
        return;
    }

    const runner = MODULE_RUNNERS[opts.moduleName];
    if (!runner) {
        throw new Error(`Không tìm thấy handler cho module: ${opts.moduleName}`);
    }

    await runner(opts);
}

main().catch((err) => {
    console.error(`\n\x1b[31m[FATAL ERROR]\x1b[0m ${err.message}`);
    process.exit(1);
});
