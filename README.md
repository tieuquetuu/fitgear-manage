# fitgear-manage

Bộ công cụ CLI quản lý & đồng bộ dữ liệu đa module cho **FitgearShop** (`fitgearshop.vn` & dữ liệu kho Tuki -> WordPress / WooGraphQL).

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
├── data/                                 # Dữ liệu JSON trung gian & checkpoint chi tiết theo từng module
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
│   └── tukiItems/
│       ├── sheet-tukiItems.json
│       ├── transformed-tukiItems.json
│       ├── wp-tukiItems.json
│       ├── tukiItems-diff.json
│       └── push-checkpoint.json
├── logs/                                 # Log chi tiết có màu theo từng module & logs/errors.log chung
└── src/
    ├── config/env.js                     # Nạp .env, alias module & quản lý đường dẫn
    ├── core/                             # cli.js, logger.js, retry.js, transform.js
    ├── services/                         # legacy-http.js, wp-graphql.js, media-sync.js
    └── modules/
        ├── products/                     # Đồng bộ sản phẩm (5 bước: fetch -> variations -> wp -> diff -> push)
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
        ├── newCategories/                # Đồng bộ danh mục tin tức (4 bước: fetch -> wp -> diff -> push)
        │   ├── index.js
        │   ├── new-category-client.js
        │   ├── new-category-mapper.js
        │   └── steps/
        │       ├── 01-fetch-legacy.js
        │       ├── 02-fetch-wp.js
        │       ├── 03-diff.js
        │       └── 04-push-wp.js
        ├── news/                         # Đồng bộ bài viết / tin tức (4 bước: fetch -> wp -> diff -> push)
        │   ├── index.js
        │   ├── news-client.js
        │   ├── news-mapper.js
        │   └── steps/
        │       ├── 01-fetch-legacy.js
        │       ├── 02-fetch-wp.js
        │       ├── 03-diff.js
        │       └── 04-push-wp.js
        └── tukiItems/                    # Đồng bộ dữ liệu kho Tuki (5 bước: fetch -> transform -> wp -> diff -> push)
            ├── index.js
            ├── tuki-client.js
            ├── tuki-mapper.js
            └── steps/
                ├── 01-fetch-sheet.js
                ├── 02-transform.js
                ├── 03-fetch-wp.js
                ├── 04-diff.js
                └── 05-push-wp.js
