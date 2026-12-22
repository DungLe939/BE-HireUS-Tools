-- Bản vá review-only sau khi chạy 004 trên Supabase remote (KHÔNG chạy lại toàn bộ 004).
-- Mục đích:
--   1. Sửa SQLSTATE '40001' -> 'P0001' trong public.update_cv_with_document khi CV_REVISION_CONFLICT.
--      Lý do: PostgREST (hasql-transaction) tự động coi SQLSTATE 40001 (serialization_failure) là lỗi
--      tạm thời và retry vô hạn lần cho tới khi timeout (gây treo request PATCH trả 409).
--   2. Đồng bộ hàm public.is_valid_cv_document_v1 với bản hoàn thiện cuối (trừ v_pretty_spaces để khớp
--      giới hạn 200.000 bytes UTF-8 JSON gọn của Backend, thay cho mức 210.000 bytes thô trên remote).
-- Lưu ý: Chạy bằng tài khoản DB owner (postgres) trong Supabase SQL Editor để giữ routine_owner = postgres.

BEGIN;

-- Kiểm tra preflight bảo đảm các bảng Cụm 1 đã tồn tại từ migration 004 trước khi thay thế 2 hàm RPC/validation.
DO $preflight$
BEGIN
    IF to_regclass('public.cv_templates') IS NULL
       OR to_regclass('public.cvs') IS NULL
       OR to_regclass('public.cv_documents') IS NULL THEN
        RAISE EXCEPTION 'PREFLIGHT_FAILED: thiếu bảng Cụm 1 (cần áp dụng migration 004 trước bản vá 004b).'
            USING ERRCODE = '42P01';
    END IF;
END
$preflight$;

-- Cập nhật hàm kiểm tra cấu trúc JSONB của CvDocumentV1 khớp chính xác DTO/normalizer Backend
-- và giới hạn <= 200.000 bytes UTF-8 JSON gọn (sau khi khấu trừ khoảng trắng pretty-print của jsonb::text).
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

-- RPC cập nhật CV nguyên tử có kiểm soát phiên bản (optimistic concurrency) và kiểm tra ownership tường minh.
-- Giữ SECURITY DEFINER + SET search_path = '' để thực thi qua RPC-only writes của Cụm 1.
-- Ném SQLSTATE P0001 kèm thông điệp CV_REVISION_CONFLICT khi xung đột revision để PostgREST trả lỗi ngay, không retry vô hạn như 40001.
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
AS $$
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
$$;

REVOKE ALL ON FUNCTION public.update_cv_with_document(uuid, timestamptz, varchar, varchar, integer, jsonb)
    FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.update_cv_with_document(uuid, timestamptz, varchar, varchar, integer, jsonb)
    TO authenticated;

COMMIT;
