# fitgear-manage

Bộ công cụ CLI quản lý, đồng bộ và đối soát dữ liệu đa module cho **FitgearShop** (`fitgearshop.vn` & dữ liệu kho Tuki -> WordPress / WooGraphQL).

---

## 1. Yêu cầu hệ thống & Cài đặt

* **Node.js:** `>= 26.0.0` (đã cấu hình sẵn tệp `.nvmrc` với phiên bản `26`)
* Cài đặt dependencies (nếu có) và sao chép file cấu hình mẫu:

```bash
npm install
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
LEGACY_NEW_CATEGORIES_ENDPOINT=/category/getNewsTypeRoot
LEGACY_NEWS_ENDPOINT=/post/getNews

# Dữ liệu kho Tuki (Google Sheets / Excel)
TUKI_SHEET_ID=your_google_sheet_id
TUKI_SHEET_NAME=TONGHOP
TUKI_SHEET_FILE=

# Tùy chọn Pipeline
LEGACY_PAGE_ROWS=1000
WP_PAGE_SIZE=100
VARIATION_CONCURRENCY=10
VARIATION_DELAY_MS=120
PUSH_DELAY_MS=250
MAX_RETRY_ATTEMPTS=3
RETRY_BASE_DELAY_MS=2000
```

---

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
│   ├── tukiItems-checkpoint.json
│   └── media-checkpoint.json
├── data/                                 # Dữ liệu JSON trung gian, báo cáo & checkpoint chi tiết theo từng module
│   ├── products/
│   │   ├── legacy-products.json
│   │   ├── legacy-products-enriched.json
│   │   ├── wp-products.json
│   │   ├── products-diff.json
│   │   ├── variations-checkpoint.json
│   │   └── push-checkpoint.json
│   ├── productCategories/
│   ├── productBrands/
│   ├── newCategories/
│   │   ├── legacy-newCategories.json
│   │   ├── wp-newCategories.json
│   │   ├── newCategories-diff.json
│   │   └── push-checkpoint.json
│   ├── news/
│   │   ├── legacy-news.json
│   │   ├── wp-news.json
│   │   ├── news-diff.json
│   │   └── push-checkpoint.json
│   ├── tukiItems/
│   │   ├── sheet-tukiItems.json
│   │   ├── transformed-tukiItems.json
│   │   ├── wp-tukiItems.json
│   │   ├── tukiItems-diff.json
│   │   └── push-checkpoint.json
│   └── tukiReconcile/
│       └── ...                           # Báo cáo đối soát JSON / XLSX
├── logs/                                 # Log chi tiết có màu theo từng module & logs/errors.log chung
└── src/
    ├── config/env.js                     # Nạp .env, alias module & quản lý đường dẫn
    ├── core/                             # cli.js, logger.js, retry.js, transform.js
    ├── services/                         # legacy-http.js, wp-graphql.js, media-sync.js
    └── modules/
        ├── products/                     # Đồng bộ sản phẩm (5 bước: legacy -> variations -> wp -> diff -> push)
        │   ├── index.js
        │   ├── product-client.js
        │   ├── product-mapper.js
        │   └── steps/
        │       ├── 01-fetch-legacy.js
        │       ├── 02-enrich-variations.js
        │       ├── 03-fetch-wp.js
        │       ├── 04-diff.js
        │       └── 05-push-wp.js
        ├── productBrands/                # Đồng bộ thương hiệu sản phẩm (4 bước)
        │   ├── index.js
        │   ├── product-brand-client.js
        │   ├── product-brand-mapper.js
        │   └── steps/
        │       ├── 01-fetch-legacy.js
        │       ├── 02-fetch-wp.js
        │       ├── 03-diff.js
        │       └── 04-push-wp.js
        ├── productCategories/            # Đồng bộ danh mục sản phẩm (4 bước)
        │   ├── index.js
        │   ├── product-category-client.js
        │   ├── product-category-mapper.js
        │   └── steps/
        │       ├── 01-fetch-legacy.js
        │       ├── 02-fetch-wp.js
        │       ├── 03-diff.js
        │       └── 04-push-wp.js
        ├── newCategories/                # Đồng bộ danh mục tin tức (4 bước)
        │   ├── index.js
        │   ├── new-category-client.js
        │   ├── new-category-mapper.js
        │   └── steps/
        │       ├── 01-fetch-legacy.js
        │       ├── 02-fetch-wp.js
        │       ├── 03-diff.js
        │       └── 04-push-wp.js
        ├── news/                         # Đồng bộ bài viết / tin tức (4 bước)
        │   ├── index.js
        │   ├── news-client.js
        │   ├── news-mapper.js
        │   └── steps/
        │       ├── 01-fetch-legacy.js
        │       ├── 02-fetch-wp.js
        │       ├── 03-diff.js
        │       └── 04-push-wp.js
        ├── tukiItems/                    # Đồng bộ dữ liệu kho Tuki (5 bước)
        │   ├── index.js
        │   ├── tuki-client.js
        │   ├── tuki-mapper.js
        │   └── steps/
        │       ├── 01-fetch-sheet.js
        │       ├── 02-transform.js
        │       ├── 03-fetch-wp.js
        │       ├── 04-diff.js
        │       └── 05-push-wp.js
        └── tukiReconcile/                # Đối soát mã hàng Tuki & tìm biến thể (4 bước)
            ├── index.js
            ├── variant-matcher.js
            └── steps/
                ├── 01-load-local.js
                ├── 02-match-variations.js
                ├── 03-reconcile-stock.js
                └── 04-report-export.js