```

## 3. Quy tắc đồng bộ dữ liệu

### Thứ tự chạy toàn bộ (`node index.js all`)

Hệ thống thực thi tuần tự theo đúng thứ tự phụ thuộc khóa ngoại:

1. `productCategories` (Danh mục sản phẩm)
2. `productBrands` (Thương hiệu sản phẩm)
3. `products` (Sản phẩm & biến thể)
4. `newCategories` (Danh mục tin tức)
5. `news` (Tin tức / bài viết)
6. `tukiItems` (Dữ liệu kho & kênh bán Tuki)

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

### Chuẩn hóa & Đối chiếu riêng cho `products` (Pipeline 5 bước)

* **Tải biến thể song song (`02-enrich-variations.js`):** Tải đồng thời `sizes`, `colors` và `files` theo từng màu từ web cũ theo `VARIATION_CONCURRENCY` (mặc định `10`), tự động lưu cache vào `data/products/variations-checkpoint.json`.
* **Chiến lược truy vấn WP thông minh (`03-fetch-wp.js`):**
  * Khi truyền `--id=<legacyId>`: truy vấn đơn lẻ qua `product(id, idType: LEGACY_PRODUCT_ID)` (`single-legacy-id`).
  * Khi số lượng sản phẩm <= 200: truy vấn theo lô qua `where: { fitgearLegacyProductMeta: { id: [...] } }` (`batch-where-legacy-ids`).
  * Khi chạy toàn bộ > 200 sản phẩm: phân trang toàn bộ (`full-pagination`).
* **Quy tắc map giá, ảnh, thông số & taxonomy (`product-mapper.js`):**
  * **Giá bán (`regularPrice` & `salePrice`):** Parse độc lập giá hiện tại trên WooCommerce (hỗ trợ cả raw number và chuỗi định dạng tiền tệ); tự động lược bỏ hoặc gửi `salePrice: null` nếu `salePrice >= regularPrice` hoặc `<= 0` trong khi vẫn bảo toàn `info.priceSale` gốc từ Legacy.
  * **Trích xuất ảnh ưu tiên đa tầng:** Ưu tiên ảnh từ `colors[].files` -> `standaloneFiles` -> `sizes[].thumbnailSrc` -> fallback `info.thumbnailSrc` (tự động loại bỏ ảnh mặc định `logo.png`).
  * **Bóc tách thông số kỹ thuật:** Tự động parse thẻ `<table>` trong `description.contentKt` thành `attributes` của WooCommerce.
  * **Ánh xạ Taxonomy:** Đọc ID danh mục (`categories: [Int]`) và thương hiệu (`brands: [Int]`) từ `productCategories-checkpoint.json` / `productBrands-checkpoint.json` (tự động fallback truy vấn trực tiếp WPGraphQL nếu thiếu file checkpoint).
* **Đối chiếu & bảo toàn nội dung biên tập (`04-diff.js`):**
  * Theo dõi đồng thời các trường WooCommerce (`regularPrice`, `salePrice`, `stockStatus`, `catalogVisibility`, `featured`, `categories`, `brands`) và toàn bộ metadata trong `fitgearLegacyProductMeta` (`info`, `description`, `google`, `sizes`, `colors`).
  * **Không ghi đè nội dung biên tập khi cập nhật thường:** Nếu sản phẩm chỉ khác `name`, `description.content` hoặc `description.contentKt`, hệ thống xếp vào nhóm `skipped` (`hasHtmlDiffOnly: true`) kèm `firstDiffIndex`, `oldSnippet`, `newSnippet` trong `products-diff.json` và chỉ ghi đè khi truyền cờ `--force`.
* **Chống tạo trùng & Resume (`05-push-wp.js`):**
  * Pre-check lại danh sách `toCreate` trên WordPress trước khi gọi `createProduct`, tự động chuyển sang `updateProduct` (truyền `id` dạng `Int` `databaseId`) nếu ID đã tồn tại.
  * Lưu tiến độ sau từng sản phẩm vào `data/products/push-checkpoint.json` và `checkpoints/products-checkpoint.json` để hỗ trợ tiếp tục chạy khi bị ngắt giữa chừng (dùng `--reset-push` để đẩy lại từ đầu).

### Chuẩn hóa riêng cho `newCategories` (Pipeline 4 bước)

* **Nguồn dữ liệu & Ánh xạ trường (`01-fetch-legacy.js`, `new-category-mapper.js`):** Gọi `POST` (`application/x-www-form-urlencoded`) tới `/category/getNewsTypeRoot`, làm phẳng cây phân cấp (nếu có) và ánh xạ đầy đủ 20 trường có tiền tố `_` (`_name`, `_key`, `_old_key`, `_old_key_root`, `_type`, `_parent`, `_ordering`, `_published`, `_is_sale`, `_home`, `_image`, `_banner`, `_link`, `_icon`, `_icon2`, `_ads`, `_google_title`, `_google_keywords`, `_google_description` cùng `id`).
* **Phân tầng cha – con & Tra cứu động (`03-diff.js`, `04-push-wp.js`):** Sắp xếp topo theo độ sâu cây (`treeDepth`) để tạo danh mục gốc trước, sau đó tra cứu `parentDatabaseId` qua `category(id: "...", idType: LEGACY_NEW_CATEGORY_ID)` để gắn cho danh mục con.
* **Đồng bộ ảnh & Bảo toàn dữ liệu gốc:** Tự động tải các tệp ảnh tương đối từ `${LEGACY_BASE_URL}/files/category/<file>` (`image`, `banner`, `icon`, `icon2`, `ads`) lên WP Media Library (`/wp-json/wp/v2/media`, cache qua `media-checkpoint.json`), đồng thời giữ nguyên giá trị gốc từ API cũ trong `fitgearLegacyNewCategoryMeta`.
* **Cập nhật thông minh & Checkpoint:** Chỉ gọi `updateCategory` khi phát hiện thay đổi thực tế trên trường chuẩn WordPress (`name`, `slug`, `description`, `parentDatabaseId`) hoặc metadata ACF (`info`, `google`), trừ khi bật `--force`. Xuất bảng ánh xạ `legacyId -> databaseId` ra `checkpoints/newCategories-checkpoint.json` phục vụ module `news`.

### Chuẩn hóa & Đối chiếu riêng cho `news` (Pipeline 4 bước)

* **Tải dữ liệu & Phân trang chịu tải (`01-fetch-legacy.js`, `02-fetch-wp.js`, `news-client.js`):**
  * Tải danh sách bài viết từ `/post/getNews` (phân trang `page`/`rows`) lưu vào `data/news/legacy-news.json`.
  * Truy vấn toàn bộ bài viết trên WordPress (bao gồm cả trạng thái `PUBLISH`, `PRIVATE`, `DRAFT`) kèm `featuredImage`, `categories`, `tags` và `fitgearLegacyNewMeta`; tự động giảm `first` nếu gặp lỗi gateway/timeout (`HTTP 502`/`504`) và đồng bộ `legacyId -> wpPostId` ra `checkpoints/news-checkpoint.json`.
* **Quy tắc chuyển đổi trường dữ liệu (`news-mapper.js`):**
  * **Trạng thái (`status`):** `_published === "1"` -> `PUBLISH`, ngược lại -> `PRIVATE`.
  * **Ngày đăng (`date`):** Chuyển đổi định dạng `DD/MM/YYYY` (hoặc `DD/MM/YYYY HH:mm:ss`) từ `_create_at` sang `YYYY/MM/DD` (e.g. `13/12/2026` -> `2026/12/13`) để WordPress lưu đúng thời gian gốc.
  * **Chuyên mục (`categories`):** Ánh xạ `_category_id` sang `wpCategoryId` thông qua `checkpoints/newCategories-checkpoint.json` (tự động fallback truy vấn `category(id, idType: LEGACY_NEW_CATEGORY_ID)` nếu thiếu trong checkpoint) và truyền `{ append: false, nodes: [{ id }] }`.
  * **Thẻ từ khóa (`tags`):** Tách chuỗi `_google_keywords` theo dấu `,` hoặc `;`, decode HTML entities, loại bỏ trùng lặp không phân biệt hoa/thường và truyền `{ append: false, nodes: [{ name }] }`.
  * **Mô tả ngắn (`excerpt`) & Metadata gốc:** Decode HTML entities của `_google_description` làm `excerpt`; giữ nguyên toàn bộ dữ liệu gốc từ API cũ trong `fitgearLegacyNewMeta` (`info`, `description`, `google`).
* **Đồng bộ ảnh đại diện (`image: PostImageInput`) & Ảnh/Link nội dung (`content`):**
  * **Ảnh đại diện (`featuredImage`):** Chuẩn hóa URL từ `_thumbnail_src` (hoặc fallback `${LEGACY_BASE_URL}/files/news/${_image}`), upload qua `ensureWpMediaAsset` lên `/wp-json/wp/v2/media` (cache tại `checkpoints/media-checkpoint.json`) và truyền `image: { id, altText, title }`. **Quy tắc bảo toàn:** chỉ gán ảnh đại diện khi **tạo mới (`createPost`)**, khi **bài trên WordPress chưa có `featuredImage`**, hoặc khi chạy kèm cờ **`--force`**.
  * **Nội dung chi tiết (`content`):** Xử lý qua `rewriteDescriptionHtml` (`stripLegacyAnchors: false`) để tải toàn bộ ảnh nội dung (`/files/common/...`) lên WP Media Library và chuyển các liên kết nội bộ `https://fitgearshop.vn/...` thành đường dẫn tương đối `/...`.
