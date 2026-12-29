"""Bộ chạy đánh giá chất lượng truy xuất Skill Gap RAG (inprocess & HTTP).

Tệp hỗ trợ hai chế độ chạy trên cùng một bộ đề Golden Eval Set:
1. `--mode inprocess`: nạp thẳng mô hình embedding + Qdrant RAM trong tiến
   trình (dùng trên Google Colab GPU), bật chẩn đoán Top-M và quét nhanh
   nhiều ngưỡng `score_threshold` nhờ lớp đệm vector `_CachingEmbedder`.
2. `--mode http`: gọi thật tới `POST /resources/search` của máy chủ FastAPI
   đang chạy để đo chất lượng và độ trễ đầu-cuối giống hệt NestJS Backend.

Lưu ý thiết kế: tệp chỉ nhập thư viện chuẩn Python và `eval.metrics` ở cấp
top-level; mọi import `app.*` đều nạp lazy bên trong hàm chế độ `inprocess`
để các máy nhẹ (chỉ chạy unit test stdlib) vẫn kiểm thử được đầy đủ logic.
"""

from __future__ import annotations

# Nhóm 1: Thư viện chuẩn Python (sắp xếp theo thứ tự bảng chữ cái PEP 8).
import argparse  # Phân tích cờ dòng lệnh (`--mode`, `--split`, `--sweep`...).
from collections.abc import (
    Callable,  # Khai báo kiểu cho hàm callback `search_fn` / `diagnostic_fn`.
    Mapping,  # Kiểu ánh xạ chỉ đọc tránh sửa nhầm dữ liệu cấu hình/JSON.
    Sequence,  # Kiểu danh sách có thứ tự (list, tuple) cho kết quả xếp hạng.
)
from datetime import (
    datetime,  # Sinh mốc thời gian UTC ghi vào metadata báo cáo JSON.
    timezone,  # Đảm bảo dấu thời gian ISO-8601 luôn chuẩn UTC (+00:00).
)
import hashlib  # Tính mã băm SHA-256 khóa đúng phiên bản kho 599 bản ghi.
import json  # Đọc bộ đề/kho học liệu và xuất báo cáo kết quả dạng JSON.
import math  # Kiểm tra ngưỡng sparse có phải số hữu hạn.
import os  # Đọc khóa `RAG_API_KEY` từ biến môi trường khi chạy chế độ HTTP.
from pathlib import Path  # Xử lý đường dẫn tệp an toàn trên macOS/Linux/Colab.
import sys  # Bổ sung `SERVICE_ROOT` vào `sys.path` khi chạy script trực tiếp.
import time  # Đo độ trễ thực thi chính xác cao bằng `time.perf_counter()`.
from typing import Any  # Kiểu động cho payload JSON/Qdrant linh hoạt.
import urllib.error  # Bắt lỗi mạng và mã lỗi HTTP (4xx/5xx) khi gọi API.
import urllib.request  # Gọi HTTP POST thuần stdlib, không cần cài `requests`.

# Chèn thư mục gốc `skill-gap-rag` vào `sys.path` để script chạy ổn định
# bằng cả 3 cách: `python3 backend/tools/skill-gap-rag/eval/run_eval.py`,
# `python3 eval/run_eval.py`, và `python3 -m eval.run_eval`.
SERVICE_ROOT = Path(__file__).resolve().parent.parent
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

# Nhóm 3: Module nội bộ thuần Python thuộc gói `eval` (sau chỉnh `sys.path`).
from eval.metrics import (  # noqa: E402
    IN_DOMAIN_ABSENT_CATEGORY,  # Nhãn nhóm bẫy IT nhưng kho chưa có tài liệu.
    OUT_OF_DOMAIN_CATEGORY,  # Nhãn nhóm bẫy ngoài ngành IT hoàn toàn.
    aggregate_report,  # Gom điểm toàn cục (`overall`) và theo từng nhóm.
    evaluate_query_result,  # Chấm trọn bộ chỉ số cho một câu hỏi đơn lẻ.
    percentile,  # Tính phân vị (P25, Median, P75, P95) thuần Python.
)

# Đường dẫn mặc định khớp đúng cấu trúc thư mục `eval/data/` sau tổ chức lại.
DEFAULT_CATALOG_PATH = SERVICE_ROOT / "data" / "verified_resources.json"
DEFAULT_DEV_PATH = SERVICE_ROOT / "eval" / "data" / "golden_dev.json"
DEFAULT_HOLDOUT_PATH = SERVICE_ROOT / "eval" / "data" / "golden_holdout.json"
# Đường dẫn mặc định tới bộ Silver Test Set 900 câu dữ liệu thật DB.
DEFAULT_SILVER_PATH = SERVICE_ROOT / "eval" / "data" / "silver_test.json"

# URL mặc định của dịch vụ FastAPI nội bộ khi chọn `--mode http`.
DEFAULT_API_URL = "http://127.0.0.1:8000"

# Sai số dấu phẩy động khi so sánh `ndcg == 1.0` (tránh lỗi 0.9999999999999).
FLOAT_EPSILON = 1e-9

# Bảng tên ngắn hiển thị cho 3 loại lỗi trong báo cáo phân tích lỗi.
ERROR_LABELS_VI: dict[str, str] = {
    "retrieval_miss": "Tìm thô trượt (retrieval_miss)",
    "ranking_inversion": "Xếp hạng lệch (ranking_inversion)",
    "false_positive_leak": "Bẫy lọt rác (false_positive_leak)",
}


def load_catalog_index(
    # Đường dẫn tới tệp `verified_resources.json`.
    catalog_path: Path,
) -> tuple[list[dict[str, Any]], dict[str, str], dict[str, dict[str, Any]], str]:
    """Đọc kho học liệu và dựng bảng tra ngược `url.lower() -> id`.

    Lý do cần `url_to_id`: hàm `sanitize_resource_item()` và endpoint
    `POST /resources/search` lược bỏ trường `id` để giữ gọn hợp đồng HTTP với
    NestJS. Vì toàn bộ 599 URL đều duy nhất không phân biệt hoa/thường, bộ
    chấm có thể ánh xạ ngược từ URL về đúng `id` mà không phải sửa API.
    """
    if not catalog_path.is_file():
        raise FileNotFoundError(
            f"Không tìm thấy kho tài liệu tại: {catalog_path}"
        )

    # Đọc raw bytes trước để mã băm SHA-256 khớp từng byte với metadata bộ đề.
    raw_bytes = catalog_path.read_bytes()
    sha256_prefix = hashlib.sha256(raw_bytes).hexdigest()[:12]
    raw_records = json.loads(raw_bytes.decode("utf-8"))
    if not isinstance(raw_records, list):
        raise ValueError(
            f"Kho học liệu phải là một mảng JSON: {catalog_path}"
        )

    records: list[dict[str, Any]] = []
    url_to_id: dict[str, str] = {}
    id_to_record: dict[str, dict[str, Any]] = {}
    for raw_item in raw_records:
        if not isinstance(raw_item, Mapping):
            continue
        record = dict(raw_item)
        records.append(record)
        doc_id = str(record.get("id") or "").strip()
        url_key = str(record.get("url") or "").strip().lower()
        if doc_id:
            id_to_record[doc_id] = record
        if doc_id and url_key:
            url_to_id[url_key] = doc_id

    return records, url_to_id, id_to_record, sha256_prefix


