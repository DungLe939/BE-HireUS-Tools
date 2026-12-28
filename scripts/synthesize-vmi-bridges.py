"""Script tổng hợp hàng loạt các tệp WAV câu đệm chuyển tiếp VMI bằng VieNeu-TTS v3-turbo (offline CPU).

Chạy bằng venv `backend/scripts/bench/envs/vieneu-turbo-fp32/bin/python`:
    HF_HOME=backend/scripts/bench/envs/models HF_HUB_OFFLINE=1 \\
    backend/scripts/bench/envs/vieneu-turbo-fp32/bin/python backend/scripts/synthesize-vmi-bridges.py \\
      --manifest /tmp/hireus-vmi-bridges-seed/input.json \\
      --out-dir /tmp/hireus-vmi-bridges-seed
"""

from __future__ import annotations

import argparse
import io
import json
import os
import sys
import time
import wave
from pathlib import Path

import numpy as np
import soxr

# Dùng tần số gốc 24kHz PCM16 mono của VieNeu giúp giảm gần một nửa dung lượng WAV (tải cực nhanh trên web) mà giữ nguyên chất lượng giọng.
WAV_HZ = 24000
VOICE_BY_LANG = {
    "vi": "nhat-phong",
    "en": "alba",
}


def encode_wav(samples, sample_rate: int) -> tuple[bytes, int]:
    """Đổi tần số sang 44.1kHz PCM16 mono chuẩn VMI và trả về (bytes, duration_ms)."""
    signal = np.asarray(samples, dtype=np.float32)
    if signal.ndim != 1 or not 0 < signal.size <= sample_rate * 60 or not np.isfinite(signal).all():
        raise ValueError("Dạng sóng sinh ra từ VieNeu không hợp lệ.")
    if sample_rate != WAV_HZ:
        signal = soxr.resample(signal, sample_rate, WAV_HZ)
    pcm = (np.clip(signal, -1.0, 1.0) * 32767).astype("<i2")
    duration_ms = max(1, int(round((pcm.size / WAV_HZ) * 1000)))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(WAV_HZ)
        wav.writeframes(pcm.tobytes())
    return buf.getvalue(), duration_ms


def main() -> int:
    """Nạp VieNeu TTS một lần và sinh toàn bộ tệp WAV cho danh mục câu đệm đầu vào."""
    parser = argparse.ArgumentParser(description="Tổng hợp sẵn WAV câu đệm VMI bằng VieNeu TTS.")
    parser.add_argument("--manifest", required=True, help="Đường dẫn file JSON danh sách câu đệm đầu vào.")
    parser.add_argument("--out-dir", required=True, help="Thư mục đầu ra lưu WAV và manifest kết quả.")
    parser.add_argument("--force", action="store_true", help="Tổng hợp lại kể cả tệp WAV đã tồn tại.")
    args = parser.parse_args()

    backend_dir = Path(__file__).resolve().parent.parent
    ref_alba = os.environ.get(
        "VIENEU_REF_ALBA",
        str(backend_dir / "scripts/bench/out/preview/voixa/alba-en.wav"),
    )
    ref_nhat_phong = os.environ.get(
        "VIENEU_REF_NHAT_PHONG",
        str(backend_dir / "scripts/bench/out/preview/voixa/nhat-phong.wav"),
    )
    if not Path(ref_alba).is_file() or not Path(ref_nhat_phong).is_file():
        print("[Lỗi] Không tìm thấy mẫu giọng tham chiếu Alba hoặc Nhật Phong.", file=sys.stderr)
        return 1

    items = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    # Chỉ nạp VieNeu TTS khi có ít nhất 1 tệp cần tổng hợp mới.
    need_tts = args.force or any(
        not (out_dir / item["language"] / f'{item["id"]}.wav').is_file()
        for item in items
    )

    tts = None
    if need_tts:
        t0 = time.perf_counter()
        from vieneu import Vieneu

        tts = Vieneu(mode="v3turbo", backend="onnx", device="cpu", precision="fp32", threads=4)
        tts.add_voice("alba", ref_alba, save=False, denoise=False)
        tts.add_voice("nhat-phong", ref_nhat_phong, save=False, denoise=False)
        print(f"[INFO] Đã nạp VieNeu v3-turbo ONNX trong {time.perf_counter() - t0:.2f}s", flush=True)

    results = []
    started_all = time.perf_counter()
    for idx, item in enumerate(items, start=1):
        lang = item["language"]
        bridge_id = item["id"]
        group = item["group"]
        text = item["text"]
        voice = VOICE_BY_LANG[lang]
        wav_path = out_dir / lang / f"{bridge_id}.wav"
        wav_path.parent.mkdir(parents=True, exist_ok=True)

        if not args.force and wav_path.is_file() and wav_path.stat().st_size > 44:
            with wave.open(str(wav_path), "rb") as w:
                duration_ms = max(1, int(round((w.getnframes() / w.getframerate()) * 1000)))
            byte_size = wav_path.stat().st_size
            status = "cached"
        else:
            assert tts is not None
            t_item = time.perf_counter()
            samples = tts.infer(text, voice=voice, apply_watermark=False)
            rate = tts.sample_rate
            wav_bytes, duration_ms = encode_wav(samples, rate)
            wav_path.write_bytes(wav_bytes)
            byte_size = len(wav_bytes)
            status = f"tts {time.perf_counter() - t_item:.2f}s"

        results.append(
            {
                "language": lang,
                "bridge_id": bridge_id,
                "group_name": group,
                "text": text,
                "voice": voice,
                "storage_path": f"{lang}/{bridge_id}.wav",
                "local_path": str(wav_path),
                "byte_size": byte_size,
                "duration_ms": duration_ms,
                "tts_engine": "vieneu-v3-turbo",
            }
        )
        if idx % 10 == 0 or idx == len(items):
            print(
                f"[{idx:02d}/{len(items)}] {lang}/{bridge_id} ({duration_ms}ms, {byte_size // 1024}KB) [{status}]",
                flush=True,
            )

    summary_path = out_dir / "manifest.json"
    summary_path.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    total_kb = sum(r["byte_size"] for r in results) / 1024
    print(
        f"[OK] Hoàn tất {len(results)} tệp WAV ({total_kb / 1024:.2f} MB) trong {time.perf_counter() - started_all:.1f}s -> {summary_path}",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
