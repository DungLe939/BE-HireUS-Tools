# HireUS Backend

Backend nền tảng của HireUS Tools, khởi tạo bằng NestJS 12 với TypeScript, CommonJS và Jest.

## Chạy ứng dụng

```bash
npm install
npm run start:dev
```

Route mặc định `GET /` vẫn trả về `Hello World!`. Auth/Profile API dùng Supabase project đã xác
nhận và cần cấu hình môi trường trước khi khởi động.

## Cấu hình Supabase Auth và Profile

1. Sao chép `.env.example` thành `.env` trong Backend.
2. Điền `SUPABASE_PUBLISHABLE_KEY` lấy tại **Supabase Dashboard → Project Settings → API Keys**.
   Nếu project chỉ còn legacy key, có thể dùng `SUPABASE_ANON_KEY` tạm thời.
3. Không đặt `service_role`, secret key, access token hoặc password trong Frontend, Git hay log.
4. Nếu Frontend chạy ở origin khác, cập nhật `FRONTEND_ORIGIN`; có thể khai báo nhiều origin cách
   nhau bằng dấu phẩy.

Các biến được dùng:

- `SUPABASE_URL`: origin project; ví dụ trong `.env.example`.
- `SUPABASE_PUBLISHABLE_KEY`: key công khai của project dùng cùng user access token và RLS.
- `SUPABASE_ANON_KEY`: fallback legacy, chỉ dùng khi chưa có publishable key.
- `SUPABASE_JWT_AUDIENCE`: mặc định `authenticated`.
- `FRONTEND_ORIGIN`: origin được phép gọi API qua CORS.
- `PORT`: cổng NestJS; `.env.example` đặt `3001` để tránh trùng Next.js mặc định.
- `NODE_ENV`: đặt `development` khi chạy local; deploy production phải đặt `production`.
- `SEEKERBOT_BASE_URL`, `SEEKERBOT_API_KEY`, `SEEKERBOT_MODEL`: cấu hình provider chỉ ở Backend.
- `SEEKERBOT_TIMEOUT_MS`: thời gian chờ provider, mặc định 30000 ms.
- `SEEKERBOT_DEV_ALLOW_UNAUTHENTICATED`: chỉ bật bypass Auth riêng cho SeekerBot khi `NODE_ENV=development`.

Auth guard xác minh access token bằng `supabase.auth.getClaims()`, kiểm tra issuer, audience,
expiration, role và subject. Profile API dùng token theo từng request để truy vấn qua RLS; không
có Service Role Key trong cấu hình này.

### Trạng thái migration Auth/Profile & CV Builder

- Migration lịch sử [`database/migrations/20261123110000_update_users_profile_fields.sql`](./database/migrations/20261123110000_update_users_profile_fields.sql) được giữ để truy vết và đã bị **superseded** (đã xác minh read-only trên project `vnweiekdhponsnfwgurk.supabase.co` rằng `public.users` chưa có cột `phone`).
- Migration Auth/Profile hiện hành (review-only, đã hardening + preflight schema-drift): [`database/migrations/003_user_profiles_auth_profile.sql`](./database/migrations/003_user_profiles_auth_profile.sql) tạo `public.user_profiles` (`phone varchar(30)`), RLS own-row, quyền theo cột trên `public.users(full_name)` và `public.user_profiles` (trừ `created_at`/`updated_at`), cùng RPC nguyên tử `update_own_profile`.
- Migration Cụm 1 CV Builder (review-only, đã hardening + preflight schema-drift): [`database/migrations/004_cv_builder_cluster1.sql`](./database/migrations/004_cv_builder_cluster1.sql) tạo `cv_templates` (`is_ats_friendly` mặc định `NULL`, seed 3 mã FE), `cvs`, `cv_documents` (`cv_documents_schema_version_v1`, `is_valid_cv_document_v1` đồng bộ DTO/normalizer, deferred 1-đến-1 triggers), `user_achievements` (`item_type` & `personal_contribution` nullable), thu hồi ghi/xóa trực tiếp từ `authenticated` và buộc đi qua 3 RPC `SECURITY DEFINER` (`create_cv_with_document`, `update_cv_with_document`, `delete_owned_cv`).
- Migration tùy chọn liên cụm (review-only, **chưa triển khai và không bắt buộc cho Stage 9.2–9.3**): [`database/migrations/005_cross_module_cv_fks_optional.sql`](./database/migrations/005_cross_module_cv_fks_optional.sql) nối FK `cv_snapshots.source_cv_id -> cvs(id) ON DELETE SET NULL`; cần chốt thêm với Job Matching về ownership của các snapshot tạo mới trong tương lai.
- Xem hướng dẫn preflight, thứ tự chạy (`003` → `004`), SQL xác minh post-migration, điểm cần nhóm duyệt và rollback tại [`database/MIGRATION_GUIDE_003_004.md`](./database/MIGRATION_GUIDE_003_004.md). Chưa tự chạy migration lên Supabase remote.
- Để chạy bộ kiểm thử PostgreSQL cục bộ bằng `@electric-sql/pglite` (sau `npm run build`):
  ```powershell
  $env:PGLITE_MODULE_PATH = '<đường_dẫn_tới_@electric-sql/pglite/dist/index.js>'
  node database/tests/verify-migrations-local.mjs
  ```

