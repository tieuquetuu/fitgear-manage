# fitgear-manage

Bộ công cụ CLI quản lý & đồng bộ dữ liệu đa module cho **FitgearShop** (`fitgearshop.vn` -> WordPress / WooGraphQL).

## 1. Yêu cầu hệ thống & Cài đặt

* **Node.js:** `>= 26.0.0` (đã cấu hình sẵn tệp `.nvmrc` với phiên bản `26`)
* Sao chép file cấu hình mẫu và điền thông tin kết nối:

```bash
cp .env.example .env
```

### Biến môi trường chính trong `.env`

```env
# WordPress / WooGraphQL (Website mới)
WP_GRAPHQL_URL=http://fitgearshopcms.local/graphql
WP_GRAPHQL_TOKEN=
WP_GRAPHQL_USERNAME=admin
WP_GRAPHQL_PASSWORD=your_wp_password
WP_APP_PASSWORD=xxxx_xxxx_xxxx_xxxx_xxxx_xxxx

# Website cũ (fitgearshop.vn)
LEGACY_BASE_URL=https://fitgearshop.vn
LEGACY_LOGIN_URL=/admincp/login
LEGACY_USERNAME=your_admin_username
LEGACY_PASSWORD=your_legacy_password

# Legacy Endpoints
LEGACY_GET_PRODUCT_ENDPOINT=/post/getProduct
LEGACY_GET_SIZE_ENDPOINT=/post/getSize
LEGACY_GET_COLOR_ENDPOINT=/post/getColor
LEGACY_GET_PRODUCT_FILE_ENDPOINT=/post/getProductFile
LEGACY_PRODUCT_CATEGORIES_ENDPOINT=/category/getProductTypeRoot
LEGACY_PRODUCT_BRANDS_ENDPOINT=/category/getBrandTypeRoot
LEGACY_NEW_CATEGORIES_ENDPOINT=/combobox/getNewsCategory
LEGACY_NEWS_ENDPOINT=/post/getNews

# Tùy chọn Pipeline
LEGACY_PAGE_ROWS=1000
WP_PAGE_SIZE=100
VARIATION_CONCURRENCY=10
VARIATION_DELAY_MS=120
PUSH_DELAY_MS=250
MAX_RETRY_ATTEMPTS=3
RETRY_BASE_DELAY_MS=2000
```

## 2. Cấu trúc thư mục

```text
fitgear-manage/
├── index.js                              # Bộ điều phối CLI trung tâm
├── package.json                          # Khai báo npm scripts & yêu cầu Node >= 26.0.0
├── .nvmrc                                # Khóa phiên bản Node.js 26
├── .env                                  # Cấu hình kết nối & endpoint (không commit)
├── .env.example                          # File mẫu biến môi trường
├── .gitignore                            # Bỏ qua node_modules, .env, cache, data, logs, checkpoints
├── cache/                                # Session cookie web cũ (legacy-session-cookies.json)
├── checkpoints/                          # Bảng ánh xạ ID & cache dùng chung giữa các module (ignored by Git)
│   ├── productCategories-checkpoint.json
│   ├── productBrands-checkpoint.json
│   ├── products-checkpoint.json
│   ├── newCategories-checkpoint.json
│   ├── news-checkpoint.json
│   └── media-checkpoint.json
├── data/                                 # Dữ liệu JSON trung gian tách riêng theo từng module
│   ├── products/
│   ├── productCategories/
│   ├── productBrands/
│   ├── newCategories/
│   └── news/
├── logs/                                 # Log chi tiết có màu theo từng module & logs/errors.log chung
└── src/
    ├── config/env.js                     # Nạp .env, alias module & quản lý đường dẫn
    ├── core/                             # cli.js, logger.js, retry.js, transform.js
    ├── services/                         # legacy-http.js, wp-graphql.js, media-sync.js
    └── modules/
        ├── products/                     # Đồng bộ sản phẩm (5 bước)
        ├── productBrands/                # Đồng bộ thương hiệu sản phẩm (4 bước)
        ├── productCategories/            # Đồng bộ danh mục sản phẩm (4 bước)
        ├── newCategories/                # Đồng bộ danh mục tin tức (4 bước)
        └── news/                         # Đồng bộ bài viết / tin tức (4 bước, tích hợp media-sync)
```

