const { LEGACY_ENDPOINTS, WP_PAGE_SIZE } = require('../../config/env');
const { postLegacyForm } = require('../../services/legacy-http');
const { graphqlRequest } = require('../../services/wp-graphql');
const { toCleanString } = require('../../core/transform');
const { isRootParentId } = require('./new-category-mapper');

const CATEGORY_FIELDS_FRAGMENT = `
  fragment NewCategoryFields on Category {
    id
    databaseId
    name
    slug
    description
    parentDatabaseId
    fitgearLegacyNewCategoryMeta {
      info {
        name
        id
        key
        oldKey
        oldKeyRoot
        type
        parent
        ordering
        published
        isSale
        home
        image
        banner
        link
        icon
        icon2
        ads
      }
      google {
        title
        keywords
        description
      }
    }
  }
`;

const LIST_WP_CATEGORIES_QUERY = `
  ${CATEGORY_FIELDS_FRAGMENT}
  query ListWpNewCategories($first: Int!, $after: String) {
    categories(first: $first, after: $after, where: { hideEmpty: false }) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ...NewCategoryFields
      }
    }
  }
`;

const GET_CATEGORY_BY_LEGACY_ID_QUERY = `
  ${CATEGORY_FIELDS_FRAGMENT}
  query GetNewCategoryByLegacyId($id: ID!) {
    category(id: $id, idType: LEGACY_NEW_CATEGORY_ID) {
      ...NewCategoryFields
    }
  }
`;

const CREATE_CATEGORY_MUTATION = `
  ${CATEGORY_FIELDS_FRAGMENT}
  mutation CreateNewCategory($input: CreateCategoryInput!) {
    createCategory(input: $input) {
      clientMutationId
      category {
        ...NewCategoryFields
      }
    }
  }
`;

const UPDATE_CATEGORY_MUTATION = `
  ${CATEGORY_FIELDS_FRAGMENT}
  mutation UpdateNewCategory($input: UpdateCategoryInput!) {
    updateCategory(input: $input) {
      clientMutationId
      category {
        ...NewCategoryFields
      }
    }
  }
`;

