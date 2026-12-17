const { LEGACY_BASE_URL } = require('../../config/env');
const {
    toCleanString,
    toInt,
    normalizePriceNumber,
    toFlagString,
    toStockFlag,
    toStockStatusEnum,
    toCatalogVisibilityEnum,
    decodeHtmlEntities,
    cleanLegacyEditorHtml,
} = require('../../core/transform');
const { rewriteDescriptionHtml } = require('../../services/media-sync');

const LIGHT_META_GROUPS = ['info', 'description', 'sizes', 'colors'];

function normalizeBinaryFlag(value, fallback = '0') {
    const raw = Array.isArray(value) ? value[0] : value;
    const str = toCleanString(raw).toLowerCase();
    if (str === 'hiện' || str === 'có' || str === 'còn hàng' || str === 'mặc định') {
        return '1';
    }
    if (str === 'ẩn' || str === 'không' || str === 'hết hàng') {
        return '0';
    }
    return toFlagString(str, fallback);
}

function normalizeStatusCode(value) {
    const str = toCleanString(value, '1');
    if (str === '1' || str === '2' || str === '3') {
        return str;
    }
    return '1';
}

function normalizeHexColor(value) {
    const raw = toCleanString(value);
    if (!raw) return '';
    const prefixed = raw.startsWith('#') ? raw : `#${raw}`;
    if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(prefixed)) {
        return prefixed.toLowerCase();
    }
    return '';
}

function resolveAbsoluteMediaUrl(rawUrl) {
    const trimmed = toCleanString(rawUrl);
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('//')) return `https:${trimmed}`;
    return `${LEGACY_BASE_URL}/${trimmed.replace(/^\/+/, '')}`;
}

function isIgnoredProductImage(url) {
    const clean = toCleanString(url);
    if (!clean) return true;
    const withoutQuery = clean.split('?')[0].split('#')[0];
    const filename = withoutQuery.split('/').pop()?.toLowerCase() || '';
    return filename === 'logo.png';
}

function parseLegacyRawFloat(value) {
    if (value === null || value === undefined || value === '') {
        return null;
    }
    const cleaned = String(value).replace(/,/g, '').trim();
    if (!cleaned) {
        return null;
    }
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
}

function parseWpPriceNumber(value) {
    if (value === null || value === undefined || value === '') {
        return null;
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) && value > 0 ? value : null;
    }

    const decoded = decodeHtmlEntities(String(value))
        .replace(/<[^>]+>/g, ' ')
        .replace(/[^\d.,-]/g, '')
        .trim();

    if (!decoded) {
        return null;
    }

    let normalized = decoded;
    if (/^-?\d{1,3}(\.\d{3})+$/.test(normalized)) {
        normalized = normalized.replace(/\./g, '');
    } else if (normalized.includes(',')) {
        normalized = normalized.replace(/,/g, '');
    }

    const num = Number(normalized);
    return Number.isFinite(num) && num > 0 ? num : null;
}

function resolveSalePrice(regularPrice, rawSalePrice) {
    const reg = normalizePriceNumber(regularPrice);
    const sale = normalizePriceNumber(rawSalePrice);
    if (reg !== null && sale !== null && sale > 0 && sale < reg) {
        return sale;
    }
    return null;
}

