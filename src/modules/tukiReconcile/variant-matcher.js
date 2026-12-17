const { toCleanString, decodeHtmlEntities } = require('../../core/transform');

const DEFAULT_VARIATION_NAMES = new Set(['mac dinh', 'default', 'none', 'khong']);

// Các nhãn trạng thái/đóng gói dùng chung trên CMS Web (không phải thông số size/phiên bản thực)
const GENERIC_STATUS_VARIATION_NAMES = new Set([
    'nguyen seal',
    'hang nguyen seal',
    'hang new',
    'new',
    'moi',
    'hang moi',
    'fullbox',
    'full box',
    'chinh hang',
    'likenew',
    'like new',
    'used',
    'hang cu',
    'cu',
    'demo',
    'open box',
    'openbox',
    'nobox',
    'no box',
]);

// Từ khóa định danh model / thế hệ / phiên bản đặc biệt (không được coi là từ nhiễu)
const MODEL_QUALIFIER_WORDS = new Set([
    'encore',
    'se',
    'special',
    'limited',
    'gold',
    'silver',
    'black',
    'white',
    'pro',
    'plus',
    'max',
    'mini',
    'ultra',
    'air',
    'lite',
    'anc',
    'wireless',
    'bt',
    'studio',
    'balanced',
    'mixing',
    'reference',
    'signature',
    'anniversary',
    'deluxe',
    'upgrade',
    'package',
    'open',
    'closed',
]);

// Phân loại nhóm sản phẩm / phụ kiện (ưu tiên kiểm tra phụ kiện trước thiết bị chính)
const PRODUCT_KIND_RULES = [
    {
        kind: 'earpad',
        patterns: [
            /\b(dem\s*tai\s*nghe|pad\s*tai\s*nghe|ear\s*pads?|ear\s*cushions?|replacement\s*pads?)\b/,
        ],
    },
    {
        kind: 'eartip',
        patterns: [
            /\b(nut\s*tai\s*nghe|tip\s*tai\s*nghe|ear\s*tips?|foam\s*tips?|silicone\s*tips?|spinfit)\b/,
        ],
    },
    {
        kind: 'headband',
        patterns: [
            /\b(headband|dem\s*dinh\s*dau|boc\s*headband|dem\s*dau)\b/,
        ],
    },
    {
        kind: 'cable',
        patterns: [
            /\b(day\s*tai\s*nghe|day\s*dan|day\s*tin\s*hieu|day\s*loa|day\s*nguon|day\s*sac|day\s*noi\s*dai|cap\s*sac|cap\s*tin\s*hieu|cap\s*am\s*thanh|cap\s*chuyen|jack\s*chuyen|dau\s*chuyen|cables?|cords?)\b/,
        ],
    },
    {
        kind: 'case',
        patterns: [
            /\b(hop\s*dung|tui\s*dung|bao\s*da|op\s*lung|carrying\s*case|protective\s*case|storage\s*bag|pouch)\b/,
        ],
    },
    {
        kind: 'stand',
        patterns: [
            /\b(chan\s*ke\s*loa|chan\s*loa|gia\s*do|speaker\s*stands?|headphone\s*stands?)\b/,
        ],
    },
    {
        kind: 'remote',
        patterns: [
            /\b(remote|dieu\s*khien\s*tu\s*xa)\b/,
        ],
    },
    {
        kind: 'explicit_device',
        patterns: [
            /\b(tai\s*nghe|headphones?|earphones?|iems?|tws|true\s*wireless|loa|speakers?|subwoofer|soundbar|may\s*nghe\s*nhac|dau\s*giai\s*ma|bo\s*giai\s*ma|dac|amply|amplifier|mam\s*dia\s*than|turntable|micro|microphone)\b/,
        ],
    },
];

// Mã model phụ kiện đặc thù của hãng (ví dụ dòng đệm tai nghe Beyerdynamic EDT)
const EXPLICIT_DEVICE_GUARD_REGEX =
    /\b(tai\s*nghe|headphones?|earphones?|iems?|loa|speakers?|may\s*nghe\s*nhac|dau\s*giai\s*ma|bo\s*giai\s*ma|dac|amply|amplifier)\b/;
const BEYERDYNAMIC_EARPAD_MODEL_REGEX = /\bedt\s*(?:\d{3,4}|c[\s-]*one)\b/;

const GENERIC_CATEGORY_PREFIXES = [
    'nut tai nghe',
    'tip tai nghe',
    'dem tai nghe',
    'pad tai nghe',
    'earpads',
    'earpad',
    'ear pads',
    'ear pad',
    'eartips',
    'eartip',
    'ear tips',
    'ear tip',
    'day tai nghe',
    'day dan',
    'day tin hieu',
    'day loa',
    'day nguon',
    'day sac',
    'cap sac',
    'cap tin hieu',
    'cap am thanh',
    'tai nghe khong day',
    'tai nghe chup tai',
    'tai nghe nhet tai',
    'tai nghe',
    'loa khong day',
    'loa bluetooth',
    'loa vi tinh',
    'loa subwoofer',
    'loa tram',
    'loa deo co',
    'loa tich hop den',
    'loa',
    'chan ke loa',
    'chan loa',
    'may nghe nhac',
    'dau giai ma',
    'bo giai ma',
    'amply tinh dien',
    'amply',
    'bo chuyen doi',
    'hop dung',
    'tui dung',
    'bao da',
    'op lung',
];

const STOP_WORDS = new Set([
    'va',
    'cho',
    'cua',
    'chinh',
    'hang',
    'moi',
    'ban',
    'mau',
    'size',
    'co',
    'loai',
    'cap',
    'soi',
    'chiec',
    'cai',
    'vi',
    'hop',
    'bo',
    'gom',
    'nguyen',
    'seal',
    'fullbox',
    'demo',
    'phien',
    'tro',
    'khang',
    'with',
    'for',
    'the',
    'and',
    'in',
    'to',
    'ra',
]);

