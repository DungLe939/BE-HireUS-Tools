"""Script fine-tune Eliana-ASR-2.0-vi bằng CTC loss cho từ chuyên ngành IT Việt–Anh (chạy tốt trên Kaggle T4/P100 GPU)."""
from __future__ import annotations

import argparse
import json
import math
import random
import re
import subprocess
import time
from pathlib import Path
from typing import Iterable

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from torch.utils.data import DataLoader, Dataset

SAMPLE_RATE = 16000
MAX_AUDIO_SECONDS = 28.0
DEFAULT_BASE_MODEL = "nhathoangdev/Eliana-ASR-2.0-vi"

# Danh sách thuật ngữ IT cốt lõi dùng để đo độ phủ nhận diện (IT term recall) sau mỗi epoch.
DEFAULT_IT_TERMS = (
    "postgresql", "redis", "cache", "caching", "rest", "api", "graphql", "endpoint",
    "query", "docker", "kubernetes", "typescript", "javascript", "nestjs", "nextjs",
    "react", "nodejs", "fastapi", "uvicorn", "supabase", "prisma", "sql", "nosql",
    "mongodb", "kafka", "rabbitmq", "nginx", "jwt", "oauth", "webhook", "websocket",
    "microservice", "microservices", "cicd", "github", "actions", "jest", "coverage",
    "unit", "test", "backend", "frontend", "fullstack", "index", "transaction", "acid",
    "solid", "gemini", "llm", "vector", "cosine", "embedding", "pipeline", "deploy",
)


# Chuẩn hóa văn bản về định dạng chữ thường không dấu câu đúng chuẩn đầu ra của Eliana-ASR-2.0-vi.
def normalize_eliana_text(text: str) -> str:
    cleaned = text.strip().lower()
    # Chuẩn hóa các ký hiệu gạch nối / gạch chéo phổ biến trong thuật ngữ IT thành khoảng trắng hợp lệ.
    cleaned = cleaned.replace("ci/cd", "ci cd").replace("ci-cd", "ci cd")
    cleaned = cleaned.replace("back-end", "backend").replace("front-end", "frontend")
    cleaned = cleaned.replace("next.js", "nextjs").replace("node.js", "nodejs").replace("nest.js", "nestjs")
    cleaned = re.sub(r"[^\w\s]", " ", cleaned, flags=re.UNICODE)
    cleaned = cleaned.replace("_", " ")
    return " ".join(cleaned.split())


# Giải mã tệp âm thanh bất kỳ về mảng float32 mono 16 kHz bằng FFmpeg (đồng nhất với service suy luận).
def load_mono_16k(audio_path: Path) -> np.ndarray:
    pcm = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", str(audio_path), "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "f32le", "pipe:1"],
        check=True,
        capture_output=True,
        timeout=30,
    ).stdout
    samples = np.frombuffer(pcm, dtype="<f4").copy()
    if samples.size == 0:
        raise ValueError(f"Tệp âm thanh rỗng: {audio_path}")
    return samples


# Tính khoảng cách Levenshtein ở mức từ để đo WER chuẩn xác sau từng epoch.
def levenshtein(ref: list[str], hyp: list[str]) -> int:
    dp = list(range(len(hyp) + 1))
    for i, rw in enumerate(ref, 1):
        prev = dp[0]
        dp[0] = i
        for j, hw in enumerate(hyp, 1):
            cur = dp[j]
            dp[j] = prev if rw == hw else 1 + min(prev, dp[j], dp[j - 1])
            prev = cur
    return dp[-1]


# Tính WER (%) và tỷ lệ nhận đúng thuật ngữ IT (%) trên tập kiểm định dev.
def compute_eval_metrics(pairs: Iterable[tuple[str, str]], it_terms: set[str]) -> dict[str, float]:
    total_words = 0
    total_edits = 0
    it_total = 0
    it_hits = 0

    for ref_raw, hyp_raw in pairs:
        ref_words = normalize_eliana_text(ref_raw).split()
        hyp_words = normalize_eliana_text(hyp_raw).split()
        total_words += len(ref_words)
        total_edits += levenshtein(ref_words, hyp_words)

        hyp_bag = set(hyp_words)
        for token in ref_words:
            if token in it_terms:
                it_total += 1
                if token in hyp_bag:
                    it_hits += 1

    wer = (total_edits / max(1, total_words)) * 100.0
    it_recall = (it_hits / max(1, it_total)) * 100.0 if it_total > 0 else 100.0
    return {"wer_pct": round(wer, 2), "it_recall_pct": round(it_recall, 2), "it_hits": it_hits, "it_total": it_total}


