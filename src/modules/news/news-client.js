const { WP_PAGE_SIZE } = require('../../config/env');
const { graphqlRequest } = require('../../services/wp-graphql');

const DEFAULT_POSTS_PAGE_SIZE = Math.min(WP_PAGE_SIZE, 25);

const POST_FIELDS_FRAGMENT = `
  fragment PostSyncFields on Post {
    id
    databaseId
    title
    slug
    status
    date
    excerpt
    content
    featuredImage {
      node {
        databaseId
        sourceUrl
        altText
      }
    }
    categories(first: 20) {
      nodes {
        databaseId
        slug
        name
      }
    }
    tags(first: 100) {
      nodes {
        databaseId
        name
        slug
      }
    }
    fitgearLegacyNewMeta {
      info {
        id
        userId
        key
        published
        createAt
        updateAt
        url
      }
      description {
        title
        categoryId
        image
        thumbnailSrc
        description
        content
      }
      google {
        title
        keywords
        description
      }
    }
  }
`;

const GET_POSTS_BY_STATI_QUERY = `
  ${POST_FIELDS_FRAGMENT}
  query GetWpPostsByStati($first: Int!, $after: String, $stati: [PostStatusEnum]) {
    posts(first: $first, after: $after, where: { stati: $stati }) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ...PostSyncFields
      }
    }
  }
`;

const GET_POSTS_BY_STATUS_QUERY = `
  ${POST_FIELDS_FRAGMENT}
  query GetWpPostsByStatus($first: Int!, $after: String, $status: PostStatusEnum) {
    posts(first: $first, after: $after, where: { status: $status }) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ...PostSyncFields
      }
    }
  }
`;

const GET_POST_BY_LEGACY_ID_QUERY = `
  ${POST_FIELDS_FRAGMENT}
  query GetWpPostByLegacyId($id: ID!) {
    post(id: $id, idType: LEGACY_NEW_ID) {
      ...PostSyncFields
    }
  }
`;

const GET_CATEGORY_BY_LEGACY_ID_QUERY = `
  query GetWpCategoryByLegacyId($id: ID!) {
    category(id: $id, idType: LEGACY_NEW_CATEGORY_ID) {
      databaseId
      slug
      name
    }
  }
`;

const CREATE_POST_MUTATION = `
  mutation CreatePost($input: CreatePostInput!) {
    createPost(input: $input) {
      post {
        id
        databaseId
        title
        slug
        status
        date
        featuredImage {
          node {
            databaseId
            sourceUrl
          }
        }
      }
    }
  }
`;

const UPDATE_POST_MUTATION = `
  mutation UpdatePost($input: UpdatePostInput!) {
    updatePost(input: $input) {
      post {
        id
        databaseId
        title
        slug
        status
        date
        featuredImage {
          node {
            databaseId
            sourceUrl
          }
        }
      }
    }
  }
`;

function isGatewayOrTimeoutError(err) {
    return /HTTP 502|HTTP 504|timeout|timed out|ECONNRESET|socket hang up/i.test(
        String(err?.message || '')
    );
}

async function fetchWpPostsPage({
    first = DEFAULT_POSTS_PAGE_SIZE,
    after = null,
    stati = ['PUBLISH', 'PRIVATE', 'DRAFT'],
    status = null,
    logger = null,
} = {}) {
    let currentFirst = Math.max(1, Number(first) || DEFAULT_POSTS_PAGE_SIZE);
    const useSingleStatus = Boolean(status);
    const query = useSingleStatus ? GET_POSTS_BY_STATUS_QUERY : GET_POSTS_BY_STATI_QUERY;

    while (true) {
        const variables = useSingleStatus
            ? { first: currentFirst, after, status }
            : { first: currentFirst, after, stati };

        try {
            const data = await graphqlRequest(query, variables, {
                logger,
                label: `FetchWpPostsPage(${useSingleStatus ? status : stati.join(',')}, first=${currentFirst})`,
                maxAttempts: currentFirst > 5 ? 1 : 3,
            });

            return (
                data?.posts || {
                    nodes: [],
                    pageInfo: { hasNextPage: false, endCursor: null },
                }
            );
        } catch (err) {
            if (isGatewayOrTimeoutError(err) && currentFirst > 5) {
                const nextFirst = Math.max(5, Math.floor(currentFirst / 2));
                if (logger) {
                    logger.warn(
                        `Trang dữ liệu bài viết quá nặng (first=${currentFirst}), tự động giảm xuống first=${nextFirst} và thử lại...`
                    );
                }
                currentFirst = nextFirst;
                continue;
            }
            throw err;
        }
    }
}

