# Kế hoạch triển khai tiếp theo — Voice Mock Interview (VMI)

- **Phạm vi:** Toàn bộ các đầu việc còn lại của phân hệ **Voice Mock Interview (VMI)** qua `backend/`, `frontend/` và `documents/`.
- **Cập nhật lần cuối:** 14/12/2026
- **Nguồn đối chiếu chính:**
  - Yêu cầu & Use Case (`UC-VMI-01..05`, `FR-VMI-01..28`, `BR-VMI-01..05`, `NFR-VMI-01..04`): `documents/docs/PA02/Submission/Requirements_Analysis.md`
  - Thiết kế kiến trúc, sơ đồ AI & ERD 27 bảng: `documents/docs/PA03/Submission/Design_Report.md`
  - Hợp đồng API hiện hành (`v0.9.0`, 13 endpoint): `backend/contracts/vmi.openapi.yaml`
  - Quy chuẩn giao diện Frontend: `frontend/.agents/rules/ui_context.md`

---

## 1. Tóm tắt phần đã hoàn thành

- **Backend lõi (Task 0–8, đã push trên `backend` nhánh `hoang/voice-mock-interview`):**
  - Đầy đủ máy trạng thái phiên (`SETUP` → `IN_PROGRESS` → `ENDED` → `EVALUATED` / `REPORT_FAILED`), cổng kiểm tra thiết bị `deviceReady`, vòng hỏi đáp bám sát CV (≥ 40% câu chuyên môn), kết thúc sớm, chấm điểm 50/30/20 trên điểm gốc chưa làm tròn, chống ảo giác theo transcript, lịch sử phiên và 2 endpoint retry chịu lỗi `502`/`503`/`504`.
  - Tích hợp **VieNeu TTS** (VI/EN), **Faster-Whisper small** (bản nháp STT theo lượt, không tự nộp), ngân hàng **2.355 câu hỏi** có tag fallback trên Supabase và đo độ trễ thực tế (`12/12` lượt dưới 10 giây, xem [turn-latency.md](./turn-latency.md)).
- **Backend Task 9 & hậu xử lý Qwen3-ASR (đã hoàn thành & kiểm thử trên `hoang/voice-mock-interview`):**
  - Migration chuẩn hóa tại `backend/database/migrations/002_vmi_sessions_turns_reports.sql` (đã xác minh sống trên Supabase Cloud).
  - `SupabaseVmiSessionRepository`, `SupabaseAuthGuard`, `SupabaseCvProvider`, `supabase-client.util.ts`, `QwenFinalSttProvider` (`FinalSttProvider`) và trường `recommendation` sinh từ AI kèm 4 bộ unit test mới.
  - Script bật nhanh cụm 4 dịch vụ (`backend/scripts/start-vmi-local.sh`) và cấu hình đa dịch vụ `backend/docker-compose.vmi.yml`.
  - Kiểm thử đạt **15/15 unit suites (359/359 tests)**, **7/7 E2E suites (167/167 tests)**, `npm run build` thoát mã 0.
