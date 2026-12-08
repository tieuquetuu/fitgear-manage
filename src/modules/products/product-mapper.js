const {
    toInt,
    normalizePriceNumber,
    toFlagString,
    toStockFlag,
    toStockStatusEnum,
    toCatalogVisibilityEnum,
    decodeHtmlEntities,
    cleanLegacyEditorHtml,
} = require('../../core/transform');

function cleanTableCellText(cellHtml = '') {
    const withoutBreaks = String(cellHtml)
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<\/(p|div|li)>/gi, ' ');
    const stripped = withoutBreaks.replace(/<[^>]+>/g, '');
    const decoded = decodeHtmlEntities(stripped);
    return decoded.replace(/\s+/g, ' ').trim();
}

function parseContentKtTableToAttributes(html = '') {
    if (!html || typeof html !== 'string' || !/<table\b/i.test(html)) {
        return [];
    }

    const attributes = [];
    const attrIndexByName = new Map();
    const tableMatches = html.match(/<table\b[\s\S]*?<\/table>/gi) || [];

    for (const tableHtml of tableMatches) {
        const rowMatches = tableHtml.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];

        for (const rowHtml of rowMatches) {
            const cellMatches = [...rowHtml.matchAll(/<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi)];
            if (cellMatches.length < 2) continue;

            const rawName = cleanTableCellText(cellMatches[0][2]);
            const name = rawName.replace(/[:：\s]+$/, '').trim();
            const optionValue = cleanTableCellText(cellMatches[1][2]);

            if (!name || !optionValue) continue;

            if (attrIndexByName.has(name)) {
                const existing = attributes[attrIndexByName.get(name)];
                if (!existing.options.includes(optionValue)) {
                    existing.options.push(optionValue);
                }
            } else {
                attrIndexByName.set(name, attributes.length);
                attributes.push({
                    name,
                    options: [optionValue],
                    visible: true,
                });
            }
        }
    }

    return attributes;
}

function mapSizes(rawSizes = [], productId = '', existingSizes = []) {
    if (!Array.isArray(rawSizes)) return [];
    const existingById = new Map();
    for (const s of existingSizes || []) {
        const sid = String(s?.id || '').trim();
        if (sid) existingById.set(sid, s);
    }

    return rawSizes.map((s) => {
        const id = String(s.id ?? '').trim();
        const prev = existingById.get(id);
        const mapped = {
            name: String(s._name ?? s.name ?? '').trim(),
            id,
            productId: String(s._product_id ?? s.product_id ?? productId ?? '').trim(),
            default: toFlagString(s._default ?? s.default),
            kho: toInt(s._kho ?? s.kho ?? s._qty, 0),
            price: normalizePriceNumber(s._price ?? s.price),
            priceRegular: normalizePriceNumber(s._price_regular ?? s.price_regular),
            priceSale: normalizePriceNumber(s._price_sale ?? s.price_sale),
            thumbnailSrc: String(s._thumbnail_src ?? s.thumbnail_src ?? '').trim(),
        };
        const existingTuki = String(s.tukiCode ?? prev?.tukiCode ?? '').trim();
        if (existingTuki) {
            mapped.tukiCode = existingTuki;
        }
        return mapped;
    });
}

function mapColorFiles(rawImages = [], colorId = '') {
    if (!Array.isArray(rawImages)) return [];
    return [...rawImages]
        .sort((a, b) => toInt(a._ordering ?? a.ordering, 0) - toInt(b._ordering ?? b.ordering, 0))
        .map((f, idx) => ({
            id: String(f.id ?? '').trim(),
            name: String(f._name ?? f.name ?? '').trim(),
            colorId: String(f._color_id ?? f.color_id ?? colorId ?? '').trim(),
            src: String(f._src ?? f.src ?? '').trim(),
            ordering: String(f._ordering ?? f.ordering ?? idx).trim(),
        }));
}

