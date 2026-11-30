# Báo cáo Tổng kết Phân hệ Voice Mock Interview (VMI): Các Task Đã Hoàn Thành và Quyết Định Sắp Tới

- **Dự án:** HireUS Tools — Phân hệ Voice Mock Interview (VMI)
- **Repo:** `backend/` (NestJS) & các dịch vụ loopback AI/STT/TTS
- **Nhánh hiện tại:** `hoang/voice-mock-interview`
- **Ngày lập:** 16/11/2026
- **Trạng thái kiểm thử:** 10/10 test suites Unit (325 tests pass), 7/7 test suites E2E (167 tests pass), build NestJS thoát mã 0.

---

## PHẦN 1: CÁC TASK ĐÃ HOÀN THÀNH (BACKEND VMI)

Toàn bộ phạm vi độc lập từ **Task 1 đến Task 8** của phân hệ Backend VMI đã hoàn thành và được kiểm chứng qua các bài test tự động cũng như dữ liệu thực nghiệm:

### 1. Task 1: Khởi tạo Ngữ cảnh Phỏng vấn AI (`AiProvider`)
- **Mục tiêu:** Cung cấp hạ tầng sinh ngữ cảnh và kế hoạch câu hỏi phỏng vấn kỹ thuật từ AI.
- **Kết quả đạt được:**
  - Bọc toàn bộ sau interface `AiProvider` tại `src/vmi/interfaces/ai-provider.interface.ts`.
  - Triển khai `GeminiAiProvider` gọi Google Gemini API (`gemini-3.1-flash-lite`) với cấu hình timeout và key qua biến môi trường, bảo mật tuyệt đối không in key hay log prompt.
  - Sinh kế hoạch phỏng vấn gồm 5–8 câu theo cấu trúc chuẩn: **1 câu Mở đầu** (`OPENING`) $\to$ **3–6 câu Kỹ thuật** (`TECHNICAL`) $\to$ **1 câu Kết thúc** (`CLOSING`).
  - Hỗ trợ phân hóa năng lực theo cấp bậc (`INTERN`, `FRESHER`) và ngôn ngữ song ngữ (`vi`, `en`).
  - Tự động gắn nhãn câu hỏi theo ảnh chụp CV (`cvSnapshot`): tối thiểu 40% câu hỏi kỹ thuật bám sát dự án/công nghệ trong CV. Chế độ không CV hoạt động độc lập, không tự bịa thông tin CV.

### 2. Task 2: Quản lý Phiên & Hợp đồng OpenAPI (`vmi.openapi.yaml`)
- **Mục tiêu:** Thiết lập máy trạng thái phiên phỏng vấn, kiểm tra quyền sở hữu và chuẩn hóa API contract.
- **Kết quả đạt được:**
  - Xây dựng máy trạng thái phiên chặt chẽ: `SETUP` $\to$ `IN_PROGRESS` $\to$ `COMPLETED` (hoặc `ABORTED`).
  - Cổng xác nhận thiết bị: Bắt buộc client gửi `deviceReady=true` mới cho phép gọi `POST /start` để bắt đầu phiên (`FR-VMI-10`).
  - Quản lý phiên tạm thời qua `InMemoryVmiSessionRepository` và bảo vệ phiên bằng `TempAuthGuard` (tách biệt phiên giữa các người dùng).
  - Soạn thảo và cập nhật hợp đồng chuẩn tại `backend/contracts/vmi.openapi.yaml`.

### 3. Task 3: Vòng lặp Hỏi đáp & Kết thúc sớm
- **Mục tiêu:** Xử lý hội thoại theo lượt và cho phép kết thúc phỏng vấn linh hoạt.
- **Kết quả đạt được:**
  - Tiếp nhận câu trả lời (`POST /vmi/sessions/:id/answers`), AI phân tích câu trả lời của ứng viên để sinh câu hỏi tiếp theo bám sát diễn biến thực tế (`generateNextQuestion`).
  - Hỗ trợ ứng viên chủ động kết thúc phiên bất kỳ lúc nào qua `POST /vmi/sessions/:id/finish` (`FR-VMI-16`).

