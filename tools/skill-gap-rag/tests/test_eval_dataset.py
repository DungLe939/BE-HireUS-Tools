"""Unit test cho công thức RAG, bộ đề thật 1.000 câu (`v2.0.0`) và runner.

Tệp kiểm thử gồm bốn bộ test thuần thư viện chuẩn Python (không cần PyTorch,
`sentence-transformers` hay `qdrant-client`):
1. `RetrievalMetricsTests`: kiểm chứng công thức `eval/metrics.py` khớp đúng
   ví dụ tính nhẩm trong sổ tay `rag-evaluation-handbook.md`.
2. `GoldenEvalDatasetTests`: khóa toàn vẹn 100 câu Golden thật (`80 dev` +
   `20 hold-out`) trích nguyên văn từ bảng `public.job_opportunities`.
3. `SilverEvalDatasetTests`: khóa toàn vẹn 900 câu Silver thật, cách ly
   `job_id` tuyệt đối với Golden và độ phủ gộp 1.000 câu trên kho 599.
4. `EvalRunnerTests`: kiểm thử `eval/run_eval.py` và notebook Colab.
"""

from __future__ import annotations

# Nhóm 1: Thư viện chuẩn Python phục vụ băm tệp, đọc JSON, regex, đường dẫn
# và chạy bộ kiểm thử `unittest` (sắp xếp theo thứ tự bảng chữ cái PEP 8).
import ast  # Phân tích cú pháp Python (AST) của các code cell notebook.
from collections import Counter  # Đếm số câu hỏi thực tế theo từng nhóm.
import contextlib  # Chuyển `stderr` sang bộ đệm khi kiểm tra lỗi CLI.
from dataclasses import dataclass  # Tạo hit giả lập có `.score` & `.payload`.
import hashlib  # Tính mã băm SHA-256 khóa phiên bản kho tài liệu 599 bản ghi.
import io  # Lưu nội dung thông báo lỗi CLI trong RAM để đối chiếu.
import json  # Đọc dữ liệu JSON của bộ đề, kho tài liệu và Knowledge Base.
from pathlib import Path  # Xử lý đường dẫn tệp độc lập hệ điều hành.
import re  # Tạo regex ranh giới từ để kiểm tra các từ khóa vắng mặt trong kho.
from typing import Any  # Khai báo kiểu tĩnh cho dữ liệu JSON lồng nhau.
import unittest  # Khung kiểm thử tự động có sẵn trong thư viện chuẩn Python.

# Nhóm 3: Nạp `SERVICE_ROOT` dùng chung (tự thêm gốc dịch vụ vào `sys.path`).
from _bootstrap import SERVICE_ROOT

# Module nội bộ cần kiểm thử (phải đặt sau bước nạp `_bootstrap`).
# Kiểu vector thưa dùng để đối chiếu tham số gửi xuống kho giả lập.
from app.sparse import SparseVectorData  # noqa: E402
from eval.metrics import (  # noqa: E402
    IN_DOMAIN_ABSENT_CATEGORY,  # Nhãn nhóm câu bẫy trong ngành IT vắng mặt.
    OUT_OF_DOMAIN_CATEGORY,  # Nhãn nhóm câu bẫy ngoài ngành IT hoàn toàn.
    aggregate_report,  # Gom báo cáo overall và by_category.
    evaluate_query_result,  # Chấm điểm từng câu hỏi dương/âm.
    false_positive_rate,  # Tỷ lệ lọt rác trên câu bẫy.
    hit_rate_at_k,  # Chỉ số có trúng ít nhất 1 đáp án đúng.
    ndcg_at_k,  # Chỉ số xếp hạng theo trọng số 0/1/2.
    percentile,  # Hàm tính phân vị độ trễ thuần Python.
    precision_at_k,  # Chỉ số độ sạch kết quả trả ra.
    recall_at_k,  # Chỉ số tỷ lệ đáp án đúng vớt được.
    reciprocal_rank,  # Chỉ số nghịch đảo thứ hạng đầu tiên.
)
from eval.run_eval import (  # noqa: E402
    DEFAULT_SILVER_PATH,  # Đường dẫn mặc định tới silver_test.json (900 câu).
    _CachingEmbedder,  # Lớp bọc đệm vector tránh mã hóa lặp khi quét ngưỡng.
    _make_inprocess_diagnostic_fn,  # Hàm chẩn đoán Top-M + COSINE Top-1.
    build_arg_parser,  # Bộ đọc cờ dòng lệnh của script đánh giá.
    classify_query_error,  # Phân loại 3 nhóm lỗi RAG chuẩn.
    evaluate_dataset,  # Hàm chạy đánh giá toàn bộ danh sách câu hỏi.
    format_console_report,  # Hàm in báo cáo tổng hợp và danh sách lỗi.
    load_eval_queries,  # Hàm nạp câu hỏi theo từng cờ `--split`.
    main as run_eval_main,  # Điểm vào CLI để kiểm tra chặn biên cờ mới.
    map_items_to_doc_ids,  # Ánh xạ ngược `url.lower() -> doc_id`.
    parse_threshold_sweep,  # Tách chuỗi ngưỡng `--sweep-thresholds`.
    sweep_thresholds_inprocess,  # Quét nhanh nhiều ngưỡng trên RAM.
)

# Đường dẫn gốc tới repo `backend/`, nơi chứa cả công cụ RAG lẫn Knowledge Base.
BACKEND_ROOT = SERVICE_ROOT.parent.parent

# Kho học liệu chuẩn (599 bản ghi HTTP 200) dùng làm nguồn đối chiếu đáp án.
CATALOG_PATH = SERVICE_ROOT / "data" / "verified_resources.json"

# Thư mục lưu dữ liệu bộ đề và bảng kiểm duyệt sau khi tổ chức lại `eval/`.
EVAL_DATA_DIR = SERVICE_ROOT / "eval" / "data"
EVAL_DOCS_DIR = SERVICE_ROOT / "eval" / "docs"

# Đường dẫn 2 tập dữ liệu tách biệt: `dev` (80 câu) và `holdout` (20 câu).
GOLDEN_DEV_PATH = EVAL_DATA_DIR / "golden_dev.json"
GOLDEN_HOLDOUT_PATH = EVAL_DATA_DIR / "golden_holdout.json"

# Đường dẫn 2 bảng Markdown để người kiểm duyệt rà tay 100% nhãn đáp án.
REVIEW_DEV_PATH = EVAL_DOCS_DIR / "review_sheet_dev.md"
REVIEW_HOLDOUT_PATH = EVAL_DOCS_DIR / "review_sheet_holdout.md"

# Đường dẫn bộ Silver Test Set 900 câu thật và bảng rút mẫu kiểm duyệt.
SILVER_TEST_PATH = EVAL_DATA_DIR / "silver_test.json"
REVIEW_SILVER_SAMPLE_PATH = EVAL_DOCS_DIR / "review_sheet_silver_sample.md"

# Đường dẫn notebook benchmark chạy trên GPU Google Colab (Track 5).
EVAL_NOTEBOOK_PATH = (
    SERVICE_ROOT / "notebooks" / "eval_benchmark_colab.ipynb"
)

# Thư mục chứa 10 tệp nhóm thuộc tính Knowledge Base của module `job-matching`.
# Đọc trực tiếp JSON này để kiểm tra `feature_key`, `canonical_code`, vai trò
# mà không phụ thuộc bất kỳ tệp riêng tư nào trong `.private/`.
KB_GROUPS_DIR = (
    BACKEND_ROOT / "src" / "job-matching" / "data" / "kb" / "groups"
)

# Giá trị `metadata.catalog_path` chuẩn (tính tương đối từ `skill-gap-rag/`).
EXPECTED_CATALOG_PATH_META = "data/verified_resources.json"

# Số lượng câu phân tầng bắt buộc cho tập DEV (tổng đúng 80 câu).
# Ví dụ: `negative_in_domain_absent: 8` nghĩa là có đúng 8 câu bẫy công nghệ
# IT nhưng kho hiện chưa có tài liệu để đo lỗ hổng ngưỡng `score_threshold`.
EXPECTED_DEV_CATEGORY_COUNTS: dict[str, int] = {
    "core_canonical": 12,  # Câu lõi dễ có `canonical_code` làm chốt chặn.
    "detailed_jd_competing": 16,  # JD chi tiết có nhiều tài liệu cạnh tranh.
    "vietnamese_synonym": 16,  # Diễn đạt tiếng Việt/đồng nghĩa (`code=null`).
    "acronym_exact_tech": 16,  # Từ viết tắt/tên công nghệ cụ thể (`code=null`).
    "role_disambiguation": 6,  # Câu phân biệt đúng `target_role`.
    OUT_OF_DOMAIN_CATEGORY: 6,  # Bẫy ngoài ngành IT hoàn toàn.
    IN_DOMAIN_ABSENT_CATEGORY: 8,  # Bẫy ngành IT nhưng kho chưa có tài liệu.
}

# Số lượng câu phân tầng bắt buộc cho tập HOLD-OUT (tổng đúng 20 câu, tỷ lệ 20%).
EXPECTED_HOLDOUT_CATEGORY_COUNTS: dict[str, int] = {
    "core_canonical": 3,
    "detailed_jd_competing": 4,
    "vietnamese_synonym": 4,
    "acronym_exact_tech": 4,
    "role_disambiguation": 1,
    OUT_OF_DOMAIN_CATEGORY: 2,
    IN_DOMAIN_ABSENT_CATEGORY: 2,
}

# Các mức độ khó hợp lệ của từng câu hỏi (`frozenset` tránh bị sửa ngoài ý muốn).
ALLOWED_DIFFICULTIES = frozenset({"easy", "medium", "hard"})

# Hai nhóm câu bẫy bắt buộc trả rỗng (`relevance == {}`, `canonical_code=None`).
NEGATIVE_CATEGORIES = frozenset(
    {OUT_OF_DOMAIN_CATEGORY, IN_DOMAIN_ABSENT_CATEGORY}
)

# Hai nhóm luôn đặt `canonical_code = None` để đo thật vector search Tầng 2/3.
NULL_CANONICAL_ONLY_CATEGORIES = frozenset(
    {"vietnamese_synonym", "acronym_exact_tech"}
)

# Tập khóa bắt buộc và duy nhất của object `request`, khớp schema gửi sang
# endpoint `POST /resources/search` (phiên bản snake_case của NestJS payload).
REQUIRED_REQUEST_KEYS = frozenset(
    {
        "label",  # Tên kỹ năng thiếu (chuỗi không rỗng).
        "jd_quote",  # Trích dẫn ngữ cảnh gốc từ JD.
        "feature_key",  # Khóa nhóm trong KB hoặc `""` khi tìm tự do.
        "canonical_code",  # Mã chuẩn KB hoặc `None`.
        "target_role",  # Mã chuyên môn `SPEC_*` hoặc `None`.
        "limit",  # Số lượng tài liệu tối đa cần trả (1..10).
    }
)

# Quy chuẩn khóa nguồn gốc tin tuyển dụng thật (`v2.0.0`) từ PostgreSQL DB.
EXPECTED_DATASET_VERSION = "2.0.0"
EXPECTED_QUERY_SOURCE = "public.job_opportunities"
ALLOWED_PLATFORMS = frozenset({"TopCV", "ITviec"})
ALLOWED_SOURCE_FIELDS = frozenset({"requirements", "raw_content"})
REQUIRED_SOURCE_KEYS = frozenset(
    {
        "job_id",  # UUID khóa chính của tin tuyển dụng thật trong DB.
        "platform",  # Nguồn cào tin thật (`TopCV` hoặc `ITviec`).
        "job_title",  # Tiêu đề gốc của tin tuyển dụng.
        "job_url",  # URL gốc của tin tuyển dụng để đối chiếu chéo.
        "field",  # Cột chứa dòng trích nguyên văn (`requirements`/`raw_content`).
    }
)