function createNewCategoryClient({ logger = null } = {}) {
    // Cache ánh xạ legacyId -> { id, databaseId, name, slug } trong suốt phiên chạy
    const legacyLookupCache = new Map();

    function cacheWpNode(node) {
        if (!node || !node.databaseId) return;
        const legacyId = toCleanString(node?.fitgearLegacyNewCategoryMeta?.info?.id);
        if (!legacyId) return;

        legacyLookupCache.set(legacyId, {
            id: toCleanString(node.id),
            databaseId: Number(node.databaseId),
            name: toCleanString(node.name),
            slug: toCleanString(node.slug),
        });
    }

    function primeLookupCache(mappedWpItems = []) {
        for (const item of mappedWpItems) {
            if (!item?.legacyId || !item?.databaseId) continue;
            legacyLookupCache.set(String(item.legacyId), {
                id: toCleanString(item.id),
                databaseId: Number(item.databaseId),
                name: toCleanString(item.wpCore?.name),
                slug: toCleanString(item.wpCore?.slug),
            });
        }
    }

    /**
     * Gọi API /combobox/getNewsCategory qua POST application/x-www-form-urlencoded.
     */
    async function fetchLegacyCategories(extraParams = {}) {
        const endpointUrl = LEGACY_ENDPOINTS.GET_NEW_CATEGORIES;
        if (!endpointUrl) {
            throw new Error('Chưa cấu hình LEGACY_NEW_CATEGORIES_ENDPOINT trong .env');
        }

        // Đồng thời đưa query params (nếu có, như type=all) vào form body POST
        const formParams = { ...extraParams };
        try {
            const parsedUrl = new URL(endpointUrl);
            for (const [k, v] of parsedUrl.searchParams.entries()) {
                if (!(k in formParams)) {
                    formParams[k] = v;
                }
            }
        } catch (_) {
            // Bỏ qua nếu endpointUrl không parse được URL chuẩn
        }

        return postLegacyForm(endpointUrl, formParams, {
            logger,
            label: 'FetchLegacyNewCategories',
        });
    }

    /**
     * Tải toàn bộ danh mục bài viết hiện có trên WordPress qua WPGraphQL (phân trang cursor).
     */
    async function fetchAllWpCategories() {
        const pageSize = Math.min(100, Math.max(1, WP_PAGE_SIZE));
        const allNodes = [];
        let after = null;
        let page = 0;

        while (true) {
            page += 1;
            const data = await graphqlRequest(
                LIST_WP_CATEGORIES_QUERY,
                { first: pageSize, after },
                { logger, label: `FetchWpNewCategories(page=${page})`, timeoutMs: 60000 }
            );

            const connection = data?.categories;
            const nodes = Array.isArray(connection?.nodes) ? connection.nodes : [];
            for (const node of nodes) {
                allNodes.push(node);
                cacheWpNode(node);
            }

            if (logger) {
                logger.progress(`WP Categories trang ${page}: nhận ${nodes.length} bản ghi (tổng: ${allNodes.length})`);
            }

            if (!connection?.pageInfo?.hasNextPage || !connection?.pageInfo?.endCursor || nodes.length === 0) {
                break;
            }
            after = connection.pageInfo.endCursor;
        }

        return allNodes;
    }

    /**
     * Tra cứu trực tiếp 1 danh mục trên WordPress theo ID hệ thống cũ qua idType: LEGACY_NEW_CATEGORY_ID.
     */
    async function findWpCategoryByLegacyId(legacyId, { bypassCache = false } = {}) {
        const cleanId = toCleanString(legacyId);
        if (!cleanId) return null;

        if (!bypassCache && legacyLookupCache.has(cleanId)) {
            return legacyLookupCache.get(cleanId);
        }

        const data = await graphqlRequest(
            GET_CATEGORY_BY_LEGACY_ID_QUERY,
            { id: cleanId },
            { logger, label: `LookupCategoryByLegacyId(${cleanId})`, timeoutMs: 30000 }
        );

        const node = data?.category || null;
        if (!node || !node.databaseId) {
            return null;
        }

        cacheWpNode(node);
        return legacyLookupCache.get(cleanId) || {
            id: toCleanString(node.id),
            databaseId: Number(node.databaseId),
            name: toCleanString(node.name),
            slug: toCleanString(node.slug),
        };
    }

    /**
     * Tra cứu parentDatabaseId cho danh mục con qua idType: LEGACY_NEW_CATEGORY_ID.
     */
    async function resolveParentDatabaseId(
        parentLegacyId,
        { dryRun = false, dryRunCreatedSet = null } = {}
    ) {
        if (isRootParentId(parentLegacyId)) {
            return {
                parentDatabaseId: null,
                source: 'root',
            };
        }

        const cleanParentId = toCleanString(parentLegacyId);

        // Nếu đang dry-run và danh mục cha vừa được mô phỏng tạo mới trong phiên này
        if (dryRun && dryRunCreatedSet instanceof Set && dryRunCreatedSet.has(cleanParentId)) {
            return {
                parentDatabaseId: null,
                source: 'dry-run-simulated-parent',
            };
        }

        const found = await findWpCategoryByLegacyId(cleanParentId, { bypassCache: false });
        if (found && Number.isInteger(found.databaseId) && found.databaseId > 0) {
            return {
                parentDatabaseId: found.databaseId,
                source: 'LEGACY_NEW_CATEGORY_ID',
                parentName: found.name,
            };
        }

        return {
            parentDatabaseId: null,
            source: 'missing',
        };
    }

    async function createCategory(input) {
        const data = await graphqlRequest(
            CREATE_CATEGORY_MUTATION,
            { input },
            { logger, label: `CreateCategory(${input?.fitgearLegacyNewCategoryMeta?.info?.id || input?.name})`, timeoutMs: 45000 }
        );

        const created = data?.createCategory?.category || null;
        if (!created || !created.databaseId) {
            throw new Error(`Mutation createCategory không trả về dữ liệu category hợp lệ cho "${input?.name}".`);
        }

        cacheWpNode(created);
        return created;
    }

    async function updateCategory(input) {
        const data = await graphqlRequest(
            UPDATE_CATEGORY_MUTATION,
            { input },
            { logger, label: `UpdateCategory(${input?.fitgearLegacyNewCategoryMeta?.info?.id || input?.id})`, timeoutMs: 45000 }
        );

        const updated = data?.updateCategory?.category || null;
        if (!updated || !updated.databaseId) {
            throw new Error(`Mutation updateCategory không trả về dữ liệu category hợp lệ cho ID "${input?.id}".`);
        }

        cacheWpNode(updated);
        return updated;
    }

    return {
        fetchLegacyCategories,
        fetchAllWpCategories,
        findWpCategoryByLegacyId,
        resolveParentDatabaseId,
        createCategory,
        updateCategory,
        primeLookupCache,
    };
}

module.exports = {
    createNewCategoryClient,
};