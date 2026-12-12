const { writeJsonAtomic, formatDuration } = require('../../../core/transform');
const { fetchLegacyCategoriesRaw } = require('../product-category-client');
const { mapLegacyCategoryList } = require('../product-category-mapper');

async function stepFetchLegacy({ outputFile, log } = {}) {
    const startedAt = performance.now();
    log?.step?.(1, 'Tải cây danh mục sản phẩm từ website cũ (Legacy)');

    const rawPayload = await fetchLegacyCategoriesRaw({ log });
    const mapped = mapLegacyCategoryList(rawPayload);

    if (mapped.skippedInvalid > 0) {
        log?.warn?.(`Bỏ qua ${mapped.skippedInvalid} danh mục thiếu id/name/key trong dữ liệu web cũ.`);
    }

    const rootCount = mapped.items.filter((i) => i.parentLegacyId === '0').length;
    const childCount = mapped.items.length - rootCount;
    const withImage = mapped.items.filter((i) => Boolean(i.info.image)).length;
    const withIcon = mapped.items.filter((i) => Boolean(i.info.icon)).length;
    const withAds = mapped.items.filter((i) => Boolean(i.info.ads)).length;

    const result = {
        fetchedAt: new Date().toISOString(),
        total: mapped.items.length,
        rootCount,
        childCount,
        withImage,
        withIcon,
        withAds,
        skippedInvalid: mapped.skippedInvalid,
        invalidRows: mapped.invalidRows,
        items: mapped.items,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, result);
        log?.dim?.(`Đã lưu dữ liệu thô tại: ${outputFile}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 1: ${result.total} danh mục hợp lệ (${rootCount} cha, ${childCount} con | ${withImage} ảnh, ${withIcon} icon, ${withAds} ads) [${elapsed}]`
    );

    return result;
}

module.exports = {
    stepFetchLegacy,
    fetchLegacyCategories: stepFetchLegacy,
};