function mapColors(rawColors = [], productId = '', existingColors = []) {
    if (!Array.isArray(rawColors)) return [];
    const existingById = new Map();
    for (const c of existingColors || []) {
        const cid = String(c?.id || '').trim();
        if (cid) existingById.set(cid, c);
    }

    return rawColors.map((c) => {
        const colorId = String(c.id ?? '').trim();
        const prev = existingById.get(colorId);
        const khoVal = toInt(c._kho ?? c.kho ?? c._qty, 0);
        const rawFiles = Array.isArray(c.images) ? c.images : Array.isArray(c.files) ? c.files : [];

        const mapped = {
            name: String(c._name ?? c.name ?? '').trim(),
            id: colorId,
            productId: String(c._product_id ?? c.product_id ?? productId ?? '').trim(),
            color: String(c._color ?? c.color ?? '').trim(),
            default: toFlagString(c._default ?? c.default),
            stock: toStockFlag(c._stock ?? c.stock, khoVal),
            kho: khoVal,
            price: normalizePriceNumber(c._price ?? c.price),
            priceRegular: normalizePriceNumber(c._price_regular ?? c.price_regular),
            priceSale: normalizePriceNumber(c._price_sale ?? c.price_sale),
            files: mapColorFiles(rawFiles, colorId),
        };
        const existingTuki = String(c.tukiCode ?? prev?.tukiCode ?? '').trim();
        if (existingTuki) {
            mapped.tukiCode = existingTuki;
        }
        return mapped;
    });
}

function extractProductImagesFromColors(mappedColors = [], fallbackThumbnail = '') {
    const seen = new Set();
    const images = [];

    const prioritizedColors = [...mappedColors].sort((a, b) => {
        const aDef = a.default === '1' ? 0 : 1;
        const bDef = b.default === '1' ? 0 : 1;
        return aDef - bDef;
    });

    for (const color of prioritizedColors) {
        for (const file of color.files || []) {
            const src = String(file.src || '').trim();
            if (src && !seen.has(src)) {
                seen.add(src);
                images.push({ src });
            }
        }
    }

    if (images.length === 0 && fallbackThumbnail) {
        images.push({ src: fallbackThumbnail });
    }

    return images;
}

function normalizeLegacyProduct(
    raw,
    {
        wpCategoryId = null,
        wpBrandId = null,
        existingWpProduct = null,
    } = {}
) {
    const legacyId = String(raw.id || raw._old_id || '').trim();
    const name = String(raw._title || raw._title_2 || '').trim();
    if (!name) {
        throw new Error(`Sản phẩm ID=${legacyId || 'unknown'} thiếu _title`);
    }

    const regularPrice = normalizePriceNumber(raw._price_regular ?? raw._regular_price ?? raw._price);
    const rawSalePrice = normalizePriceNumber(raw._price_sale ?? raw._sale_price);
    const salePrice =
        rawSalePrice !== null && regularPrice !== null && rawSalePrice < regularPrice
            ? rawSalePrice
            : null;
    const price = normalizePriceNumber(raw._price) ?? salePrice ?? regularPrice;

    const existingMeta = existingWpProduct?.fitgearLegacyProductMeta || {};
    const mappedSizes = mapSizes(raw.sizes || [], legacyId, existingMeta.sizes || []);
    const mappedColors = mapColors(raw.colors || [], legacyId, existingMeta.colors || []);
    const thumbnailSrc = String(raw._thumbnail_src || '').trim();
    const images = extractProductImagesFromColors(mappedColors, thumbnailSrc);

    const stockQty = Math.max(0, toInt(raw._qty, toInt(raw._stock, 0)));
    const stockFlag = toStockFlag(raw._stock, stockQty);
    const publishedFlag = toFlagString(raw._published);
    const legacyBrandId = String(raw._brand_id || '').trim();
    const legacyStatus = ['1', '2', '3'].includes(String(raw._status || '').trim())
        ? String(raw._status).trim()
        : '1';

    const contentHtml = cleanLegacyEditorHtml(String(raw._content || ''));
    const contentKtHtml = cleanLegacyEditorHtml(String(raw._content_kt ?? raw._content_tk ?? ''));
    const attributes = parseContentKtTableToAttributes(contentKtHtml);

    return {
        legacyId,
        name,
        regularPrice,
        salePrice,
        price,
        stockFlag,
        stockStatus: toStockStatusEnum(raw._stock, stockQty),
        publishedFlag,
        catalogVisibility: toCatalogVisibilityEnum(raw._published),
        categoryId: String(raw._category_id || '').trim(),
        wpCategoryId: wpCategoryId ? Number(wpCategoryId) : null,
        brandId: legacyBrandId,
        wpBrandId: wpBrandId ? Number(wpBrandId) : null,
        thumbnailSrc,
        images,
        sizes: mappedSizes,
        colors: mappedColors,
        title2: String(raw._title_2 || '').trim(),
        warranty: toInt(raw._warranty, 0),
        status: legacyStatus,
        gift: String(raw._gift || raw._gift_text || '').trim(),
        linkYt: String(raw._link_yt || '').trim(),
        content: contentHtml,
        contentKt: contentKtHtml,
        attributes,
        hot: toFlagString(raw._hot),
        homeSale: toFlagString(raw._home_sale),
        homeSapve: toFlagString(raw._home_sapve),
        userId: String(raw._user_id || '').trim(),
        url: String(raw._url || '').trim(),
        google: {
            title: String(raw._google_title || name).trim(),
            keywords: String(raw._google_keywords || '').trim(),
            description: String(raw._google_description || '').trim(),
        },
        metaWarnings: {
            missingCategory: Boolean(raw._category_id && !wpCategoryId),
            missingBrand: Boolean(raw._brand_id && raw._brand_id !== '0' && !wpBrandId),
        },
    };
}

