const fs = require('fs');
const path = require('path');
const rawConfig = require('../../../config/env');
const { fetchWpBrandsPage } = require('../product-brand-client');
const { mapWpBrand } = require('../product-brand-mapper');

const config = rawConfig?.config || rawConfig || {};

function saveJson(filePath, data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

async function stepFetchWp({ outputFile, pageSize, log } = {}) {
    const first = Number(pageSize || config.WP_PAGE_SIZE || 100);
    const nodes = [];
    let after = null;
    let hasNextPage = true;

    log?.info?.('Đang tải danh sách product_brand từ WordPress CMS...');

    while (hasNextPage) {
        const conn = await fetchWpBrandsPage({ first, after });
        const pageNodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
        nodes.push(...pageNodes);

        hasNextPage = Boolean(conn?.pageInfo?.hasNextPage);
        after = conn?.pageInfo?.endCursor || null;
    }

    const items = nodes.map(mapWpBrand);

    const payload = {
        fetchedAt: new Date().toISOString(),
        source: 'wp-graphql',
        total: items.length,
        items,
    };

    if (outputFile) {
        saveJson(outputFile, payload);
    }

    log?.info?.(`Đã tải ${items.length} thương hiệu hiện có trên WordPress.`);
    return payload;
}

module.exports = {
    stepFetchWp,
    fetchWpBrands: stepFetchWp,
};