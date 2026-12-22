"""Bộ giải mã CTC Prefix Beam Search kết hợp Trie Hotword Boosting cho Eliana-ASR-2.0-vi (không cần KenLM/C++)."""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

import numpy as np
import torch

from eliana_asr.audio import SAMPLE_RATE, split_long
from eliana_asr.decoding import BLANK_ID, penalize_blank

NEG_INF = -1e30


# Cộng hai giá trị trong miền log-xác suất (log-sum-exp ổn định số học).
def _log_add(a: float, b: float) -> float:
    if a <= NEG_INF / 2:
        return b
    if b <= NEG_INF / 2:
        return a
    if a > b:
        return a + math.log1p(math.exp(b - a))
    return b + math.log1p(math.exp(a - b))


@dataclass
class _TrieNode:
    """Nút trong cây tiền tố token ID của danh sách từ khóa chuyên ngành (hotwords)."""

    children: dict[int, "_TrieNode"] = field(default_factory=dict)
    is_end: bool = False
    word_len: int = 0


# Xây dựng cây tiền tố (Trie) trên chuỗi subword ID SentencePiece từ danh sách từ khóa IT.
class HotwordTrie:
    def __init__(self, words: Iterable[str], sp_processor):
        self.root = _TrieNode()
        self.count = 0
        seen: set[str] = set()
        for raw in words:
            term = " ".join(raw.strip().lower().split())
            if not term or term in seen:
                continue
            seen.add(term)
            ids = sp_processor.encode_as_ids(term)
            if not ids or sp_processor.unk_id() in ids:
                continue
            node = self.root
            for tid in ids:
                node = node.children.setdefault(tid, _TrieNode())
            node.is_end = True
            node.word_len = len(ids)
            self.count += 1

    # Chuyển trạng thái cây tiền tố khi mở rộng thêm một token ID mới; trả về (nút mới, điểm thưởng nếu khớp).
    def step(self, node: _TrieNode, token_id: int, bonus: float) -> tuple[_TrieNode, float]:
        if token_id in node.children:
            nxt = node.children[token_id]
            # Thưởng điểm nhẹ theo từng subword khớp và thưởng hoàn tất khi đóng trọn từ khóa.
            reward = (bonus * 0.35) + (bonus * 0.65 if nxt.is_end else 0.0)
            return (self.root if nxt.is_end and not nxt.children else nxt), reward
        # Nếu đang đi dở chuỗi trước mà rẽ nhánh sang từ mới bắt đầu từ gốc, kiểm tra lại từ root.
        if node is not self.root and token_id in self.root.children:
            nxt = self.root.children[token_id]
            reward = (bonus * 0.35) + (bonus * 0.65 if nxt.is_end else 0.0)
            return (self.root if nxt.is_end and not nxt.children else nxt), reward
        return self.root, 0.0


# Đọc danh sách từ khóa IT từ tệp văn bản (mỗi dòng 1 cụm từ, bỏ qua dòng trống và dòng chú thích #).
def load_hotwords_file(path: Path) -> list[str]:
    if not path.is_file():
        return []
    words: list[str] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        words.append(line)
    return words


