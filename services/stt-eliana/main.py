"""Dịch vụ Eliana-ASR-2.0-vi chạy loopback cho nhận diện giọng nói tiếng Việt (VMI). Không ghi log nội dung audio/transcript."""
import asyncio
import gc
import json
import logging
import os
import re
import shutil
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from time import perf_counter
from typing import Literal

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from starlette.responses import JSONResponse

HARD_MAX_BYTES = 15 * 1024 * 1024
SAMPLE_RATE = 16000
# Mặc định dùng SilverLotus-ASR-v1.0 (bản fine-tune chuyên thuật ngữ IT Việt–Anh đã công bố trên Hugging Face).
DEFAULT_ELIANA_MODEL = "Chocov1c/SilverLotus-ASR-v1.0"
DEFAULT_HOTWORDS_PATH = Path(__file__).resolve().parent / "it_hotwords.txt"
MIME = re.compile(r"audio/(webm|ogg|wav|x-wav|mpeg|mp3|mp4|m4a|x-m4a)(?:\s*;[^\r\n]*)?", re.I)
logger = logging.getLogger("vmi.stt.eliana")


# Đọc và kiểm tra giới hạn dung lượng và thời lượng tệp âm thanh đồng bộ với NestJS Backend.
def limits():
    try:
        max_bytes = int(os.environ.get("VMI_AUDIO_MAX_BYTES", str(HARD_MAX_BYTES)))
        max_ms = int(os.environ.get("VMI_AUDIO_MAX_DURATION_MS", "195000"))
        if not 1 <= max_bytes <= HARD_MAX_BYTES or not 180000 <= max_ms <= 600000:
            raise ValueError()
        return max_bytes, max_ms
    except ValueError:
        raise RuntimeError("Cấu hình giới hạn audio không hợp lệ.") from None


# Tạo phản hồi lỗi chuẩn hóa theo mã nghiệp vụ VMI (không rò rỉ đường dẫn hay stack trace).
def failure(status: int, code: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code})


