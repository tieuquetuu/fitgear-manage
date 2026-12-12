const { LEGACY_ENDPOINTS } = require('../../config/env');
const { ensureLegacySession, postLegacyForm } = require('../../services/legacy-http');
const { graphqlRequest } = require('../../services/wp-graphql');

const GET_PRODUCT_CATEGORIES_QUERY = `
  query GetProductCategories($first: Int!, $after: String) {
    productCategories(first: $first, after: $after, where: { hideEmpty: false }) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        databaseId
        name
        slug
        parentId
        parentDatabaseId
        image {
          databaseId
          sourceUrl
        }
        fitgearLegacyProductCategoryMeta {
          info {
            name
            id
            key
            type
            parent
            published
            isSale
            home
            ordering
            image
            ads
            icon
            icon2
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

const CREATE_PRODUCT_CATEGORY_MUTATION = `
  mutation CreateProductCategory($input: CreateProductCategoryInput!) {
    createProductCategory(input: $input) {
      productCategory {
        id
        databaseId
        name
        slug
        parentId
        parentDatabaseId
        image {
          databaseId
          sourceUrl
        }
        fitgearLegacyProductCategoryMeta {
          info {
            id
            name
            key
            parent
            image
          }
        }
      }
    }
  }
`;

const UPDATE_PRODUCT_CATEGORY_MUTATION = `
  mutation UpdateProductCategory($input: UpdateProductCategoryInput!) {
    updateProductCategory(input: $input) {
      productCategory {
        id
        databaseId
        name
        slug
        parentId
        parentDatabaseId
        image {
          databaseId
          sourceUrl
        }
        fitgearLegacyProductCategoryMeta {
          info {
            id
            name
            key
            parent
            image
          }
        }
      }
    }
  }
`;

async function fetchLegacyCategoriesRaw({ logger = null } = {}) {
    const endpoint = LEGACY_ENDPOINTS.GET_PRODUCT_CATEGORIES;
    if (!endpoint) {
        throw new Error('Thiếu cấu hình LEGACY_PRODUCT_CATEGORIES_ENDPOINT trong .env');
    }

    await ensureLegacySession({ logger });
    return postLegacyForm(endpoint, {}, { logger, label: 'FetchLegacyProductCategories' });
}

async function fetchWpCategoriesPage({ first = 100, after = null, logger = null } = {}) {
    const data = await graphqlRequest(
        GET_PRODUCT_CATEGORIES_QUERY,
        { first, after },
        { logger, label: `FetchWpProductCategories(first=${first})` }
    );

    return (
        data?.productCategories || {
            nodes: [],
            pageInfo: { hasNextPage: false, endCursor: null },
        }
    );
}

async function createWpCategory(input, { logger = null } = {}) {
    const legacyId = input?.fitgearLegacyProductCategoryMeta?.info?.id || '';
    const label = `CreateProductCategory(#${legacyId}: ${input?.name || ''})`;
    const data = await graphqlRequest(CREATE_PRODUCT_CATEGORY_MUTATION, { input }, { logger, label });
    return data?.createProductCategory?.productCategory || null;
}

async function updateWpCategory(input, { logger = null } = {}) {
    const legacyId = input?.fitgearLegacyProductCategoryMeta?.info?.id || '';
    const label = `UpdateProductCategory(#${legacyId}: ${input?.name || ''})`;
    const data = await graphqlRequest(UPDATE_PRODUCT_CATEGORY_MUTATION, { input }, { logger, label });
    return data?.updateProductCategory?.productCategory || null;
}

module.exports = {
    GET_PRODUCT_CATEGORIES_QUERY,
    CREATE_PRODUCT_CATEGORY_MUTATION,
    UPDATE_PRODUCT_CATEGORY_MUTATION,
    fetchLegacyCategoriesRaw,
    fetchWpCategoriesPage,
    createWpCategory,
    updateWpCategory,
};