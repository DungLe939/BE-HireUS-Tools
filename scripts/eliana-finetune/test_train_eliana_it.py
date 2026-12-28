"""Unit test offline kiểm chứng script fine-tune Eliana-ASR-2.0-vi, bộ 60 câu mẫu IT và một bước CTC forward/backward."""
import glob
import json
import tempfile
import unittest
from pathlib import Path

import sentencepiece as spm
import torch
from torch import nn

import train_eliana_it as trainer


# Mô hình giả lập có đúng kiến trúc thành phần của ElianaCTC để kiểm thử đóng băng encoder và bước CTC loss không cần tải 363M tham số.
class TinyElianaMock(nn.Module):
    def __init__(self, vocab_size: int = 32):
        super().__init__()
        self.encoder = nn.Linear(16, 16)
        self.layer_weights = nn.Parameter(torch.zeros(2))
        self.reader = nn.Linear(16, 16)
        self.head = nn.Linear(16, vocab_size)

    def forward(self, waveforms: torch.Tensor, lengths: torch.Tensor, chunk_frames: int | None = None):
        # Chia waveform thành các khung độ dài 16 mẫu để mô phỏng chuỗi khung đầu ra 25 Hz.
        batch_size, total = waveforms.shape
        frames = max(1, total // 16)
        feats = waveforms[:, : frames * 16].reshape(batch_size, frames, 16)
        enc = self.encoder(feats)
        w = torch.softmax(self.layer_weights, dim=0)
        mixed = w[0] * enc + w[1] * enc
        logits = self.head(self.reader(mixed))
        frame_lengths = torch.clamp(lengths // 16, min=1)
        return logits, frame_lengths


class ElianaFinetuneScriptTests(unittest.TestCase):
    # Xác minh chuẩn hóa văn bản IT giữ đúng các từ ghép chuẩn và bỏ dấu câu.
    def test_normalize_eliana_text(self):
        raw = "Trong dự án CI/CD, em dùng Next.js, Nest.js & Back-end PostgreSQL!"
        self.assertEqual(
            trainer.normalize_eliana_text(raw),
            "trong dự án ci cd em dùng nextjs nestjs backend postgresql",
        )

    # Xác minh phép tính WER và IT-term recall trên cặp mẫu tham chiếu.
    def test_compute_eval_metrics(self):
        pairs = [
            ("em dùng postgresql và redis", "em dùng postgresql và redi"),
            ("chạy jest trên github actions", "chạy jest trên github actions"),
        ]
        metrics = trainer.compute_eval_metrics(pairs, {"postgresql", "redis", "jest", "github", "actions"})
        self.assertEqual(metrics["it_hits"], 4)
        self.assertEqual(metrics["it_total"], 5)
        self.assertEqual(metrics["it_recall_pct"], 80.0)
        self.assertEqual(metrics["wer_pct"], 10.0)

    # Đảm bảo toàn bộ 60 câu mẫu trong it_prompts_vi.tsv không phát sinh token <unk> với units.model của Eliana 2.0.
    def test_all_60_it_prompts_encode_without_unk(self):
        prompts_file = Path(__file__).resolve().parent / "it_prompts_vi.tsv"
        lines = [line for line in prompts_file.read_text(encoding="utf-8").splitlines() if line.strip()]
        self.assertEqual(len(lines) - 1, 60)

        tok_matches = glob.glob(
            str(Path(__file__).resolve().parents[1] / "bench/envs/models/hub/models--nhathoangdev--Eliana-ASR-2.0-vi/snapshots/*/units.model")
        )
        if not tok_matches:
            self.skipTest("Chưa tải sẵn units.model của Eliana-ASR-2.0-vi trên máy.")
        sp = spm.SentencePieceProcessor(model_file=tok_matches[0])
        for row in lines[1:]:
            prompt_id, _cat, text = row.split("\t")
            normalized = trainer.normalize_eliana_text(text)
            ids = sp.encode_as_ids(normalized)
            self.assertGreater(len(ids), 0, prompt_id)
            self.assertNotIn(sp.unk_id(), ids, f"Câu {prompt_id} chứa <unk>: {normalized}")

    # Xác minh đóng băng encoder, mở khóa reader/head và một bước backward CTC loss cho kết quả hữu hạn.
    def test_freeze_encoder_and_ctc_step(self):
        model = TinyElianaMock(vocab_size=32)
        # Kiểm tra đóng băng hoàn toàn encoder vs mở khóa N lớp trên cùng.
        trainable = trainer.configure_trainable_params(model, train_encoder=False, unfreeze_encoder_layers=0)
        self.assertFalse(any(p.requires_grad for p in model.encoder.parameters()))
        self.assertTrue(model.layer_weights.requires_grad)
        self.assertTrue(all(p.requires_grad for p in model.reader.parameters()))
        self.assertTrue(all(p.requires_grad for p in model.head.parameters()))
        self.assertGreater(len(trainable), 0)

        batch = {
            "waveforms": torch.randn(2, 160),
            "wav_lengths": torch.tensor([160, 128], dtype=torch.long),
            "targets": torch.tensor([3, 5, 7, 4, 6], dtype=torch.long),
            "target_lengths": torch.tensor([3, 2], dtype=torch.long),
            "texts": ["a b c", "d e"],
        }
        loss = trainer.compute_ctc_loss(model, batch, torch.device("cpu"), use_bf16=False, chunk_frames=None)
        self.assertTrue(torch.isfinite(loss))
        loss.backward()
        self.assertIsNone(model.encoder.weight.grad)
        self.assertIsNotNone(model.head.weight.grad)

    # Xác minh đọc manifest JSONL và kiểm tra tính hợp lệ file notebook Colab chuẩn.
    def test_manifest_and_colab_notebook_json_valid(self):
        with tempfile.TemporaryDirectory(prefix="eliana-manifest-") as tmp:
            mf = Path(tmp) / "train.jsonl"
            mf.write_text(json.dumps({"audio": "clips/a.wav", "text": "Dùng Docker & Redis!"}) + "\n", encoding="utf-8")
            rows = trainer.read_manifest(mf)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["text"], "dùng docker redis")

        nb_path = Path(__file__).resolve().parent / "eliana_it_finetune_colab.ipynb"
        nb = json.loads(nb_path.read_text(encoding="utf-8"))
        self.assertGreaterEqual(len(nb["cells"]), 5, nb_path.name)

    # Đảm bảo toàn bộ 240 câu mở rộng trong it_synth_prompts_vi.tsv không chứa <unk> và phủ 100% it_hotwords.txt.
    def test_v3_synth_prompts_encode_without_unk_and_cover_hotwords(self):
        synth_file = Path(__file__).resolve().parent / "it_synth_prompts_vi.tsv"
        hotwords_file = Path(__file__).resolve().parents[2] / "services/stt-eliana/it_hotwords.txt"
        lines = [line for line in synth_file.read_text(encoding="utf-8").splitlines() if line.strip()]
        self.assertGreaterEqual(len(lines) - 1, 200)

        norm_texts: list[str] = []
        for row in lines[1:]:
            prompt_id, _cat, text = row.split("\t")
            normalized = trainer.normalize_eliana_text(text)
            self.assertEqual(normalized, text, f"Câu {prompt_id} chưa được chuẩn hóa sạch.")
            norm_texts.append(normalized)

        # Kiểm tra độ phủ 100% bộ từ khóa IT mở rộng trong it_hotwords.txt.
        hotwords = [
            line.strip()
            for line in hotwords_file.read_text(encoding="utf-8").splitlines()
            if line.strip() and not line.strip().startswith("#")
        ]
        corpus = " || ".join(f" {t} " for t in norm_texts)
        missing = [w for w in hotwords if f" {w} " not in corpus]
        self.assertEqual(missing, [], f"Còn thiếu hotword trong it_synth_prompts_vi.tsv: {missing[:10]}")

        tok_matches = glob.glob(
            str(Path(__file__).resolve().parents[1] / "bench/envs/models/hub/models--nhathoangdev--Eliana-ASR-2.0-vi/snapshots/*/units.model")
        )
        if not tok_matches:
            self.skipTest("Chưa tải sẵn units.model của Eliana-ASR-2.0-vi trên máy.")
        sp = spm.SentencePieceProcessor(model_file=tok_matches[0])
        for row in lines[1:]:
            prompt_id, _cat, text = row.split("\t")
            ids = sp.encode_as_ids(text)
            self.assertNotIn(sp.unk_id(), ids, f"Câu {prompt_id} chứa <unk>: {text}")

    # Xác minh hàm load_it_terms_file và save_eliana_checkpoint giữ chuẩn bfloat16 cho ma trận encoder >= 2D.
    def test_load_it_terms_and_bf16_encoder_save(self):
        from unittest.mock import patch

        hotwords_file = Path(__file__).resolve().parents[2] / "services/stt-eliana/it_hotwords.txt"
        terms = trainer.load_it_terms_file(hotwords_file)
        self.assertIn("kubernetes", terms)
        self.assertIn("overfitting", terms)

        model = TinyElianaMock(vocab_size=32)
        captured: dict = {}

        def fake_save(_out_dir, _cfg, state_dict, _units):
            captured.update(state_dict)

        with patch("eliana_asr.hub.save_model_dir", side_effect=fake_save):
            trainer.save_eliana_checkpoint(Path("/tmp/unused"), {}, model, Path("/tmp/u"), save_encoder_bf16=True)

        self.assertEqual(captured["encoder.weight"].dtype, torch.bfloat16)
        self.assertEqual(captured["encoder.bias"].dtype, torch.float32)
        self.assertEqual(captured["reader.weight"].dtype, torch.float32)
        self.assertEqual(captured["head.weight"].dtype, torch.float32)


if __name__ == "__main__":
    unittest.main()
