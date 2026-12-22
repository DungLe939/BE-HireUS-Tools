# Hướng dẫn rà soát & áp dụng Migration 003 / 004 trên Supabase

**Project đích hiện hành:** `vnweiekdhponsnfwgurk.supabase.co`  
**Cập nhật:** 14/12/2026  
**Trạng thái hiện tại:** Đã hoàn tất vòng review cuối (pre-migration hardening + đồng bộ validation + kiểm thử PGlite PostgreSQL cục bộ); **chưa chạy** DDL/DML lên Supabase remote.

---

## 1. Điều kiện tiên quyết & Preflight trên Supabase Remote

1. Chạy chỉ đọc [`database/diagnostics/stage_9_2_9_3_catalog_preflight.sql`](diagnostics/stage_9_2_9_3_catalog_preflight.sql) trong Supabase SQL Editor (hoặc `BEGIN TRANSACTION READ ONLY; ... ROLLBACK;`).
2. **Kết quả đã xác minh read-only ngày 14/12/2026 trên `vnweiekdhponsnfwgurk`:**
   - Đã có đủ **22 bảng** Cụm 0/2/3/4 (mọi bảng đều bật `rowsecurity = true`).
   - `public.users` có đúng 4 cột (`id uuid`, `full_name varchar(150) NULL`, `job_preferences jsonb`, `created_at timestamptz`) — **không có** cột `phone`; `authenticated` chỉ có `SELECT`.
   - `auth.users` **đã có** trigger `trg_jt_auth_user_created` gọi `jt_create_user_profile()` (`SECURITY DEFINER`, `search_path = ''`).
   - Dữ liệu hiện tại không chứa PII: `users = 0`, `cv_snapshots = 0`, `interview_sessions = 0`, `source_cv_id` khác NULL = `0`.
   - Chưa có `user_profiles`, `cv_templates`, `cvs`, `cv_documents`, `user_achievements` và chưa có `supabase_migrations.schema_migrations`.
3. **Cơ chế chặn sai lệch schema trong chính migration:**
   - Cả `003` và `004` đều có khối `DO $preflight$` ngay đầu transaction (`BEGIN; ... COMMIT;`) để kiểm tra tồn tại `public.users(id, full_name)`, chặn nếu `public.users` có sẵn cột `phone` chưa migrate, và **không** ỷ lại `CREATE TABLE IF NOT EXISTS` nếu các bảng mục tiêu đã tồn tại với kiểu/độ dài khác thiết kế.

---

## 2. Thứ tự áp dụng & Phân tách Migration `005`

1. **Đã có sẵn trên remote (KHÔNG chạy lại):**
   - `001_core_job_tracking_vmi_bank.sql` (`origin/main`)
   - `002_job_matching_skill_gap.sql` (`origin/dung/job-matching-skill-gap`)
   - **KHÔNG chạy** migration lịch sử đã bị thay thế `20261123110000_update_users_profile_fields.sql` (giữ lại trong repo để truy vết).
2. **Bắt buộc chạy cho Stage 9.2 & 9.3 (theo đúng thứ tự, với quyền DB owner `postgres`):**
   - **Bước 1:** [`database/migrations/003_user_profiles_auth_profile.sql`](migrations/003_user_profiles_auth_profile.sql)
   - **Bước 2:** [`database/migrations/004_cv_builder_cluster1.sql`](migrations/004_cv_builder_cluster1.sql)
3. **KHÔNG chạy `005` trong đợt Stage 9.2–9.3 này:**
   - [`database/migrations/005_cross_module_cv_fks_optional.sql`](migrations/005_cross_module_cv_fks_optional.sql) tạm giữ **review-only** và **không** phải điều kiện bắt buộc để nghiệm thu Stage 9.2–9.3.
   - Lý do: FK một cột `cv_snapshots.source_cv_id -> cvs(id) ON DELETE SET NULL` chỉ kiểm tra CV có tồn tại và bảo toàn lịch sử khi xóa CV, chứ **chưa tự chặn** các thao tác ghi `cv_snapshots` trong tương lai trỏ sang `cvs.id` thuộc user khác; cần chốt trước cơ chế khóa ownership với thành viên phụ trách Job Matching.

---

## 3. Tổng hợp Audit Bảo mật & `SECURITY DEFINER` cho Database Owner