- **Tài liệu & báo cáo (`documents/`):**
  - PA02, PA03 và PA04 (gồm 3 test case VMI rút gọn + 4 ảnh minh chứng 2400 px từ PR #18 đã gộp qua PR #19/#21) đều đã merge vào `documents/main`.

---

## 2. Danh sách task tiếp theo (theo thứ tự ưu tiên)

### Nhóm A (P0 — Đã hoàn thành): Chốt và công bố Backend Task 9

- [x] **A1. Áp dụng schema VMI lên Supabase:** đã áp dụng và xác minh trực tiếp 3 bảng `interview_sessions` (14 cột), `interview_turns` (14 cột) và `interview_reports` (12 cột) trên Supabase Cloud; chuẩn hóa file migration theo quy ước mới tại `backend/database/migrations/002_vmi_sessions_turns_reports.sql`.
- [x] **A2. Kiểm thử chạy thật chế độ Supabase:** đã chạy smoke test trực tiếp lên Supabase Cloud xác nhận ghi/đọc/xóa sạch cả 3 bảng VMI và xác nhận `/auth/v1/user` từ chối token sai theo `SupabaseAuthGuard`.
- [x] **A3. Khớp schema CV thật (`SupabaseCvProvider`):** đã đối chiếu trực tiếp schema `cvs` (`id, user_id, title`) và `cv_documents` (`cv_id, template_code, schema_version, content`) trên Supabase Cloud và xác nhận truy vấn đọc trả HTTP 200 khớp 100%.
- [x] **A4. Rà OpenAPI & công bố nhánh Backend:** đã cập nhật `backend/contracts/vmi.openapi.yaml` (`v0.10.0`), tích hợp `origin/main`, chạy toàn bộ unit + E2E + build, commit/push nhánh `hoang/voice-mock-interview` và mở PR vào `backend/main`.

---

### Nhóm B (P1 — Trọng tâm): Xây dựng giao diện Frontend Next.js VMI (`frontend/`)

Tuân thủ [ui_context.md](../../../frontend/.agents/rules/ui_context.md) (*Warm-Minimal SaaS + Thermal Glow*, font `Inter` subset `vietnamese`, CSS Modules + CSS custom properties, không hard-code hex/radius).

- [ ] **B1. Nền tảng UI Tokens, App Shell & BFF Proxy**
  - Nạp font `Inter` (`400/500/600`, subset `vietnamese`) trong `frontend/src/app/layout.tsx` và khai báo CSS tokens trong `frontend/src/styles/tokens.css`.
  - Dựng `AppShell` (icon rail `72px` + vùng nội dung `List + Detail`, responsive `< 900px`).
  - Tạo Next.js Route Handler proxy `frontend/src/app/api/vmi/[...path]/route.ts` chuyển tiếp `GET`/`POST` (gồm binary `audio/wav` và `multipart/form-data`) sang NestJS, gắn Bearer token phía server và tránh lỗi CORS khi xin quyền micro.
  - Tạo `frontend/src/lib/vmi/{types.ts, api-client.ts, copy.ts, audio.ts}` bám sát `vmi.openapi.yaml`, hỗ trợ song ngữ VI/EN.
- [ ] **B2. Màn hình Thiết lập & Lịch sử (`/vmi` — `VMI-F01` + `VMI-F06`)**
  - Cột trái (`VMI-F06`): gọi `GET /vmi/sessions`, lọc trạng thái (`EVALUATED`, `ENDED`, `REPORT_FAILED`), hiển thị badge `band` kèm nhãn chữ rõ ràng, xử lý loading/rỗng/lỗi.
  - Cột phải (`VMI-F01`): form chọn vị trí, cấp độ (`Intern`/`Fresher`), ngôn ngữ (`vi`/`en`), số câu hỏi (`5–8`), chọn CV hoặc chế độ không CV; 1 nút CTA `.btn-thermal` duy nhất gọi `POST /vmi/sessions` rồi chuyển sang `/vmi/[sessionId]/mic-check`.
- [ ] **B3. Màn hình Kiểm tra Micro & Loa (`/vmi/[sessionId]/mic-check` — `VMI-F02`)**
  - Xin quyền `getUserMedia`, cho chọn thiết bị đầu vào và phát âm thanh mẫu kiểm tra loa/tai nghe.
  - Dùng `AudioContext` + `AnalyserNode` hiển thị thanh cường độ tín hiệu real-time; cảnh báo + hiện hướng dẫn sửa lỗi nếu mức âm bằng 0 suốt bài thử (`BR-VMI-02`, `FR-VMI-09`).
  - Dọn dẹp `MediaStream` và `AudioContext` khi rời trang; gọi `POST /vmi/sessions/:id/start` với `{ deviceReady: true }` rồi chuyển sang phòng phỏng vấn.
- [ ] **B4. Phòng Phỏng vấn Giọng nói (`/vmi/[sessionId]/room` — `VMI-F03`)**
  - Cài đặt máy trạng thái rõ ràng: `LOADING_AUDIO` → `AI_SPEAKING` → `READY_TO_RECORD` → `RECORDING` → `TRANSCRIBING` → `REVIEW_DRAFT` → `SUBMITTING` → (`LOADING_AUDIO` | `RETRY_NEXT_Q` | `ENDED`).
  - Phát audio câu hỏi từ `GET /questions/:questionId/audio`, có nút nghe lại (xử lý chặn autoplay trình duyệt), tự dừng TTS khi bắt đầu ghi âm.
  - Thu âm bằng `MediaRecorder` (tối đa `195s` / `15 MiB`), đồng hồ nhắc mốc `180s` (không hủy câu trả lời quá giờ), audio visualizer phân biệt AI đang nói và người dùng đang nói.
  - Gửi `POST /transcribe`, hiển thị bản chép nháp cho phép sửa trực tiếp hoặc thu lại; giữ bản nháp trong `sessionStorage` khi mất mạng.
  - Khóa chống bấm nộp trùng khi gọi `POST /answers`; hiển thị nút thử lại (`POST /next-question/retry`) khi AI lỗi/timeout; hộp thoại xác nhận khi bấm "Kết thúc phiên" (`POST /finish`).
- [ ] **B5. Đánh giá, Báo cáo & Nghiệm thu trên trình duyệt (`/vmi/[sessionId]/report` — `VMI-F04` + `VMI-F05`)**
  - Tự gọi `POST /evaluate` khi phiên đang `ENDED` (chống gọi lặp); khi `REPORT_FAILED` không bao giờ hiện `0%` mà hiển thị nút gọi `POST /report/retry`; xử lý riêng lỗi `422` (0 câu trả lời).
  - Hiển thị Stat Strip (1 thẻ featured `--heat-bg` cho điểm tổng + nhãn `RED`/`YELLOW`/`GREEN`, 3 điểm thành phần 50/30/20), khối `recommendation`, `disclaimer` và 3 tab (Nhận xét & Ôn tập · Toàn văn Transcript · Bản chụp CV).
  - Nút "Phỏng vấn lại với cấu hình này" quay về `/vmi` kèm tham số điền sẵn.
  - Kiểm tra cuối: `npm run lint`, `npx tsc --noEmit`, `npm run build`, tương phản WCAG 4.5:1, responsive `360px` và **chạy nghiệm thu bằng micro thật trên Chrome/Firefox** (để đóng nốt phần chưa thử micro trình duyệt trong PA04).

---

### Nhóm C (P2 — Đã hoàn thành): Tích hợp hoàn chỉnh & Vận hành

- [x] **C1. Nối hậu xử lý Qwen3-ASR 1.7B vào luồng sau phiên:** đã thêm `FinalSttProvider` & `QwenFinalSttProvider` (hỗ trợ cả worker HTTP từ xa trên Kaggle GPU qua `QWEN_ASR_BASE_URL` lẫn CLI cục bộ `qwen_final_job.py`), lưu tạm audio thô theo lượt khi `VMI_QWEN_FINAL_ENABLED=true`, chép `final_answer_text` trước khi Gemini chấm điểm và fallback an toàn sang bản nháp nếu worker lỗi.
- [x] **C2. Đóng gói triển khai & chạy đa dịch vụ:** đã tạo `backend/docker-compose.vmi.yml` cho cụm NestJS (mặc định cổng `3001` tránh trùng Next.js `3000`) + Whisper STT + VieNeu TTS (`--profile tts`) + tùy chọn nối Kaggle Qwen worker, cập nhật `.env.example` và `backend/README.md`.
- [x] **C3. Hoàn tất PA04 & đồng bộ Submodule:** đã xác nhận nội dung và 4 ảnh VMI từ PR #18 đã được gộp vào `documents/main` (`87117be`, PR #19/#21), dọn diff cục bộ trùng dòng ở `Test_Report.html`, đồng bộ `documents/` về `main` mới nhất và kiểm tra trạng thái submodule toàn workspace.

---

### Nhóm D (P3 — Tùy chọn / Nâng cao): Fine-tune Whisper VMI-13

Thực hiện theo hướng dẫn tại [whisper-training.md](./whisper-training.md) nếu cần nâng độ chính xác nhận diện thuật ngữ IT Việt–Anh:

- [ ] **D1. Thu âm corpus có kiểm soát:** thu âm giọng thật có xác nhận quyền sử dụng, tách riêng người nói vào 3 tập `train` / `dev` / `test` đủ 3 nhóm (`vi-control`, `vi-mixed`, `en`) và rà transcript thủ công (`reviewed: true`).
- [ ] **D2. Chạy baseline & huấn luyện trên GPU:** chạy `validate_whisper_corpus.py` và `eval_whisper_corpus.py` lấy mốc baseline trên `dev`, sau đó huấn luyện trên GPU (Kaggle/Colab vì CTranslate2 trên máy local hiện báo `0` thiết bị CUDA) và so sánh WER/CER, recall thuật ngữ, tỷ lệ chèn sai trên `test` trước khi cập nhật `WHISPER_MODEL`.

---

## 3. Các quyết định mở cần chốt cùng nhóm

1. **Xử lý câu trả lời dài (60–180 giây) so với trần chờ 10 giây (`NFR-VMI-01`):**
   - *Phương án A:* Frontend giới hạn ghi âm mỗi câu ở `≤ 60s` để Whisper CPU luôn dưới ~10 giây.
   - *Phương án B:* Giữ trần `180s`, áp dụng mốc 10 giây cho câu thông thường (`~30s`) và hiển thị thanh tiến trình rõ ràng cho câu dài.
   - *Phương án C:* Chạy Whisper trên máy chủ/Kaggle có GPU CUDA (clip 180s còn dưới 4 giây).
2. **Điểm lấy danh sách CV khi thiết lập phiên (`FR-VMI-03`):** Frontend gọi trực tiếp API của phân hệ CV để lấy danh sách rồi truyền `cvId` sang `POST /vmi/sessions`, hay Backend VMI mở thêm endpoint proxy `GET /vmi/cvs`?
3. **Môi trường phát triển Frontend VMI:** Khi mới dựng UI sẽ chạy tạm với `VMI_AUTH_MODE=temp` qua proxy `/api/vmi/*` rồi nối Supabase SSR Auth sau, hay cài luôn `@supabase/supabase-js` + `@supabase/ssr` ngay từ bước B1? Thống nhất cổng chạy local giữa Next.js và NestJS (tránh trùng cổng `3000`).
4. **Quy ước hiển thị màu đánh giá (`BR-VMI-05` vs `ui_context.md`):** Backend tiếp tục chỉ trả enum `RED` / `YELLOW` / `GREEN` (không trả mã màu hex); Frontend ánh xạ sang semantic tokens `--status-danger` / `--status-warning` / `--status-success` kèm nhãn chữ.

---

## 4. Ghi chú dọn dẹp tài liệu kế hoạch

- **Đã gộp vào file này và xóa bỏ bản cũ lỗi thời:**
  - `backend/TASKS.md` *(kế hoạch Backend Task 0–9 cũ từ đầu tháng 11, còn ghi Zonos/Prisma và đường dẫn `Week02`, đã hoàn thành phần lớn).*
  - `backend/docs/vmi/vmi-tasks-and-decisions.md` *(bản tổng kết ngày 16/11 đã lỗi thời về TTS Zonos, Prisma và số lượng test).*
  - Nội dung lộ trình Frontend 5 giai đoạn đã được gộp trực tiếp vào Nhóm B của file này.
- **Giữ nguyên (bằng chứng đo đạc & tài liệu kỹ thuật tham chiếu):**
  - [turn-latency.md](./turn-latency.md) — số liệu đo độ trễ theo lượt VMI-14.
  - [whisper-training.md](./whisper-training.md) — quy trình chuẩn bị corpus và benchmark VMI-13.
  - [stt-real-voice-eval.md](./stt-real-voice-eval.md), [stt-refine-eval.md](./stt-refine-eval.md), [tts-stt-integration-notes.md](./tts-stt-integration-notes.md), `stt-cpu-review-benchmark.json` — báo cáo thực nghiệm lịch sử.