### 4. Task 4 & Task 4b: Chấm điểm, Báo cáo Đánh giá & Chống Ảo giác
- **Mục tiêu:** Đánh giá năng lực ứng viên toàn diện sau khi kết thúc phiên và xuất báo cáo.
- **Kết quả đạt được:**
  - Cung cấp API `POST /vmi/sessions/:id/evaluate` và `GET /vmi/sessions/:id/report`.
  - Chấm điểm độc lập 3 tiêu chí cốt lõi (0–100):
    - **Kỹ thuật (KT):** Trọng số 50%.
    - **Tư duy giải quyết vấn đề / Thái độ (TD):** Trọng số 30%.
    - **Độ rõ ràng / Giao tiếp (DD):** Trọng số 20%.
  - Tính điểm tổng hợp: `overallScore = round(KT * 0.5 + TD * 0.3 + DD * 0.2)`.
  - Xếp dải năng lực chuẩn: `RED` (<50), `YELLOW` (50–74), `GREEN` ($\ge 75$).
  - **Chống ảo giác (Task 4b):** Ràng buộc AI chỉ chấm điểm dựa trên bằng chứng transcript thực tế. Nếu câu trả lời thiếu bằng chứng kỹ thuật thì điểm kỹ thuật bắt buộc dưới 50. Không suy diễn năng lực từ CV hay chức danh.
  - **Xử lý biên:** Nếu ứng viên kết thúc sớm khi chưa trả lời câu hỏi nào (0 câu) $\to$ từ chối đánh giá với mã lỗi 422 và không lưu báo cáo (404).

### 5. Task 5: Lịch sử Phiên Phỏng vấn
- **Mục tiêu:** Lưu trữ và truy xuất lịch sử các phiên luyện tập của ứng viên.
- **Kết quả đạt được:**
  - Endpoint `GET /vmi/sessions` hỗ trợ phân trang (`limit`, `offset`), sắp xếp phiên mới nhất lên đầu.
  - Tự động lọc bỏ các phiên rác (`SETUP` hoặc phiên chưa có câu trả lời nào). Chỉ hiển thị các phiên đã có báo cáo đánh giá.
  - Endpoint `GET /vmi/sessions/:id` trả đầy đủ cấu hình, toàn bộ transcript các lượt hỏi đáp và báo cáo điểm số.

### 6. Task 6: Cơ chế Thử lại & Khắc phục Gián đoạn Mạng
- **Mục tiêu:** Xử lý các sự cố timeout, mất kết nối khi gọi AI.
- **Kết quả đạt được:**
  - Endpoint `POST /vmi/sessions/:id/retry` giúp thử lại lượt sinh câu hỏi hoặc lượt đánh giá bị gián đoạn mà không làm sai lệch máy trạng thái phiên.