function mapLegacyProduct(raw) {
    if (!raw || typeof raw !== 'object') {
        return null;
    }

    const legacyId = toCleanString(raw.id ?? raw._id);
    const title = decodeHtmlEntities(toCleanString(raw._title ?? raw.title ?? raw._name));

    if (!legacyId || !title) {
        return null;
    }

    const rawPriceRegular = parseLegacyRawFloat(
        raw._regular_price ?? raw.regular_price ?? raw._price_regular ?? raw.price_regular
    );
    const rawPriceSale = parseLegacyRawFloat(
        raw._sale_price ?? raw.sale_price ?? raw._price_sale ?? raw.price_sale
    );
    const rawPrice = parseLegacyRawFloat(raw._price ?? raw.price);

    const wpRegularPrice = normalizePriceNumber(rawPriceRegular) ?? normalizePriceNumber(rawPrice);
    const wpSalePrice = resolveSalePrice(wpRegularPrice, rawPriceSale);

    const stock = toStockFlag(raw._stock ?? raw.stock, raw._kho ?? raw.kho ?? 0);
    const published = normalizeBinaryFlag(raw._published ?? raw.published, '1');
    const hot = normalizeBinaryFlag(raw._hot ?? raw.hot, '0');
    const homeSale = normalizeBinaryFlag(raw._home_sale ?? raw.home_sale, '0');
    const homeSapve = normalizeBinaryFlag(raw._home_sapve ?? raw.home_sapve, '0');
    const showSize = normalizeBinaryFlag(raw._show_size ?? raw.show_size, '0');

    const categoryId = toCleanString(raw._category_id ?? raw.category_id);
    const brandId = toCleanString(raw._brand_id ?? raw.brand_id);
    const warranty = Math.max(0, toInt(raw._warranty ?? raw.warranty, 0));
    const status = normalizeStatusCode(raw._status ?? raw.status);

    const thumbnailSrc = resolveAbsoluteMediaUrl(
        raw._thumbnail_src ?? raw._thumnail_src ?? raw.thumbnail_src ?? raw.thumnail_src
    );

    const content = cleanLegacyEditorHtml(String(raw._content ?? raw.content ?? ''));
    const contentKt = cleanLegacyEditorHtml(String(raw._content_kt ?? raw.content_kt ?? ''));

    return {
        legacyId,
        name: title,
        slug: toCleanString(raw._key ?? raw.key ?? raw.slug),
        regularPrice: wpRegularPrice,
        salePrice: wpSalePrice,
        stockStatus: toStockStatusEnum(stock, raw._kho ?? 0),
        catalogVisibility: toCatalogVisibilityEnum(published),
        featured: hot === '1',
        categoryLegacyId: categoryId,
        brandLegacyId: brandId,
        info: {
            id: legacyId,
            userId: toCleanString(raw._user_id ?? raw.user_id),
            stock,
            price: rawPrice,
            priceRegular: rawPriceRegular,
            priceSale: rawPriceSale,
            url: toCleanString(raw._url ?? raw.url),
            thumbnailSrc,
            published,
            hot,
            homeSale,
            homeSapve,
            showSize,
        },
        description: {
            title,
            title2: toCleanString(raw._title_2 ?? raw._title2 ?? raw.title_2),
            categoryId,
            brandId,
            warranty,
            status,
            gift: toCleanString(raw._gift ?? raw.gift),
            linkYt: toCleanString(raw._link_yt ?? raw.link_yt),
            content,
            contentKt,
        },
        google: {
            title: toCleanString(raw._google_title ?? raw.google_title),
            keywords: toCleanString(raw._google_keywords ?? raw.google_keywords),
            description: toCleanString(raw._google_description ?? raw.google_description),
        },
        sizes: [],
        colors: [],
        standaloneFiles: [],
    };
}

function mapLegacySizeRow(raw, productLegacyId) {
    const rawThumb =
        raw?._thumbnail_src ??
        raw?._thumnail_src ??
        raw?.thumbnail_src ??
        raw?.thumnail_src ??
        raw?.thumbnailSrc;

    return {
        name: toCleanString(raw?._name ?? raw?.name),
        id: toCleanString(raw?.id ?? raw?._id),
        productId: toCleanString(raw?._product_id ?? raw?.product_id ?? productLegacyId),
        default: normalizeBinaryFlag(raw?._default ?? raw?.default, '0'),
        kho: Math.max(0, toInt(raw?._kho ?? raw?.kho, 0)),
        price: parseLegacyRawFloat(raw?._price ?? raw?.price),
        priceRegular: parseLegacyRawFloat(
            raw?._price_regular ?? raw?.price_regular ?? raw?._regular_price ?? raw?.regular_price
        ),
        priceSale: parseLegacyRawFloat(
            raw?._price_sale ?? raw?.price_sale ?? raw?._sale_price ?? raw?.sale_price
        ),
        thumbnailSrc: resolveAbsoluteMediaUrl(rawThumb),
        tukiCode: toCleanString(raw?._tuki_code ?? raw?.tuki_code ?? raw?.tukiCode),
    };
}

