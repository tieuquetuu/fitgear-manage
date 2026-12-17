const {
    AVAILABLE_MODULES,
    resolveModuleName,
    VARIATION_CONCURRENCY,
} = require('../config/env');

const ALLOWED_RECONCILE_SOURCES = ['local'];
const ALLOWED_EXPORT_FORMATS = ['xlsx'];
const ALLOWED_PUSH_MODES = ['create', 'update'];
const MAX_CONCURRENCY = 50;

const ALLOWED_STEPS_BY_MODULE = {
    products: ['all', 'legacy', 'fetch', 'variations', 'wp', 'diff', 'push'],
    productCategories: ['all', 'fetch', 'wp', 'diff', 'push'],
    productBrands: ['all', 'fetch', 'wp', 'diff', 'push'],
    newCategories: ['all', 'fetch', 'wp', 'diff', 'push'],
    news: ['all', 'fetch', 'wp', 'diff', 'push'],
    tukiItems: ['all', 'fetch', 'transform', 'wp', 'diff', 'push'],
    tukiReconcile: ['all', 'load', 'match', 'reconcile', 'report'],
    all: ['all'],
};

function getArgValue(arg, prefix) {
    return String(arg.slice(prefix.length));
}

function parsePositiveInt(rawValue, flagName, { max = Infinity } = {}) {
    const trimmed = String(rawValue ?? '').trim();
    if (!/^\d+$/.test(trimmed)) {
        throw new Error(
            `Giá trị ${flagName}="${trimmed}" không hợp lệ. Phải là số nguyên dương.`
        );
    }
    const num = Number(trimmed);
    if (!Number.isSafeInteger(num) || num < 1) {
        throw new Error(
            `Giá trị ${flagName}="${trimmed}" không hợp lệ. Phải là số nguyên >= 1.`
        );
    }
    if (num > max) {
        throw new Error(
            `Giá trị ${flagName}="${trimmed}" vượt giới hạn an toàn (tối đa ${max}).`
        );
    }
    return num;
}

