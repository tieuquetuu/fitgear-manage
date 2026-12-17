const { toInt, formatDuration } = require('../../../core/transform');
const { isDefaultVariationName } = require('../variant-matcher');

function resolveWebVariationStock(internalBest) {
    const product = internalBest?._productRef;
    const color = internalBest?._colorRef;
    const size = internalBest?._sizeRef;
    const bindingType = internalBest?.bindingType || '';

    if (!product) {
        return {
            stockSource: 'unknown',
            webKho: null,
            webInStock: false,
            webStockLabel: 'Không xác định',
        };
    }

    const allColors = Array.isArray(product.colors) ? product.colors : [];
    const allSizes = Array.isArray(product.sizes) ? product.sizes : [];

    const productTracksColorKho = allColors.some((c) => toInt(c.kho, 0) > 0);
    const productTracksSizeKho = allSizes.some((s) => toInt(s.kho, 0) > 0);
    const productMasterInStock =
        product.stockStatus === 'IN_STOCK' || String(product.info?.stock || '0') === '1';

    // 1. Đối soát theo biến thể Size (bao gồm cả Size thực và Size "Mặc định")
    if ((bindingType === 'size' || !bindingType) && size) {
        const isDefault = isDefaultVariationName(size.name);
        const sizeKho = toInt(size.kho, 0);
        if (productTracksSizeKho) {
            return {
                stockSource: isDefault ? 'default_size_kho' : 'size_variation',
                webKho: sizeKho,
                webInStock: sizeKho > 0,
                webStockLabel: sizeKho > 0 ? `Còn hàng (${sizeKho})` : 'Hết hàng (0)',
            };
        }
        return {
            stockSource: isDefault ? 'default_size_status_only' : 'size_variation_status_only',
            webKho: null,
            webInStock: productMasterInStock,
            webStockLabel: productMasterInStock ? 'Còn hàng (theo SP)' : 'Hết hàng (theo SP)',
        };
    }

    // 2. Đối soát theo biến thể Color (bao gồm cả Color thực và Color "Mặc định")
    if ((bindingType === 'color' || !bindingType) && color) {
        const isDefault = isDefaultVariationName(color.name);
        const colorKho = toInt(color.kho, 0);
        const colorStockFlag = String(color.stock || '1') === '1';
        if (productTracksColorKho) {
            const inStock = colorKho > 0 && colorStockFlag;
            return {
                stockSource: isDefault ? 'default_color_kho' : 'color_variation',
                webKho: colorKho,
                webInStock: inStock,
                webStockLabel: inStock ? `Còn hàng (${colorKho})` : 'Hết hàng (0)',
            };
        }
        const inStock = productMasterInStock && colorStockFlag;
        return {
            stockSource: isDefault ? 'default_color_status_only' : 'color_variation_status_only',
            webKho: null,
            webInStock: inStock,
            webStockLabel: inStock ? 'Còn hàng (theo SP)' : 'Hết hàng (theo SP)',
        };
    }

    // 3. Sản phẩm không có bản ghi biến thể Color/Size (bindingType === 'product')
    return {
        stockSource: 'product_level',
        webKho: null,
        webInStock: productMasterInStock,
        webStockLabel: productMasterInStock ? 'Còn hàng (theo SP)' : 'Hết hàng (theo SP)',
    };
}