function mapLegacyColorFileRow(raw, fallbackColorId = '') {
    const rawSrc =
        raw?._src ??
        raw?.src ??
        raw?._image ??
        raw?.image ??
        raw?._file ??
        raw?.file ??
        raw?.url;

    return {
        id: toCleanString(raw?.id ?? raw?._id),
        name: toCleanString(raw?._name ?? raw?.name),
        colorId: toCleanString(raw?._color_id ?? raw?.color_id ?? raw?.colorId ?? fallbackColorId),
        src: resolveAbsoluteMediaUrl(rawSrc),
        ordering: toCleanString(raw?._ordering ?? raw?.ordering, '0') || '0',
    };
}

function mapLegacyColorRow(raw, productLegacyId, filesForColor = []) {
    const colorId = toCleanString(raw?.id ?? raw?._id);
    const kho = Math.max(0, toInt(raw?._kho ?? raw?.kho, 0));

    const sortedFiles = [...filesForColor].sort(
        (a, b) => toInt(a.ordering, 0) - toInt(b.ordering, 0)
    );

    return {
        name: toCleanString(raw?._name ?? raw?.name),
        id: colorId,
        productId: toCleanString(raw?._product_id ?? raw?.product_id ?? productLegacyId),
        color: normalizeHexColor(raw?._color ?? raw?.color),
        default: normalizeBinaryFlag(raw?._default ?? raw?.default, '0'),
        stock: toStockFlag(raw?._stock ?? raw?.stock, kho),
        kho,
        tukiCode: toCleanString(raw?._tuki_code ?? raw?.tuki_code ?? raw?.tukiCode),
        price: parseLegacyRawFloat(raw?._price ?? raw?.price),
        priceRegular: parseLegacyRawFloat(
            raw?._price_regular ?? raw?.price_regular ?? raw?._regular_price ?? raw?.regular_price
        ),
        priceSale: parseLegacyRawFloat(
            raw?._price_sale ?? raw?.price_sale ?? raw?._sale_price ?? raw?.sale_price
        ),
        files: sortedFiles,
    };
}

function attachVariationsToProduct(
    product,
    { sizeRows = [], colorRows = [], fileRows = [], fileRowsByColorId = {} } = {}
) {
    const sizes = (Array.isArray(sizeRows) ? sizeRows : [])
        .map((row) => mapLegacySizeRow(row, product.legacyId))
        .filter((s) => Boolean(s.name || s.id));

    const filesByColorId = new Map();
    const standaloneFiles = [];

    if (fileRowsByColorId && typeof fileRowsByColorId === 'object') {
        for (const [cid, rows] of Object.entries(fileRowsByColorId)) {
            const cleanCid = toCleanString(cid);
            const mapped = (Array.isArray(rows) ? rows : [])
                .map((row) => mapLegacyColorFileRow(row, cleanCid))
                .filter((f) => Boolean(f.src));

            if (cleanCid && cleanCid !== '0') {
                filesByColorId.set(cleanCid, mapped);
            } else {
                standaloneFiles.push(...mapped);
            }
        }
    }

    if (Array.isArray(fileRows) && fileRows.length > 0) {
        const mappedFlat = fileRows
            .map((row) => mapLegacyColorFileRow(row))
            .filter((f) => Boolean(f.src));

        for (const file of mappedFlat) {
            if (file.colorId && file.colorId !== '0') {
                if (!filesByColorId.has(file.colorId)) {
                    filesByColorId.set(file.colorId, []);
                }
                filesByColorId.get(file.colorId).push(file);
            } else {
                standaloneFiles.push(file);
            }
        }
    }

    const matchedColorIds = new Set();
    const colors = (Array.isArray(colorRows) ? colorRows : [])
        .map((row) => {
            const cid = toCleanString(row?.id ?? row?._id);
            if (cid) matchedColorIds.add(cid);
            return mapLegacyColorRow(row, product.legacyId, filesByColorId.get(cid) || []);
        })
        .filter((c) => Boolean(c.name || c.id));

    for (const [cid, orphanFiles] of filesByColorId.entries()) {
        if (!matchedColorIds.has(cid)) {
            standaloneFiles.push(...orphanFiles);
        }
    }

    let wpRegularPrice = product.regularPrice;
    let wpSalePrice = product.salePrice;

    if (wpRegularPrice === null) {
        const defaultSize = sizes.find((s) => s.default === '1') || sizes[0] || null;
        const defaultColor = colors.find((c) => c.default === '1') || colors[0] || null;
        const fallbackSource =
            normalizePriceNumber(defaultSize?.priceRegular) || normalizePriceNumber(defaultSize?.price)
                ? defaultSize
                : defaultColor;

        if (fallbackSource) {
            wpRegularPrice =
                normalizePriceNumber(fallbackSource.priceRegular) ??
                normalizePriceNumber(fallbackSource.price);
            wpSalePrice = resolveSalePrice(wpRegularPrice, fallbackSource.priceSale);
        }
    }

    return {
        ...product,
        regularPrice: wpRegularPrice,
        salePrice: wpSalePrice,
        sizes,
        colors,
        standaloneFiles,
    };
}

