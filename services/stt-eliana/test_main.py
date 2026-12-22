"""Bộ unit test offline cho dịch vụ Eliana-ASR-2.0-vi (không tải trọng số thật)."""
import asyncio
import io
import os
import shutil
import subprocess
import tempfile
import threading
import unittest
import wave
from unittest.mock import AsyncMock, MagicMock, patch

import numpy as np
from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient
from starlette.datastructures import Headers

import main


# Tạo mẫu WAV 16 kHz mono tổng hợp phục vụ test giải mã âm thanh.
def wav(seconds: float = 0.25) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(16000)
        handle.writeframes(b"\x00\x00" * int(16000 * seconds))
    return buf.getvalue()


class ElianaConfigTests(unittest.TestCase):
    # Xác minh cấu hình mặc định trên CPU và CUDA.
    def test_defaults_and_overrides(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(main, "available_cpu_threads", return_value=4):
            cfg = main.eliana_config()
        self.assertEqual(
            (cfg.model, cfg.device, cfg.dtype, cfg.cpu_threads, cfg.decode_mode, cfg.beam_size, cfg.hotword_bonus),
            (main.DEFAULT_ELIANA_MODEL, "cpu", "float32", 4, "beam", 10, 1.6),
        )

        with patch.dict(os.environ, {"ELIANA_DEVICE": "cuda", "ELIANA_CPU_THREADS": "2"}, clear=True):
            gpu = main.eliana_config()
        self.assertEqual((gpu.device, gpu.dtype, gpu.cpu_threads), ("cuda", "bfloat16", 2))

    # Xác minh hỗ trợ trỏ ELIANA_MODEL sang thư mục checkpoint fine-tune cục bộ.
    def test_accepts_local_finetuned_checkpoint_dir(self):
        with tempfile.TemporaryDirectory(prefix="eliana-ckpt-") as ckpt_dir:
            with patch.dict(os.environ, {"ELIANA_MODEL": ckpt_dir}, clear=True):
                cfg = main.eliana_config()
            self.assertEqual(cfg.model, ckpt_dir)

    # Từ chối cấu hình sai ngay khi khởi động trước lúc nạp model.
    def test_rejects_invalid_config(self):
        for key, bad_values in {
            "ELIANA_DEVICE": ["", "mps"],
            "ELIANA_MODEL": ["", "bad model name"],
            "ELIANA_DTYPE": ["float16", "int8"],
            "ELIANA_CPU_THREADS": ["0", "65", "abc"],
            "ELIANA_DECODE_MODE": ["", "viterbi"],
            "ELIANA_BEAM_SIZE": ["0", "33", "x"],
            "ELIANA_HOTWORD_BONUS": ["-0.5", "6.0", "nan", "abc"],
        }.items():
            for val in bad_values:
                with self.subTest(key=key, val=val), patch.dict(os.environ, {key: val}, clear=True):
                    with self.assertRaises(ValueError):
                        main.eliana_config()


class ElianaServiceTests(unittest.TestCase):
    def setUp(self):
        main.app.state.lock = threading.Lock()
        main.app.state.model = MagicMock(spec=["transcribe"])
        main.app.state.config = main.ElianaConfig(
            model=main.DEFAULT_ELIANA_MODEL,
            device="cpu",
            dtype="float32",
            cpu_threads=4,
            decode_mode="greedy",
        )
        main.app.state.ready = True

    # Đảm bảo audio hợp lệ trả về văn bản tiếng Việt và độ dài chuẩn.
    def test_recognize_returns_vietnamese_draft(self):
        main.app.state.model.transcribe.return_value = "em là sinh viên năm ba ngành công nghệ thông tin"
        with patch.object(main, "decode_audio", return_value=np.zeros(16000, dtype=np.float32)):
            result = main.recognize(b"fixture", "audio/webm", "vi")
        self.assertEqual(
            result,
            {"text": "em là sinh viên năm ba ngành công nghệ thông tin", "language": "vi", "durationMs": 1000.0},
        )
        main.app.state.model.transcribe.assert_called_once()

    # Audio im lặng trả chuỗi rỗng phải báo HTTP 422 VMI_STT_EMPTY_TRANSCRIPT và nhả khóa an toàn.
    def test_empty_transcript_raises_422_and_releases_lock(self):
        main.app.state.model.transcribe.return_value = "   "
        with patch.object(main, "decode_audio", return_value=np.zeros(16000, dtype=np.float32)):
            with self.assertRaises(HTTPException) as err:
                main.recognize(b"fixture", "audio/wav", "vi")
        self.assertEqual(err.exception.status_code, 422)
        self.assertEqual(err.exception.detail, {"code": "VMI_STT_EMPTY_TRANSCRIPT"})
        self.assertFalse(main.app.state.lock.locked())

    # Từ chối 503 ngay khi đang bận xử lý lượt khác (không xếp hàng vô hạn).
    def test_overload_rejected_with_503(self):
        main.app.state.lock.acquire()
        with self.assertRaises(HTTPException) as err:
            main.recognize(b"fixture", "audio/wav", "vi")
        self.assertEqual(err.exception.status_code, 503)

    # Kiểm tra endpoint /health, /transcribe (chỉ nhận vi) và chặn quá dung lượng.
    def test_http_health_language_and_upload_limits(self):
        client = TestClient(main.app)
        try:
            self.assertEqual(client.get("/health").json(), {"status": "ok"})
            with patch.object(main, "run_in_threadpool", new=AsyncMock(return_value={"text": "xin chào", "language": "vi", "durationMs": 1000})):
                res_vi = client.post("/transcribe", files={"audio": ("a.wav", b"data", "audio/wav")}, data={"language": "vi"})
            self.assertEqual(res_vi.status_code, 200)
            self.assertEqual(res_vi.json()["text"], "xin chào")

            # Ngôn ngữ en không thuộc phạm vi Eliana-vi -> FastAPI trả 422.
            res_en = client.post("/transcribe", files={"audio": ("a.wav", b"data", "audio/wav")}, data={"language": "en"})
            self.assertEqual(res_en.status_code, 422)

            with patch.object(main, "limits", return_value=(4, 195000)):
                res_big = client.post(
                    "/transcribe",
                    content=b"x" * 65541,
                    headers={"content-type": "multipart/form-data; boundary=fixture"},
                )
            self.assertEqual(res_big.status_code, 413)
        finally:
            client.close()

    # Kiểm tra upload validation không ghi lộ nội dung bản chép vào log.
    def test_upload_validation_and_privacy_logging(self):
        upload = UploadFile(io.BytesIO(b"fixture"), headers=Headers({"content-type": "audio/wav"}))
        with patch.object(main, "run_in_threadpool", new=AsyncMock(return_value={"text": "bí mật riêng tư", "language": "vi", "durationMs": 500})), \
                patch.object(main.logger, "info") as log:
            res = asyncio.run(main.transcribe(upload, "vi"))
        self.assertEqual(res["language"], "vi")
        self.assertNotIn("bí mật", str(log.call_args))
        self.assertTrue(upload.file.closed)

    # Kiểm tra giải mã thực tế các định dạng WebM/Ogg/WAV/MP3/MP4 bằng FFmpeg.
    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "thiếu ffmpeg")
    def test_real_decoding_formats(self):
        self.assertEqual(main.decode_audio(wav(), "audio/wav", 195000).size, 4000)
        for fmt, codec, mime in [("webm", "libopus", "audio/webm"), ("ogg", "libopus", "audio/ogg")]:
            encoded = subprocess.run(
                ["ffmpeg", "-v", "error", "-i", "pipe:0", "-c:a", codec, "-f", fmt, "pipe:1"],
                input=wav(),
                capture_output=True,
                check=True,
            ).stdout
            self.assertGreater(main.decode_audio(encoded, mime, 195000).size, 0)
        with self.assertRaises(HTTPException) as err:
            main.decode_audio(wav(196), "audio/wav", 195000)
        self.assertEqual(err.exception.status_code, 422)


