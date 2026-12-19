BEGIN;

-- ============================================================================
-- PHẦN 1: TẠO 11 BẢNG (3 TẦNG: ĐẦU VÀO -> PHÂN TÍCH/CHẤM ĐIỂM -> SKILL GAP)
-- ============================================================================

-- Bảng 7 (PA03): Lưu metadata tệp CV định dạng PDF người dùng tải lên Supabase Storage.
CREATE TABLE IF NOT EXISTS public.uploaded_cvs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    filename varchar(255) NOT NULL CHECK (filename ~ '[^[:space:]]'),
    storage_path text NOT NULL UNIQUE CHECK (storage_path ~ '[^[:space:]]'),
    file_size_bytes integer NOT NULL CHECK (file_size_bytes > 0),
    file_sha256 char(64) NOT NULL CHECK (file_sha256 ~ '^[0-9A-Fa-f]{64}$'),
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Bảng 8 (PA03): Lưu bản chụp cố định của CV tại thời điểm phân tích để bảo toàn lịch sử đối chiếu.
-- Cột source_cv_id được gắn FK tới public.cvs(id) ở Phần 2 khi Cụm 1 đã tồn tại;
-- không ràng buộc uploaded_cv_id NOT NULL theo source_type vì tệp gốc có thể bị xóa (ON DELETE SET NULL).
CREATE TABLE IF NOT EXISTS public.cv_snapshots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    source_type varchar(20) NOT NULL
        CHECK (source_type IN ('system_cv', 'uploaded_pdf')),
    source_cv_id uuid,
    uploaded_cv_id uuid REFERENCES public.uploaded_cvs(id) ON DELETE SET NULL,
    title varchar(255) NOT NULL CHECK (title ~ '[^[:space:]]'),
    specialization varchar(64),
    content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Bảng 9 (PA03): Lưu metadata tệp PDF hoặc ảnh mô tả công việc (JD) tải lên Supabase Storage.