# Đọc tệp manifest JSONL gồm các dòng {"audio": "path/to/file.wav", "text": "..."}.
def read_manifest(manifest_path: Path, audio_root: Path | None = None) -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    base_dir = audio_root if audio_root is not None else manifest_path.parent
    for line_no, raw in enumerate(manifest_path.read_text(encoding="utf-8").splitlines(), 1):
        line = raw.strip()
        if not line:
            continue
        item = json.loads(line)
        audio_rel = str(item["audio"]).strip()
        text = normalize_eliana_text(str(item["text"]))
        if not audio_rel or not text:
            raise ValueError(f"Dòng {line_no} trong {manifest_path} thiếu trường audio hoặc text.")
        audio_path = Path(audio_rel)
        if not audio_path.is_absolute():
            audio_path = (base_dir / audio_path).resolve()
        rows.append({"audio": str(audio_path), "text": text})
    if not rows:
        raise ValueError(f"Manifest rỗng: {manifest_path}")
    return rows


# Dataset nạp cặp (waveform 16 kHz, chuỗi token ID SentencePiece) cho quá trình fine-tune CTC.
class ElianaJsonlDataset(Dataset):
    def __init__(self, rows: list[dict[str, str]], sp_processor, max_seconds: float = MAX_AUDIO_SECONDS, augment: bool = False):
        self.rows = rows
        self.sp = sp_processor
        self.max_samples = int(max_seconds * SAMPLE_RATE)
        self.augment = augment

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, idx: int) -> dict:
        row = self.rows[idx]
        wav = load_mono_16k(Path(row["audio"]))
        if wav.size > self.max_samples:
            wav = wav[: self.max_samples]

        # Tăng cường tốc độ nói (0.93x–1.07x), biên độ và nhiễu nền nhẹ để tổng quát hóa qua nhiều giọng nói hơn.
        if self.augment:
            if random.random() < 0.45 and wav.size > 1600:
                speed = random.uniform(0.93, 1.07)
                new_len = max(1600, min(self.max_samples, int(round(wav.size / speed))))
                x_old = np.linspace(0.0, 1.0, wav.size, dtype=np.float32)
                x_new = np.linspace(0.0, 1.0, new_len, dtype=np.float32)
                wav = np.interp(x_new, x_old, wav).astype(np.float32)
            gain = random.uniform(0.85, 1.15)
            wav = np.clip(wav * gain, -1.0, 1.0)
            if random.random() < 0.35:
                noise = np.random.normal(0.0, random.uniform(0.0005, 0.003), size=wav.shape).astype(np.float32)
                wav = np.clip(wav + noise, -1.0, 1.0)

        target_ids = self.sp.encode_as_ids(row["text"])
        return {
            "waveform": torch.from_numpy(wav),
            "target_ids": torch.tensor(target_ids, dtype=torch.long),
            "text": row["text"],
        }


# Gom các mẫu độ dài khác nhau thành 1 batch có padding waveform và vector độ dài chuẩn cho CTCLoss.
def collate_ctc_batch(batch: list[dict]) -> dict:
    max_len = max(item["waveform"].shape[0] for item in batch)
    waveforms = torch.zeros((len(batch), max_len), dtype=torch.float32)
    wav_lengths = torch.zeros(len(batch), dtype=torch.long)
    targets: list[torch.Tensor] = []
    target_lengths = torch.zeros(len(batch), dtype=torch.long)
    texts: list[str] = []

    for i, item in enumerate(batch):
        length = item["waveform"].shape[0]
        waveforms[i, :length] = item["waveform"]
        wav_lengths[i] = length
        targets.append(item["target_ids"])
        target_lengths[i] = item["target_ids"].shape[0]
        texts.append(item["text"])

    return {
        "waveforms": waveforms,
        "wav_lengths": wav_lengths,
        "targets": torch.cat(targets, dim=0),
        "target_lengths": target_lengths,
        "texts": texts,
    }


