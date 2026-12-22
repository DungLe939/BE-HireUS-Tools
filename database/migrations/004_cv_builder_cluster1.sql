-- Migration review-only cho Cụm 1: CV Builder & SeekerBot (chưa áp dụng lên Supabase remote).
-- Phiên bản đã hardening (Pre-Migration Hardening cho Stage 9.3):
--   1. public.cv_templates: giữ 3 code ổn định; is_ats_friendly để NULL (chưa kiểm chứng ATS khi FE xuất PDF raster).
--   2. public.cvs + public.cv_documents: khóa toàn vẹn 1-đến-1 bằng trigger ràng buộc deferred (DEFERRABLE INITIALLY DEFERRED),
--      ràng buộc schema_version = 1, kiểm tra cấu trúc JSONB v1 và chặn ghi/xóa trực tiếp từ client (RPC-only writes).
--   3. public.user_achievements: chuẩn bị schema Stage 9.4 với item_type và personal_contribution cho phép NULL theo dữ liệu FE hiện tại.
--   4. Tách khóa ngoại liên cụm cv_snapshots.source_cv_id sang 005_cross_module_cv_fks_optional.sql.
-- Viết theo quy ước idempotent trong database/README.md để chạy an toàn trên cả Supabase Cloud và PostgreSQL Local.
-- Phụ thuộc: public.users đã được tạo từ 001_core_job_tracking_vmi_bank.sql (khuyến nghị chạy sau 003_user_profiles_auth_profile.sql).

BEGIN;

-- Kiểm tra preflight cấu trúc hiện có (không ỷ lại CREATE TABLE IF NOT EXISTS khi bảng đã tồn tại khác thiết kế).
DO $preflight$
DECLARE
    v_users_id_ok boolean;
    v_drift_count integer;
BEGIN
    IF to_regclass('public.users') IS NULL THEN
        RAISE EXCEPTION 'PREFLIGHT_FAILED: thiếu bảng public.users (cần chạy migration 001 trước).'
            USING ERRCODE = '42P01';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'id' AND udt_name = 'uuid'
    ) INTO v_users_id_ok;

    IF NOT v_users_id_ok THEN
        RAISE EXCEPTION 'PREFLIGHT_FAILED: cột public.users.id không đúng kiểu uuid.'
            USING ERRCODE = '42804';
    END IF;

    IF to_regclass('public.cv_templates') IS NOT NULL THEN
        SELECT count(*) INTO v_drift_count
        FROM (VALUES
            ('id', 'uuid', NULL::integer),
            ('code', 'varchar', 64),
            ('name', 'varchar', 150),
            ('layout_config', 'jsonb', NULL::integer),
            ('is_ats_friendly', 'bool', NULL::integer),
            ('is_active', 'bool', NULL::integer)
        ) AS expected(col_name, exp_udt, exp_len)
        WHERE NOT EXISTS (
            SELECT 1 FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.table_name = 'cv_templates'
              AND c.column_name = expected.col_name AND c.udt_name = expected.exp_udt
              AND (expected.exp_len IS NULL OR c.character_maximum_length = expected.exp_len)
        );
        IF v_drift_count > 0 THEN
            RAISE EXCEPTION 'PREFLIGHT_FAILED: bảng public.cv_templates đã tồn tại nhưng lệch cấu trúc (% cột).', v_drift_count
                USING ERRCODE = '42804';
        END IF;
    END IF;

    IF to_regclass('public.cvs') IS NOT NULL THEN
        SELECT count(*) INTO v_drift_count
        FROM (VALUES
            ('id', 'uuid', NULL::integer),
            ('user_id', 'uuid', NULL::integer),
            ('title', 'varchar', 255)
        ) AS expected(col_name, exp_udt, exp_len)
        WHERE NOT EXISTS (
            SELECT 1 FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.table_name = 'cvs'
              AND c.column_name = expected.col_name AND c.udt_name = expected.exp_udt
              AND (expected.exp_len IS NULL OR c.character_maximum_length = expected.exp_len)
        );
        IF v_drift_count > 0 THEN
            RAISE EXCEPTION 'PREFLIGHT_FAILED: bảng public.cvs đã tồn tại nhưng lệch cấu trúc (% cột).', v_drift_count
                USING ERRCODE = '42804';
        END IF;
    END IF;

    IF to_regclass('public.cv_documents') IS NOT NULL THEN
        SELECT count(*) INTO v_drift_count
        FROM (VALUES
            ('cv_id', 'uuid', NULL::integer),
            ('template_code', 'varchar', 64),
            ('schema_version', 'int4', NULL::integer),
            ('content', 'jsonb', NULL::integer),
            ('created_at', 'timestamptz', NULL::integer),
            ('updated_at', 'timestamptz', NULL::integer)
        ) AS expected(col_name, exp_udt, exp_len)
        WHERE NOT EXISTS (
            SELECT 1 FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.table_name = 'cv_documents'
              AND c.column_name = expected.col_name AND c.udt_name = expected.exp_udt
              AND (expected.exp_len IS NULL OR c.character_maximum_length = expected.exp_len)
        );
        IF v_drift_count > 0 THEN
            RAISE EXCEPTION 'PREFLIGHT_FAILED: bảng public.cv_documents đã tồn tại nhưng lệch cấu trúc (% cột).', v_drift_count
                USING ERRCODE = '42804';
        END IF;
    END IF;

    IF to_regclass('public.user_achievements') IS NOT NULL THEN
        SELECT count(*) INTO v_drift_count
        FROM (VALUES
            ('id', 'uuid', NULL::integer),
            ('user_id', 'uuid', NULL::integer),
            ('item_type', 'varchar', 20),
            ('source_type', 'varchar', 20),
            ('title', 'varchar', 255),
            ('description', 'text', NULL::integer),
            ('tech_stack', 'jsonb', NULL::integer),
            ('personal_contribution', 'text', NULL::integer),
            ('created_at', 'timestamptz', NULL::integer),
            ('updated_at', 'timestamptz', NULL::integer)
        ) AS expected(col_name, exp_udt, exp_len)
        WHERE NOT EXISTS (
            SELECT 1 FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.table_name = 'user_achievements'
              AND c.column_name = expected.col_name AND c.udt_name = expected.exp_udt
              AND (expected.exp_len IS NULL OR c.character_maximum_length = expected.exp_len)
        );
        IF v_drift_count > 0 THEN
            RAISE EXCEPTION 'PREFLIGHT_FAILED: bảng public.user_achievements đã tồn tại nhưng lệch cấu trúc (% cột).', v_drift_count
                USING ERRCODE = '42804';
        END IF;
    END IF;
