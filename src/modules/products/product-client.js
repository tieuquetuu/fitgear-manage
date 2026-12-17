const { LEGACY_ENDPOINTS, LEGACY_PAGE_ROWS } = require('../../config/env');
const {
    ensureLegacySession,
    postLegacyForm,
    fetchLegacyPaginatedRows,
} = require('../../services/legacy-http');
const { graphqlRequest } = require('../../services/wp-graphql');

const MAX_WP_BATCH_SIZE = 100;

const PRODUCT_SYNC_LIGHT_FRAGMENT = `
  fragment ProductSyncLightFields on Product {
    id
    databaseId
    name
    slug
    featured
    catalogVisibility
    ... on ProductWithPricing {
      regularPrice(format: RAW)
      salePrice(format: RAW)
    }
    ... on InventoriedProduct {
      stockStatus
    }
    productCategories(first: 50) {
      nodes {
        databaseId
        slug
      }
    }
    productBrands(first: 50) {
      nodes {
        databaseId
        slug
      }
    }
    fitgearLegacyProductMeta {
      info {
        id
        userId
        stock
        price
        priceRegular
        priceSale
        url
        thumbnailSrc
        published
        hot
        homeSale
        homeSapve
        showSize
      }
      description {
        title
        title2
        categoryId
        brandId
        warranty
        status
        gift
        linkYt
      }
      sizes {
        name
        id
        productId
        default
        kho
        price
        priceRegular
        priceSale
        thumbnailSrc
        tukiCode
      }
      colors {
        name
        id
        productId
        color
        default
        stock
        kho
        tukiCode
        price
        priceRegular
        priceSale
        files {
          id
          name
          colorId
          src
          ordering
        }
      }
    }
  }
`;

const PRODUCT_NODE_FRAGMENT = `
  fragment ProductNodeFields on Product {
    id
    databaseId
    name
    slug
    description
    featured
    catalogVisibility
    ... on ProductWithPricing {
      price(format: RAW)
      regularPrice(format: RAW)
      salePrice(format: RAW)
    }
    ... on InventoriedProduct {
      stockStatus
      manageStock
      stockQuantity
    }
    ... on ProductWithAttributes {
      attributes(first: 50) {
        nodes {
          name
          options
          visible
        }
      }
    }
    image {
      databaseId
      sourceUrl
    }
    galleryImages(first: 50) {
      nodes {
        databaseId
        sourceUrl
      }
    }
    productCategories(first: 50) {
      nodes {
        databaseId
        slug
      }
    }
    productBrands(first: 50) {
      nodes {
        databaseId
        slug
      }
    }
    fitgearLegacyProductMeta {
      info {
        id
        userId
        stock
        price
        priceRegular
        priceSale
        url
        thumbnailSrc
        published
        hot
        homeSale
        homeSapve
        showSize
      }
      description {
        title
        title2
        categoryId
        brandId
        warranty
        status
        gift
        linkYt
        content
        contentKt
      }
      google {
        title
        keywords
        description
      }
      sizes {
        name
        id
        productId
        default
        kho
        price
        priceRegular
        priceSale
        thumbnailSrc
        tukiCode
      }
      colors {
        name
        id
        productId
        color
        default
        stock
        kho
        tukiCode
        price
        priceRegular
        priceSale
        files {
          id
          name
          colorId
          src
          ordering
        }
      }
    }
  }
`;

const GET_PRODUCTS_PAGE_LIGHT_QUERY = `
  ${PRODUCT_SYNC_LIGHT_FRAGMENT}
  query GetProductsPageLight($first: Int!, $after: String) {
    products(first: $first, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ...ProductSyncLightFields
      }
    }
  }
`;

const GET_PRODUCTS_PAGE_QUERY = `
  ${PRODUCT_NODE_FRAGMENT}
  query GetProductsPage($first: Int!, $after: String) {
    products(first: $first, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ...ProductNodeFields
      }
    }
  }
`;

const GET_PRODUCT_BY_LEGACY_ID_LIGHT_QUERY = `
  ${PRODUCT_SYNC_LIGHT_FRAGMENT}
  query GetProductByLegacyIdLight($legacyId: ID!) {
    product(id: $legacyId, idType: LEGACY_PRODUCT_ID) {
      ...ProductSyncLightFields
    }
  }
`;

const GET_PRODUCT_BY_LEGACY_ID_QUERY = `
  ${PRODUCT_NODE_FRAGMENT}
  query GetProductByLegacyId($legacyId: ID!) {
    product(id: $legacyId, idType: LEGACY_PRODUCT_ID) {
      ...ProductNodeFields
    }
  }
`;

