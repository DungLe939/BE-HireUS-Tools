# Hướng dẫn Fine-tune `Eliana-ASR-2.0-vi` cho thuật ngữ IT Việt–Anh

Bộ công cụ này giúp bạn tinh chỉnh `nhathoangdev/Eliana-ASR-2.0-vi` trên **Kaggle GPU miễn phí (T4/P100)** để nhận diện chính xác hơn các thuật ngữ CNTT (`PostgreSQL`, `Redis`, `GraphQL`, `GitHub Actions`, `Jest`, `NestJS`, `Kubernetes`...) mà không cần đổi tokenizer (`units.model` đã hỗ trợ sẵn 100% subword tiếng Anh với `unk=False`).

## 1. Chuẩn bị dữ liệu thu âm

1. Dùng danh sách 60 câu mẫu trong [it_prompts_vi.tsv](./it_prompts_vi.tsv) (có thể tự bổ sung thêm 2–3 thành viên cùng đọc để tổng đạt **150–300 mẫu**).
2. Thu âm bằng micro thông thường ở định dạng `.wav`, `.mp3`, `.webm` hoặc `.m4a` (mỗi câu dưới `28 giây`).
3. Tách thành 2 tệp JSONL (nên tách riêng người nói hoặc giữ ít nhất 20% câu làm tập `dev`):
   - `train.jsonl`
   - `dev.jsonl`
   - Định dạng mỗi dòng:
     ```json
     {"audio": "clips/it_006.wav", "text": "trong dự án gần nhất em dùng postgresql làm cơ sở dữ liệu chính và redis để cache dữ liệu truy cập thường xuyên"}
     ```

## 2. Chạy fine-tune trên Google Colab GPU *(khuyến nghị)* hoặc Kaggle GPU

### Cách A — Google Colab (T4 / L4 / A100)

1. Tạo thư mục trên Google Drive tên **`hireus-vmi-it-asr`** gồm: thư mục `clips/`, `train.jsonl`, `dev.jsonl` và tệp [train_eliana_it.py](./train_eliana_it.py) *(hoặc nén tất cả thành 1 tệp `.zip` nếu muốn upload trực tiếp)*.
2. Mở [Google Colab](https://colab.research.google.com/) → **File → Upload notebook** → chọn [eliana_it_finetune_colab.ipynb](./eliana_it_finetune_colab.ipynb).
3. Vào **Runtime → Change runtime type → chọn T4 GPU** (hoặc L4/A100).
4. Chạy lần lượt 5 cell (**Runtime → Run all**). Notebook sẽ tự gắn Google Drive, trộn 200 câu VIVOS chống quên tiếng Việt, in **Baseline vs Best dev WER / IT recall**, rồi lưu thẳng tệp nén `eliana-2.0-vi-it-finetuned.tar.gz` vào `MyDrive/hireus-vmi-it-asr-output/`.

### Cách B — Kaggle GPU (T4 x2 / P100)

1. Tạo một **Kaggle Dataset** (ví dụ `hireus-vmi-it-asr`) gồm: thư mục `clips/`, `train.jsonl`, `dev.jsonl` và tệp [train_eliana_it.py](./train_eliana_it.py).
2. Upload notebook [eliana_it_finetune_kaggle.ipynb](./eliana_it_finetune_kaggle.ipynb) lên Kaggle, bật **Accelerator: GPU T4 x2** hoặc **P100** và bật Internet để tải trọng số gốc + tập VIVOS trộn chống quên tiếng Việt.
3. Chạy lần lượt các cell và tải tệp `/kaggle/working/eliana-2.0-vi-it-finetuned.tar.gz` trong tab **Output**.

## 3. Lắp checkpoint đã fine-tune vào HireUS VMI

Giải nén thư mục checkpoint về máy (chứa 3 tệp: `config.json`, `model.safetensors`, `units.model`) rồi khởi chạy cụm VMI với biến `ELIANA_MODEL`:

```bash
ELIANA_MODEL="$HOME/models/eliana-2.0-vi-it-finetuned" \
PORT=3001 ./scripts/start-vmi-local.sh --no-testbed
```

Hệ thống sẽ tự định tuyến:
- **Tiếng Việt (`vi`)** → `Eliana-ASR-2.0-vi` bản đã fine-tune (cổng `8002`).
- **Tiếng Anh (`en`)** → `faster-whisper small` với `VAD=true` (cổng `8001`).
- **Hậu xử lý chấm điểm cuối phiên** → `Qwen3-ASR 1.7B`.

## 4. Kiểm thử offline script huấn luyện

```bash
scripts/bench/envs/eliana-2.0-vi/bin/python -m unittest discover -s scripts/eliana-finetune -p 'test_*.py' -v
```
