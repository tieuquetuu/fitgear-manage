const { LEGACY_BASE_URL } = require('../../config/env');
const { toCleanString, toFlagString } = require('../../core/transform');

const LEGACY_CATEGORY_MEDIA_PREFIX = '/files/category';

const INFO_FIELDS = [
    'name',
    'id',
    'key',
    'oldKey',
    'oldKeyRoot',
    'type',
    'parent',
    'ordering',
    'published',
    'isSale',
    'home',
    'image',
    'banner',
    'link',
    'icon',
    'icon2',
    'ads',
];

const GOOGLE_FIELDS = [
    'title',
    'keywords',
    'description',
];

const MEDIA_URL_FIELDS = [
    'image',
    'banner',
    'icon',
    'icon2',
    'ads',
];

function pickFirstNonEmpty(obj, keys = []) {
    if (!obj || typeof obj !== 'object') return '';
    for (const k of keys) {
        const val = toCleanString(obj[k]);
        if (val !== '') return val;
    }
    return '';
}

function isRootParentId(parentId) {
    const clean = toCleanString(parentId);
    return !clean || clean === '0' || clean.toLowerCase() === 'null' || clean.toLowerCase() === 'undefined';
}

function normalizeTextArea(val) {
    return toCleanString(val).replace(/\r\n/g, '\n');
}

function normalizeLegacySlug(rawSlug) {
    const clean = toCleanString(rawSlug).toLowerCase();
    if (!clean) return '';
    return clean
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
}

/**
 * Chuẩn hóa URL để tải ảnh gốc từ hệ thống cũ (chỉ dùng cho bước upload lên WP Media).
 * Các tên file tương đối (VD: "hang-thanh-ly-ehtum37p.jpg") được trỏ về `${LEGACY_BASE_URL}/files/category/...`.
 * Không làm thay đổi dữ liệu gốc lưu vào fitgearLegacyNewCategoryMeta.
 */
