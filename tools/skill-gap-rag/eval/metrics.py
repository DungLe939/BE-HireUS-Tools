"""Bộ công thức đo chất lượng truy xuất RAG thuần Python (không phụ thuộc ngoài).

Các hàm bám sát công thức trong sổ tay tự học `rag-evaluation-handbook.md`:
- `Hit Rate@K`: có vớt trúng ít nhất 1 tài liệu đúng trong Top K hay không.
- `Recall@K` (thường và `cap_by_k`): vớt được bao nhiêu phần trăm đáp án đúng.
- `Precision@K`: trong các kết quả trả ra, bao nhiêu phần trăm là tài liệu đúng.
- `MRR@K`: tài liệu đúng đầu tiên nằm ở hạng mấy (`1 / rank`).
- `nDCG@K` (tuyến tính `rel / log2(rank + 1)`): thứ tự có ưu tiên độ sát không.
- `FPR`: tỷ lệ câu bẫy không có trong kho nhưng vẫn bị trả ra ít nhất 1 kết quả.

Tất cả hàm đều dùng thư viện chuẩn Python để chạy unit test nhẹ trên mọi máy.
"""

# Cho phép dùng cú pháp kiểu tĩnh hiện đại (vd `set[str] | frozenset[str]`).
from __future__ import annotations

# Nhóm 1: Thư viện chuẩn Python phục vụ kiểm tra kiểu, toán học và gom nhóm.
from collections import defaultdict
from collections.abc import (
    Mapping,  # Kiểu ánh xạ chỉ đọc (vd dict điểm relevance) tránh sửa nhầm.
    Sequence,  # Kiểu danh sách có thứ tự (list, tuple) cho kết quả xếp hạng.
)
import math
from typing import Any

# Hai tên nhóm câu bẫy chuẩn dùng để tách riêng tỷ lệ đoán bừa (FPR)
# ngoài ngành IT và trong ngành IT nhưng kho học liệu chưa có tài liệu.
OUT_OF_DOMAIN_CATEGORY = "negative_out_of_domain"
IN_DOMAIN_ABSENT_CATEGORY = "negative_in_domain_absent"


def _dedupe_top_k(
    # Danh sách ID tài liệu theo đúng thứ tự xếp hạng từ hệ thống RAG.
    retrieved_ids: Sequence[str],
    # Số kết quả đứng đầu cần xét (`k <= 0` sẽ trả danh sách rỗng).
    k: int,
) -> list[str]:
    """Cắt tối đa `k` ID duy nhất ở đầu danh sách, giữ nguyên thứ tự gốc.

    Lý do phải khử trùng trước khi chấm điểm: nếu một hệ thống lỗi lỡ trả về
    cùng 1 ID hai lần liên tiếp `["d1", "d1", "x"]`, việc không khử trùng sẽ
    cộng điểm hai lần cho `"d1"` và thổi phồng giả tạo `Recall` lẫn `nDCG`.
    """
    if k <= 0:
        return []

    seen: set[str] = set()
    result: list[str] = []
    for raw_id in retrieved_ids:
        # Chuẩn hóa bỏ khoảng trắng thừa; bỏ qua phần tử rỗng nếu có.
        doc_id = str(raw_id or "").strip()
        if not doc_id or doc_id in seen:
            continue
        seen.add(doc_id)
        result.append(doc_id)
        if len(result) >= k:
            break
    return result