function printHelp() {
    console.log(`
fitgear-manage — Hệ thống quản lý & đồng bộ dữ liệu FitgearShop

Cú pháp:
  node index.js <module> [tùy chọn]

Các module hỗ trợ:
  products            Đồng bộ sản phẩm (5 bước: legacy -> variations -> wp -> diff -> push)
  productCategories   Đồng bộ danh mục sản phẩm (4 bước: fetch -> wp -> diff -> push)
  productBrands       Đồng bộ thương hiệu sản phẩm (4 bước: fetch -> wp -> diff -> push)
  newCategories       Đồng bộ danh mục tin tức (4 bước: fetch -> wp -> diff -> push)
  news                Đồng bộ bài viết / tin tức (4 bước: fetch -> wp -> diff -> push)
  tukiItems           Đồng bộ mã hàng kho Tuki từ sheet TONGHOP (fetch -> transform -> wp -> diff -> push)
  tukiReconcile       Đối soát mã hàng Tuki & tìm kiếm biến thể sản phẩm (size/color) trên dữ liệu cục bộ
  all                 Chạy lần lượt tất cả module đồng bộ theo thứ tự phụ thuộc

Tùy chọn chung:
  --module=<tên>      Chỉ định module cần chạy (tương đương tham số vị trí đầu tiên)
  --step=<tên_bước>   Chạy riêng 1 bước:
                        - Với products: all | legacy | fetch (legacy + variations + wp) | variations | wp | diff | push
                        - Với tukiItems: all | fetch | transform | wp | diff | push
                        - Với tukiReconcile: all | load | match | reconcile | report
                        - Với các module khác: all | fetch | wp | diff | push
                        - Với all: chỉ hỗ trợ step=all
  --source=<nguồn>    (tukiReconcile) Nguồn dữ liệu đối soát (mặc định: local)
  --export=<định_dạng> (tukiReconcile) Xuất thêm file báo cáo (hỗ trợ: xlsx)
  --min-score=<0..1>  (tukiReconcile) Ngưỡng điểm tự động ghép cặp biến thể (mặc định: 0.78)
  --dry-run           Mô phỏng bước push, không ghi dữ liệu lên WordPress
  --mode=create|update Chỉ đẩy nhóm tạo mới hoặc cập nhật ở bước push
  --id=<mã_id>        Chỉ xử lý 1 bản ghi cụ thể (legacyId hoặc ma_hang với tukiItems/tukiReconcile)
  --limit=<số>        Giới hạn số lượng bản ghi xử lý (số nguyên >= 1)
  --concurrency=<số>  Số luồng song song lấy biến thể products (1..${MAX_CONCURRENCY}, mặc định: ${VARIATION_CONCURRENCY})
  --force             (products) Tải đầy đủ (fetchMode=full), đối chiếu và ghi đè thêm content, contentKt, google, images, attributes; các module khác ép cập nhật lại bản ghi
  --reset             Xóa toàn bộ checkpoint/dữ liệu trung gian của module hiện tại và chạy lại từ đầu
                      (lưu ý: với products, không dùng kèm --step=variations|diff|push)
  --reset-variations  (products) Bỏ qua cache variations-checkpoint.json, tải lại biến thể mới
                      (an toàn khi dùng kèm --id/--limit, không làm mất cache sản phẩm khác)
  --reset-push        Bỏ qua cache push-checkpoint.json ở bước push
  --debug-payload     In chi tiết JSON GraphQL input trước khi gửi
  --skip-meta         (products) Không gửi fitgearLegacyProductMeta khi push (dùng để test)
  --help, -h          Hiển thị hướng dẫn sử dụng

Ví dụ:
  node index.js products
  node index.js products --reset-variations
  node index.js products --step=variations --id=17192 --reset-variations
  node index.js products --step=diff
  node index.js products --step=push --id=17192 --dry-run
  node index.js productCategories --dry-run
  node index.js productBrands
  node index.js news --limit=10 --dry-run
  node index.js tukiItems --dry-run
  node index.js tukiItems --id=STAX000001 --debug-payload
  node index.js tukiReconcile
  node index.js tukiReconcile --export=xlsx
  node index.js tukiReconcile --id=26AU000015 --export=xlsx
  node index.js all --dry-run
`);
}