CREATE TABLE IF NOT EXISTS public.uploaded_jds (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    file_type varchar(16) NOT NULL CHECK (file_type IN ('pdf', 'image')),
    mime_type varchar(100) NOT NULL CHECK (mime_type ~ '[^[:space:]]'),
    filename varchar(255) NOT NULL CHECK (filename ~ '[^[:space:]]'),
    storage_path text NOT NULL UNIQUE CHECK (storage_path ~ '[^[:space:]]'),
    file_size_bytes integer NOT NULL CHECK (file_size_bytes > 0),
    file_sha256 char(64) NOT NULL CHECK (file_sha256 ~ '^[0-9A-Fa-f]{64}$'),
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Bảng 10 (PA03): Lưu văn bản JD gốc để bóc tách yêu cầu và đối chiếu trích dẫn nguyên văn.
CREATE TABLE IF NOT EXISTS public.job_descriptions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    source_type varchar(16) NOT NULL CHECK (source_type IN ('text', 'pdf', 'image')),
    uploaded_jd_id uuid REFERENCES public.uploaded_jds(id) ON DELETE SET NULL,
    title varchar(500),
    company varchar(255),
    specialization varchar(64),
    raw_text text NOT NULL CHECK (raw_text ~ '[^[:space:]]'),
    text_sha256 char(64) NOT NULL CHECK (text_sha256 ~ '^[0-9A-Fa-f]{64}$'),
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Bảng 11 (PA03): Quản lý vòng đời phiên phân tích, trạng thái lệch chuyên môn (BR-JM-01) và cổng xác nhận (UC-JM-02).
CREATE TABLE IF NOT EXISTS public.matching_analyses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    cv_snapshot_id uuid NOT NULL REFERENCES public.cv_snapshots(id) ON DELETE RESTRICT,
    jd_id uuid NOT NULL REFERENCES public.job_descriptions(id) ON DELETE RESTRICT,
    alignment_status varchar(20) NOT NULL DEFAULT 'unknown'
        CHECK (alignment_status IN ('unknown', 'same', 'overlap', 'different')),
    alignment_explanation text,
    status varchar(30) NOT NULL DEFAULT 'extracting'
        CHECK (status IN (
            'extracting',
            'awaiting_confirmation',
            'incompatible_domain',
            'matching',
            'matched',
            'extraction_failed',
            'matching_failed'
        )),
    extraction_revision integer NOT NULL DEFAULT 1 CHECK (extraction_revision >= 1),
    confirmed_revision integer CHECK (confirmed_revision >= 1),
    confirmed_at timestamptz,
    kb_version varchar(32) NOT NULL CHECK (kb_version ~ '[^[:space:]]'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    -- Phiên bản đã xác nhận không vượt quá phiên bản trích xuất hiện tại và luôn đồng bộ với thời điểm xác nhận.
    CHECK (confirmed_revision IS NULL OR confirmed_revision <= extraction_revision),
    CHECK ((confirmed_revision IS NULL) = (confirmed_at IS NULL))
);

-- Bảng 12 (PA03): Kết quả chấm điểm 1-1 (thực thể yếu), chỉ tạo sau khi người dùng xác nhận dữ liệu (UC-JM-02).
CREATE TABLE IF NOT EXISTS public.matching_results (
    analysis_id uuid PRIMARY KEY REFERENCES public.matching_analyses(id) ON DELETE CASCADE,
    confirmed_input_hash char(64) NOT NULL CHECK (confirmed_input_hash ~ '^[0-9A-Fa-f]{64}$'),
    raw_score numeric(6,2) NOT NULL CHECK (raw_score BETWEEN 0 AND 100),
    final_score numeric(6,2) NOT NULL CHECK (final_score BETWEEN 0 AND 100),
    has_required_gap boolean NOT NULL DEFAULT false,
    classification varchar(10) NOT NULL CHECK (classification IN ('red', 'yellow', 'green')),
    overall_explanation text NOT NULL,
    scoring_version varchar(32) NOT NULL,
    scored_at timestamptz NOT NULL DEFAULT now(),
    -- Quy tắc BR-JM-06: khi còn thiếu yêu cầu bắt buộc thì điểm cuối cùng bị chặn trần tối đa 79.
    CHECK (NOT has_required_gap OR final_score <= 79)
);

-- Bảng 13 (PA03): Từng đơn vị yêu cầu tuyển dụng tách từ JD kèm mức độ quan trọng và phép toán nhóm (SINGLE / AND / OR).
CREATE TABLE IF NOT EXISTS public.matching_requirements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    analysis_id uuid NOT NULL REFERENCES public.matching_analyses(id) ON DELETE CASCADE,
    category varchar(30) NOT NULL
        CHECK (category IN (
            'technical_skill',
            'soft_skill',
            'experience',
            'project',
            'education',
            'foreign_language',
            'evidence_link',
            'other'
        )),
    display_label text NOT NULL CHECK (display_label ~ '[^[:space:]]'),
    logic_operator varchar(10) NOT NULL DEFAULT 'SINGLE'
        CHECK (logic_operator IN ('SINGLE', 'AND', 'OR')),
    importance varchar(20) NOT NULL
        CHECK (importance IN ('required', 'preferred', 'unspecified')),
    jd_section varchar(60),
    jd_quote text,
    jd_span_start integer,
    jd_span_end integer,
    user_edited boolean NOT NULL DEFAULT false,
    fulfillment numeric(3,2) CHECK (fulfillment IN (0.00, 0.25, 0.50, 1.00)),
    assessment_explanation text,
    sort_order integer NOT NULL DEFAULT 0,
    -- Vị trí ký tự trích dẫn trong JD phải đi theo cặp hợp lệ hoặc cùng NULL.
    CHECK (
        (jd_span_start IS NULL AND jd_span_end IS NULL)
        OR (jd_span_start >= 0 AND jd_span_end >= jd_span_start)
    )
);

-- Bảng 14 (PA03): Các điều kiện con bên trong mỗi yêu cầu JD gắn mã chuẩn KB (canonical_code) để đối chiếu và tra Qdrant.
CREATE TABLE IF NOT EXISTS public.requirement_conditions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    requirement_id uuid NOT NULL REFERENCES public.matching_requirements(id) ON DELETE CASCADE,
    feature_key varchar(80) NOT NULL,
    canonical_code varchar(100),
    condition_label text NOT NULL CHECK (condition_label ~ '[^[:space:]]'),
    target_value_text varchar(150),
    fulfillment numeric(3,2) CHECK (fulfillment IN (0.00, 0.25, 0.50, 1.00)),
    sort_order integer NOT NULL DEFAULT 0
);