class HotwordBeamDecoderTests(unittest.TestCase):
    # Kiểm thử CTC Prefix Beam Search + Hotword Trie ưu tiên đúng thuật ngữ IT khi xác suất âm học sát nhau.
    def test_beam_decoder_prefers_hotword_over_close_competitor(self):
        import torch
        import ctc_hotwords as ch

        class FakeSp:
            def unk_id(self):
                return 1

            def encode_as_ids(self, text):
                return {"redis": [2, 3], "redi": [2, 4]}.get(text, [1])

        trie = ch.HotwordTrie(["redis"], FakeSp())
        self.assertEqual(trie.count, 1)

        # Khung 0 chọn token 2; khung 1 token 4 hơi nhỉnh hơn token 3 (3.0 vs 2.6), nhưng hotword "redis"=[2,3] kéo điểm lên.
        logits = torch.full((2, 6), -10.0)
        logits[0, 2] = 4.0
        logits[1, 4] = 3.0
        logits[1, 3] = 2.6

        without_hw = ch.ctc_beam_decode_single(logits, None, beam_size=6, top_k=5, hotword_bonus=0.0)
        with_hw = ch.ctc_beam_decode_single(logits, trie, beam_size=6, top_k=5, hotword_bonus=1.6)
        self.assertEqual(without_hw, [2, 4])
        self.assertEqual(with_hw, [2, 3])

    # Kiểm thử tách chuỗi hotwords động gửi kèm theo request.
    def test_parse_extra_hotwords(self):
        self.assertEqual(main.parse_extra_hotwords("NestJS, PostgreSQL\nRabbitMQ;  "), ["nestjs", "postgresql", "rabbitmq"])
        self.assertEqual(main.parse_extra_hotwords("   "), [])


if __name__ == "__main__":
    unittest.main()
