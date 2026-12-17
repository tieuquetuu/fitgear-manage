const {
    AVAILABLE_MODULES,
    resolveModuleName,
    VARIATION_CONCURRENCY,
} = require('../config/env');

const ALLOWED_RECONCILE_SOURCES = ['local'];
const ALLOWED_EXPORT_FORMATS = ['xlsx'];

function printHelp() {
    console.log(`
fitgear-manage — Hệ thống quản lý & đồng bộ dữ liệu FitgearShop

Cú pháp:
  node index.js <module> [tùy chọn]

Các module hỗ trợ:
  products            Đồng bộ sản phẩm (5 bước: fetch -> variations -> wp -> diff -> push)
  productCategories   Đồng bộ danh mục sản phẩm (4 bước: fetch -> wp -> diff -> push)
  productBrands       Đồng bộ thương hiệu sản phẩm (4 bước: fetch -> wp -> diff -> push)
  newCategories       Đồng bộ danh mục tin tức (4 bước: fetch -> wp -> diff -> push)
  news                Đồng bộ bài viết / tin tức (4 bước: fetch -> wp -> diff -> push)
  tukiItems           Đồng bộ mã hàng kho Tuki từ sheet TONGHOP (fetch -> transform -> wp -> diff -> push)
  tukiReconcile       Đối soát mã hàng Tuki & tìm kiếm biến thể sản phẩm (size/color) trên dữ liệu cục bộ
  all                 Chạy lần lượt tất cả module đồng bộ theo thứ tự phụ thuộc

Tùy chọn chung:
  --step=<tên_bước>   Chạy riêng 1 bước:
                        - Với products: all | fetch | variations | wp | diff | push
                        - Với tukiItems: all | fetch | transform | wp | diff | push
                        - Với tukiReconcile: all | load | match | reconcile | report
                        - Với các module khác: all | fetch | wp | diff | push
  --source=<nguồn>    (tukiReconcile) Nguồn dữ liệu đối soát (mặc định: local)
  --export=<định_dạng> (tukiReconcile) Xuất thêm file báo cáo (hỗ trợ: xlsx)
  --min-score=<0..1>  (tukiReconcile) Ngưỡng điểm tự động ghép cặp biến thể (mặc định: 0.78)
  --dry-run           Mô phỏng bước push, không ghi dữ liệu lên WordPress
  --mode=create|update Chỉ đẩy nhóm tạo mới hoặc cập nhật ở bước push
  --id=<mã_id>        Chỉ xử lý 1 bản ghi cụ thể (legacyId hoặc ma_hang với tukiItems/tukiReconcile)
  --limit=<số>        Giới hạn số lượng bản ghi xử lý
  --concurrency=<số>  Số luồng song song lấy biến thể products (mặc định: ${VARIATION_CONCURRENCY})
  --force             Ép cập nhật lại bản ghi dù dữ liệu không thay đổi
  --reset             Xóa checkpoint/dữ liệu trung gian của module hiện tại và chạy lại từ đầu
  --reset-variations  (products) Bỏ qua cache variations-checkpoint.json, tải lại biến thể mới
  --reset-push        Bỏ qua cache push-checkpoint.json ở bước push
  --debug-payload     In chi tiết JSON GraphQL input trước khi gửi
  --skip-meta         (products) Không gửi fitgearLegacyProductMeta khi push (dùng để test)
  --help, -h          Hiển thị hướng dẫn sử dụng

Ví dụ:
  node index.js products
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
            const rawMod = arg.split('=')[1];
            const resolved = resolveModuleName(rawMod);
            if (!resolved) {
                throw new Error(
                    `Module không hợp lệ: "${rawMod}". Các module hợp lệ: ${AVAILABLE_MODULES.join(', ')}, all`
                );
            }
            opts.moduleName = resolved;
        } else if (arg.startsWith('--step=')) {
            opts.step = String(arg.split('=')[1] || 'all').trim();
        } else if (arg.startsWith('--source=')) {
            const rawSource = String(arg.split('=')[1] || '').trim().toLowerCase();
            if (!ALLOWED_RECONCILE_SOURCES.includes(rawSource)) {
                throw new Error(
                    `Nguồn dữ liệu --source="${rawSource}" không hợp lệ. Các giá trị hỗ trợ: ${ALLOWED_RECONCILE_SOURCES.join(', ')}`
                );
            }
            opts.source = rawSource;
        } else if (arg.startsWith('--export=')) {
            const rawExport = String(arg.split('=')[1] || '').trim().toLowerCase();
            const normalizedExport = rawExport === 'excel' ? 'xlsx' : rawExport;
            if (!ALLOWED_EXPORT_FORMATS.includes(normalizedExport)) {
                throw new Error(
                    `Định dạng --export="${rawExport}" không hợp lệ. Các giá trị hỗ trợ: ${ALLOWED_EXPORT_FORMATS.join(', ')}`
                );
            }
            opts.exportFormat = normalizedExport;
        } else if (arg.startsWith('--min-score=')) {
            const parsedScore = Number(arg.split('=')[1]);
            if (!Number.isFinite(parsedScore) || parsedScore <= 0 || parsedScore > 1) {
                throw new Error(
                    `Ngưỡng --min-score="${arg.split('=')[1]}" không hợp lệ. Giá trị phải nằm trong khoảng (0, 1].`
                );
            }
            opts.minScore = parsedScore;
        } else if (arg === '--dry-run') {
            opts.dryRun = true;
        } else if (arg === '--force') {
            opts.force = true;
        } else if (arg.startsWith('--mode=')) {
            opts.onlyMode = String(arg.split('=')[1] || '').trim();
        } else if (arg.startsWith('--id=')) {
            opts.onlyId = String(arg.split('=')[1] || '').trim();
        } else if (arg.startsWith('--limit=')) {
            opts.limit = Math.max(0, Number(arg.split('=')[1]) || 0);
        } else if (arg.startsWith('--concurrency=')) {
            opts.concurrency = Math.max(1, Number(arg.split('=')[1]) || VARIATION_CONCURRENCY);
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
            throw new Error(`Tham số không được hỗ trợ: "${arg}". Chạy "node index.js --help" để xem hướng dẫn.`);
        }
    }

    if (!opts.help && !opts.moduleName) {
        opts.help = true;
    }

    return opts;
}

module.exports = {
    parseCliArgs,
    printHelp,
};