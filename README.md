# HireUS Backend

Backend nền tảng của HireUS Tools, khởi tạo bằng NestJS 12 với TypeScript, CommonJS và Jest.

<!-- Hợp nhất nội dung README từ nhánh CV Builder & SeekerBot với origin/main (Job Tracking, Job Matching, VMI); đồng bộ tài liệu toàn diện trong DOC-01. -->

## Job Tracking

[Công cụ Job Tracking](tools/job-tracking/README.md) chạy độc lập với NestJS. Bạn có thể tìm tin từ TopCV và ITviec, lọc theo hạn ứng tuyển và xem các vị trí của từng nhà tuyển dụng.

![Danh sách và chi tiết tin tuyển dụng với dữ liệu minh họa](tools/job-tracking/screenshots/jobs.png)

[Xem bộ ảnh demo và hướng dẫn chạy](tools/job-tracking/README.md#demo)

## Chạy ứng dụng

```bash
npm install
npm run start:dev
```

Ứng dụng tự nạp biến môi trường từ `backend/.env` qua `ConfigModule`, mặc định lắng nghe tại `http://localhost:3001` (`PORT` trong [.env.example](.env.example)), áp dụng `configureHttp` (`256 KiB` JSON limit, `ValidationPipe` toàn cục và `ApiExceptionFilter`) cùng `CORS` cho `FRONTEND_ORIGIN` (`http://localhost:3000`). Route mặc định `GET /` trả về `Hello World!`.

Mặc định `DatabaseModule` kết nối tới PostgreSQL local `hireus` (`DB_TARGET=local`); khi cần nối trực tiếp PostgreSQL trên Supabase Cloud thì đặt `DB_TARGET=supabase` trong `.env`. Các phân hệ Auth/Profile, CV Builder và Achievement Library dùng Supabase publishable key cùng user access token và RLS.

### Xác thực (`src/auth/`)

- Các endpoint cần đăng nhập gắn `@UseGuards(SupabaseAuthGuard)` (những luồng truy vấn RLS gồm Profile, CV Builder, Achievement Library gắn thêm `RequireAccessTokenGuard`) và lấy thông tin người dùng qua `@CurrentUser()`.
- Guard xác minh `Authorization: Bearer <Supabase JWT>` qua `AuthService` (`supabase.auth.getClaims()` kiểm tra issuer, audience, expiration, role và subject), giữ `accessToken` trong request context để chạy RLS.
- Chỉ khi chạy phát triển cục bộ (`NODE_ENV !== 'production'`) và bật `ALLOW_DEV_AUTH_HEADER=true` mới chấp nhận header `x-dev-user-id: <uuid>` cho endpoint không dùng Supabase RLS (không dùng `service_role` cho Profile/CV/Achievement).

---

## Phân hệ CV Builder & SeekerBot (`src/profile/`, `src/cv/`, `src/achievement/`, `src/seekerbot/`)

### Cấu hình Supabase & SeekerBot

1. Sao chép [.env.example](.env.example) thành `.env` trong Backend.
2. Điền `SUPABASE_URL` và `SUPABASE_PUBLISHABLE_KEY` lấy tại **Supabase Dashboard → Project Settings → API Keys**.
3. Không đặt `service_role`, access token hoặc password trong Frontend, Git hay log.
4. Cấu hình `FRONTEND_ORIGIN` (có thể nhập nhiều origin phân cách bằng dấu phẩy), `PORT=3001`, và các biến `SEEKERBOT_*` (chỉ nằm ở Backend).

### Trạng thái migration Auth/Profile & CV Builder

- Migration lịch sử [`database/migrations/20261123110000_update_users_profile_fields.sql`](database/migrations/20261123110000_update_users_profile_fields.sql) được giữ để truy vết (superseded, không đưa vào kế hoạch thực thi).
- Migration Auth/Profile [`database/migrations/003_user_profiles_auth_profile.sql`](database/migrations/003_user_profiles_auth_profile.sql), Cụm 1 [`database/migrations/004_cv_builder_cluster1.sql`](database/migrations/004_cv_builder_cluster1.sql) và bản vá [`database/migrations/004b_patch_cv_rpc_postgrest_conflict_and_size.sql`](database/migrations/004b_patch_cv_rpc_postgrest_conflict_and_size.sql) xem chi tiết tại [`database/MIGRATION_GUIDE_003_004.md`](database/MIGRATION_GUIDE_003_004.md).
- Migration liên cụm tùy chọn [`database/migrations/005_cross_module_cv_fks_optional.sql`](database/migrations/005_cross_module_cv_fks_optional.sql) đang ở trạng thái **review-only**, chưa triển khai.
- Bộ kiểm thử PostgreSQL cục bộ bằng `@electric-sql/pglite` nằm tại [`database/tests/verify-migrations-local.mjs`](database/tests/verify-migrations-local.mjs).

### Profile, CV Builder, Achievement & SeekerBot APIs

- **Profile (`GET`/`PATCH /api/v1/me/profile`):** đọc/cập nhật nguyên tử `users.full_name` + `user_profiles.phone` qua RPC `update_own_profile` ([`contracts/auth-profile-v1.md`](contracts/auth-profile-v1.md)).
- **CV Builder & Templates (`GET /api/v1/cv-templates`, CRUD `/api/v1/cvs`):** lưu/mở CV nguyên tử với optimistic concurrency `409 CV_REVISION_CONFLICT` ([`contracts/cv-v1.md`](contracts/cv-v1.md)).
- **Achievement Library (CRUD `/api/v1/achievements`):** quản lý thành tựu cá nhân độc lập snapshot CV ([`contracts/achievements-v1.md`](contracts/achievements-v1.md)).
- **SeekerBot (`POST /api/v1/seekerbot/suggestions`, `/advice`):** DeepSeek JSON mode, rate limit 5 req/phút, tùy chọn `SEEKERBOT_DEV_ALLOW_UNAUTHENTICATED` chỉ ở loopback trong `NODE_ENV=development` ([`contracts/seekerbot-v1.md`](contracts/seekerbot-v1.md)).

### Scripts kiểm thử tích hợp Cụm 1

- `scripts/verify-profile-readonly.ps1`
- `npm run test:integration:supabase` (`SUPABASE_PROFILE_TEST_ALLOW_MUTATION=true`)
- `npm run test:integration:cv` (`SUPABASE_CV_TEST_ALLOW_MUTATION=true`)
- `npm run test:integration:achievement` (`SUPABASE_ACHIEVEMENT_TEST_ALLOW_MUTATION=true`)
- `npm run seekerbot:models` / `npm run test:seekerbot:live`

---

## Phân hệ Job Matching & Skill Gap (`src/job-matching/`)

Phân hệ triển khai các Use Case chính (`UC-JM-01`, `UC-JM-03`, `UC-JM-04`; bỏ bước chặn xác nhận `UC-JM-02` theo quyết định 17/12/2026) theo hợp đồng [contracts/job-matching.openapi.yaml](contracts/job-matching.openapi.yaml) và lược đồ 11 bảng tại [database/migrations/002_job_matching_skill_gap.sql](database/migrations/002_job_matching_skill_gap.sql).

- **Knowledge Base JSON (`src/job-matching/data/kb/groups/`):** cấu hình tự động sao chép sang `dist/` qua `nest-cli.json`.
- **REST API (`/job-matching/*`):** `POST/GET /job-matching/cvs`, `GET /job-matching/cvs/:id/file`, `POST/GET /job-matching/analyses`, `POST /job-matching/analyses/:id/retry`, `POST /job-matching/analyses/:id/skill-gap`.
- **Cấu hình AI Multi-Provider & Skill Gap RAG:** xem `LLM_PROVIDER`, `GEMINI_*`, `DEEPSEEK_*` và `SKILL_GAP_RAG_URL` trong [.env.example](.env.example).

## Đồng bộ Supabase về PostgreSQL local

Xem `database/scripts/pull_local.sh`, [database/scripts/pull_local.ps1](database/scripts/pull_local.ps1) và [database/README.md](database/README.md).

## Phân hệ Voice Mock Interview (`src/vmi/`)

- Áp dụng [database/migrations/002_vmi_sessions_turns_reports.sql](database/migrations/002_vmi_sessions_turns_reports.sql) nối tiếp sau [database/migrations/001_core_job_tracking_vmi_bank.sql](database/migrations/001_core_job_tracking_vmi_bank.sql).
- Production chạy bằng npm run start:prod (Windows/Linux) hoặc node scripts/start-production.cjs. Launcher đặt NODE_ENV=production trước khi nạp ứng dụng, kể cả khi shell đặt development/test. Compose backend cũng dùng launcher. Lệnh node dist/main.js là entry cấp thấp và cần NODE_ENV=production do deployment cấp.
- Production phải đặt rõ `NODE_ENV=production`, `VMI_AUTH_MODE=supabase`, `VMI_STORAGE_MODE=supabase`, origin SUPABASE_URL HTTPS, khóa publishable và SUPABASE_SECRET_KEY chỉ trên server. Thiếu NODE_ENV không kích hoạt kiểm tra production. Chặn triển khai nếu thiếu biến này. Biến tiến trình ưu tiên hơn .env. Kiểm tra cấu hình trước Nest không xác nhận credential thật.
- Bearer thiếu hoặc bị Auth từ chối trả 401, lỗi mạng/timeout/429/5xx trả 503. Chỉ test nhận x-mock-user-id trong temp. Tài nguyên khác chủ trả 404. WAV bridge dùng chung cần đăng nhập, private/no-store.
- Với DB_TARGET=supabase dùng SUPABASE_DB_HOST/PORT/USER/PASSWORD/NAME từ đúng endpoint Connect. Không nhận URI hay DATABASE_URL. TLS bắt buộc kiểm tra chuỗi và hostname. PGSSLMODE bỏ trống hoặc verify-full. Mặc định dùng trust store Node. Nếu cần CA riêng, chỉ định SUPABASE_DB_CA_FILE tuyệt đối chứa một CA công khai đã xác nhận từ Dashboard. Không tìm thấy hoặc sai CA thì dừng. DB_TARGET=local giữ LOCAL_DB_*.
- QA chạy từ candidate không có .env thật, chỉ inject biến riêng của project đã cho phép. Kiểm tra offline sau build bằng node scripts/test-security-startup.cjs và node scripts/test-pg-tls.cjs (OpenSSL 3.6). Không chạy suite DB với cấu hình QA qua guard local.
- Khi phát triển hoặc test, chế độ mặc định `VMI_STORAGE_MODE=memory`, `VMI_AUTH_MODE=temp`; chuyển sang `supabase` khi chạy sản phẩm (`docker-compose.vmi.yml` hoặc `./scripts/start-vmi-local.sh`). Xem thêm [contracts/vmi.openapi.yaml](contracts/vmi.openapi.yaml).

## Kiểm tra

```bash
npm run build
npm test -- --runInBand
npm run test:e2e -- --runInBand
```

## Cấu trúc chính

- `src/main.ts`, `src/app.module.ts`, `src/common/`: khởi chạy NestJS, `configureHttp`, CORS, exception filter và loopback safeguard.
- `src/auth/`, `src/supabase/`, `src/database/`: xác thực Supabase dùng chung (`AuthModule`), `SupabaseService` và pool PostgreSQL (`DatabaseModule`).
- `src/profile/`, `src/cv/`, `src/achievement/`, `src/seekerbot/`: phân hệ Profile, CV Builder, Achievement Library và SeekerBot.
- `src/job-matching/`, `src/vmi/`: phân hệ Job Matching & Skill Gap và Voice Mock Interview.
- `contracts/`, `database/`, `scripts/`, `test/`: API contracts, migrations, scripts tích hợp và bộ kiểm thử Unit/E2E.
