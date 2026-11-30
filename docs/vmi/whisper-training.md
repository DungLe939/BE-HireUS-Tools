# Chuẩn bị corpus và benchmark Whisper VMI-13

VMI-13 cần câu trả lời phỏng vấn tự nhiên bằng tiếng Việt, có thuật ngữ IT xen tiếng Anh, đối chứng tiếng Việt không có thuật ngữ và mẫu tiếng Anh để kiểm tra suy giảm. Các phép đo trước đây trong [benchmark CPU](stt-cpu-review-benchmark.json) dùng làm mốc tham khảo. Corpus VMI-13 cần có transcript do người rà xác nhận, quyền sử dụng cho cả đánh giá lẫn huấn luyện và phân tập theo người nói.

## Thu âm và rà transcript

1. Xác nhận quyền sử dụng trước khi thu. Lưu hồ sơ riêng và cấp mã ngẫu nhiên cho người nói, clip và nội dung. Dùng cùng một mã người nói qua mọi lần thu. Tách audio này khỏi dữ liệu phiên VMI của người dùng sản phẩm.
2. Phân người nói vào `train`, `dev` hoặc `test` trước khi thu. Phân các phiên bản kể lại cùng tình huống cụ thể vào cùng một tập và dùng chung `content_id`. Có thể dùng cùng chủ đề trên nhiều tập với tình huống và nội dung trả lời độc lập.
3. Mời người nói ở các vùng khác nhau, thu qua các loại mic và độ dài thực tế khác nhau. Ghi nhóm vùng và nhóm mic ở mức khái quát trong manifest nếu có thể. Chuẩn bị đủ cả ba nhóm cho tập giữ riêng, có mẫu khoảng 30 giây và một số mẫu dài để theo dõi độ trễ.
4. Dùng câu hỏi mở và để người nói tự diễn đạt. Người rà nghe từng clip, chép những gì thực sự được nói, giữ dấu tiếng Việt và chính tả chuẩn của thuật ngữ nghe được. Tránh đưa tên, thông tin liên lạc hoặc dữ liệu nhận dạng người thật vào câu trả lời. Chỉ đặt `reviewed: true` sau khi nghe đối chiếu.

| Nhóm | Gợi ý cho người thu |
| --- | --- |
| `vi-control` | Kể về một lần nhóm đổi cách phối hợp vì trễ hạn. Trình bày việc bạn làm, cách trao đổi và kết quả. Giữ câu trả lời bằng tiếng Việt, tránh thuật ngữ IT trong danh sách chấm. |
| `vi-mixed` | Kể về một truy vấn chậm với PostgreSQL, cách chọn GraphQL cho một tính năng, hoặc lỗi chỉ xuất hiện trong Jest và CI/CD. Dùng thuật ngữ tự nhiên trong câu trả lời tiếng Việt. Chọn tình huống khác nhau để các mẫu có nội dung độc lập. |
| `en` | Describe a technical trade-off you made, how you validated it, and what you learned. Use English throughout. |

## Manifest JSONL

Mỗi dòng là một đối tượng. Dòng bên dưới minh họa định dạng và dùng mã giả. Đặt manifest và audio trong kho nội bộ hạn chế truy cập. Dùng thư mục `scripts/bench/data/` đã được Git bỏ qua nếu lưu bản làm việc cùng repo.

```json
{"clip_id":"clip-018","speaker_id":"speaker-009","content_id":"story-042","split":"dev","audio":"audio/clip-018.wav","transcript":"Em dùng Jest để kiểm tra ca cập nhật dữ liệu.","language":"vi","group":"vi-mixed","reviewed":true,"permission_ref":"permission-009","allowed_uses":["training","evaluation"],"accent_group":"nam","mic_group":"laptop"}
```

