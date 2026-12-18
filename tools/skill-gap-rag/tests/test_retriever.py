"""Unit test luồng truy xuất Skill Gap RAG, dữ liệu hạt giống và notebook Colab."""

from __future__ import annotations

# Các thư viện chuẩn phục vụ kiểm tra cú pháp AST notebook, dữ liệu JSON và chạy unittest
import ast
from dataclasses import dataclass
import json
from pathlib import Path
import sys
import unittest

# Đưa thư mục gốc của dịch vụ `skill-gap-rag` vào `sys.path` để lệnh
# `python3 -m unittest discover -s backend/tools/skill-gap-rag/tests` chạy được từ mọi vị trí.
SERVICE_ROOT = Path(__file__).resolve().parent.parent
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

# Các thành phần thuần Python của `app.retriever` (không phụ thuộc fastapi/qdrant/torch lúc chạy test)
from app.retriever import (  # noqa: E402
    SkillGapRetriever,  # Bộ điều phối truy xuất 3 tầng cần kiểm thử hành vi
    VALID_HTTP_URL_REGEX,  # Regex kiểm tra URL hợp lệ khớp DB recommended_links
    build_feature_key_candidates,  # Hàm tách feature_key thành exact + tiền tố nhóm
    load_resource_records,  # Hàm đọc mảng tài liệu từ verified_resources.json
    sanitize_resource_item,  # Hàm chuẩn hóa độ dài và lọc URL nguy hiểm
)


@dataclass
class _FakeHit:
    """Bản ghi giả lập đối tượng hit trả về từ Qdrant trong unit test."""

    score: float
    payload: dict


class _FakeEmbedder:
    """Bộ sinh embedding giả lập cho phép kiểm thử nhanh mà không cần tải model SentenceTransformer."""

    model_name = "fake-e5-small"
    device = "cpu"
    dimension = 3

    def __init__(self) -> None:
        # Ghi nhận các chuỗi truy vấn mà retriever đã tổng hợp để kiểm tra định dạng khi cần.
        self.queries: list[str] = []

    def embed_query(self, text: str) -> list[float]:
        """Lưu lại câu truy vấn và trả về vector hằng số 3 chiều."""
        self.queries.append(text)
        return [0.1, 0.2, 0.3]

    def embed_passages(self, texts):
        """Sinh danh sách vector giả lập khớp số lượng văn bản truyền vào."""
        return [[0.1, 0.2, 0.3] for _ in texts]


class _FakeVectorStore:
    """Kho vector giả lập ghi nhận từng lượt truy vấn theo tầng của `SkillGapRetriever`.

    Giúp xác minh cả kết quả cuối lẫn thứ tự gọi Tầng 1 (canonical_code) -> Tầng 2 (feature_keys)
    -> Tầng 3 (toàn cục) và tham số `score_threshold` truyền xuống ở mỗi tầng.
    """

    def __init__(self, records: list[dict]) -> None:
        self.records = records
        # Lưu lịch sử các lần gọi `search(...)` để test assertion kiểm tra đúng bộ lọc từng tầng.
        self.calls: list[dict] = []

    def search(
        self,
        query_vector,
        limit: int,
        canonical_code: str | None = None,
        feature_keys=None,
        score_threshold: float | None = None,
    ):
        """Lọc bản ghi giả lập theo `canonical_code` hoặc `feature_keys` tương tự bộ lọc Qdrant."""
        self.calls.append(
            {
                "limit": limit,
                "canonical_code": canonical_code,
                "feature_keys": list(feature_keys) if feature_keys else None,
                "score_threshold": score_threshold,
            }
        )

        matched: list[_FakeHit] = []
        for record in self.records:
            # Mô phỏng điều kiện FieldCondition(key="canonical_codes", match=MatchValue(...)).
            if canonical_code:
                codes = {c.upper() for c in record.get("canonical_codes", [])}
                if canonical_code.upper() not in codes:
                    continue
            # Mô phỏng điều kiện FieldCondition(key="feature_keys", match=MatchAny(...)).
            if feature_keys:
                wanted = {k.lower() for k in feature_keys}
                keys = {k.lower() for k in record.get("feature_keys", [])}
                if not (wanted & keys):
                    continue
            matched.append(
                _FakeHit(score=float(record.get("_score", 0.9)), payload=record)
            )
            if len(matched) >= limit:
                break
        return matched


