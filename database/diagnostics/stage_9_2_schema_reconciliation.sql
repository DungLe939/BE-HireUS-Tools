-- Stage 9.2: chỉ đọc catalog PostgreSQL để đối chiếu Auth/Profile trên Supabase.
-- Chạy toàn bộ trong SQL Editor với quyền đọc catalog; không đọc giá trị hồ sơ cá nhân.
-- Kết quả mô tả schema tại thời điểm chạy, không chứng minh migration đã được phê duyệt.

-- Liệt kê các bảng liên quan và trạng thái RLS, kể cả khi một bảng chưa tồn tại.
WITH target_tables(schema_name, table_name) AS (
  VALUES ('auth', 'users'), ('public', 'users'),
         ('public', 'user_profiles'), ('public', 'profiles')
)
SELECT t.schema_name, t.table_name, c.oid IS NOT NULL AS exists_on_remote,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
       pg_get_userbyid(c.relowner) AS table_owner
FROM target_tables AS t
LEFT JOIN pg_namespace AS n ON n.nspname = t.schema_name
LEFT JOIN pg_class AS c ON c.relnamespace = n.oid
  AND c.relname = t.table_name AND c.relkind IN ('r', 'p')
ORDER BY t.schema_name, t.table_name;

-- Đọc kiểu, nullable, default và identity của các cột Auth/Profile.
SELECT n.nspname AS schema_name, c.relname AS table_name,
       a.attnum AS ordinal_position, a.attname AS column_name,
       format_type(a.atttypid, a.atttypmod) AS data_type,
       a.attnotnull AS not_null, a.attidentity AS identity_kind,
       pg_get_expr(d.adbin, d.adrelid) AS column_default
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
JOIN pg_attribute AS a ON a.attrelid = c.oid
LEFT JOIN pg_attrdef AS d ON d.adrelid = c.oid AND d.adnum = a.attnum
WHERE ((n.nspname = 'auth' AND c.relname = 'users')
    OR (n.nspname = 'public' AND c.relname IN ('users', 'user_profiles')))
  AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY n.nspname, c.relname, a.attnum;

-- Đọc PK, FK, UNIQUE, CHECK và quan hệ phụ thuộc trực tiếp tới hai bảng public.
SELECT n.nspname AS schema_name, c.relname AS table_name,
       k.conname AS constraint_name, k.contype AS constraint_type,
       pg_get_constraintdef(k.oid, true) AS definition
FROM pg_constraint AS k
JOIN pg_class AS c ON c.oid = k.conrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE k.conrelid IN (to_regclass('auth.users'), to_regclass('public.users'),
                     to_regclass('public.user_profiles'))
   OR k.confrelid IN (to_regclass('public.users'),
                      to_regclass('public.user_profiles'))
ORDER BY n.nspname, c.relname, k.contype, k.conname;

-- Đọc policy hiện có; RLS permissive có thể kết hợp nhiều policy bằng OR.
SELECT schemaname, tablename, policyname, permissive, roles, cmd,
       qual AS using_expression, with_check AS check_expression
FROM pg_policies
WHERE (schemaname = 'public' AND tablename IN ('users', 'user_profiles'))
ORDER BY schemaname, tablename, policyname;

-- Đọc quyền cấp bảng cho các role ứng dụng; không dùng quyền service_role để kết luận RLS.
SELECT table_schema, table_name, grantee, privilege_type, is_grantable
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name IN ('users', 'user_profiles')
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
ORDER BY table_name, grantee, privilege_type;

-- Đọc quyền cấp cột để phát hiện UPDATE rộng ngoài full_name/phone.
SELECT table_schema, table_name, column_name, grantee, privilege_type,
       is_grantable
FROM information_schema.column_privileges
WHERE table_schema = 'public' AND table_name IN ('users', 'user_profiles')
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
ORDER BY table_name, column_name, grantee, privilege_type;

-- Đọc trigger đăng ký và trigger Profile; function_definition chỉ dùng để review logic.
SELECT n.nspname AS schema_name, c.relname AS table_name,
       t.tgname AS trigger_name, t.tgenabled AS enabled_state,
       pg_get_triggerdef(t.oid, true) AS trigger_definition,
       p.oid::regprocedure AS function_name,
       pg_get_userbyid(p.proowner) AS function_owner,
       p.prosecdef AS security_definer, p.proconfig AS function_settings,
       pg_get_functiondef(p.oid) AS function_definition
FROM pg_trigger AS t
JOIN pg_class AS c ON c.oid = t.tgrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
JOIN pg_proc AS p ON p.oid = t.tgfoid
WHERE NOT t.tgisinternal
  AND ((n.nspname = 'auth' AND c.relname = 'users')
    OR (n.nspname = 'public' AND c.relname IN ('users', 'user_profiles')))
ORDER BY n.nspname, c.relname, t.tgname;

-- Đọc index để đối chiếu khóa duy nhất và index liên quan tới user_id.
SELECT schemaname, tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND tablename IN ('users', 'user_profiles')
ORDER BY tablename, indexname;
