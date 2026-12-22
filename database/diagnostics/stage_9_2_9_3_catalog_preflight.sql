-- Script chẩn đoán chỉ đọc cho Stage 9.2 và 9.3 trước khi chạy migration 003/004/005.
-- Chỉ dùng để kiểm tra PostgreSQL catalog, ràng buộc, phân quyền, RLS, trigger, hàm RPC và số liệu tổng hợp (không truy vấn PII).

-- 1. Kiểm tra sự tồn tại của các bảng trọng tâm thuộc Cụm 0, 1, 2, 3, 4 và lịch sử migration (nếu có).
SELECT table_schema, table_name, table_type
FROM information_schema.tables
WHERE (
  table_schema = 'public'
  AND table_name IN (
    'users',
    'user_profiles',
    'cvs',
    'cv_documents',
    'cv_templates',
    'user_achievements',
    'cv_snapshots',
    'interview_sessions'
  )
)
   OR (table_schema = 'supabase_migrations' AND table_name = 'schema_migrations')
ORDER BY table_schema, table_name;

-- 2. Kiểm tra cột, kiểu dữ liệu, độ dài tối đa, nullability và giá trị mặc định.
SELECT table_name, ordinal_position, column_name, data_type, udt_name, character_maximum_length, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'users',
    'user_profiles',
    'cvs',
    'cv_documents',
    'cv_templates',
    'user_achievements',
    'cv_snapshots',
    'interview_sessions'
  )
ORDER BY table_name, ordinal_position;

-- 3. Kiểm tra PK, FK, UNIQUE và CHECK constraints hiện tại trên các bảng liên quan.
SELECT
  n.nspname AS schema_name,
  cls.relname AS table_name,
  con.conname AS constraint_name,
  con.contype AS constraint_type,
  pg_get_constraintdef(con.oid, true) AS definition
FROM pg_constraint con
JOIN pg_class cls ON cls.oid = con.conrelid
JOIN pg_namespace n ON n.oid = cls.relnamespace
WHERE n.nspname = 'public'
  AND cls.relname IN (
    'users',
    'user_profiles',
    'cvs',
    'cv_documents',
    'cv_templates',
    'user_achievements',
    'cv_snapshots',
    'interview_sessions'
  )
ORDER BY cls.relname, con.contype, con.conname;

-- 4. Kiểm tra trạng thái bật RLS (rowsecurity và relforcerowsecurity).
SELECT
  n.nspname AS schemaname,
  c.relname AS tablename,
  c.relrowsecurity AS rowsecurity,
  c.relforcerowsecurity AS force_rowsecurity
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
  AND c.relname IN (
    'users',
    'user_profiles',
    'cvs',
    'cv_documents',
    'cv_templates',
    'user_achievements',
    'cv_snapshots',
    'interview_sessions'
  )
ORDER BY c.relname;

-- 5. Kiểm tra tất cả RLS policies trên các bảng liên quan.
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'users',
    'user_profiles',
    'cvs',
    'cv_documents',
    'cv_templates',
    'user_achievements',
    'cv_snapshots',
    'interview_sessions'
  )
ORDER BY tablename, policyname;

-- 6. Kiểm tra quyền mức bảng (table grants) cho anon, authenticated, service_role, postgres và PUBLIC.
SELECT grantee, table_name, privilege_type, is_grantable
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN (
    'users',
    'user_profiles',
    'cvs',
    'cv_documents',
    'cv_templates',
    'user_achievements',
    'cv_snapshots',
    'interview_sessions'
  )
ORDER BY table_name, grantee, privilege_type;

-- 7. Kiểm tra quyền mức cột (column privileges), đặc biệt cột full_name/job_preferences trên public.users và phone trên user_profiles.
SELECT grantee, table_name, column_name, privilege_type
FROM information_schema.column_privileges
WHERE table_schema = 'public'
  AND table_name IN ('users', 'user_profiles', 'cvs', 'cv_documents', 'cv_templates', 'user_achievements')
ORDER BY table_name, grantee, column_name, privilege_type;

-- 8. Kiểm tra triggers trên các bảng public liên quan và bảng auth.users (nếu quyền truy cập auth cho phép).
SELECT
  n.nspname AS table_schema,
  cls.relname AS table_name,
  t.tgname AS trigger_name,
  t.tgenabled AS enabled_mode,
  t.tgdeferrable AS is_deferrable,
  t.tginitdeferred AS is_initially_deferred,
  pg_get_triggerdef(t.oid, true) AS trigger_definition
FROM pg_trigger t
JOIN pg_class cls ON cls.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = cls.relnamespace
WHERE NOT t.tgisinternal
  AND (
    (n.nspname = 'public' AND cls.relname IN ('users', 'user_profiles', 'cvs', 'cv_documents', 'cv_templates', 'user_achievements', 'cv_snapshots', 'interview_sessions'))
    OR (n.nspname = 'auth' AND cls.relname = 'users')
  )
ORDER BY n.nspname, cls.relname, t.tgname;

-- 9. Kiểm tra các hàm RPC/helper hiện có trong public schema (gồm owner thực tế và search_path).
SELECT
  n.nspname AS routine_schema,
  p.proname AS routine_name,
  pg_catalog.pg_get_userbyid(p.proowner) AS routine_owner,
  pg_get_function_identity_arguments(p.oid) AS identity_args,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
ORDER BY p.proname;

-- 9b. Kiểm tra quyền EXECUTE trên các hàm thuộc public schema cho PUBLIC, anon, authenticated và service_role.
SELECT
  routine_name,
  grantee,
  privilege_type
FROM information_schema.role_routine_grants
WHERE specific_schema = 'public'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role', 'postgres')
ORDER BY routine_name, grantee, privilege_type;

-- 10. Kiểm tra lịch sử migration Supabase nếu bảng tồn tại (tên phiên bản và name, không đụng dữ liệu nghiệp vụ).
-- Lưu ý: nếu schema supabase_migrations không tồn tại hoặc không có quyền đọc, bỏ qua block này khi chạy bằng psql thủ công.
SELECT
  to_regclass('supabase_migrations.schema_migrations') AS migration_table_oid;

-- 11. Kiểm tra dữ liệu tổng hợp không chứa PII: kiểm đếm orphan giữa public.users, auth.users (nếu có quyền), cv_snapshots và interview_sessions.
SELECT
  (SELECT count(*) FROM public.users) AS public_users_count,
  (SELECT count(*) FROM public.cv_snapshots) AS cv_snapshots_count,
  (SELECT count(*) FROM public.cv_snapshots WHERE source_cv_id IS NOT NULL) AS cv_snapshots_with_source_cv_id,
  (SELECT count(*) FROM public.interview_sessions) AS interview_sessions_count,
  (SELECT count(*) FROM public.interview_sessions WHERE source_cv_id IS NOT NULL) AS interview_sessions_with_source_cv_id;
