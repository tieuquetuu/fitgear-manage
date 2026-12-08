const {
    toCleanString,
    toFlagString,
    cleanLegacyEditorHtml,
} = require('../../core/transform');

function normalizeLegacyNews(raw, { wpCategoryId = null } = {}) {
    const legacyId = toCleanString(raw.id);
    const title = toCleanString(raw._title ?? raw.title ?? raw._name);
    if (!title) {
        throw new Error(`News ID=${legacyId || 'unknown'} thiếu tiêu đề (_title)`);
    }

    return {
        legacyId,
        title,
        slug: toCleanString(raw._key ?? raw.key ?? raw.slug),
        categoryId: toCleanString(raw._category_id ?? raw.category_id),
        wpCategoryId: wpCategoryId ? Number(wpCategoryId) : null,
        published: toFlagString(raw._published ?? raw.published, '1'),
        status: toFlagString(raw._published ?? raw.published, '1') === '1' ? 'PUBLISH' : 'DRAFT',
        summary: cleanLegacyEditorHtml(String(raw._summary ?? raw._description ?? '')),
        content: cleanLegacyEditorHtml(String(raw._content ?? raw.content ?? '')),
        thumbnailSrc: toCleanString(raw._thumbnail_src ?? raw._image ?? raw.image),
        createdAt: toCleanString(raw._created ?? raw._date ?? raw.created_at),
        google: {
            title: toCleanString(raw._google_title ?? raw.google_title ?? title),
            keywords: toCleanString(raw._google_keywords ?? raw.google_keywords),
            description: toCleanString(raw._google_description ?? raw.google_description),
        },
    };
}

function buildNewsGraphQLInput(
    normalized,
    {
        mode = 'create',
        wpId = null,
        rewrittenContent = null,
    } = {}
) {
    // TODO: Bổ sung custom meta ACF của Post (nếu plugin WPGraphQL đăng ký cho bài viết)
    const input = {
        title: normalized.title,
        content: rewrittenContent !== null ? rewrittenContent : normalized.content,
        excerpt: normalized.summary,
        status: normalized.status,
    };

    if (mode === 'update') {
        const numericWpId = Number(wpId);
        if (!Number.isInteger(numericWpId) || numericWpId <= 0) {
            throw new Error(`Thiếu wpId hợp lệ khi update Post LegacyID=${normalized.legacyId}`);
        }
        input.id = String(numericWpId);
    } else if (normalized.slug) {
        input.slug = normalized.slug;
    }

    if (normalized.wpCategoryId && Number(normalized.wpCategoryId) > 0) {
        input.categories = {
            append: false,
            nodes: [{ id: String(normalized.wpCategoryId) }],
        };
    }

    return input;
}

module.exports = {
    normalizeLegacyNews,
    buildNewsGraphQLInput,
};
