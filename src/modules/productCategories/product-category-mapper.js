const { LEGACY_BASE_URL } = require('../../config/env');
const { toCleanString, toFlagString } = require('../../core/transform');

const CATEGORY_IMAGE_PREFIX = 'files/category';

function cleanCategoryText(value, fallback = '') {
    const normalized = String(value ?? '').replace(/\u00a0/g, ' ');
    return toCleanString(normalized, fallback);
}

function normalizeBinaryFlag(value, defaultValue = '0') {
    const raw = Array.isArray(value) ? value[0] : value;
    const str = cleanCategoryText(raw).toLowerCase();
    if (str === 'hiện' || str === 'có') {
        return '1';
    }
    return toFlagString(str, defaultValue);
}

function resolveCategoryImageUrl(rawImage) {
    const trimmed = cleanCategoryText(rawImage);
    if (!trimmed) {
        return '';
    }
    if (/^https?:\/\//i.test(trimmed)) {
        return trimmed;
    }
    if (trimmed.startsWith('//')) {
        return `https:${trimmed}`;
    }

    const cleanPath = trimmed.replace(/^\/+/, '');
    if (cleanPath.includes('/')) {
        return `${LEGACY_BASE_URL}/${cleanPath}`;
    }

    return `${LEGACY_BASE_URL}/${CATEGORY_IMAGE_PREFIX}/${cleanPath}`;
}

function mapLegacyCategoryNode(raw, { inheritedParentId = '0', depth = 0 } = {}) {
    if (!raw || typeof raw !== 'object') {
        return null;
    }

    const legacyId = cleanCategoryText(raw.id);
    if (!legacyId || legacyId === '0') {
        return null;
    }

    const name = cleanCategoryText(raw._name || raw.text);
    const slug = cleanCategoryText(raw._key);

    if (!name || !slug) {
        return null;
    }

    const rawParent = cleanCategoryText(raw._parent);
    const parentLegacyId =
        rawParent && rawParent !== legacyId
            ? rawParent
            : inheritedParentId && inheritedParentId !== legacyId
                ? inheritedParentId
                : '0';

    const published = normalizeBinaryFlag(raw._published, '1');
    const isSale = normalizeBinaryFlag(raw._is_sale, '0');
    const home = normalizeBinaryFlag(raw._home, '0');
    const ordering = cleanCategoryText(raw._ordering, '0') || '0';
    const type = cleanCategoryText(raw._type, '1') || '1';

    const imageUrl = resolveCategoryImageUrl(raw._image);
    const adsUrl = resolveCategoryImageUrl(raw._ads);
    const iconUrl = resolveCategoryImageUrl(raw._icon);
    const icon2Url = resolveCategoryImageUrl(raw._icon2);

    return {
        legacyId,
        parentLegacyId,
        depth,
        name,
        slug,
        info: {
            name,
            id: legacyId,
            key: slug,
            type,
            parent: parentLegacyId,
            published,
            isSale,
            home,
            ordering,
            image: imageUrl,
            ads: adsUrl,
            icon: iconUrl,
            icon2: icon2Url,
        },
        google: {
            title: cleanCategoryText(raw._google_title),
            keywords: cleanCategoryText(raw._google_keywords),
            description: cleanCategoryText(raw._google_description),
        },
    };
}

function mapLegacyCategoryList(payload) {
    const roots = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.rows)
            ? payload.rows
            : Array.isArray(payload?.data)
                ? payload.data
                : [];

    const items = [];
    const invalidRows = [];
    const seenIds = new Set();
    let rawNodeCount = 0;

    function walkTree(nodes, parentId = '0', depth = 0) {
        if (!Array.isArray(nodes)) {
            return;
        }

        for (const node of nodes) {
            if (!node || typeof node !== 'object') {
                continue;
            }

            const nodeId = cleanCategoryText(node.id);
            const children = Array.isArray(node.children) ? node.children : [];

            if (nodeId === '0' && !cleanCategoryText(node._name) && !cleanCategoryText(node._key)) {
                if (children.length > 0) {
                    walkTree(children, '0', depth);
                }
                continue;
            }

            rawNodeCount += 1;
            const mapped = mapLegacyCategoryNode(node, {
                inheritedParentId: parentId,
                depth,
            });

            if (mapped) {
                if (!seenIds.has(mapped.legacyId)) {
                    seenIds.add(mapped.legacyId);
                    items.push(mapped);
                }
                if (children.length > 0) {
                    walkTree(children, mapped.legacyId, depth + 1);
                }
            } else {
                invalidRows.push({
                    id: nodeId,
                    name: cleanCategoryText(node._name || node.text),
                    key: cleanCategoryText(node._key),
                });
                if (children.length > 0) {
                    walkTree(children, nodeId || parentId, depth + 1);
                }
            }
        }
    }

    walkTree(roots, '0', 0);

    return {
        items,
        rawCount: rawNodeCount,
        skippedInvalid: invalidRows.length,
        invalidRows,
    };
}

