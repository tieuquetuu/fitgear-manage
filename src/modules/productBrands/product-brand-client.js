const rawConfig = require('../../config/env');
const legacyHttp = require('../../services/legacy-http');
const wpGraphql = require('../../services/wp-graphql');

const config = rawConfig?.config || rawConfig || {};

const GET_PRODUCT_BRANDS_QUERY = `
  query GetProductBrands($first: Int!, $after: String) {
    productBrands(first: $first, after: $after, where: { hideEmpty: false }) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        databaseId
        name
        slug
        fitgearLegacyProductBrandMeta {
          info {
            name
            id
            key
            published
            isSale
            image
            link
            parent
          }
          google {
            title
            keywords
            description
          }
        }
      }
    }
  }
`;

const CREATE_PRODUCT_BRAND_MUTATION = `
  mutation CreateProductBrand($input: CreateProductBrandInput!) {
    createProductBrand(input: $input) {
      productBrand {
        id
        databaseId
        name
        slug
      }
    }
  }
`;

const UPDATE_PRODUCT_BRAND_MUTATION = `
  mutation UpdateProductBrand($input: UpdateProductBrandInput!) {
    updateProductBrand(input: $input) {
      productBrand {
        id
        databaseId
        name
        slug
      }
    }
  }
`;

async function callWpGraphql(query, variables = {}) {
    const requestFn =
        wpGraphql?.graphqlRequest ||
        wpGraphql?.wpGraphqlRequest ||
        wpGraphql?.request;

    if (typeof requestFn !== 'function') {
        throw new Error(
            `Không tìm thấy graphqlRequest trong src/services/wp-graphql.js (exports: ${Object.keys(wpGraphql || {}).join(', ')})`
        );
    }

    return requestFn(query, variables);
}

async function fetchLegacyBrandsRaw() {
    const endpoint =
        config.LEGACY_PRODUCT_BRANDS_ENDPOINT ||
        config.LEGACY_ENDPOINTS?.PRODUCT_BRANDS ||
        config.LEGACY_ENDPOINTS?.GET_PRODUCT_BRANDS ||
        process.env.LEGACY_PRODUCT_BRANDS_ENDPOINT;

    if (!endpoint) {
        throw new Error('Thiếu cấu hình LEGACY_PRODUCT_BRANDS_ENDPOINT trong .env / src/config/env.js');
    }

    if (typeof legacyHttp?.ensureLegacySession === 'function') {
        await legacyHttp.ensureLegacySession();
    }

    if (typeof legacyHttp?.postLegacyForm === 'function') {
        return legacyHttp.postLegacyForm(endpoint, {});
    }

    throw new Error(
        `Không tìm thấy postLegacyForm trong src/services/legacy-http.js (exports: ${Object.keys(legacyHttp || {}).join(', ')})`
    );
}

async function fetchWpBrandsPage({ first = 100, after = null } = {}) {
    const data = await callWpGraphql(GET_PRODUCT_BRANDS_QUERY, { first, after });

    return (
        data?.productBrands || {
            nodes: [],
            pageInfo: { hasNextPage: false, endCursor: null },
        }
    );
}

async function createWpBrand(input) {
    const data = await callWpGraphql(CREATE_PRODUCT_BRAND_MUTATION, { input });
    return data?.createProductBrand?.productBrand || null;
}

async function updateWpBrand(input) {
    const data = await callWpGraphql(UPDATE_PRODUCT_BRAND_MUTATION, { input });
    return data?.updateProductBrand?.productBrand || null;
}

module.exports = {
    GET_PRODUCT_BRANDS_QUERY,
    CREATE_PRODUCT_BRAND_MUTATION,
    UPDATE_PRODUCT_BRAND_MUTATION,
    fetchLegacyBrandsRaw,
    fetchWpBrandsPage,
    createWpBrand,
    updateWpBrand,
};