## 3. Quy tắc đồng bộ dữ liệu

### Thứ tự chạy toàn bộ (`node index.js all`)

Hệ thống thực thi tuần tự theo đúng thứ tự phụ thuộc khóa ngoại:

1. `productCategories` (Danh mục sản phẩm)
2. `productBrands` (Thương hiệu sản phẩm)
3. `products` (Sản phẩm & biến thể)
4. `newCategories` (Danh mục tin tức)
5. `news` (Tin tức / bài viết)

### Chuẩn hóa riêng cho `productCategories`

* **Duyệt cây phân cấp (Pre-order Traversal):** Tự động bỏ qua nút gốc ảo (`id: 0`, `"Danh mục gốc"`), làm phẳng cây theo thứ tự **danh mục cha trước — danh mục con sau** và ánh xạ động `parentId` ngay trong 1 lần chạy.
* **Khớp định danh & tránh trùng slug:** Ưu tiên khớp theo `fitgearLegacyProductCategoryMeta.info.id`; tự động làm sạch ký tự khoảng trắng không ngắt (`\u00a0`) và không truyền `slug` khi tạo mới để WordPress tự sinh slug chuẩn cho các danh mục cha/con trùng `_key`.
* **Chuẩn hóa URL hình ảnh (`/files/category/`):** Tự động chuyển đổi tên tệp tương đối của `_image`, `_ads`, `_icon`, `_icon2` thành URL đầy đủ `https://fitgearshop.vn/files/category/<file>` và sideload `_image` vào Media Library (`thumbnail_id`) thông qua `ProductCategoryImageInput`.
* **Bảo toàn dữ liệu & trạng thái nhị phân:** Quy đổi `published`, `isSale`, `home` về `"0"` / `"1"`; không ghi đè `slug` hay tải lại ảnh đại diện nếu danh mục trên CMS đã có `thumbnail_id`.

### Chuẩn hóa riêng cho `productBrands`

* **Khớp định danh:** Ưu tiên khớp theo `fitgearLegacyProductBrandMeta.info.id` (ID trên web cũ), dự phòng theo `slug`.
* **Dữ liệu nguyên bản & tối ưu payload:** Giữ nguyên toàn bộ dữ liệu gốc từ website cũ trong `fitgearLegacyProductBrandMeta` (`info` và `google`). Khi tạo mới chỉ truyền `name`, `image: { src }` và `fitgearLegacyProductBrandMeta` (không truyền `slug` để WordPress tự sinh slug chuẩn).
* **Chuẩn hóa trạng thái nhị phân:** Hai trường `info.published` và `info.isSale` được quy đổi đồng nhất 2 chiều về `"0"` / `"1"` khớp với cấu hình ACF Radio trên WordPress.
* **Bảo toàn `slug` và ảnh đại diện (`thumbnail_id`):** Không ghi đè `slug` khi cập nhật; chỉ gửi `image: { src }` để WordPress tải ảnh về Media Library (chống trùng lặp qua `_fitgear_source_url`) khi thương hiệu trên CMS chưa gắn ảnh đại diện (`thumbnail_id`).

### Đối chiếu dữ liệu cho `products` (`04-diff.js`)

