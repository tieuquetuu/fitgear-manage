const { LEGACY_ENDPOINTS } = require('../../../config/env');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');
const { fetchLegacyBrandsRaw } = require('../product-brand-client');
const { mapLegacyBrandList } = require('../product-brand-mapper');

async function stepFetchLegacy({ outputFile, log } = {}) {
    const startedAt = performance.now();
    log?.step?.(1, 'Tải danh sách thương hiệu từ website cũ (Legacy)');
    log?.dim?.(`Endpoint: POST ${LEGACY_ENDPOINTS.GET_PRODUCT_BRANDS}`);

    const raw = await fetchLegacyBrandsRaw({ logger: log });
    const { items, rawCount, skippedInvalid, invalidRows } = mapLegacyBrandList(raw);

    if (skippedInvalid > 0) {
        log?.warn?.(`Bỏ qua ${skippedInvalid}/${rawCount} bản ghi thiếu id, _name hoặc _key.`);
        for (const bad of invalidRows.slice(0, 5)) {
            log?.dim?.(`-> Bản ghi không hợp lệ: id="${bad.id}", _name="${bad.name}", _key="${bad.key}"`);
        }
    }

    const withImageCount = items.filter((b) => Boolean(b.info.image)).length;
    const payload = {
        fetchedAt: new Date().toISOString(),
        source: 'legacy',
        endpoint: LEGACY_ENDPOINTS.GET_PRODUCT_BRANDS,
        total: items.length,
        rawCount,
        skippedInvalid,
        withImageCount,
        items,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, payload);
        log?.dim?.(`Đã lưu dữ liệu thô tại: ${outputFile}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 1: ${items.length} thương hiệu hợp lệ (${withImageCount} có ảnh, ${items.length - withImageCount} không ảnh) [${elapsed}]`
    );

    return payload;
}

module.exports = {
    stepFetchLegacy,
    fetchLegacyBrands: stepFetchLegacy,
};