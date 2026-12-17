# HireUS Backend

Backend nền tảng của HireUS Tools, khởi tạo bằng NestJS 12 với TypeScript, CommonJS và Jest.

## Job Tracking

[Công cụ Job Tracking](tools/job-tracking/README.md) chạy độc lập với NestJS. Bạn có thể tìm tin từ TopCV và ITviec, lọc theo hạn ứng tuyển và xem các vị trí của từng nhà tuyển dụng.

![Danh sách và chi tiết tin tuyển dụng với dữ liệu minh họa](tools/job-tracking/screenshots/jobs.png)

[Xem bộ ảnh demo và hướng dẫn chạy](tools/job-tracking/README.md#demo)

## Chạy ứng dụng

```bash
npm install
npm run start:dev
```

Ứng dụng tự nạp biến môi trường từ `backend/.env` qua `ConfigModule`, mặc định lắng nghe tại `http://localhost:3001` (`PORT` trong [.env.example](.env.example)), bật `ValidationPipe` toàn cục và `CORS` cho `FRONTEND_ORIGIN` (`http://localhost:3000`). Route mặc định `GET /` trả về `Hello World!`.

Mặc định Backend kết nối tới PostgreSQL local `hireus` (`DB_TARGET=local`); khi cần nối trực tiếp PostgreSQL trên Supabase Cloud thì đặt `DB_TARGET=supabase` trong `backend/.env`.

### Xác thực (`src/auth/`)

- Các endpoint cần đăng nhập gắn `@UseGuards(SupabaseAuthGuard)` và lấy thông tin người dùng qua `@CurrentUser()`.
- Luồng chính xác thực `Authorization: Bearer <Supabase JWT>` qua Supabase Auth; chỉ khi chạy phát triển cục bộ (`NODE_ENV !== 'production'`) và bật `ALLOW_DEV_AUTH_HEADER=true` mới chấp nhận header `x-dev-user-id: <uuid>`.

## Đồng bộ Supabase về PostgreSQL local

Sao chép [.env.example](.env.example) thành `.env` trong thư mục backend và điền thông tin PostgreSQL nguồn, đích. Trên macOS hoặc Linux, chạy [database/scripts/pull_local.sh](database/scripts/pull_local.sh) từ thư mục backend bằng `./database/scripts/pull_local.sh`. Script cần Python 3 và các lệnh `pg_dump`, `pg_restore`, `psql`. Trên Windows, dùng [bản PowerShell](database/scripts/pull_local.ps1). Xem thêm cấu trúc migration và tài liệu CSDL tại [database/README.md](database/README.md).

Script shell nạp lại schema `public` trong database local `hireus`. Lần đầu, script tạo database và bảng đánh dấu nếu database chưa tồn tại. Những lần sau, script kiểm tra dấu này trước khi thay dữ liệu.

## Kiểm tra

```bash
npm run build
npm test -- --runInBand
npm run test:e2e -- --runInBand
```

## Cấu trúc chính

- `src/main.ts`: bootstrap ứng dụng NestJS, bật `ValidationPipe`, `CORS` và đọc `PORT`.
- `src/app.module.ts`: root module, nạp `ConfigModule`, `AuthModule` và `DatabaseModule`.
- `src/database/`: `DatabaseModule` và `DatabaseService` quản lý connection pool PostgreSQL (`local` hoặc `supabase`).
- `src/auth/`: `AuthModule`, `SupabaseAuthGuard` và decorator `@CurrentUser()` xác thực Supabase JWT / dev header.
- `src/job-matching/data/kb/`: bộ Knowledge Base (`groups/*.json`, `kb-manifest.json`, `rendered/PROMPT_KB_COMPACT.md`) cho phân hệ Job Matching.
- `src/app.controller.ts`: controller mặc định cho `GET /`.
- `src/app.service.ts`: service mặc định trả lời controller.
- `database/`: chứa `migrations/`, `scripts/` và `docs/` (xem [database/README.md](database/README.md)).
- `nest-cli.json` (`compilerOptions.assets`): cấu hình tự động sao chép toàn bộ tệp dữ liệu Knowledge Base (`.json`, `.md`) trong `src/job-matching/data/` sang `dist/` khi biên dịch (`"include": "job-matching/data/**/*"`) và tự đồng bộ lại ngay khi chỉnh sửa trong chế độ `npm run start:dev` (`"watchAssets": true`).
- `test/`: cấu hình và test end-to-end mặc định.
