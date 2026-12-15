const { writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');
const {
    detectGroupHeaderRow,
    mapSheetRowToTukiItem,
    isSummaryRowLabel,
} = require('../tuki-mapper');

function stepTransformSheet(
    rawRows = [],
    { outputFile, onlyId = '', limit = 0, log } = {}
) {
    const startedAt = performance.now();
    log?.step?.(2, 'Chuẩn hóa dữ liệu sheet TONGHOP & phân tách nhóm hàng');

    const rowsList = Array.isArray(rawRows) ? rawRows : [];
    const dedupMap = new Map();
    const groupsDetected = new Set();

    let currentNhomHang = '';
    let groupHeaderCount = 0;
    let duplicateCount = 0;
    let ignoredRowCount = 0;

    for (const rowObj of rowsList) {
        const cells = Array.isArray(rowObj?.cells) ? rowObj.cells : [];
        const rowNumber = Number(rowObj?.rowNumber) || 0;

        const detectedGroup = detectGroupHeaderRow(cells);
        if (detectedGroup) {
            currentNhomHang = detectedGroup;
            groupHeaderCount += 1;
            groupsDetected.add(detectedGroup);
            continue;
        }

        const mapped = mapSheetRowToTukiItem(rowObj, {
            currentNhomHang,
            logger: log,
        });

        if (!mapped) {
            ignoredRowCount += 1;
            const colA = toCleanString(cells[0]);
            const colB = toCleanString(cells[1]);
            if (!isSummaryRowLabel(colA) && !isSummaryRowLabel(colB)) {
                log?.dim?.(`Bỏ qua dòng ${rowNumber} do thiếu Mã hàng (cột E).`);
            }
            continue;
        }

        const codeKey = mapped.maHang;
        if (dedupMap.has(codeKey)) {
            duplicateCount += 1;
            const existing = dedupMap.get(codeKey);
            log?.warn?.(
                `Phát hiện trùng Mã hàng "${codeKey}" tại dòng ${rowNumber} (đã xuất hiện ở dòng ${existing.rowNumber}) -> giữ bản ghi đầu tiên.`
            );
            continue;
        }

        dedupMap.set(codeKey, mapped);
    }

    let items = Array.from(dedupMap.values());

    const cleanOnlyId = toCleanString(onlyId);
    if (cleanOnlyId) {
        items = items.filter((item) => item.maHang.toLowerCase() === cleanOnlyId.toLowerCase());
        log?.info?.(`Lọc theo --id=${cleanOnlyId}: tìm thấy ${items.length} mã hàng.`);
    } else if (Number(limit) > 0) {
        items = items.slice(0, Number(limit));
        log?.info?.(`Giới hạn xử lý theo --limit=${limit}: lấy ${items.length} mã hàng đầu tiên.`);
    }

    const demoCount = items.filter((i) => i.info?.isDemoCode).length;
    const shopeeLinkedCount = items.filter((i) => Boolean(i.shopee1?.itemId)).length;
    const tiktokLinkedCount = items.filter((i) => Boolean(i.tiktok?.productId)).length;

    const payload = {
        transformedAt: new Date().toISOString(),
        total: items.length,
        groupCount: groupsDetected.size,
        groupHeaderRows: groupHeaderCount,
        duplicateCount,
        ignoredRowCount,
        demoCount,
        shopeeLinkedCount,
        tiktokLinkedCount,
        items,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, payload);
        log?.dim?.(`Đã lưu dữ liệu đã chuẩn hóa tại: ${outputFile}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 2: ${items.length} mã hàng hợp lệ (${groupsDetected.size} nhóm hàng, ${demoCount} mã demo, ${shopeeLinkedCount} có Shopee1, ${tiktokLinkedCount} có TikTok | trùng=${duplicateCount}, bỏ qua=${ignoredRowCount}) [${elapsed}]`
    );

    return payload;
}

module.exports = {
    stepTransformSheet,
    transformTukiSheet: stepTransformSheet,
};