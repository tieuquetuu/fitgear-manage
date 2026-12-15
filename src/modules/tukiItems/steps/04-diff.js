const { TUKI_ITEM_FILES } = require('../../../config/env');
const { readJsonSafe, writeJsonAtomic, toCleanString, formatDuration } = require('../../../core/transform');
const {
    normalizeWhitespace,
    normalizeChannelId,
    parseNonNegativeInt,
    parseNullableNonNegativeInt,
    parseNullableNonNegativeFloat,
} = require('../tuki-mapper');

function formatDiffVal(val) {
    if (val === null || val === undefined || val === '') {
        return 'null';
    }
    return String(val);
}

function compareTukiItemFields(sheetItem, wpItem) {
    const changes = [];

    const pushChange = (field, oldVal, newVal) => {
        if (oldVal !== newVal) {
            changes.push({
                field,
                oldValue: formatDiffVal(oldVal),
                newValue: formatDiffVal(newVal),
            });
        }
    };

    // 1. Tiêu đề bài viết & trạng thái publish
    pushChange(
        'title',
        normalizeWhitespace(wpItem.title),
        normalizeWhitespace(sheetItem.title)
    );

    if (wpItem.status && wpItem.status !== 'publish') {
        pushChange('status', wpItem.status, 'publish');
    }

    // 2. Nhóm info (bỏ qua lastSyncedAt để tránh cập nhật thừa khi dữ liệu nghiệp vụ không đổi)
    const sInfo = sheetItem.info || {};
    const wInfo = wpItem.info || {};

    pushChange('info.nhomHang', normalizeWhitespace(wInfo.nhomHang), normalizeWhitespace(sInfo.nhomHang));
    pushChange('info.dvt', normalizeWhitespace(wInfo.dvt), normalizeWhitespace(sInfo.dvt));
    pushChange('info.tenMatHang', normalizeWhitespace(wInfo.tenMatHang), normalizeWhitespace(sInfo.tenMatHang));
    pushChange(
        'info.giaBan',
        parseNullableNonNegativeFloat(wInfo.giaBan),
        parseNullableNonNegativeFloat(sInfo.giaBan)
    );
    pushChange(
        'info.tonKho',
        parseNonNegativeInt(wInfo.tonKho, { defaultValue: 0 }),
        parseNonNegativeInt(sInfo.tonKho, { defaultValue: 0 })
    );
    pushChange(
        'info.tonDemo',
        parseNonNegativeInt(wInfo.tonDemo, { defaultValue: 0 }),
        parseNonNegativeInt(sInfo.tonDemo, { defaultValue: 0 })
    );
    pushChange('info.isDemoCode', Boolean(wInfo.isDemoCode), Boolean(sInfo.isDemoCode));
    pushChange('info.ghiChuKho', normalizeWhitespace(wInfo.ghiChuKho), normalizeWhitespace(sInfo.ghiChuKho));

    // 3. Nhóm shopee1
    const sShopee = sheetItem.shopee1 || {};
    const wShopee = wpItem.shopee1 || {};

    pushChange('shopee1.itemId', normalizeChannelId(wShopee.itemId), normalizeChannelId(sShopee.itemId));
    pushChange(
        'shopee1.variationId',
        normalizeChannelId(wShopee.variationId),
        normalizeChannelId(sShopee.variationId)
    );
    pushChange(
        'shopee1.tonKho',
        parseNullableNonNegativeInt(wShopee.tonKho),
        parseNullableNonNegativeInt(sShopee.tonKho)
    );
    pushChange(
        'shopee1.tenSanPham',
        normalizeWhitespace(wShopee.tenSanPham),
        normalizeWhitespace(sShopee.tenSanPham)
    );
    pushChange(
        'shopee1.thongTinPhanLoai',
        normalizeWhitespace(wShopee.thongTinPhanLoai),
        normalizeWhitespace(sShopee.thongTinPhanLoai)
    );
    pushChange(
        'shopee1.giaBan',
        parseNullableNonNegativeFloat(wShopee.giaBan),
        parseNullableNonNegativeFloat(sShopee.giaBan)
    );

    // 4. Nhóm tiktok
    const sTiktok = sheetItem.tiktok || {};
    const wTiktok = wpItem.tiktok || {};

    pushChange(
        'tiktok.productId',
        normalizeChannelId(wTiktok.productId),
        normalizeChannelId(sTiktok.productId)
    );
    pushChange('tiktok.skuId', normalizeChannelId(wTiktok.skuId), normalizeChannelId(sTiktok.skuId));
    pushChange(
        'tiktok.tonKho',
        parseNullableNonNegativeInt(wTiktok.tonKho),
        parseNullableNonNegativeInt(sTiktok.tonKho)
    );
    pushChange(
        'tiktok.tenSanPham',
        normalizeWhitespace(wTiktok.tenSanPham),
        normalizeWhitespace(sTiktok.tenSanPham)
    );
    pushChange(
        'tiktok.thongTinPhanLoai',
        normalizeWhitespace(wTiktok.thongTinPhanLoai),
        normalizeWhitespace(sTiktok.thongTinPhanLoai)
    );
    pushChange(
        'tiktok.giaBan',
        parseNullableNonNegativeFloat(wTiktok.giaBan),
        parseNullableNonNegativeFloat(sTiktok.giaBan)
    );

    return changes;
}