### Profile endpoints

- `GET /api/v1/me/profile`: trả `fullName` (`public.users`), `email` (Auth claim) và `phone` (`public.user_profiles`) của tài khoản hiện tại.
- `PATCH /api/v1/me/profile`: chỉ nhận `fullName` và `phone`; gọi RPC `update_own_profile` cập nhật nguyên tử hai bảng. Nếu thiếu hàng `public.users`, API trả `404 PROFILE_NOT_FOUND`, không tự INSERT.
- Cả hai endpoint yêu cầu `Authorization: Bearer <access_token>`.
- Contract đầy đủ nằm tại [`contracts/auth-profile-v1.md`](./contracts/auth-profile-v1.md).

### CV Builder & Templates endpoints (Stage 9.3 — đề xuất theo PA03)

- `GET /api/v1/cv-templates?activeOnly=true|false`: đọc catalog mẫu CV cho tài khoản đã đăng nhập.
- `GET /api/v1/cvs`, `GET /api/v1/cvs/:id`, `POST /api/v1/cvs`, `PATCH /api/v1/cvs/:id`, `DELETE /api/v1/cvs/:id`: CRUD CV nguyên tử kèm kiểm soát revision (`expectedUpdatedAt` / `409 CV_REVISION_CONFLICT`) và RLS theo chủ sở hữu.
- Contract đầy đủ nằm tại [`contracts/cv-v1.md`](./contracts/cv-v1.md).

### Kiểm thử PostgreSQL catalog chỉ đọc trước migration

Đã xác minh read-only trên project `vnweiekdhponsnfwgurk.supabase.co` bằng [`database/diagnostics/stage_9_2_9_3_catalog_preflight.sql`](./database/diagnostics/stage_9_2_9_3_catalog_preflight.sql) (`22` bảng Cụm 0/2/3/4 đã tồn tại, `users` chưa có `phone`, `trg_jt_auth_user_created` đã có, `users=0`, `cv_snapshots=0`, `interview_sessions=0`, chưa có 5 bảng Cụm 0/1 của Khoa). Khi cần chạy lại preflight chỉ đọc, dán file SQL đó vào Supabase SQL Editor.

Sau khi áp dụng `003`/`004` và khởi động Backend tại `http://localhost:3001`, mở PowerShell tại thư mục Backend và chạy:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-profile-readonly.ps1
```

Nếu cổng `3001` đã được dùng, khởi động Backend ở cổng local khác và truyền
`-ApiBaseUrl http://localhost:<port>` cho script.