END
$preflight$;

-- Bảng 3 (PA03): Danh mục mẫu trình bày CV; code ổn định khớp trực tiếp renderer ở Frontend.
-- Cột is_ats_friendly để NULL mặc định vì PA4 phát hiện PDF export hiện tại là ảnh raster chưa trích xuất được văn bản.
CREATE TABLE IF NOT EXISTS public.cv_templates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code varchar(64) NOT NULL UNIQUE
        CHECK (length(btrim(code)) > 0),
    name varchar(150) NOT NULL
        CHECK (length(btrim(name)) > 0),
    layout_config jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(layout_config) = 'object'),
    is_ats_friendly boolean DEFAULT NULL,
    is_active boolean NOT NULL DEFAULT true
);

-- Đồng bộ định nghĩa cột nếu bảng đã tồn tại từ bản nháp local cũ trước khi hardening.
ALTER TABLE public.cv_templates
    ALTER COLUMN is_ats_friendly DROP NOT NULL,
    ALTER COLUMN is_ats_friendly SET DEFAULT NULL;

-- Seed đúng ba mã mẫu đã đăng ký trong Frontend registry; không ghi đè thay đổi quản trị nếu đã có.
INSERT INTO public.cv_templates (code, name, is_ats_friendly, is_active) VALUES
    ('modern-clean', 'Modern Professional', NULL, true),
    ('engineering-project-focused', 'Engineering & Projects', NULL, true),
    ('harvard-classic', 'Classic Professional', NULL, true)
ON CONFLICT (code) DO NOTHING;

