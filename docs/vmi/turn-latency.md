# Độ trễ theo lượt phỏng vấn VMI-14

Đo ngày 30/11/2026 trên Intel Core i5-12500H với hai tiến trình Nest chỉ nghe loopback. Cả hai dùng cùng worker faster-whisper small CPU int8 bốn luồng và cùng dịch vụ VieNeu Turbo FP32. Tắt tinh chỉnh bản chép qua AI. Hai chế độ đều bật ngân hàng câu hỏi Supabase và phương án khởi tạo dự phòng.

- `auto` thử Gemini 3.1 Flash-Lite để chọn tag với deadline 5 giây và chuyển sang bộ so từ khóa khi API lỗi.
- `local` so tag bằng từ khóa ngay trong Nest. Cả hai chế độ có thể gọi Gemini ở bước khởi tạo phiên. Bước này nằm ngoài hai khoảng chờ được tính.

## Kết quả lượt trả lời thông thường

Mỗi tổ hợp có ba lần đo. Clip VI tổng hợp dài 26,36 giây và clip EN tổng hợp dài 26,68 giây lấy từ các mẫu nghe thử trước đó. Runner gửi qua API VMI thật, kiểm tra bản chép trả về và nộp câu trả lời thử chuẩn bị sẵn phù hợp chủ đề CSS. Đầu vào tổng hợp dùng đo thời gian xử lý, không dùng để chấm chất lượng chép hoặc huấn luyện.

| Chế độ và ngôn ngữ | Gửi audio → nhận bản chép p50 / p95 (s) | Nộp → có WAV câu kế p50 / p95 (s) | Lượt vượt 10 giây |
| --- | ---: | ---: | ---: |
| Auto VI | 4,30 / 5,36 | 3,46 / 9,75 | 0/3 |
| Local VI | 4,29 / 4,47 | 3,67 / 4,86 | 0/3 |
| Auto EN | 2,97 / 3,30 | 4,67 / 9,94 | 0/3 |
| Local EN | 3,09 / 3,36 | 4,57 / 4,63 | 0/3 |

- Đã nhận WAV và giải mã thành công ở 12/12 lượt. Mốc thời gian kết thúc khi client nhận hết byte WAV. FFmpeg kiểm tra khả năng giải mã riêng, mất khoảng 80–242 ms trên máy đo. Chưa cộng giải mã hoặc chính sách tự phát của trình duyệt.
- Với ba lượt mỗi nhóm, p95 là giá trị lớn nhất. Cả hai khoảng chờ đều dưới 10 giây ở 12 lượt này. Phép đo mẫu nhỏ trên loopback chưa đủ để xác nhận NFR khi triển khai.
- Trong sáu lượt `auto`, backend thử phân loại qua Gemini hai lần. Cả hai lần timeout sau 5 giây. Bốn lượt còn lại dùng so tag cục bộ trong khoảng tạm ngừng gọi API. Chế độ `local` có 0 yêu cầu phân loại Gemini. Chênh lệch p95 ghi nhận trong đợt này phản ánh chi phí chờ timeout và khác biệt về câu được phát.
- Các lượt dùng tập tag đã tải có thời gian từ nộp đến nhận văn bản câu mới khoảng 4–6 ms trong một số mẫu. Khi quy trình chọn câu không chờ Gemini, TTS vẫn chiếm phần lớn thời gian đợi audio.

## Kết quả clip dài

| Clip | Cấu hình | Gửi audio → nhận bản chép |
| --- | --- | ---: |
| VI 79,66 giây, clip người nói trong benchmark cũ | Timeout STT 15 giây | 13,02 giây |
| VI 180 giây, lặp mẫu tổng hợp | Timeout STT 15 giây | HTTP 504 `VMI_STT_TIMEOUT` |
| Cùng clip VI 180 giây | Timeout STT 65 giây, chỉ ở backend đo | 44,71 giây |

Mốc ≤10 giây của NFR áp dụng cho clip thông thường khoảng 30 giây. Hai clip dài giúp kiểm tra luồng chờ ở những câu trả lời dài hơn.
Lượt đo lại cho thấy backend hết thời gian trước khi Whisper hoàn tất clip 180 giây. Cấu hình testbed vẫn dùng 15 giây.

## Chạy lại

Từ `backend/`, chạy hai tiến trình Nest với cùng cấu hình Whisper/VieNeu và đặt
`HOST=127.0.0.1`, `PORT=3013` hoặc `PORT=3014`,
`VMI_TAGGED_QUESTION_BANK_ENABLED=true`, `VMI_START_BANK_FALLBACK_ENABLED=true`
và `VMI_STT_REFINE_ENABLED=false`. Đặt `VMI_QUESTION_TAG_MODE=auto` cho cổng
3013 và `VMI_QUESTION_TAG_MODE=local` cho cổng 3014.

```bash
# Trỏ tới audio giữ cục bộ. Runner xác nhận WAV qua FFmpeg và chỉ lưu số đo.
node scripts/measure-vmi-turns.mjs \
  --auto http://127.0.0.1:3013 --local http://127.0.0.1:3014 \
  --vi scripts/bench/out/preview/voixa/nhat-phong-vi-phong-van-30s.wav \
  --en scripts/bench/out/preview/voixa/alba-en-phong-van-30s.wav \
  --long scripts/bench/out/preview/clips/vi-05.mp3 \
  --repetitions 3 --out scripts/bench/out/vmi-turn-latency-recheck.json
```

Kết quả và hash đầu vào nằm trong `scripts/bench/out/vmi-turn-latency-20261130.json`.
Lượt đo có timeout dài hơn dùng `--long-only --local http://127.0.0.1:3015`
với `VMI_STT_TIMEOUT_MS=65000`. Kết quả lưu trong
`scripts/bench/out/vmi-turn-latency-long-20261130.json`.
Runner tạo và đóng phiên thử. Các số đo chưa bao gồm thử mic thật, trình duyệt
phía người dùng, đánh giá mức liên quan trên nhiều chủ đề hoặc tạo báo cáo Gemini.
