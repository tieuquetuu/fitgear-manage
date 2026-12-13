const {
    WP_GRAPHQL_URL,
    WP_GRAPHQL_TOKEN,
    WP_GRAPHQL_USERNAME,
    WP_GRAPHQL_PASSWORD,
    WP_APP_PASSWORD,
} = require('../config/env');
const { withRetry } = require('../core/retry');

let runtimeJwtToken = WP_GRAPHQL_TOKEN || '';

function validateGraphQLConfig() {
    if (!WP_GRAPHQL_URL) {
        throw new Error('Thiếu biến WP_GRAPHQL_URL trong file .env');
    }
}

function buildAuthHeader() {
    if (runtimeJwtToken) {
        return `Bearer ${runtimeJwtToken.trim()}`;
    }
    if (WP_GRAPHQL_USERNAME && WP_APP_PASSWORD) {
        const encoded = Buffer.from(`${WP_GRAPHQL_USERNAME}:${WP_APP_PASSWORD}`).toString('base64');
        return `Basic ${encoded}`;
    }
    return '';
}

async function rawGraphqlCall(query, variables = {}, { skipAuth = false, timeoutMs = 180000 } = {}) {
    validateGraphQLConfig();

    const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
    };

    if (!skipAuth) {
        const authHeader = buildAuthHeader();
        if (authHeader) {
            headers.Authorization = authHeader;
        }
    }

    const res = await fetch(WP_GRAPHQL_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(timeoutMs),
    });

    const text = await res.text();
    if (!res.ok) {
        throw new Error(`WPGraphQL HTTP ${res.status}: ${text.slice(0, 300)}`);
    }

    let json;
    try {
        json = JSON.parse(text);
    } catch (_) {
        throw new Error(`WPGraphQL trả về không phải JSON: ${text.slice(0, 300)}`);
    }

    if (Array.isArray(json.errors) && json.errors.length > 0) {
        const msg = json.errors
            .map((e) => {
                const debug = e?.extensions?.debugMessage ? ` (${e.extensions.debugMessage})` : '';
                const pathStr = Array.isArray(e?.path) ? ` [path: ${e.path.join('.')}]` : '';
                return `${e.message}${debug}${pathStr}`;
            })
            .join(' | ');
        throw new Error(`WPGraphQL Error: ${msg}`);
    }

    return json.data;
}

const VIEWER_QUERY = `
  query CheckViewer {
    viewer {
      id
      databaseId
      username
      email
      name
    }
  }
`;

const LOGIN_MUTATION = `
  mutation LoginWP($username: String!, $password: String!) {
    login(input: { username: $username, password: $password }) {
      authToken
      user {
        id
        databaseId
        username
        email
      }
    }
  }
`;

async function fetchViewerSafe() {
    try {
        const data = await rawGraphqlCall(VIEWER_QUERY, {}, { timeoutMs: 20000 });
        return data?.viewer || null;
    } catch (_) {
        return null;
    }
}

async function ensureGraphQLAuthenticated(logger = null, forceLogin = false) {
    validateGraphQLConfig();

    if (!forceLogin) {
        const viewer = await fetchViewerSafe();
        if (viewer?.databaseId) {
            if (logger) {
                logger.auth(
                    `WPGraphQL đã xác thực: ${viewer.username || viewer.name} (ID: ${viewer.databaseId})`
                );
            }
            return viewer;
        }
    }

    if (WP_GRAPHQL_USERNAME && WP_GRAPHQL_PASSWORD) {
        if (logger) {
            logger.warn('WPGraphQL token chưa đăng nhập hoặc hết hạn, đang đăng nhập lại qua JWT...');
        }
        const loginData = await rawGraphqlCall(
            LOGIN_MUTATION,
            { username: WP_GRAPHQL_USERNAME, password: WP_GRAPHQL_PASSWORD },
            { skipAuth: true, timeoutMs: 20000 }
        );
        const authToken = loginData?.login?.authToken;
        if (authToken) {
            runtimeJwtToken = authToken;
            const viewer = await fetchViewerSafe();
            if (viewer?.databaseId) {
                if (logger) {
                    logger.auth(`WPGraphQL đăng nhập thành công: ${viewer.username} (ID: ${viewer.databaseId})`);
                }
                return viewer;
            }
        }
    }

    throw new Error(
        'WPGraphQL chưa được xác thực (viewer = null). Kiểm tra lại WP_GRAPHQL_TOKEN hoặc WP_GRAPHQL_USERNAME / WP_GRAPHQL_PASSWORD trong .env'
    );
}