-- Hàm kiểm tra cấu trúc JSONB của CvDocumentV1 ở tầng PostgreSQL nhằm chống ghi dữ liệu sai contract qua RPC/SQL trực tiếp.
-- Đồng bộ hoàn toàn với CvDocumentDto (độ dài trường, tối đa 100 phần tử/mảng, chặn khóa thừa) và normalizeStoredCvDocument
-- (ID không chỉ là khoảng trắng, 1..128 ký tự, không trùng ID trong cùng một mảng; cho phép bỏ qua khóa achievements ở legacy JSON).
CREATE OR REPLACE FUNCTION public.is_valid_cv_document_v1(p_content jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_personal jsonb;
    v_item jsonb;
    v_key text;
    v_key_count integer;
    v_id text;
    v_seen_ids text[];
    v_len_edu integer;
    v_len_exp integer;
    v_len_proj integer;
    v_len_skill integer;
    v_len_link integer;
    v_len_ach integer := 0;
    v_pretty_spaces integer;
BEGIN
    IF p_content IS NULL OR pg_catalog.jsonb_typeof(p_content) <> 'object' THEN
        RETURN false;
    END IF;

    -- Chặn sớm payload quá lớn trước khi duyệt mảng; kiểm tra chính xác <= 200.000 bytes JSON gọn ở dưới.
    IF pg_catalog.octet_length(p_content::text) > 210000 THEN
        RETURN false;
    END IF;

    IF NOT (p_content ?& ARRAY['personalInfo', 'summary', 'education', 'experience', 'projects', 'skills', 'links']) THEN
        RETURN false;
    END IF;

    FOR v_key IN SELECT pg_catalog.jsonb_object_keys(p_content)
    LOOP
        IF v_key NOT IN ('personalInfo', 'summary', 'education', 'experience', 'projects', 'skills', 'links', 'achievements') THEN
            RETURN false;
        END IF;
    END LOOP;

    IF pg_catalog.jsonb_typeof(p_content->'summary') <> 'string'
       OR pg_catalog.length(p_content->>'summary') > 5000 THEN
        RETURN false;
    END IF;

    v_personal := p_content->'personalInfo';
    IF v_personal IS NULL OR pg_catalog.jsonb_typeof(v_personal) <> 'object' THEN
        RETURN false;
    END IF;

    SELECT pg_catalog.count(*) INTO v_key_count FROM pg_catalog.jsonb_object_keys(v_personal);
    IF v_key_count <> 5
       OR NOT (v_personal ?& ARRAY['fullName', 'headline', 'email', 'phone', 'location']) THEN
        RETURN false;
    END IF;

    IF pg_catalog.jsonb_typeof(v_personal->'fullName') <> 'string' OR pg_catalog.length(v_personal->>'fullName') > 150
       OR pg_catalog.jsonb_typeof(v_personal->'headline') <> 'string' OR pg_catalog.length(v_personal->>'headline') > 255
       OR pg_catalog.jsonb_typeof(v_personal->'email') <> 'string' OR pg_catalog.length(v_personal->>'email') > 320
       OR pg_catalog.jsonb_typeof(v_personal->'phone') <> 'string' OR pg_catalog.length(v_personal->>'phone') > 32
       OR pg_catalog.jsonb_typeof(v_personal->'location') <> 'string' OR pg_catalog.length(v_personal->>'location') > 255 THEN
        RETURN false;
    END IF;

    IF pg_catalog.jsonb_typeof(p_content->'education') <> 'array'
       OR pg_catalog.jsonb_typeof(p_content->'experience') <> 'array'
       OR pg_catalog.jsonb_typeof(p_content->'projects') <> 'array'
       OR pg_catalog.jsonb_typeof(p_content->'skills') <> 'array'
       OR pg_catalog.jsonb_typeof(p_content->'links') <> 'array' THEN
        RETURN false;
    END IF;

    v_len_edu := pg_catalog.jsonb_array_length(p_content->'education');
    v_len_exp := pg_catalog.jsonb_array_length(p_content->'experience');
    v_len_proj := pg_catalog.jsonb_array_length(p_content->'projects');
    v_len_skill := pg_catalog.jsonb_array_length(p_content->'skills');
    v_len_link := pg_catalog.jsonb_array_length(p_content->'links');

    IF v_len_edu > 100 OR v_len_exp > 100 OR v_len_proj > 100 OR v_len_skill > 100 OR v_len_link > 100 THEN
        RETURN false;
    END IF;

    IF p_content ? 'achievements' THEN
        IF pg_catalog.jsonb_typeof(p_content->'achievements') <> 'array' THEN
            RETURN false;
        END IF;
        v_len_ach := pg_catalog.jsonb_array_length(p_content->'achievements');
        IF v_len_ach > 100 THEN
            RETURN false;
        END IF;
    END IF;

    -- Khấu trừ đúng số byte khoảng trắng cấu trúc mà jsonb::text chèn sau ':' và ','
    -- để khớp giới hạn 200.000 bytes UTF-8 trên JSON.stringify gọn của Backend.
    v_pretty_spaces :=
        (CASE WHEN p_content ? 'achievements' THEN 15 ELSE 13 END) + 9
        + CASE WHEN v_len_edu > 0 THEN v_len_edu * 10 - 1 ELSE 0 END
        + CASE WHEN v_len_exp > 0 THEN v_len_exp * 10 - 1 ELSE 0 END
        + CASE WHEN v_len_proj > 0 THEN v_len_proj * 8 - 1 ELSE 0 END
        + CASE WHEN v_len_skill > 0 THEN v_len_skill * 4 - 1 ELSE 0 END
        + CASE WHEN v_len_link > 0 THEN v_len_link * 6 - 1 ELSE 0 END
        + CASE WHEN v_len_ach > 0 THEN v_len_ach * 6 - 1 ELSE 0 END;

    IF pg_catalog.octet_length(p_content::text) - v_pretty_spaces > 200000 THEN
        RETURN false;
    END IF;

    v_seen_ids := ARRAY[]::text[];
    FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_content->'education')
    LOOP
        IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
            RETURN false;
        END IF;
        SELECT pg_catalog.count(*) INTO v_key_count FROM pg_catalog.jsonb_object_keys(v_item);
        IF v_key_count <> 5 OR NOT (v_item ?& ARRAY['id', 'school', 'program', 'period', 'details']) THEN
            RETURN false;
        END IF;
        IF pg_catalog.jsonb_typeof(v_item->'id') <> 'string' THEN
            RETURN false;
        END IF;
        v_id := v_item->>'id';
        IF v_id !~ '[^[:space:]]' OR pg_catalog.length(v_id) > 128 OR v_id = ANY(v_seen_ids) THEN
            RETURN false;
        END IF;
        v_seen_ids := pg_catalog.array_append(v_seen_ids, v_id);
        IF pg_catalog.jsonb_typeof(v_item->'school') <> 'string' OR pg_catalog.length(v_item->>'school') > 255
           OR pg_catalog.jsonb_typeof(v_item->'program') <> 'string' OR pg_catalog.length(v_item->>'program') > 255
           OR pg_catalog.jsonb_typeof(v_item->'period') <> 'string' OR pg_catalog.length(v_item->>'period') > 120
           OR pg_catalog.jsonb_typeof(v_item->'details') <> 'string' OR pg_catalog.length(v_item->>'details') > 4000 THEN
            RETURN false;
        END IF;
    END LOOP;

    v_seen_ids := ARRAY[]::text[];
    FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_content->'experience')
    LOOP
        IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
            RETURN false;
        END IF;
        SELECT pg_catalog.count(*) INTO v_key_count FROM pg_catalog.jsonb_object_keys(v_item);
        IF v_key_count <> 5 OR NOT (v_item ?& ARRAY['id', 'organization', 'role', 'period', 'description']) THEN
            RETURN false;
        END IF;
        IF pg_catalog.jsonb_typeof(v_item->'id') <> 'string' THEN
            RETURN false;
        END IF;
        v_id := v_item->>'id';
        IF v_id !~ '[^[:space:]]' OR pg_catalog.length(v_id) > 128 OR v_id = ANY(v_seen_ids) THEN
            RETURN false;
        END IF;
        v_seen_ids := pg_catalog.array_append(v_seen_ids, v_id);
        IF pg_catalog.jsonb_typeof(v_item->'organization') <> 'string' OR pg_catalog.length(v_item->>'organization') > 255
           OR pg_catalog.jsonb_typeof(v_item->'role') <> 'string' OR pg_catalog.length(v_item->>'role') > 255
           OR pg_catalog.jsonb_typeof(v_item->'period') <> 'string' OR pg_catalog.length(v_item->>'period') > 120
           OR pg_catalog.jsonb_typeof(v_item->'description') <> 'string' OR pg_catalog.length(v_item->>'description') > 4000 THEN
            RETURN false;
        END IF;
    END LOOP;

    v_seen_ids := ARRAY[]::text[];
    FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_content->'projects')
    LOOP
        IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
            RETURN false;
        END IF;
        SELECT pg_catalog.count(*) INTO v_key_count FROM pg_catalog.jsonb_object_keys(v_item);
        IF v_key_count <> 4 OR NOT (v_item ?& ARRAY['id', 'name', 'technologies', 'description']) THEN
            RETURN false;
        END IF;
        IF pg_catalog.jsonb_typeof(v_item->'id') <> 'string' THEN
            RETURN false;
        END IF;
        v_id := v_item->>'id';
        IF v_id !~ '[^[:space:]]' OR pg_catalog.length(v_id) > 128 OR v_id = ANY(v_seen_ids) THEN
            RETURN false;
        END IF;
        v_seen_ids := pg_catalog.array_append(v_seen_ids, v_id);
        IF pg_catalog.jsonb_typeof(v_item->'name') <> 'string' OR pg_catalog.length(v_item->>'name') > 255
           OR pg_catalog.jsonb_typeof(v_item->'technologies') <> 'string' OR pg_catalog.length(v_item->>'technologies') > 500
           OR pg_catalog.jsonb_typeof(v_item->'description') <> 'string' OR pg_catalog.length(v_item->>'description') > 4000 THEN
            RETURN false;
        END IF;
    END LOOP;

    v_seen_ids := ARRAY[]::text[];
    FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_content->'skills')
    LOOP
        IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
            RETURN false;
        END IF;
        SELECT pg_catalog.count(*) INTO v_key_count FROM pg_catalog.jsonb_object_keys(v_item);
        IF v_key_count <> 2 OR NOT (v_item ?& ARRAY['id', 'name']) THEN
            RETURN false;
        END IF;
        IF pg_catalog.jsonb_typeof(v_item->'id') <> 'string' THEN
            RETURN false;
        END IF;
        v_id := v_item->>'id';
        IF v_id !~ '[^[:space:]]' OR pg_catalog.length(v_id) > 128 OR v_id = ANY(v_seen_ids) THEN
            RETURN false;
        END IF;
        v_seen_ids := pg_catalog.array_append(v_seen_ids, v_id);
        IF pg_catalog.jsonb_typeof(v_item->'name') <> 'string' OR pg_catalog.length(v_item->>'name') > 150 THEN
            RETURN false;
        END IF;
    END LOOP;

    v_seen_ids := ARRAY[]::text[];
    FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_content->'links')
    LOOP
        IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
            RETURN false;
        END IF;
        SELECT pg_catalog.count(*) INTO v_key_count FROM pg_catalog.jsonb_object_keys(v_item);
        IF v_key_count <> 3 OR NOT (v_item ?& ARRAY['id', 'label', 'url']) THEN
            RETURN false;
        END IF;
        IF pg_catalog.jsonb_typeof(v_item->'id') <> 'string' THEN
            RETURN false;
        END IF;
        v_id := v_item->>'id';
        IF v_id !~ '[^[:space:]]' OR pg_catalog.length(v_id) > 128 OR v_id = ANY(v_seen_ids) THEN
            RETURN false;
        END IF;
        v_seen_ids := pg_catalog.array_append(v_seen_ids, v_id);
        IF pg_catalog.jsonb_typeof(v_item->'label') <> 'string' OR pg_catalog.length(v_item->>'label') > 150
           OR pg_catalog.jsonb_typeof(v_item->'url') <> 'string' OR pg_catalog.length(v_item->>'url') > 2048 THEN
            RETURN false;
        END IF;
    END LOOP;

    IF p_content ? 'achievements' THEN
        IF pg_catalog.jsonb_typeof(p_content->'achievements') <> 'array'
           OR pg_catalog.jsonb_array_length(p_content->'achievements') > 100 THEN
            RETURN false;
        END IF;

        v_seen_ids := ARRAY[]::text[];
        FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_content->'achievements')
        LOOP
            IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
                RETURN false;
            END IF;
            SELECT pg_catalog.count(*) INTO v_key_count FROM pg_catalog.jsonb_object_keys(v_item);
            IF v_key_count <> 3 OR NOT (v_item ?& ARRAY['id', 'title', 'description']) THEN
                RETURN false;
            END IF;
            IF pg_catalog.jsonb_typeof(v_item->'id') <> 'string' THEN
                RETURN false;
            END IF;
            v_id := v_item->>'id';
            IF v_id !~ '[^[:space:]]' OR pg_catalog.length(v_id) > 128 OR v_id = ANY(v_seen_ids) THEN
                RETURN false;
            END IF;
            v_seen_ids := pg_catalog.array_append(v_seen_ids, v_id);
            IF pg_catalog.jsonb_typeof(v_item->'title') <> 'string' OR pg_catalog.length(v_item->>'title') > 255
               OR pg_catalog.jsonb_typeof(v_item->'description') <> 'string' OR pg_catalog.length(v_item->>'description') > 4000 THEN
                RETURN false;
            END IF;
        END LOOP;
    END IF;

    RETURN true;