class SkillGapRetrieverTests(unittest.TestCase):
    """Kiểm thử logic lọc 3 tầng, khử trùng URL và chuẩn hóa trường dữ liệu."""

    def test_prioritizes_canonical_code_then_expands_feature_and_global(self) -> None:
        """Đảm bảo kết quả khớp `canonical_code` đứng đầu rồi mới bổ sung từ tầng sau."""
        records = [
            {
                "title": "NestJS Official Docs",
                "provider_name": "NestJS",
                "url": "https://docs.nestjs.com/",
                "relevance_note": "Tài liệu NestJS chính thức.",
                "canonical_codes": ["FW_NESTJS"],
                "feature_keys": ["skills.frameworks"],
            },
            {
                "title": "MDN Web Frameworks",
                "provider_name": "MDN",
                "url": "https://developer.mozilla.org/en-US/docs/Learn_web_development",
                "relevance_note": "Tài liệu cùng nhóm framework.",
                "canonical_codes": [],
                "feature_keys": ["skills.frameworks"],
            },
            {
                "title": "System Design Primer",
                "provider_name": "roadmap.sh",
                "url": "https://roadmap.sh/system-design",
                "relevance_note": "Kiến thức kiến trúc hệ thống bổ trợ.",
                "canonical_codes": [],
                "feature_keys": ["skills.foundations"],
            },
        ]

        embedder = _FakeEmbedder()
        store = _FakeVectorStore(records)
        retriever = SkillGapRetriever(embedder=embedder, store=store, score_threshold=0.4)

        items = retriever.search(
            label="NestJS Dependency Injection",
            feature_key="skills.frameworks",
            canonical_code="fw_nestjs",
            limit=3,
        )

        # Kiểm tra đủ 3 tài liệu theo đúng thứ tự ưu tiên Tầng 1 -> Tầng 2 -> Tầng 3.
        self.assertEqual(len(items), 3)
        self.assertEqual(items[0]["url"], "https://docs.nestjs.com/")
        self.assertEqual(
            items[1]["url"],
            "https://developer.mozilla.org/en-US/docs/Learn_web_development",
        )
        self.assertEqual(items[2]["url"], "https://roadmap.sh/system-design")
        # Xác nhận Tầng 1 chuẩn hóa `fw_nestjs` -> `FW_NESTJS` và không đặt `score_threshold`.
        self.assertEqual(store.calls[0]["canonical_code"], "FW_NESTJS")
        self.assertIsNone(store.calls[0]["score_threshold"])
        # Xác nhận Tầng 2 tìm theo cả khóa chi tiết lẫn tiền tố nhóm `skills.` kèm `score_threshold=0.4`.
        self.assertEqual(store.calls[1]["feature_keys"], ["skills.frameworks", "skills."])
        self.assertEqual(store.calls[1]["score_threshold"], 0.4)

    def test_deduplicates_urls_filters_invalid_and_truncates_lengths(self) -> None:
        """Kiểm tra khử trùng URL không phân biệt hoa thường, loại URL nguy hiểm và cắt độ dài."""
        records = [
            {
                "title": "XSS Link",
                "provider_name": "Bad",
                "url": "javascript:alert(1)",
                "relevance_note": "Không hợp lệ.",
                "canonical_codes": ["FW_NESTJS"],
                "feature_keys": ["skills.frameworks"],
            },
            {
                "title": "N" * 350,
                "provider_name": "P" * 200,
                "url": "https://docs.nestjs.com/",
                "relevance_note": "",
                "canonical_codes": ["FW_NESTJS"],
                "feature_keys": ["skills.frameworks"],
            },
            {
                "title": "Duplicate URL diff case",
                "provider_name": "NestJS Mirror",
                "url": "HTTPS://DOCS.NESTJS.COM/",
                "relevance_note": "Bản trùng URL phải bị bỏ.",
                "canonical_codes": ["FW_NESTJS"],
                "feature_keys": ["skills.frameworks"],
            },
        ]

        retriever = SkillGapRetriever(
            embedder=_FakeEmbedder(),
            store=_FakeVectorStore(records),
        )
        items = retriever.search(
            label="NestJS",
            feature_key="skills.frameworks",
            canonical_code="FW_NESTJS",
            limit=3,
        )

        # Chỉ giữ lại 1 bản ghi hợp lệ sau khi loại `javascript:` và loại bản trùng URL viết hoa.
        self.assertEqual(len(items), 1)
        self.assertEqual(len(items[0]["title"]), 300)
        self.assertEqual(len(items[0]["providerName"]), 150)
        self.assertIn("NestJS", items[0]["relevanceNote"])

    def test_feature_key_candidates_and_sanitizer(self) -> None:
        """Kiểm tra sinh tiền tố `featureKey` và từ chối URL không phải HTTP/HTTPS."""
        self.assertEqual(
            build_feature_key_candidates("languages.english"),
            ["languages.english", "languages."],
        )
        self.assertIsNone(
            sanitize_resource_item(
                {"title": "Tài liệu", "providerName": "X", "url": "ftp://example.com"},
                "Python",
            )
        )


