const fs = require('fs');
const { getModulePaths, PUSH_DELAY_MS } = require('../../../config/env');
const { graphqlRequest, ensureGraphQLAuthenticated } = require('../../../services/wp-graphql');
const { buildProductCategoryGraphQLInput } = require('../product-category-mapper');
const { readJsonSafe, writeJsonAtomic, formatDuration } = require('../../../core/transform');
const { sleep } = require('../../../core/retry');

const PATHS = getModulePaths('productCategories');

const CREATE_CATEGORY_MUTATION = `
  mutation CreateProductCategory($input: CreateProductCategoryInput!) {
    createProductCategory(input: $input) {
      productCategory {
        id
        databaseId
        name
        slug
        parentDatabaseId
      }
    }
  }
`;

const UPDATE_CATEGORY_MUTATION = `
  mutation UpdateProductCategory($input: UpdateProductCategoryInput!) {
    updateProductCategory(input: $input) {
      productCategory {
        id
        databaseId
        name
        slug
        parentDatabaseId
      }
    }
  }
`;

async function runStep4PushWp({
    logger,
    dryRun = false,
    onlyMode = '',
    onlyId = '',
    limit = 0,
    delayMs = PUSH_DELAY_MS,
    resetPush = false,
    debugPayload = false,
} = {}) {
    const startedAt = Date.now();
    logger.step(4, `Đẩy dữ liệu productCategories lên WooGraphQL (Dry-run: ${dryRun})`);

    if (!fs.existsSync(PATHS.diffFile)) {
        throw new Error(`Không tìm thấy ${PATHS.diffFile}. Hãy chạy --step=diff trước.`);
    }

    const diffData = readJsonSafe(PATHS.diffFile, { create: [], update: [] });
    if (!dryRun) {
        await ensureGraphQLAuthenticated(logger);
    }

    const cp = readJsonSafe(PATHS.checkpointFile, { updatedAt: null, synced: {}, skipped: {} });
    let queue = [];
    if (!onlyMode || onlyMode === 'create') queue.push(...(diffData.create || []));
    if (!onlyMode || onlyMode === 'update') queue.push(...(diffData.update || []));
    if (onlyId) queue = queue.filter((i) => String(i.legacyId) === onlyId);
    if (limit > 0) queue = queue.slice(0, limit);

    let createdCount = 0;
    let updatedCount = 0;
    let errorCount = 0;

    for (const item of queue) {
        const legacyId = String(item.legacyId);
        try {
            const resolvedParentWpId =
                item.normalized.parentLegacyId && item.normalized.parentLegacyId !== '0'
                    ? cp.synced?.[item.normalized.parentLegacyId]?.wpId || item.normalized.wpParentId
                    : null;

            const input = buildProductCategoryGraphQLInput(
                { ...item.normalized, wpParentId: resolvedParentWpId },
                { mode: item.action, wpId: item.wpId }
            );

            if (debugPayload) {
                logger.info(`[PAYLOAD][${item.action.toUpperCase()}] LegacyID=${legacyId}:\n${JSON.stringify(input, null, 2)}`);
            }

            if (dryRun) {
                logger.info(`[DRY-RUN][${item.action.toUpperCase()}] LegacyID=${legacyId} (${item.name})`);
                if (item.action === 'create') createdCount++;
                else updatedCount++;
                continue;
            }

            if (item.action === 'create') {
                const res = await graphqlRequest(
                    CREATE_CATEGORY_MUTATION,
                    { input },
                    { logger, label: `createProductCategory(${legacyId})` }
                );
                const node = res?.createProductCategory?.productCategory;
                if (node?.databaseId) {
                    cp.synced[legacyId] = {
                        wpId: node.databaseId,
                        globalId: node.id,
                        parentLegacyId: item.normalized.parentLegacyId,
                        parentWpId: node.parentDatabaseId || resolvedParentWpId || 0,
                        name: node.name,
                        slug: node.slug,
                        syncedAt: new Date().toISOString(),
                    };
                    cp.updatedAt = new Date().toISOString();
                    writeJsonAtomic(PATHS.checkpointFile, cp);
                    createdCount++;
                    logger.success(`[CREATE] LegacyID=${legacyId} -> WP Cat #${node.databaseId} (${node.name})`);
                }
            } else {
                const res = await graphqlRequest(
                    UPDATE_CATEGORY_MUTATION,
                    { input },
                    { logger, label: `updateProductCategory(${legacyId})` }
                );
                const node = res?.updateProductCategory?.productCategory;
                if (node?.databaseId) {
                    updatedCount++;
                    logger.success(`[UPDATE] LegacyID=${legacyId} -> WP Cat #${node.databaseId} (${node.name})`);
                }
            }
        } catch (err) {
            errorCount++;
            logger.error(`Lỗi xử lý ProductCategory LegacyID=${legacyId}: ${err.message}`, err);
        }

        if (delayMs > 0) await sleep(delayMs);
    }

    logger.success(
        `Bước 4 hoàn tất: Tạo mới=${createdCount} | Cập nhật=${updatedCount} | Lỗi=${errorCount} (${formatDuration(Date.now() - startedAt)})`
    );
    return { createdCount, updatedCount, errorCount };
}

module.exports = {
    runStep4PushWp,
};