function stepDiff(sheetItems = [], wpItems = [], options = {}) {
    const startedAt = performance.now();

    let opts = options;
    let rawSheetList = sheetItems;
    let rawWpList = wpItems;

    if (sheetItems && !Array.isArray(sheetItems) && typeof sheetItems === 'object') {
        opts = sheetItems;
        const transformedData = readJsonSafe(TUKI_ITEM_FILES.TRANSFORMED_ITEMS, null);
        const wpData = readJsonSafe(TUKI_ITEM_FILES.WP_TUKI_ITEMS, null);
        rawSheetList = Array.isArray(transformedData?.items) ? transformedData.items : [];
        rawWpList = Array.isArray(wpData?.items) ? wpData.items : [];
    }

    const {
        outputFile = TUKI_ITEM_FILES.TUKI_ITEMS_DIFF,
        onlyId = '',
        id = '',
        force = false,
        log = opts.logger || null,
    } = opts;

    log?.step?.(4, 'Đối chiếu dữ liệu kho Tuki <-> WordPress (Diff)');

    const sheetList = Array.isArray(rawSheetList) ? rawSheetList : [];
    const wpList = Array.isArray(rawWpList) ? rawWpList : [];

    const targetId = toCleanString(onlyId || id);
    const filteredSheet = targetId
        ? sheetList.filter(
            (item) => toCleanString(item?.maHang ?? item?.info?.maHang).toLowerCase() === targetId.toLowerCase()
        )
        : sheetList;

    if (targetId) {
        log?.info?.(
            `Lọc theo --id=${targetId}: tìm thấy ${filteredSheet.length}/${sheetList.length} mã hàng.`
        );
    }

    const wpByMaHang = new Map();
    for (const wpItem of wpList) {
        const code = toCleanString(wpItem?.info?.maHang);
        if (code) {
            wpByMaHang.set(code, wpItem);
        }
    }

    const toCreate = [];
    const toUpdate = [];
    const unchanged = [];

    for (const sheetItem of filteredSheet) {
        const maHang = toCleanString(sheetItem?.maHang ?? sheetItem?.info?.maHang);
        if (!maHang) continue;

        const existingWp = wpByMaHang.get(maHang) || null;
        if (!existingWp) {
            toCreate.push({
                action: 'create',
                maHang,
                title: sheetItem.title,
                data: sheetItem,
            });
            continue;
        }

        const changes = compareTukiItemFields(sheetItem, existingWp);
        if (changes.length > 0 || force) {
            const effectiveChanges =
                changes.length > 0
                    ? changes
                    : [{ field: '_force_sync', oldValue: 'unchanged', newValue: 'forced' }];

            toUpdate.push({
                action: 'update',
                maHang,
                title: sheetItem.title,
                slug: existingWp.slug || '',
                databaseId: existingWp.databaseId,
                wpId: existingWp.wpId,
                changes: effectiveChanges,
                data: sheetItem,
                existingWp,
            });
        } else {
            unchanged.push({
                maHang,
                title: sheetItem.title,
                databaseId: existingWp.databaseId,
                wpId: existingWp.wpId,
            });
        }
    }

    const diffReport = {
        generatedAt: new Date().toISOString(),
        options: {
            id: targetId || null,
            force: Boolean(force),
        },
        summary: {
            totalSheet: filteredSheet.length,
            totalWp: wpList.length,
            toCreateCount: toCreate.length,
            toUpdateCount: toUpdate.length,
            unchangedCount: unchanged.length,
        },
        toCreate,
        toUpdate,
        unchanged,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, diffReport);
        log?.dim?.(`Đã lưu báo cáo diff tại: ${outputFile}`);
    }

    if (toUpdate.length > 0) {
        const previewLimit = 30;
        log?.info?.(
            `Chi tiết ${toUpdate.length} mã hàng cần cập nhật${toUpdate.length > previewLimit ? ` (hiển thị ${previewLimit} đầu tiên)` : ''}:`
        );
        for (const entry of toUpdate.slice(0, previewLimit)) {
            const summaryStr = entry.changes
                .map((c) => `${c.field}: "${c.oldValue}" -> "${c.newValue}"`)
                .join(' | ');
            log?.dim?.(`  ~ [${entry.maHang}] ${entry.title} (WP #${entry.databaseId}): ${summaryStr}`);
        }
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 4: Tạo mới=${toCreate.length} | Cập nhật=${toUpdate.length} | Không đổi=${unchanged.length} [${elapsed}]`
    );

    return diffReport;
}

module.exports = {
    stepDiff,
    stepDiffTukiItems: stepDiff,
    compareTukiItemFields,
};