const { LEGACY_ENDPOINTS } = require('../../../config/env');
const { writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');
const { fetchLegacyProductsRaw } = require('../product-client');
const { mapLegacyProduct } = require('../product-mapper');

async function stepFetchLegacy({ outputFile, onlyId = '', limit = 0, log } = {}) {
    const startedAt = performance.now();
    log?.step?.(1, 'Tải danh sách sản phẩm từ website cũ (Legacy)');
    log?.dim?.(`Endpoint: POST ${LEGACY_ENDPOINTS.GET_PRODUCT}`);

    const rawRows = await fetchLegacyProductsRaw({ onlyId, limit, logger: log });

    const dedupMap = new Map();
    let duplicateCount = 0;
    let invalidCount = 0;

    for (const row of rawRows) {
        const mapped = mapLegacyProduct(row);
        if (!mapped) {
            invalidCount += 1;
            continue;
        }

        const idKey = toCleanString(mapped.legacyId);
        if (dedupMap.has(idKey)) {
            duplicateCount += 1;
            log?.warn?.(`Phát hiện sản phẩm trùng legacyId=#${idKey} ("${mapped.name}") trong dữ liệu nguồn -> giữ bản ghi đầu tiên.`);
            continue;
        }

        dedupMap.set(idKey, mapped);
    }

    const items = Array.from(dedupMap.values());
    const payload = {
        fetchedAt: new Date().toISOString(),
        source: 'legacy',
        endpoint: LEGACY_ENDPOINTS.GET_PRODUCT,
        total: items.length,
        rawCount: rawRows.length,
        duplicateCount,
        invalidCount,
        items,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, payload);
        log?.dim?.(`Đã lưu danh sách sản phẩm thô tại: ${outputFile}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 1: ${items.length} sản phẩm hợp lệ (trùng bỏ qua=${duplicateCount}, lỗi thiếu trường=${invalidCount}) [${elapsed}]`
    );

    return payload;
}

module.exports = {
    stepFetchLegacy,
    fetchLegacyProducts: stepFetchLegacy,
};