function resolveDownloadableLegacyUrl(rawUrl) {
    const clean = toCleanString(rawUrl);
    if (!clean) return '';
    if (/^(#|mailto:|tel:|javascript:|data:)/i.test(clean)) return '';
    if (/^https?:\/\//i.test(clean)) return clean;
    if (clean.startsWith('//')) return `https:${clean}`;
    if (clean.startsWith('/')) return `${LEGACY_BASE_URL}${clean}`;

    const relativePath = clean.replace(/^\.\/+/, '');
    if (relativePath.startsWith('files/category/')) {
        return `${LEGACY_BASE_URL}/${relativePath}`;
    }

    return `${LEGACY_BASE_URL}${LEGACY_CATEGORY_MEDIA_PREFIX}/${relativePath}`;
}

/**
 * Trích xuất danh sách các URL ảnh hợp lệ từ nhóm info để đồng bộ sang WP Media.
 */
function collectCategoryMediaUrls(mappedItem) {
    const info = mappedItem?.meta?.info || {};
    const assets = [];
    const seen = new Set();

    for (const field of MEDIA_URL_FIELDS) {
        const rawUrl = toCleanString(info[field]);
        if (!rawUrl) continue;

        const downloadUrl = resolveDownloadableLegacyUrl(rawUrl);
        if (!downloadUrl || seen.has(downloadUrl)) continue;

        seen.add(downloadUrl);
        assets.push({
            field,
            rawUrl,
            downloadUrl,
        });
    }

    return assets;
}

/**
 * Làm phẳng dữ liệu từ API /category/getNewsTypeRoot (hỗ trợ cả mảng phẳng lẫn cây có children).
 */
function flattenLegacyCategories(rawResponse) {
    const rootList = Array.isArray(rawResponse)
        ? rawResponse
        : Array.isArray(rawResponse?.rows)
            ? rawResponse.rows
            : Array.isArray(rawResponse?.data)
                ? rawResponse.data
                : Array.isArray(rawResponse?.items)
                    ? rawResponse.items
                    : Array.isArray(rawResponse?.list)
                        ? rawResponse.list
                        : [];

    const flatList = [];
    const seenIds = new Set();

    function walk(nodes, inheritedParentId = '') {
        if (!Array.isArray(nodes)) return;

        for (const node of nodes) {
            if (!node || typeof node !== 'object') continue;

            const legacyId = pickFirstNonEmpty(node, ['id', '_id', '_old_id', 'category_id', 'cat_id']);
            if (!legacyId) continue;

            const explicitParent = pickFirstNonEmpty(node, ['_parent', 'parent', 'parent_id', 'parentId', 'pid']);
            const resolvedParent = !isRootParentId(explicitParent)
                ? explicitParent
                : !isRootParentId(inheritedParentId)
                    ? inheritedParentId
                    : explicitParent || '0';

            if (!seenIds.has(legacyId)) {
                seenIds.add(legacyId);
                flatList.push({
                    ...node,
                    id: legacyId,
                    _parent: resolvedParent,
                });
            }

            if (Array.isArray(node.children) && node.children.length > 0) {
                walk(node.children, legacyId);
            }
        }
    }

    walk(rootList, '');
    return flatList;
}

/**
 * Ánh xạ 1 bản ghi thô từ /category/getNewsTypeRoot sang cấu trúc chuẩn của module.
 * Toàn bộ giá trị gốc trong fitgearLegacyNewCategoryMeta được giữ nguyên.
 */
function mapLegacyCategoryItem(raw) {
    const legacyId = pickFirstNonEmpty(raw, ['id', '_id', '_old_id', 'category_id', 'cat_id']);
    if (!legacyId) {
        throw new Error('Bản ghi danh mục tin tức cũ thiếu trường id.');
    }

    const rawName = pickFirstNonEmpty(raw, [
        '_name',
        'name',
        'text',
        'title',
        'category_name',
        'cat_name',
        'label',
    ]);

    if (!rawName) {
        const availableKeys = Object.keys(raw || {}).join(', ') || '(empty)';
        throw new Error(
            `Bản ghi danh mục tin tức ID=${legacyId} không có trường tên hợp lệ (_name/name). Các key nhận được từ API: [${availableKeys}]`
        );
    }

    const rawKey = pickFirstNonEmpty(raw, ['_key', 'key', 'slug', 'alias', 'url_key']);
    const description = pickFirstNonEmpty(raw, ['_description', 'description', 'desc', 'summary']);
    const rawParent = pickFirstNonEmpty(raw, ['_parent', 'parent', 'parent_id', 'parentId', 'pid']);
    const parentLegacyId = isRootParentId(rawParent) ? '' : rawParent;

    const info = {
        name: rawName,
        id: legacyId,
        key: rawKey,
        oldKey: toCleanString(raw._old_key ?? raw.old_key ?? raw.oldKey),
        oldKeyRoot: toCleanString(raw._old_key_root ?? raw.old_key_root ?? raw.oldKeyRoot),
        type: toCleanString(raw._type ?? raw.type),
        parent: rawParent,
        ordering: pickFirstNonEmpty(raw, ['_ordering', 'ordering', 'order', 'sort', 'position']),
        published: toFlagString(raw._published ?? raw.published ?? raw.status ?? raw.active, '0'),
        isSale: toFlagString(raw._is_sale ?? raw.is_sale ?? raw.isSale, '0'),
        home: toFlagString(raw._home ?? raw.home ?? raw.is_home ?? raw.isHome, '0'),
        image: toCleanString(raw._image ?? raw.image),
        banner: toCleanString(raw._banner ?? raw.banner),
        link: toCleanString(raw._link ?? raw.link),
        icon: toCleanString(raw._icon ?? raw.icon),
        icon2: toCleanString(raw._icon2 ?? raw.icon2),
        ads: toCleanString(raw._ads ?? raw.ads),
    };

    const google = {
        title: toCleanString(raw._google_title ?? raw.google_title ?? raw.googleTitle ?? raw.meta_title),
        keywords: normalizeTextArea(
            raw._google_keywords ?? raw.google_keywords ?? raw.googleKeywords ?? raw.meta_keywords
        ),
        description: normalizeTextArea(
            raw._google_description ?? raw.google_description ?? raw.googleDescription ?? raw.meta_description
        ),
    };

    return {
        legacyId,
        parentLegacyId,
        isRoot: parentLegacyId === '',
        wpCore: {
            name: rawName,
            slug: rawKey,
            description,
        },
        meta: {
            info,
            google,
        },
    };
}

/**
 * Chuẩn hóa node Category trả về từ WPGraphQL sang cùng cấu trúc để so sánh diff.
 */
function mapWpCategoryNode(node) {
    const rawMeta = node?.fitgearLegacyNewCategoryMeta || {};
    const rawInfo = rawMeta.info || {};
    const rawGoogle = rawMeta.google || {};

    const legacyId = toCleanString(rawInfo.id);
    const rawParent = toCleanString(rawInfo.parent);

    const info = {
        name: toCleanString(rawInfo.name),
        id: legacyId,
        key: toCleanString(rawInfo.key),
        oldKey: toCleanString(rawInfo.oldKey),
        oldKeyRoot: toCleanString(rawInfo.oldKeyRoot),
        type: toCleanString(rawInfo.type),
        parent: rawParent,
        ordering: toCleanString(rawInfo.ordering),
        published: rawInfo.published === '' || rawInfo.published === null || rawInfo.published === undefined
            ? '0'
            : toFlagString(rawInfo.published, '0'),
        isSale: rawInfo.isSale === '' || rawInfo.isSale === null || rawInfo.isSale === undefined
            ? '0'
            : toFlagString(rawInfo.isSale, '0'),
        home: rawInfo.home === '' || rawInfo.home === null || rawInfo.home === undefined
            ? '0'
            : toFlagString(rawInfo.home, '0'),
        image: toCleanString(rawInfo.image),
        banner: toCleanString(rawInfo.banner),
        link: toCleanString(rawInfo.link),
        icon: toCleanString(rawInfo.icon),
        icon2: toCleanString(rawInfo.icon2),
        ads: toCleanString(rawInfo.ads),
    };

    const google = {
        title: toCleanString(rawGoogle.title),
        keywords: normalizeTextArea(rawGoogle.keywords),
        description: normalizeTextArea(rawGoogle.description),
    };

    return {
        id: toCleanString(node?.id),
        databaseId: Number(node?.databaseId || 0),
        legacyId,
        parentLegacyId: isRootParentId(rawParent) ? '' : rawParent,
        wpCore: {
            name: toCleanString(node?.name),
            slug: toCleanString(node?.slug),
            description: toCleanString(node?.description),
            parentDatabaseId: Number(node?.parentDatabaseId || 0),
        },
        meta: {
            info,
            google,
        },
    };
}

/**
 * Tạo input payload cho mutation createCategory / updateCategory.
 */
function buildCategoryMutationInput(
    mappedItem,
    {
        parentDatabaseId = null,
        isUpdate = false,
        wpGlobalId = '',
        currentWpParentDatabaseId = 0,
        clientMutationId = '',
    } = {}
) {
    const input = {
        name: mappedItem.wpCore.name,
        fitgearLegacyNewCategoryMeta: {
            info: { ...mappedItem.meta.info },
            google: { ...mappedItem.meta.google },
        },
    };

    if (clientMutationId) {
        input.clientMutationId = clientMutationId;
    }

    if (mappedItem.wpCore.slug) {
        input.slug = mappedItem.wpCore.slug;
    }

    if (mappedItem.wpCore.description) {
        input.description = mappedItem.wpCore.description;
    } else if (isUpdate) {
        input.description = '';
    }

    if (isUpdate) {
        if (!wpGlobalId) {
            throw new Error(`Thiếu WP Global ID để cập nhật danh mục legacyId=${mappedItem.legacyId}`);
        }
        input.id = wpGlobalId;

        if (Number.isInteger(parentDatabaseId) && parentDatabaseId > 0) {
            input.parentDatabaseId = parentDatabaseId;
        } else if (currentWpParentDatabaseId > 0) {
            input.parentDatabaseId = 0;
        }
    } else if (Number.isInteger(parentDatabaseId) && parentDatabaseId > 0) {
        input.parentDatabaseId = parentDatabaseId;
    }

    return input;
}

module.exports = {
    LEGACY_CATEGORY_MEDIA_PREFIX,
    INFO_FIELDS,
    GOOGLE_FIELDS,
    MEDIA_URL_FIELDS,
    pickFirstNonEmpty,
    isRootParentId,
    normalizeTextArea,
    normalizeLegacySlug,
    resolveDownloadableLegacyUrl,
    collectCategoryMediaUrls,
    flattenLegacyCategories,
    mapLegacyCategoryItem,
    mapWpCategoryNode,
    buildCategoryMutationInput,
};