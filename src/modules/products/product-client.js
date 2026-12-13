const { LEGACY_ENDPOINTS, LEGACY_PAGE_ROWS } = require('../../config/env');
const {
    ensureLegacySession,
    postLegacyForm,
    fetchLegacyPaginatedRows,
} = require('../../services/legacy-http');
const { graphqlRequest } = require('../../services/wp-graphql');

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

const GET_PRODUCT_BY_LEGACY_ID_QUERY = `
  ${PRODUCT_NODE_FRAGMENT}
  query GetProductByLegacyId($legacyId: ID!) {
    product(id: $legacyId, idType: LEGACY_PRODUCT_ID) {
      ...ProductNodeFields
    }
  }
`;

const GET_PRODUCTS_BY_LEGACY_IDS_QUERY = `
  ${PRODUCT_NODE_FRAGMENT}
  query GetProductsByLegacyIds($first: Int!, $legacyIds: [String]!) {
    products(
      first: $first
      where: { fitgearLegacyProductMeta: { id: $legacyIds } }
    ) {
      nodes {
        ...ProductNodeFields
      }
    }
  }
`;

const GET_PRODUCTS_SUMMARY_BY_LEGACY_IDS_QUERY = `
  query GetProductsSummaryByLegacyIds($first: Int!, $legacyIds: [String]!) {
    products(
      first: $first
      where: { fitgearLegacyProductMeta: { id: $legacyIds } }
    ) {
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

function isUncertainCreateTimeoutError(err) {
    const message = String(err?.message || err || '');
    const code = String(err?.code || err?.cause?.code || '');
    const combined = `${code} ${message}`;

    return (
        /\b(?:502|503|504)\b/i.test(combined) ||
        /gateway\s*time-?out|bad\s*gateway|service\s*unavailable/i.test(combined) ||
        /ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|UND_ERR_CONNECT_TIMEOUT/i.test(
            combined
        ) ||
        /socket\s*hang\s*up|fetch\s*failed|network\s*error|timeout|aborted/i.test(combined) ||
        /đã tồn tại trên hệ thống/i.test(combined)
    );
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

async function fetchWpProductsPage({ first = 20, after = null, logger = null } = {}) {
    let currentFirst = Math.max(1, Number(first) || 20);

    while (true) {
        try {
            const data = await graphqlRequest(
                GET_PRODUCTS_PAGE_QUERY,
                { first: currentFirst, after },
                {
                    logger,
                    label: `FetchWpProductsPage(first=${currentFirst})`,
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
            const isGatewayOrTimeout = /HTTP 502|HTTP 504|timeout|ECONNRESET|socket hang up/i.test(
                String(err?.message || '')
            );
            if (isGatewayOrTimeout && currentFirst > 5) {
                const nextFirst = Math.max(5, Math.floor(currentFirst / 2));
                if (logger) {
                    logger.warn(
                        `Trang dữ liệu quá nặng (first=${currentFirst}), tự động giảm xuống first=${nextFirst} và thử lại...`
                    );
                }
                currentFirst = nextFirst;
                continue;
            }
            throw err;
        }
    }
}

async function fetchWpProductByLegacyId(legacyId, { logger = null } = {}) {
    const cleanId = String(legacyId || '').trim();
    if (!cleanId) return null;

    try {
        const data = await graphqlRequest(
            GET_PRODUCT_BY_LEGACY_ID_QUERY,
            { legacyId: cleanId },
            { logger, label: `FetchWpProductByLegacyId(#${cleanId})`, timeoutMs: 45000 }
        );
        return data?.product || null;
    } catch (err) {
        if (/no product was found|not found|không tìm thấy/i.test(err.message)) {
            return null;
        }
        throw err;
    }
}

async function fetchWpProductsByLegacyIds(legacyIds = [], { batchSize = 8, logger = null } = {}) {
    const uniqueIds = [...new Set(legacyIds.map((id) => String(id || '').trim()).filter(Boolean))];
    if (uniqueIds.length === 0) return [];

    const safeBatchSize = Math.max(1, Math.min(Number(batchSize) || 8, 8));

    async function fetchChunkWithAdaptiveSplit(chunk) {
        if (chunk.length === 0) return [];

        const first = Math.max(chunk.length * 2, 16);
        try {
            const data = await graphqlRequest(
                GET_PRODUCTS_BY_LEGACY_IDS_QUERY,
                { first, legacyIds: chunk },
                {
                    logger,
                    label: `FetchWpProductsByLegacyIds(batch=${chunk.length})`,
                    timeoutMs: 45000,
                    retries: chunk.length > 1 ? 0 : 1,
                }
            );
            return Array.isArray(data?.products?.nodes) ? data.products.nodes : [];
        } catch (err) {
            const isGatewayOrTimeout = /\b(?:502|503|504)\b|timeout|aborted|socket\s*hang\s*up/i.test(
                String(err?.message || '')
            );

            if (isGatewayOrTimeout && chunk.length > 1) {
                const mid = Math.ceil(chunk.length / 2);
                logger?.warn?.(
                    `Batch ${chunk.length} sản phẩm gây quá tải PHP-FPM (${err.message.split('\n')[0]}) -> tự động chia nhỏ thành ${mid} + ${chunk.length - mid}...`
                );
                const leftNodes = await fetchChunkWithAdaptiveSplit(chunk.slice(0, mid));
                const rightNodes = await fetchChunkWithAdaptiveSplit(chunk.slice(mid));
                return [...leftNodes, ...rightNodes];
            }

            if (chunk.length === 1) {
                logger?.warn?.(
                    `Truy vấn batch 1 ID (#${chunk[0]}) lỗi -> chuyển sang truy vấn đơn lẻ LEGACY_PRODUCT_ID...`
                );
                const singleNode = await fetchWpProductByLegacyId(chunk[0], { logger });
                return singleNode ? [singleNode] : [];
            }

            throw err;
        }
    }

    const allNodes = [];
    for (let i = 0; i < uniqueIds.length; i += safeBatchSize) {
        const batch = uniqueIds.slice(i, i + safeBatchSize);
        const nodes = await fetchChunkWithAdaptiveSplit(batch);
        allNodes.push(...nodes);
    }

    return allNodes;
}

async function fetchWpProductsSummaryByLegacyIds(
    legacyIds = [],
    { batchSize = 20, logger = null } = {}
) {
    const uniqueIds = [...new Set(legacyIds.map((id) => String(id || '').trim()).filter(Boolean))];
    if (uniqueIds.length === 0) return [];

    const allNodes = [];
    for (let i = 0; i < uniqueIds.length; i += batchSize) {
        const batch = uniqueIds.slice(i, i + batchSize);
        const first = Math.max(batch.length * 2, 40);
        const data = await graphqlRequest(
            GET_PRODUCTS_SUMMARY_BY_LEGACY_IDS_QUERY,
            { first, legacyIds: batch },
            {
                logger,
                label: `FetchWpProductsSummaryByLegacyIds(batch=${batch.length})`,
                timeoutMs: 45000,
            }
        );
        const nodes = Array.isArray(data?.products?.nodes) ? data.products.nodes : [];
        allNodes.push(...nodes);
    }

    return allNodes;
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
    GET_PRODUCTS_PAGE_QUERY,
    GET_PRODUCT_BY_LEGACY_ID_QUERY,
    GET_PRODUCTS_BY_LEGACY_IDS_QUERY,
    GET_PRODUCTS_SUMMARY_BY_LEGACY_IDS_QUERY,
    CREATE_PRODUCT_MUTATION,
    UPDATE_PRODUCT_MUTATION,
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