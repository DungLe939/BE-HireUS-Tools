# Dịch vụ VieNeu thử nghiệm cho VMI

Dịch vụ thử thay Zonos trong môi trường VMI đã cấu hình. Alba đọc phiên Anh và
Nhật Phong đọc phiên Việt. Hai giọng được nạp vào RAM từ mẫu tham chiếu do người
vận hành cung cấp. API vẫn trả WAV PCM16 mono 44,1 kHz có kích thước hữu hạn.

Dùng VieNeu Turbo FP32 với checkout và lockfile theo
[hướng dẫn môi trường](../../scripts/bench/README.md), hoặc cài gói từ
[requirements.txt](./requirements.txt). Cần `ffmpeg` và môi trường VieNeu có
FastAPI, uvicorn, soxr, pydantic và httpx. Biến `VIENEU_REF_ALBA` và
`VIENEU_REF_NHAT_PHONG` trỏ tới hai WAV tham chiếu cục bộ. Không đặt WAV hay nội
dung phỏng vấn trong Git.

```bash
# Chạy tại backend/services/tts-vieneu với Python của venv VieNeu.
python -B -m uvicorn main:app --host 127.0.0.1 --port 1920 --no-access-log
```

Đặt `VMI_TTS_ENGINE=vieneu` trong môi trường chạy Nest để dùng thử. Khi biến này
chưa đặt, Nest dùng Zonos như trước. Dịch vụ VieNeu không có xác thực HTTP riêng
và chỉ dùng sau backend trong mạng nội bộ hoặc trên loopback.

## Chuẩn bị 2 tệp WAV tham chiếu giọng đọc

Đặt sẵn 2 tệp WAV tại thư mục mặc định (đã nằm trong `.gitignore`, dùng chung cho
cả `scripts/start-vmi-local.sh` và `docker-compose.vmi.yml`):

- `backend/scripts/bench/out/preview/voixa/nhat-phong.wav` — giọng tiếng Việt (`vi`).
- `backend/scripts/bench/out/preview/voixa/alba-en.wav` — giọng tiếng Anh (`en`).

*(Nếu lưu ở thư mục khác, trỏ `VIENEU_REF_NHAT_PHONG` và `VIENEU_REF_ALBA` khi chạy
local, hoặc đặt `VIENEU_REFS_DIR=/duong/dan/thu-muc` khi chạy Docker Compose.)*

Yêu cầu âm thanh: một người nói rõ ràng, không nhạc nền hoặc tạp âm lớn, độ dài
khuyến nghị **3–10 giây**, định dạng **WAV PCM 16-bit mono (`pcm_s16le`)**, tần số
`24000 Hz` hoặc `48000 Hz`. Có thể chuyển đổi nhanh từ tệp `.mp3`, `.m4a`, `.webm`
hoặc `.wav` bất kỳ bằng `ffmpeg`:

```bash
mkdir -p scripts/bench/out/preview/voixa
ffmpeg -y -i <file_giong_viet> -ac 1 -ar 24000 -c:a pcm_s16le -t 6 scripts/bench/out/preview/voixa/nhat-phong.wav
ffmpeg -y -i <file_giong_anh>  -ac 1 -ar 24000 -c:a pcm_s16le -t 6 scripts/bench/out/preview/voixa/alba-en.wav
chmod 644 scripts/bench/out/preview/voixa/*.wav
```

Chạy nhanh với Docker Compose (`--profile tts`):

```bash
VMI_TTS_ENGINE=vieneu docker compose -f docker-compose.vmi.yml --profile tts up --build
```