* **Các trường theo dõi thay đổi:** `regularPrice`, `salePrice`, `hot`, `status`, `stock`, `published`, `homeSale`, `homeSapve`, `warranty`, `meta.content`, `meta.contentKt`, `colors` (kèm thư viện ảnh `files`), và `sizes`.
* **Bảo toàn nội dung biên tập trên WP:** Bỏ qua so sánh và không ghi đè `Product.description` khi cập nhật (`update`), chỉ cập nhật dữ liệu gốc vào `fitgearLegacyProductMeta`.
* **Chuẩn hóa so sánh HTML (`content` & `contentKt`):** Loại bỏ tên miền gốc (`fitgearshop.vn` / `WP_BASE_URL`) và các thẻ/thuộc tính định dạng tự động của TinyMCE/ACF (`<tbody>`, `<p>`, `<br />`, `style`, `class`, `loading="lazy"`), giữ nguyên văn bản, cấu trúc bảng thông số và thứ tự URL ảnh `[IMG:...]` để tránh báo lệch giả.
* **Trích xuất đoạn sai khác (`Diff Preview`):** Khi `content` hoặc `contentKt` có thay đổi thật, file `data/products/products-diff.json` tự động ghi kèm `firstDiffIndex`, `oldSnippet` và `newSnippet` để kiểm tra nhanh nội dung lệch.

## 4. Cách sử dụng CLI

### Lệnh cơ bản

```bash
# Xem hướng dẫn đầy đủ
node index.js --help

# Chạy đồng bộ sản phẩm (đầy đủ 5 bước: fetch -> variations -> wp -> diff -> push)
node index.js products

# Chạy từng bước riêng lẻ của products
node index.js products --step=fetch
node index.js products --step=variations --concurrency=5
node index.js products --step=variations --reset-variations --id=17192
node index.js products --step=wp
node index.js products --step=diff
node index.js products --step=push --dry-run
node index.js products --step=push --id=17192

# Chạy các module danh mục, thương hiệu, tin tức (4 bước: fetch -> wp -> diff -> push)
node index.js productCategories --dry-run
node index.js productCategories --id=33
node index.js productCategories
node index.js productBrands --dry-run
node index.js productBrands --id=609 --force
node index.js productBrands
node index.js newCategories --dry-run
node index.js news --limit=10 --dry-run

# Chạy toàn bộ hệ thống theo thứ tự phụ thuộc
node index.js all --dry-run
node index.js all
```

### Danh sách tham số hỗ trợ

| Tham số | Mô tả |
| :--- | :--- |
| `--step=<tên_bước>` | Chạy riêng 1 bước (`all`, `fetch`, `variations` *[chỉ products]*, `wp`, `diff`, `push`) |
| `--dry-run` | Mô phỏng bước `push`, xuất file diff/checkpoint nhưng không ghi lên WordPress |
| `--mode=create\|update` | Chỉ đẩy nhóm tạo mới hoặc cập nhật ở bước `push` |
| `--id=<legacyId>` | Chỉ xử lý 1 mã ID cụ thể từ website cũ |
| `--limit=<số>` | Giới hạn số lượng bản ghi xử lý |
| `--concurrency=<số>` | Số luồng song song khi lấy biến thể sản phẩm (mặc định: `10`) |
| `--force` | Ép cập nhật lại bản ghi dù dữ liệu diff không thay đổi và bỏ qua `push-checkpoint` |
| `--reset` | Xóa checkpoint của module hiện tại và chạy lại từ đầu |
| `--reset-variations` | *(products)* Bỏ qua `variations-checkpoint.json`, tải lại biến thể từ web cũ |
| `--reset-push` | Bỏ qua `push-checkpoint.json` ở bước `push` |
| `--debug-payload` | In chi tiết JSON GraphQL input trước khi gửi mutation |
| `--skip-meta` | *(products)* Bỏ qua `fitgearLegacyProductMeta` khi đẩy dữ liệu |

### Lệnh tắt qua `npm scripts`

```bash
npm run sync:all:dry
npm run sync:all
npm run sync:products:dry
npm run sync:products
npm run sync:productCategories:dry
npm run sync:productCategories
npm run sync:productBrands:dry
npm run sync:productBrands
npm run sync:newCategories:dry
npm run sync:newCategories
npm run sync:news:dry
npm run sync:news
```