# Regex kiểm tra định dạng UUID chuẩn và URL HTTP/HTTPS hợp lệ cho `source`.
UUID_REGEX = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    re.IGNORECASE,
)
HTTP_URL_REGEX = re.compile(
    r"^https?://[^\s/?#]+([/?#]\S*)?$",
    re.IGNORECASE,
)

# Số lượng câu phân tầng bắt buộc cho bộ Silver Test Set 900 câu thật.
EXPECTED_SILVER_CATEGORY_COUNTS: dict[str, int] = {
    "core_canonical": 140,  # 140/140 có mã KB.
    "detailed_jd_competing": 180,  # 60 có mã + 120 `code=None`.
    "vietnamese_synonym": 180,  # 180/180 `code=None`, JD tiếng Việt thật.
    "acronym_exact_tech": 160,  # 160/160 `code=None`, viết tắt/công nghệ thật.
    "role_disambiguation": 78,  # 28 có mã + 50 `code=None`, đa vai trò.
    OUT_OF_DOMAIN_CATEGORY: 72,  # 72 bẫy ngoài kho học liệu IT từ DB.
    IN_DOMAIN_ABSENT_CATEGORY: 90,  # 90 bẫy IT 0-hit trích từ DB.
}


def _load_kb_definitions(
    kb_groups_dir: Path,  # Thư mục `backend/src/job-matching/data/kb/groups/`.
) -> tuple[set[str], set[str], set[str]]:
    """Đọc 10 tệp nhóm KB và trả `(feature_keys, canonical_ids, spec_roles)`.

    Hàm quét cả hai danh sách `taxonomy` lẫn `allowed_values` của từng thuộc
    tính vì KB lưu mã kỹ năng ở `taxonomy` (vd `FW_NESTJS`) và một số mã phân
    loại ở `allowed_values`. Mã `SPEC_*` được tách riêng (gồm cả
    `SPEC_NON_IT_OTHER`) để kiểm tra hợp lệ `target_role` cho câu bẫy ngoài IT.
    """
    feature_keys: set[str] = set()
    canonical_ids: set[str] = set()

    for group_file in sorted(kb_groups_dir.glob("*.json")):
        group_data = json.loads(group_file.read_text(encoding="utf-8"))
        for feature in group_data.get("features") or []:
            key = str(feature.get("key") or "").strip()
            if key:
                feature_keys.add(key)

            # Quét cả `taxonomy` và `allowed_values` để không sót mã chuẩn KB.
            for field_name in ("taxonomy", "allowed_values"):
                entries = feature.get(field_name) or []
                for entry in entries:
                    if not isinstance(entry, dict):
                        continue
                    code = str(entry.get("canonical_id") or "").strip()
                    if code:
                        canonical_ids.add(code)

    # Tách riêng nhóm mã chuyên môn `SPEC_*` để xác thực trường `target_role`.
    spec_roles = {
        code for code in canonical_ids if code.startswith("SPEC_")
    }
    return feature_keys, canonical_ids, spec_roles


class RetrievalMetricsTests(unittest.TestCase):
    """Kiểm chứng công thức đo lường khớp ví dụ tính nhẩm trong sổ tay RAG."""

    def test_hit_rate_and_recall_match_handbook_examples(self) -> None:
        """Khớp ví dụ 4 đáp án đúng, Top 3 trúng 2 (`0.500` và `0.667`)."""
        python_docs = {"d1", "d2", "d3", "d4"}
        retrieved = ["d1", "d2", "x"]

        # Có ít nhất 1 tài liệu đúng trong Top 3 -> Hit Rate = 1.0.
        self.assertEqual(
            hit_rate_at_k(
                retrieved_ids=retrieved,  # 2 đúng, 1 lạc đề.
                relevant_ids=python_docs,  # Tổng 4 đáp án đúng trong kho.
                k=3,  # Xét Top 3 hiển thị cho người dùng.
            ),
            1.0,
        )
        # Recall thường: 2 / 4 = 0.500.
        self.assertAlmostEqual(
            recall_at_k(
                retrieved_ids=retrieved,  # Top 3 trúng 2 tài liệu đúng.
                relevant_ids=python_docs,  # 4 đáp án đúng trong kho.
                k=3,  # Xét Top 3.
                cap_by_k=False,  # Mẫu số giữ nguyên 4.
            ),
            0.5,
            places=6,
        )
        # Recall có kẹp trần: 2 / min(3, 4) = 2 / 3 ≈ 0.666667.
        self.assertAlmostEqual(
            recall_at_k(
                retrieved_ids=retrieved,  # Top 3 trúng 2 tài liệu đúng.
                relevant_ids=python_docs,  # 4 đáp án đúng trong kho.
                k=3,  # Xét Top 3.
                cap_by_k=True,  # Kẹp mẫu số ở min(3, 4) = 3.
            ),
            2.0 / 3.0,
            places=6,
        )
        # Không trúng tài liệu nào -> Hit Rate và Recall đều bằng 0.0.
        self.assertEqual(hit_rate_at_k(["x", "y", "z"], python_docs, k=3), 0.0)
        self.assertEqual(recall_at_k(["x", "y", "z"], python_docs, k=3), 0.0)

    def test_precision_handles_full_and_partial_tier1_results(self) -> None:
        """Kiểm chứng `2/3` khi trả 3 mục và `1.0` khi Tầng 1 chỉ có 1 mục đúng."""
        relevant = {"d1", "d2"}
        self.assertAlmostEqual(
            precision_at_k(["d1", "d2", "x"], relevant, k=3),
            2.0 / 3.0,
            places=6,
        )
        # Mã hiếm ở Tầng 1 chỉ trả đúng 1 tài liệu chuẩn -> không phạt oan.
        self.assertEqual(precision_at_k(["d1"], relevant, k=3), 1.0)
        self.assertEqual(precision_at_k([], relevant, k=3), 0.0)

    def test_mrr_matches_handbook_example(self) -> None:
        """Khớp ví dụ 3 câu hỏi (hạng 1, hạng 2, trượt) -> `MRR = 0.500`."""
        scores = [
            reciprocal_rank(["d1", "x", "y"], {"d1"}, k=3),
            reciprocal_rank(["x", "d1", "y"], {"d1"}, k=3),
            reciprocal_rank(["x", "y", "z"], {"d1"}, k=3),
        ]
        self.assertEqual(scores, [1.0, 0.5, 0.0])
        self.assertAlmostEqual(sum(scores) / len(scores), 0.5, places=6)

    def test_ndcg_matches_handbook_example_and_perfect_order(self) -> None:
        """Khớp ví dụ `[0, 2, 1]` -> `nDCG@3 ≈ 0.670` và xếp chuẩn -> `1.0`."""
        rel_map = {"doc-best": 2, "doc-ok": 1}
        actual = ndcg_at_k(
            retrieved_ids=["doc-junk", "doc-best", "doc-ok"],  # Điểm [0, 2, 1].
            relevance_map=rel_map,  # Đáp án chuẩn bậc 2 và bậc 1.
            k=3,  # Xét Top 3.
        )
        # Kiểm chứng 1.76186 / 2.63093 ≈ 0.66967 (làm tròn 3 chữ số là 0.670).
        self.assertAlmostEqual(actual, 0.670, places=3)
        self.assertAlmostEqual(
            ndcg_at_k(["doc-best", "doc-ok"], rel_map, k=3),
            1.0,
            places=6,
        )
        self.assertEqual(ndcg_at_k(["x", "y", "z"], rel_map, k=3), 0.0)

    def test_false_positive_rate_and_deduplication(self) -> None:
        """Khớp ví dụ `6 / 20 = 0.300` và khử trùng ID không thổi phồng điểm."""
        neg_outputs = [["wrong"]] * 6 + [[]] * 14
        self.assertAlmostEqual(false_positive_rate(neg_outputs), 0.3, places=6)
        self.assertEqual(false_positive_rate([]), 0.0)

        # Trả trùng `"d1"` hai lần chỉ được tính trúng 1 tài liệu duy nhất.
        self.assertAlmostEqual(
            recall_at_k(["d1", "d1", "x"], {"d1", "d2"}, k=3),
            0.5,
            places=6,
        )
        self.assertAlmostEqual(
            precision_at_k(["d1", "d1", "x"], {"d1", "d2"}, k=3),
            0.5,
            places=6,
        )
        # Đảm bảo sau khi khử trùng `"d1"`, `"d2"` ở hạng 4 vẫn được kéo lên.
        self.assertAlmostEqual(
            recall_at_k(["d1", "d1", "x", "d2"], {"d1", "d2"}, k=3),
            1.0,
            places=6,
        )

    def test_percentile_and_aggregate_report_split_fpr(self) -> None:
        """Kiểm tra phân vị độ trễ, tách riêng FPR ood/absent và `by_category`."""
        self.assertAlmostEqual(percentile([10, 20, 30, 40], 50.0), 25.0)
        self.assertAlmostEqual(percentile([100], 95.0), 100.0)
        self.assertEqual(percentile([], 95.0), 0.0)

        rows = [
            evaluate_query_result(
                query_id="pos-1",  # Câu dương tính trúng hoàn hảo.
                category="core_canonical",  # Nhóm câu lõi.
                retrieved_ids=["a", "b"],  # Đúng thứ tự bậc 2 -> bậc 1.
                relevance_map={"a": 2, "b": 1},  # Hai đáp án chuẩn.
                is_negative=False,  # Câu dương tính.
                k=3,  # Ngưỡng cuối Top 3.
                latency_ms=10.0,  # Độ trễ giả lập 10ms.
                diagnostic_ids=["a", "b", "c"],  # Top 20 chẩn đoán.
                diagnostic_k=20,  # Ngưỡng chẩn đoán Top 20.
            ),
            evaluate_query_result(
                query_id="neg-ood-1",  # Câu bẫy ngoài ngành IT được chặn tốt.
                category=OUT_OF_DOMAIN_CATEGORY,  # Nhãn ngoài ngành.
                retrieved_ids=[],  # Trả rỗng đúng mong đợi.
                relevance_map={},  # Không có đáp án.
                is_negative=True,  # Câu âm tính.
                k=3,  # Ngưỡng cuối Top 3.
                latency_ms=20.0,  # Độ trễ giả lập 20ms.
            ),
            evaluate_query_result(
                query_id="neg-abs-1",  # Câu bẫy trong ngành IT bị lọt kết quả.
                category=IN_DOMAIN_ABSENT_CATEGORY,  # Nhãn IT vắng mặt.
                retrieved_ids=["wrong-db"],  # Lọt 1 link lạc đề.
                relevance_map={},  # Không có đáp án.
                is_negative=True,  # Câu âm tính.
                k=3,  # Ngưỡng cuối Top 3.
                latency_ms=40.0,  # Độ trễ giả lập 40ms.
            ),
        ]

        report = aggregate_report(rows, k=3)
        overall = report["overall"]
        self.assertEqual(report["k"], 3)
        self.assertEqual(overall["positive_queries"], 1)
        self.assertEqual(overall["negative_queries"], 2)
        self.assertEqual(overall["hit_rate"], 1.0)
        self.assertEqual(overall["ndcg"], 1.0)
        self.assertEqual(overall["diagnostic_recall"], 1.0)
        # FPR tổng: 1 / 2 = 0.5; OOD: 0.0; IT vắng mặt: 1.0.
        self.assertAlmostEqual(overall["fpr_total"], 0.5, places=6)
        self.assertAlmostEqual(overall["fpr_out_of_domain"], 0.0, places=6)
        self.assertAlmostEqual(overall["fpr_in_domain_absent"], 1.0, places=6)
        self.assertEqual(overall["leaked_negatives"], 1)
        self.assertAlmostEqual(overall["avg_latency_ms"], 70.0 / 3.0, places=5)
        self.assertAlmostEqual(overall["p95_latency_ms"], 38.0, places=5)
        self.assertIn("core_canonical", report["by_category"])
        self.assertIn(OUT_OF_DOMAIN_CATEGORY, report["by_category"])
        self.assertIn(IN_DOMAIN_ABSENT_CATEGORY, report["by_category"])