Helper yêu cầu nhập email và password của hai tài khoản test; password được nhập dạng che ký tự,
còn access token chỉ giữ trong bộ nhớ tiến trình. Script kiểm tra Auth, `401` khi thiếu/sai token,
GET Profile cho từng tài khoản và truy vấn PostgREST chỉ đọc trên cả `public.users` lẫn
`public.user_profiles` để xác nhận mỗi user thấy hàng của mình nhưng không thấy hàng của user kia.
Script không gọi PATCH, không tạo/xóa tài khoản và không ghi credential/token vào file hoặc
terminal. Nếu bảng/hàng `user_profiles` chưa sẵn sàng, script báo `BLOCKED`, không kết luận
cross-user RLS đã đạt.

### SeekerBot suggestions API

- `POST /api/v1/seekerbot/suggestions` nhận `mode`, `targetType`, target `{ section, itemId, field }`, instruction `prompt` và context tối thiểu của mục CV đang chọn.
- Trả `{ message, suggestions }`: `message` chỉ dành cho chat; mỗi suggestion chỉ có replacement text cùng target đã kiểm tra. Một request định tuyến đúng một target nên `suggestions` có tối đa một phần tử. Không ghi database, không sửa `CvDocument` và không tự áp dụng kết quả.
- Provider được yêu cầu JSON mode; Backend parse và validate schema/target, không dùng lại free-form text nếu JSON lỗi. Contract đầy đủ: [`contracts/seekerbot-v1.md`](./contracts/seekerbot-v1.md). Rate limit là 5 request mỗi phút theo user/IP trên từng Backend process.
- Có access token thì Auth guard Supabase xác minh như thường lệ. Chỉ khi `NODE_ENV=development` và `SEEKERBOT_DEV_ALLOW_UNAUTHENTICATED=true`, request không token mới được phép trên route này. Môi trường không xác định hoặc production đều yêu cầu Auth. Token sai vẫn bị từ chối; Profile/Auth không bị bypass.
- CORS chỉ cho phép origin nằm trong `FRONTEND_ORIGIN`; `http://localhost:3000` đã được cấu hình cho Frontend development.

### Kiểm thử tích hợp Supabase thật

Script [`scripts/verify-profile-integration.mjs`](./scripts/verify-profile-integration.mjs) hỏi
email và password của hai tài khoản test ngay trên terminal, che ký tự password, tự đăng nhập
Supabase Auth và giữ access token trong bộ nhớ. Không đặt credential hoặc token trong `.env`,
tham số dòng lệnh hay log.

Script kiểm tra `401`, `400`, các response `200`, lưu Profile User A, xác nhận User B không đổi,
rồi khôi phục `fullName`/`phone` ban đầu của User A. Nếu Profile chưa có hàng, lần PATCH và khôi
phục đầu tiên sẽ không tạo hàng; API trả `404 PROFILE_NOT_FOUND`. Xác nhận trigger đăng ký đã tạo
hàng `public.users` cho cả hai tài khoản trước khi chạy. Chỉ dùng tài khoản test chuyên dụng và
đặt `SUPABASE_PROFILE_TEST_ALLOW_MUTATION=true` trong process environment để cho phép thao tác
cập nhật. Script chỉ chấp nhận URL Backend local và kiểm tra trực tiếp RLS đọc chéo trên
`public.users` bằng token thường trước khi PATCH. RLS của `user_profiles` vẫn cần kiểm riêng sau
khi bảng/migration được xác nhận.

Lệnh tích hợp này có ghi rồi khôi phục dữ liệu Profile. Không dùng nó cho bước read-only; chỉ chạy
sau khi migration/schema đã được xác nhận, hai tài khoản test sẵn sàng và người phụ trách đã duyệt
thao tác PATCH trên dữ liệu test. Không chạy lại helper read-only để thay cho kiểm thử PATCH/RLS ghi.

Khi Backend đang chạy local, dùng Node 20.6 trở lên và PowerShell để chạy sau khi đã có phê duyệt
ghi dữ liệu test:

```powershell
$env:SUPABASE_PROFILE_TEST_ALLOW_MUTATION = 'true'
try { npm run test:integration:supabase }
finally { Remove-Item Env:SUPABASE_PROFILE_TEST_ALLOW_MUTATION -ErrorAction SilentlyContinue }
```