function mapWpProduct(node) {
    const meta = node?.fitgearLegacyProductMeta || {};
    const info = meta.info || {};
    const desc = meta.description || {};
    const google = meta.google || {};

    const regularPrice = parseWpPriceNumber(node?.regularPrice);
    const rawSale = parseWpPriceNumber(node?.salePrice);
    const salePrice = resolveSalePrice(regularPrice, rawSale);

    const sizes = Array.isArray(meta.sizes)
        ? meta.sizes.map((s) => ({
            name: toCleanString(s?.name),
            id: toCleanString(s?.id),
            productId: toCleanString(s?.productId),
            default: normalizeBinaryFlag(s?.default, '0'),
            kho: Math.max(0, toInt(s?.kho, 0)),
            price: parseLegacyRawFloat(s?.price),
            priceRegular: parseLegacyRawFloat(s?.priceRegular),
            priceSale: parseLegacyRawFloat(s?.priceSale),
            thumbnailSrc: toCleanString(s?.thumbnailSrc),
            tukiCode: toCleanString(s?.tukiCode),
        }))
        : [];

    const colors = Array.isArray(meta.colors)
        ? meta.colors.map((c) => ({
            name: toCleanString(c?.name),
            id: toCleanString(c?.id),
            productId: toCleanString(c?.productId),
            color: normalizeHexColor(c?.color),
            default: normalizeBinaryFlag(c?.default, '0'),
            stock: normalizeBinaryFlag(c?.stock, '0'),
            kho: Math.max(0, toInt(c?.kho, 0)),
            tukiCode: toCleanString(c?.tukiCode),
            price: parseLegacyRawFloat(c?.price),
            priceRegular: parseLegacyRawFloat(c?.priceRegular),
            priceSale: parseLegacyRawFloat(c?.priceSale),
            files: Array.isArray(c?.files)
                ? c.files.map((f) => ({
                    id: toCleanString(f?.id),
                    name: toCleanString(f?.name),
                    colorId: toCleanString(f?.colorId),
                    src: toCleanString(f?.src),
                    ordering: toCleanString(f?.ordering, '0') || '0',
                }))
                : [],
        }))
        : [];

    const categoryDatabaseIds = (node?.productCategories?.nodes || [])
        .map((c) => Number(c?.databaseId))
        .filter((id) => Number.isInteger(id) && id > 0);

    const brandDatabaseIds = (node?.productBrands?.nodes || [])
        .map((b) => Number(b?.databaseId))
        .filter((id) => Number.isInteger(id) && id > 0);

    return {
        wpId: toCleanString(node?.id),
        databaseId: Number(node?.databaseId) || 0,
        name: toCleanString(node?.name),
        slug: toCleanString(node?.slug),
        productDescription: String(node?.description || ''),
        regularPrice,
        salePrice,
        stockStatus: toCleanString(node?.stockStatus),
        catalogVisibility: toCleanString(node?.catalogVisibility),
        featured: Boolean(node?.featured),
        thumbnailId: Number(node?.image?.databaseId) || 0,
        thumbnailUrl: toCleanString(node?.image?.sourceUrl),
        galleryCount: Array.isArray(node?.galleryImages?.nodes) ? node.galleryImages.nodes.length : 0,
        categoryDatabaseIds,
        brandDatabaseIds,
        info: {
            id: toCleanString(info.id),
            userId: toCleanString(info.userId),
            stock: normalizeBinaryFlag(info.stock, '0'),
            price: parseLegacyRawFloat(info.price),
            priceRegular: parseLegacyRawFloat(info.priceRegular),
            priceSale: parseLegacyRawFloat(info.priceSale),
            url: toCleanString(info.url),
            thumbnailSrc: toCleanString(info.thumbnailSrc),
            published: normalizeBinaryFlag(info.published, '1'),
            hot: normalizeBinaryFlag(info.hot, '0'),
            homeSale: normalizeBinaryFlag(info.homeSale, '0'),
            homeSapve: normalizeBinaryFlag(info.homeSapve, '0'),
            showSize: normalizeBinaryFlag(info.showSize, '0'),
        },
        description: {
            title: toCleanString(desc.title),
            title2: toCleanString(desc.title2),
            categoryId: toCleanString(desc.categoryId),
            brandId: toCleanString(desc.brandId),
            warranty: Math.max(0, toInt(desc.warranty, 0)),
            status: normalizeStatusCode(desc.status),
            gift: toCleanString(desc.gift),
            linkYt: toCleanString(desc.linkYt),
            content: String(desc.content || ''),
            contentKt: String(desc.contentKt || ''),
        },
        google: {
            title: toCleanString(google.title),
            keywords: toCleanString(google.keywords),
            description: toCleanString(google.description),
        },
        sizes,
        colors,
    };
}

