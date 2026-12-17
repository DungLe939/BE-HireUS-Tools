-- Khởi tạo Job Tracking trong một project Supabase mới, với Supabase Auth có sẵn.
BEGIN;

-- Hồ sơ dùng cùng ID với tài khoản Supabase Auth.
CREATE TABLE IF NOT EXISTS public.users (
    id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name varchar(150),
    job_preferences jsonb CHECK (jsonb_typeof(job_preferences) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Mỗi URL chuẩn hóa xác định một nguồn tuyển dụng.
CREATE TABLE IF NOT EXISTS public.job_sources (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name varchar(255) NOT NULL,
    source varchar(20) NOT NULL,
    url text NOT NULL UNIQUE,
    access_status varchar(20) NOT NULL DEFAULT 'unknown'
        CHECK (access_status IN ('unknown', 'accessible', 'inaccessible'))
);

-- Bổ sung ITviec và kiểm tra tên miền của cả dữ liệu hiện có.
ALTER TABLE public.job_sources
    DROP CONSTRAINT IF EXISTS job_sources_source_check,
    ADD CONSTRAINT job_sources_source_check CHECK (source IN ('facebook', 'linkedin', 'TopCV', 'ITviec')),
    DROP CONSTRAINT IF EXISTS job_sources_platform_url_check,
    ADD CONSTRAINT job_sources_platform_url_check CHECK (
        url !~ '[[:space:][:cntrl:]]'
        AND CASE lower(source)
            WHEN 'facebook' THEN url ~* '^https?://([a-z0-9-]+\.)*(facebook\.com|fb\.com)([/?#]|$)'
            WHEN 'linkedin' THEN url ~* '^https?://([a-z0-9-]+\.)*linkedin\.com([/?#]|$)'
            WHEN 'topcv' THEN url ~* '^https?://([a-z0-9-]+\.)*topcv\.vn([/?#]|$)'
            WHEN 'itviec' THEN url ~* '^https?://([a-z0-9-]+\.)*itviec\.com([/?#]|$)'
            ELSE false
        END
    );

-- Lưu nội dung tin và yêu cầu ứng viên. Dùng URL gốc đã chuẩn hóa để đối chiếu khi upsert.
CREATE TABLE IF NOT EXISTS public.job_opportunities (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_id uuid NOT NULL REFERENCES public.job_sources(id) ON DELETE RESTRICT,
    url text NOT NULL UNIQUE CHECK (url ~ '[^[:space:]]'),
    title varchar(500),
    raw_content text NOT NULL,
    locations jsonb CHECK (jsonb_typeof(locations) = 'array'),
    requirements text,
    deadline_at timestamptz,
    published_at timestamptz,
    required_skills text[],
    min_experience_months integer CHECK (min_experience_months >= 0),
    education_requirement text
);

-- PostgREST tính trạng thái theo thời điểm truy vấn để tin tự hết hạn theo deadline.
CREATE OR REPLACE FUNCTION public.status(public.job_opportunities)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
    SELECT CASE
        WHEN statement_timestamp() < ($1).deadline_at THEN 'active'
        ELSE 'expired'
    END;
$$;

REVOKE EXECUTE ON FUNCTION public.status(public.job_opportunities) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.status(public.job_opportunities) TO authenticated, service_role;

-- Tạm dừng và tiếp tục theo dõi được thể hiện bằng trạng thái.
CREATE TABLE IF NOT EXISTS public.users_follow (
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    source_id uuid NOT NULL REFERENCES public.job_sources(id) ON DELETE RESTRICT,
    status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
    followed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, source_id)
);

-- Bản ghi lưu tin của từng người dùng; thời điểm lưu NULL khi bỏ lưu.
CREATE TABLE IF NOT EXISTS public.users_saved_posts (
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    job_id uuid NOT NULL REFERENCES public.job_opportunities(id) ON DELETE RESTRICT,
    saved_at timestamptz,
    PRIMARY KEY (user_id, job_id)
);

-- Mỗi người nhận có tối đa một thông báo cho mỗi tin.
CREATE TABLE IF NOT EXISTS public.notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    job_id uuid NOT NULL REFERENCES public.job_opportunities(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz,
    UNIQUE (user_id, job_id)
);

-- Lưu tên, đường dẫn nguồn câu hỏi và giấy phép nếu đã xác định.
CREATE TABLE IF NOT EXISTS public.interview_question_providers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    url text NOT NULL UNIQUE,
    license text
);