-- Bảng 15 (PA03): Đoạn trích nguyên văn trong CV làm bằng chứng cho từng điều kiện con (FR-JM-14 / BR-JM-04).
CREATE TABLE IF NOT EXISTS public.cv_evidences (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    condition_id uuid NOT NULL REFERENCES public.requirement_conditions(id) ON DELETE CASCADE,
    cv_section varchar(40) NOT NULL,
    evidence_type varchar(30) NOT NULL
        CHECK (evidence_type IN ('keyword_only', 'practical_contribution', 'formal_credential')),
    cv_quote text NOT NULL,
    span_start integer,
    span_end integer,
    -- Vị trí ký tự trích dẫn trong CV phải đi theo cặp hợp lệ hoặc cùng NULL.
    CHECK (
        (span_start IS NULL AND span_end IS NULL)
        OR (span_start >= 0 AND span_end >= span_start)
    )
);

-- Bảng 16 (PA03): Gợi ý cải thiện trình bày CV hoặc lộ trình học tập cho từng yêu cầu chưa đạt mức 1.00.
CREATE TABLE IF NOT EXISTS public.skill_gap_recommendations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    requirement_item_id uuid NOT NULL UNIQUE
        REFERENCES public.matching_requirements(id) ON DELETE CASCADE,
    capability_status varchar(30) NOT NULL DEFAULT 'undetermined'
        CHECK (capability_status IN ('cv_presentation_gap', 'skill_deficit', 'undetermined')),
    profile_evidence_source varchar(40) NOT NULL DEFAULT 'none'
        CHECK (profile_evidence_source IN ('none', 'user_profile', 'user_achievement', 'both')),
    profile_evidence_note text,
    user_confirmed_context text,
    cv_presentation_advice text,
    learning_plan_advice text,
    generation_status varchar(20) NOT NULL DEFAULT 'pending'
        CHECK (generation_status IN ('pending', 'completed', 'failed')),
    error_message text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Bảng 17 (PA03): Danh sách liên kết tài liệu học tập chính thống truy xuất từ Qdrant Vector Database.
CREATE TABLE IF NOT EXISTS public.recommended_links (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    recommendation_id uuid NOT NULL
        REFERENCES public.skill_gap_recommendations(id) ON DELETE CASCADE,
    title varchar(300) NOT NULL,
    provider_name varchar(150) NOT NULL,
    url text NOT NULL CHECK (url ~* '^https?://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'),
    relevance_note text,
    display_order integer NOT NULL DEFAULT 0
);

-- ============================================================================
-- PHẦN 2: KHÓA NGOẠI ĐIỀU KIỆN SANG BẢNG public.cvs (CỤM 1 - CV BUILDER)
-- ============================================================================

-- Chỉ gắn FK cho cv_snapshots.source_cv_id khi bảng public.cvs đã tồn tại và chưa có constraint tương ứng.
DO $$
BEGIN
    IF to_regclass('public.cvs') IS NOT NULL
       AND NOT EXISTS (
           SELECT 1 FROM pg_constraint
           WHERE conname = 'fk_cv_snapshots_source_cv'
             AND conrelid = 'public.cv_snapshots'::regclass
       ) THEN
        ALTER TABLE public.cv_snapshots
            ADD CONSTRAINT fk_cv_snapshots_source_cv
            FOREIGN KEY (source_cv_id) REFERENCES public.cvs(id) ON DELETE SET NULL;
    END IF;
END
$$;

-- ============================================================================
-- PHẦN 3: TRIGGER TỰ ĐỘNG CẬP NHẬT CỘT updated_at
-- ============================================================================

-- Hàm dùng chung tự cập nhật updated_at mỗi khi bản ghi ở matching_analyses hoặc skill_gap_recommendations bị sửa.
CREATE OR REPLACE FUNCTION public.jm_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
END;
$$;

-- Gắn trigger BEFORE UPDATE cho matching_analyses (xóa và tạo lại để đảm bảo idempotent).
DROP TRIGGER IF EXISTS trg_jm_matching_analyses_updated_at ON public.matching_analyses;
CREATE TRIGGER trg_jm_matching_analyses_updated_at
BEFORE UPDATE ON public.matching_analyses
FOR EACH ROW EXECUTE FUNCTION public.jm_set_updated_at();

