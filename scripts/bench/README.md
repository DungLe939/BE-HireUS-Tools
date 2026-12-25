# Môi trường Python cục bộ và worker hậu xử lý Qwen3-ASR cho VMI

Chạy từ thư mục `backend/`. Toàn bộ venv (`envs/`), trọng số (`envs/models/`),
mẫu giọng tham chiếu và thư mục đầu ra (`out/`) đều nằm trong danh sách Git bỏ qua.

> **Lưu ý `backend/tsconfig.json`:** Mục `"exclude"` đã thêm `"scripts/bench/envs"`
> để `npx tsc --noEmit --incremental false` không quét nhầm các tệp `.ts` đi kèm
> trong thư viện Python `gradio` khi cài venv VieNeu cục bộ trên máy.

## 1. Cài đặt các môi trường dịch vụ giọng nói cục bộ

```bash
b=scripts/bench

# 1. Whisper small (tiếng Anh en & dự phòng)
uv venv --python 3.12 "$b/envs/faster-whisper-small"
uv pip install --python "$b/envs/faster-whisper-small/bin/python" -r services/stt-whisper/requirements.txt

# 2. SilverLotus-ASR-v1.0 / Eliana (tiếng Việt vi + 587 từ khóa IT)
uv venv --python 3.12 "$b/envs/eliana-2.0-vi"
uv pip install --python "$b/envs/eliana-2.0-vi/bin/python" -r services/stt-eliana/requirements.txt

# 3. Qwen3-ASR 1.7B (hậu xử lý bản chép cuối chính xác cho báo cáo)
uv venv --python 3.12 "$b/envs/qwen-1.7b"
uv pip install --python "$b/envs/qwen-1.7b/bin/python" \
  --index-url https://download.pytorch.org/whl/cpu -r "$b/requirements-torch-cpu.txt"
uv pip install --python "$b/envs/qwen-1.7b/bin/python" -r "$b/requirements-qwen-asr.txt"

# 4. VieNeu TTS v3-turbo (giọng đọc câu hỏi VI/EN)
git clone https://github.com/pnnbao97/VieNeu-TTS.git "$b/envs/sources/VieNeu-TTS"
git -C "$b/envs/sources/VieNeu-TTS" checkout 512de867d49b883d50cc47989c445d070f62362f
UV_PROJECT_ENVIRONMENT="$(realpath -m "$b/envs/vieneu-turbo-fp32")" uv sync \
  --project "$b/envs/sources/VieNeu-TTS" --python 3.12 --locked --no-dev
# Hoặc cài trực tiếp bằng pip theo danh mục gói chuẩn của dịch vụ:
# uv pip install --python "$b/envs/vieneu-turbo-fp32/bin/python" -r services/tts-vieneu/requirements.txt
```

## 2. Worker hậu xử lý bản chép cuối (`qwen_final_job.py`)

`QwenFinalSttProvider` trong NestJS tự gọi `scripts/bench/qwen_final_job.py` khi
`VMI_QWEN_FINAL_ENABLED=true` và không cấu hình `QWEN_ASR_BASE_URL` từ xa. Có thể
chạy thử thủ công từ `backend/`:

```bash
qwen="scripts/bench/envs/qwen-1.7b/bin/python"
job=$("$qwen" -B scripts/bench/qwen_final_job.py enqueue --language vi /path/to/answer.wav)
HF_HUB_OFFLINE=1 HF_HOME="scripts/bench/envs/models" "$qwen" -B scripts/bench/qwen_final_job.py run "$job"
```

Chạy kiểm thử đơn vị (mock hoàn toàn, không tải model):

```bash
python3 -B -m unittest discover -s scripts/bench -p 'test_*.py' -v
```