-- Mỗi câu hỏi thuộc một nguồn và có nội dung ở ít nhất một ngôn ngữ.
CREATE TABLE IF NOT EXISTS public.interview_questions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_id uuid NOT NULL REFERENCES public.interview_question_providers(id) ON DELETE RESTRICT,
    content_eng text,
    content_vie text,
    CHECK (coalesce(content_eng, '') ~ '[^[:space:]]'
        OR coalesce(content_vie, '') ~ '[^[:space:]]')
);

-- Bổ sung nhãn câu hỏi cho cả cơ sở dữ liệu mới và bản đã tạo trước đây.
ALTER TABLE public.interview_questions ADD COLUMN IF NOT EXISTS question_tag jsonb;

-- Hỗ trợ phân trang theo ngày đăng và các truy vấn theo quan hệ.
CREATE INDEX IF NOT EXISTS idx_job_opportunities_source_date
    ON public.job_opportunities (source_id, published_at DESC NULLS LAST, id DESC);
CREATE INDEX IF NOT EXISTS idx_users_follow_source_status ON public.users_follow (source_id, status);
CREATE INDEX IF NOT EXISTS idx_users_saved_posts_job ON public.users_saved_posts (job_id);
CREATE INDEX IF NOT EXISTS idx_users_saved_posts_saved ON public.users_saved_posts (user_id, saved_at DESC)
    WHERE saved_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_user_date ON public.notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_job ON public.notifications (job_id);
CREATE INDEX IF NOT EXISTS idx_interview_questions_source ON public.interview_questions (source_id);

-- Tạo hồ sơ khi tài khoản Auth được tạo và bổ sung các tài khoản đã có.
CREATE OR REPLACE FUNCTION public.jt_create_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.users (id) VALUES (NEW.id) ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.jt_create_user_profile() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_jt_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.jt_create_user_profile();

INSERT INTO public.users (id)
SELECT id FROM auth.users ON CONFLICT (id) DO NOTHING;

-- Trình khách chỉ có quyền đọc; backend dùng service_role để thực hiện thao tác ghi.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users_follow ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users_saved_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interview_question_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interview_questions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.users, public.job_sources, public.job_opportunities,
    public.users_follow, public.users_saved_posts, public.notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.users, public.job_sources, public.job_opportunities,
    public.users_follow, public.users_saved_posts, public.notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.users, public.job_sources, public.job_opportunities,
    public.users_follow, public.users_saved_posts, public.notifications TO service_role;

-- Kho câu hỏi được truy cập qua backend cho đến khi chốt quyền đọc trực tiếp.
REVOKE ALL ON TABLE public.interview_question_providers, public.interview_questions
    FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.interview_question_providers, public.interview_questions TO service_role;

-- Tài khoản chỉ đọc dữ liệu cá nhân của mình và danh mục nguồn.
DROP POLICY IF EXISTS jt_users_select_own ON public.users;
CREATE POLICY jt_users_select_own ON public.users FOR SELECT TO authenticated
    USING (id = (SELECT auth.uid()));
DROP POLICY IF EXISTS jt_sources_select ON public.job_sources;
CREATE POLICY jt_sources_select ON public.job_sources FOR SELECT TO authenticated
    USING (true);
DROP POLICY IF EXISTS jt_follow_select_own ON public.users_follow;
CREATE POLICY jt_follow_select_own ON public.users_follow FOR SELECT TO authenticated
    USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS jt_saved_select_own ON public.users_saved_posts;
CREATE POLICY jt_saved_select_own ON public.users_saved_posts FOR SELECT TO authenticated
    USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS jt_notifications_select_own ON public.notifications;
CREATE POLICY jt_notifications_select_own ON public.notifications FOR SELECT TO authenticated
    USING (user_id = (SELECT auth.uid()));

-- Quyền xem tin hiện có căn cứ từ tin đang lưu hoặc thông báo của chính tài khoản.
DROP POLICY IF EXISTS jt_jobs_select_known ON public.job_opportunities;
CREATE POLICY jt_jobs_select_known ON public.job_opportunities FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.users_saved_posts AS saved
            WHERE saved.job_id = job_opportunities.id
              AND saved.user_id = (SELECT auth.uid())
              AND saved.saved_at IS NOT NULL
        )
        OR EXISTS (
            SELECT 1 FROM public.notifications AS notice
            WHERE notice.job_id = job_opportunities.id
              AND notice.user_id = (SELECT auth.uid())
        )
    );

COMMIT;