| Hàm | Kiểu | Lý do dùng & Ràng buộc an toàn | Quyền `EXECUTE` |
| --- | --- | --- | --- |
| `public.update_own_profile` (`003`) | `SECURITY INVOKER` | `SET search_path = ''`, giữ nguyên RLS user token, chỉ ghi `users.full_name` + các cột nghiệp vụ `user_profiles` (trừ `created_at`/`updated_at`). | `authenticated`, `service_role` (revoke `PUBLIC`, `anon`) |
| `public.create_cv_with_document` (`004`) | `SECURITY DEFINER` | Bắt buộc vì đã thu hồi `INSERT/UPDATE/DELETE` trực tiếp trên `cvs`/`cv_documents` khỏi `authenticated`. Đặt `SET search_path = ''`, kiểm tra `auth.uid() IS NOT NULL`, **luôn tự gán `user_id = auth.uid()`**, không nhận owner từ caller, chỉ ghi bảng Cụm 1. | `authenticated` ONLY (revoke `PUBLIC`, `anon`, `service_role`) |
| `public.update_cv_with_document` (`004` / `004b`) | `SECURITY DEFINER` | `SET search_path = ''`, kiểm tra `auth.uid() IS NOT NULL`, lọc tường minh `c.user_id = v_user_id`, khóa `FOR UPDATE`, kiểm `expectedUpdatedAt` (ném `P0001` kèm `'CV_REVISION_CONFLICT'` để tránh PostgREST retry vô hạn như `40001`), kiểm tra active template khi đổi mẫu. | `authenticated` ONLY (revoke `PUBLIC`, `anon`, `service_role`) |
| `public.delete_owned_cv` (`004`) | `SECURITY DEFINER` | `SET search_path = ''`, kiểm tra `auth.uid() IS NOT NULL`, chỉ xóa `WHERE c.id = p_cv_id AND c.user_id = v_user_id`. | `authenticated` ONLY (revoke `PUBLIC`, `anon`, `service_role`) |
| `cv_documents_guard_write`, `cv_enforce_document_on_parent_insert`, `cv_prevent_orphan_parent_on_doc_delete` (`004`) | Trigger functions (`SECURITY DEFINER`) | Chỉ kiểm tra toàn vẹn 1-đến-1 deferred / active template / timestamps trong trigger nội bộ; đã `REVOKE ALL FROM PUBLIC, anon, authenticated, service_role`. | Chỉ gọi tự động bởi trigger PostgreSQL |

- **Yêu cầu khi chạy:** Phải thực thi `003` và `004` bằng tài khoản DB owner (`postgres` trên Supabase SQL Editor) để `routine_owner = postgres` (khớp với `trg_jt_auth_user_created`). Backend tuyệt đối không dùng `service_role` key.

---

## 4. Các điểm cần nhóm / DB owner phê duyệt trước khi chạy

1. **`user_profiles.phone` `varchar(30)`:** đồng bộ PA03 Table 2 và `UpdateProfileDto`.
2. **`cv_templates.is_ats_friendly = NULL` mặc định:** không đặt `true` khi Frontend còn xuất PDF raster chưa trích xuất được văn bản; bật `true` chỉ sau khi sửa PDF text layer và kiểm chứng ATS.
3. **`user_achievements.item_type` và `personal_contribution` nullable:** khớp form CRUD tối thiểu hiện có ở Frontend (cho Stage 9.4 sau này).
4. **Cơ chế RPC-only writes (3 `SECURITY DEFINER` RPC) + `is_valid_cv_document_v1`** đồng bộ chính xác giới hạn `200.000` bytes JSON gọn (`octet_length(content::text) - v_pretty_spaces <= 200000`), ID `1–128` Unicode code points (`length()` / `Array.from()`), không chứa toàn khoảng trắng, không trùng trong section và không thuộc tính thừa.
5. **Tách `005` để bàn riêng với Job Matching & giữ nguyên `interview_sessions` (Cụm 4).**

---

## 5. Thao tác chạy trên Supabase Dashboard

1. Đăng nhập Supabase Dashboard → chọn project **`vnweiekdhponsnfwgurk`**.
2. Mở **SQL Editor** → chạy `stage_9_2_9_3_catalog_preflight.sql` để xác nhận trạng thái trước migration.
3. Mở và **Run** toàn bộ [`database/migrations/003_user_profiles_auth_profile.sql`](migrations/003_user_profiles_auth_profile.sql) (`COMMIT`).
4. Mở và **Run** toàn bộ [`database/migrations/004_cv_builder_cluster1.sql`](migrations/004_cv_builder_cluster1.sql) (`COMMIT`).
5. Mở **Authentication → Users** → tạo/xác nhận sẵn **2 tài khoản test chuyên dụng đã confirm email** (`User A` và `User B`).
6. **Bản vá bắt buộc sau khi đã chạy `004` đợt đầu (`004b_patch_cv_rpc_postgrest_conflict_and_size.sql`):**
   - Trong đợt nghiệm thu thật ngày 14/12/2026 trên `vnweiekdhponsnfwgurk`, bản `004` chạy trước đó vẫn ném `SQLSTATE 40001` trong `public.update_cv_with_document` và dùng ngưỡng thô `210000` trong `public.is_valid_cv_document_v1`. Vì PostgREST (`hasql-transaction`) tự retry vô hạn khi gặp `40001`, mọi `PATCH /api/v1/cvs/:id` gửi `expectedUpdatedAt` cũ bị treo tới timeout thay vì trả `HTTP 409 CV_REVISION_CONFLICT`.
   - DB owner cần mở và **Run** nguyên văn [`database/migrations/004b_patch_cv_rpc_postgrest_conflict_and_size.sql`](migrations/004b_patch_cv_rpc_postgrest_conflict_and_size.sql) (`COMMIT`) với quyền `postgres` (KHÔNG chạy lại toàn bộ `004`), sau đó xác minh chỉ đọc:
     ```sql
     -- Xác minh bản vá 004b đã bỏ 40001, dùng P0001 và giữ nguyên SECURITY DEFINER + search_path = ''.
     SELECT
       p.proname,
       pg_catalog.pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef,
       p.proconfig,
       (pg_catalog.pg_get_functiondef(p.oid) LIKE '%P0001%') AS has_p0001,
       (pg_catalog.pg_get_functiondef(p.oid) LIKE '%40001%') AS still_has_40001,
       (pg_catalog.pg_get_functiondef(p.oid) LIKE '%v_pretty_spaces%') AS has_pretty_spaces
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN ('update_cv_with_document', 'is_valid_cv_document_v1')
     ORDER BY p.proname;
     ```

