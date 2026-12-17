const { SHARED_FILES, PRODUCT_FILES } = require('../../../config/env');
const {
    readJsonSafe,
    writeJsonAtomic,
    toCleanString,
    toInt,
    normalizePriceNumber,
    decodeHtmlEntities,
    formatDuration,
} = require('../../../core/transform');
const { resolveTaxonomyIds } = require('../product-mapper');

function extractIdMap(checkpointFile) {
    const parsed = readJsonSafe(checkpointFile, null);
    const map = {};
    if (!parsed || typeof parsed !== 'object') return map;

    const source =
        parsed.byLegacyId && typeof parsed.byLegacyId === 'object' ? parsed.byLegacyId : parsed;
    for (const [legacyId, entry] of Object.entries(source)) {
        const dbId = Number(entry?.databaseId ?? entry?.wpId ?? entry?.id ?? entry);
        if (/^\d+$/.test(legacyId) && Number.isInteger(dbId) && dbId > 0) {
            map[legacyId] = dbId;
        }
    }
    return map;
}

function loadTaxonomyMaps() {
    return {
        categoryMap: extractIdMap(SHARED_FILES.PRODUCT_CATEGORIES_CHECKPOINT),
        brandMap: extractIdMap(SHARED_FILES.PRODUCT_BRANDS_CHECKPOINT),
    };
}

function normalizeNullablePrice(val) {
    if (val === null || val === undefined || val === '') {
        return null;
    }
    const num = normalizePriceNumber(val);
    return num !== null ? num : null;
}

function normalizeRawNumber(val) {
    if (val === null || val === undefined || val === '') {
        return null;
    }
    const num = Number(val);
    return Number.isFinite(num) ? num : null;
}

