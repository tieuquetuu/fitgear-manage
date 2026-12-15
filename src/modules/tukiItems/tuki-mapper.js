const { toCleanString, decodeHtmlEntities } = require('../../core/transform');

const SUMMARY_ROW_PREFIXES = [
    'tổng',
    'tong',
    'tổng cộng',
    'tong cong',
    'cộng',
    'cong',
    'subtotal',
    'total',
];

function normalizeWhitespace(value = '') {
    return decodeHtmlEntities(toCleanString(value))
        .replace(/\u00a0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeChannelId(value = '') {
    const raw = normalizeWhitespace(value);
    if (!raw || raw === '-' || raw === '0') {
        return raw === '0' ? '0' : '';
    }
    return raw;
}

function parseSheetNumber(value) {
    if (value === null || value === undefined) {
        return null;
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }

    const raw = normalizeWhitespace(value)
        .replace(/[₫đ]/gi, '')
        .replace(/vn[dđ]/gi, '')
        .replace(/\s+/g, '')
        .trim();

    if (!raw || raw === '-' || raw === '--') {
        return null;
    }

    let normalized = raw;
    if (/^-?\d{1,3}(\.\d{3})+$/.test(normalized)) {
        normalized = normalized.replace(/\./g, '');
    } else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(normalized)) {
        normalized = normalized.replace(/,/g, '');
    } else if (/^-?\d+(,\d+)$/.test(normalized)) {
        normalized = normalized.replace(',', '.');
    } else {
        normalized = normalized.replace(/,/g, '');
    }

    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
}

function parseNonNegativeInt(value, { defaultValue = 0, warn = null, fieldLabel = '' } = {}) {
    const num = parseSheetNumber(value);
    if (num === null) {
        return defaultValue;
    }
    const rounded = Math.round(num);
    if (rounded < 0) {
        warn?.(`Giá trị âm (${rounded}) ở trường ${fieldLabel || 'int'} được chuẩn hóa về 0.`);
        return 0;
    }
    return rounded;
}

function parseNullableNonNegativeInt(value, { warn = null, fieldLabel = '' } = {}) {
    const num = parseSheetNumber(value);
    if (num === null) {
        return null;
    }
    const rounded = Math.round(num);
    if (rounded < 0) {
        warn?.(`Giá trị âm (${rounded}) ở trường ${fieldLabel || 'int'} được chuẩn hóa về 0.`);
        return 0;
    }
    return rounded;
}

function parseNullableNonNegativeFloat(value, { warn = null, fieldLabel = '' } = {}) {
    const num = parseSheetNumber(value);
    if (num === null) {
        return null;
    }
    if (num < 0) {
        warn?.(`Giá trị âm (${num}) ở trường ${fieldLabel || 'float'} được chuẩn hóa về 0.`);
        return 0;
    }
    return Math.round(num * 100) / 100;
}

function detectDemoCode(maHang = '') {
    const clean = toCleanString(maHang).toUpperCase();
    if (!clean) return false;
    return /^(DM|FG)/i.test(clean);
}

function isSummaryRowLabel(text = '') {
    const lower = normalizeWhitespace(text).toLowerCase();
    if (!lower) return false;
    return SUMMARY_ROW_PREFIXES.some(
        (prefix) => lower === prefix || lower.startsWith(`${prefix} `) || lower.startsWith(`${prefix}:`)
    );
}

function detectGroupHeaderRow(cells = []) {
    const colA = normalizeWhitespace(cells[0]);
    const colB = normalizeWhitespace(cells[1]);
    const colC = normalizeWhitespace(cells[2]);
    const colD = normalizeWhitespace(cells[3]);
    const colE = normalizeWhitespace(cells[4]);
    const colF = normalizeWhitespace(cells[5]);
    const colG = normalizeWhitespace(cells[6]);
    const colI = normalizeWhitespace(cells[8]);
    const colP = normalizeWhitespace(cells[15]);

    if (colE !== '') {
        return null;
    }

    const hasNumericOrIdData = Boolean(colC || colD || colF || colG || colI || colP);
    if (hasNumericOrIdData) {
        return null;
    }

    if (colA !== '' && parseSheetNumber(colA) === null && !isSummaryRowLabel(colA)) {
        return colA;
    }

    if (colA === '' && colB !== '' && parseSheetNumber(colB) === null && !isSummaryRowLabel(colB)) {
        return colB;
    }

    return null;
}

function mapSheetRowToTukiItem(rowObj, { currentNhomHang = '', logger = null } = {}) {
    const rowNumber = Number(rowObj?.rowNumber) || 0;
    const cells = Array.isArray(rowObj?.cells) ? rowObj.cells : [];

    const maHang = normalizeWhitespace(cells[4]);
    if (!maHang) {
        return null;
    }

    const warn = logger
        ? (msg) => logger.warn(`[Dòng ${rowNumber} | ${maHang}] ${msg}`)
        : null;

    const tenMatHang = normalizeWhitespace(cells[1]);
    const giaBan = parseNullableNonNegativeFloat(cells[2], { warn, fieldLabel: 'info.giaBan' });
    const dvt = normalizeWhitespace(cells[3]);
    const tonKho = parseNonNegativeInt(cells[5], {
        defaultValue: 0,
        warn,
        fieldLabel: 'info.tonKho',
    });
    const tonDemo = parseNonNegativeInt(cells[6], {
        defaultValue: 0,
        warn,
        fieldLabel: 'info.tonDemo',
    });
    const ghiChuKho = normalizeWhitespace(cells[7]);
    const isDemoCode = detectDemoCode(maHang);

    const shopee1 = {
        itemId: normalizeChannelId(cells[8]),
        variationId: normalizeChannelId(cells[9]),
        tenSanPham: normalizeWhitespace(cells[10]),
        thongTinPhanLoai: normalizeWhitespace(cells[11]),
        tonKho: parseNullableNonNegativeInt(cells[13], { warn, fieldLabel: 'shopee1.tonKho' }),
        giaBan: parseNullableNonNegativeFloat(cells[14], { warn, fieldLabel: 'shopee1.giaBan' }),
    };

    const tiktok = {
        productId: normalizeChannelId(cells[15]),
        skuId: normalizeChannelId(cells[16]),
        tenSanPham: normalizeWhitespace(cells[17]),
        thongTinPhanLoai: normalizeWhitespace(cells[18]),
        tonKho: parseNullableNonNegativeInt(cells[20], { warn, fieldLabel: 'tiktok.tonKho' }),
        giaBan: parseNullableNonNegativeFloat(cells[21], { warn, fieldLabel: 'tiktok.giaBan' }),
    };

    const title = tenMatHang || maHang;

    return {
        rowNumber,
        maHang,
        title,
        info: {
            maHang,
            nhomHang: normalizeWhitespace(currentNhomHang),
            dvt,
            tenMatHang,
            giaBan,
            tonKho,
            tonDemo,
            isDemoCode,
            ghiChuKho,
        },
        shopee1,
        tiktok,
    };
}

function mapWpTukiItem(node) {
    const meta = node?.fitgearTukiItemMeta || {};
    const info = meta.info || {};
    const link = meta.link || {};
    const shopee1 = meta.shopee1 || {};
    const tiktok = meta.tiktok || {};

    return {
        wpId: toCleanString(node?.id),
        databaseId: Number(node?.databaseId) || 0,
        title: normalizeWhitespace(node?.title),
        slug: toCleanString(node?.slug),
        status: toCleanString(node?.status).toLowerCase(),
        info: {
            maHang: normalizeWhitespace(info.maHang),
            nhomHang: normalizeWhitespace(info.nhomHang),
            dvt: normalizeWhitespace(info.dvt),
            tenMatHang: normalizeWhitespace(info.tenMatHang),
            giaBan: parseNullableNonNegativeFloat(info.giaBan),
            tonKho: parseNonNegativeInt(info.tonKho, { defaultValue: 0 }),
            tonDemo: parseNonNegativeInt(info.tonDemo, { defaultValue: 0 }),
            isDemoCode: Boolean(info.isDemoCode),
            lastSyncedAt: toCleanString(info.lastSyncedAt),
            ghiChuKho: normalizeWhitespace(info.ghiChuKho),
        },
        link: {
            linkStatus: toCleanString(link.linkStatus, 'unlinked') || 'unlinked',
            legacyProductId: toCleanString(link.legacyProductId),
            legacyColorId: toCleanString(link.legacyColorId),
            legacySizeId: toCleanString(link.legacySizeId),
            ghiChu: toCleanString(link.ghiChu),
        },
        shopee1: {
            itemId: normalizeChannelId(shopee1.itemId),
            variationId: normalizeChannelId(shopee1.variationId),
            tonKho: parseNullableNonNegativeInt(shopee1.tonKho),
            tenSanPham: normalizeWhitespace(shopee1.tenSanPham),
            thongTinPhanLoai: normalizeWhitespace(shopee1.thongTinPhanLoai),
            giaBan: parseNullableNonNegativeFloat(shopee1.giaBan),
        },
        tiktok: {
            productId: normalizeChannelId(tiktok.productId),
            skuId: normalizeChannelId(tiktok.skuId),
            tonKho: parseNullableNonNegativeInt(tiktok.tonKho),
            tenSanPham: normalizeWhitespace(tiktok.tenSanPham),
            thongTinPhanLoai: normalizeWhitespace(tiktok.thongTinPhanLoai),
            giaBan: parseNullableNonNegativeFloat(tiktok.giaBan),
        },
    };
}

function buildTukiItemMetaPayload(item, { syncedAt = new Date().toISOString(), includeInitialLink = false } = {}) {
    const info = item?.info || {};
    const shopee1 = item?.shopee1 || {};
    const tiktok = item?.tiktok || {};

    const payload = {
        info: {
            maHang: normalizeWhitespace(info.maHang || item?.maHang),
            nhomHang: normalizeWhitespace(info.nhomHang),
            dvt: normalizeWhitespace(info.dvt),
            tenMatHang: normalizeWhitespace(info.tenMatHang),
            giaBan: info.giaBan ?? null,
            tonKho: parseNonNegativeInt(info.tonKho, { defaultValue: 0 }),
            tonDemo: parseNonNegativeInt(info.tonDemo, { defaultValue: 0 }),
            isDemoCode: Boolean(info.isDemoCode),
            lastSyncedAt: syncedAt,
            ghiChuKho: normalizeWhitespace(info.ghiChuKho),
        },
        shopee1: {
            itemId: normalizeChannelId(shopee1.itemId),
            variationId: normalizeChannelId(shopee1.variationId),
            tonKho: shopee1.tonKho ?? null,
            tenSanPham: normalizeWhitespace(shopee1.tenSanPham),
            thongTinPhanLoai: normalizeWhitespace(shopee1.thongTinPhanLoai),
            giaBan: shopee1.giaBan ?? null,
        },
        tiktok: {
            productId: normalizeChannelId(tiktok.productId),
            skuId: normalizeChannelId(tiktok.skuId),
            tonKho: tiktok.tonKho ?? null,
            tenSanPham: normalizeWhitespace(tiktok.tenSanPham),
            thongTinPhanLoai: normalizeWhitespace(tiktok.thongTinPhanLoai),
            giaBan: tiktok.giaBan ?? null,
        },
    };

    if (includeInitialLink) {
        payload.link = {
            linkStatus: 'unlinked',
        };
    }

    return payload;
}

function buildCreateTukiItemInput(item, { syncedAt = new Date().toISOString() } = {}) {
    const maHang = normalizeWhitespace(item?.info?.maHang || item?.maHang);
    if (!maHang) {
        throw new Error('Thiếu mã hàng (maHang) hợp lệ để tạo mới tuki_item.');
    }

    return {
        title: normalizeWhitespace(item?.title || item?.info?.tenMatHang || maHang),
        status: 'PUBLISH',
        fitgearTukiItemMeta: buildTukiItemMetaPayload(item, {
            syncedAt,
            includeInitialLink: true,
        }),
    };
}

function buildUpdateTukiItemInput(
    item,
    wpId,
    existingWp = null,
    { syncedAt = new Date().toISOString() } = {}
) {
    const targetGlobalId = toCleanString(wpId || existingWp?.wpId);
    const maHang = normalizeWhitespace(item?.info?.maHang || item?.maHang);
    if (!targetGlobalId) {
        throw new Error(`Thiếu GraphQL ID (wpId) hợp lệ để cập nhật mã hàng ${maHang}.`);
    }

    const input = {
        id: targetGlobalId,
        title: normalizeWhitespace(item?.title || item?.info?.tenMatHang || maHang),
        fitgearTukiItemMeta: buildTukiItemMetaPayload(item, {
            syncedAt,
            includeInitialLink: false,
        }),
    };

    if (existingWp && existingWp.status && existingWp.status !== 'publish') {
        input.status = 'PUBLISH';
    }

    return input;
}

module.exports = {
    normalizeWhitespace,
    normalizeChannelId,
    parseSheetNumber,
    parseNonNegativeInt,
    parseNullableNonNegativeInt,
    parseNullableNonNegativeFloat,
    detectDemoCode,
    isSummaryRowLabel,
    detectGroupHeaderRow,
    mapSheetRowToTukiItem,
    mapWpTukiItem,
    buildTukiItemMetaPayload,
    buildCreateTukiItemInput,
    buildUpdateTukiItemInput,
};