# Tự giới hạn số luồng CPU khả dụng (tối đa 4) để chừa tài nguyên cho NestJS và giải mã FFmpeg.
def available_cpu_threads() -> int:
    visible = getattr(os, "process_cpu_count", os.cpu_count)() or 1
    try:
        visible = min(visible, len(os.sched_getaffinity(0)))
    except AttributeError:
        pass
    try:
        quota, period = Path("/sys/fs/cgroup/cpu.max").read_text().split()
        if quota != "max":
            visible = min(visible, max(1, int(quota) // int(period)))
    except (OSError, ValueError):
        pass
    return max(1, min(4, visible))


@dataclass(frozen=True)
class ElianaConfig:
    model: str
    device: str
    dtype: str
    cpu_threads: int
    cache_dir: str | None = None
    decode_mode: str = "beam"
    beam_size: int = 10
    hotword_bonus: float = 1.6
    hotwords_file: str | None = None


# Đọc cấu hình Eliana-ASR từ biến môi trường; chấp nhận cả Hugging Face repo id lẫn thư mục checkpoint fine-tune cục bộ.
def eliana_config() -> ElianaConfig:
    device = os.environ.get("ELIANA_DEVICE", "cpu").strip().lower()
    if device not in ("cpu", "cuda"):
        raise ValueError("ELIANA_DEVICE không hợp lệ (chỉ nhận cpu hoặc cuda).")

    model = os.environ.get("ELIANA_MODEL", DEFAULT_ELIANA_MODEL).strip()
    if not model:
        raise ValueError("ELIANA_MODEL không được để trống.")
    if not Path(model).is_dir() and not re.fullmatch(r"[\w.-]+/[\w.-]+", model):
        raise ValueError("ELIANA_MODEL phải là đường dẫn thư mục checkpoint cục bộ hoặc repo owner/name.")

    default_dtype = "bfloat16" if device == "cuda" else "float32"
    dtype = os.environ.get("ELIANA_DTYPE", default_dtype).strip().lower()
    if dtype not in ("float32", "bfloat16"):
        raise ValueError("ELIANA_DTYPE chỉ nhận float32 hoặc bfloat16.")

    raw_threads = os.environ.get("ELIANA_CPU_THREADS", str(available_cpu_threads())).strip()
    if not re.fullmatch(r"[0-9]+", raw_threads) or not 1 <= int(raw_threads) <= 64:
        raise ValueError("ELIANA_CPU_THREADS không hợp lệ (phải từ 1 đến 64).")

    decode_mode = os.environ.get("ELIANA_DECODE_MODE", "beam").strip().lower()
    if decode_mode not in ("beam", "greedy"):
        raise ValueError("ELIANA_DECODE_MODE chỉ nhận beam hoặc greedy.")

    raw_beam = os.environ.get("ELIANA_BEAM_SIZE", "10").strip()
    if not re.fullmatch(r"[0-9]+", raw_beam) or not 1 <= int(raw_beam) <= 32:
        raise ValueError("ELIANA_BEAM_SIZE không hợp lệ (phải từ 1 đến 32).")

    raw_bonus = os.environ.get("ELIANA_HOTWORD_BONUS", "1.6").strip()
    try:
        hotword_bonus = float(raw_bonus)
    except ValueError:
        raise ValueError("ELIANA_HOTWORD_BONUS phải là số thực.") from None
    if not np.isfinite(hotword_bonus) or not 0.0 <= hotword_bonus <= 5.0:
        raise ValueError("ELIANA_HOTWORD_BONUS phải nằm trong khoảng 0.0 đến 5.0.")

    if "ELIANA_HOTWORDS_FILE" in os.environ:
        raw_hw = os.environ["ELIANA_HOTWORDS_FILE"].strip()
        hotwords_file = raw_hw or None
    else:
        hotwords_file = str(DEFAULT_HOTWORDS_PATH) if DEFAULT_HOTWORDS_PATH.is_file() else None

    cache_dir = os.environ.get("ELIANA_MODEL_CACHE", "").strip() or None
    return ElianaConfig(
        model=model,
        device=device,
        dtype=dtype,
        cpu_threads=int(raw_threads),
        cache_dir=cache_dir,
        decode_mode=decode_mode,
        beam_size=int(raw_beam),
        hotword_bonus=hotword_bonus,
        hotwords_file=hotwords_file,
    )


# Tách chuỗi hotwords động truyền theo từng request (phân tách bằng dấu phẩy hoặc xuống dòng).
def parse_extra_hotwords(raw: object) -> list[str]:
    if not isinstance(raw, str) or not raw.strip():
        return []
    parts = re.split(r"[,\n;]+", raw)
    return [part.strip().lower() for part in parts if part.strip()][:128]


# Nạp model Eliana-ASR một lần duy nhất khi khởi động service.
def create_model(config: ElianaConfig):
    from tqdm import tqdm

    tqdm.set_lock(threading.RLock())
    from eliana_asr import ElianaASR

    return ElianaASR.from_pretrained(
        config.model,
        device=config.device,
        dtype=config.dtype,
        cache_dir=config.cache_dir,
        num_threads=config.cpu_threads,
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        raise RuntimeError("Cần cài đặt ffmpeg và ffprobe trong PATH.")
    limits()
    app.state.config = eliana_config()
    model = create_model(app.state.config)
    executor = None
    try:
        executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="vmi-eliana")
        app.state.executor = executor
        app.state.dispatch_lock = threading.Lock()
        app.state.model = model
        app.state.lock = threading.Lock()
        # Nạp sẵn danh sách hotwords chuyên ngành IT thành Trie một lần duy nhất khi khởi động.
        base_words: list[str] = []
        hotword_trie = None
        if app.state.config.decode_mode == "beam" and app.state.config.hotwords_file:
            from ctc_hotwords import HotwordTrie, load_hotwords_file

            base_words = load_hotwords_file(Path(app.state.config.hotwords_file))
            if base_words:
                hotword_trie = HotwordTrie(base_words, model.units._processor)
        app.state.base_hotwords = base_words
        app.state.hotword_trie = hotword_trie
        app.state.ready = True
        yield
    finally:
        app.state.ready = False
        if executor is not None:
            executor.shutdown(wait=True, cancel_futures=True)
        for name in ("model", "executor", "dispatch_lock", "lock", "config", "base_hotwords", "hotword_trie"):
            if hasattr(app.state, name):
                delattr(app.state, name)
        del model
        gc.collect()


# Chạy suy luận trong 1 worker thread duy nhất; từ chối ngay 503 nếu đang quá tải để tránh nghẽn hàng đợi.
async def run_in_threadpool(operation, *args):
    gate = app.state.dispatch_lock
    if not gate.acquire(blocking=False):
        raise failure(503, "VMI_STT_UNAVAILABLE")
    try:
        future = app.state.executor.submit(operation, *args)
    except Exception:
        gate.release()
        raise
    future.add_done_callback(lambda _: gate.release())
    return await asyncio.wrap_future(future)


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None)


class UploadLimitMiddleware:
    """Giới hạn dung lượng multipart trước khi parse để chống tràn RAM; không ghi log nội dung."""

    def __init__(self, application):
        self.application = application

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope.get("path") != "/transcribe":
            return await self.application(scope, receive, send)
        max_bytes, _ = limits()
        cap = max_bytes + 65536
        data = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            if len(data) + len(chunk) > cap:
                return await JSONResponse(
                    status_code=413, content={"detail": {"code": "VMI_STT_AUDIO_TOO_LARGE"}}
                )(scope, receive, send)
            data.extend(chunk)
            if not message.get("more_body", False):
                break
        sent = False

        async def bounded_receive():
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": bytes(data), "more_body": False}
            return await receive()

        return await self.application(scope, bounded_receive, send)


app.add_middleware(UploadLimitMiddleware)


# Xác thực container bằng ffprobe rồi giải mã về PCM float32 mono 16 kHz bằng ffmpeg (hỗ trợ WebM/Ogg/WAV/MP3/M4A).
def decode_audio(data: bytes, mime: str, max_ms: int) -> np.ndarray:
    try:
        info = json.loads(
            subprocess.run(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-protocol_whitelist",
                    "cache,pipe",
                    "-read_ahead_limit",
                    "-1",
                    "-i",
                    "cache:pipe:0",
                    "-show_entries",
                    "format=format_name:stream=codec_type",
                    "-of",
                    "json",
                ],
                input=data,
                capture_output=True,
                timeout=10,
                check=True,
            ).stdout
        )
        container = info.get("format", {}).get("format_name", "")
        streams = info.get("streams", [])
        if not streams or any(stream.get("codec_type") != "audio" for stream in streams):
            raise ValueError()
        kind = mime.split(";", 1)[0].strip().lower()
        expected = {
            "audio/webm": "matroska,webm",
            "audio/ogg": "ogg",
            "audio/wav": "wav",
            "audio/x-wav": "wav",
            "audio/mpeg": "mp3",
            "audio/mp3": "mp3",
            "audio/mp4": "mov,mp4,m4a,3gp,3g2,mj2",
            "audio/m4a": "mov,mp4,m4a,3gp,3g2,mj2",
            "audio/x-m4a": "mov,mp4,m4a,3gp,3g2,mj2",
        }
        if container != expected.get(kind):
            raise ValueError()
        pcm = subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-protocol_whitelist",
                "cache,pipe",
                "-read_ahead_limit",
                "-1",
                "-i",
                "cache:pipe:0",
                "-map",
                "0:a:0",
                "-vn",
                "-t",
                str(max_ms / 1000 + 0.1),
                "-ac",
                "1",
                "-ar",
                str(SAMPLE_RATE),
                "-f",
                "f32le",
                "pipe:1",
            ],
            input=data,
            capture_output=True,
            timeout=10,
            check=True,
        ).stdout
        samples = np.frombuffer(pcm, dtype="<f4").copy()
    except subprocess.TimeoutExpired:
        raise failure(504, "VMI_STT_TIMEOUT") from None
    except (subprocess.SubprocessError, ValueError, KeyError, TypeError):
        raise failure(415, "VMI_STT_UNSUPPORTED_AUDIO") from None
    if not samples.size or not np.isfinite(samples).all():
        raise failure(415, "VMI_STT_UNSUPPORTED_AUDIO")
    if samples.size * 1000 / SAMPLE_RATE > max_ms:
        raise failure(422, "VMI_STT_AUDIO_TOO_LONG")
    return samples