END;
$$;

-- Bảng 4 (PA03): Metadata danh sách CV theo chủ sở hữu; draft chưa lưu ở FE không tạo hàng ở đây.
CREATE TABLE IF NOT EXISTS public.cvs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    title varchar(255) NOT NULL
        CHECK (title ~ '[^[:space:]]')
);

-- Bảng 5 (PA03): Bản CV hiện hành; mỗi CV đã lưu phải có đúng một document hợp lệ (kể cả Empty CV).
-- FK RESTRICT trên template_code ngăn xóa hoặc đổi mã mẫu đang được CV cũ sử dụng.
-- schema_version khóa bằng 1 cho tới khi Backend hỗ trợ migration lên phiên bản mới hơn.
CREATE TABLE IF NOT EXISTS public.cv_documents (
    cv_id uuid PRIMARY KEY REFERENCES public.cvs(id) ON DELETE CASCADE,
    template_code varchar(64) NOT NULL
        REFERENCES public.cv_templates(code) ON UPDATE RESTRICT ON DELETE RESTRICT
        CHECK (length(btrim(template_code)) > 0),
    schema_version integer NOT NULL DEFAULT 1
        CONSTRAINT cv_documents_schema_version_v1 CHECK (schema_version = 1),
    content jsonb NOT NULL
        CONSTRAINT cv_documents_content_v1 CHECK (public.is_valid_cv_document_v1(content)),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Bảng 6 (PA03): Ngân hàng dự án và thành tựu cá nhân dùng lại độc lập cho nhiều CV (Stage 9.4).
-- LƯU Ý CẦN NHÓM DUYỆT TRƯỚC KHI ÁP DỤNG:
--   - item_type để NULL mặc định vì Frontend Achievement Library hiện chỉ thu thập title và description.
--   - PA03 Table 6 từng ghi personal_contribution NOT NULL; giữ NULL ở đây để tránh sinh đóng góp cá nhân giả.
CREATE TABLE IF NOT EXISTS public.user_achievements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    item_type varchar(20)
        CHECK (item_type IS NULL OR item_type IN ('project', 'experience', 'award', 'certification', 'activity')),
    source_type varchar(20) NOT NULL DEFAULT 'manual'
        CHECK (source_type IN ('manual', 'github')),
    github_repo_url text
        CHECK (github_repo_url IS NULL OR github_repo_url ~* '^https?://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'),
    repo_description_raw text,
    title varchar(255) NOT NULL
        CHECK (title ~ '[^[:space:]]'),
    description text NOT NULL DEFAULT '',
    role varchar(150),
    tech_stack jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(tech_stack) = 'array'),
    personal_contribution text,
    start_date date,
    end_date date,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_achievements_date_order
        CHECK (start_date IS NULL OR end_date IS NULL OR end_date >= start_date)
);

