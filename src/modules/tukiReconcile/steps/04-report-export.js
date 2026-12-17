const path = require('path');
const XLSX = require('xlsx');
const { TUKI_RECONCILE_FILES } = require('../../../config/env');
const { ensureDir, writeJsonAtomic, formatDuration } = require('../../../core/transform');

function buildTimestampSuffix(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

function autoFitSheetColumns(worksheet, rows = []) {
    if (!Array.isArray(rows) || rows.length === 0) return;
    const headers = Object.keys(rows[0]);
    worksheet['!cols'] = headers.map((header) => {
        let maxLen = header.length;
        for (const row of rows.slice(0, 500)) {
            const val = row[header] === null || row[header] === undefined ? '' : String(row[header]);
            if (val.length > maxLen) {
                maxLen = val.length;
            }
        }
        return { wch: Math.min(55, Math.max(12, maxLen + 3)) };
    });
}

function translateStockStatusLabel(status) {
    const labels = {
        MATCH_IN_STOCK: 'Khớp - Còn hàng',
        MATCH_OUT_OF_STOCK: 'Khớp - Hết hàng',
        MISMATCH_TUKI_HAS_WEB_OOS: 'LỆCH: Tuki còn hàng / Web hết hàng',
        MISMATCH_TUKI_OOS_WEB_HAS: 'LỆCH: Tuki hết hàng / Web còn hàng',
        MISMATCH_QTY: 'LỆCH: Khác số lượng tồn kho',
    };
    return labels[status] || status;
}

function exportReconcileExcel(reportPayload, outputXlsxPath) {
    ensureDir(path.dirname(outputXlsxPath));
    const wb = XLSX.utils.book_new();

    const { loadStats, matchSummary, stockSummary, reconciledRows, mismatchItems, needsReview, unmatched } =
        reportPayload;

    const totalLoaded = loadStats.totalTukiLoaded ?? loadStats.commercialTukiCount ?? 0;

    // Sheet 1: Tổng quan
    const overviewRows = [
        { Chi_Tieu: 'Thời điểm xuất báo cáo', Gia_Tri: reportPayload.generatedAt },
        { Chi_Tieu: 'Nguồn dữ liệu đối soát', Gia_Tri: reportPayload.source },
        { Chi_Tieu: 'Tổng mã hàng Tuki trong sheet', Gia_Tri: loadStats.totalTukiRaw },
        { Chi_Tieu: 'Tổng mã hàng Tuki đưa vào đối soát', Gia_Tri: totalLoaded },
        { Chi_Tieu: '  - Mã hàng thương mại', Gia_Tri: loadStats.commercialTukiCount ?? 0 },
        { Chi_Tieu: '  - Mã hàng demo (DM*/FG*)', Gia_Tri: loadStats.demoTukiCount ?? 0 },
        { Chi_Tieu: 'Tổng sản phẩm Web cục bộ', Gia_Tri: loadStats.totalProducts },
        { Chi_Tieu: 'Số mã tự động ghép cặp biến thể (auto_matched)', Gia_Tri: matchSummary.autoMatchedCount },
        { Chi_Tieu: 'Tỷ lệ tự động ghép cặp (%)', Gia_Tri: `${matchSummary.autoMatchRatePercent}%` },
        { Chi_Tieu: 'Số mã cần duyệt tay (needs_review)', Gia_Tri: matchSummary.needsReviewCount },
        { Chi_Tieu: 'Số mã chưa tìm thấy sản phẩm (unmatched)', Gia_Tri: matchSummary.unmatchedCount },
        { Chi_Tieu: 'Số mã dùng chung đích sản phẩm / biến thể', Gia_Tri: matchSummary.duplicateTargetCount },
        { Chi_Tieu: 'Đã liên kết: Khớp còn hàng', Gia_Tri: stockSummary.matchInStock },
        { Chi_Tieu: 'Đã liên kết: Khớp hết hàng', Gia_Tri: stockSummary.matchOutOfStock },
        { Chi_Tieu: 'LỆCH TỒN KHO: Tuki còn hàng / Web hết hàng', Gia_Tri: stockSummary.mismatchTukiHasWebOos },
        { Chi_Tieu: 'LỆCH TỒN KHO: Tuki hết hàng / Web còn hàng', Gia_Tri: stockSummary.mismatchTukiOosWebHas },
        { Chi_Tieu: 'LỆCH TỒN KHO: Khác số lượng tồn kho', Gia_Tri: stockSummary.mismatchQty },
    ];
    const wsOverview = XLSX.utils.json_to_sheet(overviewRows);
    autoFitSheetColumns(wsOverview, overviewRows);
    XLSX.utils.book_append_sheet(wb, wsOverview, 'Tong_Quan');

    // Sheet 2: Lệch tồn kho
    const mismatchRowsFormatted = mismatchItems.map((r) => ({
        Ma_Hang_Tuki: r.maHang,
        Loai_Ma: r.isDemoCode ? 'Demo' : 'Thương mại',
        Ten_Mat_Hang_Tuki: r.tenMatHang,
        Nhom_Hang: r.nhomHang,
        Trang_Thai_Lech: translateStockStatusLabel(r.stockDiffStatus),
        Ton_Kho_Tuki: r.tukiTonKho,
        Ton_Kho_Web: r.webKho !== null ? r.webKho : r.webStockLabel,
        Chenh_Lech_SL: r.stockDelta !== null ? r.stockDelta : '',
        Ton_Demo_Tuki: r.tukiTonDemo,
        Loai_Lien_Ket: r.bindingType,
        Legacy_Product_ID: r.legacyProductId,
        Ten_San_Pham_Web: r.productName,
        Legacy_Color_ID: r.legacyColorId,
        Mau_Sac_Web: r.colorName || '',
        Legacy_Size_ID: r.legacySizeId,
        Size_Web: r.sizeName || '',
        Diem_Khop: r.matchScore,
        Diem_Bien_The: `Color:${r.colorScore ?? 0} | Size:${r.sizeScore ?? 0}`,
        Ma_Tuki_Trung_Dich: r.duplicateTargetCodes.join(', '),
    }));
    const wsMismatch = XLSX.utils.json_to_sheet(
        mismatchRowsFormatted.length > 0
            ? mismatchRowsFormatted
            : [{ Thong_Bao: 'Không phát hiện sai lệch tồn kho trên các mã đã ghép cặp.' }]
    );
    autoFitSheetColumns(wsMismatch, mismatchRowsFormatted);
    XLSX.utils.book_append_sheet(wb, wsMismatch, 'Lech_Ton_Kho');

    // Sheet 3: Toàn bộ đã ghép cặp
    const matchedRowsFormatted = reconciledRows.map((r) => ({
        Ma_Hang_Tuki: r.maHang,
        Loai_Ma: r.isDemoCode ? 'Demo' : 'Thương mại',
        Ten_Mat_Hang_Tuki: r.tenMatHang,
        Nhom_Hang: r.nhomHang,
        Loai_Lien_Ket: r.bindingType,
        Diem_Khop: r.matchScore,
        Diem_Bien_The: `Color:${r.colorScore ?? 0} | Size:${r.sizeScore ?? 0}`,
        Legacy_Product_ID: r.legacyProductId,
        Ten_San_Pham_Web: r.productName,
        Legacy_Color_ID: r.legacyColorId,
        Mau_Sac_Web: r.colorName || '',
        Legacy_Size_ID: r.legacySizeId,
        Size_Web: r.sizeName || '',
        Ton_Kho_Tuki: r.tukiTonKho,
        Ton_Demo_Tuki: r.tukiTonDemo,
        Ton_Kho_Web: r.webKho !== null ? r.webKho : r.webStockLabel,
        Trang_Thai_Doi_Soat: translateStockStatusLabel(r.stockDiffStatus),
        Ma_Tuki_Trung_Dich: r.duplicateTargetCodes.join(', '),
    }));
    const wsMatched = XLSX.utils.json_to_sheet(
        matchedRowsFormatted.length > 0
            ? matchedRowsFormatted
            : [{ Thong_Bao: 'Chưa có mã hàng nào đạt ngưỡng tự động ghép cặp.' }]
    );
    autoFitSheetColumns(wsMatched, matchedRowsFormatted);
    XLSX.utils.book_append_sheet(wb, wsMatched, 'Da_Ghep_Cap');

    // Sheet 4: Cần duyệt & Chưa khớp (kèm Top 3 gợi ý)
    const reviewCombined = [...needsReview, ...unmatched].map((item) => {
        const c1 = item.topCandidates?.[0];
        const c2 = item.topCandidates?.[1];
        const c3 = item.topCandidates?.[2];
        const formatCand = (c) =>
            c
                ? `[${c.legacyProductId}] ${c.productName} (${c.bindingType}: ${[c.colorName, c.sizeName].filter(Boolean).join('/') || 'Mặc định'}) - ${c.score}`
                : '';

        return {
            Ma_Hang_Tuki: item.maHang,
            Loai_Ma: item.isDemoCode ? 'Demo' : 'Thương mại',
            Ten_Mat_Hang_Tuki: item.tenMatHang,
            Nhom_Hang: item.nhomHang,
            Ton_Kho_Tuki: item.tonKhoTuki,
            Ton_Demo_Tuki: item.tonDemoTuki,
            Trang_Thai_Ghep: item.matchStatus,
            Ghi_Chu: item.reviewNote,
            Tu_Khoa_Mau_Tach_Duoc: (item.extractedHints?.colors || []).join(', '),
            Tu_Khoa_Size_Tach_Duoc: (item.extractedHints?.sizes || []).join(', '),
            Goi_Y_1: formatCand(c1),
            Goi_Y_2: formatCand(c2),
            Goi_Y_3: formatCand(c3),
        };
    });
    const wsReview = XLSX.utils.json_to_sheet(
        reviewCombined.length > 0
            ? reviewCombined
            : [{ Thong_Bao: 'Tất cả mã hàng đều đã được ghép cặp tự động.' }]
    );
    autoFitSheetColumns(wsReview, reviewCombined);
    XLSX.utils.book_append_sheet(wb, wsReview, 'Can_Duyet_Va_Chua_Khop');

    XLSX.writeFile(wb, outputXlsxPath);
    return outputXlsxPath;
}

function stepExportReport(
    {
        source = 'local',
        loadResult,
        matchResult,
        stockResult,
        exportFormat = '',
        outputJsonFile = TUKI_RECONCILE_FILES.RECONCILE_REPORT,
        log,
    } = {}
) {
    const startedAt = performance.now();
    log?.step?.(4, `Xuất báo cáo đối soát (JSON${exportFormat === 'xlsx' ? ' + Excel .xlsx' : ''})`);

    const reportPayload = {
        generatedAt: new Date().toISOString(),
        source,
        loadStats: loadResult?.stats || {},
        matchSummary: matchResult?.summary || {},
        stockSummary: stockResult?.summary || {},
        reconciledRows: stockResult?.reconciledRows || [],
        mismatchItems: stockResult?.mismatchItems || [],
        needsReview: matchResult?.needsReview || [],
        unmatched: matchResult?.unmatched || [],
    };

    if (outputJsonFile) {
        writeJsonAtomic(outputJsonFile, reportPayload);
        log?.dim?.(`Đã lưu báo cáo JSON đối soát tại: ${outputJsonFile}`);
    }

    let exportedXlsxFile = '';
    if (exportFormat === 'xlsx') {
        const ts = buildTimestampSuffix();
        const xlsxPath = path.join(TUKI_RECONCILE_FILES.DATA_DIR, `tuki-reconcile-${ts}.xlsx`);
        exportedXlsxFile = exportReconcileExcel(reportPayload, xlsxPath);
        log?.success?.(`Đã xuất file Excel đối soát tại: ${exportedXlsxFile}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(`Hoàn tất Bước 4 xuất báo cáo đối soát [${elapsed}]`);

    return {
        reportJsonFile: outputJsonFile,
        exportedXlsxFile,
        reportPayload,
    };
}

module.exports = {
    stepExportReport,
    exportReconcileExcel,
};