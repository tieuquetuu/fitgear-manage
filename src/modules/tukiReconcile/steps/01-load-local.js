const fs = require('fs');
const { TUKI_ITEM_FILES, PRODUCT_FILES, TUKI_RECONCILE_FILES } = require('../../../config/env');
const { readJsonSafe, writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');

function assertValidJsonFile(filePath, label, hintCommand) {
    if (!fs.existsSync(filePath)) {
        throw new Error(
            `Thiếu tệp dữ liệu nguồn ${label}: ${filePath}\n` +
            `  -> Vui lòng chạy "${hintCommand}" trước để tạo dữ liệu cục bộ.`
        );
    }
    const parsed = readJsonSafe(filePath, null);
    if (!parsed || typeof parsed !== 'object') {
        throw new Error(`Tệp dữ liệu ${label} bị lỗi định dạng JSON: ${filePath}`);
    }
    return parsed;
}

function stepLoadLocalData({
                               tukiFile = TUKI_ITEM_FILES.TRANSFORMED_ITEMS,
                               enrichedProductsFile = PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED,
                               variationsCheckpointFile = PRODUCT_FILES.VARIATIONS_CHECKPOINT,
                               outputFile = TUKI_RECONCILE_FILES.MERGED_CATALOG,
                               onlyId = '',
                               limit = 0,
                               log,
                           } = {}) {
    const startedAt = performance.now();
    log?.step?.(1, 'Nạp dữ liệu nguồn cục bộ & hợp nhất biến thể sản phẩm');

    const tukiRaw = assertValidJsonFile(
        tukiFile,
        'tuki-items-transformed.json',
        'node index.js tukiItems --step=transform'
    );
    const enrichedRaw = assertValidJsonFile(
        enrichedProductsFile,
        'legacy-products-enriched.json',
        'node index.js products --step=variations'
    );
    const variationsRaw = assertValidJsonFile(
        variationsCheckpointFile,
        'variations-checkpoint.json',
        'node index.js products --step=variations'
    );

    if (!Array.isArray(tukiRaw.items)) {
        throw new Error(`Tệp ${tukiFile} không chứa mảng "items" hợp lệ.`);
    }
    if (!Array.isArray(enrichedRaw.items)) {
        throw new Error(`Tệp ${enrichedProductsFile} không chứa mảng "items" hợp lệ.`);
    }

    const variationsByLegacyId =
        variationsRaw.byLegacyId && typeof variationsRaw.byLegacyId === 'object'
            ? variationsRaw.byLegacyId
            : {};

    // 1. Nạp toàn bộ mã hàng Tuki hợp lệ (bao gồm cả mã thương mại và mã demo DM*/FG*)
    let demoTukiCount = 0;
    let commercialTukiCount = 0;
    let allTukiItems = [];

    for (const item of tukiRaw.items) {
        if (!item || !toCleanString(item.maHang)) continue;
        if (item.info?.isDemoCode === true) {
            demoTukiCount += 1;
        } else {
            commercialTukiCount += 1;
        }
        allTukiItems.push(item);
    }

    const cleanOnlyId = toCleanString(onlyId);
    if (cleanOnlyId) {
        allTukiItems = allTukiItems.filter(
            (item) => toCleanString(item.maHang).toLowerCase() === cleanOnlyId.toLowerCase()
        );
        log?.info?.(`Lọc theo --id=${cleanOnlyId}: tìm thấy ${allTukiItems.length} mã hàng.`);
    } else if (Number(limit) > 0) {
        allTukiItems = allTukiItems.slice(0, Number(limit));
        log?.info?.(`Giới hạn xử lý theo --limit=${limit}: lấy ${allTukiItems.length} mã hàng đầu tiên.`);
    }

    // 2. Hợp nhất danh sách sản phẩm với biến thể mới nhất từ variations-checkpoint.json
    let checkpointMergedCount = 0;
    const mergedProducts = enrichedRaw.items.map((product) => {
        const lid = toCleanString(product.legacyId);
        const cachedVar = variationsByLegacyId[lid];
        if (cachedVar && (Array.isArray(cachedVar.sizes) || Array.isArray(cachedVar.colors))) {
            checkpointMergedCount += 1;
            return {
                ...product,
                sizes: Array.isArray(cachedVar.sizes) ? cachedVar.sizes : (product.sizes || []),
                colors: Array.isArray(cachedVar.colors) ? cachedVar.colors : (product.colors || []),
            };
        }
        return {
            ...product,
            sizes: Array.isArray(product.sizes) ? product.sizes : [],
            colors: Array.isArray(product.colors) ? product.colors : [],
        };
    });

    const totalSizes = mergedProducts.reduce((sum, p) => sum + p.sizes.length, 0);
    const totalColors = mergedProducts.reduce((sum, p) => sum + p.colors.length, 0);

    const payload = {
        loadedAt: new Date().toISOString(),
        stats: {
            totalTukiRaw: tukiRaw.items.length,
            totalTukiLoaded: allTukiItems.length,
            commercialTukiCount,
            demoTukiCount,
            totalProducts: mergedProducts.length,
            checkpointMergedCount,
            totalSizes,
            totalColors,
        },
        tukiItems: allTukiItems,
        products: mergedProducts,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, payload);
        log?.dim?.(`Đã lưu danh mục hợp nhất cục bộ tại: ${outputFile}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 1: ${allTukiItems.length} mã hàng Tuki (${commercialTukiCount} thương mại, ${demoTukiCount} mã demo) | ${mergedProducts.length} sản phẩm web (${totalColors} colors, ${totalSizes} sizes) [${elapsed}]`
    );

    return payload;
}

module.exports = {
    stepLoadLocalData,
};