function normalizeHtmlForDiff(html = '') {
    return decodeHtmlEntities(String(html || ''))
        .replace(/\r\n/g, '\n')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeSizeForDiff(s = {}) {
    return {
        name: toCleanString(s?.name),
        id: toCleanString(s?.id),
        productId: toCleanString(s?.productId),
        default: toCleanString(s?.default, '0'),
        kho: Math.max(0, toInt(s?.kho, 0)),
        price: normalizeRawNumber(s?.price),
        priceRegular: normalizeRawNumber(s?.priceRegular),
        priceSale: normalizeRawNumber(s?.priceSale),
        thumbnailSrc: toCleanString(s?.thumbnailSrc),
        tukiCode: toCleanString(s?.tukiCode),
    };
}

function normalizeColorFileForDiff(f = {}) {
    return {
        id: toCleanString(f?.id),
        name: toCleanString(f?.name),
        colorId: toCleanString(f?.colorId),
        src: toCleanString(f?.src),
        ordering: toCleanString(f?.ordering, '0') || '0',
    };
}

function normalizeColorForDiff(c = {}) {
    const files = Array.isArray(c?.files) ? c.files.map(normalizeColorFileForDiff) : [];
    return {
        name: toCleanString(c?.name),
        id: toCleanString(c?.id),
        productId: toCleanString(c?.productId),
        color: toCleanString(c?.color).toLowerCase(),
        default: toCleanString(c?.default, '0'),
        stock: toCleanString(c?.stock, '0'),
        kho: Math.max(0, toInt(c?.kho, 0)),
        tukiCode: toCleanString(c?.tukiCode),
        price: normalizeRawNumber(c?.price),
        priceRegular: normalizeRawNumber(c?.priceRegular),
        priceSale: normalizeRawNumber(c?.priceSale),
        files,
    };
}

function buildHtmlDiffDetail(field, wpHtml, legacyHtml) {
    const normOld = normalizeHtmlForDiff(wpHtml);
    const normNew = normalizeHtmlForDiff(legacyHtml);
    if (normOld === normNew) {
        return null;
    }

    const maxLen = Math.max(normOld.length, normNew.length);
    let firstDiffIndex = 0;
    while (firstDiffIndex < maxLen && normOld[firstDiffIndex] === normNew[firstDiffIndex]) {
        firstDiffIndex += 1;
    }

    const start = Math.max(0, firstDiffIndex - 40);
    return {
        field,
        firstDiffIndex,
        oldSnippet: normOld.slice(start, firstDiffIndex + 80),
        newSnippet: normNew.slice(start, firstDiffIndex + 80),
    };
}

function formatDiffVal(val) {
    if (val === null || val === undefined || val === '') {
        return 'null';
    }
    return String(val);
}

function compareProductFields(
    legacyItem,
    wpItem,
    { categoryMap = {}, brandMap = {}, force = false, skipMeta = false } = {}
) {
    const changes = [];
    const htmlDiffs = [];

    const pushChange = (field, oldVal, newVal) => {
        if (oldVal !== newVal) {
            changes.push({
                field,
                oldValue: formatDiffVal(oldVal),
                newValue: formatDiffVal(newVal),
            });
        }
    };

    // 1. Các trường chuẩn WooCommerce (luôn so sánh ở cả chế độ mặc định và --force)
    pushChange('name', toCleanString(wpItem.name), toCleanString(legacyItem.name));
    pushChange(
        'regularPrice',
        normalizeNullablePrice(wpItem.regularPrice),
        normalizeNullablePrice(legacyItem.regularPrice)
    );
    pushChange(
        'salePrice',
        normalizeNullablePrice(wpItem.salePrice),
        normalizeNullablePrice(legacyItem.salePrice)
    );
    pushChange(
        'stockStatus',
        toCleanString(wpItem.stockStatus),
        toCleanString(legacyItem.stockStatus)
    );
    pushChange(
        'catalogVisibility',
        toCleanString(wpItem.catalogVisibility),
        toCleanString(legacyItem.catalogVisibility)
    );
    pushChange('featured', Boolean(wpItem.featured), Boolean(legacyItem.featured));

    const { categories, brands } = resolveTaxonomyIds(legacyItem, { categoryMap, brandMap });
    if (categories.length > 0) {
        const expectedCatId = categories[0];
        const wpCatIds = Array.isArray(wpItem.categoryDatabaseIds) ? wpItem.categoryDatabaseIds : [];
        if (!wpCatIds.includes(expectedCatId)) {
            pushChange('categories', wpCatIds.join(',') || 'null', String(expectedCatId));
        }
    }
    if (brands.length > 0) {
        const expectedBrandId = brands[0];
        const wpBrandIds = Array.isArray(wpItem.brandDatabaseIds) ? wpItem.brandDatabaseIds : [];
        if (!wpBrandIds.includes(expectedBrandId)) {
            pushChange('brands', wpBrandIds.join(',') || 'null', String(expectedBrandId));
        }
    }

    // 2. Metadata trong fitgearLegacyProductMeta
    if (!skipMeta) {
        // Nhóm info (đủ 13 trường)
        const lInfo = legacyItem.info || {};
        const wInfo = wpItem.info || {};

        pushChange('info.id', toCleanString(wInfo.id), toCleanString(lInfo.id));
        pushChange('info.userId', toCleanString(wInfo.userId), toCleanString(lInfo.userId));
        pushChange('info.stock', toCleanString(wInfo.stock, '0'), toCleanString(lInfo.stock, '0'));
        pushChange('info.price', normalizeRawNumber(wInfo.price), normalizeRawNumber(lInfo.price));
        pushChange(
            'info.priceRegular',
            normalizeRawNumber(wInfo.priceRegular),
            normalizeRawNumber(lInfo.priceRegular)
        );
        pushChange(
            'info.priceSale',
            normalizeRawNumber(wInfo.priceSale),
            normalizeRawNumber(lInfo.priceSale)
        );
        pushChange('info.url', toCleanString(wInfo.url), toCleanString(lInfo.url));
        pushChange(
            'info.thumbnailSrc',
            toCleanString(wInfo.thumbnailSrc),
            toCleanString(lInfo.thumbnailSrc)
        );
        pushChange(
            'info.published',
            toCleanString(wInfo.published, '1'),
            toCleanString(lInfo.published, '1')
        );
        pushChange('info.hot', toCleanString(wInfo.hot, '0'), toCleanString(lInfo.hot, '0'));
        pushChange(
            'info.homeSale',
            toCleanString(wInfo.homeSale, '0'),
            toCleanString(lInfo.homeSale, '0')
        );
        pushChange(
            'info.homeSapve',
            toCleanString(wInfo.homeSapve, '0'),
            toCleanString(lInfo.homeSapve, '0')
        );
        pushChange(
            'info.showSize',
            toCleanString(wInfo.showSize, '0'),
            toCleanString(lInfo.showSize, '0')
        );

        // Nhóm description (8 trường, trừ content & contentKt ở chế độ mặc định)
        const lDesc = legacyItem.description || {};
        const wDesc = wpItem.description || {};
        pushChange('description.title', toCleanString(wDesc.title), toCleanString(lDesc.title));
        pushChange('description.title2', toCleanString(wDesc.title2), toCleanString(lDesc.title2));
        pushChange(
            'description.categoryId',
            toCleanString(wDesc.categoryId),
            toCleanString(lDesc.categoryId)
        );
        pushChange(
            'description.brandId',
            toCleanString(wDesc.brandId),
            toCleanString(lDesc.brandId)
        );
        pushChange('description.warranty', toInt(wDesc.warranty, 0), toInt(lDesc.warranty, 0));
        pushChange(
            'description.status',
            toCleanString(wDesc.status, '1'),
            toCleanString(lDesc.status, '1')
        );
        pushChange('description.gift', toCleanString(wDesc.gift), toCleanString(lDesc.gift));
        pushChange('description.linkYt', toCleanString(wDesc.linkYt), toCleanString(lDesc.linkYt));

        // Nhóm sizes (10 trường)
        const lSizes = (Array.isArray(legacyItem.sizes) ? legacyItem.sizes : []).map(
            normalizeSizeForDiff
        );
        const wSizes = (Array.isArray(wpItem.sizes) ? wpItem.sizes : []).map(normalizeSizeForDiff);
        if (JSON.stringify(wSizes) !== JSON.stringify(lSizes)) {
            changes.push({
                field: 'sizes',
                oldValue: `${wSizes.length} size`,
                newValue: `${lSizes.length} size`,
            });
        }

        // Nhóm colors (11 trường + mảng files 5 trường)
        const lColors = (Array.isArray(legacyItem.colors) ? legacyItem.colors : []).map(
            normalizeColorForDiff
        );
        const wColors = (Array.isArray(wpItem.colors) ? wpItem.colors : []).map(
            normalizeColorForDiff
        );
        if (JSON.stringify(wColors) !== JSON.stringify(lColors)) {
            changes.push({
                field: 'colors',
                oldValue: `${wColors.length} màu`,
                newValue: `${lColors.length} màu`,
            });
        }

        // 3. Các trường nặng chỉ đối chiếu khi cập nhật đầy đủ (--force)
        if (force) {
            const lGoogle = legacyItem.google || {};
            const wGoogle = wpItem.google || {};
            pushChange('google.title', toCleanString(wGoogle.title), toCleanString(lGoogle.title));
            pushChange(
                'google.keywords',
                toCleanString(wGoogle.keywords),
                toCleanString(lGoogle.keywords)
            );
            pushChange(
                'google.description',
                toCleanString(wGoogle.description),
                toCleanString(lGoogle.description)
            );
        }
    }

    if (force) {
        const contentDiff = buildHtmlDiffDetail(
            'description.content',
            wpItem.description?.content || wpItem.productDescription || '',
            legacyItem.description?.content || ''
        );
        if (contentDiff) {
            changes.push({
                field: 'description.content',
                oldValue: contentDiff.oldSnippet,
                newValue: contentDiff.newSnippet,
            });
        }

        const contentKtDiff = buildHtmlDiffDetail(
            'description.contentKt',
            wpItem.description?.contentKt || '',
            legacyItem.description?.contentKt || ''
        );
        if (contentKtDiff) {
            changes.push({
                field: 'description.contentKt',
                oldValue: contentKtDiff.oldSnippet,
                newValue: contentKtDiff.newSnippet,
            });
        }
    }

    return { changes, htmlDiffs };
}

function stepDiff(legacyItems = [], wpItems = [], options = {}) {
    const startedAt = performance.now();

    let opts = options;
    let rawLegacyList = legacyItems;
    let rawWpList = wpItems;
    let detectedWpFetchMode = '';

    if (legacyItems && !Array.isArray(legacyItems) && typeof legacyItems === 'object') {
        opts = legacyItems;
        const enrichedData = readJsonSafe(PRODUCT_FILES.LEGACY_PRODUCTS_ENRICHED, null);
        const wpData = readJsonSafe(PRODUCT_FILES.WP_PRODUCTS, null);
        rawLegacyList = Array.isArray(enrichedData?.items) ? enrichedData.items : [];
        rawWpList = Array.isArray(wpData?.items) ? wpData.items : [];
        detectedWpFetchMode = toCleanString(wpData?.fetchMode);
    }

    const {
        outputFile = PRODUCT_FILES.PRODUCTS_DIFF,
        onlyId = '',
        id = '',
        force = false,
        skipMeta = false,
        wpFetchMode = detectedWpFetchMode,
        log = opts.logger || null,
    } = opts;

    const cleanWpFetchMode = toCleanString(wpFetchMode).toLowerCase();
    if (force && cleanWpFetchMode === 'light') {
        throw new Error(
            'Dữ liệu WordPress cục bộ đang ở chế độ tải nhẹ (fetchMode="light", không có content/contentKt/google). Hãy chạy lại "--step=wp --force" hoặc "--step=all --force" trước khi diff đầy đủ.'
        );
    }
    if (force && !cleanWpFetchMode) {
        log?.warn?.(
            'Không xác định được fetchMode trong dữ liệu WordPress cục bộ; nếu file wp-products.json được tải ở chế độ nhẹ, hãy chạy lại "--step=wp --force".'
        );
    }

    log?.step?.(
        4,
        `Đối chiếu dữ liệu sản phẩm Legacy <-> WordPress (Diff) [mode=${force ? 'full' : 'light'}]`
    );

    const legacyList = Array.isArray(rawLegacyList) ? rawLegacyList : [];
    const wpList = Array.isArray(rawWpList) ? rawWpList : [];

    const targetId = toCleanString(onlyId || id);
    const filteredLegacy = targetId
        ? legacyList.filter((item) => toCleanString(item?.legacyId ?? item?.info?.id) === targetId)
        : legacyList;

    if (targetId) {
        log?.info?.(
            `Lọc theo --id=${targetId}: tìm thấy ${filteredLegacy.length}/${legacyList.length} sản phẩm.`
        );
    }

    const wpByLegacyId = new Map();
    for (const wpItem of wpList) {
        const lid = toCleanString(wpItem?.info?.id);
        if (lid) {
            wpByLegacyId.set(lid, wpItem);
        }
    }

    const loadedMaps = loadTaxonomyMaps();
    const categoryMap =
        opts.categoryMap && Object.keys(opts.categoryMap).length > 0
            ? opts.categoryMap
            : loadedMaps.categoryMap;
    const brandMap =
        opts.brandMap && Object.keys(opts.brandMap).length > 0
            ? opts.brandMap
            : loadedMaps.brandMap;

    const toCreate = [];
    const toUpdate = [];
    const skipped = [];
    const unchanged = [];

    for (const legacyItem of filteredLegacy) {
        const legacyId = toCleanString(legacyItem?.legacyId ?? legacyItem?.info?.id);
        if (!legacyId) continue;

        const existingWp = wpByLegacyId.get(legacyId) || null;
        if (!existingWp) {
            toCreate.push({
                action: 'create',
                legacyId,
                name: legacyItem.name,
                slug: legacyItem.slug || '',
                data: legacyItem,
                item: legacyItem,
            });
            continue;
        }

        const { changes, htmlDiffs } = compareProductFields(legacyItem, existingWp, {
            categoryMap,
            brandMap,
            force,
            skipMeta,
        });

        if (changes.length > 0) {
            toUpdate.push({
                action: 'update',
                legacyId,
                name: legacyItem.name,
                slug: legacyItem.slug || existingWp.slug || '',
                databaseId: existingWp.databaseId,
                wpId: existingWp.wpId,
                changes,
                htmlDiffs,
                data: legacyItem,
                item: legacyItem,
                existingWp,
            });
        } else if (htmlDiffs.length > 0) {
            skipped.push({
                action: 'skip',
                legacyId,
                name: legacyItem.name,
                slug: existingWp.slug || legacyItem.slug || '',
                databaseId: existingWp.databaseId,
                wpId: existingWp.wpId,
                hasHtmlDiffOnly: true,
                htmlDiffs,
                data: legacyItem,
                item: legacyItem,
                existingWp,
            });
        } else {
            unchanged.push({
                legacyId,
                name: legacyItem.name,
                databaseId: existingWp.databaseId,
            });
        }
    }

    const diffReport = {
        generatedAt: new Date().toISOString(),
        options: {
            id: targetId || null,
            force: Boolean(force),
            skipMeta: Boolean(skipMeta),
            wpFetchMode: cleanWpFetchMode || 'unknown',
        },
        summary: {
            totalLegacy: filteredLegacy.length,
            totalWp: wpList.length,
            toCreateCount: toCreate.length,
            toUpdateCount: toUpdate.length,
            skippedCount: skipped.length,
            unchangedCount: unchanged.length,
        },
        toCreate,
        toUpdate,
        skipped,
        unchanged,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, diffReport);
        log?.dim?.(`Đã lưu báo cáo diff tại: ${outputFile}`);
    }

    if (toUpdate.length > 0) {
        log?.info?.(`Chi tiết ${toUpdate.length} sản phẩm cần cập nhật:`);
        for (const entry of toUpdate) {
            const summaryStr = entry.changes
                .map((c) => `${c.field}: "${c.oldValue}" -> "${c.newValue}"`)
                .join(' | ');
            log?.dim?.(
                `  ~ #${entry.legacyId} ${entry.name} (WP #${entry.databaseId}): ${summaryStr}`
            );
        }
    }

    if (skipped.length > 0) {
        log?.warn?.(
            `Bỏ qua ${skipped.length} sản phẩm chỉ thay đổi HTML (dùng --force để ghi đè).`
        );
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 4: Tạo mới=${toCreate.length} | Cập nhật=${toUpdate.length} | Không đổi=${unchanged.length} [${elapsed}]`
    );

    return diffReport;
}

module.exports = {
    stepDiff,
    stepDiffProducts: stepDiff,
    compareProductFields,
    buildHtmlDiffDetail,
    normalizeSizeForDiff,
    normalizeColorFileForDiff,
    normalizeColorForDiff,
    loadTaxonomyMaps,
};