-- Bộ chẩn đoán chỉ SELECT catalog, không đọc dữ liệu người dùng và không thay đổi schema.
-- Chạy trong Supabase SQL Editor để xác minh public.users trước khi review migration.

-- 1. Bảng, RLS, cột, mặc định và nullability của public.users.
SELECT
  cls.oid::regclass AS table_name,
  cls.relrowsecurity AS rls_enabled,
  cls.relforcerowsecurity AS rls_forced,
  attr.attname AS column_name,
  format_type(attr.atttypid, attr.atttypmod) AS data_type,
  attr.attnotnull AS not_null,
  pg_get_expr(def.adbin, def.adrelid) AS column_default
FROM pg_class AS cls
JOIN pg_namespace AS ns ON ns.oid = cls.relnamespace
JOIN pg_attribute AS attr ON attr.attrelid = cls.oid
LEFT JOIN pg_attrdef AS def
  ON def.adrelid = attr.attrelid AND def.adnum = attr.attnum
WHERE ns.nspname = 'public'
  AND cls.relname = 'users'
  AND attr.attnum > 0
  AND NOT attr.attisdropped
ORDER BY attr.attnum;

-- 2. Primary key và foreign key, bao gồm hành vi khi xóa tài khoản Auth.
SELECT
  con.conname AS constraint_name,
  con.contype AS constraint_type,
  pg_get_constraintdef(con.oid, true) AS definition
FROM pg_constraint AS con
WHERE con.conrelid = to_regclass('public.users')
   OR con.confrelid = to_regclass('public.users')
ORDER BY con.contype, con.conname;

-- 3. SELECT/UPDATE/ALL policies và biểu thức USING/WITH CHECK đang hoạt động.
SELECT
  policyname,
  cmd,
  roles,
  qual AS using_expression,
  with_check AS check_expression
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'users'
ORDER BY policyname;

-- 4. Table-level grants; chú ý UPDATE rộng trên users có thể ảnh hưởng nghiệp vụ khác.
SELECT grantee, privilege_type, is_grantable
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name = 'users'
ORDER BY grantee, privilege_type;

-- 5. Column grants cho users, gồm quyền Profile và các cột nghiệp vụ khác.
SELECT grantee, column_name, privilege_type, is_grantable
FROM information_schema.column_privileges
WHERE table_schema = 'public' AND table_name = 'users'
ORDER BY grantee, column_name, privilege_type;

-- 6. Trigger trên auth.users và function đầy đủ để review việc tạo public.users.
SELECT
  trigger_row.tgname AS trigger_name,
  trigger_row.tgenabled AS enabled_state,
  pg_get_triggerdef(trigger_row.oid, true) AS trigger_definition,
  proc.oid::regprocedure AS function_name,
  pg_get_userbyid(proc.proowner) AS function_owner,
  proc.prosecdef AS security_definer,
  proc.proconfig AS function_settings,
  pg_get_functiondef(proc.oid) AS function_definition
FROM pg_trigger AS trigger_row
JOIN pg_class AS table_row ON table_row.oid = trigger_row.tgrelid
JOIN pg_namespace AS ns ON ns.oid = table_row.relnamespace
JOIN pg_proc AS proc ON proc.oid = trigger_row.tgfoid
WHERE ns.nspname = 'auth'
  AND table_row.relname = 'users'
  AND NOT trigger_row.tgisinternal
ORDER BY trigger_row.tgname;

-- 7. Quan hệ FK trực tiếp giữa public.users và các bảng nghiệp vụ như job_preferences.
SELECT
  child_ns.nspname AS child_schema,
  child.relname AS child_table,
  con.conname AS constraint_name,
  pg_get_constraintdef(con.oid, true) AS definition
FROM pg_constraint AS con
JOIN pg_class AS child ON child.oid = con.conrelid
JOIN pg_namespace AS child_ns ON child_ns.oid = child.relnamespace
WHERE con.contype = 'f'
  AND (con.conrelid = to_regclass('public.users')
    OR con.confrelid = to_regclass('public.users'))
ORDER BY child_ns.nspname, child.relname, con.conname;

-- 8. View, trigger, policy và function có tham chiếu users/full_name/phone để rà ảnh hưởng.
SELECT schemaname, viewname, definition
FROM pg_views
WHERE definition ILIKE '%public.users%'
   OR (schemaname = 'public' AND definition ILIKE '%users%')
ORDER BY schemaname, viewname;

SELECT
  ns.nspname AS schema_name,
  table_row.relname AS table_name,
  trigger_row.tgname AS trigger_name,
  pg_get_triggerdef(trigger_row.oid, true) AS trigger_definition,
  pg_get_functiondef(proc.oid) AS function_definition
FROM pg_trigger AS trigger_row
JOIN pg_class AS table_row ON table_row.oid = trigger_row.tgrelid
JOIN pg_namespace AS ns ON ns.oid = table_row.relnamespace
JOIN pg_proc AS proc ON proc.oid = trigger_row.tgfoid
WHERE NOT trigger_row.tgisinternal
  AND (pg_get_triggerdef(trigger_row.oid, true) ILIKE '%users%'
    OR pg_get_functiondef(proc.oid) ILIKE '%public.users%'
    OR pg_get_functiondef(proc.oid) ILIKE '%full_name%');

-- 9. Kiểm tra bảng liên quan, không truy vấn dữ liệu người dùng.
SELECT table_schema, table_name
FROM information_schema.tables
WHERE table_schema IN ('public', 'auth')
  AND table_name IN ('users', 'profiles', 'job_preferences')
ORDER BY table_schema, table_name;
