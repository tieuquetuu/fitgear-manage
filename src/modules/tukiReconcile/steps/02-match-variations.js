const { TUKI_RECONCILE_FILES } = require('../../../config/env');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');
const { buildCatalogIndex, matchTukiItemToCatalog } = require('../variant-matcher');

function stepMatchVariations(
    tukiItems = [],
    products = [],
    {
        outputFile = TUKI_RECONCILE_FILES.MATCH_RESULT,
        minScore = 0.78,
        log,
    } = {}
) {
    const startedAt = performance.now();
    log?.step?.(2, `Tìm kiếm & ghép cặp biến thể sản phẩm (size / color) [minScore=${minScore}]`);

    if (!Array.isArray(tukiItems) || tukiItems.length === 0) {
        log?.warn?.('Không có mã hàng Tuki nào để thực hiện ghép cặp.');
    }

    const catalogIndex = buildCatalogIndex(products);

    const autoMatched = [];
    const needsReview = [];
    const unmatched = [];
    const targetUsageMap = new Map();

    for (const tukiItem of tukiItems) {
        const result = matchTukiItemToCatalog(tukiItem, catalogIndex, { minScore });

        if (result.matchStatus === 'auto_matched' && result.bestMatch) {
            const bm = result.bestMatch;
            const targetKey = `${bm.legacyProductId}:${bm.legacyColorId || '0'}:${bm.legacySizeId || '0'}`;
            if (!targetUsageMap.has(targetKey)) {
                targetUsageMap.set(targetKey, []);
            }
            targetUsageMap.get(targetKey).push(result.maHang);
            autoMatched.push(result);
        } else if (result.matchStatus === 'needs_review') {
            needsReview.push(result);
        } else {
            unmatched.push(result);
        }
    }

    // Ghi nhận danh sách các mã Tuki dùng chung 1 sản phẩm / biến thể đích (nghiệp vụ hợp lệ)
    let duplicateTargetCount = 0;
    for (const item of autoMatched) {
        const bm = item.bestMatch;
        const targetKey = `${bm.legacyProductId}:${bm.legacyColorId || '0'}:${bm.legacySizeId || '0'}`;
        const peers = targetUsageMap.get(targetKey) || [];
        if (peers.length > 1) {
            duplicateTargetCount += 1;
            item.duplicateTargetCodes = peers.filter((code) => code !== item.maHang);
            log?.info?.(
                `Liên kết chung đích: [${item.maHang}] và [${item.duplicateTargetCodes.join(', ')}] cùng gắn với "${bm.productName}" (ID=${bm.legacyProductId}, binding=${bm.bindingType}, colorId=${bm.legacyColorId || '-'}, sizeId=${bm.legacySizeId || '-'})`
            );
        } else {
            item.duplicateTargetCodes = [];
        }
    }

    const matchRate = tukiItems.length > 0
        ? Math.round((autoMatched.length / tukiItems.length) * 1000) / 10
        : 0;

    // Loại bỏ trường tham chiếu nội bộ _internalBest khi ghi ra JSON đĩa
    const stripInternal = (list) => list.map(({ _internalBest, ...rest }) => rest);

    const payload = {
        matchedAt: new Date().toISOString(),
        minScore,
        summary: {
            totalEvaluated: tukiItems.length,
            autoMatchedCount: autoMatched.length,
            autoMatchRatePercent: matchRate,
            needsReviewCount: needsReview.length,
            unmatchedCount: unmatched.length,
            duplicateTargetCount,
        },
        autoMatched: stripInternal(autoMatched),
        needsReview: stripInternal(needsReview),
        unmatched: stripInternal(unmatched),
        _runtimeAutoMatched: autoMatched,
    };

    if (outputFile) {
        const { _runtimeAutoMatched, ...diskPayload } = payload;
        writeJsonAtomic(outputFile, diskPayload);
        log?.dim?.(`Đã lưu kết quả ghép cặp biến thể tại: ${outputFile}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 2: Tự động ghép=${autoMatched.length}/${tukiItems.length} (${matchRate}%) | Cần duyệt=${needsReview.length} | Chưa khớp=${unmatched.length} [${elapsed}]`
    );

    return payload;
}

module.exports = {
    stepMatchVariations,
};