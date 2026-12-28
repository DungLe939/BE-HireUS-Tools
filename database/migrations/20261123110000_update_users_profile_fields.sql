-- Migration review-only theo snapshot schema do nhóm cung cấp; chưa được chạy remote.
-- Chỉ thêm phone và quyền UPDATE hai trường Profile, không tạo profiles hoặc sửa trigger.
BEGIN;

-- Dừng toàn transaction nếu schema, RLS, policy hoặc quyền hiện tại chưa khớp giả định an toàn.
DO $$
DECLARE
  v_users_oid oid := to_regclass('public.users')::oid;
  v_auth_users_oid oid := to_regclass('auth.users')::oid;
  v_profiles_oid oid := to_regclass('public.profiles')::oid;
  v_users_id_attnum smallint;
  v_auth_id_attnum smallint;
  v_rls_enabled boolean;
  v_full_name_type text;
  v_full_name_length integer;
  v_full_name_nullable boolean;
  v_phone_type text;
  v_phone_length integer;
  v_phone_nullable boolean;
BEGIN
  IF v_users_oid IS NULL THEN
    RAISE EXCEPTION 'Không tìm thấy public.users; dừng để đối chiếu schema trước khi tiếp tục.';
  END IF;

  IF v_profiles_oid IS NOT NULL THEN
    RAISE EXCEPTION 'public.profiles đã tồn tại; dừng để xác định nguồn Profile chính thức.';
  END IF;

  IF v_auth_users_oid IS NULL THEN
    RAISE EXCEPTION 'Không tìm thấy auth.users; không thể xác nhận quan hệ tài khoản.';
  END IF;

  SELECT attnum INTO v_users_id_attnum
  FROM pg_attribute
  WHERE attrelid = v_users_oid AND attname = 'id' AND NOT attisdropped;

  SELECT attnum INTO v_auth_id_attnum
  FROM pg_attribute
  WHERE attrelid = v_auth_users_oid AND attname = 'id' AND NOT attisdropped;

  IF v_users_id_attnum IS NULL OR v_auth_id_attnum IS NULL THEN
    RAISE EXCEPTION 'Thiếu cột id trên public.users hoặc auth.users.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users'
      AND column_name = 'id' AND data_type = 'uuid'
  ) THEN
    RAISE EXCEPTION 'public.users.id phải là UUID.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = v_users_oid AND contype = 'p'
      AND conkey = ARRAY[v_users_id_attnum]::smallint[]
  ) THEN
    RAISE EXCEPTION 'public.users.id không phải primary key đơn.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = v_users_oid AND confrelid = v_auth_users_oid
      AND contype = 'f' AND confdeltype = 'c'
      AND conkey = ARRAY[v_users_id_attnum]::smallint[]
      AND confkey = ARRAY[v_auth_id_attnum]::smallint[]
  ) THEN
    RAISE EXCEPTION 'public.users.id cần FK auth.users(id) ON DELETE CASCADE.';
  END IF;

  SELECT data_type, character_maximum_length, is_nullable = 'YES'
    INTO v_full_name_type, v_full_name_length, v_full_name_nullable
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'users'
    AND column_name = 'full_name';

  IF v_full_name_type IS NULL OR v_full_name_type NOT IN ('text', 'character varying')
     OR (v_full_name_length IS NOT NULL AND v_full_name_length < 150) THEN
    RAISE EXCEPTION 'public.users.full_name chưa tương thích với chuỗi tối đa 150 ký tự.';
  END IF;
  IF NOT COALESCE(v_full_name_nullable, false) THEN
    RAISE EXCEPTION 'public.users.full_name là NOT NULL nhưng contract Profile cho phép xóa bằng null; cần thống nhất trước.';
  END IF;

  SELECT data_type, character_maximum_length, is_nullable = 'YES'
    INTO v_phone_type, v_phone_length, v_phone_nullable
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'users'
    AND column_name = 'phone';

  IF v_phone_type IS NOT NULL AND v_phone_type NOT IN ('text', 'character varying') THEN
    RAISE EXCEPTION 'public.users.phone đã tồn tại nhưng kiểu dữ liệu không tương thích.';
  END IF;
  IF v_phone_length IS NOT NULL AND v_phone_length < 32 THEN
    RAISE EXCEPTION 'public.users.phone hiện có độ dài nhỏ hơn giới hạn API 32 ký tự.';
  END IF;
  IF v_phone_type IS NOT NULL AND NOT COALESCE(v_phone_nullable, false) THEN
    RAISE EXCEPTION 'public.users.phone là NOT NULL nhưng contract Profile cho phép xóa bằng null; cần thống nhất trước.';
  END IF;

  SELECT relrowsecurity INTO v_rls_enabled
  FROM pg_class WHERE oid = v_users_oid;
  IF NOT COALESCE(v_rls_enabled, false) THEN
    RAISE EXCEPTION 'RLS chưa bật trên public.users; cần review quyền trước khi tiếp tục.';
  END IF;

  IF NOT has_table_privilege('authenticated', v_users_oid, 'SELECT') THEN
    RAISE EXCEPTION 'Role authenticated chưa có quyền SELECT cần thiết trên public.users.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'users'
      AND policyname = 'users_read_own' AND cmd = 'SELECT'
      AND roles @> ARRAY['authenticated']::name[]
      AND qual ILIKE '%auth.uid%' AND qual ILIKE '%id%'
  ) THEN
    RAISE EXCEPTION 'Không tìm thấy users_read_own cho authenticated; giữ nguyên và review policy hiện có.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'users'
      AND cmd IN ('UPDATE', 'ALL')
      AND (roles @> ARRAY['authenticated']::name[]
        OR roles @> ARRAY['anon']::name[]
        OR roles @> ARRAY['public']::name[])
  ) THEN
    RAISE EXCEPTION 'Đã có UPDATE/ALL policy khác; cần rà các policy permissive trước khi áp dụng.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'users'
      AND grantee IN ('PUBLIC', 'anon', 'authenticated')
      AND privilege_type = 'UPDATE'
  ) THEN
    RAISE EXCEPTION 'Có table-level UPDATE grant; cần kiểm tra consumers rồi thu hẹp quyền trước khi áp dụng.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.column_privileges
    WHERE table_schema = 'public' AND table_name = 'users'
      AND privilege_type = 'UPDATE'
      AND (grantee IN ('PUBLIC', 'anon')
        OR (grantee = 'authenticated' AND column_name NOT IN ('full_name', 'phone')))
  ) THEN
    RAISE EXCEPTION 'Có column-level UPDATE ngoài các trường Profile; cần review quyền hiện tại.';
  END IF;
END;
$$;

-- Thêm phone dạng text khi chưa có; không sửa các cột hoặc trigger khác.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS phone TEXT;

-- Tạo policy own-row nếu chưa có; policy SELECT users_read_own được giữ nguyên.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'users'
      AND policyname = 'users_update_own'
  ) THEN
    EXECUTE 'CREATE POLICY users_update_own ON public.users
      FOR UPDATE TO authenticated
      USING ((SELECT auth.uid()) = id)
      WITH CHECK ((SELECT auth.uid()) = id)';
  END IF;
END;
$$;

-- Chỉ cấp quyền UPDATE hai cột Profile; id, role và các cột Job Tracking không được cấp thêm.
GRANT UPDATE (full_name, phone) ON TABLE public.users TO authenticated;

COMMIT;