def hit_rate_at_k(
    # Danh sách ID tài liệu do hệ thống RAG trả về theo thứ tự ưu tiên.
    retrieved_ids: Sequence[str],
    # Tập ID tài liệu được xem là đúng (relevance > 0).
    relevant_ids: set[str] | frozenset[str],
    # Ngưỡng Top K xét điểm (mặc định 3 vì UI Skill Gap hiện tối đa 3 link).
    k: int = 3,
) -> float:
    """Trả `1.0` nếu Top K chứa ít nhất 1 tài liệu đúng, ngược lại `0.0`.

    Ví dụ: `relevant_ids = {"d1", "d2"}`:
    - `retrieved_ids = ["x", "d2", "y"]` với `k=3` -> `1.0` (trúng `"d2"`).
    - `retrieved_ids = ["x", "y", "z"]` với `k=3` -> `0.0` (trượt hoàn toàn).
    """
    if not relevant_ids or k <= 0:
        return 0.0
    top_k = _dedupe_top_k(
        retrieved_ids=retrieved_ids,  # Danh sách ID xếp hạng gốc.
        k=k,  # Chỉ lấy tối đa `k` ID duy nhất đứng đầu.
    )
    return 1.0 if any(doc_id in relevant_ids for doc_id in top_k) else 0.0


def recall_at_k(
    # Danh sách ID tài liệu do hệ thống RAG trả về theo thứ tự ưu tiên.
    retrieved_ids: Sequence[str],
    # Tập ID tài liệu được xem là đúng (relevance > 0).
    relevant_ids: set[str] | frozenset[str],
    # Ngưỡng Top K xét điểm (3 cho đầu ra cuối, 20 cho chẩn đoán tìm thô).
    k: int = 3,
    # False: chia cho tổng đáp án đúng; True: kẹp mẫu số ở `min(k, |rel|)`.
    cap_by_k: bool = False,
) -> float:
    """Tính tỷ lệ đáp án đúng vớt được trong Top K (`Recall@K`).

    Ví dụ: kho có 4 tài liệu đúng `{"d1", "d2", "d3", "d4"}`, Top 3 trả về
    `["d1", "d2", "x"]` (trúng 2):
    - `cap_by_k=False` -> `2 / 4 = 0.500`.
    - `cap_by_k=True`  -> `2 / min(3, 4) = 2 / 3 ≈ 0.667` (tối đa vẫn đạt 1.0).
    """
    if not relevant_ids or k <= 0:
        return 0.0
    top_k = _dedupe_top_k(
        retrieved_ids=retrieved_ids,  # Danh sách ID xếp hạng gốc.
        k=k,  # Giới hạn Top K sau khi khử trùng.
    )
    hits = sum(1 for doc_id in top_k if doc_id in relevant_ids)
    # Khi số đáp án đúng vượt quá K, kẹp mẫu số ở K để phản ánh trần khả thi.
    denominator = min(k, len(relevant_ids)) if cap_by_k else len(relevant_ids)
    return hits / denominator


def precision_at_k(
    # Danh sách ID tài liệu do hệ thống RAG trả về theo thứ tự ưu tiên.
    retrieved_ids: Sequence[str],
    # Tập ID tài liệu được xem là đúng (relevance > 0).
    relevant_ids: set[str] | frozenset[str],
    # Ngưỡng Top K xét điểm (mặc định 3).
    k: int = 3,
) -> float:
    """Tính tỷ lệ tài liệu đúng trên số kết quả thực sự trả ra trong Top K.

    Lưu ý lựa chọn thiết kế: chia cho `len(top_k)` (số kết quả thật sự trả)
    thay vì ép cứng chia cho `k`. Lý do: khi bật `strict_canonical_match=True`
    ở Tầng 1, một mã hiếm trong KB có thể chỉ có đúng 1 tài liệu chuẩn; nếu hệ
    thống trả đúng duy nhất 1 tài liệu đó (`["d1"]`), độ sạch thực tế là
    `1 / 1 = 1.0`, không nên phạt oan xuống `1 / 3 = 0.333`.

    Ví dụ khác: trả 3 kết quả `["d1", "d2", "x"]` với 2 đúng -> `2 / 3 ≈ 0.667`.
    """
    if k <= 0:
        return 0.0
    top_k = _dedupe_top_k(
        retrieved_ids=retrieved_ids,  # Danh sách ID xếp hạng gốc.
        k=k,  # Giới hạn Top K sau khi khử trùng.
    )
    if not top_k or not relevant_ids:
        return 0.0
    hits = sum(1 for doc_id in top_k if doc_id in relevant_ids)
    return hits / len(top_k)