function mapWpCategory(node) {
    const meta = node?.fitgearLegacyProductCategoryMeta || {};
    const info = meta.info || {};
    const google = meta.google || {};

    return {
        wpId: cleanCategoryText(node?.id),
        databaseId: Number(node?.databaseId) || 0,
        name: cleanCategoryText(node?.name),
        slug: cleanCategoryText(node?.slug),
        parentWpId: cleanCategoryText(node?.parentId),
        parentDatabaseId: Number(node?.parentDatabaseId) || 0,
        thumbnailId: Number(node?.image?.databaseId) || 0,
        thumbnailUrl: cleanCategoryText(node?.image?.sourceUrl),
        info: {
            name: cleanCategoryText(info.name),
            id: cleanCategoryText(info.id),
            key: cleanCategoryText(info.key),
            type: cleanCategoryText(info.type, '1') || '1',
            parent: cleanCategoryText(info.parent, '0') || '0',
            published: normalizeBinaryFlag(info.published, '1'),
            isSale: normalizeBinaryFlag(info.isSale, '0'),
            home: normalizeBinaryFlag(info.home, '0'),
            ordering: cleanCategoryText(info.ordering, '0') || '0',
            image: cleanCategoryText(info.image),
            ads: cleanCategoryText(info.ads),
            icon: cleanCategoryText(info.icon),
            icon2: cleanCategoryText(info.icon2),
        },
        google: {
            title: cleanCategoryText(google.title),
            keywords: cleanCategoryText(google.keywords),
            description: cleanCategoryText(google.description),
        },
    };
}

function buildCategoryMutationInput(item, { wpId = null, existingWp = null, parentWpId = null } = {}) {
    const isUpdate = Boolean(wpId);
    const wpHasThumbnail = Boolean(Number(existingWp?.thumbnailId) > 0 || cleanCategoryText(existingWp?.thumbnailUrl));
    const wpHasMetaImage = Boolean(cleanCategoryText(existingWp?.info?.image));
    const legacyImageUrl = resolveCategoryImageUrl(item?.info?.image);
    const resolvedMetaImage = isUpdate && wpHasMetaImage ? cleanCategoryText(existingWp.info.image) : legacyImageUrl;

    const input = {
        name: item.name,
        fitgearLegacyProductCategoryMeta: {
            info: {
                name: item.info.name,
                id: item.info.id,
                key: item.info.key,
                type: item.info.type || '1',
                parent: item.info.parent || '0',
                published: item.info.published,
                isSale: item.info.isSale,
                home: item.info.home,
                ordering: item.info.ordering || '0',
                image: resolvedMetaImage,
                ads: resolveCategoryImageUrl(item.info.ads),
                icon: resolveCategoryImageUrl(item.info.icon),
                icon2: resolveCategoryImageUrl(item.info.icon2),
            },
            google: {
                title: item.google.title || '',
                keywords: item.google.keywords || '',
                description: item.google.description || '',
            },
        },
    };

    const hasLegacyParent = Boolean(item.parentLegacyId && item.parentLegacyId !== '0');
    if (hasLegacyParent && parentWpId) {
        input.parentId = parentWpId;
    } else if (isUpdate && !hasLegacyParent && Number(existingWp?.parentDatabaseId) > 0) {
        input.parentId = null;
    }

    if (!isUpdate) {
        if (legacyImageUrl) {
            input.image = { src: legacyImageUrl };
        }
    } else {
        input.id = wpId;
        if (!wpHasThumbnail && legacyImageUrl) {
            input.image = { src: legacyImageUrl };
        }
    }

    return input;
}

module.exports = {
    cleanCategoryText,
    normalizeBinaryFlag,
    resolveCategoryImageUrl,
    resolveAbsoluteImageUrl: resolveCategoryImageUrl,
    mapLegacyCategoryNode,
    mapLegacyCategoryList,
    mapWpCategory,
    buildCategoryMutationInput,
};