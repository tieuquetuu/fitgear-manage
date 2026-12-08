const fs = require('fs');
const path = require('path');
const { fetchLegacyBrandsRaw } = require('../product-brand-client');
const { mapLegacyBrandList } = require('../product-brand-mapper');

function saveJson(filePath, data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

async function stepFetchLegacy({ outputFile, log } = {}) {
    log?.info?.('Đang tải danh sách thương hiệu từ website cũ...');
    const raw = await fetchLegacyBrandsRaw();
    const items = mapLegacyBrandList(raw);

    const payload = {
        fetchedAt: new Date().toISOString(),
        source: 'legacy',
        total: items.length,
        items,
    };

    if (outputFile) {
        saveJson(outputFile, payload);
    }

    log?.info?.(`Đã tải ${items.length} thương hiệu từ website cũ.`);
    return payload;
}

module.exports = {
    stepFetchLegacy,
    fetchLegacyBrands: stepFetchLegacy,
};