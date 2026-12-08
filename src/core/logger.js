const fs = require('fs');
const path = require('path');
const { LOGS_DIR } = require('../config/env');

const ANSI = {
    reset: '\x1b[0m',
    bold: '\x1b[1m',
    dim: '\x1b[90m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    magenta: '\x1b[35m',
    cyan: '\x1b[36m',
    brightGreen: '\x1b[92m',
    brightYellow: '\x1b[93m',
    brightBlue: '\x1b[94m',
    brightCyan: '\x1b[96m',
};

function colorize(text, ...styles) {
    if (!styles.length) return String(text);
    return `${styles.join('')}${text}${ANSI.reset}`;
}

function stripAnsi(text) {
    return String(text).replace(/\x1b\[[0-9;]*m/g, '');
}

function formatTimestamp(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function createLogger(moduleName = 'system', runName = 'all') {
    const moduleLogDir = path.join(LOGS_DIR, moduleName);
    if (!fs.existsSync(moduleLogDir)) {
        fs.mkdirSync(moduleLogDir, { recursive: true });
    }

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const fileTs = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;

    const logFilePath = path.join(moduleLogDir, `${moduleName}-${runName}-${fileTs}.log`);
    const errorLogPath = path.join(LOGS_DIR, 'errors.log');

    function writeLine(filePath, level, message) {
        const raw = typeof message === 'string' ? message : JSON.stringify(message, null, 2);
        const clean = stripAnsi(raw);
        const lines = clean
            .split(/\r?\n/)
            .map((line) => `[${formatTimestamp()}] [${moduleName}] [${level}] ${line}`)
            .join('\n') + '\n';
        fs.appendFileSync(filePath, lines, 'utf8');
    }

    return {
        moduleName,
        logFilePath,
        errorLogPath,

        banner(title) {
            const bar = '====================================================================';
            console.log(colorize(bar, ANSI.cyan));
            console.log(colorize(`  ${title}`, ANSI.bold, ANSI.brightCyan));
            console.log(colorize(bar, ANSI.cyan));
            writeLine(logFilePath, 'BANNER', title);
        },

        step(stepNum, title) {
            const text = `\n>>> [${moduleName.toUpperCase()} - BƯỚC ${stepNum}] ${title}`;
            console.log(colorize(text, ANSI.bold, ANSI.brightBlue));
            writeLine(logFilePath, `STEP_${stepNum}`, title);
        },

        auth(msg) {
            console.log(colorize(`[AUTH] ${msg}`, ANSI.magenta));
            writeLine(logFilePath, 'AUTH', msg);
        },

        info(msg) {
            console.log(`[INFO] ${msg}`);
            writeLine(logFilePath, 'INFO', msg);
        },

        dim(msg) {
            console.log(colorize(`       ${msg}`, ANSI.dim));
            writeLine(logFilePath, 'DETAIL', msg);
        },

        progress(msg) {
            console.log(colorize(`[PROG] ${msg}`, ANSI.cyan));
            writeLine(logFilePath, 'PROGRESS', msg);
        },

        success(msg) {
            console.log(colorize(`[ OK ] ${msg}`, ANSI.bold, ANSI.brightGreen));
            writeLine(logFilePath, 'SUCCESS', msg);
        },

        skip(msg) {
            console.log(colorize(`[SKIP] ${msg}`, ANSI.yellow));
            writeLine(logFilePath, 'SKIP', msg);
        },

        warn(msg) {
            console.warn(colorize(`[WARN] ${msg}`, ANSI.brightYellow));
            writeLine(logFilePath, 'WARN', msg);
        },

        error(msg, detail = null) {
            console.error(colorize(`[ERR ] ${msg}`, ANSI.bold, ANSI.red));
            writeLine(logFilePath, 'ERROR', msg);
            writeLine(errorLogPath, 'ERROR', msg);

            if (detail !== null && detail !== undefined) {
                const detailStr =
                    detail instanceof Error
                        ? detail.stack || detail.message
                        : typeof detail === 'string'
                            ? detail
                            : JSON.stringify(detail, null, 2);
                console.error(colorize(detailStr, ANSI.red));
                writeLine(logFilePath, 'ERROR_DETAIL', detailStr);
                writeLine(errorLogPath, 'ERROR_DETAIL', detailStr);
            }
        },
    };
}

module.exports = {
    createLogger,
    colorize,
    ANSI,
};