-- Đồng bộ định nghĩa nếu user_achievements đã tồn tại từ bản nháp local cũ.
ALTER TABLE public.user_achievements
    ALTER COLUMN item_type DROP NOT NULL,
    ALTER COLUMN item_type DROP DEFAULT;

-- Hàm trigger dùng chung bảo vệ created_at bất biến và tự động cập nhật updated_at.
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

-- Trigger bảo vệ template active khi tạo/đổi mẫu và bảo đảm updated_at tăng đơn điệu theo microsecond.
-- Đồng thời giữ created_at bất biến trước mọi đường UPDATE (kể cả service_role).
CREATE OR REPLACE FUNCTION public.cv_documents_guard_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_template_active boolean;
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT t.is_active
        INTO v_template_active
        FROM public.cv_templates AS t
        WHERE t.code = NEW.template_code;

        IF NOT FOUND OR v_template_active IS NOT TRUE THEN
            RAISE EXCEPTION 'INVALID_TEMPLATE' USING ERRCODE = '22023';
        END IF;

        NEW.created_at := pg_catalog.clock_timestamp();
        NEW.updated_at := NEW.created_at;
        RETURN NEW;
    END IF;

    -- Khi UPDATE: giữ nguyên template cũ (kể cả khi template đó đã inactive) nếu người dùng không đổi mẫu;
    -- chỉ từ chối nếu cố tình chuyển sang một template không tồn tại hoặc inactive.
    IF NEW.template_code IS DISTINCT FROM OLD.template_code THEN
        SELECT t.is_active
        INTO v_template_active
        FROM public.cv_templates AS t
        WHERE t.code = NEW.template_code;

        IF NOT FOUND OR v_template_active IS NOT TRUE THEN
            RAISE EXCEPTION 'INVALID_TEMPLATE' USING ERRCODE = '22023';
        END IF;
    END IF;

    NEW.created_at := OLD.created_at;
    NEW.updated_at := GREATEST(pg_catalog.clock_timestamp(), OLD.updated_at + interval '1 microsecond');
    RETURN NEW;
END;
$$;

-- Trigger ràng buộc deferred bảo đảm mỗi hàng cvs khi commit phải có đúng một hàng cv_documents tương ứng.
CREATE OR REPLACE FUNCTION public.cv_enforce_document_on_parent_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.cvs AS c WHERE c.id = NEW.id)
       AND NOT EXISTS (SELECT 1 FROM public.cv_documents AS d WHERE d.cv_id = NEW.id) THEN
        RAISE EXCEPTION 'CV_DOCUMENT_REQUIRED' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;