// Ánh xạ từ khóa màu / lớp hoàn thiện Việt <-> Anh sang mã chuẩn hóa
const COLOR_PHRASE_RULES = [
    { pattern: /\b(matte\s*black|space\s*black|jet\s*black|midnight\s*black|lyquid\s*black|liquid\s*black|den\s*nham|den\s*mo)\b/g, canonical: ['black'] },
    { pattern: /\b(hi[\s-]*gloss\s*white|matte\s*white|pearl\s*white|arctic\s*white|trang\s*ngoc|trang\s*mo)\b/g, canonical: ['white'] },
    { pattern: /\b(matte\s*blue|navy\s*blue|sky\s*blue|blue\s*fusion|xanh\s*duong|xanh\s*bien|xanh\s*mo|xanh\s*dam|xanh\s*nhat|navy|cobalt|cyan)\b/g, canonical: ['blue'] },
    { pattern: /\b(matte\s*green|olive\s*green|forest\s*green|xanh\s*la|xanh\s*reu|xanh\s*linh|xanh\s*ngoc|emerald|olive)\b/g, canonical: ['green'] },
    { pattern: /\b(soft\s*jade|jade|mint|xanh\s*bac\s*ha)\b/g, canonical: ['jade', 'green'] },
    { pattern: /\b(peach\s*blush|peach|hong\s*dao|cam\s*dao)\b/g, canonical: ['peach'] },
    { pattern: /\b(coral|san\s*ho)\b/g, canonical: ['coral', 'pink'] },
    { pattern: /\b(hi[\s-]*gloss\s*red|crimson|burgundy|do\s*do|do\s*dam)\b/g, canonical: ['red'] },
    { pattern: /\b(space\s*gr[ae]y|dark\s*gr[ae]y|light\s*gr[ae]y|charcoal|graphite|xam\s*dam|xam\s*nhat|ghi\s*xam)\b/g, canonical: ['grey'] },
    { pattern: /\b(rose\s*gold|vang\s*hong)\b/g, canonical: ['pink', 'gold'] },
    { pattern: /\b(champagne|vang\s*dong|vang\s*sam\s*panh)\b/g, canonical: ['gold'] },
    { pattern: /\b(limoncello\s*yellow|vang\s*chanh)\b/g, canonical: ['yellow'] },
    { pattern: /\b(trong\s*suot|transparent|clear)\b/g, canonical: ['clear'] },
    { pattern: /\b(black|den)\b/g, canonical: ['black'] },
    { pattern: /\b(white|trang)\b/g, canonical: ['white'] },
    { pattern: /\b(silver|sliver|bac)\b/g, canonical: ['silver'] },
    { pattern: /\b(rhodium)\b/g, canonical: ['rhodium', 'silver'] },
    { pattern: /\b(blue)\b/g, canonical: ['blue'] },
    { pattern: /\b(green)\b/g, canonical: ['green'] },
    { pattern: /\b(teal|turquoise)\b/g, canonical: ['teal', 'blue'] },
    { pattern: /\b(xanh)\b/g, canonical: ['blue', 'green'] },
    { pattern: /\b(red|do)\b/g, canonical: ['red'] },
    { pattern: /\b(gr[ae]y|xam|ghi)\b/g, canonical: ['grey'] },
    { pattern: /\b(gold|dong|bronze|copper)\b/g, canonical: ['gold'] },
    { pattern: /\b(yellow|vang)\b/g, canonical: ['yellow'] },
    { pattern: /\b(brown|nau)\b/g, canonical: ['brown'] },
    { pattern: /\b(orange|cam)\b/g, canonical: ['orange'] },
    { pattern: /\b(purple|violet|lavender|tim)\b/g, canonical: ['purple'] },
    { pattern: /\b(pink|hong)\b/g, canonical: ['pink'] },
    { pattern: /\b(walnut|wanut|beech|go\s*oc\s*cho)\b/g, canonical: ['walnut', 'wood'] },
    { pattern: /\b(bamboo|tre)\b/g, canonical: ['bamboo', 'wood'] },
    { pattern: /\b(sand|beige|cream|ivory|kem)\b/g, canonical: ['sand'] },
    { pattern: /\b(titanium|titan|gunmetal)\b/g, canonical: ['titanium', 'grey'] },
];

// Mẫu bóc tách size / chuẩn jack / chiều dài / trở kháng / điện áp / công suất / nền tảng console / cấu hình
const SIZE_SPEC_PATTERNS = [
    /\b(\d+(?:[.,]\d+)?\s*mm)\b/g,
    /\b(\d+(?:[.,]\d+)?\s*(?:m|met|cm))\b/g,
    /\b(\d+\s*ohms?)\b/g,
    /\b(\d+(?:[.,]\d+)?\s*(?:v|w|a))\b/g,
    /\b(\d+\s*gb(?:\s*\/\s*\d+\s*gb)?)\b/g,
    /\b(type[\s-]*c|usb[\s-]*c)\b/g,
    /\b(lightning|lingt)\b/g,
    /\b(mmcx)\b/g,
    /\b(2[\s-]*pin|0[.,]78\s*mm)\b/g,
    /\b(qdc|pentaconn)\b/g,
    /\b(rca|xlr|coaxial|optical|toslink)\b/g,
    /\b(play\s*station|playtation|ps\s*[45]?)\b/g,
    /\b(xbox(?:\s*series\s*[xs])?)\b/g,
    /\b(nintendo\s*switch|switch)\b/g,
    /\b(?:size\s*)?(xxs|xs|ss|ms|sm|ml|lm|xl|xxl)\b/g,
    /\bsize\s*(s|m|l)\b/g,
    /\b(s\s*\/\s*ss|m\s*\/\s*s|ml\s*\/\s*m|l\s*\/\s*ml|m\s*\/\s*l|s\s*\/\s*m)\b/g,
];

const EXPLICIT_SIZE_UNIT_REGEX =
    /\b(\d+(?:\.\d+)?(?:mm|m|cm|ohm|gb|v|w|a)|type-c|usb-c|lightning|mmcx|2-pin|qdc|pentaconn|rca|xlr|coaxial|optical|toslink|playstation|xbox|switch|size)\b/;

