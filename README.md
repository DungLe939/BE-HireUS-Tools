# HireUS Backend

Backend nền tảng của HireUS Tools, khởi tạo bằng NestJS 12 với TypeScript, CommonJS và Jest.

## Chạy ứng dụng

```bash
npm install
npm run start:dev
```

Ứng dụng chạy tại `http://localhost:3000`. Route mặc định `GET /` trả về `Hello World!`.

## Phỏng vấn thử trên máy

1. Đặt `GEMINI_API_KEY`, `GEMINI_MODEL`, `SUPABASE_URL` và
   `SUPABASE_SECRET_KEY` trong `.env` của backend. Khóa Supabase chỉ dùng ở Nest.
2. Khởi động [Whisper](services/stt-whisper/README.md) theo
   `WHISPER_STT_BASE_URL`. Có thể chạy [VieNeu](services/tts-vieneu/README.md)
   để phát câu hỏi. Testbed dùng eSpeak NG cục bộ khi API phát âm thanh báo lỗi.
3. Chạy `HOST=127.0.0.1 npm run start:dev` và, trong terminal khác tại
   `backend/`, chạy `python3 scripts/serve-testbed.py`. Mở
   `http://localhost:8080`, chọn vị trí, cấp độ, ngôn ngữ và cấp quyền micro.
   Nếu Nest dùng cổng khác, đặt `BACKEND_URL` cho script testbed.

Với phiên không CV và đã cấu hình Supabase, Nest đọc tối đa 48 ứng viên từ
`interview_questions` theo ngôn ngữ. Gemini chọn câu kỹ thuật đầu theo vị trí và
cấp độ dựa trên nội dung. Backend hỏi nguyên văn câu đã chọn và có thể dùng tag
để chọn các câu kỹ thuật tiếp theo. Bản chép từ Whisper có thể sửa
trước khi nộp. Phiên thử chỉ lưu trong RAM và dùng danh tính tạm trên localhost.
Đặt `VMI_START_BANK_FALLBACK_ENABLED=true` cho testbed nếu cần mở phiên không CV
khi Gemini chậm hoặc trả lỗi. Backend chờ Gemini tối đa 6 giây rồi dùng kế hoạch
song ngữ dự phòng, ưu tiên câu Supabase khớp từ khóa vị trí nếu có. Báo cáo đánh
giá tiếp tục gọi Gemini.

## Ngân hàng câu hỏi và nhận diện giọng nói

- Từ `backend/`, chạy `node --env-file=.env scripts/vmi-question-pilot.mjs`
  để kiểm kê câu hỏi. Thêm `--run` để dùng Gemini tạo lô xem trước 100 câu
  với bản dịch và tag đề xuất. Script chỉ đọc Supabase, ghi báo cáo vào
  `scripts/bench/out/vmi-question-pilot/` và tiếp tục được từ checkpoint.
  Thêm `--all` để tạo lô toàn bảng với snapshot cố định. Dùng
  `--all --prepare-write` để tạo `ready.jsonl`. Truyền cùng `--out` nếu đang
  dùng thư mục riêng và `--preserve` cho các tệp đầu vào đã áp dụng.
- `scripts/vmi-question-apply.mjs --input <ready.jsonl>` mặc định chỉ kiểm tra
  cấu trúc và đối chiếu Supabase. Chỉ ghi khi thêm `--apply --audit <file-mới>`.
  Script sao lưu trước, kiểm tra từng giá trị gốc, chỉ cập nhật hàng còn khớp
  snapshot và đọc lại. Có thể giới hạn lô đầu bằng `--write-limit`.
- `src/vmi/data/question-taxonomy.json` là danh mục dùng chung cho batch và Nest.
  Mỗi chủ đề có ID, nhãn và vị trí áp dụng. TypeScript nạp JSON này qua
  `resolveJsonModule` để bản build dùng cùng danh mục với script.
- Sau khi lô song ngữ được duyệt và đã ghi vào `question_tag`, đặt
  `VMI_TAGGED_QUESTION_BANK_ENABLED=true`. Nest dùng câu trả lời đã xác nhận
  để Gemini gợi ý tối đa ba tag, rồi chọn câu đã duyệt trong ngân hàng.
  Khi Gemini hết thời gian hoặc lỗi, Nest so từ khóa VI/EN với cùng danh mục
  ngay trên tập ứng viên đã đọc và tạm bỏ qua API phân loại trong 30 giây.
  Đặt `VMI_QUESTION_TAG_MODE=local` để luôn so tag cục bộ cho lượt kỹ thuật.
  Tập ứng viên được dùng lại trong một phút cho cùng vị trí, cấp độ và ngôn ngữ.
  Cờ `eligibleForInterview=false` giữ dòng khỏi các câu dùng trong phỏng vấn.
  Lượt bắt buộc bám CV tiếp tục dùng Gemini. Nếu hết ứng viên phù hợp,
  phiên tiếp tục từ kế hoạch đã lưu. Ngay cả trước khi bật tag, các câu kỹ thuật
  có dự phòng sẽ chờ Gemini tối đa 6 giây trước khi dùng một câu chưa hỏi.
  Câu kết dùng câu đã chuẩn bị lúc mở phiên.
- Xem [chuẩn bị corpus và đo Whisper](docs/vmi/whisper-training.md) để thu
  transcript tiếng Việt có thuật ngữ IT, kiểm tra phân tập người nói và chạy baseline.
- Xem [phép đo độ trễ theo lượt VMI-14](docs/vmi/turn-latency.md) để chạy lại
  so sánh chế độ chọn tag tự động và cục bộ qua API VMI.

## Kiểm tra

```bash
npm run build
npm test -- --runInBand
npm run test:e2e -- --runInBand
```

## Cấu trúc chính

- `src/main.ts`: bootstrap ứng dụng NestJS.
- `src/app.module.ts`: root module.
- `src/app.controller.ts`: controller mặc định cho `GET /`.
- `src/app.service.ts`: service mặc định trả lời controller.
- `test/`: cấu hình và test end-to-end mặc định.
