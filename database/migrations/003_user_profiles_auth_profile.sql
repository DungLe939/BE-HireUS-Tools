-- Migration review-only cho Stage 9.2 Auth/Profile (chưa áp dụng lên Supabase remote).
-- Phản ánh thiết kế đã được nhóm xác nhận trong PA03 (`Design_Report.md` Cụm 0):
--   - Họ tên giữ ở public.users.full_name (đã tồn tại từ migration 001).
--   - Số điện thoại (varchar(30) khớp PA03 Table 2) và hồ sơ mở rộng đặt tại public.user_profiles.
--   - Email đăng nhập lấy từ Supabase Auth claim; contact_email là email liên hệ riêng.
-- File lịch sử 20261123110000_update_users_profile_fields.sql được giữ nguyên để truy vết
-- và KHÔNG chạy tiếp (đã xác minh trên vnweiekdhponsnfwgurk.supabase.co rằng public.users chưa có cột phone).
-- Giữ nguyên bảng public.users, trigger trg_jt_auth_user_created trên auth.users và policy jt_users_select_own từ migration 001.

BEGIN;

-- Kiểm tra tương thích schema hiện có trước khi tạo bảng; tuyệt đối không ỷ lại CREATE TABLE IF NOT EXISTS.
DO $preflight$
DECLARE
    v_users_id_ok boolean;
    v_users_full_name_ok boolean;
    v_users_has_phone boolean;
    v_missing_or_drifted integer;
BEGIN
    IF to_regclass('public.users') IS NULL THEN
        RAISE EXCEPTION 'PREFLIGHT_FAILED: thiếu bảng public.users (cần chạy migration 001 trước).'
            USING ERRCODE = '42P01';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'id' AND udt_name = 'uuid'
    ) INTO v_users_id_ok;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'full_name'
          AND udt_name = 'varchar' AND character_maximum_length = 150 AND is_nullable = 'YES'
    ) INTO v_users_full_name_ok;

    IF NOT v_users_id_ok OR NOT v_users_full_name_ok THEN
        RAISE EXCEPTION 'PREFLIGHT_FAILED: cấu trúc public.users(id, full_name) khác với baseline 001.'
            USING ERRCODE = '42804';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'phone'
    ) INTO v_users_has_phone;

    IF v_users_has_phone THEN
        RAISE EXCEPTION 'PREFLIGHT_FAILED: public.users đã có cột phone từ migration cũ; cần rà backfill trước khi chạy 003.'
            USING ERRCODE = '42701';
    END IF;

    IF to_regclass('public.user_profiles') IS NOT NULL THEN
        SELECT count(*)
        INTO v_missing_or_drifted
        FROM (
            VALUES
                ('user_id', 'uuid', NULL::integer, 'NO'),
                ('contact_email', 'varchar', 255, 'YES'),
                ('phone', 'varchar', 30, 'YES'),
                ('skills', 'jsonb', NULL::integer, 'NO'),
                ('education', 'jsonb', NULL::integer, 'NO'),
                ('languages', 'jsonb', NULL::integer, 'NO'),
                ('created_at', 'timestamptz', NULL::integer, 'NO'),
                ('updated_at', 'timestamptz', NULL::integer, 'NO')
        ) AS expected(col_name, exp_udt, exp_len, exp_null)
        WHERE NOT EXISTS (
            SELECT 1
            FROM information_schema.columns AS c
            WHERE c.table_schema = 'public'
              AND c.table_name = 'user_profiles'
              AND c.column_name = expected.col_name
              AND c.udt_name = expected.exp_udt
              AND (expected.exp_len IS NULL OR c.character_maximum_length = expected.exp_len)
              AND c.is_nullable = expected.exp_null
        );

        IF v_missing_or_drifted > 0 THEN
            RAISE EXCEPTION 'PREFLIGHT_FAILED: bảng public.user_profiles đã tồn tại nhưng lệch kiểu/độ dài (% cột).' , v_missing_or_drifted
                USING ERRCODE = '42804';
        END IF;
    END IF;