def reciprocal_rank(
    # Danh sách ID tài liệu do hệ thống RAG trả về theo thứ tự ưu tiên.
    retrieved_ids: Sequence[str],
    # Tập ID tài liệu được xem là đúng (relevance > 0).
    relevant_ids: set[str] | frozenset[str],
    # Ngưỡng Top K xét điểm (mặc định 3).
    k: int = 3,
) -> float:
    """Tính `1 / rank` của tài liệu đúng xuất hiện đầu tiên trong Top K.

    Ví dụ:
    - Hạng 1 trúng -> `1 / 1 = 1.000`.
    - Hạng 2 trúng -> `1 / 2 = 0.500`.
    - Hạng 3 trúng -> `1 / 3 ≈ 0.333`.
    - Không trúng trong Top 3 -> `0.000`.
    """
    if not relevant_ids or k <= 0:
        return 0.0
    top_k = _dedupe_top_k(
        retrieved_ids=retrieved_ids,  # Danh sách ID xếp hạng gốc.
        k=k,  # Giới hạn Top K sau khi khử trùng.
    )
    # `enumerate(..., start=1)` đếm hạng từ 1 để khớp công thức `1 / rank`.
    for rank, doc_id in enumerate(top_k, start=1):
        if doc_id in relevant_ids:
            return 1.0 / rank
    return 0.0


def ndcg_at_k(
    # Danh sách ID tài liệu do hệ thống RAG trả về theo thứ tự ưu tiên.
    retrieved_ids: Sequence[str],
    # Bản đồ `doc_id -> điểm độ sát` (thang 0/1/2; không có khóa nghĩa là 0).
    relevance_map: Mapping[str, float],
    # Ngưỡng Top K xét điểm (mặc định 3).
    k: int = 3,
) -> float:
    """Tính `nDCG@K` theo công thức tuyến tính `rel / log2(rank + 1)`.

    Dùng dạng tuyến tính cho đồng nhất tuyệt đối với ví dụ tính nhẩm trong
    `rag-evaluation-handbook.md` (dễ kiểm tra tay hơn dạng `2^rel - 1`):
    - Với `relevance_map = {"doc-best": 2, "doc-ok": 1}` và Top 3 trả ra là
      `["doc-junk", "doc-best", "doc-ok"]`:
      - `DCG@3  = 0 / log2(2) + 2 / log2(3) + 1 / log2(4) ≈ 1.762`
      - `IDCG@3 = 2 / log2(2) + 1 / log2(3) + 0 / log2(4) ≈ 2.631`
      - `nDCG@3 = 1.762 / 2.631 ≈ 0.670`
    """
    if not relevance_map or k <= 0:
        return 0.0
    top_k = _dedupe_top_k(
        retrieved_ids=retrieved_ids,  # Danh sách ID xếp hạng gốc.
        k=k,  # Giới hạn Top K sau khi khử trùng.
    )

    # Bước 1: Tính điểm tích lũy có giảm giá theo vị trí (DCG thực tế).
    dcg = 0.0
    for rank, doc_id in enumerate(top_k, start=1):
        rel = float(relevance_map.get(doc_id, 0.0))
        if rel > 0:
            dcg += rel / math.log2(rank + 1)

    # Bước 2: Sắp xếp điểm dương giảm dần để tính trần lý tưởng (IDCG).
    ideal_rels = sorted(
        (float(score) for score in relevance_map.values() if score > 0),
        reverse=True,
    )[:k]
    idcg = sum(
        rel / math.log2(rank + 1)
        for rank, rel in enumerate(ideal_rels, start=1)
    )
    return dcg / idcg if idcg > 0 else 0.0