function extractProductImageInputs(item) {
    const candidateUrls = [];

    if (Array.isArray(item?.colors)) {
        for (const color of item.colors) {
            if (Array.isArray(color?.files)) {
                for (const file of color.files) {
                    if (file?.src) candidateUrls.push(file.src);
                }
            }
        }
    }

    if (candidateUrls.length === 0 && Array.isArray(item?.standaloneFiles)) {
        for (const file of item.standaloneFiles) {
            if (file?.src) candidateUrls.push(file.src);
        }
    }

    if (candidateUrls.length === 0 && Array.isArray(item?.sizes)) {
        for (const size of item.sizes) {
            if (size?.thumbnailSrc) candidateUrls.push(size.thumbnailSrc);
        }
    }

    if (candidateUrls.length === 0 && item?.info?.thumbnailSrc) {
        candidateUrls.push(item.info.thumbnailSrc);
    }

    const seen = new Set();
    const images = [];

    for (const rawUrl of candidateUrls) {
        const fullUrl = resolveAbsoluteMediaUrl(rawUrl);
        if (!fullUrl || isIgnoredProductImage(fullUrl) || seen.has(fullUrl)) {
            continue;
        }
        seen.add(fullUrl);
        images.push({ src: fullUrl });
    }

    return images;
}

function stripHtmlTags(html = '') {
    return decodeHtmlEntities(
        String(html || '')
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/p>/gi, '\n')
            .replace(/<[^>]+>/g, ' ')
    )
        .replace(/\u00a0/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{2,}/g, '\n')
        .trim();
}

