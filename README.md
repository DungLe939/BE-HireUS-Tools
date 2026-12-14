# HireUS Backend

Backend nền tảng của HireUS Tools, khởi tạo bằng NestJS 12 với TypeScript, CommonJS và Jest.

## Chạy ứng dụng

```bash
npm install
npm run start:dev
```

Ứng dụng chạy tại `http://localhost:3000`. Route mặc định `GET /` trả về `Hello World!`.

Khi chạy cùng frontend, đặt biến môi trường `PORT=3001` cho tiến trình NestJS theo [.env.example](.env.example).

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

- `src/main.ts`: bootstrap ứng dụng NestJS.
- `src/app.module.ts`: root module.
- `src/app.controller.ts`: controller mặc định cho `GET /`.
- `src/app.service.ts`: service mặc định trả lời controller.
- `database/`: chứa `migrations/`, `scripts/` và `docs/` (xem [database/README.md](database/README.md)).
- `nest-cli.json` (`compilerOptions.assets`): cấu hình tự động sao chép toàn bộ tệp dữ liệu Knowledge Base (`.json`, `.md`) trong `src/job-matching/data/` sang `dist/` khi biên dịch (`"include": "job-matching/data/**/*"`) và tự đồng bộ lại ngay khi chỉnh sửa trong chế độ `npm run start:dev` (`"watchAssets": true`).
- `test/`: cấu hình và test end-to-end mặc định.