```

---

## 3. Quy tắc đồng bộ & đối soát dữ liệu

### Thứ tự chạy toàn bộ (`node index.js all`)

Hệ thống thực thi tuần tự theo đúng thứ tự phụ thuộc khóa ngoại *(không bao gồm `tukiReconcile` vì đây là module đối soát độc lập trên dữ liệu cục bộ)*:

1. `productCategories` (Danh mục sản phẩm)
2. `productBrands` (Thương hiệu sản phẩm)
3. `products` (Sản phẩm & biến thể)
4. `newCategories` (Danh mục tin tức)
5. `news` (Tin tức / bài viết)
6. `tukiItems` (Dữ liệu kho & kênh bán Tuki)

---

### 3.1. `productCategories` (Pipeline 4 bước)

* **Duyệt cây phân cấp (Pre-order Traversal):** Tự động bỏ qua nút gốc ảo (`id: 0`, `"Danh mục gốc"`), làm phẳng cây theo thứ tự **danh mục cha trước — danh mục con sau** và ánh xạ động `parentId` ngay trong 1 lần chạy.
* **Khớp định danh & tránh trùng slug:** Ưu tiên khớp theo `fitgearLegacyProductCategoryMeta.info.id`; tự động làm sạch ký tự khoảng trắng không ngắt (`\u00a0`) và không truyền `slug` khi tạo mới để WordPress tự sinh slug chuẩn.
* **Chuẩn hóa URL hình ảnh (`/files/category/`):** Chuyển đổi tên tệp tương đối của `_image`, `_ads`, `_icon`, `_icon2` thành URL đầy đủ `https://fitgearshop.vn/files/category/<file>` và sideload `_image` vào Media Library (`thumbnail_id`) qua `ProductCategoryImageInput`.
* **Bảo toàn dữ liệu & trạng thái nhị phân:** Quy đổi `published`, `isSale`, `home` về `"0"` / `"1"`; không ghi đè `slug` hay tải lại ảnh đại diện nếu danh mục trên CMS đã có `thumbnail_id`.

### 3.2. `productBrands` (Pipeline 4 bước)