function parseTableAttributesFromHtml(contentKt = '') {
    const html = String(contentKt || '');
    if (!/<table\b/i.test(html)) {
        return [];
    }

    const tableMatch = html.match(/<table\b[^>]*>([\s\S]*?)<\/table>/i);
    if (!tableMatch) {
        return [];
    }

    const tableInner = tableMatch[1];
    const rowMatches = [...tableInner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
    const attrMap = new Map();

    for (const rowMatch of rowMatches) {
        const rowHtml = rowMatch[1];
        const cellMatches = [...rowHtml.matchAll(/<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)];
        if (cellMatches.length < 2) {
            continue;
        }

        const rawName = stripHtmlTags(cellMatches[0][1])
            .replace(/[:：]+$/, '')
            .replace(/\s+/g, ' ')
            .trim();
        const rawVal = stripHtmlTags(cellMatches[1][1]);

        if (!rawName || !rawVal) {
            continue;
        }

        const options = rawVal
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);

        if (options.length === 0) {
            continue;
        }

        const normKey = rawName.toLowerCase();
        if (!attrMap.has(normKey)) {
            attrMap.set(normKey, {
                name: rawName,
                options: [...new Set(options)],
                visible: true,
            });
        } else {
            const existing = attrMap.get(normKey);
            existing.options = [...new Set([...existing.options, ...options])];
        }
    }

    return Array.from(attrMap.values());
}

function buildLegacyProductMetaPayload(item, { full = true, includedGroups = null } = {}) {
    const info = item?.info || {};
    const desc = item?.description || {};
    const google = item?.google || {};

    const defaultGroups = full ? [...LIGHT_META_GROUPS, 'google'] : LIGHT_META_GROUPS;
    const allowedSet =
        includedGroups instanceof Set
            ? includedGroups
            : Array.isArray(includedGroups)
                ? new Set(includedGroups)
                : new Set(defaultGroups);

    const payload = {};

    if (allowedSet.has('info')) {
        payload.info = {
            id: toCleanString(info.id),
            userId: toCleanString(info.userId),
            stock: normalizeBinaryFlag(info.stock, '0'),
            price: info.price ?? null,
            priceRegular: info.priceRegular ?? null,
            priceSale: info.priceSale ?? null,
            url: toCleanString(info.url),
            thumbnailSrc: toCleanString(info.thumbnailSrc),
            published: normalizeBinaryFlag(info.published, '1'),
            hot: normalizeBinaryFlag(info.hot, '0'),
            homeSale: normalizeBinaryFlag(info.homeSale, '0'),
            homeSapve: normalizeBinaryFlag(info.homeSapve, '0'),
            showSize: normalizeBinaryFlag(info.showSize, '0'),
        };
    }

    if (allowedSet.has('description')) {
        const descPayload = {
            title: toCleanString(desc.title),
            title2: toCleanString(desc.title2),
            categoryId: toCleanString(desc.categoryId),
            brandId: toCleanString(desc.brandId),
            warranty: Math.max(0, toInt(desc.warranty, 0)),
            status: normalizeStatusCode(desc.status),
            gift: toCleanString(desc.gift),
            linkYt: toCleanString(desc.linkYt),
        };
        if (full) {
            descPayload.content = String(desc.content || '');
            descPayload.contentKt = String(desc.contentKt || '');
        }
        payload.description = descPayload;
    }

    if (full && allowedSet.has('google')) {
        payload.google = {
            title: toCleanString(google.title),
            keywords: toCleanString(google.keywords),
            description: toCleanString(google.description),
        };
    }

    if (allowedSet.has('sizes')) {
        payload.sizes = Array.isArray(item?.sizes)
            ? item.sizes.map((s) => ({
                name: toCleanString(s.name),
                id: toCleanString(s.id),
                productId: toCleanString(s.productId),
                default: normalizeBinaryFlag(s.default, '0'),
                kho: Math.max(0, toInt(s.kho, 0)),
                price: s.price ?? null,
                priceRegular: s.priceRegular ?? null,
                priceSale: s.priceSale ?? null,
                thumbnailSrc: toCleanString(s.thumbnailSrc),
                tukiCode: toCleanString(s.tukiCode),
            }))
            : [];
    }

    if (allowedSet.has('colors')) {
        payload.colors = Array.isArray(item?.colors)
            ? item.colors.map((c) => ({
                name: toCleanString(c.name),
                id: toCleanString(c.id),
                productId: toCleanString(c.productId),
                color: normalizeHexColor(c.color),
                default: normalizeBinaryFlag(c.default, '0'),
                stock: normalizeBinaryFlag(c.stock, '0'),
                kho: Math.max(0, toInt(c.kho, 0)),
                tukiCode: toCleanString(c.tukiCode),
                price: c.price ?? null,
                priceRegular: c.priceRegular ?? null,
                priceSale: c.priceSale ?? null,
                files: Array.isArray(c.files)
                    ? c.files.map((f) => ({
                        id: toCleanString(f.id),
                        name: toCleanString(f.name),
                        colorId: toCleanString(f.colorId),
                        src: toCleanString(f.src),
                        ordering: toCleanString(f.ordering, '0') || '0',
                    }))
                    : [],
            }))
            : [];
    }

    return Object.keys(payload).length > 0 ? payload : null;
}

