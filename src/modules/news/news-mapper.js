const { LEGACY_BASE_URL, WP_BASE_URL } = require('../../config/env');
const {
    toCleanString,
    toFlagString,
    decodeHtmlEntities,
    cleanLegacyEditorHtml,
    normalizeHtmlForCompare,
} = require('../../core/transform');
const {
    ensureWpMediaAsset,
    rewriteDescriptionHtml,
} = require('../../services/media-sync');

/**
 * Trích xuất map { [legacyId]: wpDatabaseId } từ nhiều cấu trúc file checkpoint có thể có.
 */
function extractCheckpointIdMap(rawCheckpoint) {
    const result = {};
    if (!rawCheckpoint || typeof rawCheckpoint !== 'object') {
        return result;
    }

    const sourceObj =
        rawCheckpoint.map && typeof rawCheckpoint.map === 'object'
            ? rawCheckpoint.map
            : rawCheckpoint.items && typeof rawCheckpoint.items === 'object'
                ? rawCheckpoint.items
                : rawCheckpoint;

    for (const [legacyId, val] of Object.entries(sourceObj)) {
        const cleanKey = String(legacyId || '').trim();
        if (!cleanKey || ['updatedAt', 'totalMapped', 'stats'].includes(cleanKey)) continue;

        if (typeof val === 'number' || typeof val === 'string') {
            const num = Number(String(val).trim());
            if (Number.isInteger(num) && num > 0) {
                result[cleanKey] = num;
            }
        } else if (val && typeof val === 'object') {
            const candidate = val.wpId ?? val.databaseId ?? val.id ?? val.postId ?? val.termId;
            const num = Number(String(candidate ?? '').trim());
            if (Number.isInteger(num) && num > 0) {
                result[cleanKey] = num;
            }
        }
    }

    return result;
}

/**
 * Chuyển đổi ngày từ hệ thống cũ (DD/MM/YYYY hoặc DD/MM/YYYY HH:mm:ss)
 * sang định dạng WPGraphQL ưu tiên: YYYY/MM/DD (e.g. "2026/12/13").
 */
function formatLegacyDateForWp(rawDate) {
    const str = toCleanString(rawDate);
    if (!str) return '';

    // Định dạng DD/MM/YYYY hoặc D/M/YYYY (kèm tùy chọn giờ:phút[:giây])
    const dmyMatch = str.match(
        /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
    );
    if (dmyMatch) {
        const day = Number(dmyMatch[1]);
        const month = Number(dmyMatch[2]);
        const year = Number(dmyMatch[3]);
        if (year >= 1970 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            const yyyy = String(year).padStart(4, '0');
            const mm = String(month).padStart(2, '0');
            const dd = String(day).padStart(2, '0');
            if (dmyMatch[4] !== undefined) {
                const hh = String(Number(dmyMatch[4])).padStart(2, '0');
                const mi = String(Number(dmyMatch[5])).padStart(2, '0');
                const ss = String(Number(dmyMatch[6] || 0)).padStart(2, '0');
                return `${yyyy}/${mm}/${dd} ${hh}:${mi}:${ss}`;
            }
            return `${yyyy}/${mm}/${dd}`;
        }
    }

    // Định dạng đã là YYYY-MM-DD hoặc YYYY/MM/DD
    const ymdMatch = str.match(
        /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/
    );
    if (ymdMatch) {
        const yyyy = ymdMatch[1];
        const mm = String(Number(ymdMatch[2])).padStart(2, '0');
        const dd = String(Number(ymdMatch[3])).padStart(2, '0');
        if (ymdMatch[4] !== undefined) {
            const hh = String(Number(ymdMatch[4])).padStart(2, '0');
            const mi = String(Number(ymdMatch[5])).padStart(2, '0');
            const ss = String(Number(ymdMatch[6] || 0)).padStart(2, '0');
            return `${yyyy}/${mm}/${dd} ${hh}:${mi}:${ss}`;
        }
        return `${yyyy}/${mm}/${dd}`;
    }

    // Unix timestamp (giây)
    if (/^\d{9,10}$/.test(str)) {
        const dateObj = new Date(Number(str) * 1000);
        if (!Number.isNaN(dateObj.getTime())) {
            const parts = new Intl.DateTimeFormat('en-CA', {
                timeZone: 'Asia/Ho_Chi_Minh',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
            }).formatToParts(dateObj);
            const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
            return `${map.year}/${map.month}/${map.day} ${map.hour}:${map.minute}:${map.second}`;
        }
    }

    return '';
}