class GoldenEvalDatasetTests(unittest.TestCase):
    """Khóa toàn vẹn dữ liệu Golden Eval Set (80 dev + 20 hold-out = 100)."""

    # Khai báo kiểu các biến dùng chung được nạp 1 lần trong `setUpClass`.
    catalog: list[dict[str, Any]]
    catalog_sha256_prefix: str
    catalog_ids: set[str]
    catalog_canonical_codes: set[str]
    catalog_search_blob: str
    dev_data: dict[str, Any]
    holdout_data: dict[str, Any]
    kb_feature_keys: set[str]
    kb_canonical_ids: set[str]
    kb_spec_roles: set[str]

    # `@classmethod` giúp `unittest` gọi `setUpClass` đúng 1 lần trước cả lớp
    # thay vì đọc lặp lại 599 bản ghi JSON và 10 file KB cho từng test method.
    @classmethod
    def setUpClass(cls) -> None:
        """Nạp kho học liệu 599 bản ghi, 2 tập golden và định nghĩa KB."""
        # Đọc raw bytes để băm SHA-256 chính xác theo từng byte trên đĩa.
        catalog_bytes = CATALOG_PATH.read_bytes()
        cls.catalog_sha256_prefix = hashlib.sha256(
            catalog_bytes
        ).hexdigest()[:12]
        cls.catalog = json.loads(catalog_bytes.decode("utf-8"))

        cls.catalog_ids = {
            str(record.get("id") or "").strip() for record in cls.catalog
        }
        # Chuẩn hóa mã KB trong kho sang chữ hoa để khớp cách Tầng 1 truy vấn.
        cls.catalog_canonical_codes = {
            str(code).strip().upper()
            for record in cls.catalog
            for code in (record.get("canonical_codes") or [])
            if str(code).strip()
        }
        # Ghép toàn bộ trường văn bản của 599 bản ghi thành 1 chuỗi để rà
        # từ khóa `absent_terms` (dùng `\n` ngăn cách tránh nối nhầm 2 từ).
        cls.catalog_search_blob = "\n".join(
            " ".join(
                [
                    str(record.get("id") or ""),
                    str(record.get("title") or ""),
                    str(record.get("url") or ""),
                    str(record.get("relevance_note") or ""),
                    str(record.get("content_summary") or ""),
                    " ".join(record.get("canonical_codes") or []),
                ]
            )
            for record in cls.catalog
        )

        # Nạp bộ đề DEV (80 câu) và HOLD-OUT (20 câu) từ `eval/data/`.
        cls.dev_data = json.loads(
            GOLDEN_DEV_PATH.read_text(encoding="utf-8")
        )
        cls.holdout_data = json.loads(
            GOLDEN_HOLDOUT_PATH.read_text(encoding="utf-8")
        )

        # Nạp danh mục khóa/mã chuẩn từ `backend/src/job-matching/data/kb/`.
        (
            cls.kb_feature_keys,
            cls.kb_canonical_ids,
            cls.kb_spec_roles,
        ) = _load_kb_definitions(
            kb_groups_dir=KB_GROUPS_DIR,  # Thư mục 10 tệp nhóm KB.
        )
        # Bảo vệ sớm: nếu đường dẫn KB đổi khiến tập rỗng thì báo lỗi ngay.
        if (
            not cls.kb_feature_keys
            or not cls.kb_canonical_ids
            or not cls.kb_spec_roles
        ):
            raise AssertionError(
                f"Không đọc được định nghĩa KB từ {KB_GROUPS_DIR}."
            )

    def _iter_splits(self) -> list[tuple[str, dict[str, Any], str]]:
        """Trả danh sách `(tên_split, dữ_liệu_json, tiền_tố_id)` chuẩn."""
        return [
            ("dev", self.dev_data, "dev-"),
            ("holdout", self.holdout_data, "ho-"),
        ]

    def test_metadata_matches_catalog_snapshot_and_unique_urls(self) -> None:
        """Khóa metadata khớp đúng bản chụp kho 599 và URL duy nhất 1-1."""
        for split_name, dataset, _prefix in self._iter_splits():
            metadata = dataset.get("metadata") or {}
            self.assertEqual(metadata.get("split"), split_name)
            self.assertEqual(
                metadata.get("catalog_path"),
                EXPECTED_CATALOG_PATH_META,
            )
            self.assertTrue(
                str(metadata.get("dataset_version") or "").strip(),
                f"Thiếu metadata.dataset_version ở tập {split_name}.",
            )
            self.assertEqual(
                metadata.get("catalog_record_count"),
                len(self.catalog),
                f"Số bản ghi kho lệch với metadata tập {split_name}.",
            )
            self.assertEqual(
                metadata.get("catalog_sha256_prefix"),
                self.catalog_sha256_prefix,
                f"Hash kho lệch với metadata tập {split_name}; "
                "cần rà lại nhãn đáp án và câu bẫy khi đổi catalog.",
            )

        # Kiểm tra URL duy nhất (không phân biệt hoa/thường) trong kho 599.
        # Lý do: API `/resources/search` ẩn `id`, nên Track 4 (`run_eval.py`)
        # phải ánh xạ ngược `url.lower() -> id`; trùng URL sẽ làm chấm sai.
        normalized_urls = [
            str(record.get("url") or "").strip().lower()
            for record in self.catalog
        ]
        dup_urls = [
            url for url, count in Counter(normalized_urls).items() if count > 1
        ]
        self.assertEqual(
            dup_urls,
            [],
            f"Phát hiện URL trùng làm hỏng ánh xạ ngược url -> id: {dup_urls}",
        )

    def test_split_counts_stratification_and_ratios(self) -> None:
        """Kiểm tra đúng 80/20 = 100 câu, phân tầng nhóm và tỷ lệ bẫy/null."""
        dev_queries = self.dev_data.get("queries") or []
        holdout_queries = self.holdout_data.get("queries") or []
        self.assertEqual(len(dev_queries), 80)
        self.assertEqual(len(holdout_queries), 20)

        dev_counts = dict(Counter(q["category"] for q in dev_queries))
        holdout_counts = dict(Counter(q["category"] for q in holdout_queries))
        self.assertEqual(dev_counts, EXPECTED_DEV_CATEGORY_COUNTS)
        self.assertEqual(holdout_counts, EXPECTED_HOLDOUT_CATEGORY_COUNTS)

        all_queries = dev_queries + holdout_queries
        negative_queries = [q for q in all_queries if q.get("is_negative")]
        positive_queries = [
            q for q in all_queries if not q.get("is_negative")
        ]

        # Câu bẫy phải nằm trong khoảng 15%–20% (bộ đề chuẩn hiện là 18/100).
        negative_ratio = len(negative_queries) / len(all_queries)
        self.assertGreaterEqual(negative_ratio, 0.15)
        self.assertLessEqual(negative_ratio, 0.20)

        # Tối thiểu 60% câu dương tính để `canonical_code = None` để đo thật
        # vector search ở Tầng 2/3, tránh bị lọc cứng Tầng 1 gánh hết điểm.
        null_code_positives = sum(
            1
            for q in positive_queries
            if (q.get("request") or {}).get("canonical_code") is None
        )
        null_code_ratio = null_code_positives / len(positive_queries)
        self.assertGreaterEqual(null_code_ratio, 0.60)

    def test_zero_leakage_between_dev_and_holdout(self) -> None:
        """Đảm bảo không trùng ID hoặc cặp `(label, jd_quote)` giữa 2 tập."""
        seen_ids_by_split: dict[str, set[str]] = {}
        seen_pairs_by_split: dict[str, set[tuple[str, str]]] = {}

        for split_name, dataset, prefix in self._iter_splits():
            ids: set[str] = set()
            pairs: set[tuple[str, str]] = set()
            for query in dataset.get("queries") or []:
                qid = str(query.get("id") or "").strip()
                self.assertTrue(qid, f"Thiếu id trong tập {split_name}.")
                self.assertTrue(
                    qid.startswith(prefix),
                    f"ID {qid!r} không đúng tiền tố {prefix!r}.",
                )
                self.assertNotIn(qid, ids, f"Trùng id {qid!r} ở {split_name}.")
                ids.add(qid)

                req = query.get("request") or {}
                # Chuẩn hóa chữ thường và bỏ khoảng trắng đầu/cuối để bắt
                # cả trường hợp lặp lại câu hỏi chỉ khác hoa/thường.
                pair = (
                    str(req.get("label") or "").strip().lower(),
                    str(req.get("jd_quote") or "").strip().lower(),
                )
                self.assertNotIn(
                    pair,
                    pairs,
                    f"Trùng cặp (label, jd_quote) tại {qid}: {pair}",
                )
                pairs.add(pair)

            seen_ids_by_split[split_name] = ids
            seen_pairs_by_split[split_name] = pairs

        self.assertEqual(
            seen_ids_by_split["dev"] & seen_ids_by_split["holdout"],
            set(),
            "Rò rỉ mã câu hỏi giữa tập dev và holdout.",
        )
        self.assertEqual(
            seen_pairs_by_split["dev"] & seen_pairs_by_split["holdout"],
            set(),
            "Rò rỉ cặp (label, jd_quote) giữa tập dev và holdout.",
        )

    def test_request_payload_matches_nestjs_contract_and_kb(self) -> None:
        """Mọi câu hỏi phải khớp payload `/resources/search` và từ điển KB."""
        for split_name, dataset, _prefix in self._iter_splits():
            for query in dataset.get("queries") or []:
                qid = query["id"]
                category = query.get("category")
                req = query.get("request")
                self.assertIsInstance(req, dict, f"{qid}: request phải là dict")
                self.assertEqual(
                    set(req.keys()),
                    REQUIRED_REQUEST_KEYS,
                    f"{split_name}/{qid}: sai tập khóa của request.",
                )

                # Kiểm tra `label` và `jd_quote` là chuỗi có nội dung thật.
                label = req["label"]
                jd_quote = req["jd_quote"]
                self.assertIsInstance(label, str, f"{qid}: label phải là str")
                self.assertTrue(label.strip(), f"{qid}: label bị rỗng.")
                self.assertIsInstance(
                    jd_quote,
                    str,
                    f"{qid}: jd_quote phải là str",
                )
                self.assertTrue(jd_quote.strip(), f"{qid}: jd_quote bị rỗng.")

                # `feature_key` cho phép `""` (tìm tự do) hoặc khóa có trong KB.
                feature_key = req["feature_key"]
                self.assertIsInstance(
                    feature_key,
                    str,
                    f"{qid}: feature_key phải là str",
                )
                if feature_key:
                    self.assertIn(
                        feature_key,
                        self.kb_feature_keys,
                        f"{qid}: feature_key không tồn tại trong KB: "
                        f"{feature_key!r}",
                    )

                # `canonical_code`: `None` hoặc mã hợp lệ của cả KB lẫn kho 599.
                canonical_code = req["canonical_code"]
                if canonical_code is not None:
                    self.assertIsInstance(canonical_code, str)
                    self.assertIn(
                        canonical_code,
                        self.kb_canonical_ids,
                        f"{qid}: canonical_code sai chuẩn KB: "
                        f"{canonical_code!r}",
                    )
                    self.assertIn(
                        canonical_code.upper(),
                        self.catalog_canonical_codes,
                        f"{qid}: canonical_code chưa có trong kho: "
                        f"{canonical_code!r}",
                    )

                # `target_role`: `None` hoặc mã chuyên môn `SPEC_*` hợp lệ KB.
                # Chấp nhận `SPEC_NON_IT_OTHER` dù không có tài liệu trong kho.
                target_role = req["target_role"]
                if target_role is not None:
                    self.assertIsInstance(target_role, str)
                    self.assertIn(
                        target_role,
                        self.kb_spec_roles,
                        f"{qid}: target_role sai chuẩn KB: {target_role!r}",
                    )

                # Dùng `not isinstance(limit, bool)` vì trong Python `bool` là
                # lớp con của `int` (`isinstance(True, int)` trả `True`).
                limit = req["limit"]
                self.assertTrue(
                    isinstance(limit, int) and not isinstance(limit, bool),
                    f"{qid}: limit phải là số nguyên thật (không phải bool).",
                )
                self.assertGreaterEqual(limit, 1)
                self.assertLessEqual(limit, 10)

                # Kiểm tra metadata độ khó và lý do chọn câu hỏi.
                self.assertIn(
                    query.get("difficulty"),
                    ALLOWED_DIFFICULTIES,
                    f"{qid}: difficulty không hợp lệ.",
                )
                rationale = query.get("rationale")
                self.assertIsInstance(rationale, str)
                self.assertTrue(rationale.strip(), f"{qid}: rationale rỗng.")

                # Ràng buộc riêng theo vai trò của từng nhóm câu hỏi.
                if category == "core_canonical":
                    self.assertIsNotNone(
                        canonical_code,
                        f"{qid}: nhóm core_canonical bắt buộc có mã KB.",
                    )
                if category in NULL_CANONICAL_ONLY_CATEGORIES:
                    self.assertIsNone(
                        canonical_code,
                        f"{qid}: nhóm {category} bắt buộc để code=None.",
                    )

    def test_relevance_labels_reference_real_catalog_ids_and_valid_grades(
        self,
    ) -> None:
        """Mọi ID đáp án đều có thật trong kho 599; câu dương có >= 1 bậc 2."""
        for _split_name, dataset, _prefix in self._iter_splits():
            for query in dataset.get("queries") or []:
                qid = query["id"]
                category = query.get("category")
                is_negative = query.get("is_negative")
                relevance = query.get("relevance")
                canonical_code = (query.get("request") or {}).get(
                    "canonical_code"
                )

                if category in NEGATIVE_CATEGORIES:
                    # Câu bẫy bắt buộc gắn `is_negative=True`, không có đáp án
                    # và để `canonical_code=None` để không kích hoạt lọc Tầng 1.
                    self.assertIs(is_negative, True, f"{qid}: sai is_negative")
                    self.assertEqual(
                        relevance,
                        {},
                        f"{qid}: câu bẫy phải có relevance={{}}.",
                    )
                    self.assertIsNone(
                        canonical_code,
                        f"{qid}: câu bẫy phải để canonical_code=None.",
                    )
                    continue

                # Nhánh câu dương tính: kiểm tra bản đồ `doc_id -> 1 | 2`.
                self.assertIs(is_negative, False, f"{qid}: sai is_negative")
                self.assertIsInstance(relevance, dict)
                self.assertTrue(
                    relevance,
                    f"{qid}: câu dương tính phải có ít nhất 1 đáp án.",
                )

                for doc_id, grade in relevance.items():
                    self.assertIn(
                        doc_id,
                        self.catalog_ids,
                        f"{qid}: ID đáp án không có trong kho 599: {doc_id!r}",
                    )
                    # Loại trừ `bool` vì `True == 1` trong Python.
                    is_valid_grade = (
                        isinstance(grade, int)
                        and not isinstance(grade, bool)
                        and grade in (1, 2)
                    )
                    self.assertTrue(
                        is_valid_grade,
                        f"{qid}/{doc_id}: điểm relevance sai ({grade!r}), "
                        "chỉ chấp nhận số nguyên 1 hoặc 2.",
                    )

                self.assertIn(
                    2,
                    relevance.values(),
                    f"{qid}: mỗi câu dương tính phải có >= 1 tài liệu bậc 2.",
                )

    def test_in_domain_absent_queries_have_zero_catalog_hits(self) -> None:
        """Từ khóa `absent_terms` của 10 câu bẫy IT phải có 0 kết quả khớp."""
        checked_count = 0
        for _split_name, dataset, _prefix in self._iter_splits():
            for query in dataset.get("queries") or []:
                if query.get("category") != IN_DOMAIN_ABSENT_CATEGORY:
                    continue
                checked_count += 1
                qid = query["id"]
                terms = query.get("absent_terms")
                self.assertIsInstance(terms, list)
                self.assertTrue(
                    terms,
                    f"{qid}: câu bẫy IT vắng mặt phải khai báo absent_terms.",
                )

                for raw_term in terms:
                    self.assertIsInstance(raw_term, str)
                    term = raw_term.strip()
                    self.assertTrue(term, f"{qid}: absent_terms có chuỗi rỗng")

                    # Regex lookbehind/lookahead chặn ký tự chữ-số liền kề:
                    # ví dụ từ khóa `"zig"` khớp từ độc lập "Zig" hoặc "(zig)",
                    # nhưng KHÔNG báo nhầm với từ "zigzag" hay "authorize".
                    pattern = re.compile(
                        rf"(?<![a-z0-9]){re.escape(term)}(?![a-z0-9])",
                        re.IGNORECASE,
                    )
                    match = pattern.search(self.catalog_search_blob)
                    self.assertIsNone(
                        match,
                        f"{qid}: từ khóa bẫy {term!r} đã xuất hiện trong kho "
                        "tài liệu — hãy chuyển câu này khỏi nhóm câu bẫy!",
                    )

        # Khóa cứng đúng 10 câu (8 dev + 2 holdout) để tránh bị xóa nhầm.
        self.assertEqual(checked_count, 10)

    def test_review_sheets_exist_and_cover_every_query_id(self) -> None:
        """Hai bảng kiểm duyệt Markdown tồn tại và liệt kê đủ mã câu hỏi."""
        sheet_specs = [
            (
                "dev",
                self.dev_data.get("queries") or [],
                REVIEW_DEV_PATH,
                "ho-",
            ),
            (
                "holdout",
                self.holdout_data.get("queries") or [],
                REVIEW_HOLDOUT_PATH,
                "dev-",
            ),
        ]
        for split_name, queries, sheet_path, forbidden_prefix in sheet_specs:
            self.assertTrue(
                sheet_path.is_file(),
                f"Thiếu bảng kiểm duyệt cho {split_name}: {sheet_path}",
            )
            content = sheet_path.read_text(encoding="utf-8")
            self.assertTrue(content.strip(), f"Bảng {sheet_path} bị rỗng.")

            for query in queries:
                qid = query["id"]
                self.assertIn(
                    f"`{qid}`",
                    content,
                    f"Bảng {sheet_path.name} thiếu mã câu hỏi `{qid}`.",
                )

            # Bảo đảm bảng dev không bị lẫn mã `ho-` và ngược lại.
            self.assertNotIn(
                f"`{forbidden_prefix}",
                content,
                f"Bảng {sheet_path.name} bị lẫn mã câu hỏi tập khác.",
            )

    def test_golden_real_db_provenance_and_job_isolation(self) -> None:
        """Khóa 100 câu Golden đều từ DB thật và 0 tin trùng giữa 2 tập."""
        job_ids_by_split: dict[str, set[str]] = {}
        for split_name, dataset, _prefix in self._iter_splits():
            metadata = dataset.get("metadata") or {}
            self.assertEqual(
                metadata.get("dataset_version"),
                EXPECTED_DATASET_VERSION,
            )
            self.assertEqual(
                metadata.get("query_source"),
                EXPECTED_QUERY_SOURCE,
            )
            self.assertGreaterEqual(
                int(metadata.get("source_job_count") or 0),
                1000,
            )

            queries = dataset.get("queries") or []
            job_ids: set[str] = set()
            platforms: set[str] = set()
            for query in queries:
                qid = query["id"]
                src = query.get("source")
                self.assertIsInstance(src, dict, f"{qid}: thiếu source DB.")
                self.assertEqual(
                    set(src.keys()),
                    REQUIRED_SOURCE_KEYS,
                    f"{qid}: sai tập khóa của source.",
                )
                jid = str(src["job_id"])
                self.assertRegex(jid, UUID_REGEX, f"{qid}: job_id sai UUID.")
                self.assertNotIn(
                    jid,
                    job_ids,
                    f"{qid}: lặp job_id {jid} trong tập {split_name}.",
                )
                job_ids.add(jid)
                self.assertIn(src["platform"], ALLOWED_PLATFORMS)
                platforms.add(src["platform"])
                self.assertTrue(str(src["job_title"] or "").strip())
                self.assertRegex(str(src["job_url"]), HTTP_URL_REGEX)
                # Golden ưu tiên tuyệt đối trích trực tiếp từ cột requirements.
                self.assertEqual(src["field"], "requirements")

            # Cả 2 nguồn TopCV & ITviec đều phải hiện diện ở cả dev và holdout.
            self.assertEqual(platforms, ALLOWED_PLATFORMS)
            # Lưu tập `job_id` từng tập để kiểm tra giao nhau ở cuối test.
            job_ids_by_split[split_name] = job_ids

        # Bất biến: 80 tin dev riêng + 20 tin hold-out riêng = 100 tin khác nhau.
        self.assertEqual(len(job_ids_by_split["dev"]), 80)
        self.assertEqual(len(job_ids_by_split["holdout"]), 20)
        # Cấm tuyệt đối rò rỉ `job_id` giữa dev và hold-out để tránh học tủ.
        self.assertEqual(
            job_ids_by_split["dev"] & job_ids_by_split["holdout"],
            set(),
            "Rò rỉ tin tuyển dụng (job_id) giữa dev và holdout!",
        )