* **Đối chiếu thông minh & Bảo toàn nội dung biên tập (`03-diff.js`, `04-push-wp.js`):**
  * So sánh 2 nhóm tiêu chí: **Cấu trúc & Metadata** (`status`, `date` theo `YYYY-MM-DD`, `categories`, `tags`, `excerpt`, trạng thái thiếu `featuredImage`, và 16 trường con trong `fitgearLegacyNewMeta`) và **Nội dung biên tập** (`title`, `content` đã chuẩn hóa HTML).
  * Nếu bài viết chỉ khác `title` hoặc `content` (cấu trúc và metadata giống hệt), hệ thống phân loại vào `skipped` để bảo vệ phần chỉnh sửa thủ công của biên tập viên trên CMS (chỉ ghi đè khi chạy kèm `--force`).

### Chuẩn hóa & Đối chiếu riêng cho `tukiItems` (Pipeline 5 bước)

* **Nạp dữ liệu nguồn (`01-fetch-sheet.js`, `tuki-client.js`):** Hỗ trợ đọc trực tiếp từ Google Sheets thông qua `TUKI_SHEET_ID` (tên sheet mặc định `TONGHOP` cấu hình qua `TUKI_SHEET_NAME`) hoặc đọc từ file bảng tính cục bộ (`TUKI_SHEET_FILE`), lưu dữ liệu thô ra `data/tukiItems/sheet-tukiItems.json`.
* **Chuẩn hóa & Phân loại mã hàng (`02-transform.js`, `tuki-mapper.js`):**
  * Chuyển đổi các cột dữ liệu tồn kho và thông tin bán hàng đa kênh thành 3 nhóm metadata chuẩn trên WordPress CMS: `info`, `shopee1` và `tiktok`.
  * **Nhận diện hàng trưng bày (`isDemoCode`):** Tự động gắn cờ `isDemoCode` cho các mã sản phẩm bắt đầu bằng tiền tố `DM` hoặc `FG`.