# Đóng băng audio encoder (hoặc chỉ mở khóa N lớp trên cùng khi học thêm âm học tiếng Anh) và mở khóa layer_weights + reader + head.
def configure_trainable_params(
    model: nn.Module,
    train_encoder: bool = False,
    unfreeze_encoder_layers: int = 0,
) -> list[nn.Parameter]:
    for param in model.parameters():
        param.requires_grad = train_encoder

    # Nếu unfreeze_encoder_layers > 0, chỉ mở khóa N lớp Transformer trên cùng của encoder để thích nghi âm học Anh–Việt.
    if not train_encoder and unfreeze_encoder_layers > 0:
        encoder = getattr(model, "encoder", None)
        tower = getattr(encoder, "tower", None)
        enc_layers = getattr(tower, "layers", None)
        if enc_layers is not None and len(enc_layers) > 0:
            for layer in list(enc_layers)[-unfreeze_encoder_layers:]:
                for param in layer.parameters():
                    param.requires_grad = True

    for name in ("layer_weights", "reader", "head"):
        module = getattr(model, name)
        if isinstance(module, nn.Parameter):
            module.requires_grad = True
        else:
            for param in module.parameters():
                param.requires_grad = True

    return [param for param in model.parameters() if param.requires_grad]


# Thực hiện một bước suy luận + tính CTC loss (luôn giữ log_softmax và CTCLoss ở float32 để tránh tràn số).
def compute_ctc_loss(
    model: nn.Module,
    batch: dict,
    device: torch.device,
    use_bf16: bool,
    chunk_frames: int | None,
) -> torch.Tensor:
    waveforms = batch["waveforms"].to(device)
    wav_lengths = batch["wav_lengths"].to(device)
    targets = batch["targets"].to(device)
    target_lengths = batch["target_lengths"].to(device)

    with torch.autocast(device_type=device.type, dtype=torch.bfloat16, enabled=use_bf16):
        logits, frame_lengths = model(waveforms, wav_lengths, chunk_frames=chunk_frames)

    # PyTorch CTCLoss yêu cầu dạng (T, N, C) ở float32 với blank=0 theo eliana_asr.decoding.BLANK_ID.
    log_probs = F.log_softmax(logits.float(), dim=-1).transpose(0, 1)
    return F.ctc_loss(log_probs, targets, frame_lengths.to(torch.long), target_lengths, blank=0, zero_infinity=True)


# Chạy đánh giá WER và IT-term recall trên tập dev ở chế độ offline (chunk_frames=None).
@torch.inference_mode()
def evaluate_dev(
    model: nn.Module,
    units,
    dev_loader: DataLoader,
    device: torch.device,
    use_bf16: bool,
    blank_penalty: float,
    it_terms: set[str],
) -> tuple[dict[str, float], list[tuple[str, str]]]:
    from eliana_asr.decoding import greedy_ctc

    model.eval()
    pairs: list[tuple[str, str]] = []
    for batch in dev_loader:
        waveforms = batch["waveforms"].to(device)
        wav_lengths = batch["wav_lengths"].to(device)
        with torch.autocast(device_type=device.type, dtype=torch.bfloat16, enabled=use_bf16):
            logits, frame_lengths = model(waveforms, wav_lengths, chunk_frames=None)
        decoded_ids = greedy_ctc(logits, frame_lengths, blank_penalty=blank_penalty)
        for ref_text, ids in zip(batch["texts"], decoded_ids):
            pairs.append((ref_text, units.decode(ids).strip()))
    return compute_eval_metrics(pairs, it_terms), pairs


# Lưu checkpoint theo đúng cấu trúc chuẩn của eliana-asr (config.json, model.safetensors, units.model) để load trực tiếp.
# Giữ nguyên quy ước upstream của nhathoangdev/Eliana-ASR-2.0-vi: ma trận >= 2 chiều trong encoder lưu bfloat16 (giảm ~42% dung lượng),
# còn các tầng norm 1D, layer_weights, reader và CTC head luôn giữ float32 đầy đủ.
def save_eliana_checkpoint(
    out_dir: Path,
    config: dict,
    model: nn.Module,
    units_file: Path,
    save_encoder_bf16: bool = True,
) -> None:
    from eliana_asr.hub import save_model_dir

    cpu_state: dict[str, torch.Tensor] = {}
    for key, tensor in model.state_dict().items():
        t = tensor.detach().cpu()
        if save_encoder_bf16 and key.startswith("encoder.") and t.is_floating_point() and t.ndim >= 2:
            t = t.to(torch.bfloat16)
        cpu_state[key] = t
    save_model_dir(out_dir, config, cpu_state, units_file)


