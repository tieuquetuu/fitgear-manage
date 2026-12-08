const transform = require('../../core/transform');

function cleanStr(value) {
    if (typeof transform?.cleanStr === 'function') {
        return transform.cleanStr(value);
    }
    if (typeof transform?.normalizeText === 'function') {
        return String(transform.normalizeText(value) ?? '').trim();
    }
    return String(value ?? '').trim();
}

function normalizeBinaryFlag(value) {
    const raw = Array.isArray(value) ? value[0] : value;
    const str = cleanStr(raw).toLowerCase();
    if (str === '1' || str === 'true' || str === 'hiện' || str === 'có') {
        return '1';
    }
    return '0';
}

function mapLegacyBrand(raw) {
    const legacyId = cleanStr(raw?.id);
    const name = cleanStr(raw?._name);
    const slug = cleanStr(raw?._key);

    if (!legacyId || !name || !slug) {
        return null;
    }

    const published = normalizeBinaryFlag(raw?._published);
    const isSale = normalizeBinaryFlag(raw?._is_sale);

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
            image: cleanStr(raw?._image),
            link: cleanStr(raw?._link),
            parent: cleanStr(raw?._parent) || '0',
        },
        google: {
            title: cleanStr(raw?._google_title),
            keywords: cleanStr(raw?._google_keywords),
            description: cleanStr(raw?._google_description),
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

    return rows.map(mapLegacyBrand).filter(Boolean);
}

function mapWpBrand(node) {
    const meta = node?.fitgearLegacyProductBrandMeta || {};
    const info = meta.info || {};
    const google = meta.google || {};

    return {
        wpId: cleanStr(node?.id),
        databaseId: Number(node?.databaseId) || 0,
        name: cleanStr(node?.name),
        slug: cleanStr(node?.slug),
        info: {
            name: cleanStr(info.name),
            id: cleanStr(info.id),
            key: cleanStr(info.key),
            published: normalizeBinaryFlag(info.published),
            isSale: normalizeBinaryFlag(info.isSale),
            image: cleanStr(info.image),
            link: cleanStr(info.link),
            parent: cleanStr(info.parent) || '0',
        },
        google: {
            title: cleanStr(google.title),
            keywords: cleanStr(google.keywords),
            description: cleanStr(google.description),
        },
    };
}

function buildBrandMutationInput(item, wpId = null, existingWp = null) {
    const isUpdate = Boolean(wpId);
    const wpHasImage = Boolean(cleanStr(existingWp?.info?.image));
    const resolvedInfoImage = isUpdate && wpHasImage
        ? cleanStr(existingWp.info.image)
        : cleanStr(item.info.image);

    const input = {
        name: item.name,
        fitgearLegacyProductBrandMeta: {
            info: {
                name: item.info.name,
                id: item.info.id,
                key: item.info.key,
                published: item.info.published,
                isSale: item.info.isSale,
                image: resolvedInfoImage,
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
        input.image = item.info.image || '';
    } else {
        input.id = wpId;
        // Chỉ gửi trường image (tải/gắn thumbnail_id) nếu thương hiệu trên WP chưa có ảnh
        if (!wpHasImage && item.info.image) {
            input.image = item.info.image;
        }
    }

    return input;
}

module.exports = {
    normalizeBinaryFlag,
    mapLegacyBrand,
    mapLegacyBrandList,
    mapWpBrand,
    buildBrandMutationInput,
};