* **Khớp định danh:** Ưu tiên khớp theo `fitgearLegacyProductBrandMeta.info.id` (ID trên web cũ), dự phòng theo `slug`.
* **Dữ liệu nguyên bản & tối ưu payload:** Giữ nguyên dữ liệu gốc từ website cũ trong `fitgearLegacyProductBrandMeta` (`info` và `google`). Khi tạo mới chỉ truyền `name`, `image: { src }` và `fitgearLegacyProductBrandMeta`.
* **Chuẩn hóa trạng thái nhị phân:** `info.published` và `info.isSale` được quy đổi đồng nhất 2 chiều về `"0"` / `"1"` khớp ACF Radio trên WordPress.
* **Bảo toàn `slug` và ảnh đại diện (`thumbnail_id`):** Không ghi đè `slug` khi cập nhật; chỉ gửi `image: { src }` khi thương hiệu trên CMS chưa có `thumbnail_id`.

### 3.3. `products` (Pipeline 5 bước)

* **Tải biến thể song song & quản lý cache an toàn (`02-enrich-variations.js`):**
  * Tải đồng thời `sizes`, `colors` và `files` theo từng màu từ web cũ theo `VARIATION_CONCURRENCY` (mặc định `10`), lưu cache tại `data/products/variations-checkpoint.json`.
  * **Mặc định dùng cache** để tăng tốc khi chạy test lặp lại Bước 3/4/5. Khi cần tải biến thể mới nhất từ website cũ, truyền cờ `--reset-variations`.
  * Khi dùng `--reset-variations` kèm `--id=` hoặc `--limit=`, hệ thống chỉ xóa và tải lại đúng các mã mục tiêu (`reset-partial`), **giữ nguyên toàn bộ cache các sản phẩm khác**.
  * Vẫn áp dụng fallback giá (`regularPrice`/`salePrice` từ size/màu mặc định) khi hit cache và gắn cờ `_variationFetchFailed: true` nếu tải lỗi (không ghi mảng rỗng vào cache).
* **Chiến lược truy vấn WordPress tối ưu (`03-fetch-wp.js`, `product-client.js`):**
  * Hỗ trợ 2 chế độ tải qua `fetchMode`:
    * **`light` (mặc định):** Chỉ lấy các trường cần thiết (`id`, `databaseId`, `name`, `slug`, `featured`, `catalogVisibility`, `regularPrice`, `salePrice`, `stockStatus`, `productCategories`, `productBrands`, `info` 13 trường, `description` 8 trường trừ `content`/`contentKt`, `sizes` 10 trường, `colors` 11 trường kèm `files` 5 trường).
    * **`full` (`--force`):** Tải đầy đủ cả `description` HTML, `attributes`, `image`, `galleryImages`, `content`, `contentKt` và `google`.
  * **Luồng truy vấn:**
    * Có `--id=<legacyId>` → truy vấn đơn lẻ qua `product(id, idType: LEGACY_PRODUCT_ID)`.
    * Có danh sách `legacyIds` từ Bước 2 → **luôn lọc theo lô** bằng `where: { fitgearLegacyProductMeta: { id: [...] } }` với tối đa **100 ID/batch**, có phân trang `pageInfo` và **tự chia đôi batch (adaptive split)** `100 → 50 → 25 → ... → 1 → fallback LEGACY_PRODUCT_ID` khi PHP-FPM quá tải (`502/503/504`/timeout).
    * Không có dữ liệu Bước 2 → fallback `full-pagination` bằng fragment nhẹ kèm cảnh báo.
* **Quy tắc map giá, ảnh, thông số & taxonomy (`product-mapper.js`):**
  * **Giá bán (`regularPrice` & `salePrice`):** Parse độc lập giá hiện tại trên WooCommerce; tự động gửi `salePrice: null` nếu `salePrice >= regularPrice` hoặc `<= 0` trong khi vẫn giữ nguyên `info.priceSale` gốc từ Legacy.
  * **Trích xuất ảnh ưu tiên đa tầng:** `colors[].files` -> `standaloneFiles` -> `sizes[].thumbnailSrc` -> `info.thumbnailSrc` (loại bỏ `logo.png`).
  * **Bóc tách thông số kỹ thuật:** Parse thẻ `<table>` trong `description.contentKt` thành `attributes` của WooCommerce khi tạo mới hoặc khi `--force`.
  * **Ánh xạ Taxonomy:** Đọc ID danh mục (`categories: [Int]`) và thương hiệu (`brands: [Int]`) từ `productCategories-checkpoint.json` / `productBrands-checkpoint.json` (fallback truy vấn trực tiếp WPGraphQL nếu thiếu file checkpoint).