# Đọc danh sách từ đơn chuyên ngành IT từ tệp it_hotwords.txt để đo chỉ số IT recall đầy đủ khi fine-tune.
def load_it_terms_file(path: Path | None) -> set[str]:
    terms = set(DEFAULT_IT_TERMS)
    if path is None or not path.is_file():
        return terms
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        for tok in normalize_eliana_text(line).split():
            if len(tok) >= 3:
                terms.add(tok)
    return terms


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Fine-tune Eliana-ASR-2.0-vi cho thuật ngữ IT Việt–Anh.")
    parser.add_argument("--base-model", default=DEFAULT_BASE_MODEL, help="Repo HF hoặc thư mục checkpoint Eliana gốc.")
    parser.add_argument("--train-manifest", type=Path, required=True, help="Tệp JSONL tập train.")
    parser.add_argument("--dev-manifest", type=Path, required=True, help="Tệp JSONL tập dev.")
    parser.add_argument("--audio-root", type=Path, default=None, help="Thư mục gốc chứa file audio tương đối.")
    parser.add_argument("--out-dir", type=Path, required=True, help="Thư mục xuất checkpoint tốt nhất.")
    parser.add_argument("--epochs", type=int, default=8, help="Số epoch huấn luyện (khuyến nghị 6–10).")
    parser.add_argument("--batch-size", type=int, default=4, help="Kích thước batch (4–8 trên GPU 16 GB).")
    parser.add_argument("--grad-accum", type=int, default=2, help="Số bước cộng dồn gradient.")
    parser.add_argument("--lr", type=float, default=5e-5, help="Tốc độ học AdamW cho reader + CTC head.")
    parser.add_argument("--weight-decay", type=float, default=0.01, help="Hệ số weight decay chống overfit.")
    parser.add_argument("--unfreeze-encoder-layers", type=int, default=0, help="Số lớp trên cùng của audio encoder được mở khóa (vd. 2 trên A100 để học thêm âm học tiếng Anh).")
    parser.add_argument("--streaming-ratio", type=float, default=0.3, help="Tỷ lệ batch huấn luyện theo chunk 0.48s để giữ cả chế độ streaming.")
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu", help="Thiết bị chạy: cuda hoặc cpu.")
    parser.add_argument("--seed", type=int, default=42, help="Hạt giống ngẫu nhiên tái lập kết quả.")
    parser.add_argument("--no-augment", action="store_true", help="Tắt tăng cường âm lượng/nhiễu nền.")
    parser.add_argument("--it-terms-file", type=Path, default=None, help="Tệp từ vựng IT (vd. it_hotwords.txt) để tính IT recall đầy đủ.")
    parser.add_argument("--no-save-encoder-bf16", action="store_true", help="Lưu toàn bộ encoder ở float32 thay vì bfloat16 chuẩn upstream.")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)

    from eliana_asr.hub import UNITS_FILE, load_model_dir, resolve

    device = torch.device(args.device)
    use_bf16 = device.type == "cuda" and torch.cuda.is_bf16_supported()
    print(f"[INFO] Thiết bị: {device} | bf16={use_bf16} | base={args.base_model}")

    model_dir = resolve(args.base_model)
    model, units, config = load_model_dir(model_dir)
    units_file = model_dir / UNITS_FILE
    blank_penalty = float(config.get("blank_penalty", 0.0))
    chunk_frames_default = int(config.get("chunk_frames", 12))

    # Gắn trực tiếp SentencePiece processor từ units.model để đảm bảo encode khớp tuyệt đối với bảng 8.000 token.
    sp = units._processor
    train_rows = read_manifest(args.train_manifest, args.audio_root)
    dev_rows = read_manifest(args.dev_manifest, args.audio_root)
    print(f"[INFO] Dữ liệu: train={len(train_rows)} mẫu | dev={len(dev_rows)} mẫu")

    # Kiểm tra sớm có từ nào bị rơi vào <unk> không để cảnh báo trước khi tốn thời gian GPU.
    unk_count = sum(1 for row in train_rows if sp.unk_id() in sp.encode_as_ids(row["text"]))
    if unk_count:
        print(f"[Cảnh báo] Có {unk_count} câu train chứa ký tự <unk>; hãy kiểm tra lại bước chuẩn hóa văn bản.")

    train_ds = ElianaJsonlDataset(train_rows, sp, augment=not args.no_augment)
    dev_ds = ElianaJsonlDataset(dev_rows, sp, augment=False)
    train_loader = DataLoader(train_ds, batch_size=args.batch_size, shuffle=True, collate_fn=collate_ctc_batch)
    dev_loader = DataLoader(dev_ds, batch_size=args.batch_size, shuffle=False, collate_fn=collate_ctc_batch)

    model = model.to(device)
    trainable = configure_trainable_params(
        model,
        train_encoder=False,
        unfreeze_encoder_layers=max(0, args.unfreeze_encoder_layers),
    )
    n_trainable = sum(p.numel() for p in trainable)
    n_total = sum(p.numel() for p in model.parameters())
    print(f"[INFO] Tham số huấn luyện: {n_trainable:,} / {n_total:,} ({n_trainable * 100.0 / n_total:.1f}%)")

    it_terms = load_it_terms_file(args.it_terms_file)
    save_enc_bf16 = not args.no_save_encoder_bf16
    baseline, sample_pairs = evaluate_dev(model, units, dev_loader, device, use_bf16, blank_penalty, it_terms)
    print(f"[BASELINE] dev WER={baseline['wer_pct']}% | IT recall={baseline['it_recall_pct']}% ({baseline['it_hits']}/{baseline['it_total']})")

    # Dùng learning rate nhỏ hơn 5 lần cho các lớp encoder mở khóa (nếu có) để tránh làm hỏng đặc trưng âm học gốc.
    enc_params = [p for n, p in model.named_parameters() if p.requires_grad and n.startswith("encoder.")]
    head_params = [p for n, p in model.named_parameters() if p.requires_grad and not n.startswith("encoder.")]
    param_groups = [{"params": head_params, "lr": args.lr}]
    if enc_params:
        param_groups.append({"params": enc_params, "lr": args.lr * 0.2})
    optimizer = torch.optim.AdamW(param_groups, weight_decay=args.weight_decay)
    total_steps = max(1, math.ceil(len(train_loader) / max(1, args.grad_accum)) * args.epochs)
    warmup_steps = max(1, int(total_steps * 0.1))

    def lr_lambda(step: int) -> float:
        if step < warmup_steps:
            return float(step + 1) / float(warmup_steps)
        progress = (step - warmup_steps) / max(1, total_steps - warmup_steps)
        return max(0.05, 0.5 * (1.0 + math.cos(math.pi * progress)))

    scheduler = torch.optim.lr_scheduler.LambdaLR(optimizer, lr_lambda)

    best_wer = baseline["wer_pct"]
    best_metrics = baseline
    save_eliana_checkpoint(args.out_dir, config, model, units_file, save_encoder_bf16=save_enc_bf16)

    for epoch in range(1, args.epochs + 1):
        t0 = time.perf_counter()
        model.train()
        # Chỉ giữ encoder ở chế độ eval khi đóng băng hoàn toàn; nếu mở khóa lớp trên cùng thì cho train bình thường.
        if args.unfreeze_encoder_layers <= 0:
            model.encoder.eval()
        optimizer.zero_grad(set_to_none=True)
        running_loss = 0.0

        for step, batch in enumerate(train_loader, 1):
            # Trộn chế độ offline và streaming chunk 0.48s để giữ nguyên năng lực cả 2 chế độ của Eliana 2.0.
            chunk = chunk_frames_default if random.random() < args.streaming_ratio else None
            loss = compute_ctc_loss(model, batch, device, use_bf16, chunk)
            (loss / args.grad_accum).backward()
            running_loss += float(loss.detach().cpu())

            if step % args.grad_accum == 0 or step == len(train_loader):
                torch.nn.utils.clip_grad_norm_(trainable, 1.0)
                optimizer.step()
                scheduler.step()
                optimizer.zero_grad(set_to_none=True)

        avg_loss = running_loss / max(1, len(train_loader))
        metrics, dev_pairs = evaluate_dev(model, units, dev_loader, device, use_bf16, blank_penalty, it_terms)
        elapsed = time.perf_counter() - t0
        print(
            f"[Epoch {epoch:02d}/{args.epochs}] loss={avg_loss:.4f} | "
            f"dev WER={metrics['wer_pct']}% | IT recall={metrics['it_recall_pct']}% "
            f"({metrics['it_hits']}/{metrics['it_total']}) | {elapsed:.1f}s"
        )

        if metrics["wer_pct"] <= best_wer:
            best_wer = metrics["wer_pct"]
            best_metrics = metrics
            save_eliana_checkpoint(args.out_dir, config, model, units_file, save_encoder_bf16=save_enc_bf16)
            print(f"  -> Đã lưu checkpoint tốt nhất tại {args.out_dir}")
            sample_pairs = dev_pairs

    print("\n=== TỔNG KẾT FINE-TUNE ELIANA-ASR-2.0-VI ===")
    print(f"Baseline dev : WER={baseline['wer_pct']}% | IT recall={baseline['it_recall_pct']}%")
    print(f"Best dev     : WER={best_metrics['wer_pct']}% | IT recall={best_metrics['it_recall_pct']}%")
    print("Ví dụ so sánh trên dev (3 câu đầu):")
    for ref, hyp in sample_pairs[:3]:
        print(f"  REF: {ref}")
        print(f"  HYP: {hyp}")


if __name__ == "__main__":
    main()
