const { LEGACY_BASE_URL } = require('../../config/env');
const { toCleanString, toFlagString } = require('../../core/transform');

function normalizeBinaryFlag(value) {
    const raw = Array.isArray(value) ? value[0] : value;
    const str = toCleanString(raw).toLowerCase();
    if (str === 'hiện' || str === 'có') {
        return '1';
    }
    return toFlagString(str, '0');
}

function resolveAbsoluteImageUrl(rawImage) {
    const trimmed = toCleanString(rawImage);
    if (!trimmed) {
        return '';
    }
    if (/^https?:\/\//i.test(trimmed)) {
        return trimmed;
    }
    if (trimmed.startsWith('//')) {
        return `https:${trimmed}`;
    }
    return `${LEGACY_BASE_URL}/${trimmed.replace(/^\/+/, '')}`;
}

function mapLegacyBrand(raw) {
    if (!raw || typeof raw !== 'object') {
        return null;
    }

    const legacyId = toCleanString(raw.id);
    const name = toCleanString(raw._name);
    const slug = toCleanString(raw._key);

    if (!legacyId || !name || !slug) {
        return null;
    }

    const published = normalizeBinaryFlag(raw._published);
    const isSale = normalizeBinaryFlag(raw._is_sale);
    const legacyImage = toCleanString(raw._image);

    return {
        legacyId,
        name,
        slug,
        info: {
            name,
            id: legacyId,
            key: slug,
            published,
            isSale,
            image: legacyImage,
            link: toCleanString(raw._link),
            parent: toCleanString(raw._parent, '0') || '0',
        },
        google: {
            title: toCleanString(raw._google_title),
            keywords: toCleanString(raw._google_keywords),
            description: toCleanString(raw._google_description),
        },
    };
}

function mapLegacyBrandList(payload) {
    const rows = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.rows)
            ? payload.rows
            : Array.isArray(payload?.data)
                ? payload.data
                : [];

    const items = [];
    const invalidRows = [];

    for (const row of rows) {
        const mapped = mapLegacyBrand(row);
        if (mapped) {
            items.push(mapped);
        } else {
            invalidRows.push({
                id: toCleanString(row?.id),
                name: toCleanString(row?._name),
                key: toCleanString(row?._key),
            });
        }
    }

    return {
        items,
        rawCount: rows.length,
        skippedInvalid: invalidRows.length,
        invalidRows,
    };
}

function mapWpBrand(node) {
    const meta = node?.fitgearLegacyProductBrandMeta || {};
    const info = meta.info || {};
    const google = meta.google || {};

    return {
        wpId: toCleanString(node?.id),
        databaseId: Number(node?.databaseId) || 0,
        name: toCleanString(node?.name),
        slug: toCleanString(node?.slug),
        thumbnailId: Number(node?.image?.databaseId) || 0,
        thumbnailUrl: toCleanString(node?.image?.sourceUrl),
        info: {
            name: toCleanString(info.name),
            id: toCleanString(info.id),
            key: toCleanString(info.key),
            published: normalizeBinaryFlag(info.published),
            isSale: normalizeBinaryFlag(info.isSale),
            image: toCleanString(info.image),
            link: toCleanString(info.link),
            parent: toCleanString(info.parent, '0') || '0',
        },
        google: {
            title: toCleanString(google.title),
            keywords: toCleanString(google.keywords),
            description: toCleanString(google.description),
        },
    };
}

function buildBrandMutationInput(item, wpId = null, existingWp = null) {
    const isUpdate = Boolean(wpId);
    const wpHasThumbnail = Boolean(Number(existingWp?.thumbnailId) > 0 || toCleanString(existingWp?.thumbnailUrl));
    const wpHasMetaImage = Boolean(toCleanString(existingWp?.info?.image));
    const legacyImage = toCleanString(item?.info?.image);
    const resolvedMetaImage = isUpdate && wpHasMetaImage ? toCleanString(existingWp.info.image) : legacyImage;
    const uploadImageSrc = resolveAbsoluteImageUrl(legacyImage);

    const input = {
        name: item.name,
        fitgearLegacyProductBrandMeta: {
            info: {
                name: item.info.name,
                id: item.info.id,
                key: item.info.key,
                published: item.info.published,
                isSale: item.info.isSale,
                image: resolvedMetaImage,
                link: item.info.link || '',
                parent: item.info.parent || '0',
            },
            google: {
                title: item.google.title || '',
                keywords: item.google.keywords || '',
                description: item.google.description || '',
            },
        },
    };

    if (!isUpdate) {
        input.slug = item.slug;
        if (uploadImageSrc) {
            input.image = { src: uploadImageSrc };
        }
    } else {
        input.id = wpId;
        if (!wpHasThumbnail && uploadImageSrc) {
            input.image = { src: uploadImageSrc };
        }
    }

    return input;
}

module.exports = {
    normalizeBinaryFlag,
    resolveAbsoluteImageUrl,
    mapLegacyBrand,
    mapLegacyBrandList,
    mapWpBrand,
    buildBrandMutationInput,
};