-- Trigger ràng buộc deferred chặn xóa riêng cv_documents trong khi bản ghi cvs cha vẫn còn sau khi kết thúc transaction.
-- Khi xóa từ public.cvs (ON DELETE CASCADE), hàng cha cũng đã biến mất ở thời điểm commit nên thao tác xóa hợp lệ.
CREATE OR REPLACE FUNCTION public.cv_prevent_orphan_parent_on_doc_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.cvs AS c WHERE c.id = OLD.cv_id)
       AND NOT EXISTS (SELECT 1 FROM public.cv_documents AS d WHERE d.cv_id = OLD.cv_id) THEN
        RAISE EXCEPTION 'CV_DOCUMENT_ORPHAN_FORBIDDEN' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.cv_documents_guard_write() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cv_enforce_document_on_parent_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cv_prevent_orphan_parent_on_doc_delete() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_user_achievements_updated_at ON public.user_achievements;
CREATE TRIGGER trg_user_achievements_updated_at
BEFORE UPDATE ON public.user_achievements
FOR EACH ROW EXECUTE FUNCTION public.cv_set_updated_at();

DROP TRIGGER IF EXISTS trg_cv_documents_guard_write ON public.cv_documents;
CREATE TRIGGER trg_cv_documents_guard_write
BEFORE INSERT OR UPDATE ON public.cv_documents
FOR EACH ROW EXECUTE FUNCTION public.cv_documents_guard_write();

DROP TRIGGER IF EXISTS trg_cvs_require_document ON public.cvs;
CREATE CONSTRAINT TRIGGER trg_cvs_require_document
AFTER INSERT ON public.cvs
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.cv_enforce_document_on_parent_insert();

DROP TRIGGER IF EXISTS trg_cv_documents_prevent_orphan_parent ON public.cv_documents;
CREATE CONSTRAINT TRIGGER trg_cv_documents_prevent_orphan_parent
AFTER DELETE ON public.cv_documents
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.cv_prevent_orphan_parent_on_doc_delete();

-- Index tối ưu danh sách CV và thư viện thành tựu theo chủ sở hữu.
CREATE INDEX IF NOT EXISTS idx_cvs_user_id ON public.cvs(user_id);
CREATE INDEX IF NOT EXISTS idx_user_achievements_user_id ON public.user_achievements(user_id);

-- Bật RLS trên toàn bộ bốn bảng Cụm 1 để bảo vệ ownership ở tầng PostgreSQL.
ALTER TABLE public.cv_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cvs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cv_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_achievements ENABLE ROW LEVEL SECURITY;

