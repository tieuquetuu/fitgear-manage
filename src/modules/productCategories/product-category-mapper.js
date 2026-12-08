const { LEGACY_BASE_URL } = require('../../config/env');
const { toCleanString, toFlagString } = require('../../core/transform');

const LEGACY_CATEGORY_FILE_BASE = `${LEGACY_BASE_URL}/files/category`;

function resolveCategoryFileUrl(rawFile) {
    const file = toCleanString(rawFile);
    if (!file || file === '0' || file.toLowerCase() === 'null') {
        return undefined;
    }
    if (/^https?:\/\//i.test(file)) {
        return file;
    }
    return `${LEGACY_CATEGORY_FILE_BASE}/${file.replace(/^\/+/, '')}`;
}

function flattenCategoryTree(nodes = []) {
    if (!Array.isArray(nodes)) return [];
    const hasNestedChildren = nodes.some((n) => Array.isArray(n?.children) && n.children.length > 0);
    if (!hasNestedChildren) {
        return nodes.map((raw) => ({
            raw,
            depth: toCleanString(raw._parent ?? raw.parent, '0') === '0' ? 0 : 1,
            parentLegacyId: toCleanString(raw._parent ?? raw.parent, '0') || '0',
        }));
    }

    const flatList = [];
    const queue = nodes.map((node) => ({
        node,
        depth: 0,
        parentLegacyId: toCleanString(node._parent ?? node.parent, '0') || '0',
    }));

    while (queue.length > 0) {
        const { node, depth, parentLegacyId } = queue.shift();
        if (!node || typeof node !== 'object') continue;

        const currentId = toCleanString(node.id);
        const rawParent = toCleanString(node._parent ?? node.parent);
        const effectiveParentId = rawParent && rawParent !== '0' ? rawParent : parentLegacyId;

        flatList.push({
            raw: node,
            depth,
            parentLegacyId: effectiveParentId || '0',
        });

        if (Array.isArray(node.children) && node.children.length > 0) {
            for (const child of node.children) {
                queue.push({
                    node: child,
                    depth: depth + 1,
                    parentLegacyId: currentId || '0',
                });
            }
        }
    }

    return flatList;
}

function normalizeLegacyProductCategory(raw, { wpParentId = null } = {}) {
    const legacyId = toCleanString(raw.id);
    const name = toCleanString(raw._name ?? raw.name ?? raw.text);
    if (!name) {
        throw new Error(`ProductCategory ID=${legacyId || 'unknown'} thiếu trường _name`);
    }

    const imageUrl = resolveCategoryFileUrl(raw._image ?? raw.image) || '';
    const adsUrl = resolveCategoryFileUrl(raw._ads ?? raw.ads) || '';
    const iconUrl = resolveCategoryFileUrl(raw._icon ?? raw.icon) || '';
    const icon2Url = resolveCategoryFileUrl(raw._icon2 ?? raw.icon2) || '';

    return {
        legacyId,
        name,
        slug: toCleanString(raw._key ?? raw.key ?? raw.slug),
        type: toCleanString(raw._type ?? raw.type, '1'),
        parentLegacyId: toCleanString(raw._parent ?? raw.parent, '0') || '0',
        wpParentId: wpParentId ? Number(wpParentId) : null,
        published: toFlagString(raw._published ?? raw.published, '1'),
        isSale: toFlagString(raw._is_sale ?? raw.is_sale ?? raw.isSale, '0'),
        home: toFlagString(raw._home ?? raw.home, '0'),
        ordering: toCleanString(raw._ordering ?? raw.ordering, '0'),
        image: imageUrl,
        ads: adsUrl,
        icon: iconUrl,
        icon2: icon2Url,
        google: {
            title: toCleanString(raw._google_title ?? raw.google_title),
            keywords: toCleanString(raw._google_keywords ?? raw.google_keywords),
            description: toCleanString(raw._google_description ?? raw.google_description),
        },
    };
}

function buildProductCategoryGraphQLInput(normalized, { mode = 'create', wpId = null } = {}) {
    const input = {
        name: normalized.name,
        fitgearLegacyProductCategoryMeta: {
            info: {
                id: normalized.legacyId,
                name: normalized.name,
                key: normalized.slug,
                type: normalized.type,
                parent: normalized.parentLegacyId,
                published: normalized.published,
                isSale: normalized.isSale,
                home: normalized.home,
                ordering: normalized.ordering,
                image: normalized.image,
                ads: normalized.ads,
                icon: normalized.icon,
                icon2: normalized.icon2,
            },
            google: normalized.google,
        },
    };

    if (mode === 'update') {
        const numericWpId = Number(wpId);
        if (!Number.isInteger(numericWpId) || numericWpId <= 0) {
            throw new Error(`Thiếu wpId hợp lệ khi update ProductCategory LegacyID=${normalized.legacyId}`);
        }
        input.id = String(numericWpId);
    } else if (normalized.slug) {
        input.slug = normalized.slug;
    }

    if (normalized.wpParentId && Number(normalized.wpParentId) > 0) {
        input.parentId = Number(normalized.wpParentId);
    }

    if (normalized.image) {
        input.image = normalized.image;
    }

    return input;
}

module.exports = {
    resolveCategoryFileUrl,
    flattenCategoryTree,
    normalizeLegacyProductCategory,
    buildProductCategoryGraphQLInput,
};