class SilverEvalDatasetTests(unittest.TestCase):
    """Khóa toàn vẹn Silver Test Set 900 câu thật và độ phủ gộp 1.000 câu."""

    catalog: list[dict[str, Any]]
    catalog_sha256_prefix: str
    catalog_ids: set[str]
    catalog_canonical_codes: set[str]
    catalog_search_blob: str
    id_to_doc: dict[str, dict[str, Any]]
    dev_data: dict[str, Any]
    holdout_data: dict[str, Any]
    silver_data: dict[str, Any]
    kb_feature_keys: set[str]
    kb_canonical_ids: set[str]
    kb_spec_roles: set[str]

    # Decorator `@classmethod` nạp dùng chung kho 599 + 3 tệp JSON (1.000 câu)
    # đúng một lần cho cả lớp test, tránh đọc đĩa lặp lại ở mỗi phương thức.
    @classmethod
    def setUpClass(cls) -> None:
        """Nạp kho 599 bản ghi, 3 tập dữ liệu thật và từ điển KB."""
        catalog_bytes = CATALOG_PATH.read_bytes()
        cls.catalog_sha256_prefix = hashlib.sha256(
            catalog_bytes
        ).hexdigest()[:12]
        cls.catalog = json.loads(catalog_bytes.decode("utf-8"))
        cls.id_to_doc = {str(r["id"]): r for r in cls.catalog}
        cls.catalog_ids = set(cls.id_to_doc.keys())
        cls.catalog_canonical_codes = {
            str(code).strip().upper()
            for record in cls.catalog
            for code in (record.get("canonical_codes") or [])
            if str(code).strip()
        }
        cls.catalog_search_blob = "\n".join(
            " ".join(
                [
                    str(record.get("id") or ""),
                    str(record.get("title") or ""),
                    str(record.get("url") or ""),
                    str(record.get("relevance_note") or ""),
                    str(record.get("content_summary") or ""),
                    " ".join(record.get("canonical_codes") or []),
                ]
            )
            for record in cls.catalog
        )
        cls.dev_data = json.loads(
            GOLDEN_DEV_PATH.read_text(encoding="utf-8")
        )
        cls.holdout_data = json.loads(
            GOLDEN_HOLDOUT_PATH.read_text(encoding="utf-8")
        )
        cls.silver_data = json.loads(
            SILVER_TEST_PATH.read_text(encoding="utf-8")
        )
        (
            cls.kb_feature_keys,
            cls.kb_canonical_ids,
            cls.kb_spec_roles,
        ) = _load_kb_definitions(
            kb_groups_dir=KB_GROUPS_DIR,  # Thư mục 10 tệp nhóm KB.
        )

    def test_silver_metadata_matches_catalog_and_db_source(self) -> None:
        """Khóa metadata Silver khớp đúng kho 599 và nguồn DB thật."""
        meta = self.silver_data.get("metadata") or {}
        self.assertEqual(meta.get("split"), "silver")
        self.assertEqual(meta.get("tier"), "silver")
        self.assertEqual(meta.get("dataset_version"), EXPECTED_DATASET_VERSION)
        self.assertEqual(meta.get("query_source"), EXPECTED_QUERY_SOURCE)
        self.assertGreaterEqual(int(meta.get("source_job_count") or 0), 1000)
        self.assertEqual(meta.get("catalog_path"), EXPECTED_CATALOG_PATH_META)
        self.assertEqual(meta.get("catalog_record_count"), len(self.catalog))
        self.assertEqual(
            meta.get("catalog_sha256_prefix"),
            self.catalog_sha256_prefix,
        )

    def test_silver_counts_stratification_and_ratios(self) -> None:
        """Kiểm tra đúng 900 câu, phân tầng nhóm, 18% bẫy và >= 65% null."""
        queries = self.silver_data.get("queries") or []
        self.assertEqual(len(queries), 900)
        counts = dict(Counter(q["category"] for q in queries))
        self.assertEqual(counts, EXPECTED_SILVER_CATEGORY_COUNTS)

        negatives = [q for q in queries if q.get("is_negative")]
        positives = [q for q in queries if not q.get("is_negative")]
        # Giữ tỷ lệ câu bẫy trong vùng 15%–20% (chuẩn 162/900 = 18%) để đo FPR.
        neg_ratio = len(negatives) / len(queries)
        self.assertGreaterEqual(neg_ratio, 0.15)
        self.assertLessEqual(neg_ratio, 0.20)

        # Tối thiểu 65% câu dương tính phải ẩn `canonical_code = None` để bài
        # test đánh giá đúng năng lực truy xuất vector, tránh lọc cứng gánh hộ.
        null_positives = sum(
            1
            for q in positives
            if (q.get("request") or {}).get("canonical_code") is None
        )
        self.assertGreaterEqual(null_positives / len(positives), 0.65)

    def test_silver_zero_leakage_ids_pairs_and_jobs_against_golden(
        self,
    ) -> None:
        """Không trùng ID, cặp câu hỏi hoặc `job_id` giữa Silver và Golden."""
        golden_queries = (
            (self.dev_data.get("queries") or [])
            + (self.holdout_data.get("queries") or [])
        )
        golden_ids = {q["id"] for q in golden_queries}
        golden_pairs = {
            (
                str(q["request"]["label"]).strip().lower(),
                str(q["request"]["jd_quote"]).strip().lower(),
            )
            for q in golden_queries
        }
        golden_jobs = {q["source"]["job_id"] for q in golden_queries}

        silver_ids: set[str] = set()
        silver_pairs: set[tuple[str, str]] = set()
        silver_jobs: set[str] = set()
        for query in self.silver_data.get("queries") or []:
            qid = str(query.get("id") or "").strip()
            self.assertTrue(qid.startswith("sil-"), f"Sai tiền tố: {qid!r}")
            self.assertNotIn(qid, silver_ids, f"Trùng id Silver: {qid!r}")
            silver_ids.add(qid)

            req = query.get("request") or {}
            pair = (
                str(req.get("label") or "").strip().lower(),
                str(req.get("jd_quote") or "").strip().lower(),
            )
            self.assertNotIn(pair, silver_pairs, f"Trùng cặp tại {qid}")
            silver_pairs.add(pair)

            src = query.get("source")
            self.assertIsInstance(src, dict, f"{qid}: thiếu source DB.")
            self.assertEqual(set(src.keys()), REQUIRED_SOURCE_KEYS)
            self.assertRegex(str(src["job_id"]), UUID_REGEX)
            self.assertIn(src["platform"], ALLOWED_PLATFORMS)
            self.assertIn(src["field"], ALLOWED_SOURCE_FIELDS)
            self.assertTrue(str(src["job_title"] or "").strip())
            self.assertRegex(str(src["job_url"]), HTTP_URL_REGEX)
            silver_jobs.add(str(src["job_id"]))

        # Khóa 3 lớp chống rò rỉ tuyệt đối giữa Silver (900) và Golden (100):
        # không trùng mã `id`, cặp `(label, jd_quote)`, lẫn `job_id` gốc DB.
        self.assertEqual(silver_ids & golden_ids, set())
        self.assertEqual(silver_pairs & golden_pairs, set())
        self.assertEqual(
            silver_jobs & golden_jobs,
            set(),
            "Rò rỉ tin tuyển dụng (job_id) giữa Silver và Golden!",
        )

    def test_silver_request_payload_matches_nestjs_contract_and_kb(
        self,
    ) -> None:
        """Cả 900 câu Silver phải khớp schema `/resources/search` và KB."""
        for query in self.silver_data.get("queries") or []:
            qid = query["id"]
            category = query.get("category")
            req = query.get("request")
            self.assertIsInstance(req, dict, f"{qid}: request phải là dict")
            self.assertEqual(set(req.keys()), REQUIRED_REQUEST_KEYS)

            label = req["label"]
            jd_quote = req["jd_quote"]
            self.assertIsInstance(label, str)
            self.assertTrue(label.strip(), f"{qid}: label rỗng.")
            self.assertIsInstance(jd_quote, str)
            self.assertTrue(jd_quote.strip(), f"{qid}: jd_quote rỗng.")

            feature_key = req["feature_key"]
            self.assertIsInstance(feature_key, str)
            if feature_key:
                self.assertIn(feature_key, self.kb_feature_keys)

            canonical_code = req["canonical_code"]
            if canonical_code is not None:
                self.assertIsInstance(canonical_code, str)
                self.assertIn(canonical_code, self.kb_canonical_ids)
                self.assertIn(
                    canonical_code.upper(),
                    self.catalog_canonical_codes,
                )

            target_role = req["target_role"]
            if target_role is not None:
                self.assertIsInstance(target_role, str)
                self.assertIn(target_role, self.kb_spec_roles)

            limit = req["limit"]
            self.assertTrue(
                isinstance(limit, int) and not isinstance(limit, bool),
            )
            self.assertGreaterEqual(limit, 1)
            self.assertLessEqual(limit, 10)
            self.assertIn(query.get("difficulty"), ALLOWED_DIFFICULTIES)
            self.assertTrue(str(query.get("rationale") or "").strip())

            if category == "core_canonical":
                self.assertIsNotNone(canonical_code)
            if category in NULL_CANONICAL_ONLY_CATEGORIES:
                self.assertIsNone(canonical_code)

    def test_silver_relevance_labels_and_absent_zero_hits(self) -> None:
        """Khóa ID đáp án thật, bậc 1/2 và 90 câu bẫy IT 0-hit kho 599."""
        absent_checked = 0
        for query in self.silver_data.get("queries") or []:
            qid = query["id"]
            category = query.get("category")
            is_negative = query.get("is_negative")
            relevance = query.get("relevance")
            canonical_code = (query.get("request") or {}).get("canonical_code")

            if category in NEGATIVE_CATEGORIES:
                self.assertIs(is_negative, True, f"{qid}: sai is_negative")
                self.assertEqual(relevance, {}, f"{qid}: phải trả rỗng {{}}")
                self.assertIsNone(canonical_code)
                if category == IN_DOMAIN_ABSENT_CATEGORY:
                    absent_checked += 1
                    terms = query.get("absent_terms")
                    self.assertIsInstance(terms, list)
                    self.assertTrue(terms, f"{qid}: thiếu absent_terms.")
                    for raw_term in terms:
                        term = str(raw_term or "").strip()
                        self.assertTrue(term)
                        # Dùng lookaround thay `\b` để rà chính xác các công nghệ
                        # chứa ký tự đặc biệt mà không bắt nhầm chuỗi con giữa từ.
                        pattern = re.compile(
                            rf"(?<![a-z0-9]){re.escape(term)}(?![a-z0-9])",
                            re.IGNORECASE,
                        )
                        self.assertIsNone(
                            pattern.search(self.catalog_search_blob),
                            f"{qid}: từ khóa bẫy {term!r} đã có trong kho!",
                        )
                continue

            self.assertIs(is_negative, False, f"{qid}: sai is_negative")
            self.assertIsInstance(relevance, dict)
            self.assertTrue(relevance, f"{qid}: thiếu đáp án.")
            for doc_id, grade in relevance.items():
                self.assertIn(doc_id, self.catalog_ids)
                self.assertTrue(
                    isinstance(grade, int)
                    and not isinstance(grade, bool)
                    and grade in (1, 2),
                )
            self.assertIn(2, relevance.values())

        self.assertEqual(absent_checked, 90)

    def test_combined_1000_real_coverage_floors(self) -> None:
        """Khóa sàn độ phủ thực tế của 1.000 câu thật (tin DB, kho, mã KB)."""
        silver_qs = self.silver_data.get("queries") or []
        all_qs = (
            (self.dev_data.get("queries") or [])
            + (self.holdout_data.get("queries") or [])
            + silver_qs
        )
        self.assertEqual(len(all_qs), 1000)

        # Sàn tối thiểu 700 tin tuyển dụng duy nhất trong tổng 1.000 câu.
        unique_jobs = {q["source"]["job_id"] for q in all_qs}
        self.assertGreaterEqual(len(unique_jobs), 700)

        # Cả hai nguồn TopCV và ITviec phải đóng góp ít nhất 200 câu ở Silver.
        plat_counts = Counter(q["source"]["platform"] for q in silver_qs)
        self.assertGreaterEqual(plat_counts["TopCV"], 200)
        self.assertGreaterEqual(plat_counts["ITviec"], 200)

        # Khóa sàn độ phủ tối thiểu 450/599 tài liệu trong kho học liệu.
        covered_docs = {d for q in all_qs for d in (q.get("relevance") or {})}
        self.assertGreaterEqual(len(covered_docs), 450)

        # Khóa sàn độ phủ tối thiểu 220/260 mã chuẩn KB trên toàn bộ 1.000 câu.
        covered_codes = {
            str(code).strip().upper()
            for doc_id in covered_docs
            for code in (
                (self.id_to_doc.get(doc_id) or {}).get("canonical_codes") or []
            )
            if str(code).strip()
        }
        self.assertGreaterEqual(len(covered_codes), 220)

    def test_silver_sample_review_sheet_exists_and_clean(self) -> None:
        """Bảng rút mẫu 60 câu Silver tồn tại, hợp lệ và không lẫn Golden."""
        self.assertTrue(
            REVIEW_SILVER_SAMPLE_PATH.is_file(),
            f"Thiếu bảng rút mẫu Silver: {REVIEW_SILVER_SAMPLE_PATH}",
        )
        content = REVIEW_SILVER_SAMPLE_PATH.read_text(encoding="utf-8")
        self.assertIn(EXPECTED_QUERY_SOURCE, content)
        self.assertNotIn("`dev-", content)
        self.assertNotIn("`ho-", content)

        valid_sil_ids = {q["id"] for q in self.silver_data.get("queries") or []}
        mentioned_ids = set(re.findall(r"`(sil-\d{3})`", content))
        self.assertGreaterEqual(len(mentioned_ids), 60)
        self.assertTrue(mentioned_ids.issubset(valid_sil_ids))