- `split` nhận `train`, `dev` hoặc `test`. Dùng `train` để cập nhật tham số, `dev` để chọn checkpoint và ngưỡng dự kiến, `test` cho phép đo cuối cùng. Với `vi-control` và `vi-mixed`, đặt `language: "vi"`. Với `en`, dùng `language: "en"`.
- `audio` là đường dẫn tương đối trong thư mục chứa manifest. `permission_ref` là mã tham chiếu tới hồ sơ quyền do người giữ corpus xác minh. `accent_group` và `mic_group` là metadata tùy chọn để tổng hợp thủ công.
- Bộ đọc kiểm tra quyền khai báo, cờ rà transcript, file tồn tại, và đủ ba tập. Nó chặn ID clip lặp, file trùng SHA-256, người nói hoặc ID nội dung xuất hiện ở nhiều tập và transcript trùng sau chuẩn hóa qua các tập. Người quản lý vẫn phải rà lại quyền thực tế, cùng người nói mang hai mã, audio bị cắt hoặc mã hóa lại và câu kể lại đã đổi một vài chữ.

## Chạy benchmark bằng model cục bộ

Từ repo backend, dùng Python 3.11 trở lên, FFmpeg, [môi trường Faster-Whisper benchmark](../../scripts/bench/requirements-faster-whisper.txt) và một thư mục CTranslate2 cục bộ của Whisper small đa ngôn ngữ.

```bash
# Dùng đường dẫn tuyệt đối tới snapshot Whisper small đã có trên máy.
export VMI_SMALL_CT2_DIR="/duong-dan/model-whisper-small"
python scripts/bench/validate_whisper_corpus.py scripts/bench/data/vmi-13/corpus.jsonl
python scripts/bench/eval_whisper_corpus.py scripts/bench/data/vmi-13/corpus.jsonl \
  --base-model "$VMI_SMALL_CT2_DIR" --split dev --reps 3 \
  --output scripts/bench/out/vmi-13-dev-baseline
```

Runner dùng CPU int8, bốn luồng mặc định, beam size 5, tắt VAD và giữ ngữ cảnh giữa các đoạn như benchmark small hiện có. Hai cấu hình small dùng lần lượt đầu vào gốc và cùng một danh sách hotwords cố định. Sau khi xuất checkpoint sang CTranslate2, thêm `--checkpoint "$VMI_CHECKPOINT_CT2_DIR"` để chạy cả ba cấu hình trên cùng các clip. Dùng `--split test` với thư mục kết quả mới sau khi đã chốt checkpoint, danh sách gợi ý và ngưỡng trên dev.

- `config.json` giữ cấu hình và SHA-256 của manifest, audio đã đo và tệp model. `runs.jsonl` chứa bản chép và thời gian từng lượt. Giữ hai tệp này trong khu vực corpus hạn chế truy cập.
- `summary.json` ghi WER/CER trung bình theo clip, recall thuật ngữ và tỷ lệ clip có thuật ngữ chèn vượt đáp án. Xem hàng `vi-mixed` cho chất lượng VI xen EN, `vi-control` cho chèn sai, `vi` cho kết quả tiếng Việt chung và `en` cho suy giảm tiếng Anh. Có các hàng theo người nói và nhóm độ dài. Xem cả `errors`, `empty` và `scored_clips` để đọc đúng mẫu số.
- p50/p95 gồm giải mã audio và lượt suy luận cục bộ, bỏ lượt khởi động. Đo thêm qua worker HTTP thật sau khi có checkpoint để kiểm tra độ trễ trên cấu hình phục vụ. Ghi riêng kết quả với câu khoảng 30 giây và câu dài. Worker có thể nhận đường dẫn model CT2 bằng `WHISPER_MODEL`; đặt lại `WHISPER_MODEL=small` để quay về bản gốc. Đối chiếu [cấu hình worker](../../services/stt-whisper/README.md).

## Trạng thái

Đã chuẩn bị định dạng corpus, bộ kiểm tra và runner. Các clip thử cũ chưa có đủ bằng chứng về quyền huấn luyện hoặc tập giữ riêng theo người nói. Môi trường kiểm tra nhận GPU RTX 3050 Ti ở danh sách PCI, còn CTranslate2 báo số thiết bị CUDA bằng 0. Chưa có baseline chất lượng trên corpus mới, checkpoint đã huấn luyện hoặc số đo worker với checkpoint. Sau khi thu corpus, đo dev baseline để chốt ngưỡng chất lượng và ngân sách GPU trước khi huấn luyện.
