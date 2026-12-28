-- Migration tùy chọn (review-only, KHÔNG nằm trong điều kiện bắt buộc của Stage 9.2–9.3).
-- Phụ thuộc: 001_core_job_tracking_vmi_bank.sql, 002_job_matching_skill_gap.sql và 004_cv_builder_cluster1.sql.
-- Phạm vi: chỉ nối public.cv_snapshots.source_cv_id -> public.cvs(id) ON DELETE SET NULL để bảo toàn lịch sử Job Matching (FR-JM-26).
-- CẢNH BÁO THIẾT KẾ CẦN THỐNG NHẤT VỚI JOB MATCHING:
--   - FK một cột `source_cv_id -> cvs(id)` chỉ xác minh CV tồn tại và bảo đảm ON DELETE SET NULL khi xóa CV;
--     nó KHÔNG tự chặn các thao tác INSERT/UPDATE `cv_snapshots` trong tương lai tham chiếu `cvs.id` thuộc user khác.
--   - Cần thống nhất với thành viên phụ trách Job Matching cách khóa ownership snapshot tương lai (ví dụ kiểm tra ở service/RLS
--     khi tạo snapshot hoặc dùng FK ghép `(user_id, source_cv_id) -> cvs(user_id, id)` nếu phù hợp).
-- KHÔNG tự động sửa public.interview_sessions (Cụm 4 - Voice Mock Interview) khi chưa thống nhất với thành viên phụ trách.

BEGIN;

DO $$
DECLARE
    v_orphan_count bigint := 0;
    v_cross_owner_count bigint := 0;
BEGIN
    IF to_regclass('public.cv_snapshots') IS NULL OR to_regclass('public.cvs') IS NULL THEN
        RAISE NOTICE 'Bỏ qua fk_cv_snapshots_source_cv vì thiếu public.cv_snapshots hoặc public.cvs.';
        RETURN;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'fk_cv_snapshots_source_cv'
          AND conrelid = 'public.cv_snapshots'::regclass
    ) THEN
        RETURN;
    END IF;

    -- Kiểm tra preflight dữ liệu mồ côi trước khi thêm FK để tránh lỗi nửa chừng trên database đã có dữ liệu.
    SELECT count(*)
    INTO v_orphan_count
    FROM public.cv_snapshots AS s
    LEFT JOIN public.cvs AS c ON c.id = s.source_cv_id
    WHERE s.source_cv_id IS NOT NULL
      AND c.id IS NULL;

    IF v_orphan_count > 0 THEN
        RAISE EXCEPTION 'Phát hiện % bản ghi cv_snapshots có source_cv_id mồ côi; cần rà soát trước khi gắn FK.', v_orphan_count
            USING ERRCODE = '23503';
    END IF;

    -- Bảo đảm snapshot trỏ tới CV cùng chủ sở hữu nhằm giữ nhất quán ranh giới ownership liên cụm.
    SELECT count(*)
    INTO v_cross_owner_count
    FROM public.cv_snapshots AS s
    JOIN public.cvs AS c ON c.id = s.source_cv_id
    WHERE s.user_id <> c.user_id;

    IF v_cross_owner_count > 0 THEN
        RAISE EXCEPTION 'Phát hiện % bản ghi cv_snapshots lệch user_id so với cvs cha.', v_cross_owner_count
            USING ERRCODE = '23514';
    END IF;

    ALTER TABLE public.cv_snapshots
        ADD CONSTRAINT fk_cv_snapshots_source_cv
        FOREIGN KEY (source_cv_id) REFERENCES public.cvs(id) ON DELETE SET NULL;
END
$$;

COMMIT;
