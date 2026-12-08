const { LEGACY_ENDPOINTS } = require('../../config/env');
const { postLegacyForm } = require('../../services/legacy-http');

async function fetchLegacyProductPage(page, rows = 1000, logger = null) {
    const parsed = await postLegacyForm(
        LEGACY_ENDPOINTS.GET_PRODUCT,
        { page: String(page), rows: String(rows) },
        { logger, label: `getProduct(page=${page}, rows=${rows})` }
    );
    if (!Array.isArray(parsed?.rows)) {
        throw new Error(`Response getProduct thiếu mảng rows`);
    }
    return {
        rows: parsed.rows,
        total: Number(parsed.total || 0),
    };
}

async function getSize(productId, logger = null) {
    const id = String(productId || '').trim();
    if (!id) return [];
    const parsed = await postLegacyForm(
        LEGACY_ENDPOINTS.GET_SIZE,
        { id },
        { logger, label: `getSize(id=${id})` }
    );
    return Array.isArray(parsed?.rows) ? parsed.rows : [];
}

async function getColor(productId, logger = null) {
    const id = String(productId || '').trim();
    if (!id) return [];
    const parsed = await postLegacyForm(
        LEGACY_ENDPOINTS.GET_COLOR,
        { id },
        { logger, label: `getColor(id=${id})` }
    );
    return Array.isArray(parsed?.rows) ? parsed.rows : [];
}

async function getProductFile(colorId, logger = null) {
    const id = String(colorId || '').trim();
    if (!id) return [];
    const parsed = await postLegacyForm(
        LEGACY_ENDPOINTS.GET_PRODUCT_FILE,
        { id },
        { logger, label: `getProductFile(colorId=${id})` }
    );
    return Array.isArray(parsed?.rows) ? parsed.rows : [];
}

async function fetchProductVariantsAndImages(productId, logger = null) {
    const [sizes, rawColors] = await Promise.all([
        getSize(productId, logger),
        getColor(productId, logger),
    ]);

    const colors = await Promise.all(
        rawColors.map(async (color) => {
            const colorId = String(color?.id ?? '').trim();
            const images = colorId ? await getProductFile(colorId, logger) : [];
            return {
                ...color,
                images,
            };
        })
    );

    return { sizes, colors };
}

module.exports = {
    fetchLegacyProductPage,
    getSize,
    getColor,
    getProductFile,
    fetchProductVariantsAndImages,
};
