const fs = require('fs');
const { PRODUCT_FILES, PUSH_DELAY_MS } = require('../../../config/env');
const { graphqlRequest, ensureGraphQLAuthenticated } = require('../../../services/wp-graphql');
const { rewriteDescriptionHtml } = require('../../../services/media-sync');
const { buildProductGraphQLInput } = require('../product-mapper');
const { readJsonSafe, writeJsonAtomic, formatDuration } = require('../../../core/transform');
const { sleep } = require('../../../core/retry');

const CREATE_PRODUCT_MUTATION = `
  mutation CreateProduct($input: CreateProductInput!) {
    createProduct(input: $input) {
      product {
        id
        databaseId
        name
        slug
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
      }
    }
  }
`;

const FIND_EXISTING_PRODUCT_QUERY = `
  query FindExistingProductBySearch($search: String!) {
    products(first: 20, where: { search: $search }) {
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

async function findExistingWpProductByLegacyId(legacyId, name, logger) {
    try {
        const data = await graphqlRequest(
            FIND_EXISTING_PRODUCT_QUERY,
            { search: name },
            { logger, label: `CheckDuplicate(${legacyId})`, timeoutMs: 30000 }
        );
        const nodes = data?.products?.nodes || [];
        return (
            nodes.find(
                (n) => String(n?.fitgearLegacyProductMeta?.info?.id || '').trim() === String(legacyId).trim()
            ) || null
        );
    } catch (_) {
        return null;
    }
}

async function runStep5PushToWp({
    logger,
    dryRun = false,
    onlyMode = '',
    onlyId = '',
    limit = 0,
    delayMs = PUSH_DELAY_MS,
    resetPush = false,
    debugPayload = false,
    skipMeta = false,
} = {}) {
    const startedAt = Date.now();
    logger.step(
        5,
        `Đẩy dữ liệu từ products-diff.json lên WooGraphQL (Dry-run: ${dryRun})`
    );

    if (!fs.existsSync(PRODUCT_FILES.PRODUCTS_DIFF)) {
        throw new Error(
            `Không tìm thấy ${PRODUCT_FILES.PRODUCTS_DIFF}. Hãy chạy Bước 4 (--step=diff) trước.`
        );
    }

    const diffData = readJsonSafe(PRODUCT_FILES.PRODUCTS_DIFF, null);
    if (!diffData || !Array.isArray(diffData.create) || !Array.isArray(diffData.update)) {
        throw new Error(`File ${PRODUCT_FILES.PRODUCTS_DIFF} không đúng cấu trúc.`);
    }

    if (!dryRun) {
        await ensureGraphQLAuthenticated(logger);
    }

    const pushCp = resetPush
        ? { updatedAt: null, pushed: {} }
        : readJsonSafe(PRODUCT_FILES.PUSH_CHECKPOINT, { updatedAt: null, pushed: {} });
    if (!pushCp.pushed || typeof pushCp.pushed !== 'object') {
        pushCp.pushed = {};
    }

    const legacyProductsCp = readJsonSafe(PRODUCT_FILES.PRODUCTS_CHECKPOINT, { updatedAt: null, synced: {} });
    if (!legacyProductsCp.synced || typeof legacyProductsCp.synced !== 'object') {
        legacyProductsCp.synced = {};
    }

    let queue = [];
    if (!onlyMode || onlyMode === 'create') {
        queue.push(...diffData.create);
    }
    if (!onlyMode || onlyMode === 'update') {
        queue.push(...diffData.update);
    }

    if (onlyId) {
        queue = queue.filter((item) => String(item.legacyId).trim() === onlyId);
    }

    logger.info(
        `Tổng mục trong diff cần xử lý: ${queue.length} (create: ${diffData.create.length}, update: ${diffData.update.length})`
    );

    let processed = 0;
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let errorCount = 0;

    for (const item of queue) {
        const legacyId = String(item.legacyId || '').trim();
        const itemSignature = `${item.action}:${legacyId}:${(item.changedFields || []).join(',')}`;

        if (!resetPush && pushCp.pushed[legacyId]?.signature === itemSignature) {
            skippedCount++;
            logger.skip(`LegacyID=${legacyId} (${item.name}) đã được đẩy ở phiên trước, bỏ qua.`);
            continue;
        }

        if (limit > 0 && processed >= limit) {
            logger.info(`Đã đạt giới hạn --limit=${limit}, dừng đẩy dữ liệu.`);
            break;
        }

        processed++;
        const itemStart = Date.now();

        try {
            let effectiveAction = item.action;
            let targetGlobalId = item.globalId || null;
            let targetWpId = item.wpId || null;

            if (effectiveAction === 'create' && !dryRun) {
                const existingOnWp = await findExistingWpProductByLegacyId(legacyId, item.name, logger);
                if (existingOnWp?.databaseId) {
                    effectiveAction = 'update';
                    targetGlobalId = existingOnWp.id || null;
                    targetWpId = existingOnWp.databaseId;
                    logger.warn(
                        `LegacyID=${legacyId} đã tồn tại trên WP (#${targetWpId}), tự động chuyển từ createProduct sang updateProduct để tránh trùng lặp.`
                    );
                }
            }

            let rewrittenDescription = '';
            if (effectiveAction === 'create') {
                rewrittenDescription = await rewriteDescriptionHtml(item.normalized.content || '', {
                    dryRun,
                    logger,
                });
            }

            const input = buildProductGraphQLInput(item.normalized, {
                mode: effectiveAction,
                wpId: targetWpId,
                rewrittenDescription,
                existingGoogle: item.existingWpGoogle || null,
                includeDescription: effectiveAction === 'create',
                includeImages: effectiveAction === 'create' ? true : Boolean(item.imagesChanged),
            });

            if (skipMeta && input.fitgearLegacyProductMeta) {
                delete input.fitgearLegacyProductMeta;
            }

            if (debugPayload) {
                logger.info(`[PAYLOAD][${effectiveAction.toUpperCase()}] LegacyID=${legacyId}:\n${JSON.stringify(input, null, 2)}`);
            }

            if (dryRun) {
                logger.info(
                    `[DRY-RUN][${effectiveAction.toUpperCase()}] LegacyID=${legacyId} (${item.name}) | Fields: ${(item.changedFields || ['ALL']).join(', ')}`
                );
                if (effectiveAction === 'create') createdCount++;
                else updatedCount++;
                continue;
            }

            if (effectiveAction === 'create') {
                const resData = await graphqlRequest(
                    CREATE_PRODUCT_MUTATION,
                    { input },
                    { logger, label: `createProduct(${legacyId})`, timeoutMs: 240000 }
                );
                const created = resData?.createProduct?.product;
                if (!created?.databaseId) {
                    throw new Error('Mutation createProduct không trả về product.databaseId');
                }

                targetWpId = created.databaseId;
                targetGlobalId = created.id;
                createdCount++;

                legacyProductsCp.synced[legacyId] = {
                    wpId: created.databaseId,
                    globalId: created.id,
                    name: created.name,
                    slug: created.slug,
                    wpCategoryId: item.normalized.wpCategoryId,
                    wpBrandId: item.normalized.wpBrandId,
                    syncedAt: new Date().toISOString(),
                };
                legacyProductsCp.updatedAt = new Date().toISOString();
                writeJsonAtomic(PRODUCT_FILES.PRODUCTS_CHECKPOINT, legacyProductsCp);

                logger.success(
                    `[CREATE] LegacyID=${legacyId} -> WP #${created.databaseId} (${created.name}) - ${formatDuration(Date.now() - itemStart)}`
                );
            } else {
                const resData = await graphqlRequest(
                    UPDATE_PRODUCT_MUTATION,
                    { input },
                    { logger, label: `updateProduct(${legacyId} -> #${targetWpId})`, timeoutMs: 240000 }
                );
                const updated = resData?.updateProduct?.product;
                if (!updated?.databaseId) {
                    throw new Error('Mutation updateProduct không trả về product.databaseId');
                }

                updatedCount++;

                legacyProductsCp.synced[legacyId] = {
                    ...(legacyProductsCp.synced[legacyId] || {}),
                    wpId: updated.databaseId,
                    globalId: updated.id,
                    name: updated.name,
                    slug: updated.slug,
                    wpCategoryId: item.normalized.wpCategoryId,
                    wpBrandId: item.normalized.wpBrandId,
                    syncedAt: new Date().toISOString(),
                };
                legacyProductsCp.updatedAt = new Date().toISOString();
                writeJsonAtomic(PRODUCT_FILES.PRODUCTS_CHECKPOINT, legacyProductsCp);

                logger.success(
                    `[UPDATE] LegacyID=${legacyId} -> WP #${updated.databaseId} (${updated.name}) [${(item.changedFields || []).join(', ')}] - ${formatDuration(Date.now() - itemStart)}`
                );
            }

            pushCp.pushed[legacyId] = {
                signature: itemSignature,
                action: effectiveAction,
                wpId: targetWpId,
                globalId: targetGlobalId,
                pushedAt: new Date().toISOString(),
            };
            pushCp.updatedAt = new Date().toISOString();
            writeJsonAtomic(PRODUCT_FILES.PUSH_CHECKPOINT, pushCp);
        } catch (err) {
            errorCount++;
            logger.error(
                `Thất bại khi ${item.action} LegacyID=${legacyId} (${item.name}): ${err.message}`,
                err
            );
        }

        if (delayMs > 0) {
            await sleep(delayMs);
        }
    }

    logger.success(
        `Bước 5 hoàn tất: Tạo mới=${createdCount} | Cập nhật=${updatedCount} | Bỏ qua=${skippedCount} | Lỗi=${errorCount} (${formatDuration(Date.now() - startedAt)})`
    );

    return {
        createdCount,
        updatedCount,
        skippedCount,
        errorCount,
    };
}

module.exports = {
    runStep5PushToWp,
};
