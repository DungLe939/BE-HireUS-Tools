# Kế hoạch & Trạng thái triển khai — Voice Mock Interview (VMI)

- **Phạm vi:** Phân hệ **Voice Mock Interview (VMI)** qua `backend/` và `frontend/`.
- **Cập nhật lần cuối:** 22/12/2026
- **Nguồn đối chiếu chính:**
  - Yêu cầu & Use Case (`UC-VMI-01..05`, `FR-VMI-01..28`, `BR-VMI-01..05`, `NFR-VMI-01..04`): `documents/docs/PA02/Submission/Requirements_Analysis.md`
  - Thiết kế kiến trúc, sơ đồ AI & ERD 27 bảng: `documents/docs/PA03/Submission/Design_Report.md`
  - Hợp đồng API hiện hành (`v0.10.0`, 14 endpoint): `backend/contracts/vmi.openapi.yaml`
  - Quy chuẩn giao diện Frontend: `frontend/.agents/rules/ui_context.md`

---

## 1. Phần đã hoàn thành

### Nhóm A (P0 — Hoàn thành): Backend lõi, Supabase 3NF & Hậu xử lý Qwen3-ASR 1.7B
- [x] **Máy trạng thái & nghiệp vụ VMI:** `SETUP` → `IN_PROGRESS` → `ENDED` → `EVALUATED` / `REPORT_FAILED`, cổng `deviceReady`, vòng hỏi đáp bám CV ($\ge 40\%$ câu chuyên môn), kết thúc sớm, chấm điểm 50/30/20 trên điểm gốc chưa làm tròn, lịch sử phiên và 2 endpoint retry chịu lỗi `502`/`503`/`504`.
- [x] **Schema & xác thực Supabase:** Migration [002_vmi_sessions_turns_reports.sql](../../database/migrations/002_vmi_sessions_turns_reports.sql) (3 bảng `interview_sessions`, `interview_turns`, `interview_reports` — giữ đúng 27 bảng chuẩn PA03), `SupabaseVmiSessionRepository`, `SupabaseAuthGuard`, `SupabaseCvProvider`.
- [x] **Định tuyến STT 2 ngôn ngữ + Fine-tune IT (`Chocov1c/SilverLotus-ASR-v1.0`):**
  - Tiếng Việt (`vi`): `Chocov1c/SilverLotus-ASR-v1.0` (fine-tune v3 từ `Eliana-ASR-2.0-vi`, CTC Prefix Beam Search + 587 từ khóa IT không `<unk>`).
  - Tiếng Anh (`en`): `faster-whisper small` + Silero VAD.
  - Sau phiên: `QwenFinalSttProvider` (`Qwen3-ASR 1.7B`) tạo `finalAnswerText` chính xác trước khi Gemini chấm điểm, có fallback an toàn sang bản nháp nếu worker lỗi.
- [x] **Câu chuyển tiếp 2 tầng mượt mà (Giai đoạn 1 + Giai đoạn 2):**
  - **Giai đoạn 1 (0 lượt gọi TTS khi chạy):** 80 câu đệm WAV (40 VI + 40 EN, 8 nhóm: mở đầu `SESSION_WELCOME`, `OPENING_TO_TECH`, `TECH_NEXT`, `LONG_ANSWER_ACK`, `SHORT_ANSWER_ACK`, `TO_CLOSING`, `FINAL_WRAPUP`, `EARLY_FINISH_WRAPUP`) đã tổng hợp sẵn bằng VieNeu và lưu trên **Supabase Storage (`vmi-bridges`)**, phục vụ qua `GET /vmi/audio/bridges/:language/:bridgeId` kèm cache RAM/đĩa.
  - **Giai đoạn 2 (Câu nối ngữ cảnh):** `GeminiAiProvider.generateNextQuestion` sinh thêm `leadInText` ngắn ($\le 15$ từ) ghép đọc liền trước `questionText` qua VieNeu TTS nhưng tách riêng khỏi `questionText` khi chấm điểm.

### Nhóm B (P1 — Hoàn thành): Giao diện Frontend Next.js VMI (`frontend/`)
- [x] **Tích hợp AppShell & điều hướng trên `main`:** Đặt toàn bộ route VMI trong `src/app/(app)/vmi/`, kích hoạt thẻ **Luyện phỏng vấn** trên Dashboard và biểu tượng micro trên Icon Rail, dùng `serverAccessToken()` tại BFF proxy `/api/vmi/[...path]/route.ts`.
- [x] **Thiết lập & Lịch sử (`/vmi`) + Kiểm tra Micro & Loa (`/vmi/[sessionId]/mic-check`):** Tạo phiên, chọn CV, kiểm tra tín hiệu micro real-time trước khi mở phiên (`deviceReady: true`).
- [x] **Phòng phỏng vấn giọng nói tập trung (`/vmi/[sessionId]/room`):**
  - Giao diện sân khấu tối giản chuẩn `ui_context.md` (không webcam/mặt người): Quả cầu ánh sáng nhiệt HireUS phản ứng theo nhịp AI nói và biên độ giọng ứng viên, nút bật/tắt phụ đề, đồng hồ thời lượng và nút đỏ REC trung tâm để bắt đầu/dừng trả lời.
  - Đồng bộ phát TTS trước khi hiện văn bản câu hỏi, ẩn hoàn toàn bản nháp STT khỏi giao diện phỏng vấn, phát câu chào mở đầu (`SESSION_WELCOME`), câu nối theo thời lượng câu trả lời và câu kết thúc sớm (`EARLY_FINISH_WRAPUP`) song song với xử lý STT/Gemini/TTS kèm abort guard.
- [x] **Trang Báo cáo & Đánh giá (`/vmi/[sessionId]/report`):** Chấm điểm 50/30/20, hiển thị nhận xét/gợi ý ôn tập và **chỉ hiển thị bản chép trả lời sau khi Qwen3-ASR 1.7B tạo `finalAnswerText`**.

---

## 2. Phần còn lại (tùy chọn / hậu kiểm)
- [ ] **Nghiệm thu cuối trên trình duyệt với micro thật** sau khi gộp PR vào `main` (chụp bổ sung giao diện mới nếu cập nhật tài liệu demo cuối kỳ).
- [ ] **Chọn danh sách CV tự động từ API Job Matching/CV** trên màn hình `/vmi` thay vì nhập tay `cvId` (khi phân hệ CV hoàn thiện API danh sách dùng chung).