# Giải mã CTC Prefix Beam Search cho 1 khung logits (T, V) kết hợp thưởng điểm hotword theo cây tiền tố.
def ctc_beam_decode_single(
    logits_2d: torch.Tensor,
    trie: HotwordTrie | None,
    *,
    blank_penalty: float = 0.0,
    beam_size: int = 10,
    top_k: int = 12,
    hotword_bonus: float = 1.5,
    blank_skip_threshold: float = 0.995,
) -> list[int]:
    if logits_2d.shape[0] == 0:
        return []

    adjusted = penalize_blank(logits_2d, blank_penalty)
    log_probs = torch.log_softmax(adjusted.float(), dim=-1)

    # Trích trước top-K ứng viên mỗi khung trên PyTorch để vòng lặp Python chạy cực nhanh (< 30 ms/clip).
    top_vals, top_ids = torch.topk(log_probs, k=min(top_k, log_probs.shape[-1]), dim=-1)
    blank_log_probs = log_probs[:, BLANK_ID].tolist()
    top_vals_list = top_vals.tolist()
    top_ids_list = top_ids.tolist()
    skip_log_thresh = math.log(blank_skip_threshold)

    # Trạng thái mỗi prefix: (p_blank, p_non_blank, trie_node, bonus_score).
    root = trie.root if trie is not None else None
    beams: dict[tuple[int, ...], tuple[float, float, _TrieNode | None, float]] = {
        (): (0.0, NEG_INF, root, 0.0)
    }

    for t in range(len(blank_log_probs)):
        p_b_frame = blank_log_probs[t]
        # Bỏ qua nhanh các khung im lặng chắc chắn là blank (> 99.5%) để tăng tốc 5–10x.
        if p_b_frame >= skip_log_thresh:
            continue

        next_beams: dict[tuple[int, ...], tuple[float, float, _TrieNode | None, float]] = {}

        def merge(prefix: tuple[int, ...], pb: float, pnb: float, node: _TrieNode | None, bscore: float) -> None:
            prev = next_beams.get(prefix)
            if prev is None:
                next_beams[prefix] = (pb, pnb, node, bscore)
            else:
                opb, opnb, onode, obscore = prev
                # Giữ điểm thưởng tốt hơn nếu hai đường hợp nhất về cùng một prefix.
                use_new = bscore > obscore
                next_beams[prefix] = (
                    _log_add(opb, pb),
                    _log_add(opnb, pnb),
                    node if use_new else onode,
                    bscore if use_new else obscore,
                )

        ids_t = top_ids_list[t]
        vals_t = top_vals_list[t]

        for prefix, (pb, pnb, node, bscore) in beams.items():
            total_prev = _log_add(pb, pnb)
            # 1. Mở rộng bằng ký tự blank (giữ nguyên prefix và nút Trie).
            merge(prefix, total_prev + p_b_frame, NEG_INF, node, bscore)

            last_tok = prefix[-1] if prefix else -1
            for tok, lp in zip(ids_t, vals_t):
                if tok == BLANK_ID:
                    continue
                if tok == last_tok:
                    # Lặp lại cùng token ngay sau khung không blank -> giữ nguyên prefix; sau blank -> thêm token mới.
                    merge(prefix, NEG_INF, pnb + lp, node, bscore)
                    if pb > NEG_INF / 2:
                        if trie is not None and node is not None and hotword_bonus > 0.0:
                            nxt_node, delta = trie.step(node, tok, hotword_bonus)
                        else:
                            nxt_node, delta = node, 0.0
                        merge(prefix + (tok,), NEG_INF, pb + lp, nxt_node, bscore + delta)
                else:
                    if trie is not None and node is not None and hotword_bonus > 0.0:
                        nxt_node, delta = trie.step(node, tok, hotword_bonus)
                    else:
                        nxt_node, delta = node, 0.0
                    merge(prefix + (tok,), NEG_INF, total_prev + lp, nxt_node, bscore + delta)

        # Cắt tia giữ lại beam_size giả thuyết có tổng (log_prob + điểm thưởng hotword) cao nhất.
        scored = sorted(
            next_beams.items(),
            key=lambda kv: _log_add(kv[1][0], kv[1][1]) + kv[1][3],
            reverse=True,
        )
        beams = dict(scored[:beam_size])

    best_prefix = max(
        beams.items(),
        key=lambda kv: _log_add(kv[1][0], kv[1][1]) + kv[1][3],
    )[0]
    return list(best_prefix)


# Phiên âm 1 mảng sóng âm mono 16 kHz bằng ElianaASR kết hợp CTC Beam Search + Hotwords (tự cắt đoạn > 28s).
@torch.inference_mode()
def transcribe_with_hotwords(
    eliana_asr,
    samples: np.ndarray,
    hotwords: Iterable[str] | None = None,
    *,
    trie: HotwordTrie | None = None,
    beam_size: int = 10,
    top_k: int = 12,
    hotword_bonus: float = 1.5,
) -> str:
    if samples.size == 0:
        return ""

    active_trie = trie
    if active_trie is None and hotwords:
        active_trie = HotwordTrie(hotwords, eliana_asr.units._processor)

    # Dùng lại đúng cơ chế tách đoạn im lặng của eliana_asr cho clip dài trên 28 giây.
    pieces = split_long(samples, eliana_asr.max_seconds)
    max_len = max(p.shape[0] for p in pieces)
    batch = torch.zeros((len(pieces), max_len), dtype=torch.float32, device=eliana_asr.device)
    lengths = torch.zeros(len(pieces), dtype=torch.long, device=eliana_asr.device)
    for idx, piece in enumerate(pieces):
        arr = np.asarray(piece, dtype=np.float32)
        batch[idx, : arr.shape[0]] = torch.from_numpy(arr)
        lengths[idx] = arr.shape[0]

    with eliana_asr.autocast():
        logits, frame_lengths = eliana_asr.model(batch, lengths, chunk_frames=None)

    texts: list[str] = []
    for idx in range(len(pieces)):
        valid_frames = int(frame_lengths[idx].item())
        ids = ctc_beam_decode_single(
            logits[idx, :valid_frames],
            active_trie,
            blank_penalty=eliana_asr.blank_penalty,
            beam_size=beam_size,
            top_k=top_k,
            hotword_bonus=hotword_bonus,
        )
        decoded = eliana_asr.units.decode(ids).strip()
        if decoded:
            texts.append(decoded)
    return " ".join(texts).strip()