END
$preflight$;

-- Tạo bảng hồ sơ mở rộng user_profiles theo PA03 (Cụm 0) với cơ chế idempotent.
-- Độ dài phone dùng varchar(30) đồng bộ chính xác với PA03 Design Report và UpdateProfileDto.
CREATE TABLE IF NOT EXISTS public.user_profiles (
    user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    contact_email varchar(255)
        CHECK (contact_email IS NULL OR length(btrim(contact_email)) > 0),
    phone varchar(30)
        CHECK (phone IS NULL OR length(btrim(phone)) > 0),
    location varchar(150),
    headline varchar(255),
    bio text,
    github_url text
        CHECK (github_url IS NULL OR github_url ~* '^https?://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'),
    linkedin_url text
        CHECK (linkedin_url IS NULL OR linkedin_url ~* '^https?://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'),
    portfolio_url text
        CHECK (portfolio_url IS NULL OR portfolio_url ~* '^https?://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'),
    skills jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(skills) = 'array'),
    education jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(education) = 'array'),
    languages jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(languages) = 'array'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Hàm dùng chung tự động cập nhật cột updated_at và giữ bất biến created_at khi UPDATE trên các bảng Cụm 0/1.
CREATE OR REPLACE FUNCTION public.cv_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        NEW.created_at := OLD.created_at;
    END IF;
    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
END;
$$;

-- Trigger bảo đảm user_profiles.updated_at luôn phản ánh lần sửa gần nhất.
DROP TRIGGER IF EXISTS trg_user_profiles_updated_at ON public.user_profiles;
CREATE TRIGGER trg_user_profiles_updated_at
BEFORE UPDATE ON public.user_profiles
FOR EACH ROW EXECUTE FUNCTION public.cv_set_updated_at();

-- Bật RLS trên bảng hồ sơ mở rộng để mọi truy vấn qua client user token đều bị kiểm soát theo owner.
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