function resolveChangedMetaGroups(changedFields = null) {
    if (!Array.isArray(changedFields)) {
        return new Set(LIGHT_META_GROUPS);
    }

    if (changedFields.includes('_dedup_reclassified')) {
        return new Set(LIGHT_META_GROUPS);
    }

    const groups = new Set();
    for (const rawField of changedFields) {
        const field = toCleanString(rawField);
        if (field.startsWith('info.')) {
            groups.add('info');
        } else if (
            field.startsWith('description.') &&
            field !== 'description.content' &&
            field !== 'description.contentKt'
        ) {
            groups.add('description');
        } else if (field === 'sizes') {
            groups.add('sizes');
        } else if (field === 'colors') {
            groups.add('colors');
        }
    }

    return groups;
}

function resolveTaxonomyIds(item, { categoryMap = {}, brandMap = {} } = {}) {
    const catLegacyId = toCleanString(item?.categoryLegacyId ?? item?.description?.categoryId);
    const brandLegacyId = toCleanString(item?.brandLegacyId ?? item?.description?.brandId);

    const wpCatId = catLegacyId ? Number(categoryMap[catLegacyId]) || 0 : 0;
    const wpBrandId = brandLegacyId ? Number(brandMap[brandLegacyId]) || 0 : 0;

    return {
        catLegacyId,
        brandLegacyId,
        categories: wpCatId > 0 ? [wpCatId] : [],
        brands: wpBrandId > 0 ? [wpBrandId] : [],
    };
}

async function buildCreateProductInput(
    item,
    { categoryMap = {}, brandMap = {}, dryRun = false, skipMeta = false, logger = null } = {}
) {
    const { categories, brands } = resolveTaxonomyIds(item, { categoryMap, brandMap });
    const images = extractProductImageInputs(item);
    const attributes = parseTableAttributesFromHtml(item?.description?.contentKt || '');
    const processedDescription = await rewriteDescriptionHtml(item?.description?.content || '', {
        dryRun,
        stripLegacyAnchors: true,
        logger,
    });

    const regularPriceNum = normalizePriceNumber(
        item?.regularPrice ?? item?.info?.priceRegular ?? item?.info?.price
    );
    const salePriceNum = resolveSalePrice(
        regularPriceNum,
        item?.salePrice ?? item?.info?.priceSale
    );

    const input = {
        name: item.name,
        catalogVisibility: toCatalogVisibilityEnum(item?.info?.published),
        stockStatus: toStockStatusEnum(item?.info?.stock),
        featured: item?.info?.hot === '1',
        description: processedDescription,
    };

    if (regularPriceNum !== null) {
        input.regularPrice = regularPriceNum;
    }
    if (salePriceNum !== null) {
        input.salePrice = salePriceNum;
    }
    if (categories.length > 0) {
        input.categories = categories;
    }
    if (brands.length > 0) {
        input.brands = brands;
    }
    if (images.length > 0) {
        input.images = images;
    }
    if (attributes.length > 0) {
        input.attributes = attributes;
    }
    if (!skipMeta) {
        const metaPayload = buildLegacyProductMetaPayload(item, { full: true });
        if (metaPayload) {
            input.fitgearLegacyProductMeta = metaPayload;
        }
    }

    return input;
}

