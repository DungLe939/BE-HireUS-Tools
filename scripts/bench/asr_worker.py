"""Bộ nạp worker Qwen3-ASR 1.7B cục bộ phục vụ hậu xử lý bản chép cuối của VMI (`qwen_final_job.py`)."""
import contextlib
import resource
import time
from pathlib import Path

from audio_io import decode_mono

# Bản đồ mã engine cục bộ sang repo trọng số Hugging Face tương ứng.
IDS = {
    'qwen-1.7b': 'Qwen/Qwen3-ASR-1.7B',
}


def peak_mib(pid=None):
    """Lấy mức RAM đỉnh (MiB) của tiến trình hiện tại hoặc tiến trình con trên Linux."""
    if pid is None:
        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
    for line in Path(f'/proc/{pid}/status').read_text().splitlines():
        if line.startswith('VmHWM:'):
            return int(line.split()[1]) / 1024
    return None


@contextlib.contextmanager
def load_asr(engine):
    """Nạp model Qwen3-ASR một lần trên CPU (BF16) rồi giải phóng khi xong toàn bộ lượt."""
    if engine not in IDS:
        raise ValueError(f'Model chưa hỗ trợ: {engine}')

    import torch
    from qwen_asr import Qwen3ASRModel

    torch.set_num_threads(4)
    torch.set_num_interop_threads(1)

    # Dùng BF16 để giảm áp lực RAM trên CPU 16 GB.
    model = Qwen3ASRModel.from_pretrained(
        IDS[engine],
        dtype=torch.bfloat16,
        device_map='cpu',
        max_inference_batch_size=1,
        max_new_tokens=512,
    )

    def transcribe(path, lang):
        """Nhận diện một tệp ghi âm câu trả lời theo ngôn ngữ chỉ định hoặc tự phát hiện."""
        began = time.perf_counter()
        language = {'vi': 'Vietnamese', 'en': 'English', None: None}[lang]
        with torch.inference_mode():
            text = model.transcribe(audio=(decode_mono(path), 16000), language=language)[0].text
        return {'text': text.strip(), 'latency_ms': (time.perf_counter() - began) * 1000}

    yield transcribe, peak_mib