const GET_PRODUCTS_BY_LEGACY_IDS_LIGHT_QUERY = `
  ${PRODUCT_SYNC_LIGHT_FRAGMENT}
  query GetProductsByLegacyIdsLight($first: Int!, $after: String, $legacyIds: [String]!) {
    products(
      first: $first
      after: $after
      where: { fitgearLegacyProductMeta: { id: $legacyIds } }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ...ProductSyncLightFields
      }
    }
  }
`;

const GET_PRODUCTS_BY_LEGACY_IDS_QUERY = `
  ${PRODUCT_NODE_FRAGMENT}
  query GetProductsByLegacyIds($first: Int!, $after: String, $legacyIds: [String]!) {
    products(
      first: $first
      after: $after
      where: { fitgearLegacyProductMeta: { id: $legacyIds } }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ...ProductNodeFields
      }
    }
  }
`;

const GET_PRODUCTS_SUMMARY_BY_LEGACY_IDS_QUERY = `
  query GetProductsSummaryByLegacyIds($first: Int!, $after: String, $legacyIds: [String]!) {
    products(
      first: $first
      after: $after
      where: { fitgearLegacyProductMeta: { id: $legacyIds } }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        databaseId
        name
        slug
        fitgearLegacyProductMeta {
          info {
            id
          }
        }
      }
    }
  }
`;

const CREATE_PRODUCT_MUTATION = `
  mutation CreateProduct($input: CreateProductInput!) {
    createProduct(input: $input) {
      product {
        id
        databaseId
        name
        slug
        productCategories(first: 20) {
          nodes {
            databaseId
            name
          }
        }
        productBrands(first: 20) {
          nodes {
            databaseId
            name
          }
        }
        fitgearLegacyProductMeta {
          info {
            id
          }
        }
      }
    }
  }
`;

const UPDATE_PRODUCT_MUTATION = `
  mutation UpdateProduct($input: UpdateProductInput!) {
    updateProduct(input: $input) {
      product {
        id
        databaseId
        name
        slug
        productCategories(first: 20) {
          nodes {
            databaseId
            name
          }
        }
        productBrands(first: 20) {
          nodes {
            databaseId
            name
          }
        }
        fitgearLegacyProductMeta {
          info {
            id
          }
        }
      }
    }
  }
`;

function extractRowsArray(payload) {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.rows)) return payload.rows;
    if (Array.isArray(payload?.data)) return payload.data;
    return [];
}

function normalizeUniqueIds(legacyIds = []) {
    return [...new Set((Array.isArray(legacyIds) ? legacyIds : []).map((id) => String(id || '').trim()).filter(Boolean))];
}

function dedupeWpNodes(nodes = []) {
    const seen = new Set();
    const result = [];
    for (const node of Array.isArray(nodes) ? nodes : []) {
        if (!node || typeof node !== 'object') continue;
        const dbId = Number(node.databaseId);
        const key = Number.isInteger(dbId) && dbId > 0 ? `db:${dbId}` : `id:${String(node.id || '').trim()}`;
        if (!key || key === 'id:' || seen.has(key)) continue;
        seen.add(key);
        result.push(node);
    }
    return result;
}

function isOverloadOrTimeoutError(err) {
    const message = String(err?.message || err || '');
    const code = String(err?.code || err?.cause?.code || '');
    const combined = `${code} ${message}`;

    return (
        /\b(?:502|503|504)\b/i.test(combined) ||
        /gateway\s*time-?out|bad\s*gateway|service\s*unavailable/i.test(combined) ||
        /allowed\s*memory\s*size|maximum\s*execution\s*time/i.test(combined) ||
        /ETIMEDOUT|ECONNRESET|ECONNREFUSED|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|UND_ERR_CONNECT_TIMEOUT/i.test(
            combined
        ) ||
        /socket\s*hang\s*up|timeout|aborted/i.test(combined)
    );
}

function isUncertainCreateTimeoutError(err) {
    const message = String(err?.message || err || '');
    const code = String(err?.code || err?.cause?.code || '');
    const combined = `${code} ${message}`;

    return (
        isOverloadOrTimeoutError(err) ||
        /EAI_AGAIN|fetch\s*failed|network\s*error/i.test(combined) ||
        /đã tồn tại trên hệ thống/i.test(combined)
    );
}

