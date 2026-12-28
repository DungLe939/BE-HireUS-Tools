# VMI SilverLotus-ASR-v1.0 / Eliana STT (Tiếng Việt)

Dịch vụ FastAPI chạy loopback (mặc định cổng `8002`) chuyên nhận diện giọng nói **tiếng Việt (`language=vi`)** cho luồng phỏng vấn thời gian thực VMI bằng model fine-tune IT **`Chocov1c/SilverLotus-ASR-v1.0`** (dựa trên `nhathoangdev/Eliana-ASR-2.0-vi`, kết hợp CTC Prefix Beam Search + **587 từ khóa IT** trong `it_hotwords.txt`), trong khi `stt-whisper` (cổng `8001`) tiếp tục đảm nhiệm **tiếng Anh (`language=en`)** và dự phòng khi dịch vụ này tắt.

## Biến môi trường

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `ELIANA_MODEL` | `Chocov1c/SilverLotus-ASR-v1.0` | Repo Hugging Face hoặc **đường dẫn thư mục checkpoint cục bộ** (chứa `config.json`, `model.safetensors`, `units.model`) |
| `ELIANA_DEVICE` | `cpu` | `cpu` hoặc `cuda` |
| `ELIANA_DTYPE` | `float32` (CPU) / `bfloat16` (CUDA) | Độ chính xác chạy suy luận (`float32` hoặc `bfloat16`) |
| `ELIANA_CPU_THREADS` | Tự giới hạn tối đa `4` | Số luồng CPU cho PyTorch (`1..64`) |
| `ELIANA_DECODE_MODE` | `beam` | `beam` (CTC Prefix Beam Search + Hotwords IT) hoặc `greedy` |
| `ELIANA_BEAM_SIZE` | `10` | Độ rộng tia Beam Search (`1..32`) |
| `ELIANA_HOTWORD_BONUS` | `1.6` | Điểm thưởng cho từ khóa IT trong `it_hotwords.txt` (`0.0..5.0`) |
| `ELIANA_HOTWORDS_FILE` | `it_hotwords.txt` | Tệp từ điển chuyên ngành mặc định (đặt rỗng để tắt) |
| `ELIANA_MODEL_CACHE` | *(dùng `HF_HOME`)* | Thư mục cache trọng số Hugging Face |
| `VMI_AUDIO_MAX_BYTES` | `15728640` (15 MiB) | Giới hạn dung lượng upload đồng bộ với NestJS |
| `VMI_AUDIO_MAX_DURATION_MS` | `195000` (195 giây) | Giới hạn thời lượng ghi âm đồng bộ với NestJS |

## Khởi chạy cục bộ

```bash
HF_HOME=scripts/bench/envs/models \
HF_HUB_OFFLINE=1 \
ELIANA_MODEL=Chocov1c/SilverLotus-ASR-v1.0 \
scripts/bench/envs/eliana-2.0-vi/bin/python -B -m uvicorn --app-dir services/stt-eliana main:app --host 127.0.0.1 --port 8002 --no-access-log
```

## Kiểm thử offline

```bash
scripts/bench/envs/eliana-2.0-vi/bin/python -m unittest discover -s services/stt-eliana -p 'test_*.py' -v
```

> **Lưu ý giấy phép:** Trọng số `Eliana-ASR-2.0-vi` phát hành theo giấy phép `CC BY-NC-SA 4.0` (phi thương mại, phù hợp cho đồ án học thuật); encoder gốc theo `Apache 2.0`.
