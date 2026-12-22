-- Migration 002: Khởi tạo 3 bảng lưu phiên phỏng vấn cụm 4 (Voice Mock Interview) theo PA03 Design Report.
-- Chạy nối tiếp sau 001_core_job_tracking_vmi_bank.sql (idempotent trên cả Supabase Cloud lẫn PostgreSQL Local).
BEGIN;

-- Bảng phiên phỏng vấn VMI (14 cột chuẩn 3NF theo sơ đồ PA03).
-- Lưu bản chụp CV tại thời điểm tạo phiên để lịch sử không đổi khi CV gốc thay đổi (FR-VMI-23).
CREATE TABLE IF NOT EXISTS public.interview_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    source_cv_id uuid,
    cv_snapshot jsonb CHECK (cv_snapshot IS NULL OR jsonb_typeof(cv_snapshot) = 'object'),
    position varchar(20) NOT NULL CHECK (position IN ('FRONTEND', 'BACKEND', 'FULLSTACK', 'MOBILE', 'AI_DATA')),
    level varchar(20) NOT NULL CHECK (level IN ('INTERN', 'FRESHER')),
    language varchar(5) NOT NULL CHECK (language IN ('vi', 'en')),
    target_question_count smallint NOT NULL DEFAULT 6 CHECK (target_question_count BETWEEN 5 AND 8),
    status varchar(20) NOT NULL DEFAULT 'SETUP'
        CHECK (status IN ('SETUP', 'IN_PROGRESS', 'ENDED', 'EVALUATED', 'REPORT_FAILED')),
    interview_plan jsonb CHECK (interview_plan IS NULL OR jsonb_typeof(interview_plan) = 'object'),
    pending_next_question boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    ended_at timestamptz
);

-- Bảng từng lượt hỏi đáp trong phiên (14 cột theo PA03, hỗ trợ 2 tầng bản chép Whisper/Qwen).
-- Khóa duy nhất ghép (session_id, turn_order) chặn nộp trùng thứ tự câu hỏi trong cùng phiên.
CREATE TABLE IF NOT EXISTS public.interview_turns (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL REFERENCES public.interview_sessions(id) ON DELETE CASCADE,
    turn_order smallint NOT NULL CHECK (turn_order >= 1),
    stage varchar(20) NOT NULL CHECK (stage IN ('OPENING', 'TECHNICAL', 'CLOSING')),
    question_id uuid NOT NULL,
    question_text text NOT NULL CHECK (question_text ~ '[^[:space:]]'),
    asked_at timestamptz,
    draft_answer_text text,
    final_answer_text text,
    audio_storage_path text,
    answered_at timestamptz,
    elapsed_seconds integer CHECK (elapsed_seconds IS NULL OR elapsed_seconds >= 0),
    timed_out boolean NOT NULL DEFAULT false,
    cv_based boolean NOT NULL DEFAULT false,
    UNIQUE (session_id, turn_order)
);

-- Bảng báo cáo đánh giá cuối phiên (12 cột theo PA03, quan hệ 1-1 với interview_sessions).
-- Không lưu cột disclaimer tĩnh trong DB; tầng API tự gắn thông báo tham khảo theo ngôn ngữ phiên.
CREATE TABLE IF NOT EXISTS public.interview_reports (
    session_id uuid PRIMARY KEY REFERENCES public.interview_sessions(id) ON DELETE CASCADE,
    technical_score numeric(5, 2) NOT NULL CHECK (technical_score >= 0 AND technical_score <= 100),
    problem_solving_score numeric(5, 2) NOT NULL CHECK (problem_solving_score >= 0 AND problem_solving_score <= 100),
    communication_score numeric(5, 2) NOT NULL CHECK (communication_score >= 0 AND communication_score <= 100),
    overall_score numeric(5, 2) NOT NULL CHECK (overall_score >= 0 AND overall_score <= 100),
    band varchar(10) NOT NULL CHECK (band IN ('RED', 'YELLOW', 'GREEN')),
    strengths jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(strengths) = 'array'),
    knowledge_gaps jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(knowledge_gaps) = 'array'),
    suggested_answers jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(suggested_answers) = 'array'),
    review_topics jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(review_topics) = 'array'),
    recommendation text NOT NULL CHECK (recommendation ~ '[^[:space:]]'),
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Chỉ mục phục vụ truy vấn lịch sử phiên mới nhất của người dùng và đọc lượt hỏi theo thứ tự.
CREATE INDEX IF NOT EXISTS idx_interview_sessions_user_created
    ON public.interview_sessions (user_id, created_at DESC, id ASC);
CREATE INDEX IF NOT EXISTS idx_interview_turns_session_order
    ON public.interview_turns (session_id, turn_order ASC);

-- Bật Row Level Security trên cả 3 bảng VMI.
ALTER TABLE public.interview_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interview_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interview_reports ENABLE ROW LEVEL SECURITY;

-- Chỉ gắn quyền role và chính sách auth.uid() khi chạy trên môi trường có schema auth và các role Supabase.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        REVOKE ALL ON TABLE public.interview_sessions, public.interview_turns, public.interview_reports
            FROM PUBLIC, anon, authenticated;
        GRANT SELECT ON TABLE public.interview_sessions, public.interview_turns, public.interview_reports
            TO authenticated;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.interview_sessions, public.interview_turns, public.interview_reports
            TO service_role;
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'auth')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        -- Chính sách đọc theo chủ sở hữu phiên (NFR-VMI-03).
        DROP POLICY IF EXISTS vmi_sessions_select_own ON public.interview_sessions;
        CREATE POLICY vmi_sessions_select_own ON public.interview_sessions FOR SELECT TO authenticated
            USING (user_id = (SELECT auth.uid()));

        DROP POLICY IF EXISTS vmi_turns_select_own ON public.interview_turns;
        CREATE POLICY vmi_turns_select_own ON public.interview_turns FOR SELECT TO authenticated
            USING (
                EXISTS (
                    SELECT 1 FROM public.interview_sessions AS s
                    WHERE s.id = interview_turns.session_id
                      AND s.user_id = (SELECT auth.uid())
                )
            );

        DROP POLICY IF EXISTS vmi_reports_select_own ON public.interview_reports;
        CREATE POLICY vmi_reports_select_own ON public.interview_reports FOR SELECT TO authenticated
            USING (
                EXISTS (
                    SELECT 1 FROM public.interview_sessions AS s
                    WHERE s.id = interview_reports.session_id
                      AND s.user_id = (SELECT auth.uid())
                )
            );
    END IF;
END $$;

COMMIT;