function removeVietnameseAccents(str = '') {
    return String(str || '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
}

function normalizeBaseText(raw = '') {
    const decoded = decodeHtmlEntities(toCleanString(raw)).toLowerCase();
    const ascii = removeVietnameseAccents(decoded);
    return ascii
        .replace(/(\d+),(\d+)/g, '$1.$2')
        .replace(/(\d+)\s*ohms?\b/g, '$1ohm')
        .replace(/\b(?:mk|mark)\s*iii\b/g, 'mk3')
        .replace(/\b(?:mk|mark)\s*ii\b/g, 'mk2')
        .replace(/\b(?:mk|mark)\s*iv\b/g, 'mk4')
        .replace(/\b(?:mk|mark)\s*i\b/g, 'mk1')
        // Tách hậu tố size S/M/L dính liền sau mã số từ 3 chữ số (ví dụ 030L -> 030 l, 030S -> 030 s)
        .replace(/\b(\d{3,})(s|m|l)\b/g, '$1 $2')
        .replace(/[()[\]{}|–—_:,;]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function detectProductKind(rawText = '') {
    const norm = normalizeBaseText(rawText);
    if (!norm) return 'unspecified';

    for (const rule of PRODUCT_KIND_RULES) {
        for (const regex of rule.patterns) {
            if (regex.test(norm)) {
                return rule.kind;
            }
        }
    }

    if (!EXPLICIT_DEVICE_GUARD_REGEX.test(norm) && BEYERDYNAMIC_EARPAD_MODEL_REGEX.test(norm)) {
        return 'earpad';
    }

    return 'unspecified';
}

function isAccessoryKind(kind = '') {
    return (
        kind === 'earpad' ||
        kind === 'eartip' ||
        kind === 'headband' ||
        kind === 'cable' ||
        kind === 'case' ||
        kind === 'stand' ||
        kind === 'remote'
    );
}

function escapeRegExp(str = '') {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhrase(haystackNorm = '', phraseNorm = '') {
    if (!haystackNorm || !phraseNorm || phraseNorm.length < 2) return false;
    const regex = new RegExp(`(?:^|\\s)${escapeRegExp(phraseNorm)}(?:$|\\s)`);
    return regex.test(haystackNorm);
}

function hasPositiveNumericValue(val) {
    if (typeof val === 'number') {
        return Number.isFinite(val) && val > 0;
    }
    const raw = toCleanString(val);
    if (!raw || raw.startsWith('-')) return false;
    const digitsOnly = raw.replace(/\D/g, '');
    return digitsOnly.length > 0 && Number(digitsOnly) > 0;
}

function hasVariationStock(variationObj) {
    if (!variationObj || typeof variationObj !== 'object') return false;
    return hasPositiveNumericValue(variationObj.kho);
}

function hasVariationPrice(variationObj) {
    if (!variationObj || typeof variationObj !== 'object') return false;
    const priceFields = [
        variationObj.price,
        variationObj.priceRegular,
        variationObj.priceSale,
        variationObj.regularPrice,
        variationObj.salePrice,
        variationObj.gia,
        variationObj.giaBan,
        variationObj.gia_ban,
    ];
    return priceFields.some((p) => hasPositiveNumericValue(p));
}

function hasVariationStockOrPrice(variationObj) {
    return hasVariationStock(variationObj) || hasVariationPrice(variationObj);
}

function stripGenericCategoryPrefix(normalizedText = '') {
    let text = normalizedText;
    for (const prefix of GENERIC_CATEGORY_PREFIXES) {
        if (text.startsWith(`${prefix} `)) {
            text = text.slice(prefix.length).trim();
            break;
        }
    }
    return text;
}

function isDefaultVariationName(name = '') {
    const norm = normalizeBaseText(name);
    return !norm || DEFAULT_VARIATION_NAMES.has(norm);
}

function isPlaceholderVariationName(name = '') {
    const norm = normalizeBaseText(name);
    return !norm || DEFAULT_VARIATION_NAMES.has(norm) || GENERIC_STATUS_VARIATION_NAMES.has(norm);
}

function extractColorHints(rawText = '') {
    let norm = normalizeBaseText(rawText);
    if (!norm) return [];
    norm = norm.replace(/^mau\s+/, '').trim();

    const found = new Set();
    for (const rule of COLOR_PHRASE_RULES) {
        rule.pattern.lastIndex = 0;
        if (rule.pattern.test(norm)) {
            for (const c of rule.canonical) {
                found.add(c);
            }
        }
    }

    // Ký hiệu mạ (G) = Gold, (R) = Rhodium ở cuối tên mã (ví dụ Furutech FP-200B (G), GTX-D (R))
    if (/\bg\s*$/.test(norm)) {
        found.add('gold');
    }
    if (/\br\s*$/.test(norm)) {
        found.add('rhodium');
        found.add('silver');
    }

    return Array.from(found);
}

function normalizeSizeToken(rawToken = '') {
    let t = normalizeBaseText(rawToken)
        .replace(/^size\s+/, '')
        .replace(/\s+/g, '')
        .trim();

    if (!t) return '';
    if (t === 'usbc' || t === 'usb-c' || t === 'typec' || t === 'type-c') return 'type-c';
    if (t === 'lingt' || t === 'lightning') return 'lightning';
    if (t === '2pin' || t === '2-pin' || t === '0.78mm') return '2-pin';
    if (/^(?:playstation|playtation|ps[45]?)$/.test(t)) return 'playstation';
    if (/^xbox/.test(t)) return 'xbox';
    if (/^(?:nintendoswitch|switch)$/.test(t)) return 'switch';
    if (/^\d+\s*ohms?$/.test(t)) return t.replace(/ohms?$/, 'ohm');
    if (/^\d+(?:\.\d+)?met$/.test(t)) return t.replace('met', 'm');
    if (t === '100cm') return '1m';
    if (t === '120cm') return '1.2m';
    if (t === '150cm') return '1.5m';
    if (t === '200cm') return '2m';
    return t;
}

function extractSizeHints(rawText = '') {
    const norm = normalizeBaseText(rawText);
    if (!norm) return [];

    const found = new Set();
    for (const regex of SIZE_SPEC_PATTERNS) {
        regex.lastIndex = 0;
        let match;
        while ((match = regex.exec(norm)) !== null) {
            const token = normalizeSizeToken(match[1] || match[0]);
            if (token) {
                found.add(token);
            }
        }
    }

    // Chuỗi biến thể ngắn đứng độc lập (ví dụ size.name = "S", "M", "L") hoặc hậu tố sau mã số (030 s / 030 l)
    const bare = norm.replace(/^size\s+/, '').trim();
    if (/^(s|m|l)$/.test(bare)) {
        found.add(bare);
    }
    const trailingSizeMatch = norm.match(/\b\d{3,}\s+(s|m|l)\b/);
    if (trailingSizeMatch) {
        found.add(trailingSizeMatch[1]);
    }

    return Array.from(found);
}

/**
 * Xác định nhóm thông số kỹ thuật của size để phát hiện xung đột cứng (ví dụ 250ohm vs 32ohm, 12v vs 5v/9v, PlayStation vs Xbox)
 */
function classifySizeCategory(token = '') {
    if (/^\d+ohm$/.test(token)) return 'impedance';
    if (/^\d+(?:\.\d+)?mm$/.test(token)) return 'plug_mm';
    if (/^\d+(?:\.\d+)?(?:m|cm)$/.test(token)) return 'length';
    if (/^\d+(?:\.\d+)?v$/.test(token)) return 'voltage';
    if (/^\d+(?:\.\d+)?(?:w|a)$/.test(token)) return 'power';
    if (/^\d+gb/.test(token)) return 'capacity';
    if (token === 'playstation' || token === 'xbox' || token === 'switch') return 'platform';
    if (token === 'type-c' || token === 'lightning' || token === 'mmcx' || token === '2-pin' || token === 'qdc' || token === 'pentaconn') {
        return 'connector';
    }
    return 'generic';
}

function tokenizeModelWords(rawText = '') {
    const stripped = stripGenericCategoryPrefix(normalizeBaseText(rawText));
    if (!stripped) return [];
    return stripped
        .split(/[\s/-]+/)
        .map((t) => t.replace(/^[^a-z0-9+]+|[^a-z0-9+]+$/g, ''))
        .filter((t) => t.length > 0 && !STOP_WORDS.has(t));
}

function extractModelCodes(tokens = []) {
    return tokens.filter((t) => {
        if (t.length < 2) return false;
        const hasLetter = /[a-z]/.test(t);
        const hasDigit = /\d/.test(t);
        if (hasLetter && hasDigit) return true;
        if (/^[a-z]{1,4}\d+[a-z0-9+.-]*$/.test(t)) return true;
        return false;
    });
}

function extractModelQualifiers(tokens = []) {
    return tokens.filter((t) => {
        if (/^[2-9]$/.test(t)) return true;
        if (/^mk[1-5]$/.test(t)) return true;
        return MODEL_QUALIFIER_WORDS.has(t);
    });
}

function buildCatalogIndex(products = []) {
    const tokenToProductIndices = new Map();
    const indexedProducts = [];

    for (let idx = 0; idx < products.length; idx += 1) {
        const product = products[idx];
        const nameNorm = normalizeBaseText(product.name);
        const title2Norm = normalizeBaseText(product.description?.title2 || '');
        const productKind = detectProductKind(product.name);
        const coreTokens = tokenizeModelWords(product.name);
        const title2Tokens = tokenizeModelWords(product.description?.title2 || '');
        const allSearchTokens = Array.from(new Set([...coreTokens, ...title2Tokens]));
        const modelCodes = extractModelCodes(coreTokens);
        const modelQualifiers = extractModelQualifiers(coreTokens);

        const productColorHints = new Set(extractColorHints(product.name));
        const productSizeHints = new Set(extractSizeHints(product.name));

        const rawColors = Array.isArray(product.colors) ? product.colors : [];
        const rawSizes = Array.isArray(product.sizes) ? product.sizes : [];

        const preparedColors = rawColors.map((c) => ({
            ...c,
            isDefault: isDefaultVariationName(c.name),
            isPlaceholder: isPlaceholderVariationName(c.name),
            hasStock: hasVariationStock(c),
            hasPrice: hasVariationPrice(c),
            hasStockOrPrice: hasVariationStockOrPrice(c),
            normName: normalizeBaseText(c.name).replace(/^mau\s+/, '').trim(),
            colorHints: extractColorHints(c.name),
            tokens: tokenizeModelWords(c.name),
        }));

        const preparedSizes = rawSizes.map((s) => ({
            ...s,
            isDefault: isDefaultVariationName(s.name),
            isPlaceholder: isPlaceholderVariationName(s.name),
            hasStock: hasVariationStock(s),
            hasPrice: hasVariationPrice(s),
            hasStockOrPrice: hasVariationStockOrPrice(s),
            normName: normalizeBaseText(s.name),
            sizeHints: extractSizeHints(s.name),
            tokens: tokenizeModelWords(s.name),
        }));

        const realColors = preparedColors.filter((c) => !c.isPlaceholder);
        const realSizes = preparedSizes.filter((s) => !s.isPlaceholder);

        const entry = {
            idx,
            product,
            nameNorm,
            title2Norm,
            productKind,
            coreTokens,
            coreTokenSet: new Set(coreTokens),
            allSearchTokenSet: new Set(allSearchTokens),
            modelCodes,
            modelQualifiers,
            productColorHints,
            productSizeHints,
            hasRealColors: realColors.length > 0,
            hasRealSizes: realSizes.length > 0,
            preparedColors,
            preparedSizes,
        };

        indexedProducts.push(entry);

        for (const token of allSearchTokens) {
            if (token.length < 2) continue;
            if (!tokenToProductIndices.has(token)) {
                tokenToProductIndices.set(token, []);
            }
            tokenToProductIndices.get(token).push(idx);
        }
    }

    return {
        indexedProducts,
        tokenToProductIndices,
    };
}

/**
 * Xếp hạng mức độ hoạt động thực tế của biến thể trên Web:
 *   1. Tên khác "Mặc định" / nhãn trạng thái (!isPlaceholder) -> +8
 *   2. Tồn kho > 0 (hasStock) -> +4
 *   3. Giá > 0 (hasPrice) -> +2
 *   4. Ưu tiên chiều Color trên CMS Web khi hòa điểm -> +1 (khi isColorDimension = true)
 */
function rankVariationActivity(v, isColorDimension = false) {
    if (!v) return -1;
    let rank = 0;
    if (!v.isPlaceholder) rank += 8;
    if (v.hasStock) rank += 4;
    if (v.hasPrice) rank += 2;
    if (isColorDimension) rank += 1;
    return rank;
}

function pickBestActiveVariation(variations = [], isColorDimension = false) {
    if (!Array.isArray(variations) || variations.length === 0) return null;
    let best = null;
    let bestRank = -1;
    for (const v of variations) {
        if (!toCleanString(v.id)) continue;
        const r = rankVariationActivity(v, isColorDimension);
        if (r > bestRank) {
            bestRank = r;
            best = v;
        }
    }
    return best;
}

/**
 * Chấm điểm biến thể Color và Size theo thang 0 -> 100:
 *   0  : Không có dữ liệu biến thể / biến thể mặc định trên SP quản lý biến thể thực ở chiều kia
 *   5  : Biến thể dự phòng (fallback) trên SP nhiều phân loại hoặc lệch màu/size -> đánh dấu cần review
 *   10 : Biến thể mặc định/nhãn chung có giá = 0 và tồn = 0 (khi SP không có biến thể thực nào)
 *   15 : Biến thể mặc định/nhãn chung có giá > 0 hoặc tồn kho > 0 (+1 cho color vì là bản ghi chính trên CMS)
 *   18 : Biến thể mặc định/nhãn chung có cả giá > 0 và tồn kho > 0 (+1 cho color)
 *   20 : Suy luận biến thể thực duy nhất của SP (single_color / single_size, chỉ khi không xung đột thông số)
 *   50 : Khớp token thô trong tên hàng Tuki
 *   60 : Khớp từ khóa suy luận từ phân loại sàn TMĐT (Shopee / TikTok)
 *   70 : Khớp token thành phần tên biến thể (ví dụ "Peach" -> "Peach blush")
 *   75 : Khớp nhóm thuộc tính chuẩn hóa rộng / giao một phần
 *   85 : Khớp chính xác 1-1 từ khóa chuẩn hóa trên tên hàng Tuki (ví dụ "PS" -> "PlayStation", "250 ohms" -> "250ohm", "12V" -> "12v")
 *   95 : Khớp nguyên cụm tên biến thể chuẩn hóa trong tên hàng Tuki
 *   100: Khớp nguyên cụm + dấu hiệu định danh thuộc tính rõ ràng
 */
function evaluateVariationBinding(entry, {
    tenMatHangNorm = '',
    coreTokens = [],
    effectiveColorHints = [],
    effectiveSizeHints = [],
    fallbackColorHints = [],
    fallbackSizeHints = [],
} = {}) {
    const validColors = entry.preparedColors.filter((c) => toCleanString(c.id));
    const validSizes = entry.preparedSizes.filter((s) => toCleanString(s.id));

    const realColors = validColors.filter((c) => !c.isPlaceholder);
    const realSizes = validSizes.filter((s) => !s.isPlaceholder);
    const placeholderColors = validColors.filter((c) => c.isPlaceholder);
    const placeholderSizes = validSizes.filter((s) => s.isPlaceholder);

    const bestPlaceholderColor = pickBestActiveVariation(placeholderColors, true);
    const bestPlaceholderSize = pickBestActiveVariation(placeholderSizes, false);
    const hasExplicitColorKeyword = /\bmau\b/.test(tenMatHangNorm);

    // 1. Chấm điểm nhóm Color (0 -> 100)
    let matchedColor = null;
    let colorScore = 0;
    let colorMatchReason = '';
    let hasColorConflict = false;

    if (realColors.length > 0) {
        let bestC = null;
        let bestCScore = 0;

        for (const c of realColors) {
            let candScore = 0;

            // Mức 95-100: Nguyên cụm tên màu chuẩn hóa xuất hiện trong tên hàng Tuki
            if (c.normName && !entry.productColorHints.has(c.normName) && containsWholePhrase(tenMatHangNorm, c.normName)) {
                candScore = hasExplicitColorKeyword ? 100 : 95;
            }

            // Mức 75-85: Khớp theo từ điển chuẩn hóa từ tên hàng Tuki
            if (candScore < 85 && effectiveColorHints.length > 0 && c.colorHints.length > 0) {
                const overlap = c.colorHints.filter((h) => effectiveColorHints.includes(h));
                if (overlap.length > 0) {
                    const isExactOneToOne =
                        overlap.length === c.colorHints.length &&
                        overlap.length === effectiveColorHints.length;
                    const sc = isExactOneToOne ? 85 : 75;
                    if (sc > candScore) candScore = sc;
                }
            }

            // Mức 70: Khớp token thành phần tên màu (ví dụ "Peach" khớp "Peach blush")
            if (candScore < 70 && c.tokens.length > 0) {
                const distinctColorTokens = c.tokens.filter((t) => t.length >= 3 && !entry.coreTokenSet.has(t));
                const tokenOverlap = distinctColorTokens.filter((t) => coreTokens.includes(t));
                if (tokenOverlap.length > 0) {
                    candScore = 70;
                }
            }

            // Mức 60: Khớp theo từ khóa màu trên phân loại Shopee/TikTok
            if (candScore < 60 && fallbackColorHints.length > 0 && c.colorHints.length > 0) {
                const fbOverlap = c.colorHints.filter((h) => fallbackColorHints.includes(h));
                if (fbOverlap.length > 0) {
                    candScore = 60;
                }
            }

            // Mức 50: Khớp token thô
            if (candScore < 50 && c.normName && coreTokens.includes(c.normName)) {
                candScore = 50;
            }

            if (candScore > bestCScore) {
                bestCScore = candScore;
                bestC = c;
            }
        }

        if (bestC && bestCScore > 0) {
            matchedColor = bestC;
            colorScore = bestCScore;
            colorMatchReason = `color:${bestC.name}(${bestCScore})`;
        } else if (bestPlaceholderColor && bestPlaceholderColor.hasStockOrPrice) {
            matchedColor = bestPlaceholderColor;
            colorScore = (bestPlaceholderColor.hasStock && bestPlaceholderColor.hasPrice ? 18 : 15) + 1;
            hasColorConflict = effectiveColorHints.length > 0;
            colorMatchReason = `default_color:${bestPlaceholderColor.name}(${colorScore})`;
        } else if (effectiveColorHints.length > 0) {
            hasColorConflict = true;
            colorScore = 0;
        } else if (realColors.length === 1 && realSizes.length === 0) {
            matchedColor = realColors[0];
            colorScore = 20;
            colorMatchReason = `single_color:${realColors[0].name}(20)`;
        }
    } else if (bestPlaceholderColor) {
        matchedColor = bestPlaceholderColor;
        if (bestPlaceholderColor.hasStock && bestPlaceholderColor.hasPrice) {
            colorScore = 19;
        } else if (bestPlaceholderColor.hasStockOrPrice) {
            colorScore = 16;
        } else {
            colorScore = 11;
        }
        if (effectiveColorHints.length > 0) {
            hasColorConflict = true;
        }
        colorMatchReason = `default_color:${bestPlaceholderColor.name}(${colorScore})`;
    }

    // 2. Chấm điểm nhóm Size (0 -> 100)
    let matchedSize = null;
    let sizeScore = 0;
    let sizeMatchReason = '';
    let hasSizeConflict = false;
    let hasHardSpecConflict = false;

    if (realSizes.length > 0) {
        let bestS = null;
        let bestSScore = 0;

        for (const s of realSizes) {
            let candScore = 0;

            // Mức 95-100: Nguyên cụm tên size/chuẩn jack xuất hiện trong tên hàng Tuki
            if (s.normName && !entry.productSizeHints.has(s.normName) && containsWholePhrase(tenMatHangNorm, s.normName)) {
                const hasExplicitUnit = EXPLICIT_SIZE_UNIT_REGEX.test(s.normName) || /\bsize\b/.test(tenMatHangNorm);
                candScore = hasExplicitUnit ? 100 : 95;
            }

            // Mức 75-85: Khớp theo quy tắc thông số chuẩn hóa từ tên hàng Tuki (ví dụ PS <-> PlayStation, 250ohm <-> 250ohm, 12V <-> 12v)
            if (candScore < 85 && effectiveSizeHints.length > 0 && s.sizeHints.length > 0) {
                const overlap = s.sizeHints.filter((h) => effectiveSizeHints.includes(h));
                if (overlap.length > 0) {
                    const isExactOneToOne =
                        overlap.length === s.sizeHints.length &&
                        overlap.length === effectiveSizeHints.length;
                    const sc = isExactOneToOne ? 85 : 75;
                    if (sc > candScore) candScore = sc;
                }
            }

            // Mức 60: Khớp theo thông số size trên phân loại Shopee/TikTok
            if (candScore < 60 && fallbackSizeHints.length > 0 && s.sizeHints.length > 0) {
                const fbOverlap = s.sizeHints.filter((h) => fallbackSizeHints.includes(h));
                if (fbOverlap.length > 0) {
                    candScore = 60;
                }
            }

            // Mức 50: Khớp token thô của biến thể size
            if (candScore < 50 && s.tokens.length > 0) {
                const distinctSizeTokens = s.tokens.filter((t) => !entry.coreTokenSet.has(t));
                const baseTokens = distinctSizeTokens.length > 0 ? distinctSizeTokens : s.tokens;
                const tokenOverlap = baseTokens.filter((t) => coreTokens.includes(t));
                if (tokenOverlap.length > 0 && tokenOverlap.length / baseTokens.length >= 0.5) {
                    candScore = 50;
                }
            }

            if (candScore > bestSScore) {
                bestSScore = candScore;
                bestS = s;
            }
        }

        if (bestS && bestSScore > 0) {
            matchedSize = bestS;
            sizeScore = bestSScore;
            sizeMatchReason = `size:${bestS.name}(${bestSScore})`;
        } else if (effectiveSizeHints.length > 0) {
            hasSizeConflict = true;
            // Kiểm tra xung đột thông số kỹ thuật cứng cùng loại (ví dụ Tuki 250ohm vs Web 32ohm, Tuki 12V vs Web 5V/9V)
            const tukiCategories = new Set(effectiveSizeHints.map(classifySizeCategory));
            for (const s of realSizes) {
                for (const sh of s.sizeHints) {
                    const cat = classifySizeCategory(sh);
                    if (cat !== 'generic' && tukiCategories.has(cat)) {
                        hasHardSpecConflict = true;
                        break;
                    }
                }
            }
            sizeScore = 0;
        } else if (bestPlaceholderSize && bestPlaceholderSize.hasStockOrPrice) {
            matchedSize = bestPlaceholderSize;
            sizeScore = bestPlaceholderSize.hasStock && bestPlaceholderSize.hasPrice ? 18 : 15;
            sizeMatchReason = `default_size:${bestPlaceholderSize.name}(${sizeScore})`;
        } else if (realSizes.length === 1 && realColors.length === 0) {
            matchedSize = realSizes[0];
            sizeScore = 20;
            sizeMatchReason = `single_size:${realSizes[0].name}(20)`;
        }
    } else if (bestPlaceholderSize) {
        matchedSize = bestPlaceholderSize;
        if (bestPlaceholderSize.hasStock && bestPlaceholderSize.hasPrice) {
            sizeScore = 18;
        } else if (bestPlaceholderSize.hasStockOrPrice) {
            sizeScore = 15;
        } else {
            sizeScore = 10;
        }
        if (effectiveSizeHints.length > 0) {
            hasSizeConflict = true;
        }
        sizeMatchReason = `default_size:${bestPlaceholderSize.name}(${sizeScore})`;
    }

    // Triệt tiêu bản ghi placeholder ("Mặc định" / nhãn trạng thái) khi chiều còn lại là trục biến thể thực của SP
    if (matchedColor?.isPlaceholder && (realSizes.length > 0 || (colorScore <= 11 && sizeScore >= 15))) {
        colorScore = 0;
        matchedColor = null;
    }
    if (matchedSize?.isPlaceholder && (realColors.length > 0 || (sizeScore <= 10 && colorScore >= 15))) {
        sizeScore = 0;
        matchedSize = null;
    }

    // 3. Phân định DUY NHẤT 1 biến thể gắn kết (colorId HOẶC sizeId) và đánh dấu mức độ chắc chắn
    let bindingType = 'product';
    let selectedColor = null;
    let selectedSize = null;
    let matchReason = '';
    let isUncertainVariant = false;
    let uncertainReason = '';

    if (colorScore <= 0 && sizeScore <= 0) {
        // Chọn biến thể dự phòng tốt nhất theo: tên khác mặc định -> tồn kho > 0 -> giá > 0
        const bestFallbackColor = pickBestActiveVariation(validColors, true);
        const bestFallbackSize = pickBestActiveVariation(validSizes, false);
        const colorRank = rankVariationActivity(bestFallbackColor, true);
        const sizeRank = rankVariationActivity(bestFallbackSize, false);

        if (colorRank > sizeRank && bestFallbackColor) {
            bindingType = 'color';
            selectedColor = bestFallbackColor;
            colorScore = 5;
            matchReason = `fallback_color:${bestFallbackColor.name}(5)`;
        } else if (bestFallbackSize) {
            bindingType = 'size';
            selectedSize = bestFallbackSize;
            sizeScore = 5;
            matchReason = `fallback_size:${bestFallbackSize.name}(5)`;
        } else if (bestFallbackColor) {
            bindingType = 'color';
            selectedColor = bestFallbackColor;
            colorScore = 5;
            matchReason = `fallback_color:${bestFallbackColor.name}(5)`;
        }

        if (bindingType !== 'product') {
            isUncertainVariant = true;
            if (hasHardSpecConflict) {
                const webSpecNames = realSizes.map((s) => s.name).filter(Boolean).join(', ');
                uncertainReason = webSpecNames
                    ? `Thông số kỹ thuật trên Tuki (${effectiveSizeHints.join(', ')}) xung đột với biến thể trên Web (${webSpecNames}) — cần duyệt lại.`
                    : `Thông số kỹ thuật trên Tuki (${effectiveSizeHints.join(', ')}) xung đột với biến thể trên Web — cần duyệt lại.`;
            } else if (hasColorConflict || hasSizeConflict) {
                uncertainReason = 'Tên Tuki nêu phân loại màu/size khác với biến thể hiện có trên Web — cần duyệt lại.';
            } else {
                uncertainReason = 'Sản phẩm trên Web có nhiều biến thể nhưng tên Tuki chưa nêu rõ biến thể cụ thể — cần duyệt lại.';
            }
        }
    } else if (colorScore > sizeScore) {
        bindingType = 'color';
        selectedColor = matchedColor;
        selectedSize = null;
        matchReason = colorMatchReason;
    } else if (sizeScore > colorScore) {
        bindingType = 'size';
        selectedSize = matchedSize;
        selectedColor = null;
        matchReason = sizeMatchReason;
    } else {
        const cRank = rankVariationActivity(matchedColor, true);
        const sRank = rankVariationActivity(matchedSize, false);

        if (sRank > cRank) {
            bindingType = 'size';
            selectedSize = matchedSize;
            matchReason = sizeMatchReason;
        } else {
            bindingType = 'color';
            selectedColor = matchedColor;
            matchReason = colorMatchReason;
        }
    }

    // Kiểm tra độ chắc chắn của biến thể đã gắn: nếu chưa chắc chắn -> đưa vào sheet cần review
    if (!isUncertainVariant && bindingType !== 'product') {
        if (bindingType === 'color' && selectedColor?.isPlaceholder) {
            if (realColors.length > 0 || hasColorConflict || effectiveColorHints.length > 0) {
                isUncertainVariant = true;
                uncertainReason = `Tuki nêu màu (${effectiveColorHints.join(', ') || 'khác'}) nhưng Web chỉ có màu "${selectedColor.name}" — cần duyệt lại.`;
            }
        } else if (bindingType === 'size' && selectedSize?.isPlaceholder) {
            if (realSizes.length > 0 || hasSizeConflict || effectiveSizeHints.length > 0) {
                isUncertainVariant = true;
                uncertainReason = `Tuki nêu size (${effectiveSizeHints.join(', ') || 'khác'}) nhưng Web chỉ có size "${selectedSize.name}" — cần duyệt lại.`;
            }
        } else if (hasHardSpecConflict) {
            isUncertainVariant = true;
            uncertainReason = `Thông số size trên Tuki (${effectiveSizeHints.join(', ')}) không khớp với size trên Web — cần duyệt lại.`;
        }
    }

    return {
        bindingType,
        selectedColor,
        selectedSize,
        colorScore,
        sizeScore,
        hasColorConflict,
        hasSizeConflict,
        hasHardSpecConflict,
        isUncertainVariant,
        uncertainReason,
        matchReason,
    };
}

/**
 * Đối chiếu sai khác từ khóa định danh model/thế hệ/phiên bản giữa Tuki và tên sản phẩm Web
 * (ví dụ: Maxwell vs Maxwell 2, Prestige vs Prestige Encore, Hip Dac 2 vs Hip Dac 2 Gold Edition, Black Edition vs Black Special Edition)
 */
function evaluateModelQualifierDiff(tukiContext, entry, variation) {
    const tukiColorWordSet = new Set([...tukiContext.colorHints, ...tukiContext.fallbackColorHints]);
    const tukiSizeWordSet = new Set([...tukiContext.sizeHints, ...tukiContext.fallbackSizeHints]);

    // Tập token thuộc biến thể đã khớp trên sản phẩm Web (được phép xuất hiện ở 1 bên mà không phạt)
    const boundVariantTokens = new Set([
        ...(variation?.selectedColor?.tokens || []),
        ...(variation?.selectedSize?.tokens || []),
        ...Array.from(entry.productColorHints),
        ...Array.from(entry.productSizeHints),
    ]);

    const tukiQualifiers = extractModelQualifiers(tukiContext.coreTokens).filter(
        (q) => !tukiColorWordSet.has(q) && !tukiSizeWordSet.has(q) && !boundVariantTokens.has(q)
    );
    const webQualifiers = entry.modelQualifiers.filter(
        (q) => !boundVariantTokens.has(q)
    );

    const tukiQSet = new Set(tukiQualifiers);
    const webQSet = new Set(webQualifiers);

    const missingOnTuki = webQualifiers.filter((q) => !tukiQSet.has(q));
    const missingOnWeb = tukiQualifiers.filter((q) => !webQSet.has(q));

    // Coi "Gold limited" và "Gold Edition" là cùng dòng phiên bản khi cả hai đều có "gold"
    const filteredMissingOnTuki = missingOnTuki.filter(
        (q) => !(q === 'limited' && tukiQSet.has('gold') && webQSet.has('gold'))
    );
    const filteredMissingOnWeb = missingOnWeb.filter(
        (q) => !(q === 'limited' && tukiQSet.has('gold') && webQSet.has('gold'))
    );

    const diffCount = filteredMissingOnTuki.length + filteredMissingOnWeb.length;
    if (diffCount === 0) {
        return {
            hasQualifierMismatch: false,
            penalty: 0,
            note: '',
        };
    }

    // Sai khác thế hệ số (2, 3, mk2...) hoặc tên dòng phụ (encore, gold, pro, max, anc, air, lite...) -> phạt nặng
    const hasMajorDiff = [...filteredMissingOnTuki, ...filteredMissingOnWeb].some(
        (q) => q !== 'special' && q !== 'limited' && q !== 'package' && q !== 'upgrade'
    );

    const penalty = hasMajorDiff
        ? Math.min(0.45, 0.25 * diffCount)
        : Math.min(0.24, 0.12 * diffCount);

    const details = [];
    if (filteredMissingOnTuki.length > 0) {
        details.push(`Web có "${filteredMissingOnTuki.join(', ')}"`);
    }
    if (filteredMissingOnWeb.length > 0) {
        details.push(`Tuki có "${filteredMissingOnWeb.join(', ')}"`);
    }

    return {
        hasQualifierMismatch: true,
        penalty,
        note: `Sai khác từ khóa phiên bản/model (${details.join(' vs ')}) — cần duyệt lại.`,
    };
}

function scoreProductCandidate(tukiContext, entry) {
    const {
        tenMatHangNorm,
        tukiKind,
        coreTokens,
        modelCodes,
        colorHints,
        sizeHints,
        fallbackColorHints,
        fallbackSizeHints,
    } = tukiContext;

    if (coreTokens.length === 0 || entry.coreTokens.length === 0) {
        return null;
    }

    // Chặn gắn chéo giữa thiết bị chính và phụ kiện (tai nghe <-> dây tai nghe, earpads <-> tai nghe...)
    const webKind = entry.productKind || 'unspecified';
    let kindMismatchPenalty = 0;

    if (tukiKind !== 'unspecified' && webKind !== 'unspecified') {
        if (tukiKind !== webKind) {
            return null;
        }
    } else if (tukiKind === 'unspecified' && isAccessoryKind(webKind)) {
        return null;
    } else if (isAccessoryKind(tukiKind) && webKind === 'unspecified') {
        kindMismatchPenalty = 0.28;
    }

    // Lọc các từ khóa biến thể đã thuộc về tên gốc sản phẩm
    const effectiveColorHints = colorHints.filter((c) => !entry.productColorHints.has(c));
    const effectiveSizeHints = sizeHints.filter((s) => !entry.productSizeHints.has(s));
    const effectiveFallbackColors = fallbackColorHints.filter((c) => !entry.productColorHints.has(c));
    const effectiveFallbackSizes = fallbackSizeHints.filter((s) => !entry.productSizeHints.has(s));

    const variationInput = {
        tenMatHangNorm,
        coreTokens,
        effectiveColorHints,
        effectiveSizeHints,
        fallbackColorHints: effectiveFallbackColors,
        fallbackSizeHints: effectiveFallbackSizes,
    };

    // Kiểm tra trùng khớp tuyệt đối tên sản phẩm
    if (tenMatHangNorm === entry.nameNorm) {
        const variation = evaluateVariationBinding(entry, variationInput);
        return {
            score: 1.0,
            baseScore: 1.0,
            variation,
            qualifierMismatchNote: '',
            reason: variation.matchReason || 'exact_product_name',
        };
    }

    const mergedColorHints = effectiveColorHints.length > 0 ? effectiveColorHints : effectiveFallbackColors;
    const mergedSizeHints = effectiveSizeHints.length > 0 ? effectiveSizeHints : effectiveFallbackSizes;

    // Loại bỏ token màu/size biến thể ra khỏi danh sách token so sánh tên model gốc
    const variantColorWords = new Set(mergedColorHints);
    const variantSizeWords = new Set(mergedSizeHints);

    const tukiModelTokens = coreTokens.filter((t) => {
        const cHint = extractColorHints(t);
        if (cHint.length > 0 && cHint.every((h) => variantColorWords.has(h)) && !entry.coreTokenSet.has(t)) {
            return false;
        }
        const sHint = normalizeSizeToken(t);
        if (variantSizeWords.has(sHint) && !entry.coreTokenSet.has(t)) {
            return false;
        }
        return true;
    });

    const effectiveTukiTokens = tukiModelTokens.length > 0 ? tukiModelTokens : coreTokens;

    let matchedOnProd = 0;
    for (const t of effectiveTukiTokens) {
        if (entry.allSearchTokenSet.has(t)) {
            matchedOnProd += 1;
        }
    }

    let matchedOnTuki = 0;
    const tukiTokenSet = new Set(effectiveTukiTokens);
    for (const pt of entry.coreTokens) {
        if (tukiTokenSet.has(pt)) {
            matchedOnTuki += 1;
        }
    }

    if (matchedOnProd === 0) {
        return null;
    }

    const recallTuki = matchedOnProd / effectiveTukiTokens.length;
    const precisionProd = matchedOnTuki / entry.coreTokens.length;
    let baseScore = (recallTuki * 0.55) + (precisionProd * 0.45) - kindMismatchPenalty;

    // Điểm thưởng / phạt theo mã model alphanumeric (ví dụ A2+ vs A5+, CP100 vs CP800)
    if (modelCodes.length > 0 && entry.modelCodes.length > 0) {
        const prodCodeSet = new Set(entry.modelCodes);
        const exactCodeHits = modelCodes.filter((mc) => prodCodeSet.has(mc)).length;
        if (exactCodeHits > 0) {
            baseScore += 0.14 * (exactCodeHits / Math.max(modelCodes.length, entry.modelCodes.length));
        } else {
            baseScore -= 0.32;
        }
    }

    // Đánh giá độ khớp biến thể Color & Size (thang 0 -> 100)
    const variation = evaluateVariationBinding(entry, variationInput);

    // Đánh giá sai khác từ khóa định danh model/phiên bản (Maxwell vs Maxwell 2, Prestige vs Prestige Encore, Hip Dac 2 vs Gold Edition...)
    const qualifierDiff = evaluateModelQualifierDiff(tukiContext, entry, variation);
    baseScore -= qualifierDiff.penalty;

    let finalScore = baseScore;
    const maxVarScore = Math.max(variation.colorScore, variation.sizeScore);

    // Chỉ cộng điểm thưởng biến thể khi tên model KHÔNG bị sai khác thế hệ/phiên bản
    if (!qualifierDiff.hasQualifierMismatch) {
        if (mergedColorHints.length > 0 && entry.hasRealColors && variation.colorScore >= 20) {
            finalScore = finalScore * 0.78 + (variation.colorScore / 100) * 0.22;
        }
        if (mergedSizeHints.length > 0 && entry.hasRealSizes && variation.sizeScore >= 20) {
            finalScore = finalScore * 0.78 + (variation.sizeScore / 100) * 0.22;
        }
    }

    if (variation.hasColorConflict) {
        finalScore -= 0.18;
    }
    if (variation.hasSizeConflict) {
        finalScore -= variation.hasHardSpecConflict ? 0.25 : 0.15;
    }

    // Phạt nhẹ nếu sản phẩm có nhiều màu/size thực nhưng Tuki không khớp được biến thể thực nào
    if (
        maxVarScore < 20 &&
        entry.hasRealColors &&
        entry.preparedColors.filter((c) => !c.isPlaceholder).length > 1
    ) {
        finalScore -= 0.08;
    }
    if (
        maxVarScore < 20 &&
        entry.hasRealSizes &&
        entry.preparedSizes.filter((s) => !s.isPlaceholder).length > 1
    ) {
        finalScore -= 0.08;
    }

    finalScore = Math.max(0, Math.min(1, Math.round(finalScore * 1000) / 1000));

    return {
        score: finalScore,
        baseScore: Math.round(baseScore * 1000) / 1000,
        variation,
        qualifierMismatchNote: qualifierDiff.note,
        reason: variation.matchReason || 'model_similarity',
    };
}

function matchTukiItemToCatalog(tukiItem, catalogIndex, { minScore = 0.78 } = {}) {
    const tenMatHang = toCleanString(tukiItem?.info?.tenMatHang || tukiItem?.title);
    const tenMatHangNorm = normalizeBaseText(tenMatHang);
    const tukiKind = detectProductKind(tenMatHang);
    const coreTokens = tokenizeModelWords(tenMatHang);
    const modelCodes = extractModelCodes(coreTokens);

    const colorHints = extractColorHints(tenMatHang);
    const sizeHints = extractSizeHints(tenMatHang);

    const channelText = [
        tukiItem?.shopee1?.thongTinPhanLoai,
        tukiItem?.tiktok?.thongTinPhanLoai,
    ]
        .filter(Boolean)
        .join(' ');

    const fallbackColorHints = extractColorHints(channelText);
    const fallbackSizeHints = extractSizeHints(channelText);

    const candidateIdxSet = new Set();
    for (const token of coreTokens) {
        const hits = catalogIndex.tokenToProductIndices.get(token);
        if (hits) {
            for (const idx of hits) {
                candidateIdxSet.add(idx);
            }
        }
    }

    const tukiContext = {
        tenMatHangNorm,
        tukiKind,
        coreTokens,
        modelCodes,
        colorHints,
        sizeHints,
        fallbackColorHints,
        fallbackSizeHints,
    };

    const scoredCandidates = [];
    for (const idx of candidateIdxSet) {
        const entry = catalogIndex.indexedProducts[idx];
        const evaluated = scoreProductCandidate(tukiContext, entry);
        if (!evaluated || evaluated.score < 0.35) continue;

        const {
            bindingType,
            selectedColor,
            selectedSize,
            colorScore,
            sizeScore,
            isUncertainVariant,
            uncertainReason,
        } = evaluated.variation;

        const isColorBound = bindingType === 'color' && Boolean(selectedColor && toCleanString(selectedColor.id));
        const isSizeBound = bindingType === 'size' && Boolean(selectedSize && toCleanString(selectedSize.id));

        const combinedUncertain = Boolean(isUncertainVariant || evaluated.qualifierMismatchNote);
        const combinedReason = [evaluated.qualifierMismatchNote, uncertainReason]
            .filter(Boolean)
            .join(' ');

        scoredCandidates.push({
            score: evaluated.score,
            baseScore: evaluated.baseScore,
            colorScore,
            sizeScore,
            reason: evaluated.reason,
            legacyProductId: toCleanString(entry.product.legacyId),
            productName: toCleanString(entry.product.name),
            productStockStatus: toCleanString(entry.product.stockStatus),
            legacyColorId: isColorBound ? toCleanString(selectedColor.id) : '',
            colorName: isColorBound ? toCleanString(selectedColor.name) : '',
            legacySizeId: isSizeBound ? toCleanString(selectedSize.id) : '',
            sizeName: isSizeBound ? toCleanString(selectedSize.name) : '',
            bindingType,
            isUncertainVariant: combinedUncertain,
            uncertainReason: toCleanString(combinedReason),
            _productRef: entry.product,
            _colorRef: selectedColor || null,
            _sizeRef: selectedSize || null,
        });
    }

    scoredCandidates.sort((a, b) => b.score - a.score);
    const topCandidates = scoredCandidates.slice(0, 3);
    const best = topCandidates[0] || null;
    const second = topCandidates[1] || null;

    let matchStatus = 'unmatched';
    let reviewNote = '';

    if (!best || best.score < 0.5) {
        matchStatus = 'unmatched';
        reviewNote = 'Không tìm thấy sản phẩm tương ứng trên dữ liệu web cục bộ.';
    } else if (best.isUncertainVariant) {
        matchStatus = 'needs_review';
        reviewNote = best.uncertainReason || 'Biến thể hoặc phiên bản sản phẩm chưa chắc chắn — cần duyệt lại.';
    } else if (best.score >= minScore) {
        const isAmbiguousTie =
            second &&
            second.score >= minScore &&
            Math.abs(best.score - second.score) < 0.03 &&
            (best.legacyProductId !== second.legacyProductId ||
                best.legacyColorId !== second.legacyColorId ||
                best.legacySizeId !== second.legacySizeId);

        if (isAmbiguousTie) {
            matchStatus = 'needs_review';
            reviewNote = `Đồng điểm với ứng viên #2 (${second.productName} - score=${second.score}).`;
        } else {
            matchStatus = 'auto_matched';
        }
    } else {
        matchStatus = 'needs_review';
        reviewNote = `Điểm khớp (${best.score}) thấp hơn ngưỡng tự động (${minScore}).`;
    }

    const sanitizeCandidate = (cand) => {
        if (!cand) return null;
        const {
            _productRef,
            _colorRef,
            _sizeRef,
            isUncertainVariant,
            uncertainReason,
            ...publicFields
        } = cand;
        return publicFields;
    };

    return {
        maHang: toCleanString(tukiItem.maHang),
        tenMatHang,
        nhomHang: toCleanString(tukiItem?.info?.nhomHang),
        isDemoCode: Boolean(tukiItem?.info?.isDemoCode),
        tonKhoTuki: Number(tukiItem?.info?.tonKho ?? 0),
        tonDemoTuki: Number(tukiItem?.info?.tonDemo ?? 0),
        extractedHints: {
            productKind: tukiKind,
            colors: colorHints.length > 0 ? colorHints : fallbackColorHints,
            sizes: sizeHints.length > 0 ? sizeHints : fallbackSizeHints,
            modelCodes,
        },
        matchStatus,
        reviewNote,
        bestMatch: sanitizeCandidate(best),
        topCandidates: topCandidates.map(sanitizeCandidate),
        _internalBest: best,
    };
}

module.exports = {
    removeVietnameseAccents,
    normalizeBaseText,
    detectProductKind,
    isDefaultVariationName,
    isPlaceholderVariationName,
    hasPositiveNumericValue,
    hasVariationStock,
    hasVariationPrice,
    hasVariationStockOrPrice,
    extractColorHints,
    extractSizeHints,
    buildCatalogIndex,
    matchTukiItemToCatalog,
};