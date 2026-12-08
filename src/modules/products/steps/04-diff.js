const fs = require('fs');
const { PRODUCT_FILES, SHARED_FILES, WP_BASE_URL } = require('../../../config/env');
const {
    readJsonSafe,
    writeJsonAtomic,
    toInt,
    normalizePriceNumber,
    toFlagString,
    toStockFlag,
    normalizeHtmlForCompare,
    formatDuration,
} = require('../../../core/transform');
const { normalizeLegacyProduct } = require('../product-mapper');
const { fetchTaxonomyLookupFromWp } = require('../../../services/wp-graphql');

function canonicalizeColorsForCompare(colors = []) {
    return [...(colors || [])]
        .map((c) => ({
            id: String(c.id || '').trim(),
            name: String(c.name || '').trim(),
            color: String(c.color || '').trim().toLowerCase(),
            default: toFlagString(c.default),
            stock: toStockFlag(c.stock, c.kho),
            kho: toInt(c.kho, 0),
            price: normalizePriceNumber(c.price),
            priceRegular: normalizePriceNumber(c.priceRegular),
            priceSale: normalizePriceNumber(c.priceSale),
            files: [...(c.files || [])]
                .sort((a, b) => toInt(a.ordering, 0) - toInt(b.ordering, 0))
                .map((f, idx) => ({
                    id: String(f.id || '').trim(),
                    name: String(f.name || '').trim(),
                    colorId: String(f.colorId || c.id || '').trim(),
                    src: String(f.src || '').trim(),
                    ordering: String(f.ordering ?? idx).trim(),
                })),
        }))
        .sort((a, b) => a.id.localeCompare(b.id));
}

function canonicalizeSizesForCompare(sizes = []) {
    return [...(sizes || [])]
        .map((s) => ({
            id: String(s.id || '').trim(),
            name: String(s.name || '').trim(),
            default: toFlagString(s.default),
            kho: toInt(s.kho, 0),
            price: normalizePriceNumber(s.price),
            priceRegular: normalizePriceNumber(s.priceRegular),
            priceSale: normalizePriceNumber(s.priceSale),
            thumbnailSrc: String(s.thumbnailSrc || '').trim(),
        }))
        .sort((a, b) => a.id.localeCompare(b.id));
}

function buildStringDiffPreview(oldStr = '', newStr = '', radius = 60) {
    const a = String(oldStr || '');
    const b = String(newStr || '');
    const maxLen = Math.min(a.length, b.length);
    let diffIdx = 0;

    while (diffIdx < maxLen && a[diffIdx] === b[diffIdx]) {
        diffIdx++;
    }

    const start = Math.max(0, diffIdx - radius);
    return {
        firstDiffIndex: diffIdx,
        oldSnippet: a.slice(start, diffIdx + radius),
        newSnippet: b.slice(start, diffIdx + radius),
    };
}

function extractWpComparableSnapshot(wp) {
    const meta = wp.fitgearLegacyProductMeta || {};
    const info = meta.info || {};
    const desc = meta.description || {};

    const regularPrice =
        normalizePriceNumber(info.priceRegular) ?? normalizePriceNumber(wp.regularPrice);
    const rawSale =
        normalizePriceNumber(info.priceSale) ?? normalizePriceNumber(wp.salePrice);
    const salePrice =
        rawSale !== null && regularPrice !== null && rawSale < regularPrice ? rawSale : null;

    return {
        regularPrice,
        salePrice,
        hot: toFlagString(info.hot),
        status: String(desc.status || '1').trim(),
        stock: toFlagString(info.stock || wp.stockStatus),
        published: toFlagString(info.published || wp.catalogVisibility),
        homeSale: toFlagString(info.homeSale),
        homeSapve: toFlagString(info.homeSapve),
        warranty: toInt(desc.warranty, 0),
        content: normalizeHtmlForCompare(desc.content || '', WP_BASE_URL),
        contentKt: normalizeHtmlForCompare(desc.contentKt || '', WP_BASE_URL),
        colors: canonicalizeColorsForCompare(meta.colors || []),
        sizes: canonicalizeSizesForCompare(meta.sizes || []),
    };
}

function buildLegacyComparableSnapshot(norm) {
    return {
        regularPrice: norm.regularPrice,
        salePrice: norm.salePrice,
        hot: norm.hot,
        status: norm.status,
        stock: norm.stockFlag,
        published: norm.publishedFlag,
        homeSale: norm.homeSale,
        homeSapve: norm.homeSapve,
        warranty: norm.warranty,
        content: normalizeHtmlForCompare(norm.content || '', WP_BASE_URL),
        contentKt: normalizeHtmlForCompare(norm.contentKt || '', WP_BASE_URL),
        colors: canonicalizeColorsForCompare(norm.colors),
        sizes: canonicalizeSizesForCompare(norm.sizes),
    };
}