def load_eval_queries(
    # Tập cần nạp: 'dev', 'holdout', 'all', 'silver' hoặc 'all_1000'.
    split: str,
    # Đường dẫn tệp câu hỏi DEV (80 câu Golden thật).
    dev_path: Path,
    # Đường dẫn tệp câu hỏi HOLD-OUT (20 câu Golden thật).
    holdout_path: Path,
    # Mã băm SHA-256 12 ký tự đầu của kho học liệu hiện tại để đối chiếu.
    catalog_sha256_prefix: str,
    # Đường dẫn tệp Silver Test Set (900 câu thật); mặc định chuẩn repo.
    silver_path: Path = DEFAULT_SILVER_PATH,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Nạp danh sách câu hỏi theo `split` và kiểm tra khớp phiên bản kho."""
    selected_paths: list[tuple[str, Path]]
    if split == "dev":
        selected_paths = [("dev", dev_path)]
    elif split == "holdout":
        selected_paths = [("holdout", holdout_path)]
    elif split == "all":
        selected_paths = [("dev", dev_path), ("holdout", holdout_path)]
    elif split == "silver":
        # Chỉ nạp bộ Silver Test Set 900 câu để kiểm tra độ phủ diện rộng.
        selected_paths = [("silver", silver_path)]
    elif split == "all_1000":
        # Nạp gộp cả 3 tập (80 dev + 20 hold-out + 900 silver) trong một lượt
        # suy luận, sau đó `main()` tách riêng bảng đối chiếu theo tầng.
        selected_paths = [
            ("dev", dev_path),
            ("holdout", holdout_path),
            ("silver", silver_path),
        ]
    else:
        raise ValueError(
            f"Giá trị --split không hợp lệ: {split!r}. "
            "Chỉ chấp nhận 'dev', 'holdout', 'all', 'silver' hoặc 'all_1000'."
        )

    queries: list[dict[str, Any]] = []
    dataset_versions: dict[str, str] = {}
    expected_hashes: dict[str, str] = {}
    hash_match = True

    for split_name, file_path in selected_paths:
        if not file_path.is_file():
            raise FileNotFoundError(
                f"Không tìm thấy tệp bộ đề {split_name} tại: {file_path}"
            )
        payload = json.loads(file_path.read_text(encoding="utf-8"))
        metadata = payload.get("metadata") or {}
        dataset_versions[split_name] = str(
            metadata.get("dataset_version") or "unknown"
        )
        expected_hash = str(metadata.get("catalog_sha256_prefix") or "")
        expected_hashes[split_name] = expected_hash
        # Ghi nhận cờ lệch hash thay vì crash, giúp người dùng vẫn đo thử khi
        # đang thử nghiệm kho học liệu phiên bản mới.
        if expected_hash and expected_hash != catalog_sha256_prefix:
            hash_match = False

        for query in payload.get("queries") or []:
            if isinstance(query, Mapping):
                queries.append(dict(query))

    meta_summary = {
        "split": split,
        "dataset_versions": dataset_versions,
        "expected_catalog_hashes": expected_hashes,
        "actual_catalog_hash": catalog_sha256_prefix,
        "catalog_hash_match": hash_match,
    }
    return queries, meta_summary


def parse_threshold_sweep(
    # Chuỗi danh sách ngưỡng phân cách bằng dấu phẩy (vd '0.50,0.55,0.70').
    raw: str,
) -> list[float]:
    """Chuyển chuỗi `--sweep-thresholds` thành danh sách float hợp lệ [0, 1].

    Giữ nguyên thứ tự người dùng nhập và tự khử giá trị trùng lặp.
    Ví dụ: `"0.50, 0.55, 0.55, 0.70"` -> `[0.5, 0.55, 0.7]`.
    """
    cleaned = (raw or "").strip()
    if not cleaned:
        return []

    thresholds: list[float] = []
    seen: set[float] = set()
    for part in cleaned.split(","):
        token = part.strip()
        if not token:
            continue
        try:
            value = float(token)
        except ValueError as exc:
            raise ValueError(
                f"Ngưỡng không phải số thực hợp lệ: {token!r}."
            ) from exc
        if not 0.0 <= value <= 1.0:
            raise ValueError(
                f"Ngưỡng phải nằm trong [0.0, 1.0], nhận được: {value}."
            )
        if value not in seen:
            seen.add(value)
            thresholds.append(value)
    return thresholds


def map_items_to_doc_ids(
    # Danh sách item dict trả về từ retriever hoặc API `/resources/search`.
    items: Sequence[Mapping[str, Any]],
    # Bảng ánh xạ ngược `url.strip().lower() -> doc_id` từ kho chuẩn.
    url_to_id: Mapping[str, str],
) -> tuple[list[str], list[str]]:
    """Ánh xạ ngược từng item trả về sang `doc_id` thông qua URL chữ thường.

    Nếu URL không có trong `url_to_id` (ví dụ server HTTP chạy bản kho cũ),
    vẫn giữ mã giữ chỗ `unknown:<url>` để không bỏ qua lặng lẽ khiến điểm
    `Precision` hoặc cờ `leaked` của câu bẫy bị báo tốt giả tạo.
    """
    doc_ids: list[str] = []
    unmapped_urls: list[str] = []
    for item in items:
        raw_url = str(item.get("url") or "").strip()
        url_key = raw_url.lower()
        if url_key in url_to_id:
            doc_ids.append(url_to_id[url_key])
        else:
            unmapped_urls.append(raw_url or "<empty-url>")
            doc_ids.append(f"unknown:{url_key or 'empty'}")
    return doc_ids, unmapped_urls


def classify_query_error(
    # Bản ghi kết quả đã chấm từ `evaluate_query_result(...)`.
    row: Mapping[str, Any],
    # Bản đồ nhãn chuẩn `doc_id -> 1 | 2` (`{}` nếu là câu bẫy).
    relevance_map: Mapping[str, float],
) -> str | None:
    """Phân loại nguyên nhân lỗi chính của 1 câu hỏi thành 3 nhóm chuẩn.

    - `false_positive_leak`: câu bẫy không có trong kho nhưng vẫn trả kết quả.
    - `retrieval_miss`: không vớt được đáp án đúng (hoặc tài liệu bậc 2) ở
      cả Top K cuối lẫn Top M chẩn đoán -> lỗi ở bước tìm thô / embedding.
    - `ranking_inversion`: đã vớt được đáp án nhưng bị xếp sau tài liệu kém
      hơn / lạc đề hoặc bị đẩy rớt khỏi Top K -> lỗi ở bước xếp hạng.
    Trả `None` khi câu hỏi đạt kết quả hoàn hảo (`nDCG == 1.0` hoặc bẫy rỗng).
    """
    if row.get("is_negative"):
        return "false_positive_leak" if row.get("leaked") else None

    ndcg = float(row.get("ndcg") or 0.0)
    if ndcg >= 1.0 - FLOAT_EPSILON:
        return None

    hit_rate = float(row.get("hit_rate") or 0.0)
    diag_recall = row.get("diagnostic_recall")
    # Trường hợp trượt trắng hoàn toàn ở Top K.
    if hit_rate <= 0.0:
        if diag_recall is not None and float(diag_recall) > 0.0:
            # Có xuất hiện trong Top M nhưng bị rớt khỏi Top K -> lỗi xếp hạng.
            return "ranking_inversion"
        return "retrieval_miss"

    # Trường hợp có trúng ít nhất 1 tài liệu đúng nhưng `nDCG < 1.0`:
    # kiểm tra xem có tài liệu bậc 2 nào lọt được vào Top K hoặc Top M không.
    grade2_ids = {
        doc_id for doc_id, score in relevance_map.items() if float(score) >= 2
    }
    retrieved_top_k = set(row.get("retrieved_ids") or [])
    if grade2_ids and not (retrieved_top_k & grade2_ids):
        diagnostic_ids = row.get("diagnostic_ids")
        # Chỉ khi có danh sách Top M và bậc 2 cũng vắng mặt trong Top M mới
        # kết luận là `retrieval_miss`; còn lại là bị đẩy hạng xuống dưới.
        if diagnostic_ids is not None and not (
            set(diagnostic_ids) & grade2_ids
        ):
            return "retrieval_miss"
    return "ranking_inversion"


def _summarize_scores(values: Sequence[float]) -> dict[str, Any] | None:
    """Tính thống kê phân phối điểm COSINE (`min/p25/median/p75/max`)."""
    if not values:
        return None
    return {
        "count": len(values),
        "min": round(min(values), 4),
        "p25": round(percentile(values=values, p=25.0), 4),
        "median": round(percentile(values=values, p=50.0), 4),
        "p75": round(percentile(values=values, p=75.0), 4),
        "max": round(max(values), 4),
    }


def summarize_score_distribution(
    # Toàn bộ bản ghi kết quả từng câu đã đính kèm `top1_cosine_score`.
    per_query_rows: Sequence[Mapping[str, Any]],
) -> dict[str, Any]:
    """Thống kê phân phối điểm COSINE Top-1 giữa câu đúng và câu bẫy.

    Chỉ tính trên các câu có `top1_cosine_score` (tức chế độ `inprocess`).
    Nhóm `positive_null_code` là thước đo công bằng nhất để chọn ngưỡng
    `RAG_SCORE_THRESHOLD` vì nó đi thẳng vào Tầng 2/3 giống câu bẫy.
    """
    pos_null_scores = [
        float(r["top1_cosine_score"])
        for r in per_query_rows
        if not r.get("is_negative")
        and r.get("canonical_code") is None
        and r.get("top1_cosine_score") is not None
    ]
    neg_ood_scores = [
        float(r["top1_cosine_score"])
        for r in per_query_rows
        if r.get("is_negative")
        and r.get("category") == OUT_OF_DOMAIN_CATEGORY
        and r.get("top1_cosine_score") is not None
    ]
    neg_absent_scores = [
        float(r["top1_cosine_score"])
        for r in per_query_rows
        if r.get("is_negative")
        and r.get("category") == IN_DOMAIN_ABSENT_CATEGORY
        and r.get("top1_cosine_score") is not None
    ]
    neg_all_scores = neg_ood_scores + neg_absent_scores

    return {
        "positive_null_code": _summarize_scores(pos_null_scores),
        "negative_out_of_domain": _summarize_scores(neg_ood_scores),
        "negative_in_domain_absent": _summarize_scores(neg_absent_scores),
        "negative_all": _summarize_scores(neg_all_scores),
    }


class _CachingEmbedder:
    """Lớp bọc bộ sinh embedding có cache `embed_query` trong RAM.

    Mục đích: tránh mã hóa lại 80 câu hỏi nhiều lần khi chạy chẩn đoán Top-M
    và quét 7 ngưỡng `--sweep-thresholds`, trong khi vẫn chạy nguyên vẹn
    100% logic của `SkillGapRetriever.search(...)`.
    """

    def __init__(
        # Đối tượng embedder gốc (`SentenceTransformerEmbedder` hoặc mock).
        self,
        base_embedder: Any,
    ) -> None:
        self._base = base_embedder
        # Bộ đệm ánh xạ chuỗi truy vấn đã strip -> vector float đã tính.
        self._query_cache: dict[str, list[float]] = {}
        # Bộ đếm số lần gọi model thật (tiện xác minh cache trong unit test).
        self.embed_query_calls = 0

    @property
    def model_name(self) -> str:
        """Chuyển tiếp tên mô hình từ embedder gốc."""
        return str(self._base.model_name)

    @property
    def device(self) -> str:
        """Chuyển tiếp thiết bị thực thi (`cuda`/`mps`/`cpu`)."""
        return str(self._base.device)

    @property
    def dimension(self) -> int:
        """Chuyển tiếp số chiều vector đầu ra."""
        return int(self._base.dimension)

    def embed_query(self, text: str) -> list[float]:
        """Trả vector từ cache nếu đã tính, ngược lại gọi embedder gốc."""
        cache_key = (text or "").strip()
        cached = self._query_cache.get(cache_key)
        if cached is not None:
            # Trả bản sao nông để caller bên ngoài không sửa nhầm cache.
            return list(cached)
        vector = [float(x) for x in self._base.embed_query(cache_key)]
        self._query_cache[cache_key] = vector
        self.embed_query_calls += 1
        return list(vector)

    def embed_passages(self, texts: Sequence[str]) -> list[list[float]]:
        """Chuyển tiếp trực tiếp bước nhúng tài liệu hàng loạt."""
        return self._base.embed_passages(texts)


def _error_sort_key(row: Mapping[str, Any]) -> tuple[int, float, str]:
    """Khóa sắp xếp ưu tiên câu lỗi nặng nhất lên đầu báo cáo."""
    error_type = row.get("error_type")
    qid = str(row.get("id") or "")
    if row.get("is_negative"):
        # Câu bẫy lọt rác xếp mức ưu tiên 1 (ngay sau trượt trắng hoàn toàn).
        return (1, 0.0, qid)

    hit_rate = float(row.get("hit_rate") or 0.0)
    ndcg = float(row.get("ndcg") or 0.0)
    if error_type == "retrieval_miss" and hit_rate <= 0.0:
        return (0, ndcg, qid)
    if error_type == "ranking_inversion" and hit_rate <= 0.0:
        return (2, ndcg, qid)
    return (3, ndcg, qid)


def evaluate_dataset(
    # Danh sách câu hỏi từ `load_eval_queries(...)`.
    queries: Sequence[Mapping[str, Any]],
    # Hàm nhận `request` dict (kèm `limit`) và trả list item dict kết quả.
    search_fn: Callable[[Mapping[str, Any]], Sequence[Mapping[str, Any]]],
    # Bảng ánh xạ ngược `url.lower() -> doc_id`.
    url_to_id: Mapping[str, str],
    # Bảng tra tiêu đề thật theo `doc_id` phục vụ báo cáo phân tích lỗi.
    id_to_record: Mapping[str, Mapping[str, Any]],
    # Ngưỡng Top K chấm điểm cuối (mặc định 3 khớp giao diện HireUS).
    k: int = 3,
    # Callback chẩn đoán tùy chọn trả `(diagnostic_ids, top1_cosine_score)`.
    diagnostic_fn: (
        Callable[
            [Mapping[str, Any], int],
            tuple[list[str], float | None],
        ]
        | None
    ) = None,
    # Ngưỡng Top M dùng khi đo `Recall@M` chẩn đoán (mặc định 20).
    diagnostic_top_k: int = 20,
) -> dict[str, Any]:
    """Chạy bộ đề, chấm chỉ số từng câu, tổng hợp báo cáo và gom câu lỗi."""
    per_query_rows: list[dict[str, Any]] = []
    all_unmapped: list[str] = []
    seen_unmapped: set[str] = set()

    for query in queries:
        qid = str(query.get("id") or "")
        category = str(query.get("category") or "unknown")
        is_negative = bool(query.get("is_negative"))
        relevance_map: dict[str, float] = {
            str(doc_id): float(score)
            for doc_id, score in (query.get("relevance") or {}).items()
        }
        # Ghi đè `limit` theo cờ `--k` để mọi câu được đo trên cùng mốc Top K.
        request_payload = dict(query.get("request") or {})
        request_payload["limit"] = k

        # Đo thời gian xử lý thực tế (đơn vị mili-giây) riêng cho `search_fn`.
        start_time = time.perf_counter()
        raw_items = list(search_fn(request_payload))
        latency_ms = (time.perf_counter() - start_time) * 1000.0

        retrieved_ids, unmapped_urls = map_items_to_doc_ids(
            items=raw_items,  # Danh sách tài liệu từ retriever / HTTP API.
            url_to_id=url_to_id,  # Bảng tra ngược URL chữ thường -> `id`.
        )
        for bad_url in unmapped_urls:
            if bad_url not in seen_unmapped:
                seen_unmapped.add(bad_url)
                all_unmapped.append(bad_url)

        diagnostic_ids: list[str] | None = None
        top1_cosine_score: float | None = None
        if diagnostic_fn is not None:
            diagnostic_ids, top1_cosine_score = diagnostic_fn(
                request_payload,
                diagnostic_top_k,
            )

        row = evaluate_query_result(
            query_id=qid,  # Mã câu hỏi duy nhất (vd 'dev-015').
            category=category,  # Nhóm câu hỏi để phân rã báo cáo.
            retrieved_ids=retrieved_ids,  # Top K đã ánh xạ ngược về `id`.
            relevance_map=relevance_map,  # Đáp án chuẩn bậc 1/2.
            is_negative=is_negative,  # Cờ đánh dấu câu bẫy âm tính.
            k=k,  # Ngưỡng đánh giá đầu ra cuối.
            latency_ms=latency_ms,  # Độ trễ đo riêng lượt tìm kiếm chính.
            diagnostic_ids=diagnostic_ids,  # Danh sách Top M tìm thô (nếu có).
            diagnostic_k=diagnostic_top_k,  # Ngưỡng M chẩn đoán (mặc định 20).
        )

        # Bổ sung ngữ cảnh để báo cáo JSON và màn hình in rõ từng câu sai.
        row["label"] = str(request_payload.get("label") or "")
        row["jd_quote"] = str(request_payload.get("jd_quote") or "")
        row["feature_key"] = str(request_payload.get("feature_key") or "")
        row["canonical_code"] = request_payload.get("canonical_code")
        row["target_role"] = request_payload.get("target_role")
        # Lưu thông tin nguồn tin thật DB (nếu có) để truy vết từng câu lỗi.
        if isinstance(query.get("source"), Mapping):
            row["source"] = dict(query["source"])
        row["relevance"] = {
            doc_id: int(score) for doc_id, score in relevance_map.items()
        }
        row["diagnostic_ids"] = diagnostic_ids
        row["top1_cosine_score"] = (
            round(float(top1_cosine_score), 4)
            if top1_cosine_score is not None
            else None
        )
        row["retrieved_preview"] = [
            {
                "id": doc_id,
                "rel": int(relevance_map.get(doc_id, 0)),
                "title": str(
                    (id_to_record.get(doc_id) or {}).get("title") or doc_id
                ),
            }
            for doc_id in row["retrieved_ids"]
        ]
        row["error_type"] = classify_query_error(
            row=row,  # Kết quả vừa chấm điểm của câu hiện tại.
            relevance_map=relevance_map,  # Đáp án bậc 1/2 để soi trượt bậc 2.
        )
        per_query_rows.append(row)

    report = aggregate_report(
        per_query_rows=per_query_rows,  # Danh sách chấm điểm toàn bộ câu hỏi.
        k=k,  # Lưu ngưỡng K vào metadata báo cáo.
    )
    score_distribution = summarize_score_distribution(per_query_rows)
    errors = sorted(
        (r for r in per_query_rows if r.get("error_type") is not None),
        key=_error_sort_key,
    )
    return {
        "report": report,
        "score_distribution": score_distribution,
        "per_query": per_query_rows,
        "errors": errors,
        "unmapped_urls": all_unmapped,
    }


def sweep_thresholds_inprocess(
    # Danh sách câu hỏi dùng quét ngưỡng (khuyến nghị chỉ dùng `dev`).
    queries: Sequence[Mapping[str, Any]],
    # Embedder đã bọc `_CachingEmbedder` để tái dùng vector đã tính.
    embedder: Any,
    # Kho vector Qdrant (hoặc mock store trong unit test).
    store: Any,
    # Bảng ánh xạ ngược `url.lower() -> doc_id`.
    url_to_id: Mapping[str, str],
    # Bảng tra metadata tài liệu theo `doc_id`.
    id_to_record: Mapping[str, Mapping[str, Any]],
    # Danh sách ngưỡng COSINE cần thử nghiệm (vd [0.5, 0.55, 0.65, 0.75]).
    thresholds: Sequence[float],
    # Giữ cố định cờ `strict_canonical_match` giống cấu hình đang đánh giá.
    strict_canonical_match: bool,
    # Ngưỡng Top K chấm đầu ra cuối.
    k: int = 3,
    # Bộ mã hóa BM25. `None` thì chỉ tìm theo ngữ nghĩa.
    sparse_encoder: Any = None,
    # Ngưỡng điểm từ khóa ở tầng 2 và 3, giữ nguyên trong mỗi lượt quét.
    sparse_score_threshold: float | None = None,
) -> list[dict[str, Any]]:
    """Thử nhiều ngưỡng dense trên cùng bộ vector lưu trong RAM.

    Ví dụ: thử lần lượt 0.5 và 0.7 trong khi giữ nguyên ngưỡng sparse 0.25.
    """
    # Lazy-import để module `run_eval` giữ được khả năng import thuần stdlib.
    from app.retriever import SkillGapRetriever

    sweep_rows: list[dict[str, Any]] = []
    for threshold in thresholds:
        retriever = SkillGapRetriever(
            embedder=embedder,  # Tái sử dụng cache vector đã tính từ lượt đầu.
            store=store,  # Kho vector Qdrant đang lưu sẵn 599 bản ghi.
            score_threshold=threshold,  # Ngưỡng COSINE đang thử nghiệm.
            strict_canonical_match=strict_canonical_match,  # Giữ Tầng 1.
            sparse_encoder=sparse_encoder,  # Giữ nguyên nhánh BM25 nếu bật.
            sparse_score_threshold=sparse_score_threshold,  # Ngưỡng Sparse.
        )

        def _search_for_threshold(
            req: Mapping[str, Any],
            _retriever: Any = retriever,
        ) -> list[dict[str, str]]:
            return _retriever.search(
                # Nhãn kỹ năng thiếu cần tìm tài liệu học tập.
                label=str(req.get("label") or ""),
                # Khóa nhóm thuộc tính KB phục vụ lọc Tầng 2.
                feature_key=str(req.get("feature_key") or ""),
                # Mã chuẩn KB (hoặc None) phục vụ lọc cứng Tầng 1.
                canonical_code=req.get("canonical_code"),
                # Giới hạn số tài liệu trả ra khớp mốc Top K đánh giá.
                limit=int(req.get("limit") or k),
                # Trích dẫn ngữ cảnh JD giúp khớp đúng Deep Link.
                jd_quote=req.get("jd_quote"),
                # Mã chuyên môn đích (`SPEC_*`) để ưu tiên theo Role.
                target_role=req.get("target_role"),
            )

        eval_out = evaluate_dataset(
            queries=queries,  # Tập câu hỏi đánh giá.
            search_fn=_search_for_threshold,  # Retriever gắn ngưỡng hiện tại.
            url_to_id=url_to_id,  # Bảng ánh xạ ngược URL -> `id`.
            id_to_record=id_to_record,  # Bảng tra tiêu đề tài liệu.
            k=k,  # Ngưỡng Top K đầu ra cuối.
            diagnostic_fn=None,  # Bỏ chẩn đoán Top M để quét ngưỡng rất nhanh.
        )
        overall = eval_out["report"]["overall"]
        sweep_rows.append(
            {
                "threshold": threshold,
                "hit_rate": overall["hit_rate"],
                "recall": overall["recall"],
                "capped_recall": overall["capped_recall"],
                "precision": overall["precision"],
                "mrr": overall["mrr"],
                "ndcg": overall["ndcg"],
                "fpr_total": overall["fpr_total"],
                "fpr_out_of_domain": overall["fpr_out_of_domain"],
                "fpr_in_domain_absent": overall["fpr_in_domain_absent"],
                "leaked_negatives": overall["leaked_negatives"],
            }
        )
    return sweep_rows


def _extract_doc_id_from_hit(
    # Hit trả về từ Qdrant (`StoredResourceHit`) hoặc dict giả lập.
    hit: Any,
    # Bảng ánh xạ ngược `url.lower() -> doc_id` phòng trường hợp thiếu `id`.
    url_to_id: Mapping[str, str],
) -> str | None:
    """Trích xuất `doc_id` từ payload của hit vector search."""
    payload = getattr(hit, "payload", None)
    if payload is None and isinstance(hit, Mapping):
        payload = hit.get("payload", hit)
    if not isinstance(payload, Mapping):
        return None
    doc_id = str(payload.get("id") or "").strip()
    if doc_id:
        return doc_id
    url_key = str(payload.get("url") or "").strip().lower()
    if url_key in url_to_id:
        return url_to_id[url_key]
    return None


def _make_inprocess_diagnostic_fn(
    # Embedder đã bọc `_CachingEmbedder` để tái sử dụng vector đã tính.
    embedder: Any,
    # Kho vector Qdrant đang nạp 599 bản ghi.
    store: Any,
    # Bảng ánh xạ ngược `url.lower() -> doc_id`.
    url_to_id: Mapping[str, str],
    # Cờ strict để mô phỏng đúng phạm vi ứng viên Tầng 1 khi chẩn đoán.
    strict_canonical_match: bool,
    # Bộ mã hóa BM25 để lấy ứng viên Hybrid khi chẩn đoán.
    sparse_encoder: Any = None,
) -> Callable[[Mapping[str, Any], int], tuple[list[str], float | None]]:
    """Tạo hàm lấy ứng viên chẩn đoán và điểm COSINE cao nhất toàn kho.

    Điểm cao nhất luôn lấy từ kênh dense. Khi bật Hybrid, danh sách
    ứng viên dùng cả hai kênh và bỏ lọc theo điểm để tính `Rec@Diag`.
    """
    # Import tại chỗ để tách phần dựng truy vấn khỏi lúc nạp CLI.
    from app.retriever import build_search_query_text
    from app.sparse import build_sparse_query_text

    def _diagnose(
        req: Mapping[str, Any],
        top_k: int,
    ) -> tuple[list[str], float | None]:
        """Trả tối đa `top_k` mã tài liệu và điểm dense của một câu hỏi."""
        # Tên kỹ năng và đoạn JD được dùng để dựng cả hai dạng truy vấn.
        label_text = str(req.get("label") or "")
        jd_quote = req.get("jd_quote")
        query_text = build_search_query_text(
            # Nhãn kỹ năng gốc của câu hỏi trong bộ đề.
            label=label_text,
            # Khóa nhóm thuộc tính KB (đổi dấu chấm/gạch thành dấu cách).
            feature_key=str(req.get("feature_key") or ""),
            # Mã chuẩn KB nếu có (vd 'FW_NESTJS') để vector sát nghĩa hơn.
            canonical_code=req.get("canonical_code"),
            # Trích dẫn JD gốc giúp kéo đúng tài liệu chuyên sâu.
            jd_quote=jd_quote,
            # Vai trò chuyên môn đích để giữ ngữ cảnh khớp retriever.
            target_role=req.get("target_role"),
        )
        query_vector = embedder.embed_query(query_text)

        # Khi chỉ dùng dense, một lượt tìm toàn kho đủ cho cả hai kết quả.
        if sparse_encoder is None:
            # Lấy ít nhất một kết quả để đo điểm, kể cả khi `top_k` bằng 0.
            global_limit = max(1, top_k)
            global_hits = list(
                store.search(
                    query_vector=query_vector,  # Vector truy vấn từ cache.
                    limit=global_limit,  # Lấy đủ M ứng viên chẩn đoán.
                    score_threshold=None,  # Bỏ ngưỡng để đo điểm thật.
                )
            )
            top1_score = (
                float(getattr(global_hits[0], "score", 0.0))
                if global_hits
                else None
            )
            # `top_k <= 0` chỉ yêu cầu điểm, không cần mã tài liệu.
            if top_k <= 0:
                return [], top1_score

            # Dùng lại kết quả dense nếu cần bổ sung ứng viên toàn kho.
            query_sparse: Any = None
            diag_global_hits: list[Any] | None = global_hits
        else:
            # Ví dụ kết quả Hybrid có điểm RRF 0.032, còn bảng phân phối
            # cần điểm COSINE 0.83. Đo riêng lượt dense với `limit=1`.
            dense_top1_hits = list(
                store.search(
                    query_vector=query_vector,  # Vector dense từ cache.
                    limit=1,  # Chỉ cần điểm cao nhất toàn kho.
                    score_threshold=None,  # Không lọc ngưỡng COSINE.
                    query_sparse=None,  # Chỉ truy vấn kênh dense.
                )
            )
            top1_score = (
                float(getattr(dense_top1_hits[0], "score", 0.0))
                if dense_top1_hits
                else None
            )
            # Nếu chỉ đo điểm dense, dừng trước khi mã hóa từ khóa BM25.
            if top_k <= 0:
                return [], top1_score

            # Mã hóa một lần từ tên kỹ năng đã cắt khoảng trắng và đoạn JD.
            sparse_query_text = build_sparse_query_text(
                label=label_text.strip(),
                jd_quote=jd_quote,
            )
            query_sparse = sparse_encoder.encode_query(sparse_query_text)
            # Chỉ tìm Hybrid toàn kho ở bước sau nếu còn cần ứng viên.
            diag_global_hits = None

        # Gom danh sách `diagnostic_ids`: ưu tiên hit khớp mã KB (Tầng 1) nếu
        # câu có `canonical_code`, sau đó bù bằng ứng viên toàn cục (trừ khi
        # `strict_canonical_match=True` và Tầng 1 đã có kết quả).
        diagnostic_ids: list[str] = []
        seen_ids: set[str] = set()
        normalized_code = str(req.get("canonical_code") or "").strip().upper()
        tier1_found = False

        if normalized_code:
            # Tìm đúng mã trước, ví dụ `DOMK_GRPC`. Giữ ứng viên kể cả
            # khi chưa vượt ngưỡng để đo độ phủ của kho.
            tier1_kwargs: dict[str, Any] = {
                "query_vector": query_vector,
                "limit": top_k,
                "canonical_code": normalized_code,
                "score_threshold": None,
            }
            # Kho dense cũ không nhận tham số sparse. Khi chạy Hybrid,
            # chuyển vector BM25 nhưng vẫn bỏ ngưỡng điểm từ khóa.
            if sparse_encoder is not None:
                tier1_kwargs["query_sparse"] = query_sparse
                tier1_kwargs["sparse_score_threshold"] = None
            tier1_hits = list(store.search(**tier1_kwargs))
            for hit in tier1_hits:
                doc_id = _extract_doc_id_from_hit(hit, url_to_id)
                if doc_id and doc_id not in seen_ids:
                    seen_ids.add(doc_id)
                    diagnostic_ids.append(doc_id)
            tier1_found = bool(diagnostic_ids)

        if not (strict_canonical_match and tier1_found):
            # Có thể tái dùng lượt dense đã chạy. Với Hybrid, tìm toàn kho
            # bằng hai vector và bỏ cả hai ngưỡng để lấy ứng viên thô.
            if diag_global_hits is None:
                diag_global_hits = list(
                    store.search(
                        query_vector=query_vector,
                        limit=top_k,
                        score_threshold=None,
                        query_sparse=query_sparse,
                        sparse_score_threshold=None,
                    )
                )
            for hit in diag_global_hits:
                doc_id = _extract_doc_id_from_hit(hit, url_to_id)
                if doc_id and doc_id not in seen_ids:
                    seen_ids.add(doc_id)
                    diagnostic_ids.append(doc_id)
                if len(diagnostic_ids) >= top_k:
                    break

        return diagnostic_ids[:top_k], top1_score

    return _diagnose


def _build_inprocess_backend(
    # Toàn bộ bản ghi kho học liệu cần nạp vào Qdrant RAM.
    catalog_records: Sequence[Mapping[str, Any]],
    # Ghi đè tên model embedding (tùy chọn).
    model_override: str | None,
    # Ghi đè thiết bị suy luận (`cuda`/`mps`/`cpu`/`auto`).
    device_override: str | None,
    # Ghi đè ngưỡng `score_threshold` (tùy chọn).
    threshold_override: float | None,
    # Ghi đè cờ `strict_canonical_match` (tùy chọn).
    strict_override: bool | None,
    # Bật hoặc tắt Hybrid cho lượt đo. `None` dùng cấu hình môi trường.
    hybrid_override: bool | None = None,
    # Ngưỡng sparse cho lượt đo. `None` dùng cấu hình môi trường.
    sparse_threshold_override: float | None = None,
) -> tuple[Any, _CachingEmbedder, Any, dict[str, Any]]:
    """Khởi tạo embedder, Qdrant RAM cô lập và nạp sẵn kho 599 bản ghi."""
    from app.config import load_settings
    from app.embeddings import (
        SentenceTransformerEmbedder,
        build_resource_embedding_text,
    )
    from app.retriever import SkillGapRetriever
    from app.sparse import BM25SparseEncoder  # Mã hóa từ khóa khi bật Hybrid.
    from app.vector_store import QdrantResourceStore

    settings = load_settings()
    model_name = (model_override or settings.embedding_model).strip()
    device = (device_override or settings.embedding_device).strip().lower()
    score_threshold = (
        settings.score_threshold
        if threshold_override is None
        else float(threshold_override)
    )
    strict_canonical_match = (
        settings.strict_canonical_match
        if strict_override is None
        else bool(strict_override)
    )
    # Cờ CLI ưu tiên hơn cấu hình môi trường nếu có truyền giá trị.
    hybrid_enabled = (
        settings.hybrid_enabled
        if hybrid_override is None
        else bool(hybrid_override)
    )
    sparse_score_threshold = (
        settings.sparse_score_threshold
        if sparse_threshold_override is None
        else float(sparse_threshold_override)
    )
    # Chỉ tạo bộ mã hóa từ khóa khi lượt đo chạy Hybrid.
    sparse_encoder = BM25SparseEncoder() if hybrid_enabled else None

    base_embedder = SentenceTransformerEmbedder(
        model_name=model_name,  # Mô hình embedding cần đo benchmark.
        device=device,  # 'auto' tự chọn GPU CUDA trên Colab nếu khả dụng.
    )
    embedder = _CachingEmbedder(base_embedder)

    # Cố ý khóa `mode="memory"` để benchmark offline tuyệt đối không khóa
    # file SQLite `qdrant_storage/` hoặc ghi đè dữ liệu trên Qdrant Cloud.
    store = QdrantResourceStore(
        # Tên collection tách riêng đuôi `_eval` tránh nhầm dữ liệu thật.
        collection_name=f"{settings.qdrant_collection}_eval",
        # Lưu toàn bộ vector trong RAM để chạy nhanh và tự xóa khi đóng.
        mode="memory",
        # Dùng kiểu collection tương ứng với chế độ đang đo.
        hybrid_enabled=hybrid_enabled,
    )

    ingest_start = time.perf_counter()
    texts = [build_resource_embedding_text(rec) for rec in catalog_records]
    vectors = embedder.embed_passages(texts)
    # Mỗi tài liệu có thêm một vector BM25 khi bật Hybrid.
    sparse_vectors = (
        sparse_encoder.encode_passages(catalog_records)
        if sparse_encoder is not None
        else None
    )
    # Nạp tài liệu cùng hai danh sách vector theo đúng thứ tự bản ghi.
    store.upsert_resources(
        records=catalog_records,
        vectors=vectors,
        sparse_vectors=sparse_vectors,
    )
    ingest_seconds = time.perf_counter() - ingest_start

    retriever = SkillGapRetriever(
        embedder=embedder,  # Bộ nhúng có cache để tăng tốc sweep/chẩn đoán.
        store=store,  # Kho Qdrant RAM vừa nạp xong 599 bản ghi.
        score_threshold=score_threshold,  # Ngưỡng COSINE áp cho Tầng 2/3.
        strict_canonical_match=strict_canonical_match,  # Cờ dừng sớm Tầng 1.
        sparse_encoder=sparse_encoder,  # Bật/tắt kênh BM25 trong retriever.
        sparse_score_threshold=sparse_score_threshold,  # Ngưỡng Sparse.
    )
    effective_config = {
        "mode": "inprocess",
        "model": embedder.model_name,
        "device": embedder.device,
        "score_threshold": score_threshold,
        "strict_canonical_match": strict_canonical_match,
        "hybrid_enabled": hybrid_enabled,
        "sparse_score_threshold": sparse_score_threshold,
        "ingest_seconds": round(ingest_seconds, 2),
        "points_count": len(catalog_records),
    }
    return retriever, embedder, store, effective_config


def _make_http_search_fn(
    # URL gốc của máy chủ FastAPI (vd 'http://127.0.0.1:8000').
    api_url: str,
    # Giá trị header `X-API-Key` (để rỗng nếu server không bật auth).
    api_key: str,
    # Thời gian chờ tối đa cho mỗi request HTTP (giây).
    timeout: float,
) -> Callable[[Mapping[str, Any]], list[dict[str, Any]]]:
    """Tạo hàm gọi thật `POST /resources/search` khớp contract camelCase."""
    endpoint = f"{api_url.rstrip('/')}/resources/search"

    def _search_http(req: Mapping[str, Any]) -> list[dict[str, Any]]:
        # Đổi tên khóa sang camelCase giống hệt NestJS Backend gửi sang.
        body_dict = {
            "featureKey": str(req.get("feature_key") or ""),
            "canonicalCode": req.get("canonical_code"),
            "label": str(req.get("label") or ""),
            "limit": int(req.get("limit") or 3),
            "jdQuote": req.get("jd_quote"),
            "targetRole": req.get("target_role"),
        }
        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["X-API-Key"] = api_key

        http_request = urllib.request.Request(
            url=endpoint,  # Địa chỉ endpoint tìm kiếm của FastAPI.
            data=json.dumps(body_dict).encode("utf-8"),  # Body JSON UTF-8.
            headers=headers,  # Header JSON kèm `X-API-Key` nếu có.
            method="POST",  # Đúng phương thức của `/resources/search`.
        )
        try:
            with urllib.request.urlopen(
                http_request,
                timeout=timeout,
            ) as response:
                raw_body = response.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:300]
            raise RuntimeError(
                f"HTTP {exc.code} khi gọi {endpoint}: {detail}"
            ) from exc
        except urllib.error.URLError as exc:
            raise RuntimeError(
                f"Lỗi kết nối tới {endpoint}: {exc.reason}"
            ) from exc

        parsed = json.loads(raw_body)
        items = parsed.get("items") or []
        return [dict(item) for item in items if isinstance(item, Mapping)]

    return _search_http


def _fmt_metric(value: float | None, digits: int = 3) -> str:
    """Định dạng số đo sang chuỗi gọn (hoặc `N/A` nếu nhóm không có câu)."""
    if value is None:
        return "N/A"
    return f"{value:.{digits}f}"


def format_console_report(
    # Toàn bộ payload kết quả đánh giá (metadata, report, sweep, errors...).
    result_payload: Mapping[str, Any],
    # Số lượng câu lỗi nặng nhất muốn in chi tiết ra màn hình.
    show_errors: int = 15,
) -> str:
    """Định dạng báo cáo dễ đọc trên terminal và output cell Google Colab."""
    meta = result_payload.get("metadata") or {}
    report = result_payload.get("report") or {}
    overall = report.get("overall") or {}
    by_category = report.get("by_category") or {}
    k = int(report.get("k") or 3)
    diag_k = int(meta.get("diagnostic_top_k") or 20)

    lines: list[str] = [
        "=" * 78,
        "BÁO CÁO ĐÁNH GIÁ SKILL GAP RAG",
        "=" * 78,
        (
            f"Chế độ: {meta.get('mode')} | Split: {meta.get('split')} | "
            f"Model: {meta.get('model')} | Device: {meta.get('device')}"
        ),
        (
            f"Ngưỡng COSINE: {meta.get('score_threshold')} | "
            f"Strict Tầng 1: {meta.get('strict_canonical_match')} | "
            f"Kho: {meta.get('catalog_record_count')} bài "
            f"({meta.get('catalog_sha256_prefix')})"
        ),
    ]
    # Báo cáo có metadata Hybrid thì in chế độ đo và ngưỡng sparse.
    if "hybrid_enabled" in meta:
        sparse_thr_txt = (
            meta.get("sparse_score_threshold")
            if meta.get("sparse_score_threshold") is not None
            else "None"
        )
        lines.append(
            f"Hybrid BM25+RRF: {meta.get('hybrid_enabled')} | "
            f"Ngưỡng Sparse: {sparse_thr_txt}"
        )
    if meta.get("ingest_seconds") is not None:
        lines.append(
            f"Thời gian nạp Qdrant RAM: {meta.get('ingest_seconds')}s"
        )
    if not meta.get("catalog_hash_match", True):
        lines.append(
            "[CẢNH BÁO] Hash kho hiện tại khác metadata bộ đề — "
            "cần rà lại nhãn đáp án và các câu bẫy!"
        )
    if result_payload.get("unmapped_urls"):
        lines.append(
            f"[CẢNH BÁO] Có {len(result_payload['unmapped_urls'])} URL "
            "không ánh xạ được về ID kho chuẩn."
        )

    lines.extend(
        [
            "",
            f"--- CHỈ SỐ TỔNG QUÁT (Top-{k}, chẩn đoán Top-{diag_k}) ---",
            (
                f"Câu hỏi: {overall.get('total_queries')} "
                f"(dương: {overall.get('positive_queries')}, "
                f"bẫy: {overall.get('negative_queries')})"
            ),
            (
                f"Hit@{k}: {_fmt_metric(overall.get('hit_rate'))} | "
                f"Recall@{k}: {_fmt_metric(overall.get('recall'))} | "
                f"CappedRecall@{k}: "
                f"{_fmt_metric(overall.get('capped_recall'))} | "
                f"Precision@{k}: {_fmt_metric(overall.get('precision'))}"
            ),
            (
                f"MRR@{k}: {_fmt_metric(overall.get('mrr'))} | "
                f"nDCG@{k}: {_fmt_metric(overall.get('ndcg'))} | "
                f"Recall@{diag_k} (tìm thô): "
                f"{_fmt_metric(overall.get('diagnostic_recall'))}"
            ),
            (
                f"FPR tổng: {_fmt_metric(overall.get('fpr_total'))} "
                f"(lọt {overall.get('leaked_negatives')} câu) | "
                f"FPR ngoài IT: "
                f"{_fmt_metric(overall.get('fpr_out_of_domain'))} | "
                f"FPR IT vắng mặt: "
                f"{_fmt_metric(overall.get('fpr_in_domain_absent'))}"
            ),
            (
                f"Độ trễ trung bình: "
                f"{_fmt_metric(overall.get('avg_latency_ms'), 1)} ms | "
                f"P95: {_fmt_metric(overall.get('p95_latency_ms'), 1)} ms"
            ),
            "",
            "--- PHÂN RÃ THEO NHÓM (category) ---",
            (
                f"{'Nhóm':<28} {'N':>3} {'Hit':>6} {'Rec':>6} "
                f"{'Prec':>6} {'MRR':>6} {'nDCG':>6} {'FPR':>6}"
            ),
            "-" * 78,
        ]
    )

    for cat_name, bucket in by_category.items():
        lines.append(
            f"{cat_name:<28} {bucket['total_queries']:>3} "
            f"{_fmt_metric(bucket['hit_rate']):>6} "
            f"{_fmt_metric(bucket['recall']):>6} "
            f"{_fmt_metric(bucket['precision']):>6} "
            f"{_fmt_metric(bucket['mrr']):>6} "
            f"{_fmt_metric(bucket['ndcg']):>6} "
            f"{_fmt_metric(bucket['fpr']):>6}"
        )

    # Khi chạy `--split all_1000`, in thêm bảng tách riêng Golden vs Silver
    # để phát hiện nhanh nếu chất lượng hai tầng lệch nhau bất thường.
    by_tier = result_payload.get("report_by_tier") or {}
    if by_tier:
        lines.extend(
            [
                "",
                "--- ĐỐI CHIẾU THEO TẦNG (golden vs silver) ---",
                (
                    f"{'Tầng':<28} {'N':>3} {'Hit':>6} {'Rec':>6} "
                    f"{'Prec':>6} {'MRR':>6} {'nDCG':>6} {'FPR':>6}"
                ),
                "-" * 78,
            ]
        )
        # Duyệt cố định `golden` trước rồi `silver` cho thứ tự bảng ổn định.
        for tier_name in ("golden", "silver"):
            tier_rep = by_tier.get(tier_name) or {}
            t_ov = tier_rep.get("overall") or {}
            if not t_ov:
                continue
            lines.append(
                f"{tier_name:<28} {t_ov['total_queries']:>3} "
                f"{_fmt_metric(t_ov['hit_rate']):>6} "
                f"{_fmt_metric(t_ov['recall']):>6} "
                f"{_fmt_metric(t_ov['precision']):>6} "
                f"{_fmt_metric(t_ov['mrr']):>6} "
                f"{_fmt_metric(t_ov['ndcg']):>6} "
                f"{_fmt_metric(t_ov['fpr']):>6}"
            )

    # Bảng phân phối điểm COSINE Top-1 (chỉ hiển thị khi có dữ liệu).
    score_dist = result_payload.get("score_distribution") or {}
    if any(stats is not None for stats in score_dist.values()):
        lines.extend(
            [
                "",
                "--- PHÂN PHỐI ĐIỂM COSINE TOP-1 ---",
                (
                    f"{'Nhóm':<28} {'N':>3} {'Min':>7} {'P25':>7} "
                    f"{'Med':>7} {'P75':>7} {'Max':>7}"
                ),
                "-" * 78,
            ]
        )
        for group_name, stats in score_dist.items():
            if stats is None:
                continue
            lines.append(
                f"{group_name:<28} {stats['count']:>3} "
                f"{stats['min']:>7.4f} {stats['p25']:>7.4f} "
                f"{stats['median']:>7.4f} {stats['p75']:>7.4f} "
                f"{stats['max']:>7.4f}"
            )

    # Bảng quét ngưỡng `score_threshold` (nếu có truyền `--sweep-thresholds`).
    sweep_rows = result_payload.get("threshold_sweep") or []
    if sweep_rows:
        lines.extend(
            [
                "",
                "--- QUÉT NGƯỠNG SCORE_THRESHOLD ---",
                (
                    f"{'Thr':>5} {'Rec':>6} {'nDCG':>6} {'MRR':>6} "
                    f"{'FPR_tot':>8} {'FPR_ood':>8} {'FPR_abs':>8} {'Leak':>5}"
                ),
                "-" * 78,
            ]
        )
        for srow in sweep_rows:
            lines.append(
                f"{srow['threshold']:>5.2f} "
                f"{_fmt_metric(srow['recall']):>6} "
                f"{_fmt_metric(srow['ndcg']):>6} "
                f"{_fmt_metric(srow['mrr']):>6} "
                f"{_fmt_metric(srow['fpr_total']):>8} "
                f"{_fmt_metric(srow['fpr_out_of_domain']):>8} "
                f"{_fmt_metric(srow['fpr_in_domain_absent']):>8} "
                f"{srow['leaked_negatives']:>5}"
            )

    # In Top N câu lỗi nặng nhất để người dùng phân tích lỗi (Error Analysis).
    errors = result_payload.get("errors") or []
    if show_errors > 0 and errors:
        shown = errors[:show_errors]
        lines.extend(
            [
                "",
                f"--- PHÂN TÍCH LỖI ({len(shown)} / {len(errors)} câu lỗi) ---",
            ]
        )
        for idx, err in enumerate(shown, start=1):
            err_code = str(err.get("error_type") or "")
            err_label = ERROR_LABELS_VI.get(err_code, err_code)
            code_txt = err.get("canonical_code") or "null"
            score_txt = (
                f"{err['top1_cosine_score']:.4f}"
                if err.get("top1_cosine_score") is not None
                else "N/A"
            )
            lines.append(
                f"{idx}. [{err['id']}] ({err['category']} | code={code_txt} "
                f"| top1={score_txt}) -> {err_label}"
            )
            lines.append(f"   Label: {err.get('label')}")
            if not err.get("is_negative"):
                grade2 = [
                    doc_id
                    for doc_id, rel in (err.get("relevance") or {}).items()
                    if rel >= 2
                ]
                lines.append(
                    f"   nDCG={_fmt_metric(err.get('ndcg'))} | "
                    f"Recall@{diag_k}="
                    f"{_fmt_metric(err.get('diagnostic_recall'))} | "
                    f"Bậc 2 mong đợi: {', '.join(grade2[:3])}"
                )
            preview = err.get("retrieved_preview") or []
            if preview:
                rendered = ", ".join(
                    f"[rel={p['rel']}] {p['id']}" for p in preview
                )
                lines.append(f"   Thực trả: {rendered}")
            else:
                lines.append("   Thực trả: [] (rỗng)")
    elif show_errors > 0:
        lines.extend(["", "Không có câu lỗi nào trong lượt chạy này!"])

    lines.append("=" * 78)
    return "\n".join(lines)


def build_arg_parser() -> argparse.ArgumentParser:
    """Xây bộ phân tích tham số dòng lệnh cho `eval/run_eval.py`."""
    parser = argparse.ArgumentParser(
        description=(
            "Đánh giá chất lượng truy xuất Skill Gap RAG trên bộ đề "
            "Golden Eval Set (chế độ inprocess hoặc HTTP)."
        ),
    )
    parser.add_argument(
        "--mode",
        choices=("inprocess", "http"),
        default="inprocess",
        help="Chạy trực tiếp trên RAM/GPU ('inprocess') hoặc gọi API ('http').",
    )
    parser.add_argument(
        "--split",
        choices=("dev", "holdout", "all", "silver", "all_1000"),
        default="dev",
        help=(
            "Tập dữ liệu cần đo: dev (80), holdout (20), all (100 Golden), "
            "silver (900) hoặc all_1000 (1.000 câu thật)."
        ),
    )
    parser.add_argument(
        "--dev-path",
        type=Path,
        default=DEFAULT_DEV_PATH,
        help="Đường dẫn tệp golden_dev.json.",
    )
    parser.add_argument(
        "--holdout-path",
        type=Path,
        default=DEFAULT_HOLDOUT_PATH,
        help="Đường dẫn tệp golden_holdout.json.",
    )
    # Cho phép ghi đè đường dẫn Silver Test Set khi thử nghiệm bộ đề khác.
    parser.add_argument(
        "--silver-path",
        type=Path,
        default=DEFAULT_SILVER_PATH,
        help="Đường dẫn tệp silver_test.json (900 câu thật).",
    )
    parser.add_argument(
        "--catalog",
        type=Path,
        default=DEFAULT_CATALOG_PATH,
        help="Đường dẫn kho học liệu verified_resources.json.",
    )
    parser.add_argument(
        "--k",
        type=int,
        default=3,
        help="Ngưỡng Top K đánh giá đầu ra cuối (1..10, mặc định 3).",
    )
    parser.add_argument(
        "--diagnostic-top-k",
        type=int,
        default=20,
        help="Ngưỡng Top M chẩn đoán tìm thô (mặc định 20; 0 để tắt).",
    )
    parser.add_argument(
        "--model",
        default=None,
        help="Ghi đè tên model embedding (chỉ dùng cho --mode inprocess).",
    )
    parser.add_argument(
        "--device",
        default=None,
        help="Thiết bị chạy embedding: auto, cuda, mps hoặc cpu.",
    )
    parser.add_argument(
        "--threshold",
        type=float,
        default=None,
        help="Ghi đè RAG_SCORE_THRESHOLD [0.0..1.0] (inprocess).",
    )
    # `BooleanOptionalAction` tự tạo cặp cờ đối nghịch `--strict-canonical` và
    # `--no-strict-canonical`; mặc định `None` để lấy theo cấu hình `.env`.
    parser.add_argument(
        "--strict-canonical",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="Bật/tắt dừng sớm Tầng 1 khi đã khớp canonical_code.",
    )
    # `BooleanOptionalAction` tự sinh `--hybrid` / `--no-hybrid`; mặc định
    # `None` để lấy theo `RAG_HYBRID_ENABLED` trong cấu hình môi trường.
    parser.add_argument(
        "--hybrid",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="Bật/tắt Hybrid Search BM25+RRF (inprocess).",
    )
    # Ngưỡng sparse ở tầng 2 và 3. Điểm BM25 có thể vượt 1.0.
    parser.add_argument(
        "--sparse-threshold",
        type=float,
        default=None,
        help="Ghi đè RAG_SPARSE_SCORE_THRESHOLD (>= 0.0, inprocess).",
    )
    parser.add_argument(
        "--sweep-thresholds",
        default="",
        help="Danh sách ngưỡng cần quét, vd '0.50,0.55,0.60,0.65,0.70'.",
    )
    parser.add_argument(
        "--api-url",
        default=DEFAULT_API_URL,
        help="URL máy chủ FastAPI khi chọn --mode http.",
    )
    parser.add_argument(
        "--api-key",
        default="",
        help="Khóa X-API-Key cho --mode http (mặc định đọc env RAG_API_KEY).",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=30.0,
        help="Timeout mỗi request HTTP tính bằng giây (mặc định 30).",
    )
    parser.add_argument(
        "--show-errors",
        type=int,
        default=15,
        help="Số câu lỗi nặng nhất hiển thị trên màn hình (mặc định 15).",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=None,
        help="Đường dẫn lưu báo cáo JSON đầy đủ (tùy chọn).",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """Điểm vào CLI của script đánh giá `eval/run_eval.py`."""
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if not 1 <= args.k <= 10:
        parser.error("--k phải nằm trong khoảng 1..10.")
    if args.diagnostic_top_k < 0:
        parser.error("--diagnostic-top-k không được âm.")
    if args.threshold is not None and not 0.0 <= args.threshold <= 1.0:
        parser.error("--threshold phải nằm trong khoảng [0.0, 1.0].")
    # Chặn ngưỡng sparse âm hoặc vô hạn trước khi đọc dữ liệu để benchmark.
    if args.sparse_threshold is not None and (
        not math.isfinite(args.sparse_threshold)
        or args.sparse_threshold < 0.0
    ):
        parser.error("--sparse-threshold phải là số thực hữu hạn >= 0.0.")

    sweep_values = parse_threshold_sweep(args.sweep_thresholds)
    catalog_records, url_to_id, id_to_record, catalog_hash = (
        load_catalog_index(args.catalog)
    )
    queries, split_meta = load_eval_queries(
        # Tập cần đo ('dev'|'holdout'|'all'|'silver'|'all_1000').
        split=args.split,
        dev_path=args.dev_path,  # Đường dẫn golden_dev.json.
        holdout_path=args.holdout_path,  # Đường dẫn golden_holdout.json.
        catalog_sha256_prefix=catalog_hash,  # Mã băm kho hiện tại để so khớp.
        silver_path=args.silver_path,  # Đường dẫn silver_test.json.
    )

    store: Any = None
    sweep_rows: list[dict[str, Any]] = []
    try:
        if args.mode == "inprocess":
            retriever, embedder, store, effective_cfg = (
                _build_inprocess_backend(
                    catalog_records=catalog_records,  # 599 bản ghi nạp RAM.
                    model_override=args.model,  # Ghi đè model (nếu truyền).
                    device_override=args.device,  # Ghi đè GPU/CPU (nếu có).
                    threshold_override=args.threshold,  # Ngưỡng COSINE.
                    strict_override=args.strict_canonical,  # Ghi đè Tầng 1.
                    hybrid_override=args.hybrid,  # Ghi đè bật/tắt Hybrid.
                    # Ngưỡng từ khóa riêng, `None` dùng cấu hình môi trường.
                    sparse_threshold_override=args.sparse_threshold,
                )
            )

            def _search_inprocess(
                req: Mapping[str, Any],
            ) -> list[dict[str, str]]:
                return retriever.search(
                    # Nhãn kỹ năng thiếu lấy từ payload câu hỏi.
                    label=str(req.get("label") or ""),
                    # Khóa nhóm KB dùng cho bộ lọc Tầng 2.
                    feature_key=str(req.get("feature_key") or ""),
                    # Mã chuẩn KB dùng cho bộ lọc cứng Tầng 1.
                    canonical_code=req.get("canonical_code"),
                    # Giới hạn Top K (ghi đè theo cờ `--k`).
                    limit=int(req.get("limit") or args.k),
                    # Trích dẫn nguyên văn từ JD tăng độ sát ngữ nghĩa.
                    jd_quote=req.get("jd_quote"),
                    # Mã chuyên môn đích (`SPEC_*`) ưu tiên đúng Role.
                    target_role=req.get("target_role"),
                )

            diagnostic_fn = (
                _make_inprocess_diagnostic_fn(
                    embedder=embedder,  # Tái dùng vector cache.
                    store=store,  # Kho Qdrant RAM vừa nạp.
                    url_to_id=url_to_id,  # Bảng tra ngược URL -> `id`.
                    strict_canonical_match=effective_cfg[
                        "strict_canonical_match"
                    ],
                    sparse_encoder=retriever.sparse_encoder,  # BM25 hoặc None.
                )
                if args.diagnostic_top_k > 0
                else None
            )
            eval_out = evaluate_dataset(
                queries=queries,  # Danh sách câu hỏi đã nạp theo split.
                search_fn=_search_inprocess,  # Hàm gọi retriever nội bộ.
                url_to_id=url_to_id,  # Bảng ánh xạ ngược URL -> `id`.
                id_to_record=id_to_record,  # Bảng tra tiêu đề tài liệu.
                k=args.k,  # Ngưỡng Top K chấm điểm cuối.
                diagnostic_fn=diagnostic_fn,  # Hàm chẩn đoán Top M.
                diagnostic_top_k=args.diagnostic_top_k,  # Mặc định Top 20.
            )

            if sweep_values:
                sweep_rows = sweep_thresholds_inprocess(
                    queries=queries,  # Tập câu hỏi dùng quét ngưỡng.
                    embedder=embedder,  # Tái dùng toàn bộ cache vector.
                    store=store,  # Kho Qdrant RAM hiện có.
                    url_to_id=url_to_id,  # Bảng ánh xạ ngược URL -> `id`.
                    id_to_record=id_to_record,  # Bảng tra tiêu đề tài liệu.
                    thresholds=sweep_values,  # Danh sách ngưỡng cần thử.
                    strict_canonical_match=effective_cfg[
                        "strict_canonical_match"
                    ],
                    k=args.k,  # Giữ cùng mốc Top K với lượt chạy chính.
                    # Giữ cấu hình từ khóa khi chỉ quét ngưỡng COSINE.
                    sparse_encoder=retriever.sparse_encoder,
                    sparse_score_threshold=effective_cfg[
                        "sparse_score_threshold"
                    ],
                )
        else:
            api_key = args.api_key or os.getenv("RAG_API_KEY", "").strip()
            if sweep_values:
                print(
                    "[CẢNH BÁO] Chế độ --mode http không thể đổi "
                    "score_threshold trên server từ xa; bỏ qua phần quét.",
                    file=sys.stderr,
                )
            search_http = _make_http_search_fn(
                api_url=args.api_url,  # URL máy chủ FastAPI đích.
                api_key=api_key,  # Khóa X-API-Key (nếu bật auth).
                timeout=args.timeout,  # Giới hạn thời gian chờ mỗi câu.
            )
            effective_cfg = {
                "mode": "http",
                "model": "remote-server",
                "device": "remote",
                "score_threshold": "remote-config",
                "strict_canonical_match": "remote-config",
                # Chế độ Hybrid và ngưỡng do máy chủ HTTP đang chạy quyết định.
                "hybrid_enabled": "remote-config",
                "sparse_score_threshold": "remote-config",
                "api_url": args.api_url,
                "ingest_seconds": None,
            }
            eval_out = evaluate_dataset(
                queries=queries,  # Danh sách câu hỏi đã nạp theo split.
                search_fn=search_http,  # Gọi HTTP POST giống NestJS.
                url_to_id=url_to_id,  # Bảng ánh xạ ngược URL -> `id`.
                id_to_record=id_to_record,  # Bảng tra tiêu đề tài liệu.
                k=args.k,  # Ngưỡng Top K chấm điểm cuối.
                diagnostic_fn=None,  # HTTP API không trả Top M thô/score.
                diagnostic_top_k=args.diagnostic_top_k,  # Giữ metadata.
            )
    finally:
        # Luôn giải phóng tài nguyên Qdrant dù quá trình đánh giá gặp lỗi.
        if store is not None and hasattr(store, "close"):
            store.close()

    # Khi chạy gộp 1.000 câu, tách riêng báo cáo `golden` và `silver` theo
    # tiền tố mã `sil-` để đối chiếu độ nhất quán giữa hai tầng trên cùng
    # một lượt suy luận mà không phải chạy embedding lại hai lần.
    report_by_tier: dict[str, Any] = {}
    if args.split == "all_1000":
        # Mọi mã không bắt đầu bằng `sil-` thuộc 100 câu Golden (`dev-`/`ho-`).
        golden_rows = [
            r
            for r in eval_out["per_query"]
            if not str(r.get("id") or "").startswith("sil-")
        ]
        # Mọi mã bắt đầu bằng `sil-` thuộc 900 câu Silver.
        silver_rows = [
            r
            for r in eval_out["per_query"]
            if str(r.get("id") or "").startswith("sil-")
        ]
        report_by_tier = {
            "golden": aggregate_report(
                per_query_rows=golden_rows,  # 100 câu Golden thật.
                k=args.k,  # Giữ cùng mốc Top K đầu ra.
            ),
            "silver": aggregate_report(
                per_query_rows=silver_rows,  # 900 câu Silver thật.
                k=args.k,  # Giữ cùng mốc Top K đầu ra.
            ),
        }

    result_payload: dict[str, Any] = {
        "metadata": {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            **effective_cfg,
            **split_meta,
            "catalog_record_count": len(catalog_records),
            "catalog_sha256_prefix": catalog_hash,
            "k": args.k,
            "diagnostic_top_k": args.diagnostic_top_k,
        },
        "report": eval_out["report"],
        "report_by_tier": report_by_tier,
        "score_distribution": eval_out["score_distribution"],
        "threshold_sweep": sweep_rows,
        "unmapped_urls": eval_out["unmapped_urls"],
        "errors": eval_out["errors"],
        "per_query": eval_out["per_query"],
    }

    print(
        format_console_report(
            result_payload=result_payload,  # Báo cáo đầy đủ vừa tính.
            show_errors=args.show_errors,  # Số câu lỗi in ra màn hình.
        )
    )

    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(
            json.dumps(result_payload, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        print(f"Đã lưu báo cáo JSON tại: {args.out}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