def false_positive_rate(
    # Danh sách các đầu ra (mỗi phần tử là list ID trả về cho 1 câu bẫy).
    negative_results: Sequence[Sequence[str]],
) -> float:
    """Tính tỷ lệ câu bẫy ngoài kho vẫn bị trả ra ít nhất 1 tài liệu (`FPR`).

    Chỉ áp dụng trên nhóm câu âm tính (`is_negative=True`).
    Ví dụ: 20 câu bẫy, trong đó 6 câu bị lọt kết quả và 14 câu trả rỗng `[]`
    -> `FPR = 6 / 20 = 0.300` (càng thấp càng tốt, lý tưởng là `0.000`).
    """
    if not negative_results:
        return 0.0
    leaked = sum(1 for items in negative_results if len(items) > 0)
    return leaked / len(negative_results)


def percentile(
    # Danh sách số thực (ví dụ danh sách độ trễ tính bằng mili-giây).
    values: Sequence[float],
    # Phần trăm phân vị cần lấy trong đoạn [0.0, 100.0] (vd 95.0 cho P95).
    p: float,
) -> float:
    """Tính phân vị thứ `p` bằng nội suy tuyến tính thuần Python.

    Không phụ thuộc `numpy` để dùng được ngay trong môi trường kiểm thử nhẹ.
    Ví dụ: `values = [10, 20, 30, 40]`, `p = 50` -> `25.0`.
    """
    if not values:
        return 0.0
    ordered = sorted(float(v) for v in values)
    clamped_p = max(0.0, min(100.0, float(p)))
    if len(ordered) == 1:
        return ordered[0]

    # Quy đổi phần trăm sang chỉ số thực (0 .. n - 1) rồi nội suy 2 điểm kề.
    position = (clamped_p / 100.0) * (len(ordered) - 1)
    lower_idx = int(math.floor(position))
    upper_idx = int(math.ceil(position))
    if lower_idx == upper_idx:
        return ordered[lower_idx]
    weight = position - lower_idx
    return ordered[lower_idx] + (ordered[upper_idx] - ordered[lower_idx]) * weight


