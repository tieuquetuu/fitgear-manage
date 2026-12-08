const { PRODUCT_FILES, WP_PAGE_SIZE } = require('../../../config/env');
const { graphqlRequest, ensureGraphQLAuthenticated } = require('../../../services/wp-graphql');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');

const GET_WP_PRODUCTS_QUERY = `
  query GetAllWpProducts($first: Int!, $after: String) {
    products(first: $first, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        databaseId
        name
        slug
        status
        type
        catalogVisibility
        ... on ProductWithPricing {
          regularPrice(format: RAW)
          salePrice(format: RAW)
          price(format: RAW)
        }
        ... on InventoriedProduct {
          stockStatus
        }
        productCategories(first: 50) {
          nodes {
            id
            databaseId
            name
            slug
          }
        }
        productBrands(first: 50) {
          nodes {
            id
            databaseId
            name
            slug
          }
        }
        fitgearLegacyProductMeta {
          info {
            id
            userId
            categoryId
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
          }
          description {
            title
            title2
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
    }
  }
`;

function nextSmallerPageSize(current) {
    if (current > 100) return 100;
    if (current > 50) return 50;
    if (current > 25) return 25;
    return 0;
}

async function runStep3FetchWpProducts({
    logger,
    pageSize = WP_PAGE_SIZE,
    limit = 0,
} = {}) {
    const startedAt = Date.now();
    let activePageSize = Math.min(500, Math.max(1, pageSize));
    logger.step(
        3,
        `Lấy toàn bộ danh sách sản phẩm trên web mới qua WooGraphQL (tối đa ${activePageSize}/request) -> wp-products.json`
    );

    await ensureGraphQLAuthenticated(logger);

    const wpProducts = [];
    let after = null;
    let hasNextPage = true;
    let pageNum = 0;

    while (hasNextPage) {
        pageNum++;
        const batchSize = limit > 0 ? Math.min(activePageSize, limit - wpProducts.length) : activePageSize;
        if (batchSize <= 0) break;

        let data;
        try {
            data = await graphqlRequest(
                GET_WP_PRODUCTS_QUERY,
                { first: batchSize, after },
                { logger, label: `GetWpProducts(page=${pageNum}, first=${batchSize})`, timeoutMs: 180000 }
            );
        } catch (err) {
            const smaller = nextSmallerPageSize(activePageSize);
            if (smaller > 0 && /HTTP 50[0234]|timeout|memory/i.test(err.message)) {
                activePageSize = smaller;
                pageNum--;
                logger.warn(
                    `Request ${batchSize} sản phẩm làm quá tải PHP/OpenResty (${err.message}). Tự động hạ xuống ${activePageSize}/request và tải tiếp...`
                );
                continue;
            }
            throw err;
        }

        const connection = data?.products;
        const nodes = Array.isArray(connection?.nodes) ? connection.nodes : [];
        wpProducts.push(...nodes);

        hasNextPage = Boolean(connection?.pageInfo?.hasNextPage);
        after = connection?.pageInfo?.endCursor || null;

        logger.progress(
            `Trang WP #${pageNum}: nhận ${nodes.length} sản phẩm | Tổng đã tải: ${wpProducts.length} (hasNextPage=${hasNextPage})`
        );

        if (nodes.length === 0) break;
    }

    writeJsonAtomic(PRODUCT_FILES.WP_PRODUCTS, wpProducts);
    logger.success(
        `Bước 3 hoàn tất: Đã lưu ${wpProducts.length} sản phẩm web mới vào ${PRODUCT_FILES.WP_PRODUCTS} (${formatDuration(Date.now() - startedAt)})`
    );

    return wpProducts;
}

module.exports = {
    runStep3FetchWpProducts,
};
