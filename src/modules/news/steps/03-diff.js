const {
    SHARED_FILES,
    getModulePaths,
} = require('../../../config/env');
const {
    readJsonSafe,
    writeJsonAtomic,
    toCleanString,
    formatDuration,
} = require('../../../core/transform');
const { lookupWpNewsCategoryIdByLegacyId } = require('../news-client');
const {
    extractCheckpointIdMap,
    normalizeLegacyNewsRecord,
    compareNewsWithWp,
} = require('../news-mapper');

async function step03Diff(opts = {}, logger = null) {
    const startTime = Date.now();
    const paths = getModulePaths('news');

    if (logger) {
        logger.step(3, 'Đối chiếu dữ liệu tin tức cũ với WordPress CMS (Diff)');
    }

    const legacyData = readJsonSafe(paths.legacyRawFile, null);
    if (!legacyData || !Array.isArray(legacyData.items)) {
        throw new Error('Chưa có dữ liệu data/news/legacy-news.json. Hãy chạy bước 1 (--step=fetch) trước.');
    }

    const wpData = readJsonSafe(paths.wpRawFile, { items: [] });
    const wpItems = Array.isArray(wpData?.items) ? wpData.items : [];

    // Nạp ánh xạ danh mục bài viết từ checkpoint newCategories
    const rawCatCheckpoint = readJsonSafe(SHARED_FILES.NEW_CATEGORIES_CHECKPOINT, {});
    const categoryIdMap = extractCheckpointIdMap(rawCatCheckpoint);

    if (logger) {
        logger.info(`Đã nạp ${Object.keys(categoryIdMap).length} ánh xạ danh mục tin tức từ newCategories-checkpoint.json`);
    }

    // Lập chỉ mục bài viết trên WP theo legacyId (fg_info_id)
    const wpByLegacyId = new Map();
    for (const post of wpItems) {
        const legacyId = toCleanString(post?.fitgearLegacyNewMeta?.info?.id);
        if (legacyId) {
            wpByLegacyId.set(legacyId, post);
        }
    }

    // Lọc danh sách đầu vào theo --id và --limit nếu có
    let sourceItems = legacyData.items;
    if (opts.onlyId) {
        sourceItems = sourceItems.filter((item) => toCleanString(item?.id) === opts.onlyId);
    } else if (opts.limit > 0) {
        sourceItems = sourceItems.slice(0, opts.limit);
    }

    // Fallback tra cứu động trên WPGraphQL nếu có _category_id chưa nằm trong checkpoint
    const missingCatIds = new Set();
    for (const raw of sourceItems) {
        const catId = toCleanString(raw?._category_id);
        if (catId && catId !== '0' && !categoryIdMap[catId]) {
            missingCatIds.add(catId);
        }
    }

    if (missingCatIds.size > 0 && logger) {
        logger.info(`Phát hiện ${missingCatIds.size} mã danh mục chưa có trong checkpoint, đang tra cứu bổ sung trên WPGraphQL...`);
    }

    for (const missingCatId of missingCatIds) {
        const resolvedWpCatId = await lookupWpNewsCategoryIdByLegacyId(missingCatId, { logger });
        if (resolvedWpCatId) {
            categoryIdMap[missingCatId] = resolvedWpCatId;
        }
    }

    const createList = [];
    const updateList = [];
    const skippedList = [];
    const unchangedList = [];
    const unmappedCategoryIds = new Set();

    for (const raw of sourceItems) {
        const normalized = normalizeLegacyNewsRecord(raw, categoryIdMap);
        if (!normalized.legacyId) {
            if (logger) {
                logger.warn(`Bỏ qua bản ghi thiếu trường id: ${JSON.stringify(raw).slice(0, 120)}`);
            }
            continue;
        }

        if (normalized.missingCategoryMapping) {
            unmappedCategoryIds.add(normalized.legacyCategoryId);
        }

        const existingWpPost = wpByLegacyId.get(normalized.legacyId) || null;
        const existingWpFeaturedImageId = existingWpPost
            ? Number(existingWpPost?.featuredImage?.node?.databaseId || 0) || null
            : null;
        const diffResult = compareNewsWithWp(normalized, existingWpPost);

        const entry = {
            legacyId: normalized.legacyId,
            wpId: existingWpPost ? Number(existingWpPost.databaseId) : null,
            wpGlobalId: existingWpPost ? existingWpPost.id : null,
            wpFeaturedImageId: existingWpFeaturedImageId,
            title: normalized.title,
            status: normalized.status,
            date: normalized.date,
            legacyCategoryId: normalized.legacyCategoryId,
            wpCategoryId: normalized.wpCategoryId,
            tagCount: normalized.tagNames.length,
            reasons: diffResult.reasons,
            normalized,
        };

        if (diffResult.action === 'create') {
            createList.push(entry);
        } else if (diffResult.action === 'update') {
            updateList.push(entry);
        } else if (diffResult.action === 'skipped') {
            if (opts.force) {
                updateList.push({
                    ...entry,
                    reasons: [...diffResult.reasons, 'forced'],
                });
            } else {
                skippedList.push(entry);
            }
        } else if (opts.force && existingWpPost) {
            updateList.push({
                ...entry,
                reasons: ['forced'],
            });
        } else {
            unchangedList.push(entry);
        }
    }

    if (unmappedCategoryIds.size > 0 && logger) {
        logger.warn(
            `Có ${unmappedCategoryIds.size} mã danh mục cũ chưa tìm thấy trên WP (${Array.from(unmappedCategoryIds).join(', ')}). Các bài thuộc nhóm này vẫn đồng bộ nhưng bỏ qua gán categories.`
        );
    }

    const diffSummary = {
        generatedAt: new Date().toISOString(),
        force: Boolean(opts.force),
        counts: {
            totalEvaluated: sourceItems.length,
            create: createList.length,
            update: updateList.length,
            skipped: skippedList.length,
            unchanged: unchangedList.length,
        },
        unmappedCategoryIds: Array.from(unmappedCategoryIds),
        create: createList,
        update: updateList,
        skipped: skippedList,
        unchanged: unchangedList,
    };

    writeJsonAtomic(paths.diffFile, diffSummary);

    if (logger) {
        logger.success(
            `Hoàn tất đối chiếu (${sourceItems.length} bài): Tạo mới=${createList.length} | Cập nhật=${updateList.length} | Bỏ qua (chỉ khác HTML/tiêu đề)=${skippedList.length} | Không đổi=${unchangedList.length} (${formatDuration(Date.now() - startTime)})`
        );
    }

    return diffSummary;
}

module.exports = {
    step03Diff,
};