function compareSnapshots(wpSnap, legSnap) {
    const changedFields = [];
    const changes = {};

    const scalarFields = [
        'regularPrice',
        'salePrice',
        'hot',
        'status',
        'stock',
        'published',
        'homeSale',
        'homeSapve',
        'warranty',
    ];

    for (const field of scalarFields) {
        if (wpSnap[field] !== legSnap[field]) {
            changedFields.push(field);
            changes[field] = {
                old: wpSnap[field],
                new: legSnap[field],
            };
        }
    }

    if (wpSnap.content !== legSnap.content) {
        changedFields.push('content');
        changes.content = {
            oldLength: wpSnap.content.length,
            newLength: legSnap.content.length,
            ...buildStringDiffPreview(wpSnap.content, legSnap.content),
        };
    }

    if (wpSnap.contentKt !== legSnap.contentKt) {
        changedFields.push('contentKt');
        changes.contentKt = {
            oldLength: wpSnap.contentKt.length,
            newLength: legSnap.contentKt.length,
            ...buildStringDiffPreview(wpSnap.contentKt, legSnap.contentKt),
        };
    }

    const wpColorsJson = JSON.stringify(wpSnap.colors);
    const legColorsJson = JSON.stringify(legSnap.colors);
    if (wpColorsJson !== legColorsJson) {
        changedFields.push('colors');
        changes.colors = {
            oldCount: wpSnap.colors.length,
            newCount: legSnap.colors.length,
        };
    }

    const wpSizesJson = JSON.stringify(wpSnap.sizes);
    const legSizesJson = JSON.stringify(legSnap.sizes);
    if (wpSizesJson !== legSizesJson) {
        changedFields.push('sizes');
        changes.sizes = {
            oldCount: wpSnap.sizes.length,
            newCount: legSnap.sizes.length,
        };
    }

    return { changedFields, changes };
}