def evaluate_query_result(
    # Mã định danh duy nhất của câu hỏi trong bộ đề (vd 'dev-015').
    query_id: str,
    # Tên nhóm câu hỏi (vd 'detailed_jd_competing', 'negative_in_domain_absent').
    category: str,
    # Danh sách ID tài liệu thực tế trả về (đã xếp hạng) ở ngưỡng Top K cuối.
    retrieved_ids: Sequence[str],
    # Bản đồ nhãn chuẩn `doc_id -> 1|2` (`{}` nếu là câu bẫy âm tính).
    relevance_map: Mapping[str, float],
    # Cờ đánh dấu câu bẫy không có đáp án trong kho hiện tại.
    is_negative: bool = False,
    # Ngưỡng Top K chấm đầu ra cuối hiển thị cho người dùng (mặc định 3).
    k: int = 3,
    # Độ trễ xử lý thực tế của riêng truy vấn này (mili-giây).
    latency_ms: float = 0.0,
    # Tùy chọn danh sách Top M thô (vd Top 20) để tách lỗi tìm thô vs xếp hạng.
    diagnostic_ids: Sequence[str] | None = None,
    # Ngưỡng Top M chẩn đoán (mặc định 20 khi truyền `diagnostic_ids`).
    diagnostic_k: int = 20,
) -> dict[str, Any]:
    """Chấm trọn bộ chỉ số cho 1 câu hỏi và trả bản ghi chuẩn hóa cho báo cáo.

    - Với câu dương tính: tính `hit_rate`, `recall`, `capped_recall`,
      `precision`, `rr`, `ndcg` và (nếu có) `diagnostic_recall`.
    - Với câu bẫy âm tính: ghi cờ `leaked = (len(top_k) > 0)` để tính `FPR`.
    """
    top_k = _dedupe_top_k(
        retrieved_ids=retrieved_ids,  # Danh sách kết quả trả ra từ RAG.
        k=k,  # Chỉ lấy tối đa `k` kết quả duy nhất đứng đầu.
    )
    row: dict[str, Any] = {
        "id": query_id,
        "category": category,
        "is_negative": bool(is_negative),
        "retrieved_ids": top_k,
        "latency_ms": float(latency_ms),
    }

    # Nhánh câu bẫy: không tính Recall/MRR/nDCG, chỉ kiểm tra có lọt link không.
    if is_negative:
        row["leaked"] = len(top_k) > 0
        row["hit_rate"] = None
        row["recall"] = None
        row["capped_recall"] = None
        row["precision"] = None
        row["rr"] = None
        row["ndcg"] = None
        row["diagnostic_recall"] = None
        return row

    # Nhánh câu dương tính: tách tập ID liên quan (điểm > 0) cho các hàm nhị phân.
    relevant_ids = {
        doc_id for doc_id, score in relevance_map.items() if float(score) > 0
    }
    row["leaked"] = None
    row["hit_rate"] = hit_rate_at_k(
        retrieved_ids=top_k,  # Top K đã khử trùng.
        relevant_ids=relevant_ids,  # Tập đáp án đúng (bậc 1 hoặc 2).
        k=k,  # Ngưỡng đánh giá cuối.
    )
    row["recall"] = recall_at_k(
        retrieved_ids=top_k,  # Top K đã khử trùng.
        relevant_ids=relevant_ids,  # Tập đáp án đúng.
        k=k,  # Ngưỡng đánh giá cuối.
        cap_by_k=False,  # Chia cho toàn bộ số đáp án đúng trong kho.
    )
    row["capped_recall"] = recall_at_k(
        retrieved_ids=top_k,  # Top K đã khử trùng.
        relevant_ids=relevant_ids,  # Tập đáp án đúng.
        k=k,  # Ngưỡng đánh giá cuối.
        cap_by_k=True,  # Kẹp mẫu số ở `min(k, |rel|)` để chạm được 1.0.
    )
    row["precision"] = precision_at_k(
        retrieved_ids=top_k,  # Top K đã khử trùng.
        relevant_ids=relevant_ids,  # Tập đáp án đúng.
        k=k,  # Ngưỡng đánh giá cuối.
    )
    row["rr"] = reciprocal_rank(
        retrieved_ids=top_k,  # Top K đã khử trùng.
        relevant_ids=relevant_ids,  # Tập đáp án đúng.
        k=k,  # Ngưỡng đánh giá cuối.
    )
    row["ndcg"] = ndcg_at_k(
        retrieved_ids=top_k,  # Top K đã khử trùng.
        relevance_map=relevance_map,  # Đầy đủ trọng số 1/2 để phân biệt độ sát.
        k=k,  # Ngưỡng đánh giá cuối.
    )
    if diagnostic_ids is not None:
        row["diagnostic_recall"] = recall_at_k(
            retrieved_ids=diagnostic_ids,  # Danh sách Top M thô (vd Top 20).
            relevant_ids=relevant_ids,  # Tập đáp án đúng cần vớt được ở bước thô.
            k=diagnostic_k,  # Ngưỡng chẩn đoán (mặc định 20).
            cap_by_k=False,  # Kiểm tra tỷ lệ vớt thật trên toàn bộ đáp án.
        )
    else:
        row["diagnostic_recall"] = None
    return row


def _mean_or_none(values: Sequence[float]) -> float | None:
    """Tính trung bình cộng, trả `None` nếu danh sách rỗng để tránh chia cho 0."""
    if not values:
        return None
    return sum(values) / len(values)