/**
 * Chuẩn hóa chuỗi ngày (WP ISO hoặc YYYY/MM/DD) về YYYY-MM-DD để đối chiếu diff chính xác.
 */
function normalizeDateToYmd(dateStr) {
    const str = toCleanString(dateStr);
    if (!str) return '';
    const match = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (!match) return '';
    return `${match[1]}-${String(Number(match[2])).padStart(2, '0')}-${String(Number(match[3])).padStart(2, '0')}`;
}

/**
 * Tách chuỗi _google_keywords theo dấu "," hoặc ";", làm sạch và loại trùng không phân biệt hoa thường.
 */
function parseLegacyKeywordsToTagNames(rawKeywords) {
    const decoded = decodeHtmlEntities(toCleanString(rawKeywords));
    if (!decoded) return [];

    const parts = decoded.split(/[,;]+/);
    const seenLower = new Set();
    const tags = [];

    for (const part of parts) {
        const cleanTag = part.replace(/\s+/g, ' ').trim();
        if (!cleanTag) continue;
        const lowerKey = cleanTag.toLowerCase();
        if (seenLower.has(lowerKey)) continue;
        seenLower.add(lowerKey);
        tags.push(cleanTag);
    }

    return tags;
}

function normalizeLegacyMetaUrl(rawUrl) {
    const val = toCleanString(rawUrl);
    if (!val) return '';
    if (val.startsWith('//')) return `https:${val}`;
    if (val.startsWith('/')) return `${LEGACY_BASE_URL}${val}`;
    return val;
}