function buildProductGraphQLInput(
    normalized,
    {
        mode = 'create',
        wpId = null,
        rewrittenDescription = null,
        existingGoogle = null,
        includeDescription = true,
        includeImages = true,
        includeTaxonomies = mode === 'create',
        includeAttributes = mode === 'create',
    } = {}
) {
    const descriptionToUse =
        rewrittenDescription !== null ? rewrittenDescription : normalized.content;

    const googlePayload =
        mode === 'update' && existingGoogle
            ? {
                title: String(existingGoogle.title || normalized.google.title || '').trim(),
                keywords: String(existingGoogle.keywords || normalized.google.keywords || '').trim(),
                description: String(existingGoogle.description || normalized.google.description || '').trim(),
            }
            : normalized.google;

    const input = {
        name: normalized.name,
        ...(includeDescription ? { description: descriptionToUse } : {}),
        stockStatus: normalized.stockStatus,
        catalogVisibility: normalized.catalogVisibility,
        fitgearLegacyProductMeta: {
            info: {
                id: normalized.legacyId,
                userId: normalized.userId,
                categoryId: normalized.categoryId,
                stock: normalized.stockFlag,
                price: normalized.price,
                priceRegular: normalized.regularPrice,
                priceSale: normalized.salePrice,
                url: normalized.url,
                thumbnailSrc: normalized.thumbnailSrc,
                published: normalized.publishedFlag,
                hot: normalized.hot,
                homeSale: normalized.homeSale,
                homeSapve: normalized.homeSapve,
            },
            description: {
                title: normalized.name,
                title2: normalized.title2,
                brandId: normalized.brandId || '0',
                warranty: normalized.warranty,
                status: normalized.status,
                gift: normalized.gift,
                linkYt: normalized.linkYt,
                content: normalized.content,
                contentKt: normalized.contentKt,
            },
            google: googlePayload,
            sizes: normalized.sizes,
            colors: normalized.colors,
        },
    };

    if (mode === 'update') {
        const numericWpId = Number(wpId);
        if (!Number.isInteger(numericWpId) || numericWpId <= 0) {
            throw new Error(`Thiếu wpId (databaseId) hợp lệ khi build UpdateProductInput cho LegacyID=${normalized.legacyId}`);
        }
        input.id = String(numericWpId);
    }

    if (normalized.regularPrice !== null && normalized.regularPrice > 0) {
        input.regularPrice = Number(normalized.regularPrice);
    } else if (mode === 'update') {
        input.regularPrice = null;
    }

    if (
        normalized.salePrice !== null &&
        normalized.salePrice > 0 &&
        normalized.regularPrice !== null &&
        normalized.salePrice < normalized.regularPrice
    ) {
        input.salePrice = Number(normalized.salePrice);
    } else if (mode === 'update') {
        input.salePrice = null;
    }

    if (includeTaxonomies) {
        if (normalized.wpCategoryId) {
            input.categories = [Number(normalized.wpCategoryId)];
        }
        if (normalized.wpBrandId) {
            input.brands = [Number(normalized.wpBrandId)];
        }
    }

    if (includeImages && Array.isArray(normalized.images) && normalized.images.length > 0) {
        input.images = normalized.images;
    }

    if (includeAttributes && Array.isArray(normalized.attributes) && normalized.attributes.length > 0) {
        input.attributes = normalized.attributes;
    }

    return input;
}

module.exports = {
    mapSizes,
    mapColorFiles,
    mapColors,
    extractProductImagesFromColors,
    parseContentKtTableToAttributes,
    normalizeLegacyProduct,
    buildProductGraphQLInput,
};
