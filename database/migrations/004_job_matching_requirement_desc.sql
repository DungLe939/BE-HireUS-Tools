BEGIN;

-- Bổ sung cột mô tả yêu cầu ngắn bằng tiếng Việt (dịch hoặc tóm tắt từ JD gốc)
-- cho bảng public.matching_requirements để hiển thị bên dưới tiêu đề thẻ yêu cầu.
ALTER TABLE public.matching_requirements
    ADD COLUMN IF NOT EXISTS requirement_description text;

COMMIT;