async function runStep4DiffProducts({
                                        logger,
                                        onlyId = '',
                                        limit = 0,
                                    } = {}) {
    const startedAt = Date.now();
    logger.step(
        4,
        `Đối chiếu dữ liệu 2 bên (regularPrice, salePrice, hot, status, stock, published, homeSale, homeSapve, warranty, meta.content, meta.contentKt, colors, sizes) -> products-diff.json`
    );

    if (!fs.existsSync(PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED)) {
        throw new Error(
            `Không tìm thấy ${PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED}. Hãy chạy Bước 2 (--step=variations) trước.`
        );
    }
    if (!fs.existsSync(PRODUCT_FILES.WP_PRODUCTS)) {
        throw new Error(`Không tìm thấy ${PRODUCT_FILES.WP_PRODUCTS}. Hãy chạy Bước 3 (--step=wp) trước.`);
    }

    let legacyProducts = readJsonSafe(PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED, []);
    const wpProducts = readJsonSafe(PRODUCT_FILES.WP_PRODUCTS, []);

    if (onlyId) {
        legacyProducts = legacyProducts.filter((p) => String(p.id ?? p._old_id ?? '').trim() === onlyId);
    } else if (limit > 0) {
        legacyProducts = legacyProducts.slice(0, limit);
    }

    const catCp = readJsonSafe(SHARED_FILES.PRODUCT_CATEGORIES_CHECKPOINT, { synced: {} });
    const brandCp = readJsonSafe(SHARED_FILES.PRODUCT_BRANDS_CHECKPOINT, { synced: {} });

    const categoryLookup = {};
    for (const [k, v] of Object.entries(catCp.synced || {})) {
        if (v?.wpId) categoryLookup[String(k).trim()] = Number(v.wpId);
    }
    const brandLookup = {};
    for (const [k, v] of Object.entries(brandCp.synced || {})) {
        if (v?.wpId) brandLookup[String(k).trim()] = Number(v.wpId);
    }

    for (const wp of wpProducts) {
        const legCatId = String(wp?.fitgearLegacyProductMeta?.info?.categoryId || '').trim();
        const wpCatNode = wp?.productCategories?.nodes?.[0];
        if (legCatId && wpCatNode?.databaseId && !categoryLookup[legCatId]) {
            categoryLookup[legCatId] = Number(wpCatNode.databaseId);
        }

        const legBrandId = String(wp?.fitgearLegacyProductMeta?.description?.brandId || '').trim();
        const wpBrandNode = wp?.productBrands?.nodes?.[0];
        if (legBrandId && wpBrandNode?.databaseId && !brandLookup[legBrandId]) {
            brandLookup[legBrandId] = Number(wpBrandNode.databaseId);
        }
    }

    const hasMissingTax = legacyProducts.some((raw) => {
        const cId = String(raw._category_id || '').trim();
        const bId = String(raw._brand_id || '').trim();
        return (cId && cId !== '0' && !categoryLookup[cId]) || (bId && bId !== '0' && !brandLookup[bId]);
    });

    if (hasMissingTax) {
        logger.info('Phát hiện danh mục/thương hiệu chưa có trong checkpoint local, đang tải bổ sung từ WPGraphQL...');
        const remoteTax = await fetchTaxonomyLookupFromWp(logger);
        Object.assign(categoryLookup, remoteTax.categoryMap);
        Object.assign(brandLookup, remoteTax.brandMap);
    }

    const wpByLegacyId = new Map();
    const duplicateWpLegacyIds = {};

    for (const wp of wpProducts) {
        const legId = String(wp?.fitgearLegacyProductMeta?.info?.id || '').trim();
        if (!legId) continue;

        if (wpByLegacyId.has(legId)) {
            const existing = wpByLegacyId.get(legId);
            if (!duplicateWpLegacyIds[legId]) {
                duplicateWpLegacyIds[legId] = [existing.databaseId];
            }
            duplicateWpLegacyIds[legId].push(wp.databaseId);

            if (Number(wp.databaseId) < Number(existing.databaseId)) {
                wpByLegacyId.set(legId, wp);
            }
        } else {
            wpByLegacyId.set(legId, wp);
        }
    }

    const dupKeys = Object.keys(duplicateWpLegacyIds);
    if (dupKeys.length > 0) {
        logger.warn(
            `Phát hiện ${dupKeys.length} legacyId đang bị trùng trên WordPress (hệ thống tự chọn bản databaseId gốc để đối chiếu): ${JSON.stringify(duplicateWpLegacyIds)}`
        );
    }

    const createList = [];
    const updateList = [];
    const skipList = [];
    const errorList = [];

    for (const raw of legacyProducts) {
        const legacyId = String(raw.id ?? raw._old_id ?? '').trim();
        const wpCategoryId = categoryLookup[String(raw._category_id || '').trim()] || null;
        const wpBrandId = brandLookup[String(raw._brand_id || '').trim()] || null;
        const existingWp = wpByLegacyId.get(legacyId) || null;

        let normalized;
        try {
            normalized = normalizeLegacyProduct(raw, {
                wpCategoryId,
                wpBrandId,
                existingWpProduct: existingWp,
            });
        } catch (err) {
            errorList.push({ legacyId, error: err.message });
            logger.error(`Lỗi chuẩn hóa dữ liệu LegacyID=${legacyId}: ${err.message}`);
            continue;
        }

        if (!existingWp) {
            createList.push({
                action: 'create',
                legacyId,
                name: normalized.name,
                normalized,
            });
            logger.info(`[NEW ] LegacyID=${legacyId} -> Tạo mới (${normalized.name})`);
            continue;
        }

        const wpSnap = extractWpComparableSnapshot(existingWp);
        const legSnap = buildLegacyComparableSnapshot(normalized);
        const { changedFields, changes } = compareSnapshots(wpSnap, legSnap);

        if (changedFields.length === 0) {
            skipList.push({
                legacyId,
                wpId: existingWp.databaseId,
                globalId: existingWp.id,
                name: normalized.name,
            });
            continue;
        }

        const contentChanged = changedFields.includes('content');
        const contentKtChanged = changedFields.includes('contentKt');
        const imagesChanged = changedFields.includes('colors');

        updateList.push({
            action: 'update',
            legacyId,
            wpId: existingWp.databaseId,
            globalId: existingWp.id,
            name: normalized.name,
            changedFields,
            changes,
            contentChanged,
            contentKtChanged,
            imagesChanged,
            existingWpDescription: existingWp.fitgearLegacyProductMeta?.description?.content || '',
            existingWpGoogle: existingWp.fitgearLegacyProductMeta?.google || null,
            normalized,
        });

        logger.info(
            `[DIFF] LegacyID=${legacyId} -> WP #${existingWp.databaseId} (${normalized.name}) | Thay đổi [${changedFields.length} trường]: ${changedFields.join(', ')}`
        );
    }

    const diffReport = {
        summary: {
            generatedAt: new Date().toISOString(),
            comparedFields: [
                '_regular_price (regularPrice)',
                '_sale_price (salePrice)',
                '_hot (hot)',
                '_status (status)',
                '_stock (stock)',
                '_published (published)',
                '_home_sale (homeSale)',
                '_home_sapve (homeSapve)',
                '_warranty (warranty)',
                '_content (fitgearLegacyProductMeta.description.content)',
                '_content_kt (fitgearLegacyProductMeta.description.contentKt)',
                'colors',
                'sizes',
            ],
            ignoredFields: ['Product.description'],
            totalLegacyEvaluated: legacyProducts.length,
            totalWpProducts: wpProducts.length,
            createCount: createList.length,
            updateCount: updateList.length,
            skipCount: skipList.length,
            errorCount: errorList.length,
            duplicateWpLegacyIds,
        },
        create: createList,
        update: updateList,
        skip: skipList,
        errors: errorList,
    };

    writeJsonAtomic(PRODUCT_FILES.PRODUCTS_DIFF, diffReport);

    logger.success(
        `Bước 4 hoàn tất: Tạo mới=${createList.length} | Cập nhật=${updateList.length} | Bỏ qua=${skipList.length} | Lỗi=${errorList.length} -> ${PRODUCT_FILES.PRODUCTS_DIFF} (${formatDuration(Date.now() - startedAt)})`
    );

    return diffReport;
}

module.exports = {
    runStep4DiffProducts,
};