async function fetchConnectionAllPages({
                                           query,
                                           baseVariables = {},
                                           first,
                                           labelPrefix,
                                           timeoutMs = 60000,
                                           retries = 0,
                                           maxPages = 20,
                                           logger = null,
                                       }) {
    const collected = [];
    let after = null;
    let hasNextPage = true;
    let page = 1;

    while (hasNextPage) {
        const data = await graphqlRequest(
            query,
            {
                ...baseVariables,
                first,
                after,
            },
            {
                logger,
                label: page === 1 ? labelPrefix : `${labelPrefix} [page=${page}]`,
                timeoutMs,
                retries,
            }
        );

        const conn = data?.products;
        const nodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
        collected.push(...nodes);

        const pageInfo = conn?.pageInfo;
        const nextHasPage = Boolean(pageInfo?.hasNextPage);
        const nextCursor = pageInfo?.endCursor ? String(pageInfo.endCursor) : null;

        if (!nextHasPage || !nextCursor || nextCursor === after) {
            hasNextPage = false;
            break;
        }

        if (page >= maxPages) {
            logger?.warn?.(
                `${labelPrefix}: đạt giới hạn an toàn ${maxPages} trang trong cùng 1 batch (có thể tồn tại nhiều bản ghi trùng legacy ID).`
            );
            break;
        }

        after = nextCursor;
        page += 1;
    }

    return collected;
}

async function fetchLegacyProductsRaw({ onlyId = '', limit = 0, logger = null } = {}) {
    const endpoint = LEGACY_ENDPOINTS.GET_PRODUCT;
    if (!endpoint) {
        throw new Error('Thiếu cấu hình LEGACY_GET_PRODUCT_ENDPOINT trong .env');
    }

    await ensureLegacySession({ logger });
    return fetchLegacyPaginatedRows(endpoint, {
        rowsPerPage: LEGACY_PAGE_ROWS,
        onlyId,
        limit,
        logger,
        labelPrefix: 'FetchLegacyProducts',
    });
}

async function fetchLegacyProductSizes(legacyProductId, { logger = null } = {}) {
    const payload = await postLegacyForm(
        LEGACY_ENDPOINTS.GET_SIZE,
        { id: String(legacyProductId) },
        { logger, label: `GetSize(product=#${legacyProductId})` }
    );
    return extractRowsArray(payload);
}

async function fetchLegacyProductColors(legacyProductId, { logger = null } = {}) {
    const payload = await postLegacyForm(
        LEGACY_ENDPOINTS.GET_COLOR,
        { id: String(legacyProductId) },
        { logger, label: `GetColor(product=#${legacyProductId})` }
    );
    return extractRowsArray(payload);
}

async function fetchLegacyProductFiles(legacyColorId, { logger = null } = {}) {
    const cleanColorId = String(legacyColorId || '').trim();
    if (!cleanColorId || cleanColorId === '0') return [];

    const payload = await postLegacyForm(
        LEGACY_ENDPOINTS.GET_PRODUCT_FILE,
        { id: cleanColorId },
        { logger, label: `GetProductFile(color=#${cleanColorId})` }
    );
    return extractRowsArray(payload);
}

async function fetchWpProductsPage({ first = MAX_WP_BATCH_SIZE, after = null, full = false, logger = null } = {}) {
    let currentFirst = Math.max(1, Math.min(Number(first) || MAX_WP_BATCH_SIZE, MAX_WP_BATCH_SIZE));
    const query = full ? GET_PRODUCTS_PAGE_QUERY : GET_PRODUCTS_PAGE_LIGHT_QUERY;
    const modeTag = full ? 'full' : 'light';

    while (true) {
        try {
            const data = await graphqlRequest(
                query,
                { first: currentFirst, after },
                {
                    logger,
                    label: `FetchWpProductsPage(${modeTag}, first=${currentFirst})`,
                    timeoutMs: 60000,
                    maxAttempts: currentFirst > 5 ? 1 : 3,
                }
            );

            return (
                data?.products || {
                    nodes: [],
                    pageInfo: { hasNextPage: false, endCursor: null },
                }
            );
        } catch (err) {
            if (isOverloadOrTimeoutError(err) && currentFirst > 5) {
                const nextFirst = Math.max(5, Math.floor(currentFirst / 2));
                logger?.warn?.(
                    `Trang dữ liệu quá nặng (${modeTag}, first=${currentFirst}), tự động giảm xuống first=${nextFirst} và thử lại...`
                );
                currentFirst = nextFirst;
                continue;
            }
            throw err;
        }
    }
}