async function buildUpdateProductInput(
    item,
    databaseId,
    existingWp = null,
    {
        categoryMap = {},
        brandMap = {},
        force = false,
        dryRun = false,
        skipMeta = false,
        changedFields = null,
        logger = null,
    } = {}
) {
    const numericDbId = Number(databaseId || existingWp?.databaseId) || 0;
    if (!numericDbId) {
        throw new Error(`Thiếu databaseId hợp lệ để cập nhật sản phẩm #${item?.legacyId || ''}`);
    }

    const { categories, brands } = resolveTaxonomyIds(item, { categoryMap, brandMap });

    const regularPriceNum = normalizePriceNumber(
        item?.regularPrice ?? item?.info?.priceRegular ?? item?.info?.price
    );
    const salePriceNum = resolveSalePrice(
        regularPriceNum,
        item?.salePrice ?? item?.info?.priceSale
    );

    const input = {
        id: numericDbId,
        name: item.name,
        catalogVisibility: toCatalogVisibilityEnum(item?.info?.published),
        stockStatus: toStockStatusEnum(item?.info?.stock),
        featured: item?.info?.hot === '1',
    };

    if (regularPriceNum !== null) {
        input.regularPrice = regularPriceNum;
    } else if (existingWp?.regularPrice !== null && existingWp?.regularPrice !== undefined) {
        input.regularPrice = null;
    }

    if (salePriceNum !== null) {
        input.salePrice = salePriceNum;
    } else if (existingWp?.salePrice !== null && existingWp?.salePrice !== undefined) {
        input.salePrice = null;
    }

    const shouldSendAllTaxonomy =
        force ||
        !Array.isArray(changedFields) ||
        changedFields.includes('_dedup_reclassified');

    if ((shouldSendAllTaxonomy || changedFields.includes('categories')) && categories.length > 0) {
        input.categories = categories;
    }
    if ((shouldSendAllTaxonomy || changedFields.includes('brands')) && brands.length > 0) {
        input.brands = brands;
    }

    if (force) {
        const images = extractProductImageInputs(item);
        const attributes = parseTableAttributesFromHtml(item?.description?.contentKt || '');
        input.description = await rewriteDescriptionHtml(item?.description?.content || '', {
            dryRun,
            stripLegacyAnchors: true,
            logger,
        });

        if (images.length > 0) {
            input.images = images;
        }
        if (attributes.length > 0) {
            input.attributes = attributes;
        }
    }

    if (!skipMeta) {
        const includedGroups = force ? null : resolveChangedMetaGroups(changedFields);
        const metaPayload = buildLegacyProductMetaPayload(item, {
            full: Boolean(force),
            includedGroups,
        });
        if (metaPayload) {
            input.fitgearLegacyProductMeta = metaPayload;
        }
    }

    return input;
}

module.exports = {
    LIGHT_META_GROUPS,
    normalizeBinaryFlag,
    normalizeStatusCode,
    normalizeHexColor,
    resolveAbsoluteMediaUrl,
    isIgnoredProductImage,
    parseLegacyRawFloat,
    parseWpPriceNumber,
    resolveSalePrice,
    mapLegacyProduct,
    mapLegacySizeRow,
    mapLegacyColorFileRow,
    mapLegacyColorRow,
    attachVariationsToProduct,
    mapWpProduct,
    extractProductImageInputs,
    parseTableAttributesFromHtml,
    buildLegacyProductMetaPayload,
    resolveChangedMetaGroups,
    resolveTaxonomyIds,
    buildCreateProductInput,
    buildUpdateProductInput,
};