function stripTagsAndDecode(str) {
    return decodeHtmlEntities(
        String(str || '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
    );
}

/**
 * Dựng object fitgearLegacyNewMeta giữ nguyên dữ liệu gốc từ API cũ.
 */
function buildLegacyNewMeta(raw) {
    const legacyId = toCleanString(raw?.id);
    const publishedFlag = toFlagString(raw?._published, '0');

    return {
        info: {
            id: legacyId,
            userId: toCleanString(raw?._user_id, '0'),
            key: toCleanString(raw?._key),
            published: publishedFlag,
            createAt: toCleanString(raw?._create_at),
            updateAt: toCleanString(raw?._update_at),
            url: normalizeLegacyMetaUrl(raw?._url),
        },
        description: {
            title: toCleanString(raw?._title),
            categoryId: toCleanString(raw?._category_id),
            image: toCleanString(raw?._image),
            thumbnailSrc: normalizeLegacyMetaUrl(raw?._thumbnail_src),
            description: toCleanString(raw?._description),
            content: String(raw?._content ?? ''),
        },
        google: {
            title: toCleanString(raw?._google_title),
            keywords: toCleanString(raw?._google_keywords),
            description: toCleanString(raw?._google_description),
        },
    };
}

/**
 * Chuẩn hóa bản ghi tin tức từ web cũ thành cấu trúc trung gian phục vụ diff & build mutation input.
 */
function normalizeLegacyNewsRecord(raw, categoryIdMap = {}) {
    const legacyId = toCleanString(raw?.id);
    const legacyCategoryId = toCleanString(raw?._category_id);
    const wpCategoryId =
        legacyCategoryId && legacyCategoryId !== '0'
            ? Number(categoryIdMap[legacyCategoryId] || 0) || null
            : null;

    const publishedFlag = toFlagString(raw?._published, '0');
    const status = publishedFlag === '1' ? 'PUBLISH' : 'PRIVATE';
    const title = decodeHtmlEntities(toCleanString(raw?._title));
    const excerpt = decodeHtmlEntities(toCleanString(raw?._google_description));
    const date = formatLegacyDateForWp(raw?._create_at);
    const tagNames = parseLegacyKeywordsToTagNames(raw?._google_keywords);
    const rawContent = String(raw?._content ?? '');
    const normalizedContentForCompare = normalizeHtmlForCompare(rawContent, WP_BASE_URL);
    const fitgearLegacyNewMeta = buildLegacyNewMeta(raw);

    const rawImageField = toCleanString(raw?._image);
    const fallbackImagePath = rawImageField
        ? rawImageField.startsWith('http://') ||
        rawImageField.startsWith('https://') ||
        rawImageField.startsWith('//') ||
        rawImageField.startsWith('/')
            ? rawImageField
            : `/files/news/${rawImageField}`
        : '';
    const rawThumbnailUrl = normalizeLegacyMetaUrl(
        raw?._thumbnail_src || fallbackImagePath
    );

    return {
        legacyId,
        legacyCategoryId,
        wpCategoryId,
        missingCategoryMapping: Boolean(legacyCategoryId && legacyCategoryId !== '0' && !wpCategoryId),
        title,
        status,
        date,
        dateYmd: normalizeDateToYmd(date),
        excerpt,
        tagNames,
        rawContent,
        normalizedContentForCompare,
        rawThumbnailUrl,
        fitgearLegacyNewMeta,
    };
}

/**
 * Đối chiếu bản ghi cũ đã chuẩn hóa với Post hiện có trên WordPress.
 */
function compareNewsWithWp(normalizedLegacy, wpPost) {
    if (!wpPost) {
        return {
            action: 'create',
            reasons: ['new_post'],
            hasStructuralDiff: true,
            hasEditorialDiff: true,
        };
    }

    const structuralReasons = [];
    const editorialReasons = [];

    // 1. Trạng thái xuất bản
    const wpStatus = toCleanString(wpPost.status).toUpperCase();
    if (wpStatus !== normalizedLegacy.status) {
        structuralReasons.push(`status (${wpStatus} -> ${normalizedLegacy.status})`);
    }

    // 2. Ngày đăng bài
    const wpDateYmd = normalizeDateToYmd(wpPost.date);
    if (normalizedLegacy.dateYmd && wpDateYmd !== normalizedLegacy.dateYmd) {
        structuralReasons.push(`date (${wpDateYmd || 'empty'} -> ${normalizedLegacy.dateYmd})`);
    }

    // 3. Danh mục bài viết
    const wpCatIds = (wpPost.categories?.nodes || [])
        .map((n) => Number(n?.databaseId || 0))
        .filter((id) => id > 0)
        .sort((a, b) => a - b);
    const targetCatIds = normalizedLegacy.wpCategoryId ? [normalizedLegacy.wpCategoryId] : [];
    if (JSON.stringify(wpCatIds) !== JSON.stringify(targetCatIds)) {
        structuralReasons.push(`categories ([${wpCatIds.join(',')}] -> [${targetCatIds.join(',')}])`);
    }

    // 4. Thẻ tags từ _google_keywords
    const wpTagNames = (wpPost.tags?.nodes || [])
        .map((n) => decodeHtmlEntities(toCleanString(n?.name)).toLowerCase())
        .filter(Boolean)
        .sort();
    const targetTagNames = normalizedLegacy.tagNames
        .map((t) => t.toLowerCase())
        .sort();
    if (JSON.stringify(wpTagNames) !== JSON.stringify(targetTagNames)) {
        structuralReasons.push(`tags (${wpTagNames.length} -> ${targetTagNames.length})`);
    }

    // 5. Mô tả ngắn excerpt (_google_description)
    const wpExcerptClean = stripTagsAndDecode(wpPost.excerpt);
    const targetExcerptClean = stripTagsAndDecode(normalizedLegacy.excerpt);
    if (wpExcerptClean !== targetExcerptClean) {
        structuralReasons.push('excerpt');
    }

    // 6. Ảnh đại diện (chỉ kích hoạt cập nhật nếu bài viết trên WP chưa có featuredImage)
    const wpFeaturedImageId = Number(wpPost.featuredImage?.node?.databaseId || 0);
    if (normalizedLegacy.rawThumbnailUrl && wpFeaturedImageId <= 0) {
        structuralReasons.push('featuredImage (missing)');
    }

    // 7. Metadata kế thừa fitgearLegacyNewMeta
    const wpMeta = wpPost.fitgearLegacyNewMeta || {};
    const wpInfo = wpMeta.info || {};
    const wpDesc = wpMeta.description || {};
    const wpGoogle = wpMeta.google || {};

    const targetInfo = normalizedLegacy.fitgearLegacyNewMeta.info;
    const targetDesc = normalizedLegacy.fitgearLegacyNewMeta.description;
    const targetGoogle = normalizedLegacy.fitgearLegacyNewMeta.google;

    const metaPairs = [
        ['meta.info.id', toCleanString(wpInfo.id), targetInfo.id],
        ['meta.info.userId', toCleanString(wpInfo.userId), targetInfo.userId],
        ['meta.info.key', toCleanString(wpInfo.key), targetInfo.key],
        ['meta.info.published', toFlagString(wpInfo.published, '0'), targetInfo.published],
        ['meta.info.createAt', toCleanString(wpInfo.createAt), targetInfo.createAt],
        ['meta.info.updateAt', toCleanString(wpInfo.updateAt), targetInfo.updateAt],
        ['meta.info.url', toCleanString(wpInfo.url), targetInfo.url],
        ['meta.description.title', toCleanString(wpDesc.title), targetDesc.title],
        ['meta.description.categoryId', toCleanString(wpDesc.categoryId), targetDesc.categoryId],
        ['meta.description.image', toCleanString(wpDesc.image), targetDesc.image],
        ['meta.description.thumbnailSrc', toCleanString(wpDesc.thumbnailSrc), targetDesc.thumbnailSrc],
        ['meta.description.description', toCleanString(wpDesc.description), targetDesc.description],
        ['meta.google.title', toCleanString(wpGoogle.title), targetGoogle.title],
        ['meta.google.keywords', toCleanString(wpGoogle.keywords), targetGoogle.keywords],
        ['meta.google.description', toCleanString(wpGoogle.description), targetGoogle.description],
    ];

    for (const [fieldLabel, wpVal, targetVal] of metaPairs) {
        if (wpVal !== targetVal) {
            structuralReasons.push(fieldLabel);
        }
    }

    const wpMetaContentNorm = normalizeHtmlForCompare(wpDesc.content || '', WP_BASE_URL);
    if (wpMetaContentNorm !== normalizedLegacy.normalizedContentForCompare) {
        structuralReasons.push('meta.description.content');
    }

    // 8. Nội dung biên tập (title & content)
    const wpTitleClean = decodeHtmlEntities(toCleanString(wpPost.title));
    if (wpTitleClean !== normalizedLegacy.title) {
        editorialReasons.push('title');
    }

    const wpContentNorm = normalizeHtmlForCompare(wpPost.content || '', WP_BASE_URL);
    if (wpContentNorm !== normalizedLegacy.normalizedContentForCompare) {
        editorialReasons.push('content');
    }

    const hasStructuralDiff = structuralReasons.length > 0;
    const hasEditorialDiff = editorialReasons.length > 0;

    if (hasStructuralDiff) {
        return {
            action: 'update',
            reasons: [...structuralReasons, ...editorialReasons],
            hasStructuralDiff,
            hasEditorialDiff,
        };
    }

    if (hasEditorialDiff) {
        return {
            action: 'skipped',
            reasons: editorialReasons,
            hasStructuralDiff: false,
            hasEditorialDiff: true,
        };
    }

    return {
        action: 'unchanged',
        reasons: [],
        hasStructuralDiff: false,
        hasEditorialDiff: false,
    };
}

/**
 * Tạo payload CreatePostInput hoặc UpdatePostInput hoàn chỉnh để gửi lên WPGraphQL.
 * Quy tắc ảnh đại diện: chỉ gán khi tạo mới, khi bài trên WP chưa có ảnh đại diện, hoặc khi chạy kèm --force.
 */
async function buildPostMutationInput(
    normalizedLegacy,
    {
        wpPostId = null,
        existingWpFeaturedImageId = null,
        force = false,
        dryRun = false,
        logger = null,
    } = {}
) {
    // Upload ảnh /files/common/... trong _content lên WP Media và chuyển link nội bộ sang đường dẫn tương đối
    const processedContent = await rewriteDescriptionHtml(normalizedLegacy.rawContent, {
        dryRun,
        stripLegacyAnchors: false,
        logger,
    });

    const resolvedTitle = normalizedLegacy.title || `Tin tức #${normalizedLegacy.legacyId}`;

    const input = {
        title: resolvedTitle,
        content: processedContent || cleanLegacyEditorHtml(normalizedLegacy.rawContent),
        status: normalizedLegacy.status,
        excerpt: normalizedLegacy.excerpt,
        fitgearLegacyNewMeta: normalizedLegacy.fitgearLegacyNewMeta,
    };

    if (wpPostId) {
        input.id = String(wpPostId);
    }

    if (normalizedLegacy.date) {
        input.date = normalizedLegacy.date;
    }

    if (normalizedLegacy.wpCategoryId) {
        input.categories = {
            append: false,
            nodes: [{ id: String(normalizedLegacy.wpCategoryId) }],
        };
    }

    if (normalizedLegacy.tagNames.length > 0) {
        input.tags = {
            append: false,
            nodes: normalizedLegacy.tagNames.map((name) => ({ name })),
        };
    } else if (wpPostId) {
        input.tags = {
            append: false,
            nodes: [],
        };
    }

    const isCreating = !wpPostId;
    const hasExistingFeaturedImage = Number(existingWpFeaturedImageId || 0) > 0;
    const shouldSyncFeaturedImage =
        Boolean(normalizedLegacy.rawThumbnailUrl) &&
        (isCreating || !hasExistingFeaturedImage || Boolean(force));

    if (shouldSyncFeaturedImage) {
        if (dryRun) {
            input.image = {
                src: normalizedLegacy.rawThumbnailUrl,
                altText: resolvedTitle,
                title: resolvedTitle,
            };
        } else {
            try {
                const asset = await ensureWpMediaAsset(normalizedLegacy.rawThumbnailUrl, null, logger);
                if (asset?.wpMediaId) {
                    input.image = {
                        id: asset.wpMediaId,
                        altText: resolvedTitle,
                        title: resolvedTitle,
                    };
                }
            } catch (err) {
                if (logger) {
                    logger.warn(
                        `Bỏ qua ảnh đại diện bài viết ID=${normalizedLegacy.legacyId} (${normalizedLegacy.rawThumbnailUrl}): ${err.message}`
                    );
                }
            }
        }
    }

    return input;
}

module.exports = {
    extractCheckpointIdMap,
    formatLegacyDateForWp,
    normalizeDateToYmd,
    parseLegacyKeywordsToTagNames,
    buildLegacyNewMeta,
    normalizeLegacyNewsRecord,
    compareNewsWithWp,
    buildPostMutationInput,
};