async function fetchWpProductByLegacyId(legacyId, { full = false, logger = null } = {}) {
    const cleanId = String(legacyId || '').trim();
    if (!cleanId) return null;

    const query = full ? GET_PRODUCT_BY_LEGACY_ID_QUERY : GET_PRODUCT_BY_LEGACY_ID_LIGHT_QUERY;
    const modeTag = full ? 'full' : 'light';

    try {
        const data = await graphqlRequest(
            query,
            { legacyId: cleanId },
            { logger, label: `FetchWpProductByLegacyId(${modeTag}, #${cleanId})`, timeoutMs: 45000 }
        );
        return data?.product || null;
    } catch (err) {
        if (/no product was found|not found|không tìm thấy/i.test(err.message)) {
            return null;
        }
        throw err;
    }
}

async function fetchWpProductsByLegacyIds(
    legacyIds = [],
    { batchSize = MAX_WP_BATCH_SIZE, full = false, logger = null, onBatchComplete = null } = {}
) {
    const uniqueIds = normalizeUniqueIds(legacyIds);
    if (uniqueIds.length === 0) return [];

    const safeBatchSize = Math.max(1, Math.min(Number(batchSize) || MAX_WP_BATCH_SIZE, MAX_WP_BATCH_SIZE));
    const query = full ? GET_PRODUCTS_BY_LEGACY_IDS_QUERY : GET_PRODUCTS_BY_LEGACY_IDS_LIGHT_QUERY;
    const modeTag = full ? 'full' : 'light';

    async function fetchChunkWithAdaptiveSplit(chunk) {
        if (chunk.length === 0) return [];

        const first = Math.min(Math.max(1, chunk.length), MAX_WP_BATCH_SIZE);
        try {
            return await fetchConnectionAllPages({
                query,
                baseVariables: { legacyIds: chunk },
                first,
                labelPrefix: `FetchWpProductsByLegacyIds(${modeTag}, batch=${chunk.length})`,
                timeoutMs: 60000,
                retries: chunk.length > 1 ? 0 : 1,
                logger,
            });
        } catch (err) {
            if (isOverloadOrTimeoutError(err) && chunk.length > 1) {
                const mid = Math.ceil(chunk.length / 2);
                const shortErr = String(err.message || err).split('\n')[0];
                logger?.warn?.(
                    `Batch ${chunk.length} sản phẩm (${modeTag}) gây quá tải PHP-FPM (${shortErr}) -> tự động chia nhỏ thành ${mid} + ${chunk.length - mid}...`
                );
                const leftNodes = await fetchChunkWithAdaptiveSplit(chunk.slice(0, mid));
                const rightNodes = await fetchChunkWithAdaptiveSplit(chunk.slice(mid));
                return [...leftNodes, ...rightNodes];
            }

            if (chunk.length === 1) {
                logger?.warn?.(
                    `Truy vấn batch 1 ID (#${chunk[0]}, ${modeTag}) lỗi -> chuyển sang truy vấn đơn lẻ LEGACY_PRODUCT_ID...`
                );
                const singleNode = await fetchWpProductByLegacyId(chunk[0], { full, logger });
                return singleNode ? [singleNode] : [];
            }

            throw err;
        }
    }

    const totalBatches = Math.ceil(uniqueIds.length / safeBatchSize);
    const allNodes = [];

    for (let i = 0; i < uniqueIds.length; i += safeBatchSize) {
        const batchIndex = Math.floor(i / safeBatchSize) + 1;
        const batch = uniqueIds.slice(i, i + safeBatchSize);
        const nodes = await fetchChunkWithAdaptiveSplit(batch);
        allNodes.push(...nodes);

        if (typeof onBatchComplete === 'function') {
            onBatchComplete({
                batchIndex,
                totalBatches,
                batchIdsCount: batch.length,
                batchNodesCount: nodes.length,
                totalCollected: allNodes.length,
            });
        }
    }

    return dedupeWpNodes(allNodes);
}