-- Gắn trigger BEFORE UPDATE cho skill_gap_recommendations (xóa và tạo lại để đảm bảo idempotent).
DROP TRIGGER IF EXISTS trg_jm_skill_gap_recs_updated_at ON public.skill_gap_recommendations;
CREATE TRIGGER trg_jm_skill_gap_recs_updated_at
BEFORE UPDATE ON public.skill_gap_recommendations
FOR EACH ROW EXECUTE FUNCTION public.jm_set_updated_at();

-- ============================================================================
-- PHẦN 4: INDEX BỔ SUNG PHỤC VỤ TRUY VẤN LỊCH SỬ, KẾT QUẢ VÀ RAG
-- ============================================================================

-- Danh sách tài nguyên đầu vào và lịch sử phiên đối chiếu mới nhất theo từng người dùng.
CREATE INDEX IF NOT EXISTS idx_uploaded_cvs_user_created
    ON public.uploaded_cvs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cv_snapshots_user_created
    ON public.cv_snapshots (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_uploaded_jds_user_created
    ON public.uploaded_jds (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_descriptions_user_created
    ON public.job_descriptions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_matching_analyses_user_created
    ON public.matching_analyses (user_id, created_at DESC);

-- Hỗ trợ kiểm tra ràng buộc ON DELETE RESTRICT trên matching_analyses khi xóa snapshot hoặc JD.
CREATE INDEX IF NOT EXISTS idx_matching_analyses_cv_snapshot
    ON public.matching_analyses (cv_snapshot_id);
CREATE INDEX IF NOT EXISTS idx_matching_analyses_jd
    ON public.matching_analyses (jd_id);

-- Tải trọn cây kết quả đối chiếu theo đúng thứ tự hiển thị và lọc nhanh mã kỹ năng cho Qdrant RAG.
CREATE INDEX IF NOT EXISTS idx_matching_requirements_analysis_order
    ON public.matching_requirements (analysis_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_requirement_conditions_req_order
    ON public.requirement_conditions (requirement_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_requirement_conditions_canonical
    ON public.requirement_conditions (canonical_code)
    WHERE canonical_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cv_evidences_condition
    ON public.cv_evidences (condition_id);
CREATE INDEX IF NOT EXISTS idx_recommended_links_rec_order
    ON public.recommended_links (recommendation_id, display_order);

-- ============================================================================
-- PHẦN 5: ROW LEVEL SECURITY (RLS) VÀ PHÂN QUYỀN TRUY CẬP
-- ============================================================================

-- Bật RLS trên toàn bộ 11 bảng Cụm 2 để bảo vệ dữ liệu theo từng tài khoản.
ALTER TABLE public.uploaded_cvs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cv_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.uploaded_jds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_descriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matching_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matching_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matching_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.requirement_conditions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cv_evidences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skill_gap_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recommended_links ENABLE ROW LEVEL SECURITY;

-- Chỉ gắn phân quyền role và policy Supabase khi tồn tại đủ role và hàm auth.uid()
-- nhằm bảo đảm script chạy an toàn trên cả Supabase Cloud lẫn PostgreSQL Local thuần.
DO $rls$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
       AND to_regprocedure('auth.uid()') IS NOT NULL THEN

        -- Trình khách (authenticated) chỉ có quyền SELECT dữ liệu của mình; NestJS dùng service_role để ghi.
        EXECUTE $q$
            REVOKE ALL ON TABLE
                public.uploaded_cvs, public.cv_snapshots,
                public.uploaded_jds, public.job_descriptions,
                public.matching_analyses, public.matching_results,
                public.matching_requirements, public.requirement_conditions,
                public.cv_evidences, public.skill_gap_recommendations,
                public.recommended_links
            FROM PUBLIC, anon, authenticated;

            GRANT SELECT ON TABLE
                public.uploaded_cvs, public.cv_snapshots,
                public.uploaded_jds, public.job_descriptions,
                public.matching_analyses, public.matching_results,
                public.matching_requirements, public.requirement_conditions,
                public.cv_evidences, public.skill_gap_recommendations,
                public.recommended_links
            TO authenticated;

            GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
                public.uploaded_cvs, public.cv_snapshots,
                public.uploaded_jds, public.job_descriptions,
                public.matching_analyses, public.matching_results,
                public.matching_requirements, public.requirement_conditions,
                public.cv_evidences, public.skill_gap_recommendations,
                public.recommended_links
            TO service_role;

            -- 5 bảng có cột user_id trực tiếp: chỉ cho phép đọc bản ghi thuộc chính tài khoản đang đăng nhập.
            DROP POLICY IF EXISTS jm_uploaded_cvs_select_own ON public.uploaded_cvs;
            CREATE POLICY jm_uploaded_cvs_select_own ON public.uploaded_cvs
                FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

            DROP POLICY IF EXISTS jm_cv_snapshots_select_own ON public.cv_snapshots;
            CREATE POLICY jm_cv_snapshots_select_own ON public.cv_snapshots
                FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

            DROP POLICY IF EXISTS jm_uploaded_jds_select_own ON public.uploaded_jds;
            CREATE POLICY jm_uploaded_jds_select_own ON public.uploaded_jds
                FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

            DROP POLICY IF EXISTS jm_job_descriptions_select_own ON public.job_descriptions;
            CREATE POLICY jm_job_descriptions_select_own ON public.job_descriptions
                FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

            DROP POLICY IF EXISTS jm_matching_analyses_select_own ON public.matching_analyses;
            CREATE POLICY jm_matching_analyses_select_own ON public.matching_analyses
                FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

            -- 6 bảng con: lần ngược khóa ngoại về matching_analyses để xác định chủ sở hữu.
            DROP POLICY IF EXISTS jm_matching_results_select_own ON public.matching_results;
            CREATE POLICY jm_matching_results_select_own ON public.matching_results
                FOR SELECT TO authenticated USING (
                    EXISTS (
                        SELECT 1 FROM public.matching_analyses AS a
                        WHERE a.id = matching_results.analysis_id
                          AND a.user_id = (SELECT auth.uid())
                    )
                );

            DROP POLICY IF EXISTS jm_matching_requirements_select_own ON public.matching_requirements;
            CREATE POLICY jm_matching_requirements_select_own ON public.matching_requirements
                FOR SELECT TO authenticated USING (
                    EXISTS (
                        SELECT 1 FROM public.matching_analyses AS a
                        WHERE a.id = matching_requirements.analysis_id
                          AND a.user_id = (SELECT auth.uid())
                    )
                );

            DROP POLICY IF EXISTS jm_requirement_conditions_select_own ON public.requirement_conditions;
            CREATE POLICY jm_requirement_conditions_select_own ON public.requirement_conditions
                FOR SELECT TO authenticated USING (
                    EXISTS (
                        SELECT 1
                        FROM public.matching_requirements AS r
                        JOIN public.matching_analyses AS a ON a.id = r.analysis_id
                        WHERE r.id = requirement_conditions.requirement_id
                          AND a.user_id = (SELECT auth.uid())
                    )
                );

            DROP POLICY IF EXISTS jm_cv_evidences_select_own ON public.cv_evidences;
            CREATE POLICY jm_cv_evidences_select_own ON public.cv_evidences
                FOR SELECT TO authenticated USING (
                    EXISTS (
                        SELECT 1
                        FROM public.requirement_conditions AS c
                        JOIN public.matching_requirements AS r ON r.id = c.requirement_id
                        JOIN public.matching_analyses AS a ON a.id = r.analysis_id
                        WHERE c.id = cv_evidences.condition_id
                          AND a.user_id = (SELECT auth.uid())
                    )
                );

            DROP POLICY IF EXISTS jm_skill_gap_recs_select_own ON public.skill_gap_recommendations;
            CREATE POLICY jm_skill_gap_recs_select_own ON public.skill_gap_recommendations
                FOR SELECT TO authenticated USING (
                    EXISTS (
                        SELECT 1
                        FROM public.matching_requirements AS r
                        JOIN public.matching_analyses AS a ON a.id = r.analysis_id
                        WHERE r.id = skill_gap_recommendations.requirement_item_id
                          AND a.user_id = (SELECT auth.uid())
                    )
                );

            DROP POLICY IF EXISTS jm_recommended_links_select_own ON public.recommended_links;
            CREATE POLICY jm_recommended_links_select_own ON public.recommended_links
                FOR SELECT TO authenticated USING (
                    EXISTS (
                        SELECT 1
                        FROM public.skill_gap_recommendations AS s
                        JOIN public.matching_requirements AS r ON r.id = s.requirement_item_id
                        JOIN public.matching_analyses AS a ON a.id = r.analysis_id
                        WHERE s.id = recommended_links.recommendation_id
                          AND a.user_id = (SELECT auth.uid())
                    )
                );
        $q$;
    END IF;
END
$rls$;

COMMIT;
