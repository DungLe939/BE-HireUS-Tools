-- Migration 003: Gỡ ràng buộc trần điểm 79% trên public.matching_results cho công thức nhị phân 2.0.0.
-- Lý do nghiệp vụ (quyết định 18/12/2026):
--   1. Hệ thống chuyển sang chấm nhị phân Đạt (1) / Chưa đạt (0) đồng trọng số 1:1 và bỏ trần 79%,
--      nên một phiên vẫn có thể vừa có `has_required_gap = true` vừa đạt `final_score > 79`.
--   2. Giữ nguyên cột `has_required_gap` để báo trung thực khi còn tiêu chí bắt buộc chưa đạt,
--      đồng thời giữ nguyên CHECK `fulfillment IN (0.00, 0.25, 0.50, 1.00)` trên các bảng yêu cầu
--      để đọc tương thích ngược 100% các phiên cũ (công thức 1.0.0) đã lưu trong DB.
-- Tính idempotent: Dò trong pg_constraint và DROP CONSTRAINT IF EXISTS nên chạy lại nhiều lần không lỗi.

DO $$
DECLARE
    v_constraint_name text;
BEGIN
    -- Tìm mọi ràng buộc CHECK trên public.matching_results có kiểm tra đồng thời has_required_gap và ngưỡng 79.
    FOR v_constraint_name IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.matching_results'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%has_required_gap%'
          AND pg_get_constraintdef(oid) LIKE '%79%'
    LOOP
        -- Gỡ bỏ ràng buộc trần 79% theo tên định danh an toàn (%I).
        EXECUTE format(
            'ALTER TABLE public.matching_results DROP CONSTRAINT IF EXISTS %I',
            v_constraint_name
        );
    END LOOP;
END
$$;
