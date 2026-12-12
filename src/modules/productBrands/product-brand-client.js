const { LEGACY_ENDPOINTS } = require('../../config/env');
const { ensureLegacySession, postLegacyForm } = require('../../services/legacy-http');
const { graphqlRequest } = require('../../services/wp-graphql');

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
        image {
          databaseId
          sourceUrl
        }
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
        image {
          databaseId
          sourceUrl
        }
        fitgearLegacyProductBrandMeta {
          info {
            id
            name
            key
            image
          }
        }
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
        image {
          databaseId
          sourceUrl
        }
        fitgearLegacyProductBrandMeta {
          info {
            id
            name
            key
            image
          }
        }
      }
    }
  }
`;

async function fetchLegacyBrandsRaw({ logger = null } = {}) {
    const endpoint = LEGACY_ENDPOINTS.GET_PRODUCT_BRANDS;
    if (!endpoint) {
        throw new Error('Thiếu cấu hình LEGACY_PRODUCT_BRANDS_ENDPOINT trong .env');
    }

    await ensureLegacySession({ logger });
    return postLegacyForm(endpoint, {}, { logger, label: 'FetchLegacyProductBrands' });
}

async function fetchWpBrandsPage({ first = 100, after = null, logger = null } = {}) {
    const data = await graphqlRequest(
        GET_PRODUCT_BRANDS_QUERY,
        { first, after },
        { logger, label: `FetchWpProductBrands(first=${first})` }
    );

    return (
        data?.productBrands || {
            nodes: [],
            pageInfo: { hasNextPage: false, endCursor: null },
        }
    );
}

async function createWpBrand(input, { logger = null } = {}) {
    const legacyId = input?.fitgearLegacyProductBrandMeta?.info?.id || '';
    const label = `CreateProductBrand(#${legacyId}: ${input?.name || ''})`;
    const data = await graphqlRequest(CREATE_PRODUCT_BRAND_MUTATION, { input }, { logger, label });
    return data?.createProductBrand?.productBrand || null;
}

async function updateWpBrand(input, { logger = null } = {}) {
    const legacyId = input?.fitgearLegacyProductBrandMeta?.info?.id || '';
    const label = `UpdateProductBrand(#${legacyId}: ${input?.name || ''})`;
    const data = await graphqlRequest(UPDATE_PRODUCT_BRAND_MUTATION, { input }, { logger, label });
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