const fs = require('fs');
const path = require('path');

function ensureDir(dirPath) {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
}

function readJsonSafe(filePath, fallback = null) {
    if (!fs.existsSync(filePath)) return fallback;
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (_) {
        return fallback;
    }
}

function writeJsonAtomic(filePath, data) {
    ensureDir(path.dirname(filePath));
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function toCleanString(value, fallback = '') {
    if (value === undefined || value === null) return fallback;
    return String(value).trim();
}

function toInt(val, fallback = 0) {
    const n = parseInt(String(val ?? '').trim(), 10);
    return Number.isNaN(n) ? fallback : n;
}

function toFloatOrNull(val) {
    if (val === null || val === undefined || String(val).trim() === '') return null;
    const num = Number(String(val).replace(/[^0-9.-]/g, ''));
    return Number.isFinite(num) ? num : null;
}

function normalizePriceNumber(val) {
    const n = toFloatOrNull(val);
    if (n === null || n <= 0) return null;
    return Math.round(n * 100) / 100;
}

function toFlagString(val, fallback = '0') {
    if (val === undefined || val === null || val === '') return fallback;
    if (typeof val === 'boolean') return val ? '1' : '0';
    const s = String(val).trim().toLowerCase();
    if (s === '1' || s === 'true' || s === 'còn hàng' || s === 'mặc định' || s === 'visible' || s === 'in_stock') {
        return '1';
    }
    if (s === '0' || s === 'false') {
        return '0';
    }
    return fallback;
}

function toStockFlag(val, qty = 0) {
    return toFlagString(val) === '1' || toInt(qty, 0) > 0 ? '1' : '0';
}

function toStockStatusEnum(val, qty = 0) {
    return toStockFlag(val, qty) === '1' ? 'IN_STOCK' : 'OUT_OF_STOCK';
}

function toCatalogVisibilityEnum(val) {
    return toFlagString(val) === '1' ? 'VISIBLE' : 'HIDDEN';
}

function decodeHtmlEntities(str = '') {
    const named = {
        '&nbsp;': ' ',
        '&amp;': '&',
        '&quot;': '"',
        '&apos;': "'",
        '&#039;': "'",
        '&lt;': '<',
        '&gt;': '>',
        '&ndash;': '–',
        '&mdash;': '—',
        '&lsquo;': '‘',
        '&rsquo;': '’',
        '&ldquo;': '“',
        '&rdquo;': '”',
        '&Omega;': 'Ω',
        '&omega;': 'ω',
        '&mu;': 'μ',
        '&micro;': 'µ',
        '&deg;': '°',
        '&plusmn;': '±',
        '&agrave;': 'à', '&aacute;': 'á', '&acirc;': 'â', '&atilde;': 'ã',
        '&Agrave;': 'À', '&Aacute;': 'Á', '&Acirc;': 'Â', '&Atilde;': 'Ã',
        '&egrave;': 'è', '&eacute;': 'é', '&ecirc;': 'ê',
        '&Egrave;': 'È', '&Eacute;': 'É', '&Ecirc;': 'Ê',
        '&igrave;': 'ì', '&iacute;': 'í',
        '&Igrave;': 'Ì', '&Iacute;': 'Í',
        '&ograve;': 'ò', '&oacute;': 'ó', '&ocirc;': 'ô', '&otilde;': 'õ',
        '&Ograve;': 'Ò', '&Oacute;': 'Ó', '&Ocirc;': 'Ô', '&Otilde;': 'Õ',
        '&ugrave;': 'ù', '&uacute;': 'ú',
        '&Ugrave;': 'Ù', '&Uacute;': 'Ú',
        '&yacute;': 'ý', '&Yacute;': 'Ý',
    };

    return String(str).replace(/&[a-zA-Z0-9#]+;/g, (entity) => {
        if (named[entity]) return named[entity];
        const numMatch = entity.match(/^&#(\d+);$/);
        if (numMatch) return String.fromCharCode(Number(numMatch[1]));
        const hexMatch = entity.match(/^&#x([0-9a-fA-F]+);$/);
        if (hexMatch) return String.fromCharCode(parseInt(hexMatch[1], 16));
        return entity;
    });
}

function cleanLegacyEditorHtml(html = '') {
    if (!html || typeof html !== 'string') return '';
    return html
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .replace(/<a\b[^>]*\bonclick\s*=\s*["']?saveItem\(\)["']?[^>]*>[\s\S]*?<\/a>/gi, '')
        .trim();
}

function normalizeHtmlForCompare(html = '', wpBaseUrl = '') {
    let cleaned = cleanLegacyEditorHtml(String(html || ''));
    if (!cleaned) return '';

    cleaned = decodeHtmlEntities(cleaned);

    if (wpBaseUrl) {
        const escapedWp = wpBaseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        cleaned = cleaned.replace(new RegExp(escapedWp, 'gi'), '');
    }
    cleaned = cleaned.replace(/https?:\/\/(www\.)?fitgearshop\.vn/gi, '');

    // Chuẩn hóa các biến đổi tự động của TinyMCE / ACF WYSIWYG trên WordPress
    cleaned = cleaned
        .replace(/<\/?tbody\b[^>]*>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<hr\s*\/?>/gi, '<hr>')
        .replace(/<\/?(p|div)\b[^>]*>/gi, '\n')
        .replace(/\s+(loading|decoding|fetchpriority|srcset|sizes|width|height|class|id|style)=("[^"]*"|'[^']*')/gi, '')
        .replace(/<img\b[^>]*?\bsrc=(["'])([^"']+)\1[^>]*>/gi, (_, __, src) => `[IMG:${src.trim()}]`)
        .replace(/<[^>]+>/g, ' ')
        .replace(/\u00A0/g, ' ')
        .replace(/\r\n/g, '\n')
        .replace(/\s+/g, ' ')
        .trim();

    return cleaned;
}

function formatDuration(ms) {
    if (ms < 1000) return `${Math.round(ms)}ms`;
    const totalSec = ms / 1000;
    if (totalSec < 60) return `${totalSec.toFixed(2)}s`;
    const mins = Math.floor(totalSec / 60);
    const secs = (totalSec % 60).toFixed(1);
    return `${mins}m ${secs}s`;
}

module.exports = {
    ensureDir,
    readJsonSafe,
    writeJsonAtomic,
    toCleanString,
    toInt,
    toFloatOrNull,
    normalizePriceNumber,
    toFlagString,
    toStockFlag,
    toStockStatusEnum,
    toCatalogVisibilityEnum,
    decodeHtmlEntities,
    cleanLegacyEditorHtml,
    normalizeHtmlForCompare,
    formatDuration,
};