Tương tự, để nghiệm thu thật Stage 9.3 CV Persistence sau khi đã chạy `003` và `004` (sử dụng [`scripts/verify-cv-integration.mjs`](./scripts/verify-cv-integration.mjs) — tự dọn CV test trong `finally`):

```powershell
$env:SUPABASE_CV_TEST_ALLOW_MUTATION = 'true'
try { npm run test:integration:cv }
finally { Remove-Item Env:SUPABASE_CV_TEST_ALLOW_MUTATION -ErrorAction SilentlyContinue }
```

Để nghiệm thu thật Stage 9.4 Achievement Library (`/api/v1/achievements`, contract tại [`contracts/achievements-v1.md`](./contracts/achievements-v1.md)) sau khi đã chạy `003` và `004`:

```powershell
$env:SUPABASE_ACHIEVEMENT_TEST_ALLOW_MUTATION = 'true'
try { npm run test:integration:achievement }
finally { Remove-Item Env:SUPABASE_ACHIEVEMENT_TEST_ALLOW_MUTATION -ErrorAction SilentlyContinue }
```

`API_BASE_URL` mặc định là `http://localhost:3001`.

### SeekerBot API smoke test

SeekerBot hiện dùng DeepSeek Chat Completions ở
`{SEEKERBOT_BASE_URL}/chat/completions`; Base URL là `https://api.deepseek.com` (không thêm `/v1`).
Cấu hình development chọn `deepseek-flash`, model có mức giá thấp hơn `deepseek-v4-pro` theo
[bảng giá DeepSeek hiện hành](https://api-docs.deepseek.com/quick_start/pricing/). Provider client
dùng role `system`/`user`, `max_tokens` và tắt thinking để tránh độ trễ/chi phí mặc định không cần thiết.

Để kiểm tra key và model khả dụng, chạy lệnh dưới đây sau khi tự đặt DeepSeek API key trong
Backend `.env`. Script chỉ gửi key trong Authorization, in model ID cùng trạng thái model đã cấu hình,
không in body lỗi và không retry:

```bash
npm run seekerbot:models
```

Script [`scripts/verify-seekerbot-live.mjs`](./scripts/verify-seekerbot-live.mjs) gửi một
request `POST /chat/completions` với dữ liệu giả, timeout 20 giây, không retry và chỉ log
HTTP status, latency, cấu trúc response cùng việc có usage metadata hay không. Lệnh
`npm run test:seekerbot:live` có thể phát sinh chi phí; chỉ chạy sau khi được cho phép rõ ràng.
Kết quả cũ của Trammay/Gemini hoặc OpenAI không xác nhận DeepSeek key hiện tại.

Backend tests mock API ở `npm test` và `npm run test:e2e`; smoke test provider thật chỉ chạy khi
người phát triển gọi lệnh. Không tự retry hoặc lưu nội dung request/response.

## Kiểm tra

```bash
npm run build
npm test -- --runInBand
npm run test:e2e -- --runInBand
```

## Cấu trúc chính

- `src/main.ts`: bootstrap ứng dụng NestJS.
- `src/app.module.ts`: root module.
- `src/app.controller.ts`: controller mặc định cho `GET /`.
- `src/app.service.ts`: service mặc định trả lời controller.
- `src/auth/`: guard Supabase Bearer token và current-user context.
- `src/profile/`: Profile controller, DTO, service và repository Supabase (hai bảng `users` + `user_profiles`).
- `src/cv/`: CV Builder & Templates controller, DTO, normalizer, service và repository Supabase (Cụm 1).
- `src/seekerbot/`: SeekerBot controller/service/provider, dev-only access guard và rate limiter.
- `src/supabase/`: cấu hình và client Supabase không lưu session dùng chung.
- `scripts/`: harness Supabase, liệt kê model và smoke test SeekerBot; các script không tự chạy khi build.
- `test/`: cấu hình và test end-to-end mặc định.