def _summarize_bucket(
    # Tập các bản ghi kết quả đã chấm của toàn bộ hoặc 1 category.
    rows: Sequence[Mapping[str, Any]],
) -> dict[str, Any]:
    """Gom các chỉ số trung bình cho một nhóm câu hỏi (dùng chung overall/category)."""
    positives = [r for r in rows if not r.get("is_negative")]
    negatives = [r for r in rows if r.get("is_negative")]
    latencies = [float(r.get("latency_ms") or 0.0) for r in rows]

    diag_values = [
        float(r["diagnostic_recall"])
        for r in positives
        if r.get("diagnostic_recall") is not None
    ]
    neg_outputs = [r.get("retrieved_ids") or [] for r in negatives]

    return {
        "total_queries": len(rows),
        "positive_queries": len(positives),
        "negative_queries": len(negatives),
        "hit_rate": _mean_or_none([float(r["hit_rate"]) for r in positives]),
        "recall": _mean_or_none([float(r["recall"]) for r in positives]),
        "capped_recall": _mean_or_none(
            [float(r["capped_recall"]) for r in positives]
        ),
        "precision": _mean_or_none([float(r["precision"]) for r in positives]),
        "mrr": _mean_or_none([float(r["rr"]) for r in positives]),
        "ndcg": _mean_or_none([float(r["ndcg"]) for r in positives]),
        "diagnostic_recall": _mean_or_none(diag_values),
        "fpr": false_positive_rate(neg_outputs) if negatives else None,
        "leaked_negatives": sum(1 for r in negatives if r.get("leaked")),
        "avg_latency_ms": _mean_or_none(latencies) or 0.0,
        "p95_latency_ms": percentile(
            values=latencies,  # Toàn bộ độ trễ đo được trong nhóm.
            p=95.0,  # Lấy mốc P95 để theo dõi các truy vấn chậm nhất.
        ),
    }


def aggregate_report(
    # Danh sách bản ghi sinh từ `evaluate_query_result(...)`.
    per_query_rows: Sequence[Mapping[str, Any]],
    # Ngưỡng Top K tương ứng (ghi vào metadata để báo cáo tự giải thích).
    k: int = 3,
) -> dict[str, Any]:
    """Tổng hợp báo cáo `overall` (kèm tách FPR ood/absent) và `by_category`.

    Lý do tách riêng `fpr_out_of_domain` và `fpr_in_domain_absent`: câu bẫy
    *ngoài ngành IT* (kế toán, barista) vốn rất xa về mặt ngữ nghĩa nên dễ
    chặn; trong khi câu bẫy *cùng ngành IT nhưng kho chưa có* (ClickHouse,
    Neo4j) mới là thứ vạch trần ngưỡng `score_threshold` đang lỏng.
    """
    overall = _summarize_bucket(per_query_rows)

    # Tách riêng 2 loại câu bẫy để soi rõ loại nào đang bị rò rác.
    ood_outputs = [
        r.get("retrieved_ids") or []
        for r in per_query_rows
        if r.get("is_negative") and r.get("category") == OUT_OF_DOMAIN_CATEGORY
    ]
    absent_outputs = [
        r.get("retrieved_ids") or []
        for r in per_query_rows
        if r.get("is_negative")
        and r.get("category") == IN_DOMAIN_ABSENT_CATEGORY
    ]
    overall["fpr_total"] = overall["fpr"]
    overall["fpr_out_of_domain"] = (
        false_positive_rate(ood_outputs) if ood_outputs else None
    )
    overall["fpr_in_domain_absent"] = (
        false_positive_rate(absent_outputs) if absent_outputs else None
    )

    # Gom bản ghi theo `category` (giữ thứ tự chữ cái ổn định khi so sánh A/B).
    buckets: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    for row in per_query_rows:
        buckets[str(row.get("category") or "unknown")].append(row)
    by_category = {
        cat_name: _summarize_bucket(cat_rows)
        for cat_name, cat_rows in sorted(buckets.items())
    }

    return {
        "k": k,
        "overall": overall,
        "by_category": by_category,
    }