async function fetchAllWpPosts({ pageSize = DEFAULT_POSTS_PAGE_SIZE, logger = null } = {}) {
    const postByDbId = new Map();

    const collectByQuery = async (queryOpts) => {
        let after = null;
        let pageNum = 0;

        while (true) {
            pageNum += 1;
            const pageData = await fetchWpPostsPage({
                first: pageSize,
                after,
                ...queryOpts,
                logger,
            });

            const nodes = Array.isArray(pageData?.nodes) ? pageData.nodes : [];
            for (const node of nodes) {
                if (node?.databaseId) {
                    postByDbId.set(Number(node.databaseId), node);
                }
            }

            if (logger) {
                logger.progress(
                    `Đã tải trang ${pageNum} (${nodes.length} bài viết) | Tổng tích lũy trên WP: ${postByDbId.size}`
                );
            }

            if (!pageData?.pageInfo?.hasNextPage || !pageData?.pageInfo?.endCursor || nodes.length === 0) {
                break;
            }
            after = pageData.pageInfo.endCursor;
        }
    };

    try {
        await collectByQuery({ stati: ['PUBLISH', 'PRIVATE', 'DRAFT'] });
    } catch (err) {
        if (/Field "stati" is not defined/i.test(String(err?.message || ''))) {
            if (logger) {
                logger.warn('Schema WPGraphQL không hỗ trợ mảng stati, chuyển sang truy vấn từng status (PUBLISH, PRIVATE)...');
            }
            await collectByQuery({ status: 'PUBLISH' });
            await collectByQuery({ status: 'PRIVATE' });
        } else {
            throw err;
        }
    }

    return Array.from(postByDbId.values());
}

async function fetchWpPostByLegacyId(legacyId, { logger = null } = {}) {
    const cleanId = String(legacyId || '').trim();
    if (!cleanId) return null;

    const data = await graphqlRequest(
        GET_POST_BY_LEGACY_ID_QUERY,
        { id: cleanId },
        { logger, label: `FetchWpPostByLegacyId(${cleanId})`, timeoutMs: 45000 }
    );
    return data?.post || null;
}

async function lookupWpNewsCategoryIdByLegacyId(legacyCategoryId, { logger = null } = {}) {
    const cleanId = String(legacyCategoryId || '').trim();
    if (!cleanId || cleanId === '0') return null;

    try {
        const data = await graphqlRequest(
            GET_CATEGORY_BY_LEGACY_ID_QUERY,
            { id: cleanId },
            { logger, label: `LookupNewsCategory(${cleanId})`, timeoutMs: 20000, maxAttempts: 1 }
        );
        const dbId = Number(data?.category?.databaseId || 0);
        return dbId > 0 ? dbId : null;
    } catch (_) {
        return null;
    }
}

async function createWpPost(input, { logger = null } = {}) {
    const data = await graphqlRequest(
        CREATE_POST_MUTATION,
        { input },
        { logger, label: `CreatePost(legacyId=${input?.fitgearLegacyNewMeta?.info?.id || '?'})`, timeoutMs: 90000 }
    );
    return data?.createPost?.post || null;
}

async function updateWpPost(input, { logger = null } = {}) {
    const data = await graphqlRequest(
        UPDATE_POST_MUTATION,
        { input },
        { logger, label: `UpdatePost(id=${input?.id || '?'})`, timeoutMs: 90000 }
    );
    return data?.updatePost?.post || null;
}

module.exports = {
    DEFAULT_POSTS_PAGE_SIZE,
    fetchWpPostsPage,
    fetchAllWpPosts,
    fetchWpPostByLegacyId,
    lookupWpNewsCategoryIdByLegacyId,
    createWpPost,
    updateWpPost,
};