---

## 6. Xác minh Post-Migration & Nghiệm thu thật

1. **Chạy SQL xác minh ngay trong Supabase SQL Editor sau bước 4:**
   ```sql
   -- Kiểm tra bảng và seed mẫu CV.
   SELECT code, name, is_ats_friendly, is_active FROM public.cv_templates ORDER BY code;

   -- Kiểm tra RLS và force_rowsecurity.
   SELECT c.relname, c.relrowsecurity
   FROM pg_class c
   JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relname IN ('users', 'user_profiles', 'cv_templates', 'cvs', 'cv_documents', 'user_achievements')
   ORDER BY c.relname;

   -- Kiểm tra owner, SECURITY DEFINER và search_path của 4 RPC mới.
   SELECT p.proname, pg_catalog.pg_get_userbyid(p.proowner) AS owner, p.prosecdef, p.proconfig
   FROM pg_proc p
   JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN ('update_own_profile', 'create_cv_with_document', 'update_cv_with_document', 'delete_owned_cv')
   ORDER BY p.proname;

   -- Kiểm tra quyền EXECUTE (authenticated phải có, anon không được có).
   SELECT routine_name, grantee, privilege_type
   FROM information_schema.role_routine_grants
   WHERE specific_schema = 'public'
     AND routine_name IN ('update_own_profile', 'create_cv_with_document', 'update_cv_with_document', 'delete_owned_cv')
     AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
   ORDER BY routine_name, grantee;

   -- Kiểm tra không còn quyền INSERT/UPDATE/DELETE trực tiếp trên cvs/cv_documents cho authenticated.
   SELECT grantee, table_name, privilege_type
   FROM information_schema.role_table_grants
   WHERE table_schema = 'public'
     AND table_name IN ('cvs', 'cv_documents', 'cv_templates', 'user_profiles')
     AND grantee IN ('PUBLIC', 'anon', 'authenticated')
   ORDER BY table_name, grantee, privilege_type;
   ```
2. **Kiểm thử PostgreSQL cục bộ tái sử dụng (không đụng remote):**
   ```powershell
   $env:PGLITE_MODULE_PATH="<đường_dẫn_tới_@electric-sql/pglite/dist/index.js>"
   node database/tests/verify-migrations-local.mjs
   ```
3. **Khởi động Backend local (`.env` đã trỏ `vnweiekdhponsnfwgurk`) và nghiệm thu thật:**
   ```powershell
   npm run start:dev
   ```
   Trong terminal thứ hai:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-profile-readonly.ps1

   $env:SUPABASE_PROFILE_TEST_ALLOW_MUTATION = 'true'
   try { npm run test:integration:supabase }
   finally { Remove-Item Env:SUPABASE_PROFILE_TEST_ALLOW_MUTATION -ErrorAction SilentlyContinue }

   $env:SUPABASE_CV_TEST_ALLOW_MUTATION = 'true'
   try { npm run test:integration:cv }
   finally { Remove-Item Env:SUPABASE_CV_TEST_ALLOW_MUTATION -ErrorAction SilentlyContinue }
   ```

---

## 7. Chiến lược rollback nếu phát hiện sự cố

- **Chỉ rollback bằng DDL DROP khi DB chưa có dữ liệu người dùng thật** (`users = 0`, `cvs = 0`, `user_profiles = 0`).
- Nếu cần hoàn nguyên trước khi có dữ liệu: thu hồi/DROP 3 RPC & trigger của `004`, DROP `cv_documents`, `cvs`, `cv_templates`, `user_achievements`; DROP `update_own_profile`, REVOKE `UPDATE (full_name)` + DROP POLICY `users_update_own`, DROP `user_profiles` của `003`. Giữ nguyên `public.users` và `trg_jt_auth_user_created`.
- Nếu đã phát sinh dữ liệu người dùng, **không DROP bảng** — sửa bằng migration vá tiếp theo.