-- Khối phân quyền, policy RLS và RPC nguyên tử chỉ chạy khi có đủ role Supabase và auth.uid().
DO $rls$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
       AND to_regprocedure('auth.uid()') IS NOT NULL THEN

        EXECUTE $q$
            REVOKE ALL ON TABLE
                public.cv_templates, public.cvs, public.cv_documents, public.user_achievements
            FROM PUBLIC, anon, authenticated;

            -- Hardening Stage 9.3:
            --   - cv_templates: authenticated chỉ được SELECT.
            --   - cvs và cv_documents: authenticated CHỈ được SELECT; mọi INSERT/UPDATE/DELETE bắt buộc đi qua 3 RPC nguyên tử
            --     để ngăn client PostgREST ghi tắt làm lệch revision, bỏ qua template active hoặc tạo cvs thiếu cv_documents.
            --   - user_achievements: chuẩn bị phân quyền theo cột cho Stage 9.4 (loại trừ created_at/updated_at).
            GRANT SELECT ON TABLE public.cv_templates, public.cvs, public.cv_documents, public.user_achievements TO authenticated;
            GRANT INSERT (
                id, user_id, item_type, source_type, github_repo_url, repo_description_raw,
                title, description, role, tech_stack, personal_contribution, start_date, end_date
            ) ON TABLE public.user_achievements TO authenticated;
            GRANT UPDATE (
                item_type, source_type, github_repo_url, repo_description_raw,
                title, description, role, tech_stack, personal_contribution, start_date, end_date
            ) ON TABLE public.user_achievements TO authenticated;
            GRANT DELETE ON TABLE public.user_achievements TO authenticated;

            GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
                public.cv_templates, public.cvs, public.cv_documents, public.user_achievements
            TO service_role;

            REVOKE ALL ON FUNCTION public.cv_documents_guard_write() FROM PUBLIC, anon, authenticated, service_role;
            REVOKE ALL ON FUNCTION public.cv_enforce_document_on_parent_insert() FROM PUBLIC, anon, authenticated, service_role;
            REVOKE ALL ON FUNCTION public.cv_prevent_orphan_parent_on_doc_delete() FROM PUBLIC, anon, authenticated, service_role;

            DROP POLICY IF EXISTS cv_templates_select_authenticated ON public.cv_templates;
            CREATE POLICY cv_templates_select_authenticated ON public.cv_templates
                FOR SELECT TO authenticated USING (true);

            DROP POLICY IF EXISTS cvs_select_own ON public.cvs;
            CREATE POLICY cvs_select_own ON public.cvs
                FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
            DROP POLICY IF EXISTS cvs_insert_own ON public.cvs;
            DROP POLICY IF EXISTS cvs_update_own ON public.cvs;
            DROP POLICY IF EXISTS cvs_delete_own ON public.cvs;

            -- Quyền đọc cv_documents đi qua bảng cha cvs.user_id, không lặp user_id dư thừa.
            DROP POLICY IF EXISTS cv_documents_select_own ON public.cv_documents;
            CREATE POLICY cv_documents_select_own ON public.cv_documents
                FOR SELECT TO authenticated
                USING (EXISTS (
                    SELECT 1 FROM public.cvs AS c
                    WHERE c.id = cv_documents.cv_id AND c.user_id = (SELECT auth.uid())
                ));
            DROP POLICY IF EXISTS cv_documents_insert_own ON public.cv_documents;
            DROP POLICY IF EXISTS cv_documents_update_own ON public.cv_documents;
            DROP POLICY IF EXISTS cv_documents_delete_own ON public.cv_documents;

            DROP POLICY IF EXISTS user_achievements_select_own ON public.user_achievements;
            CREATE POLICY user_achievements_select_own ON public.user_achievements
                FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
            DROP POLICY IF EXISTS user_achievements_insert_own ON public.user_achievements;
            CREATE POLICY user_achievements_insert_own ON public.user_achievements
                FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
            DROP POLICY IF EXISTS user_achievements_update_own ON public.user_achievements;
            CREATE POLICY user_achievements_update_own ON public.user_achievements
                FOR UPDATE TO authenticated
                USING (user_id = (SELECT auth.uid()))
                WITH CHECK (user_id = (SELECT auth.uid()));
            DROP POLICY IF EXISTS user_achievements_delete_own ON public.user_achievements;
            CREATE POLICY user_achievements_delete_own ON public.user_achievements
                FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));
        $q$;

        -- RPC tạo CV nguyên tử (RPC-only writes):
        -- Dùng SECURITY DEFINER kèm SET search_path = '' để vẫn thực thi khi đã thu hồi INSERT trực tiếp trên cvs/cv_documents.
        -- Bắt buộc kiểm tra auth.uid() IS NOT NULL, luôn gắn user_id = v_user_id (không nhận user_id từ caller),
        -- kiểm tra schema_version = 1, template active và cấu trúc JSONB v1 trước khi trả về dòng vừa tạo.
        EXECUTE $fn1$
            CREATE OR REPLACE FUNCTION public.create_cv_with_document(
                p_title varchar(255),
                p_template_code varchar(64),
                p_schema_version integer,
                p_content jsonb
            ) RETURNS TABLE (
                id uuid,
                title varchar(255),
                template_code varchar(64),
                schema_version integer,
                content jsonb,
                created_at timestamptz,
                updated_at timestamptz
            )
            LANGUAGE plpgsql
            SECURITY DEFINER
            SET search_path = ''
            AS $body$
            DECLARE
                v_user_id uuid := auth.uid();
                v_cv_id uuid := pg_catalog.gen_random_uuid();
                v_clean_title varchar(255);
                v_template_active boolean;
                v_created_at timestamptz;
                v_updated_at timestamptz;
            BEGIN
                IF v_user_id IS NULL THEN
                    RAISE EXCEPTION 'UNAUTHENTICATED' USING ERRCODE = '42501';
                END IF;
                IF p_title IS NULL OR p_title !~ '[^[:space:]]' THEN
                    RAISE EXCEPTION 'INVALID_CV_TITLE' USING ERRCODE = '22023';
                END IF;
                IF p_template_code IS NULL OR NOT (p_template_code ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$') THEN
                    RAISE EXCEPTION 'INVALID_TEMPLATE' USING ERRCODE = '22023';
                END IF;
                IF p_schema_version IS NULL OR p_schema_version <> 1
                   OR NOT public.is_valid_cv_document_v1(p_content) THEN
                    RAISE EXCEPTION 'INVALID_CV_DOCUMENT' USING ERRCODE = '22023';
                END IF;

                v_clean_title := pg_catalog.btrim(p_title)::varchar(255);

                SELECT t.is_active
                INTO v_template_active
                FROM public.cv_templates AS t
                WHERE t.code = p_template_code;

                IF NOT FOUND OR v_template_active IS NOT TRUE THEN
                    RAISE EXCEPTION 'INVALID_TEMPLATE' USING ERRCODE = '22023';
                END IF;

                INSERT INTO public.cvs (id, user_id, title)
                VALUES (v_cv_id, v_user_id, v_clean_title);

                INSERT INTO public.cv_documents (cv_id, template_code, schema_version, content)
                VALUES (v_cv_id, p_template_code, p_schema_version, p_content)
                RETURNING public.cv_documents.created_at, public.cv_documents.updated_at
                INTO v_created_at, v_updated_at;

                RETURN QUERY
                SELECT v_cv_id, v_clean_title, p_template_code, p_schema_version, p_content, v_created_at, v_updated_at;
            END;
            $body$;

            REVOKE ALL ON FUNCTION public.create_cv_with_document(varchar, varchar, integer, jsonb)
                FROM PUBLIC, anon, service_role;
            GRANT EXECUTE ON FUNCTION public.create_cv_with_document(varchar, varchar, integer, jsonb)
                TO authenticated;
        $fn1$;

        -- RPC cập nhật CV nguyên tử có kiểm soát phiên bản (optimistic concurrency) và kiểm tra ownership tường minh.
        -- Không dùng service_role bypass; chỉ authenticated sở hữu CV mới cập nhật được.
        -- Trả 0 dòng nếu CV không tồn tại hoặc thuộc user khác (404 CV_NOT_FOUND).
        -- Ném SQLSTATE P0001 kèm thông điệp CV_REVISION_CONFLICT nếu p_expected_updated_at không khớp (tránh dùng 40001 vì PostgREST coi 40001 là serialization failure và tự retry vô hạn).
        EXECUTE $fn2$
            CREATE OR REPLACE FUNCTION public.update_cv_with_document(
                p_cv_id uuid,
                p_expected_updated_at timestamptz,
                p_title varchar(255),
                p_template_code varchar(64),
                p_schema_version integer,
                p_content jsonb
            ) RETURNS TABLE (
                id uuid,
                title varchar(255),
                template_code varchar(64),
                schema_version integer,
                content jsonb,
                created_at timestamptz,
                updated_at timestamptz
            )
            LANGUAGE plpgsql
            SECURITY DEFINER
            SET search_path = ''
            AS $body$
            DECLARE
                v_user_id uuid := auth.uid();
                v_clean_title varchar(255);
                v_current_template varchar(64);
                v_current_created_at timestamptz;
                v_current_updated_at timestamptz;
                v_new_template_active boolean;
                v_next_updated_at timestamptz;
            BEGIN
                IF v_user_id IS NULL THEN
                    RAISE EXCEPTION 'UNAUTHENTICATED' USING ERRCODE = '42501';
                END IF;
                IF p_cv_id IS NULL OR p_expected_updated_at IS NULL THEN
                    RAISE EXCEPTION 'INVALID_CV_REVISION' USING ERRCODE = '22023';
                END IF;
                IF p_title IS NULL OR p_title !~ '[^[:space:]]' THEN
                    RAISE EXCEPTION 'INVALID_CV_TITLE' USING ERRCODE = '22023';
                END IF;
                IF p_template_code IS NULL OR pg_catalog.length(pg_catalog.btrim(p_template_code)) = 0 THEN
                    RAISE EXCEPTION 'INVALID_TEMPLATE' USING ERRCODE = '22023';
                END IF;
                IF p_schema_version IS NULL OR p_schema_version <> 1
                   OR NOT public.is_valid_cv_document_v1(p_content) THEN
                    RAISE EXCEPTION 'INVALID_CV_DOCUMENT' USING ERRCODE = '22023';
                END IF;

                v_clean_title := pg_catalog.btrim(p_title)::varchar(255);

                SELECT d.template_code, d.created_at, d.updated_at
                INTO v_current_template, v_current_created_at, v_current_updated_at
                FROM public.cvs AS c
                JOIN public.cv_documents AS d ON d.cv_id = c.id
                WHERE c.id = p_cv_id AND c.user_id = v_user_id
                FOR UPDATE OF c, d;

                IF NOT FOUND THEN
                    RETURN;
                END IF;

                IF v_current_updated_at <> p_expected_updated_at THEN
                    RAISE EXCEPTION 'CV_REVISION_CONFLICT' USING ERRCODE = 'P0001';
                END IF;

                IF p_template_code <> v_current_template THEN
                    IF NOT (p_template_code ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$') THEN
                        RAISE EXCEPTION 'INVALID_TEMPLATE' USING ERRCODE = '22023';
                    END IF;

                    SELECT t.is_active
                    INTO v_new_template_active
                    FROM public.cv_templates AS t
                    WHERE t.code = p_template_code;

                    IF NOT FOUND OR v_new_template_active IS NOT TRUE THEN
                        RAISE EXCEPTION 'INVALID_TEMPLATE' USING ERRCODE = '22023';
                    END IF;
                END IF;

                UPDATE public.cv_documents AS d
                SET template_code = p_template_code,
                    schema_version = p_schema_version,
                    content = p_content
                WHERE d.cv_id = p_cv_id
                RETURNING d.created_at, d.updated_at
                INTO v_current_created_at, v_next_updated_at;

                UPDATE public.cvs AS c
                SET title = v_clean_title
                WHERE c.id = p_cv_id AND c.user_id = v_user_id;

                RETURN QUERY
                SELECT p_cv_id, v_clean_title, p_template_code, p_schema_version, p_content, v_current_created_at, v_next_updated_at;
            END;
            $body$;

            REVOKE ALL ON FUNCTION public.update_cv_with_document(uuid, timestamptz, varchar, varchar, integer, jsonb)
                FROM PUBLIC, anon, service_role;
            GRANT EXECUTE ON FUNCTION public.update_cv_with_document(uuid, timestamptz, varchar, varchar, integer, jsonb)
                TO authenticated;
        $fn2$;

        -- RPC xóa CV sở hữu nguyên tử (cascade xuống cv_documents và ON DELETE SET NULL cho snapshot nếu đã nối FK).
        -- Trả true nếu đã xóa CV thuộc chính tài khoản gọi, trả false nếu không tồn tại hoặc thuộc user khác (404 CV_NOT_FOUND).
        EXECUTE $fn3$
            CREATE OR REPLACE FUNCTION public.delete_owned_cv(p_cv_id uuid)
            RETURNS boolean
            LANGUAGE plpgsql
            SECURITY DEFINER
            SET search_path = ''
            AS $body$
            DECLARE
                v_user_id uuid := auth.uid();
            BEGIN
                IF v_user_id IS NULL THEN
                    RAISE EXCEPTION 'UNAUTHENTICATED' USING ERRCODE = '42501';
                END IF;
                IF p_cv_id IS NULL THEN
                    RETURN false;
                END IF;

                DELETE FROM public.cvs AS c
                WHERE c.id = p_cv_id AND c.user_id = v_user_id;

                RETURN FOUND;
            END;
            $body$;

            REVOKE ALL ON FUNCTION public.delete_owned_cv(uuid)
                FROM PUBLIC, anon, service_role;
            GRANT EXECUTE ON FUNCTION public.delete_owned_cv(uuid)
                TO authenticated;
        $fn3$;
    END IF;
END
$rls$;

COMMIT;