@dataclass
class _StubHit:
    """Bản ghi kết quả giả lập giống `StoredResourceHit` của Qdrant."""

    # Điểm tương đồng COSINE giả lập (0.0..1.0) dùng kiểm tra lọc ngưỡng.
    score: float
    # Payload tài liệu gốc (`id`, `title`, `url`...) trả về retriever.
    payload: dict[str, Any]


class _CountingEmbedder:
    """Bộ sinh vector giả lập có đếm số lần mã hóa câu truy vấn thật."""

    model_name = "stub-e5"
    device = "cpu"
    dimension = 2

    def __init__(self) -> None:
        self.calls = 0

    def embed_query(self, text: str) -> list[float]:
        """Tăng bộ đếm mỗi lần tính vector thật (không qua cache)."""
        self.calls += 1
        return [float(len(text)), 1.0]

    def embed_passages(self, texts: list[str]) -> list[list[float]]:
        """Trả vector giả lập tương ứng số tài liệu đầu vào."""
        return [[1.0, 0.0] for _ in texts]


class _ThresholdStubStore:
    """Kho vector giả lập lọc thật theo `score >= score_threshold`."""

    def __init__(self, hits_by_query_len: dict[int, list[_StubHit]]) -> None:
        self._hits_by_query_len = hits_by_query_len

    def search(
        self,
        # Vector câu truy vấn giả lập (chứa độ dài chuỗi ở phần tử đầu).
        query_vector: list[float],
        # Số kết quả tối đa muốn trả về.
        limit: int,
        # Lọc mã chuẩn KB (không dùng trong bài test quét ngưỡng Tầng 2).
        canonical_code: str | None = None,
        # Lọc nhóm feature_key (không dùng trong mock tối giản này).
        feature_keys: list[str] | None = None,
        # Ngưỡng COSINE tối thiểu; `None` nghĩa là không lọc theo điểm.
        score_threshold: float | None = None,
    ) -> list[_StubHit]:
        """Mô phỏng lọc ngưỡng COSINE giống hành vi thật của Qdrant."""
        del canonical_code, feature_keys
        key = int(query_vector[0])
        hits = self._hits_by_query_len.get(key, [])
        filtered = [
            hit
            for hit in hits
            if score_threshold is None or hit.score >= score_threshold
        ]
        return filtered[:limit]