* **Truy vấn & Đối chiếu dữ liệu (`03-fetch-wp.js`, `04-diff.js`):** Truy vấn danh sách `tukiItems` hiện có trên WordPress qua WPGraphQL và đối chiếu chi tiết từng trường trong 3 nhóm `info`, `shopee1`, `tiktok` để phân loại thành `toCreate`, `toUpdate` hoặc `skipped`.
* **Bảo toàn liên kết & Checkpoint an toàn (`05-push-wp.js`):**
  * **Bảo toàn `link`:** Khi cập nhật bản ghi đã tồn tại, hệ thống giữ nguyên giá trị liên kết (`link`) đã cấu hình trên WordPress và chỉ ghi đè khi chạy kèm cờ `--force`.
  * **Resume & Checkpoint:** Lưu trạng thái đẩy từng bản ghi vào `data/tukiItems/push-checkpoint.json` và `checkpoints/tukiItems-checkpoint.json` để hỗ trợ tiếp tục chạy an toàn khi bị gián đoạn (dùng `--reset-push` để đẩy lại từ đầu).

## 4. Cách sử dụng CLI

### Lệnh cơ bản

```bash
# Xem hướng dẫn đầy đủ
node index.js --help

# Chạy đồng bộ sản phẩm (đầy đủ 5 bước: fetch -> variations -> wp -> diff -> push)
node index.js products

# Chạy từng bước riêng lẻ của products
node index.js products --step=legacy --limit=10
node index.js products --step=variations --concurrency=10
node index.js products --step=variations --reset-variations --id=17192
node index.js products --step=wp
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
node index.js tukiItems --id=<ma_tuki> --dry-run --debug-payload
node index.js tukiItems --force
node index.js tukiItems

# Chạy toàn bộ hệ thống theo thứ tự phụ thuộc
node index.js all --dry-run
node index.js all
```

### Danh sách tham số hỗ trợ

| Tham số | Mô tả |
| :--- | :--- |
| `--step=<tên_bước>` | Chạy riêng 1 bước (`all`, `legacy` *[products]*, `fetch`, `variations` *[products]*, `transform` *[tukiItems]*, `wp`, `diff`, `push`) |
| `--dry-run` | Mô phỏng bước `push`, xuất file diff/checkpoint nhưng không ghi lên WordPress |
| `--mode=create\|update` | Chỉ đẩy nhóm tạo mới hoặc cập nhật ở bước `push` |
| `--id=<id>` | Chỉ xử lý 1 mã ID cụ thể từ website cũ hoặc mã hàng Tuki |
| `--limit=<số>` | Giới hạn số lượng bản ghi xử lý |
| `--concurrency=<số>` | Số luồng song song khi lấy biến thể sản phẩm (mặc định: `10`) |
| `--force` | Ép cập nhật lại toàn bộ trường (kể cả `name`/`title`, `description`/`content`, `image`/`images`, `attributes`, `link`) và bỏ qua `push-checkpoint` |
| `--reset` | Xóa toàn bộ cache/checkpoint của module hiện tại và chạy lại từ đầu |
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
npm run sync:tukiItems:dry
npm run sync:tukiItems
```