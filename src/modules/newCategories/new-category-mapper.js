const { toCleanString, toFlagString } = require('../../core/transform');

function normalizeLegacyNewCategory(raw, { wpParentId = null } = {}) {
    const legacyId = toCleanString(raw.id);
    const name = toCleanString(raw._name ?? raw.name ?? raw._title ?? raw.title);
    if (!name) {
        throw new Error(`NewCategory ID=${legacyId || 'unknown'} thiếu tên danh mục`);
    }

    return {
        legacyId,
        name,
        slug: toCleanString(raw._key ?? raw.key ?? raw.slug),
        parentLegacyId: toCleanString(raw._parent ?? raw.parent, '0') || '0',
        wpParentId: wpParentId ? Number(wpParentId) : null,
        published: toFlagString(raw._published ?? raw.published, '1'),
        ordering: toCleanString(raw._ordering ?? raw.ordering, '0'),
        google: {
            title: toCleanString(raw._google_title ?? raw.google_title ?? name),
            keywords: toCleanString(raw._google_keywords ?? raw.google_keywords),
            description: toCleanString(raw._google_description ?? raw.google_description),
        },
    };
}

function buildNewCategoryGraphQLInput(normalized, { mode = 'create', wpId = null } = {}) {
    // TODO: Bổ sung trường ACF custom meta của WP Category nếu có (ví dụ: fitgearLegacyCategoryMeta)
    const input = {
        name: normalized.name,
        description: normalized.google.description || '',
    };

    if (mode === 'update') {
        const numericWpId = Number(wpId);
        if (!Number.isInteger(numericWpId) || numericWpId <= 0) {
            throw new Error(`Thiếu wpId hợp lệ khi update Category LegacyID=${normalized.legacyId}`);
        }
        input.id = String(numericWpId);
    } else if (normalized.slug) {
        input.slug = normalized.slug;
    }

    if (normalized.wpParentId && Number(normalized.wpParentId) > 0) {
        input.parentId = Number(normalized.wpParentId);
    }

    return input;
}

module.exports = {
    normalizeLegacyNewCategory,
    buildNewCategoryGraphQLInput,
};