async function fetchWpProductsSummaryByLegacyIds(
    legacyIds = [],
    { batchSize = MAX_WP_BATCH_SIZE, logger = null } = {}
) {
    const uniqueIds = normalizeUniqueIds(legacyIds);
    if (uniqueIds.length === 0) return [];

    const safeBatchSize = Math.max(1, Math.min(Number(batchSize) || MAX_WP_BATCH_SIZE, MAX_WP_BATCH_SIZE));

    async function fetchSummaryChunkWithAdaptiveSplit(chunk) {
        if (chunk.length === 0) return [];

        const first = Math.min(Math.max(1, chunk.length), MAX_WP_BATCH_SIZE);
        try {
            return await fetchConnectionAllPages({
                query: GET_PRODUCTS_SUMMARY_BY_LEGACY_IDS_QUERY,
                baseVariables: { legacyIds: chunk },
                first,
                labelPrefix: `FetchWpProductsSummaryByLegacyIds(batch=${chunk.length})`,
                timeoutMs: 45000,
                retries: chunk.length > 1 ? 0 : 1,
                logger,
            });
        } catch (err) {
            if (isOverloadOrTimeoutError(err) && chunk.length > 1) {
                const mid = Math.ceil(chunk.length / 2);
                const shortErr = String(err.message || err).split('\n')[0];
                logger?.warn?.(
                    `Pre-check batch ${chunk.length} ID gây quá tải (${shortErr}) -> tự động chia nhỏ thành ${mid} + ${chunk.length - mid}...`
                );
                const leftNodes = await fetchSummaryChunkWithAdaptiveSplit(chunk.slice(0, mid));
                const rightNodes = await fetchSummaryChunkWithAdaptiveSplit(chunk.slice(mid));
                return [...leftNodes, ...rightNodes];
            }

            if (chunk.length === 1) {
                logger?.warn?.(
                    `Pre-check batch 1 ID (#${chunk[0]}) lỗi -> chuyển sang truy vấn đơn lẻ LEGACY_PRODUCT_ID...`
                );
                const singleNode = await fetchWpProductByLegacyId(chunk[0], { full: false, logger });
                return singleNode ? [singleNode] : [];
            }

            throw err;
        }
    }

    const allNodes = [];
    for (let i = 0; i < uniqueIds.length; i += safeBatchSize) {
        const batch = uniqueIds.slice(i, i + safeBatchSize);
        const nodes = await fetchSummaryChunkWithAdaptiveSplit(batch);
        allNodes.push(...nodes);
    }

    return dedupeWpNodes(allNodes);
}

async function createWpProduct(input, { logger = null, timeoutMs = 180000 } = {}) {
    const legacyId = input?.fitgearLegacyProductMeta?.info?.id || '';
    const label = `CreateProduct(#${legacyId}: ${input?.name || ''})`;

    try {
        const data = await graphqlRequest(
            CREATE_PRODUCT_MUTATION,
            { input },
            {
                logger,
                label,
                timeoutMs,
                maxAttempts: 1,
                retries: 0,
                retryAttempts: 0,
            }
        );
        return data?.createProduct?.product || null;
    } catch (err) {
        if (isUncertainCreateTimeoutError(err)) {
            err.isDeferredCreateCandidate = true;
        }
        throw err;
    }
}

async function updateWpProduct(input, { logger = null, timeoutMs = 180000 } = {}) {
    const legacyId = input?.fitgearLegacyProductMeta?.info?.id || '';
    const targetId = input?.id || '';
    const label = `UpdateProduct(#${legacyId} -> WP #${targetId}: ${input?.name || ''})`;
    const data = await graphqlRequest(
        UPDATE_PRODUCT_MUTATION,
        { input },
        {
            logger,
            label,
            timeoutMs,
            maxAttempts: 1,
            retries: 0,
            retryAttempts: 0,
        }
    );
    return data?.updateProduct?.product || null;
}

module.exports = {
    MAX_WP_BATCH_SIZE,
    GET_PRODUCTS_PAGE_LIGHT_QUERY,
    GET_PRODUCTS_PAGE_QUERY,
    GET_PRODUCT_BY_LEGACY_ID_LIGHT_QUERY,
    GET_PRODUCT_BY_LEGACY_ID_QUERY,
    GET_PRODUCTS_BY_LEGACY_IDS_LIGHT_QUERY,
    GET_PRODUCTS_BY_LEGACY_IDS_QUERY,
    GET_PRODUCTS_SUMMARY_BY_LEGACY_IDS_QUERY,
    CREATE_PRODUCT_MUTATION,
    UPDATE_PRODUCT_MUTATION,
    isOverloadOrTimeoutError,
    isUncertainCreateTimeoutError,
    fetchLegacyProductsRaw,
    fetchLegacyProductSizes,
    fetchLegacyProductColors,
    fetchLegacyProductFiles,
    fetchWpProductsPage,
    fetchWpProductByLegacyId,
    fetchWpProductsByLegacyIds,
    fetchWpProductsSummaryByLegacyIds,
    createWpProduct,
    updateWpProduct,
};