async function graphqlRequest(
    query,
    variables = {},
    {
        logger = null,
        label = 'WPGraphQL',
        timeoutMs = 180000,
        retries,
        retryAttempts,
        maxAttempts,
    } = {}
) {
    const retryOptions = {
        logger,
        label,
        onBeforeRetry: async (err) => {
            if (/expired token|invalid-secret-key|not authorized/i.test(err.message)) {
                await ensureGraphQLAuthenticated(logger, true);
            }
        },
    };

    if (typeof retries === 'number') {
        retryOptions.maxRetries = Math.max(0, retries);
    } else if (typeof retryAttempts === 'number') {
        retryOptions.maxRetries = Math.max(0, retryAttempts);
    } else if (typeof maxAttempts === 'number') {
        retryOptions.maxRetries = Math.max(0, maxAttempts - 1);
    }

    return withRetry(
        async () => rawGraphqlCall(query, variables, { timeoutMs }),
        retryOptions
    );
}

const GET_TAXONOMIES_QUERY = `
  query GetTaxonomiesLookup($catAfter: String, $brandAfter: String) {
    productCategories(first: 500, after: $catAfter) {
      pageInfo { hasNextPage endCursor }
      nodes {
        databaseId
        slug
        fitgear9yMnTm4NSzvG9rrwjM2ec8xZgh1cafXH8 {
          info { id }
        }
      }
    }
    productBrands(first: 500, after: $brandAfter) {
      pageInfo { hasNextPage endCursor }
      nodes {
        databaseId
        slug
        fitgearLegacyProductBrandMeta {
          info { id }
        }
      }
    }
  }
`;

async function fetchTaxonomyLookupFromWp(logger = null) {
    const categoryMap = {};
    const brandMap = {};

    try {
        let catAfter = null;
        let brandAfter = null;
        let hasMoreCat = true;
        let hasMoreBrand = true;

        while (hasMoreCat || hasMoreBrand) {
            const data = await graphqlRequest(
                GET_TAXONOMIES_QUERY,
                { catAfter, brandAfter },
                { logger, label: 'FetchTaxonomiesLookup', timeoutMs: 45000 }
            );

            if (hasMoreCat && data?.productCategories) {
                for (const node of data.productCategories.nodes || []) {
                    const legacyId = String(node?.fitgear9yMnTm4NSzvG9rrwjM2ec8xZgh1cafXH8?.info?.id || '').trim();
                    if (legacyId && node.databaseId) {
                        categoryMap[legacyId] = Number(node.databaseId);
                    }
                }
                hasMoreCat = Boolean(data.productCategories.pageInfo?.hasNextPage);
                catAfter = data.productCategories.pageInfo?.endCursor || null;
            } else {
                hasMoreCat = false;
            }

            if (hasMoreBrand && data?.productBrands) {
                for (const node of data.productBrands.nodes || []) {
                    const legacyId = String(node?.fitgearLegacyProductBrandMeta?.info?.id || '').trim();
                    if (legacyId && node.databaseId) {
                        brandMap[legacyId] = Number(node.databaseId);
                    }
                }
                hasMoreBrand = Boolean(data.productBrands.pageInfo?.hasNextPage);
                brandAfter = data.productBrands.pageInfo?.endCursor || null;
            } else {
                hasMoreBrand = false;
            }
        }
    } catch (err) {
        if (logger) {
            logger.warn(`Không tải được taxonomy lookup động từ WPGraphQL: ${err.message}`);
        }
    }

    return { categoryMap, brandMap };
}

module.exports = {
    graphqlRequest,
    ensureGraphQLAuthenticated,
    fetchTaxonomyLookupFromWp,
};