* **Đối chiếu thông minh & Bảo toàn nội dung biên tập (`04-diff.js`):**
  * **Mặc định (`light`):** Luôn so sánh `name`, `regularPrice`, `salePrice`, `stockStatus`, `catalogVisibility`, `featured`, `categories`, `brands`, `info` (đủ 13 trường), `description` (8 trường, trừ `content` & `contentKt`), `sizes` (10 trường) và `colors` (11 trường + mảng `files` 5 trường). Không diff `google`, `content`, `contentKt`, `productDescription`.
  * **Chế độ đầy đủ (`--force`):** So sánh thêm `description.content`, `description.contentKt` và `google.*`. Nếu `wp-products.json` đang lưu `fetchMode="light"`, hệ thống chặn sớm và yêu cầu chạy lại `--step=wp --force`.
* **Cập nhật theo nhóm & Chống tạo trùng (`05-push-wp.js`):**
  * **Tạo mới (TH1):** Gửi đầy đủ `description`, `images`, `attributes`, taxonomy và full `fitgearLegacyProductMeta`.
  * **Cập nhật (TH2 — mặc định):** Cập nhật `name`, giá, kho, hiển thị, taxonomy và **chỉ gửi các nhóm `fitgearLegacyProductMeta` có thay đổi** (`info`, `description` không kèm `content`/`contentKt`, `sizes`, `colors` đủ `files`) để bảo toàn `content`, `contentKt`, `google`, `images`, `attributes` đã biên tập trên WordPress.
  * **Cập nhật đầy đủ (TH2 — `--force`):** Ghi đè toàn bộ như TH1.
  * Pre-check trùng `legacyId` theo batch tối đa 100 trước khi `createProduct` (tự chuyển sang `updateProduct` nếu đã tồn tại), hậu kiểm sau timeout và lưu tiến độ từng sản phẩm vào `push-checkpoint.json` / `products-checkpoint.json`.

### 3.4. `newCategories` (Pipeline 4 bước)

* **Nguồn dữ liệu & Ánh xạ trường (`01-fetch-legacy.js`, `new-category-mapper.js`):** Gọi `POST` (`application/x-www-form-urlencoded`) tới `/category/getNewsTypeRoot`, làm phẳng cây phân cấp và ánh xạ đầy đủ 20 trường có tiền tố `_`.
* **Phân tầng cha – con & Tra cứu động (`03-diff.js`, `04-push-wp.js`):** Sắp xếp topo theo độ sâu cây (`treeDepth`) để tạo danh mục gốc trước, sau đó tra cứu `parentDatabaseId` qua `category(id: "...", idType: LEGACY_NEW_CATEGORY_ID)` để gắn cho danh mục con.
* **Đồng bộ ảnh & Bảo toàn dữ liệu gốc:** Tự động tải ảnh tương đối từ `${LEGACY_BASE_URL}/files/category/<file>` lên WP Media Library (cache qua `media-checkpoint.json`) và giữ nguyên dữ liệu gốc trong `fitgearLegacyNewCategoryMeta`.

### 3.5. `news` (Pipeline 4 bước)