class EvalRunnerTests(unittest.TestCase):
    """Kiểm thử end-to-end `eval/run_eval.py` thuần Python (không PyTorch)."""

    def test_parse_threshold_sweep_and_cli_defaults(self) -> None:
        """Kiểm tra tách ngưỡng, khử trùng, chặn biên và giá trị mặc định."""
        self.assertEqual(
            parse_threshold_sweep("0.50, 0.55, 0.55, 0.70"),
            [0.5, 0.55, 0.7],
        )
        self.assertEqual(parse_threshold_sweep("  "), [])
        for bad_raw in ("-0.1", "1.2", "abc"):
            with self.assertRaises(ValueError):
                parse_threshold_sweep(bad_raw)

        args = build_arg_parser().parse_args([])
        self.assertEqual(args.mode, "inprocess")
        self.assertEqual(args.split, "dev")
        self.assertEqual(args.k, 3)
        self.assertEqual(args.diagnostic_top_k, 20)
        self.assertEqual(args.show_errors, 15)
        self.assertIsNone(args.strict_canonical)

    def test_map_items_to_doc_ids_handles_case_and_unknown_urls(self) -> None:
        """URL khác hoa/thường vẫn khớp ID; URL lạ được đánh dấu cảnh báo."""
        url_to_id = {"https://docs.nestjs.com/": "fw-nestjs-official-docs"}
        items = [
            {"url": "HTTPS://DOCS.NESTJS.COM/", "title": "NestJS"},
            {"url": "https://unknown.example/page", "title": "Unknown"},
        ]
        doc_ids, unmapped = map_items_to_doc_ids(
            items=items,  # Hai kết quả giả lập từ API / retriever.
            url_to_id=url_to_id,  # Bảng tra ngược kho chuẩn.
        )
        self.assertEqual(
            doc_ids,
            ["fw-nestjs-official-docs", "unknown:https://unknown.example/page"],
        )
        self.assertEqual(unmapped, ["https://unknown.example/page"])

    def test_classify_query_error_all_branches(self) -> None:
        """Xác minh đủ 4 nhãn: lọt rác, trượt thô, đảo hạng và hoàn hảo."""
        self.assertEqual(
            classify_query_error(
                row={"is_negative": True, "leaked": True},
                relevance_map={},
            ),
            "false_positive_leak",
        )
        self.assertIsNone(
            classify_query_error(
                row={"is_negative": True, "leaked": False},
                relevance_map={},
            ),
        )
        self.assertIsNone(
            classify_query_error(
                row={"is_negative": False, "ndcg": 1.0, "hit_rate": 1.0},
                relevance_map={"d1": 2},
            ),
        )
        # Trượt Top 3 và trượt luôn Top 20 -> lỗi tìm thô (`retrieval_miss`).
        self.assertEqual(
            classify_query_error(
                row={
                    "is_negative": False,
                    "ndcg": 0.0,
                    "hit_rate": 0.0,
                    "diagnostic_recall": 0.0,
                },
                relevance_map={"d1": 2},
            ),
            "retrieval_miss",
        )
        # Trượt Top 3 nhưng có trong Top 20 -> lỗi xếp hạng.
        self.assertEqual(
            classify_query_error(
                row={
                    "is_negative": False,
                    "ndcg": 0.0,
                    "hit_rate": 0.0,
                    "diagnostic_recall": 0.5,
                },
                relevance_map={"d1": 2},
            ),
            "ranking_inversion",
        )
        # Chỉ trúng tài liệu bậc 1, tài liệu bậc 2 vắng cả Top 20.
        self.assertEqual(
            classify_query_error(
                row={
                    "is_negative": False,
                    "ndcg": 0.4,
                    "hit_rate": 1.0,
                    "retrieved_ids": ["d-ok"],
                    "diagnostic_ids": ["d-ok"],
                },
                relevance_map={"d-best": 2, "d-ok": 1},
            ),
            "retrieval_miss",
        )
        # Trúng bậc 1 trước bậc 2 (bậc 2 có ở Top 20) -> lỗi đảo hạng.
        self.assertEqual(
            classify_query_error(
                row={
                    "is_negative": False,
                    "ndcg": 0.6,
                    "hit_rate": 1.0,
                    "retrieved_ids": ["d-ok"],
                    "diagnostic_ids": ["d-ok", "d-best"],
                },
                relevance_map={"d-best": 2, "d-ok": 1},
            ),
            "ranking_inversion",
        )

    def test_evaluate_dataset_score_distribution_and_console_report(
        self,
    ) -> None:
        """Kiểm tra chấm điểm, phân phối COSINE Top-1 và định dạng báo cáo."""
        url_to_id = {
            "https://example.org/best": "doc-best",
            "https://example.org/ok": "doc-ok",
            "https://example.org/junk": "doc-junk",
        }
        id_to_record = {
            "doc-best": {"id": "doc-best", "title": "Best Guide"},
            "doc-ok": {"id": "doc-ok", "title": "General Docs"},
            "doc-junk": {"id": "doc-junk", "title": "Unrelated Page"},
        }
        queries = [
            {
                "id": "dev-t1",
                "category": "core_canonical",
                "is_negative": False,
                "request": {
                    "label": "FastAPI",
                    "jd_quote": "Xây API bằng FastAPI",
                    "feature_key": "skills.frameworks",
                    "canonical_code": "FW_FASTAPI",
                    "target_role": "SPEC_BACKEND",
                    "limit": 3,
                },
                "relevance": {"doc-best": 2, "doc-ok": 1},
            },
            {
                "id": "dev-t2",
                "category": "vietnamese_synonym",
                "is_negative": False,
                "request": {
                    "label": "Bất đồng bộ Python",
                    "jd_quote": "Xử lý bất đồng bộ với asyncio",
                    "feature_key": "skills.programming_languages",
                    "canonical_code": None,
                    "target_role": "SPEC_BACKEND",
                    "limit": 3,
                },
                "relevance": {"doc-best": 2, "doc-ok": 1},
            },
            {
                "id": "dev-t3",
                "category": IN_DOMAIN_ABSENT_CATEGORY,
                "is_negative": True,
                "request": {
                    "label": "ClickHouse",
                    "jd_quote": "Tối ưu truy vấn ClickHouse",
                    "feature_key": "skills.databases",
                    "canonical_code": None,
                    "target_role": "SPEC_DATA",
                    "limit": 3,
                },
                "relevance": {},
            },
        ]

        responses = {
            "FastAPI": [
                {"url": "https://example.org/best"},
                {"url": "https://example.org/ok"},
            ],
            "Bất đồng bộ Python": [
                {"url": "https://example.org/ok"},
                {"url": "https://example.org/best"},
            ],
            "ClickHouse": [{"url": "https://example.org/junk"}],
        }
        diagnostics = {
            "FastAPI": (["doc-best", "doc-ok"], 0.91),
            "Bất đồng bộ Python": (["doc-ok", "doc-best"], 0.84),
            "ClickHouse": (["doc-junk"], 0.62),
        }

        eval_out = evaluate_dataset(
            # 3 câu hỏi mẫu gồm hoàn hảo, đảo hạng và bẫy lọt rác.
            queries=queries,
            # Hàm tìm kiếm giả lập trả theo bảng `responses`.
            search_fn=lambda req: responses[req["label"]],
            # Bảng tra ngược `url.lower() -> doc_id`.
            url_to_id=url_to_id,
            # Bảng tra tiêu đề thật theo `doc_id` cho báo cáo lỗi.
            id_to_record=id_to_record,
            # Mốc Top K đầu ra cuối (khớp UI Skill Gap).
            k=3,
            # Hàm chẩn đoán giả lập trả `(diagnostic_ids, top1_score)`.
            diagnostic_fn=lambda req, _top_k: diagnostics[req["label"]],
            # Mốc Top M chẩn đoán bước tìm thô.
            diagnostic_top_k=20,
        )

        overall = eval_out["report"]["overall"]
        self.assertEqual(overall["hit_rate"], 1.0)
        self.assertEqual(overall["fpr_in_domain_absent"], 1.0)
        self.assertEqual(overall["leaked_negatives"], 1)
        # Câu bẫy lọt rác phải đứng trước lỗi đảo hạng một phần trong `errors`.
        error_ids = [row["id"] for row in eval_out["errors"]]
        self.assertEqual(error_ids, ["dev-t3", "dev-t2"])
        self.assertEqual(
            eval_out["score_distribution"]["positive_null_code"]["median"],
            0.84,
        )
        self.assertEqual(
            eval_out["score_distribution"]["negative_in_domain_absent"]["max"],
            0.62,
        )

        rendered = format_console_report(
            result_payload={
                "metadata": {
                    "mode": "inprocess",
                    "split": "dev",
                    "model": "stub-e5",
                    "device": "cpu",
                    "score_threshold": 0.55,
                    "strict_canonical_match": True,
                    "catalog_record_count": 3,
                    "catalog_sha256_prefix": "abc123",
                    "catalog_hash_match": True,
                    "diagnostic_top_k": 20,
                },
                "report": eval_out["report"],
                "score_distribution": eval_out["score_distribution"],
                "threshold_sweep": [],
                "unmapped_urls": eval_out["unmapped_urls"],
                "errors": eval_out["errors"],
            },
            show_errors=5,
        )
        self.assertIn("CHỈ SỐ TỔNG QUÁT", rendered)
        self.assertIn("PHÂN RÃ THEO NHÓM", rendered)
        self.assertIn("PHÂN PHỐI ĐIỂM COSINE TOP-1", rendered)
        self.assertIn("dev-t3", rendered)
        self.assertIn("false_positive_leak", rendered)

    def test_caching_embedder_and_threshold_sweep_inprocess(self) -> None:
        """Quét 3 ngưỡng chỉ gọi `embed_query` đúng 1 lần cho mỗi câu hỏi."""
        base_embedder = _CountingEmbedder()
        caching_embedder = _CachingEmbedder(base_embedder)
        pos_label = "Kỹ năng dương tính"
        neg_label = "ClickHouse vắng mặt"
        pos_query = f"{pos_label} | skills databases"
        neg_query = f"{neg_label} | skills databases"

        store = _ThresholdStubStore(
            {
                len(pos_query): [
                    _StubHit(
                        score=0.85,
                        payload={
                            "id": "doc-pos",
                            "title": "Positive Doc",
                            "provider_name": "Org",
                            "url": "https://example.org/pos",
                        },
                    )
                ],
                len(neg_query): [
                    _StubHit(
                        score=0.60,
                        payload={
                            "id": "doc-neg",
                            "title": "Wrong Doc",
                            "provider_name": "Org",
                            "url": "https://example.org/neg",
                        },
                    )
                ],
            }
        )
        url_to_id = {
            "https://example.org/pos": "doc-pos",
            "https://example.org/neg": "doc-neg",
        }
        id_to_record = {
            "doc-pos": {"id": "doc-pos", "title": "Positive Doc"},
            "doc-neg": {"id": "doc-neg", "title": "Wrong Doc"},
        }
        queries = [
            {
                "id": "dev-s1",
                "category": "vietnamese_synonym",
                "is_negative": False,
                "request": {
                    "label": pos_label,
                    "jd_quote": "",
                    "feature_key": "skills.databases",
                    "canonical_code": None,
                    "target_role": None,
                    "limit": 3,
                },
                "relevance": {"doc-pos": 2},
            },
            {
                "id": "dev-s2",
                "category": IN_DOMAIN_ABSENT_CATEGORY,
                "is_negative": True,
                "request": {
                    "label": neg_label,
                    "jd_quote": "",
                    "feature_key": "skills.databases",
                    "canonical_code": None,
                    "target_role": None,
                    "limit": 3,
                },
                "relevance": {},
            },
        ]

        sweep_rows = sweep_thresholds_inprocess(
            # 2 câu mẫu: 1 dương tính (score 0.85) và 1 bẫy (score 0.60).
            queries=queries,
            # Bộ nhúng đã bọc cache để chứng minh không tính lặp vector.
            embedder=caching_embedder,
            # Kho giả lập lọc thật theo `score >= score_threshold`.
            store=store,
            # Bảng ánh xạ ngược URL chữ thường -> `doc_id`.
            url_to_id=url_to_id,
            # Bảng tra tiêu đề tài liệu phục vụ tạo preview.
            id_to_record=id_to_record,
            # 3 mốc ngưỡng: lỏng (0.50), vừa (0.70) và quá gắt (0.90).
            thresholds=[0.50, 0.70, 0.90],
            # Giữ nguyên cờ dừng sớm Tầng 1.
            strict_canonical_match=True,
            # Ngưỡng Top K chấm đầu ra cuối.
            k=3,
        )

        # Chỉ mã hóa đúng 2 lần cho 2 câu dù đã quét qua 3 ngưỡng khác nhau.
        self.assertEqual(base_embedder.calls, 2)
        self.assertEqual(caching_embedder.embed_query_calls, 2)

        by_thr = {row["threshold"]: row for row in sweep_rows}
        # Ngưỡng 0.50: lọt câu bẫy (0.60 >= 0.50), trúng câu dương (0.85).
        self.assertEqual(by_thr[0.50]["fpr_total"], 1.0)
        self.assertEqual(by_thr[0.50]["recall"], 1.0)
        # Ngưỡng 0.70: chặn sạch câu bẫy (0.60 < 0.70), giữ nguyên Recall 1.0.
        self.assertEqual(by_thr[0.70]["fpr_total"], 0.0)
        self.assertEqual(by_thr[0.70]["recall"], 1.0)
        # Ngưỡng 0.90: quá gắt, chặn luôn cả câu dương (0.85 < 0.90).
        self.assertEqual(by_thr[0.90]["fpr_total"], 0.0)
        self.assertEqual(by_thr[0.90]["recall"], 0.0)

    def test_eval_benchmark_notebook_syntax_and_safety(self) -> None:
        """Notebook Colab benchmark hợp lệ nbformat 4, sạch AST và token."""
        self.assertTrue(
            EVAL_NOTEBOOK_PATH.is_file(),
            f"Thiếu notebook benchmark: {EVAL_NOTEBOOK_PATH}",
        )
        notebook = json.loads(EVAL_NOTEBOOK_PATH.read_text(encoding="utf-8"))
        self.assertEqual(notebook.get("nbformat"), 4)

        code_cells = [
            cell
            for cell in notebook.get("cells", [])
            if cell.get("cell_type") == "code"
        ]
        self.assertGreaterEqual(len(code_cells), 5)

        combined_sources: list[str] = []
        for idx, cell in enumerate(code_cells):
            lines = cell.get("source", [])
            # Bỏ qua dòng magic `!`/`%` đặc trưng của Jupyter trước `ast.parse`.
            cleaned = "\n".join(
                line.rstrip("\n")
                for line in lines
                if not line.lstrip().startswith(("!", "%"))
            )
            try:
                ast.parse(cleaned)
            except SyntaxError as exc:
                self.fail(
                    f"Lỗi cú pháp Python tại code cell #{idx + 1}: {exc}"
                )
            combined_sources.append(cleaned)

        full_code = "\n".join(combined_sources)
        # Bảo đảm notebook thực sự gọi module đánh giá kèm sweep và xuất JSON.
        self.assertIn("eval.run_eval", full_code)
        self.assertIn("--sweep-thresholds", full_code)
        self.assertIn("--out", full_code)
        # Chặn rò rỉ GitHub Personal Access Token thật vào tệp `.ipynb`.
        self.assertNotIn("ghp_", full_code)
        self.assertNotIn("github_pat_", full_code)
        self.assertIsNone(
            re.search(r'GITHUB_TOKEN\s*=\s*["\'][^"\']+["\']', full_code),
            "Phát hiện GITHUB_TOKEN chưa được xóa trống trong notebook!",
        )

    def test_load_eval_queries_supports_silver_and_all_1000(self) -> None:
        """Kiểm chứng cờ `--split silver`, `--split all_1000` và lỗi biên."""
        catalog_hash = hashlib.sha256(
            CATALOG_PATH.read_bytes()
        ).hexdigest()[:12]

        sil_queries, sil_meta = load_eval_queries(
            split="silver",  # Chỉ nạp 900 câu Silver thật.
            dev_path=GOLDEN_DEV_PATH,  # Đường dẫn golden_dev.json.
            holdout_path=GOLDEN_HOLDOUT_PATH,  # Đường dẫn golden_holdout.json.
            catalog_sha256_prefix=catalog_hash,  # Mã băm kho 599 hiện tại.
            silver_path=SILVER_TEST_PATH,  # Đường dẫn silver_test.json.
        )
        self.assertEqual(len(sil_queries), 900)
        self.assertTrue(sil_meta["catalog_hash_match"])
        self.assertIn("silver", sil_meta["dataset_versions"])

        all_queries, all_meta = load_eval_queries(
            split="all_1000",  # Gộp 80 dev + 20 holdout + 900 silver.
            dev_path=GOLDEN_DEV_PATH,  # Đường dẫn golden_dev.json.
            holdout_path=GOLDEN_HOLDOUT_PATH,  # Đường dẫn golden_holdout.json.
            catalog_sha256_prefix=catalog_hash,  # Mã băm kho 599 hiện tại.
            silver_path=SILVER_TEST_PATH,  # Đường dẫn silver_test.json.
        )
        self.assertEqual(len(all_queries), 1000)
        self.assertTrue(all_meta["catalog_hash_match"])
        self.assertEqual(
            set(all_meta["dataset_versions"].keys()),
            {"dev", "holdout", "silver"},
        )

        # Kiểm chứng biên lỗi: tên split lạ phải ném `ValueError` rõ ràng.
        with self.assertRaises(ValueError):
            load_eval_queries(
                split="invalid_split",  # Cố tình truyền giá trị ngoài allowlist.
                dev_path=GOLDEN_DEV_PATH,  # Đường dẫn golden_dev.json.
                holdout_path=GOLDEN_HOLDOUT_PATH,  # Đường dẫn hold-out.
                catalog_sha256_prefix=catalog_hash,  # Mã băm kho 599 hiện tại.
                silver_path=SILVER_TEST_PATH,  # Đường dẫn silver_test.json.
            )

        args_silver = build_arg_parser().parse_args(["--split", "silver"])
        self.assertEqual(args_silver.split, "silver")
        self.assertEqual(args_silver.silver_path, DEFAULT_SILVER_PATH)
        args_all = build_arg_parser().parse_args(["--split", "all_1000"])
        self.assertEqual(args_all.split, "all_1000")

    def test_cli_hybrid_and_sparse_threshold_validation(self) -> None:
        """Kiểm tra mặc định, cờ Hybrid và giới hạn ngưỡng sparse của CLI."""
        # Khi không truyền cờ, giữ `None` để cấu hình môi trường quyết định.
        parser = build_arg_parser()
        default_args = parser.parse_args([])
        self.assertIsNone(default_args.hybrid)
        self.assertIsNone(default_args.sparse_threshold)

        # Thử bật với ngưỡng 0.35 và tắt với ngưỡng 2.5.
        on_args = parser.parse_args(
            ["--hybrid", "--sparse-threshold", "0.35"]
        )
        self.assertIs(on_args.hybrid, True)
        self.assertEqual(on_args.sparse_threshold, 0.35)

        off_args = parser.parse_args(
            ["--no-hybrid", "--sparse-threshold", "2.5"]
        )
        self.assertIs(off_args.hybrid, False)
        # Điểm BM25 có thể vượt 1.0, nên CLI giữ nguyên ngưỡng 2.5.
        self.assertEqual(off_args.sparse_threshold, 2.5)

        # Bắt lỗi CLI từ `stderr` và kiểm tra mã thoát 2 cho giá trị sai.
        for bad_value in ("-0.1", "nan", "inf", "-inf"):
            err_buf = io.StringIO()
            with (
                contextlib.redirect_stderr(err_buf),
                self.assertRaises(SystemExit) as ctx,
            ):
                run_eval_main(["--sparse-threshold", bad_value])
            self.assertEqual(ctx.exception.code, 2)
            self.assertIn("--sparse-threshold", err_buf.getvalue())

    def test_sweep_thresholds_inprocess_forwards_sparse_and_caches_dense(
        self,
    ) -> None:
        """Quét ngưỡng dense vẫn giữ ngưỡng sparse và dùng lại vector dense."""
        # Dùng một vector thưa mẫu để so mọi lượt gọi kho với bộ mã hóa giả.
        sparse_vec = SparseVectorData(indices=[7], values=[1.25])

        class _FakeEvalSparseEncoder:
            """Bộ mã hóa BM25 giả lập đếm số lần gọi `encode_query`."""

            def __init__(self) -> None:
                # Ghi lại văn bản mà lượt đo gửi đến bộ mã hóa sparse.
                self.queries: list[str] = []

            def encode_query(self, text: str) -> SparseVectorData:
                """Ghi truy vấn và trả cùng một vector thưa mẫu."""
                self.queries.append(text)
                return sparse_vec

        class _HybridSweepStubStore(_ThresholdStubStore):
            """Kho giả ghi nhận `query_sparse` và `sparse_score_threshold`."""

            def __init__(
                self,
                hits_by_query_len: dict[int, list[_StubHit]],
            ) -> None:
                # Giữ kết quả dense từ kho gốc, thêm lịch sử đối số truy vấn.
                super().__init__(hits_by_query_len)
                self.calls: list[dict[str, Any]] = []

            def search(
                self,
                query_vector: list[float],
                limit: int,
                canonical_code: str | None = None,
                feature_keys: list[str] | None = None,
                score_threshold: float | None = None,
                query_sparse: Any = None,
                sparse_score_threshold: float | None = None,
            ) -> list[_StubHit]:
                """Ghi bộ lọc, ngưỡng và vector sparse mà lượt quét gửi vào."""
                self.calls.append(
                    {
                        "canonical_code": canonical_code,
                        "feature_keys": feature_keys,
                        "score_threshold": score_threshold,
                        "query_sparse": query_sparse,
                        "sparse_score_threshold": sparse_score_threshold,
                    }
                )
                # Kho gốc so điểm dense theo ngưỡng đang thử và trả `limit`
                # kết quả với cùng vector, mã và nhóm kỹ năng.
                return super().search(
                    query_vector=query_vector,
                    limit=limit,
                    canonical_code=canonical_code,
                    feature_keys=feature_keys,
                    score_threshold=score_threshold,
                )

        # Dùng bộ đếm bên dưới cache để biết số lần mã hóa dense thực tế.
        base_embedder = _CountingEmbedder()
        caching_embedder = _CachingEmbedder(base_embedder)
        sparse_encoder = _FakeEvalSparseEncoder()
        pos_label = "gRPC Service"
        neg_label = "ClickHouse OLAP"
        pos_query = f"{pos_label} | skills databases"
        neg_query = f"{neg_label} | skills databases"
        # Kho trả bài gRPC đúng điểm 0.84 và bài sai điểm 0.62, đủ để
        # quan sát khác biệt giữa các ngưỡng 0.50, 0.70 và 0.90.
        store = _HybridSweepStubStore(
            {
                len(pos_query): [
                    _StubHit(
                        score=0.84,
                        payload={
                            "id": "doc-pos",
                            "title": "gRPC Docs",
                            "provider_name": "gRPC",
                            "url": "https://example.org/grpc",
                        },
                    )
                ],
                len(neg_query): [
                    _StubHit(
                        score=0.62,
                        payload={
                            "id": "doc-neg",
                            "title": "Wrong Doc",
                            "provider_name": "Org",
                            "url": "https://example.org/neg",
                        },
                    )
                ],
            }
        )
        # Một truy vấn gRPC có đáp án chuẩn và một truy vấn ClickHouse
        # không có tài liệu đúng trong kho mẫu.
        queries = [
            {
                "id": "dev-h1",
                "category": "acronym_exact_tech",
                "is_negative": False,
                "request": {
                    "label": pos_label,
                    "jd_quote": "",
                    "feature_key": "skills.databases",
                    "canonical_code": None,
                    "target_role": None,
                    "limit": 3,
                },
                "relevance": {"doc-pos": 2},
            },
            {
                "id": "dev-h2",
                "category": IN_DOMAIN_ABSENT_CATEGORY,
                "is_negative": True,
                "request": {
                    "label": neg_label,
                    "jd_quote": "",
                    "feature_key": "skills.databases",
                    "canonical_code": None,
                    "target_role": None,
                    "limit": 3,
                },
                "relevance": {},
            },
        ]

        # Tra ID từ URL để chấm Top 3. Chỉ thay ngưỡng dense, giữ ngưỡng
        # sparse 0.25 và cờ lọc mã chuẩn trong cả ba lượt.
        sweep_rows = sweep_thresholds_inprocess(
            queries=queries,
            embedder=caching_embedder,
            store=store,
            url_to_id={
                "https://example.org/grpc": "doc-pos",
                "https://example.org/neg": "doc-neg",
            },
            id_to_record={
                "doc-pos": {"id": "doc-pos", "title": "gRPC Docs"},
                "doc-neg": {"id": "doc-neg", "title": "Wrong Doc"},
            },
            thresholds=[0.50, 0.70, 0.90],
            strict_canonical_match=True,
            k=3,
            sparse_encoder=sparse_encoder,
            sparse_score_threshold=0.25,
        )

        # Hai câu chỉ cần hai vector dense dù chạy ba ngưỡng.
        self.assertEqual(base_embedder.calls, 2)
        self.assertEqual(caching_embedder.embed_query_calls, 2)
        # Mỗi lần tìm phải nhận cùng vector mẫu và ngưỡng sparse 0.25.
        self.assertTrue(store.calls)
        for call in store.calls:
            self.assertEqual(call["query_sparse"], sparse_vec)
            self.assertEqual(call["sparse_score_threshold"], 0.25)

        # 0.50 giữ cả hai bài, 0.70 loại bài sai, 0.90 loại cả hai bài.
        by_thr = {row["threshold"]: row for row in sweep_rows}
        self.assertEqual(by_thr[0.50]["fpr_total"], 1.0)
        self.assertEqual(by_thr[0.50]["recall"], 1.0)
        self.assertEqual(by_thr[0.70]["fpr_total"], 0.0)
        self.assertEqual(by_thr[0.70]["recall"], 1.0)
        self.assertEqual(by_thr[0.90]["fpr_total"], 0.0)
        self.assertEqual(by_thr[0.90]["recall"], 0.0)

    def test_inprocess_diagnostic_fn_keeps_cosine_top1_and_uses_hybrid_diag(
        self,
    ) -> None:
        """Điểm cao nhất lấy từ dense, danh sách ứng viên lấy từ Hybrid."""
        sparse_vec = SparseVectorData(indices=[99], values=[2.0])

        class _DiagSparseEncoder:
            """Bộ mã hóa BM25 giả lập lưu lại truy vấn sạch."""

            def __init__(self) -> None:
                # Ghi truy vấn để kiểm tra tên kỹ năng và đoạn JD đã ghép.
                self.queries: list[str] = []

            def encode_query(self, text: str) -> SparseVectorData:
                """Lưu truy vấn và trả vector BM25 mẫu."""
                self.queries.append(text)
                return sparse_vec

        class _DiagHybridStore:
            """Kho giả dùng điểm COSINE 0.83 và điểm RRF 0.032."""

            def __init__(self) -> None:
                # Ghi thứ tự truy vấn dense và Hybrid để kiểm tra riêng.
                self.calls: list[dict[str, Any]] = []

            def search(
                self,
                query_vector: list[float],
                limit: int,
                canonical_code: str | None = None,
                feature_keys: list[str] | None = None,
                score_threshold: float | None = None,
                query_sparse: Any = None,
                sparse_score_threshold: float | None = None,
            ) -> list[_StubHit]:
                """Chọn tập kết quả mẫu theo vector sparse và mã kỹ năng."""
                del query_vector, feature_keys
                self.calls.append(
                    {
                        "limit": limit,
                        "canonical_code": canonical_code,
                        "score_threshold": score_threshold,
                        "query_sparse": query_sparse,
                        "sparse_score_threshold": sparse_score_threshold,
                    }
                )
                # Lượt đo điểm dense không có vector sparse.
                if query_sparse is None:
                    return [
                        _StubHit(
                            score=0.83,
                            payload={
                                "id": "doc-dense",
                                "url": "https://example.org/dense",
                            },
                        )
                    ]
                # Lọc đúng mã thì chỉ có một bài gRPC. Tìm toàn kho còn
                # có thêm bài đạt điểm cao ở kênh dense.
                if canonical_code == "DOMK_GRPC":
                    return [
                        _StubHit(
                            score=0.032,
                            payload={
                                "id": "doc-hybrid-grpc",
                                "url": "https://example.org/grpc",
                            },
                        )
                    ]
                return [
                    _StubHit(
                        score=0.032,
                        payload={
                            "id": "doc-hybrid-grpc",
                            "url": "https://example.org/grpc",
                        },
                    ),
                    _StubHit(
                        score=0.021,
                        payload={
                            "id": "doc-dense",
                            "url": "https://example.org/dense",
                        },
                    ),
                ][:limit]

        embedder = _CachingEmbedder(_CountingEmbedder())
        sparse_encoder = _DiagSparseEncoder()
        store = _DiagHybridStore()
        # Bật tìm Hybrid và dừng khi khớp mã. Bảng URL dùng để trả ID
        # của hai bài giả lập trong kết quả chẩn đoán.
        diag_fn = _make_inprocess_diagnostic_fn(
            embedder=embedder,
            store=store,
            url_to_id={
                "https://example.org/dense": "doc-dense",
                "https://example.org/grpc": "doc-hybrid-grpc",
            },
            strict_canonical_match=True,
            sparse_encoder=sparse_encoder,
        )

        # Tìm toàn kho: chẩn đoán giữ điểm COSINE 0.83 dù xếp gRPC đầu tiên.
        ids_null, top1_null = diag_fn(
            {
                "label": "gRPC",
                "jd_quote": "Build microservices with gRPC",
                "feature_key": "skills.domain_knowledge",
                "canonical_code": None,
                "target_role": "SPEC_BACKEND",
            },
            5,
        )
        self.assertEqual(top1_null, 0.83)
        self.assertEqual(ids_null, ["doc-hybrid-grpc", "doc-dense"])
        self.assertEqual(
            sparse_encoder.queries[0],
            "gRPC Build microservices with gRPC",
        )
        self.assertIsNone(store.calls[0]["query_sparse"])
        self.assertEqual(store.calls[0]["limit"], 1)
        self.assertEqual(store.calls[1]["query_sparse"], sparse_vec)
        self.assertIsNone(store.calls[1]["score_threshold"])
        self.assertIsNone(store.calls[1]["sparse_score_threshold"])

        # Khi có mã gRPC, kiểm tra tầng khớp mã vẫn nhận vector sparse.
        store.calls.clear()
        ids_code, top1_code = diag_fn(
            {
                "label": "gRPC",
                "jd_quote": "Build microservices with gRPC",
                "feature_key": "skills.domain_knowledge",
                "canonical_code": "domk_grpc",
                "target_role": "SPEC_BACKEND",
            },
            5,
        )
        self.assertEqual(top1_code, 0.83)
        self.assertEqual(ids_code, ["doc-hybrid-grpc"])
        self.assertEqual(store.calls[1]["canonical_code"], "DOMK_GRPC")
        self.assertEqual(store.calls[1]["query_sparse"], sparse_vec)
        self.assertIsNone(store.calls[1]["score_threshold"])
        self.assertIsNone(store.calls[1]["sparse_score_threshold"])


if __name__ == "__main__":
    unittest.main()