### 7. Task 7: Tích hợp Text-to-Speech (TTS - Phát giọng câu hỏi)
- **Mục tiêu:** Chuyển đổi văn bản câu hỏi thành giọng nói tự nhiên cho người phỏng vấn ảo.
- **Kết quả đạt được:**
  - Bọc sau interface `TtsProvider`. Tích hợp Zonos3-Mini self-hosted (trả dữ liệu nhị phân `audio/wav`).
  - Endpoint `GET /vmi/sessions/:id/questions/:questionId/audio` hỗ trợ phát lại câu hỏi nhiều lần để phục vụ nút "Nhắc lại câu hỏi" (`U002`) mà không làm thay đổi trạng thái phiên.
  - Xây dựng bộ chuẩn hóa số và thuật ngữ theo ngôn ngữ ([tts-text-normalizer.util.ts](file:///home/djokov1c/Uni%203rd/Introduction%20to%20Software%20Engineering/Proj/HireUS-Tools/backend/src/vmi/utils/tts-text-normalizer.util.ts)), xử lý chính xác dấu phân tách hàng nghìn/thập phân cho cả tiếng Việt và tiếng Anh.

### 8. Task 8: Tích hợp Speech-to-Text (STT - Nhận diện giọng nói)
- **Mục tiêu:** Tiếp nhận bản thu âm câu trả lời của ứng viên và chuyển đổi thành văn bản.
- **Kết quả đạt được:**
  - Bọc sau interface `SttProvider`. Tích hợp Faster-Whisper thông qua dịch vụ Python FastAPI nội bộ (`backend/services/stt-whisper/`) chạy CTranslate2 int8 trên CPU 4 luồng.
  - Chốt mô hình mặc định là **`small`** cho mọi thiết bị.
  - **Quy tắc nộp bài theo `FR-VMI-13`:** Endpoint `POST /stt` nhận file âm thanh (`multipart/form-data`) và **chỉ trả về văn bản nháp** để ứng viên xem lại/chỉnh sửa trên giao diện trước khi nộp qua `POST /answers`. STT không bao giờ tự động nộp bài hay chuyển câu hỏi.

### 9. Nghiên cứu Thực nghiệm Giọng thật & Tinh chỉnh LLM
- **Đánh giá thực nghiệm 7 mẫu giọng thật của người dùng:**
  - Model `small` đạt độ trễ xuất sắc 1.7s – 3.7s cho câu ngắn $\le 20$s (rất sâu dưới trần 10s của NFR-VMI-01). Nhận diện đúng 14/18 thuật ngữ kỹ thuật chuyên ngành cốt lõi.
  - Model `medium` chậm gấp 3 lần (đoạn 80s mất tới 34s, vượt gấp 3.4 lần trần SLA), do đó chính thức loại bỏ `medium` khỏi môi trường CPU.
- **Thực nghiệm Tinh chỉnh Chính tả bằng LLM (Gemini):**
  - Đã đo 21 lượt thực tế và quyết định **mặc định TẮT (`VMI_STT_REFINE_ENABLED=false`)** do tỉ lệ timeout ở ngưỡng 4s lên tới 47.6%, độ trễ Gemini dao động lớn đẩy tổng chu trình vượt 10s, và LLM có xu hướng tự ý biên tập/xóa từ ngập ngừng của ứng viên.
- **Thực nghiệm `WHISPER_INITIAL_PROMPT`:**
  - Quyết định **mặc định TẮT (rỗng)** do phát hiện rủi ro quá khớp và ảo giác từ vựng nghiêm trọng: Whisper tự ý bịa thêm từ "Docker" vào câu trả lời của ứng viên dù người nói không nhắc đến.
- **Hợp đồng OpenAPI v0.9.0:** Endpoint `/stt` trả về `{ text, language, rawText, refined }`, đảm bảo tương thích ngược 100%.

---

## PHẦN 2: CÁC VIỆC CẦN QUYẾT ĐỊNH SẮP TỚI

Sau khi hoàn thành Task 8, Backend VMI đã đạt trạng thái sẵn sàng tích hợp. Dưới đây là 4 nhóm vấn đề lớn nhóm cần thảo luận và chốt phương án:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        CÁC QUYẾT ĐỊNH CẦN CHỐT                         │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
    ┌───────────────────────────────┼───────────────────────────────┐
    ▼                               ▼                               ▼
[1. SLA ĐỘ TRỄ]             [2. TASK 9: DB & AUTH]          [3. GIAO DIỆN FE]
- Mâu thuẫn 10s vs 180s     - Chờ Prisma/PostgreSQL         - Setup & Audio visualizer
- FE giới hạn ghi âm <=60s? - Chờ JWT Auth Guard            - Màn hình sửa STT nháp
- Hay chấp nhận chờ lâu?    - Điểm lấy CV: proxy hay direct?- Nút nghe lại câu hỏi
```

---

### 1. Quyết định về Trần thời lượng ghi âm và SLA Độ trễ (NFR-VMI-01)
- **Bối cảnh mâu thuẫn:**
  - Quy tắc nghiệp vụ (`BR-VMI-03`, `FR-VMI-14`) cho phép ứng viên trả lời tối đa **180 giây (3 phút)**.
  - Chỉ tiêu phi chức năng (`NFR-VMI-01`) yêu cầu mỗi lần chờ không quá **10 giây**.
  - **Thực tế đo đạc:** Trên cấu hình CPU (i5-12500H, 4 luồng), đoạn nói 80 giây đã mất **12.4 giây** để giải mã STT. Nếu ứng viên nói đủ 180 giây, thời gian chờ STT trên CPU sẽ rơi vào khoảng **25–30 giây** (chắc chắn vi phạm SLA 10s).
- **Các phương án cần nhóm lựa chọn:**
  - **Phương án A (Khuyến nghị cho Frontend):** Frontend đặt bộ đếm giờ khống chế thời lượng ghi âm tối đa **$\le 60$ giây** cho mỗi câu trả lời. Phương án này vừa đủ cho một câu trả lời kỹ thuật cô đọng, vừa đảm bảo thời gian xử lý STT luôn dưới 9.5 giây trên CPU.
  - **Phương án B (Nới lỏng SLA theo độ dài):** Giữ nguyên trần 180 giây nhưng định nghĩa lại SLA: mốc 10s chỉ áp dụng cho câu nói thông thường ($\le 30$s); với câu nói dài từ 60s–180s, Frontend hiển thị thanh tiến trình xử lý (Progress Bar / Skeleton) để thông báo cho ứng viên.
  - **Phương án C (Nâng cấp Hạ tầng phần cứng):** Triển khai backend trên máy chủ có **GPU (NVIDIA CUDA)**, giúp Faster-Whisper xử lý đoạn 180s trong vòng dưới 4 giây.

---

### 2. Quyết định về Task 9: Tích hợp Database thật, Auth thật & CV thật
Task 9 hiện đang ở trạng thái **BỊ CHẶN (BLOCKED)** do phụ thuộc vào các module dùng chung từ các thành viên khác trong nhóm:
- **Các thành phần đang chờ:**
  1. *Cơ sở dữ liệu:* Chờ thành viên phụ trách DB hoàn thiện thiết kế ERD và bảng `backend/prisma/schema.prisma` để thay thế `InMemoryVmiSessionRepository` bằng `PrismaVmiSessionRepository` (lưu trữ phiên, transcript, và `cvSnapshot` bền vững vào PostgreSQL).
  2. *Hệ thống Xác thực (Auth):* Chờ module Auth cung cấp JWT Guard thật và payload thông tin user để thay thế `TempAuthGuard`.
  3. *Phân hệ CV/Profile:* Chờ service CV cung cấp API lấy danh sách và chi tiết CV để thay thế `EmptyCvProvider`.
- **Câu hỏi kiến trúc cần thống nhất:**
  - **Điểm lấy danh sách CV (`FR-VMI-03`):** Khi tạo phiên phỏng vấn, Frontend sẽ gọi trực tiếp module CV để lấy danh sách hồ sơ rồi gửi `cvId` sang `POST /vmi/sessions`, hay Backend VMI cần mở thêm một endpoint proxy `GET /vmi/cvs`?

---

### 3. Kế hoạch Triển khai Giao diện Người dùng (Frontend VMI)
Frontend cần bắt tay xây dựng giao diện phòng phỏng vấn theo đúng quy chuẩn thiết kế [ui_context.md](file:///home/djokov1c/Uni%203rd/Introduction%20to%20Software%20Engineering/Proj/HireUS-Tools/frontend/.agents/rules/ui_context.md) (*Warm-minimal SaaS, bảng màu Ember*):
- **Giai đoạn Setup (`FR-VMI-07..10`):**
  - Màn hình xin quyền micro và kiểm tra thiết bị.
  - **Audio Visualizer:** Hiển thị cường độ tín hiệu sóng âm real-time, cảnh báo nếu mức âm = 0 suốt bài thử (`BR-VMI-02`).
  - Nút phát thử âm thanh kiểm tra tai nghe/loa trước khi gọi `POST /vmi/sessions/:id/start`.
- **Phòng phỏng vấn (Interview Room):**
  - Trình phát âm thanh câu hỏi từ backend (`GET /audio`) kèm nút "Nhắc lại câu hỏi" (`U002`).
  - Trình ghi âm (`MediaRecorder` tạo blob `audio/webm` hoặc `audio/wav`), nút gửi ghi âm lên `POST /stt`.
  - **Màn hình xác nhận văn bản theo `FR-VMI-13`:** Hiển thị văn bản nháp trả về từ STT để ứng viên có thể đọc lại và sửa nhanh các từ bị nhận diện nhầm trước khi nhấn nút "Nộp câu trả lời" (`POST /answers`).
- **Màn hình Báo cáo kết quả:**
  - Hiển thị điểm số 3 tiêu chí, điểm tổng hợp và dải năng lực (`RED`, `YELLOW`, `GREEN`).
  - Trình bày danh sách điểm mạnh, lỗ hổng kiến thức và gợi ý câu trả lời cải thiện.

---

### 4. Quyết định về Đóng gói Triển khai & Vận hành (DevOps)
- Backend VMI hiện có kiến trúc lai đa ngôn ngữ:
  - Dịch vụ chính: **NestJS** (Node.js 24).
  - Dịch vụ nhận diện STT: **Python FastAPI** (`faster-whisper`, CTranslate2).
  - Dịch vụ phát giọng TTS: **Zonos C++ runtime**.
- **Cần thống nhất:**
  - Cách thức đóng gói: Viết `docker-compose.yml` tích hợp cả 3 dịch vụ giao tiếp qua mạng nội bộ (`127.0.0.1`), hay tách thành các container độc lập?
  - Định mức tài nguyên server tối thiểu: Khuyến nghị tối thiểu **4 Cores CPU và 4GB–8GB RAM** để đảm bảo Whisper model `small` và NestJS vận hành mượt mà không bị nghẽn CPU.

---

### TÓM TẮT TRẠNG THÁI & HƯỚNG ĐI TIẾP THEO

| Hạng mục | Trạng thái hiện tại | Hướng đi tiếp theo |
|---|---|---|
| **Backend VMI (Task 1–8)** | **Hoàn thành 100%**, đã push | Giữ ổn định, sẵn sàng phục vụ Frontend tích hợp |
| **STT / TTS Model** | Đã chốt: Whisper `small`, Zonos TTS | Giữ nguyên cấu hình CPU int8 |
| **Frontend VMI** | Chưa triển khai giao diện | Bắt đầu code UI phòng phỏng vấn, ghi âm, Audio visualizer |
| **Task 9 (DB & Auth thật)** | Đang chờ phân hệ khác | Phối hợp với người phụ trách DB & Auth để cập nhật Prisma |