function stepReconcileStock(matchedItems = [], products = [], { log } = {}) {
    const startedAt = performance.now();
    log?.step?.(3, 'Đối soát tồn kho trên nhóm mã hàng đã liên kết biến thể');

    const productByLegacyId = new Map();
    for (const p of products) {
        productByLegacyId.set(String(p.legacyId), p);
    }

    const reconciledRows = [];
    const counters = {
        totalLinked: 0,
        matchInStock: 0,
        matchOutOfStock: 0,
        mismatchTukiHasWebOos: 0,
        mismatchTukiOosWebHas: 0,
        mismatchQty: 0,
    };

    for (const item of matchedItems) {
        if (!item?.bestMatch) continue;
        counters.totalLinked += 1;

        // Phục hồi tham chiếu sản phẩm/biến thể nếu chạy bước reconcile độc lập từ file JSON
        let internalBest = item._internalBest;
        if (!internalBest) {
            const prod = productByLegacyId.get(String(item.bestMatch.legacyProductId)) || null;
            const color = item.bestMatch.legacyColorId
                ? (prod?.colors?.find((c) => String(c.id) === String(item.bestMatch.legacyColorId)) || null)
                : null;
            const size = item.bestMatch.legacySizeId
                ? (prod?.sizes?.find((s) => String(s.id) === String(item.bestMatch.legacySizeId)) || null)
                : null;
            internalBest = {
                ...item.bestMatch,
                _productRef: prod,
                _colorRef: color,
                _sizeRef: size,
            };
        }

        const tukiTonKho = Math.max(0, toInt(item.tonKhoTuki, 0));
        const tukiInStock = tukiTonKho > 0;
        const webInfo = resolveWebVariationStock(internalBest);

        let stockDiffStatus = 'MATCH_IN_STOCK';
        let isMismatch = false;
        let stockDelta = null;

        if (webInfo.webKho !== null) {
            stockDelta = tukiTonKho - webInfo.webKho;
        }

        if (tukiInStock && !webInfo.webInStock) {
            stockDiffStatus = 'MISMATCH_TUKI_HAS_WEB_OOS';
            isMismatch = true;
            counters.mismatchTukiHasWebOos += 1;
        } else if (!tukiInStock && webInfo.webInStock) {
            stockDiffStatus = 'MISMATCH_TUKI_OOS_WEB_HAS';
            isMismatch = true;
            counters.mismatchTukiOosWebHas += 1;
        } else if (tukiInStock && webInfo.webInStock && webInfo.webKho !== null && tukiTonKho !== webInfo.webKho) {
            stockDiffStatus = 'MISMATCH_QTY';
            isMismatch = true;
            counters.mismatchQty += 1;
        } else if (tukiInStock) {
            stockDiffStatus = 'MATCH_IN_STOCK';
            counters.matchInStock += 1;
        } else {
            stockDiffStatus = 'MATCH_OUT_OF_STOCK';
            counters.matchOutOfStock += 1;
        }

        reconciledRows.push({
            maHang: item.maHang,
            tenMatHang: item.tenMatHang,
            nhomHang: item.nhomHang,
            isDemoCode: Boolean(item.isDemoCode),
            matchScore: item.bestMatch.score,
            colorScore: item.bestMatch.colorScore ?? 0,
            sizeScore: item.bestMatch.sizeScore ?? 0,
            bindingType: item.bestMatch.bindingType,
            legacyProductId: item.bestMatch.legacyProductId,
            productName: item.bestMatch.productName,
            legacyColorId: item.bestMatch.legacyColorId,
            colorName: item.bestMatch.colorName,
            legacySizeId: item.bestMatch.legacySizeId,
            sizeName: item.bestMatch.sizeName,
            duplicateTargetCodes: item.duplicateTargetCodes || [],
            tukiTonKho,
            tukiTonDemo: Math.max(0, toInt(item.tonDemoTuki, 0)),
            webKho: webInfo.webKho,
            webInStock: webInfo.webInStock,
            webStockLabel: webInfo.webStockLabel,
            stockSource: webInfo.stockSource,
            stockDelta,
            stockDiffStatus,
            isMismatch,
        });
    }

    const mismatchItems = reconciledRows.filter((r) => r.isMismatch);

    if (mismatchItems.length > 0) {
        const previewLimit = 25;
        log?.info?.(
            `Danh sách lệch tồn kho (${mismatchItems.length} mã${mismatchItems.length > previewLimit ? `, hiển thị ${previewLimit} đầu tiên` : ''}):`
        );
        for (const row of mismatchItems.slice(0, previewLimit)) {
            const variantLabel = [row.colorName, row.sizeName].filter(Boolean).join(' / ') || 'Mặc định';
            log?.dim?.(
                `  ! [${row.maHang}] ${row.tenMatHang} -> "${row.productName}" [${variantLabel}] | Tuki=${row.tukiTonKho} vs Web=${row.webStockLabel} (${row.stockDiffStatus})`
            );
        }
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 3: Đã đối soát ${counters.totalLinked} mã liên kết | Khớp=${counters.matchInStock + counters.matchOutOfStock} | Lệch=${mismatchItems.length} (Tuki còn-Web hết=${counters.mismatchTukiHasWebOos}, Tuki hết-Web còn=${counters.mismatchTukiOosWebHas}, Lệch SL=${counters.mismatchQty}) [${elapsed}]`
    );

    return {
        reconciledAt: new Date().toISOString(),
        summary: counters,
        reconciledRows,
        mismatchItems,
    };
}

module.exports = {
    stepReconcileStock,
    resolveWebVariationStock,
};