* **Tải dữ liệu & Phân trang chịu tải (`01-fetch-legacy.js`, `02-fetch-wp.js`, `news-client.js`):** Tải bài viết từ `/post/getNews`, truy vấn WordPress bao gồm `PUBLISH`, `PRIVATE`, `DRAFT` và tự giảm `first` khi gặp lỗi `502`/`504`.
* **Quy tắc chuyển đổi (`news-mapper.js`):** `_published === "1"` -> `PUBLISH` (ngược lại `PRIVATE`); chuyển `_create_at` (`DD/MM/YYYY`) sang `YYYY/MM/DD`; ánh xạ `_category_id` qua `newCategories-checkpoint.json`; tách `_google_keywords` thành `tags`; decode `_google_description` làm `excerpt`.
* **Đồng bộ ảnh đại diện & HTML nội dung:** Chỉ gán `featuredImage` khi tạo mới, khi bài trên CMS chưa có ảnh đại diện, hoặc khi truyền `--force`. Nội dung `content` được xử lý qua `rewriteDescriptionHtml` (`stripLegacyAnchors: false`).
* **Bảo toàn nội dung biên tập:** Nếu bài viết chỉ khác `title` hoặc `content`, hệ thống xếp vào `skipped` (chỉ ghi đè khi chạy kèm `--force`).

### 3.6. `tukiItems` (Pipeline 5 bước)

* **Nạp dữ liệu nguồn (`01-fetch-sheet.js`, `tuki-client.js`):** Đọc từ Google Sheets (`TUKI_SHEET_ID`, sheet mặc định `TONGHOP`) hoặc file bảng tính cục bộ (`TUKI_SHEET_FILE`).
* **Chuẩn hóa & Phân loại (`02-transform.js`, `tuki-mapper.js`):** Chuyển đổi dữ liệu tồn kho và bán hàng đa kênh thành 3 nhóm `info`, `shopee1`, `tiktok`; tự gắn cờ `isDemoCode` cho mã bắt đầu bằng `DM` hoặc `FG`.
* **Bảo toàn liên kết & Resume (`05-push-wp.js`):** Giữ nguyên trường `link` đã cấu hình trên WordPress khi cập nhật thường (chỉ ghi đè khi có `--force`). Lưu tiến độ tại `data/tukiItems/push-checkpoint.json` và `checkpoints/tukiItems-checkpoint.json`.

### 3.7. `tukiReconcile` (Pipeline 4 bước — chạy độc lập trên dữ liệu cục bộ)

* **Mục đích:** Đối soát mã hàng kho Tuki với biến thể sản phẩm (`sizes` / `colors`) trên dữ liệu cục bộ để rà soát độ khớp và chênh lệch tồn kho.
* **Luồng 4 bước:** `load` (`01-load-local.js`) -> `match` (`02-match-variations.js` dùng `variant-matcher.js`) -> `reconcile` (`03-reconcile-stock.js`) -> `report` (`04-report-export.js`).
* **Tùy chọn riêng:** `--source=local`, `--min-score=<0..1>` (ngưỡng điểm tự động ghép cặp, mặc định `0.78`), `--export=xlsx` (xuất thêm báo cáo Excel).

---

## 4. Cách sử dụng CLI

### Lệnh cơ bản

```bash
# Xem hướng dẫn đầy đủ
node index.js --help

# Chạy đồng bộ sản phẩm (đầy đủ 5 bước, dùng cache biến thể & fetchMode=light)
node index.js products

# Chạy toàn bộ sản phẩm và ép tải lại biến thể mới nhất (không xóa push-checkpoint)
node index.js products --reset-variations

# Chạy cập nhật đầy đủ cả content, contentKt, google, images, attributes
node index.js products --id=17192 --force --dry-run --debug-payload
node index.js products --id=17192 --force

# Chạy từng bước riêng lẻ của products
node index.js products --step=legacy --limit=10
node index.js products --step=variations --concurrency=10
node index.js products --step=variations --id=17192 --reset-variations
node index.js products --step=wp
node index.js products --step=wp --force
node index.js products --step=diff
node index.js products --step=push --dry-run
node index.js products --step=push --id=17192 --reset-push --debug-payload

# Chạy các module danh mục, thương hiệu, tin tức (4 bước: fetch -> wp -> diff -> push)
node index.js productCategories --dry-run
node index.js productCategories --id=33
node index.js productCategories
node index.js productBrands --dry-run
node index.js productBrands --id=609 --force
node index.js productBrands
node index.js newCategories --dry-run
node index.js newCategories --id=255 --force --debug-payload
node index.js newCategories
node index.js news --id=17927 --dry-run --debug-payload
node index.js news --limit=20 --dry-run
node index.js news

# Chạy module dữ liệu kho Tuki (5 bước: fetch -> transform -> wp -> diff -> push)
node index.js tukiItems --dry-run
node index.js tukiItems --id=STAX000001 --debug-payload
node index.js tukiItems --force
node index.js tukiItems

# Chạy module đối soát kho Tuki với biến thể sản phẩm (4 bước cục bộ)
node index.js tukiReconcile
node index.js tukiReconcile --min-score=0.82 --export=xlsx
node index.js tukiReconcile --id=26AU000015 --export=xlsx

# Chạy toàn bộ hệ thống đồng bộ theo thứ tự phụ thuộc
node index.js all --dry-run
node index.js all
```