function parseCliArgs(argv = process.argv.slice(2)) {
    const opts = {
        help: false,
        moduleName: '',
        step: 'all',
        source: 'local',
        exportFormat: '',
        minScore: 0.78,
        dryRun: false,
        force: false,
        onlyMode: '',
        onlyId: '',
        limit: 0,
        concurrency: VARIATION_CONCURRENCY,
        reset: false,
        resetVariations: false,
        resetPush: false,
        debugPayload: false,
        skipMeta: false,
    };

    for (const arg of argv) {
        if (arg === '--help' || arg === '-h') {
            opts.help = true;
        } else if (!arg.startsWith('--') && !opts.moduleName) {
            const resolved = resolveModuleName(arg);
            if (!resolved) {
                throw new Error(
                    `Module không hợp lệ: "${arg}". Các module hợp lệ: ${AVAILABLE_MODULES.join(', ')}, all`
                );
            }
            opts.moduleName = resolved;
        } else if (arg.startsWith('--module=')) {
            const rawMod = getArgValue(arg, '--module=').trim();
            const resolved = resolveModuleName(rawMod);
            if (!resolved) {
                throw new Error(
                    `Module không hợp lệ: "${rawMod}". Các module hợp lệ: ${AVAILABLE_MODULES.join(', ')}, all`
                );
            }
            opts.moduleName = resolved;
        } else if (arg.startsWith('--step=')) {
            const rawStep = getArgValue(arg, '--step=').trim().toLowerCase();
            if (!rawStep) {
                throw new Error('Tham số --step= không được để trống.');
            }
            opts.step = rawStep;
        } else if (arg.startsWith('--source=')) {
            const rawSource = getArgValue(arg, '--source=').trim().toLowerCase();
            if (!ALLOWED_RECONCILE_SOURCES.includes(rawSource)) {
                throw new Error(
                    `Nguồn dữ liệu --source="${rawSource}" không hợp lệ. Các giá trị hỗ trợ: ${ALLOWED_RECONCILE_SOURCES.join(', ')}`
                );
            }
            opts.source = rawSource;
        } else if (arg.startsWith('--export=')) {
            const rawExport = getArgValue(arg, '--export=').trim().toLowerCase();
            const normalizedExport = rawExport === 'excel' ? 'xlsx' : rawExport;
            if (!ALLOWED_EXPORT_FORMATS.includes(normalizedExport)) {
                throw new Error(
                    `Định dạng --export="${rawExport}" không hợp lệ. Các giá trị hỗ trợ: ${ALLOWED_EXPORT_FORMATS.join(', ')}`
                );
            }
            opts.exportFormat = normalizedExport;
        } else if (arg.startsWith('--min-score=')) {
            const rawScore = getArgValue(arg, '--min-score=').trim();
            const parsedScore = Number(rawScore);
            if (!rawScore || !Number.isFinite(parsedScore) || parsedScore <= 0 || parsedScore > 1) {
                throw new Error(
                    `Ngưỡng --min-score="${rawScore}" không hợp lệ. Giá trị phải nằm trong khoảng (0, 1].`
                );
            }
            opts.minScore = parsedScore;
        } else if (arg === '--dry-run') {
            opts.dryRun = true;
        } else if (arg === '--force') {
            opts.force = true;
        } else if (arg.startsWith('--mode=')) {
            const rawMode = getArgValue(arg, '--mode=').trim().toLowerCase();
            if (!ALLOWED_PUSH_MODES.includes(rawMode)) {
                throw new Error(
                    `Chế độ --mode="${rawMode}" không hợp lệ. Các giá trị hỗ trợ: ${ALLOWED_PUSH_MODES.join(', ')}`
                );
            }
            opts.onlyMode = rawMode;
        } else if (arg.startsWith('--id=')) {
            const rawId = getArgValue(arg, '--id=').trim();
            if (!rawId) {
                throw new Error('Tham số --id= không được để trống.');
            }
            opts.onlyId = rawId;
        } else if (arg.startsWith('--limit=')) {
            opts.limit = parsePositiveInt(getArgValue(arg, '--limit='), '--limit');
        } else if (arg.startsWith('--concurrency=')) {
            opts.concurrency = parsePositiveInt(getArgValue(arg, '--concurrency='), '--concurrency', {
                max: MAX_CONCURRENCY,
            });
        } else if (arg === '--reset') {
            opts.reset = true;
            opts.resetVariations = true;
            opts.resetPush = true;
        } else if (arg === '--reset-variations') {
            opts.resetVariations = true;
        } else if (arg === '--reset-push') {
            opts.resetPush = true;
        } else if (arg === '--debug-payload') {
            opts.debugPayload = true;
        } else if (arg === '--skip-meta') {
            opts.skipMeta = true;
        } else {
            throw new Error(
                `Tham số không được hỗ trợ: "${arg}". Chạy "node index.js --help" để xem hướng dẫn.`
            );
        }
    }

    if (!opts.help && !opts.moduleName) {
        opts.help = true;
    }

    if (!opts.help && Object.prototype.hasOwnProperty.call(ALLOWED_STEPS_BY_MODULE, opts.moduleName)) {
        const allowedSteps = ALLOWED_STEPS_BY_MODULE[opts.moduleName];
        if (!allowedSteps.includes(opts.step)) {
            throw new Error(
                `Bước --step="${opts.step}" không hợp lệ cho module "${opts.moduleName}". Các bước hỗ trợ: ${allowedSteps.join(' | ')}`
            );
        }
    }

    return opts;
}

module.exports = {
    parseCliArgs,
    printHelp,
};