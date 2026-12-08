const { MAX_RETRY_ATTEMPTS, RETRY_BASE_DELAY_MS } = require('../config/env');

function sleep(ms) {
    return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function isRetryableError(err) {
    if (!err) return false;
    if (err.nonRetryable) return false;
    if (err.retryable) return true;

    const msg = String(err.message || '').toLowerCase();
    const patterns = [
        'fetch failed',
        'econnreset',
        'etimedout',
        'enotfound',
        'eai_again',
        'socket hang up',
        'network',
        'timeout',
        'timed out',
        'aborted',
        'curl error',
        'unexpected eof',
        'http 408',
        'http 429',
        'http 500',
        'http 502',
        'http 503',
        'http 504',
        'gateway time-out',
        'internal server error',
        'expired token',
    ];
    return patterns.some((p) => msg.includes(p));
}

async function withRetry(
    taskFn,
    {
        logger = null,
        label = 'Tác vụ',
        maxRetries = MAX_RETRY_ATTEMPTS,
        baseDelayMs = RETRY_BASE_DELAY_MS,
        onBeforeRetry = null,
    } = {}
) {
    let attempt = 0;
    while (true) {
        try {
            return await taskFn(attempt);
        } catch (err) {
            attempt++;
            if (attempt > maxRetries || !isRetryableError(err)) {
                throw err;
            }
            const waitMs = baseDelayMs * Math.pow(2, attempt - 1);
            if (logger) {
                logger.warn(
                    `[Retry ${attempt}/${maxRetries}] ${label} gặp lỗi tạm thời (${err.message}). Thử lại sau ${(waitMs / 1000).toFixed(1)}s...`
                );
            }
            if (typeof onBeforeRetry === 'function') {
                await onBeforeRetry(err, attempt);
            }
            await sleep(waitMs);
        }
    }
}

module.exports = {
    sleep,
    isRetryableError,
    withRetry,
};