### Danh sách tham số hỗ trợ

| Tham số | Mô tả |
| :--- | :--- |
| `--module=<tên>` | Chỉ định module cần chạy (tương đương tham số vị trí đầu tiên) |
| `--step=<tên_bước>` | Chạy riêng 1 bước theo từng module (`products`: `all \| legacy \| fetch \| variations \| wp \| diff \| push`; `tukiItems`: `all \| fetch \| transform \| wp \| diff \| push`; `tukiReconcile`: `all \| load \| match \| reconcile \| report`; module khác: `all \| fetch \| wp \| diff \| push`; `all`: chỉ `all`) |
| `--source=<nguồn>` | *(tukiReconcile)* Nguồn dữ liệu đối soát (mặc định: `local`) |
| `--export=<định_dạng>` | *(tukiReconcile)* Xuất thêm file báo cáo (hỗ trợ: `xlsx` / `excel`) |
| `--min-score=<0..1>` | *(tukiReconcile)* Ngưỡng điểm tự động ghép cặp biến thể (mặc định: `0.78`) |
| `--dry-run` | Mô phỏng bước `push`, xuất file diff/checkpoint nhưng không ghi lên WordPress |
| `--mode=create\|update` | Chỉ đẩy nhóm tạo mới hoặc cập nhật ở bước `push` (không phân biệt hoa/thường, có kiểm tra hợp lệ) |
| `--id=<id>` | Chỉ xử lý 1 mã ID cụ thể từ website cũ hoặc mã hàng Tuki (không chấp nhận giá trị rỗng) |
| `--limit=<số>` | Giới hạn số lượng bản ghi xử lý (bắt buộc số nguyên `>= 1`) |
| `--concurrency=<số>` | Số luồng song song khi lấy biến thể sản phẩm (`1..50`, mặc định: `10`) |
| `--force` | *(products)* Tải đầy đủ (`fetchMode=full`), đối chiếu và ghi đè thêm `content`, `contentKt`, `google`, `images`, `attributes`; các module khác ép cập nhật lại bản ghi |
| `--reset` | Xóa toàn bộ cache/checkpoint của module hiện tại và chạy lại từ đầu *(với `products`, chặn kết hợp cùng `--step=variations\|diff\|push`)* |
| `--reset-variations` | *(products)* Bỏ qua cache `variations-checkpoint.json`, tải lại biến thể mới *(an toàn khi dùng kèm `--id`/`--limit`, không làm mất cache sản phẩm khác)* |
| `--reset-push` | Bỏ qua `push-checkpoint.json` ở bước `push` |
| `--debug-payload` | In chi tiết JSON GraphQL input trước khi gửi mutation |
| `--skip-meta` | *(products)* Không gửi `fitgearLegacyProductMeta` khi push (dùng để test) |
| `--help`, `-h` | Hiển thị hướng dẫn sử dụng |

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
npm run sync:tukiItems:dry
npm run sync:tukiItems
```