-- Khối phân quyền, policy RLS và RPC nguyên tử chỉ chạy khi có đủ role Supabase và hàm auth.uid()
-- nhằm bảo đảm script chạy an toàn trên cả Supabase Cloud lẫn PostgreSQL Local thuần.
DO $rls$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
       AND to_regprocedure('auth.uid()') IS NOT NULL THEN

        -- Trên public.users: giữ policy SELECT jt_users_select_own của migration 001;
        -- chỉ bổ sung policy UPDATE own-row và cấp quyền UPDATE đúng cột full_name (không chạm id hay job_preferences).
        EXECUTE $q$
            DROP POLICY IF EXISTS users_update_own ON public.users;
            CREATE POLICY users_update_own ON public.users
                FOR UPDATE TO authenticated
                USING (id = (SELECT auth.uid()))
                WITH CHECK (id = (SELECT auth.uid()));

            GRANT UPDATE (full_name) ON TABLE public.users TO authenticated;

            -- Trên public.user_profiles: chủ sở hữu được SELECT toàn dòng, còn INSERT/UPDATE chỉ cấp theo cột nghiệp vụ;
            -- loại trừ created_at/updated_at để client không thể tự ghi đè dấu thời gian audit.
            REVOKE ALL ON TABLE public.user_profiles FROM PUBLIC, anon, authenticated;
            GRANT SELECT ON TABLE public.user_profiles TO authenticated;
            GRANT INSERT (
                user_id,
                contact_email,
                phone,
                location,
                headline,
                bio,
                github_url,
                linkedin_url,
                portfolio_url,
                skills,
                education,
                languages
            ) ON TABLE public.user_profiles TO authenticated;
            GRANT UPDATE (
                contact_email,
                phone,
                location,
                headline,
                bio,
                github_url,
                linkedin_url,
                portfolio_url,
                skills,
                education,
                languages
            ) ON TABLE public.user_profiles TO authenticated;
            GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.user_profiles TO service_role;

            DROP POLICY IF EXISTS user_profiles_select_own ON public.user_profiles;
            CREATE POLICY user_profiles_select_own ON public.user_profiles
                FOR SELECT TO authenticated
                USING (user_id = (SELECT auth.uid()));

            DROP POLICY IF EXISTS user_profiles_insert_own ON public.user_profiles;
            CREATE POLICY user_profiles_insert_own ON public.user_profiles
                FOR INSERT TO authenticated
                WITH CHECK (user_id = (SELECT auth.uid()));

            DROP POLICY IF EXISTS user_profiles_update_own ON public.user_profiles;
            CREATE POLICY user_profiles_update_own ON public.user_profiles
                FOR UPDATE TO authenticated
                USING (user_id = (SELECT auth.uid()))
                WITH CHECK (user_id = (SELECT auth.uid()));
        $q$;

        -- RPC nguyên tử cập nhật đồng thời public.users.full_name và public.user_profiles.phone trong một transaction.
        -- Dùng SECURITY INVOKER để giữ nguyên RLS theo access token của người dùng; không dùng service_role bypass.
        -- Nếu chưa có hàng public.users (trigger chưa chạy), trả về 0 dòng để Backend ánh xạ 404 PROFILE_NOT_FOUND.
        EXECUTE $fn$
            CREATE OR REPLACE FUNCTION public.update_own_profile(
                p_update_full_name boolean,
                p_full_name varchar(150),
                p_update_phone boolean,
                p_phone varchar(30)
            ) RETURNS TABLE (
                full_name varchar(150),
                phone varchar(30)
            )
            LANGUAGE plpgsql
            SECURITY INVOKER
            SET search_path = ''
            AS $body$
            DECLARE
                v_user_id uuid := auth.uid();
                v_full_name varchar(150);
                v_phone varchar(30);
            BEGIN
                IF v_user_id IS NULL THEN
                    RAISE EXCEPTION 'Cần đăng nhập để cập nhật hồ sơ' USING ERRCODE = '42501';
                END IF;

                IF NOT COALESCE(p_update_full_name, false) AND NOT COALESCE(p_update_phone, false) THEN
                    RAISE EXCEPTION 'Phải chỉ định ít nhất một trường cần cập nhật' USING ERRCODE = '22023';
                END IF;

                -- Khóa hàng users sở hữu để bảo đảm tính nhất quán và kiểm tra tồn tại tài khoản trước khi upsert profile.
                SELECT u.full_name
                INTO v_full_name
                FROM public.users AS u
                WHERE u.id = v_user_id
                FOR UPDATE;

                IF NOT FOUND THEN
                    RETURN;
                END IF;

                IF COALESCE(p_update_full_name, false) THEN
                    UPDATE public.users AS u
                    SET full_name = p_full_name
                    WHERE u.id = v_user_id
                    RETURNING u.full_name INTO v_full_name;
                END IF;

                IF COALESCE(p_update_phone, false) THEN
                    -- Chỉ ghi các cột đã cấp quyền cho authenticated; updated_at do trigger BEFORE UPDATE xử lý.
                    INSERT INTO public.user_profiles (user_id, phone)
                    VALUES (v_user_id, p_phone)
                    ON CONFLICT (user_id) DO UPDATE
                    SET phone = EXCLUDED.phone
                    RETURNING public.user_profiles.phone INTO v_phone;
                ELSE
                    SELECT up.phone
                    INTO v_phone
                    FROM public.user_profiles AS up
                    WHERE up.user_id = v_user_id;
                END IF;

                RETURN QUERY SELECT v_full_name, v_phone;
            END;
            $body$;

            REVOKE ALL ON FUNCTION public.update_own_profile(boolean, varchar, boolean, varchar)
                FROM PUBLIC, anon;
            GRANT EXECUTE ON FUNCTION public.update_own_profile(boolean, varchar, boolean, varchar)
                TO authenticated, service_role;
        $fn$;
    END IF;
END
$rls$;

COMMIT;