class SeedDataAndNotebookTests(unittest.TestCase):
    """Kiểm tra tính toàn vẹn của `verified_resources.json` và notebook `colab_runner.ipynb`."""

    def test_verified_resources_json_integrity(self) -> None:
        """Mọi bản ghi hạt giống phải có `id` duy nhất, URL hợp lệ và đủ các mã cốt lõi."""
        data_path = SERVICE_ROOT / "data" / "verified_resources.json"
        records = load_resource_records(data_path)
        self.assertGreaterEqual(len(records), 45)

        seen_ids: set[str] = set()
        found_codes: set[str] = set()
        for record in records:
            rec_id = str(record.get("id") or "").strip()
            self.assertTrue(rec_id, "Mỗi bản ghi phải có trường id.")
            self.assertNotIn(rec_id, seen_ids, f"Trùng id trong JSON: {rec_id}")
            seen_ids.add(rec_id)

            self.assertTrue(str(record.get("title") or "").strip())
            self.assertTrue(str(record.get("provider_name") or "").strip())
            self.assertTrue(str(record.get("relevance_note") or "").strip())
            self.assertRegex(str(record.get("url") or ""), VALID_HTTP_URL_REGEX)

            for code in record.get("canonical_codes", []):
                found_codes.add(str(code).upper())

        for required_code in ("FW_NESTJS", "DB_QDRANT", "PL_PYTHON", "DOMK_RAG"):
            self.assertIn(required_code, found_codes)

    def test_colab_notebook_syntax_valid(self) -> None:
        """Đảm bảo tệp `colab_runner.ipynb` là nbformat 4 hợp lệ và các cell Python không lỗi cú pháp."""
        nb_path = SERVICE_ROOT / "notebooks" / "colab_runner.ipynb"
        notebook = json.loads(nb_path.read_text(encoding="utf-8"))
        self.assertEqual(notebook.get("nbformat"), 4)
        code_cells = [
            c for c in notebook.get("cells", []) if c.get("cell_type") == "code"
        ]
        self.assertGreaterEqual(len(code_cells), 5)

        # Kiểm tra từng code cell bằng `ast.parse` (bỏ qua dòng magic `!`/`%` nếu có).
        for idx, cell in enumerate(code_cells):
            lines = cell.get("source", [])
            cleaned = "\n".join(
                line.rstrip("\n")
                for line in lines
                if not line.lstrip().startswith(("!", "%"))
            )
            try:
                ast.parse(cleaned)
            except SyntaxError as exc:
                self.fail(f"Lỗi cú pháp Python tại code cell #{idx + 1}: {exc}")


if __name__ == "__main__":
    unittest.main()