# Giải mã âm thanh và chạy Eliana-ASR-2.0-vi (hỗ trợ CTC Beam Search + Hotwords IT hoặc Greedy).
def recognize(data: bytes, mime: str, language: str, extra_hotwords: list[str] | None = None):
    if not app.state.lock.acquire(blocking=False):
        raise failure(503, "VMI_STT_UNAVAILABLE")
    try:
        _, max_ms = limits()
        samples = decode_audio(data, mime, max_ms)
        cfg = getattr(app.state, "config", None)
        use_beam = cfg is not None and cfg.decode_mode == "beam" and hasattr(app.state.model, "units")
        if use_beam:
            from ctc_hotwords import HotwordTrie, transcribe_with_hotwords

            trie = getattr(app.state, "hotword_trie", None)
            if extra_hotwords:
                merged = [*getattr(app.state, "base_hotwords", []), *extra_hotwords]
                trie = HotwordTrie(merged, app.state.model.units._processor)
            text = transcribe_with_hotwords(
                app.state.model,
                samples,
                trie=trie,
                beam_size=cfg.beam_size,
                hotword_bonus=cfg.hotword_bonus,
            ).strip()
        else:
            text = str(app.state.model.transcribe(samples, sample_rate=SAMPLE_RATE)).strip()
        if not text:
            raise failure(422, "VMI_STT_EMPTY_TRANSCRIPT")
        return {"text": text, "language": language, "durationMs": samples.size * 1000 / SAMPLE_RATE}
    except HTTPException:
        raise
    except Exception:
        raise failure(503, "VMI_STT_UNAVAILABLE") from None
    finally:
        app.state.lock.release()


@app.get("/health")
async def health():
    if not getattr(app.state, "ready", False):
        raise failure(503, "VMI_STT_UNAVAILABLE")
    return {"status": "ok"}


@app.post("/transcribe")
async def transcribe(
    audio: UploadFile = File(...),
    language: Literal["vi"] = Form(...),
    hotwords: str = Form(default=""),
):
    began = perf_counter()
    try:
        mime = audio.content_type or ""
        if not MIME.fullmatch(mime):
            raise failure(415, "VMI_STT_UNSUPPORTED_AUDIO")
        max_bytes, _ = limits()
        data = await audio.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise failure(413, "VMI_STT_AUDIO_TOO_LARGE")
        if not data:
            raise failure(400, "VMI_STT_EMPTY_AUDIO")
        extra = parse_extra_hotwords(hotwords)
        return await run_in_threadpool(recognize, data, mime, language, extra or None)
    finally:
        await audio.close()
        logger.info("event=stt_eliana durationMs=%.3f", (perf_counter() - began) * 1000)
