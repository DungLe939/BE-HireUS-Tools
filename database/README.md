# Cơ sở dữ liệu HireUS Backend (Supabase & PostgreSQL Local)

Thư mục này quản lý schema, script đồng bộ local và tài liệu dữ liệu trên PostgreSQL / Supabase (`public` schema).

## Cấu trúc thư mục

```text
backend/database/
├── README.md
├── migrations/
│   ├── 001_core_job_tracking_vmi_bank.sql
│   ├── 002_job_matching_skill_gap.sql
│   ├── 002_vmi_sessions_turns_reports.sql
│   ├── 003_job_matching_remove_79_cap.sql
│   └── 004_job_matching_requirement_desc.sql
├── scripts/
│   ├── pull_local.sh
│   └── pull_local.ps1
└── docs/
    ├── core_and_job_tracking.md
    ├── google_oauth.md
    └── read_access.md
```

## Quy ước migration (`migrations/`)

- Đánh số tuần tự theo thứ tự phụ thuộc khóa ngoại: `001_...`, `002_...`, `003_...` để các phân hệ chạy nối tiếp trên cùng schema `public`.
- Viết SQL theo hướng **idempotent** (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP ... IF EXISTS` trước khi tạo lại trigger/policy).
- Trước khi gắn quyền hoặc policy RLS dùng `auth.uid()` / role `authenticated`, `service_role`, kiểm tra sự tồn tại của schema `auth` và các role Supabase để script chạy được trên cả Supabase Cloud lẫn PostgreSQL Local.
- Viết comment bằng tiếng Việt có dấu ngay trong file SQL cho từng bảng, hàm, trigger, index và policy.

## Đồng bộ Supabase Cloud về PostgreSQL Local (`scripts/`)

Sao chép `.env.example` thành `.env` ở thư mục `backend/` rồi chạy từ thư mục `backend/`:

- **macOS / Linux:**

```bash
./database/scripts/pull_local.sh
```

- **Windows (PowerShell):**

```powershell
.\database\scripts\pull_local.ps1
```

Script tự đọc `backend/.env`, tải schema `public` và dữ liệu từ Supabase về database local `hireus` trong một transaction duy nhất.

## Danh mục file

- [001_core_job_tracking_vmi_bank.sql](migrations/001_core_job_tracking_vmi_bank.sql): SQL khởi tạo 8 bảng nền (`users`, cụm Job Tracking và kho câu hỏi phỏng vấn).
- [002_job_matching_skill_gap.sql](migrations/002_job_matching_skill_gap.sql): SQL khởi tạo 11 bảng Cụm 2 (Job Matching & Skill Gap theo PA03), trigger `updated_at`, 12 index và RLS/policy (đi kèm 2 private bucket Storage `cv-uploads` và `jd-uploads`).
- [002_vmi_sessions_turns_reports.sql](migrations/002_vmi_sessions_turns_reports.sql): SQL khởi tạo 3 bảng lưu phiên phỏng vấn VMI (`interview_sessions`, `interview_turns`, `interview_reports`) cùng chính sách RLS.
- [003_job_matching_remove_79_cap.sql](migrations/003_job_matching_remove_79_cap.sql): Migration idempotent gỡ ràng buộc `CHECK (NOT has_required_gap OR final_score <= 79)` trên `public.matching_results` cho công thức nhị phân `2.0.0` (giữ nguyên dữ liệu các phiên `1.0.0` cũ).
- [004_job_matching_requirement_desc.sql](migrations/004_job_matching_requirement_desc.sql): Migration idempotent (`ADD COLUMN IF NOT EXISTS`) bổ sung cột `requirement_description text` cho bảng `public.matching_requirements` để lưu mô tả yêu cầu ngắn bằng tiếng Việt.
- [pull_local.sh](scripts/pull_local.sh): Script đồng bộ Supabase về PostgreSQL Local cho macOS / Linux.
- [pull_local.ps1](scripts/pull_local.ps1): Script đồng bộ Supabase về PostgreSQL Local cho Windows.
- [core_and_job_tracking.md](docs/core_and_job_tracking.md): Giải thích cấu trúc 8 bảng nền, index, khóa ngoại và RLS.
- [google_oauth.md](docs/google_oauth.md): Hướng dẫn cấu hình đăng nhập Google với Supabase Auth trong Next.js.
- [read_access.md](docs/read_access.md): Ví dụ đọc dữ liệu Job Tracking từ ứng dụng qua `@supabase/supabase-js` và REST API.
