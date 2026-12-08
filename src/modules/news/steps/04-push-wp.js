const fs = require('fs');
const { getModulePaths, PUSH_DELAY_MS } = require('../../../config/env');
const { graphqlRequest, ensureGraphQLAuthenticated } = require('../../../services/wp-graphql');
const { rewriteDescriptionHtml } = require('../../../services/media-sync');
const { buildNewsGraphQLInput } = require('../news-mapper');
const { readJsonSafe, writeJsonAtomic, formatDuration } = require('../../../core/transform');
const { sleep } = require('../../../core/retry');

const PATHS = getModulePaths('news');

const CREATE_POST_MUTATION = `
  mutation CreatePost($input: CreatePostInput!) {
    createPost(input: $input) {
      post {
        id
        databaseId
        title
        slug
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
    debugPayload = false,
} = {}) {
    const startedAt = Date.now();
    logger.step(4, `Đẩy dữ liệu news lên WPGraphQL (Dry-run: ${dryRun})`);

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
            // Tái sử dụng media-sync.js dùng chung để chuyển ảnh bài viết sang WP Media
            const rewrittenContent = await rewriteDescriptionHtml(item.normalized.content || '', {
                dryRun,
                logger,
            });

            const input = buildNewsGraphQLInput(item.normalized, {
                mode: item.action,
                wpId: item.wpId,
                rewrittenContent,
            });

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
                    CREATE_POST_MUTATION,
                    { input },
                    { logger, label: `createPost(${legacyId})` }
                );
                const node = res?.createPost?.post;
                if (node?.databaseId) {
                    cp.synced[legacyId] = {
                        wpId: node.databaseId,
                        globalId: node.id,
                        title: node.title,
                        slug: node.slug,
                        syncedAt: new Date().toISOString(),
                    };
                    cp.updatedAt = new Date().toISOString();
                    writeJsonAtomic(PATHS.checkpointFile, cp);
                    createdCount++;
                    logger.success(`[CREATE] LegacyID=${legacyId} -> WP Post #${node.databaseId} (${node.title})`);
                }
            } else {
                const res = await graphqlRequest(
                    UPDATE_POST_MUTATION,
                    { input },
                    { logger, label: `updatePost(${legacyId})` }
                );
                const node = res?.updatePost?.post;
                if (node?.databaseId) {
                    updatedCount++;
                    logger.success(`[UPDATE] LegacyID=${legacyId} -> WP Post #${node.databaseId} (${node.title})`);
                }
            }
        } catch (err) {
            errorCount++;
            logger.error(`Lỗi xử lý News LegacyID=${legacyId}: ${err.message}`, err);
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
