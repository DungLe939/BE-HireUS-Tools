"""Unit test luồng truy xuất Skill Gap RAG, JSON hạt giống và notebook."""

from __future__ import annotations

# Các thư viện chuẩn kiểm tra cú pháp AST notebook, JSON, regex và chạy unittest.
import ast
from dataclasses import dataclass
import json
from pathlib import Path
import re
import sys
import unittest

# Đưa thư mục gốc `skill-gap-rag` vào `sys.path` để chạy discover từ gốc.
SERVICE_ROOT = Path(__file__).resolve().parent.parent
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

# Các thành phần thuần Python của `app.retriever` (không cần fastapi/qdrant).
from app.retriever import (  # noqa: E402
    # Bộ điều phối truy xuất 3 tầng cần kiểm thử hành vi.
    SkillGapRetriever,
    # Regex kiểm tra URL hợp lệ khớp DB recommended_links.
    VALID_HTTP_URL_REGEX,
    # Hàm tách feature_key thành khóa chi tiết + tiền tố nhóm.
    build_feature_key_candidates,
    # Hàm đọc mảng tài liệu từ verified_resources.json.
    load_resource_records,
    # Hàm chuẩn hóa độ dài và lọc URL nguy hiểm.
    sanitize_resource_item,
)


@dataclass
class _FakeHit:
    """Bản ghi giả lập đối tượng hit trả về từ Qdrant trong unit test."""

    # Điểm tương đồng giả lập (0.0 -> 1.0).
    score: float
    # Payload tài liệu gốc dùng kiểm tra lọc và khử trùng.
    payload: dict


class _FakeEmbedder:
    """Bộ sinh embedding giả lập, không cần tải model SentenceTransformer."""

    model_name = "fake-e5-small"
    device = "cpu"
    dimension = 3

    def __init__(self) -> None:
        # Ghi nhận các chuỗi truy vấn mà retriever đã tổng hợp để đối chiếu.
        self.queries: list[str] = []

    def embed_query(self, text: str) -> list[float]:
        """Lưu lại câu truy vấn và trả về vector hằng số 3 chiều."""
        self.queries.append(text)
        return [0.1, 0.2, 0.3]

    def embed_passages(self, texts):
        """Sinh danh sách vector giả lập khớp số lượng văn bản truyền vào."""
        return [[0.1, 0.2, 0.3] for _ in texts]


class _FakeVectorStore:
    """Kho vector giả lập ghi nhận từng lượt truy vấn theo tầng.

    Giúp xác minh thứ tự gọi Tầng 1 (`canonical_code`) -> Tầng 2
    (`feature_keys`) -> Tầng 3 (toàn cục) và tham số `score_threshold`.
    """

    def __init__(self, records: list[dict]) -> None:
        self.records = records
        # Lưu lịch sử lời gọi `search(...)` để assert bộ lọc từng tầng.
        self.calls: list[dict] = []

    def search(
        self,
        query_vector,
        limit: int,
        canonical_code: str | None = None,
        feature_keys=None,
        score_threshold: float | None = None,
    ):
        """Lọc bản ghi giả lập giống bộ lọc metadata của Qdrant."""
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
            # Mô phỏng FieldCondition(key="canonical_codes", MatchValue(...)).
            if canonical_code:
                codes = {c.upper() for c in record.get("canonical_codes", [])}
                if canonical_code.upper() not in codes:
                    continue
            # Mô phỏng FieldCondition(key="feature_keys", MatchAny(...)).
            if feature_keys:
                wanted = {k.lower() for k in feature_keys}
                keys = {k.lower() for k in record.get("feature_keys", [])}
                if not (wanted & keys):
                    continue
            matched.append(
                _FakeHit(
                    score=float(record.get("_score", 0.9)),
                    payload=record,
                )
            )
            if len(matched) >= limit:
                break
        return matched


class SkillGapRetrieverTests(unittest.TestCase):
    """Kiểm thử lọc 3 tầng, đa dạng loại, khử trùng URL và chuẩn hóa."""

    def test_prioritizes_canonical_code_then_expands_feature_and_global(
        self,
    ) -> None:
        """Kết quả khớp `canonical_code` đứng đầu rồi mở rộng tầng sau."""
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
                "url": (
                    "https://developer.mozilla.org/en-US/docs/"
                    "Learn_web_development"
                ),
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
        # Đặt strict=False để kiểm thử đủ cả luồng mở rộng 3 tầng.
        retriever = SkillGapRetriever(
            # Bộ embedding giả lập không tốn thời gian tải model.
            embedder=embedder,
            # Kho vector giả lập lưu lại lịch sử các lần lọc.
            store=store,
            # Ngưỡng điểm áp dụng cho Tầng 2 và Tầng 3.
            score_threshold=0.4,
            # Cho phép tràn từ Tầng 1 sang Tầng 2/3 khi chưa đủ limit.
            strict_canonical_match=False,
        )

        items = retriever.search(
            label="NestJS Dependency Injection",
            feature_key="skills.frameworks",
            canonical_code="fw_nestjs",
            limit=3,
        )

        # Kiểm tra đủ 3 tài liệu đúng thứ tự Tầng 1 -> Tầng 2 -> Tầng 3.
        self.assertEqual(len(items), 3)
        self.assertEqual(items[0]["url"], "https://docs.nestjs.com/")
        self.assertEqual(
            items[1]["url"],
            "https://developer.mozilla.org/en-US/docs/Learn_web_development",
        )
        self.assertEqual(items[2]["url"], "https://roadmap.sh/system-design")
        # Xác nhận Tầng 1 chuẩn hóa chữ hoa và bỏ `score_threshold`.
        self.assertEqual(store.calls[0]["canonical_code"], "FW_NESTJS")
        self.assertIsNone(store.calls[0]["score_threshold"])
        # Xác nhận Tầng 2 gồm khóa chi tiết + tiền tố `skills.` và ngưỡng 0.4.
        self.assertEqual(
            store.calls[1]["feature_keys"],
            ["skills.frameworks", "skills."],
        )
        self.assertEqual(store.calls[1]["score_threshold"], 0.4)

    def test_strict_canonical_match_stops_at_tier1_and_diversifies_types(
        self,
    ) -> None:
        """Khi strict=True: dừng ở Tầng 1 và ưu tiên đa dạng resource_type."""
        records = [
            {
                "title": "NestJS Docs 1",
                "provider_name": "NestJS",
                "url": "https://docs.nestjs.com/",
                "relevance_note": "Tài liệu chính thức.",
                "canonical_codes": ["FW_NESTJS"],
                "feature_keys": ["skills.frameworks"],
                "resource_type": "docs",
            },
            {
                "title": "NestJS Docs 2 — Testing",
                "provider_name": "NestJS",
                "url": "https://docs.nestjs.com/fundamentals/testing",
                "relevance_note": "Tài liệu kiểm thử.",
                "canonical_codes": ["FW_NESTJS"],
                "feature_keys": ["skills.frameworks"],
                "resource_type": "docs",
            },
            {
                "title": "NestJS Roadmap",
                "provider_name": "roadmap.sh",
                "url": "https://roadmap.sh/nodejs",
                "relevance_note": "Lộ trình thực hành.",
                "canonical_codes": ["FW_NESTJS"],
                "feature_keys": ["skills.frameworks"],
                "resource_type": "roadmap",
            },
            {
                "title": "Next.js Unrelated Docs",
                "provider_name": "Vercel",
                "url": "https://nextjs.org/docs",
                "relevance_note": "Công nghệ khác không được phép lọt vào.",
                "canonical_codes": ["FW_NEXTJS"],
                "feature_keys": ["skills.frameworks"],
                "resource_type": "docs",
            },
        ]

        store = _FakeVectorStore(records)
        # Bật strict=True để đảm bảo không tràn sang công nghệ khác (Next.js).
        retriever = SkillGapRetriever(
            embedder=_FakeEmbedder(),
            store=store,
            strict_canonical_match=True,
        )
        items = retriever.search(
            label="NestJS",
            feature_key="skills.frameworks",
            canonical_code="FW_NESTJS",
            limit=3,
        )

        # Chỉ giữ 3 bản ghi FW_NESTJS, chỉ gọi Tầng 1 (1 call) và đẩy
        # `roadmap` lên vị trí thứ 2 trước bản ghi `docs` thứ hai.
        self.assertEqual(len(items), 3)
        self.assertEqual(len(store.calls), 1)
        urls = [item["url"] for item in items]
        self.assertNotIn("https://nextjs.org/docs", urls)
        self.assertEqual(urls[1], "https://roadmap.sh/nodejs")

    def test_prioritizes_target_role_and_includes_enriched_metadata(
        self,
    ) -> None:
        """Ưu tiên `target_role` và trả kèm metadata làm giàu cho LLM."""
        records = [
            {
                "title": "Generic ML Docs",
                "provider_name": "OrgA",
                "url": "https://example.org/generic-ml",
                "relevance_note": "Tài liệu chung.",
                "canonical_codes": ["FOUND_ML_DL"],
                "feature_keys": ["skills.foundations"],
                "target_roles": ["SPEC_BACKEND"],
                "resource_type": "docs",
                "level": "beginner",
                "content_summary": "Overview of ML.",
            },
            {
                "title": "Dive into Deep Learning",
                "provider_name": "D2L.ai",
                "url": "https://d2l.ai/",
                "relevance_note": "Sách giáo trình ML/DL.",
                "canonical_codes": ["FOUND_ML_DL"],
                "feature_keys": ["skills.foundations"],
                "target_roles": ["SPEC_AI_ML"],
                "resource_type": "book",
                "level": "intermediate",
                "content_summary": (
                    "Chapters on CNN, RNN, Attention and Transformers."
                ),
            },
        ]

        retriever = SkillGapRetriever(
            embedder=_FakeEmbedder(),
            store=_FakeVectorStore(records),
            strict_canonical_match=True,
        )
        # Truyền target_role='SPEC_AI_ML' để d2l.ai vượt lên trước tài liệu chung.
        items = retriever.search(
            label="Machine Learning",
            feature_key="skills.foundations",
            canonical_code="FOUND_ML_DL",
            jd_quote="Xây dựng mô hình deep learning và transformer",
            target_role="SPEC_AI_ML",
            limit=2,
        )

        # Kiểm chứng thứ tự ưu tiên theo Role và các trường camelCase trả về.
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["url"], "https://d2l.ai/")
        self.assertEqual(items[0]["resourceType"], "book")
        self.assertEqual(items[0]["level"], "intermediate")
        self.assertIn("Attention", items[0]["contentSummary"])

    def test_deduplicates_urls_filters_invalid_and_truncates_lengths(
        self,
    ) -> None:
        """Khử trùng URL không phân biệt hoa/thường, lọc URL xấu, cắt dài."""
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

        # Còn đúng 1 mục hợp lệ sau khi loại `javascript:` và URL trùng.
        self.assertEqual(len(items), 1)
        self.assertEqual(len(items[0]["title"]), 300)
        self.assertEqual(len(items[0]["providerName"]), 150)
        self.assertIn("NestJS", items[0]["relevanceNote"])

    def test_feature_key_candidates_and_sanitizer(self) -> None:
        """Kiểm tra sinh tiền tố `featureKey` và từ chối URL không HTTP."""
        self.assertEqual(
            build_feature_key_candidates("languages.english"),
            ["languages.english", "languages."],
        )
        self.assertIsNone(
            sanitize_resource_item(
                {
                    "title": "Tài liệu",
                    "providerName": "X",
                    "url": "ftp://example.com",
                },
                "Python",
            )
        )


class SeedDataAndNotebookTests(unittest.TestCase):
    """Kiểm tra toàn vẹn `verified_resources.json` và `colab_runner.ipynb`."""

    def test_verified_resources_json_integrity(self) -> None:
        """Mọi bản ghi phải có id duy nhất, URL HTTP 200 và đủ mã cốt lõi."""
        data_path = SERVICE_ROOT / "data" / "verified_resources.json"
        records = load_resource_records(data_path)
        self.assertGreaterEqual(len(records), 200)

        seen_ids: set[str] = set()
        found_codes: set[str] = set()
        # Đếm số tài liệu theo từng vai trò (`SPEC_*`) để khóa cân bằng kho.
        role_counts: dict[str, int] = {}
        # Đếm số tài liệu chuyên sâu (`level == "advanced"`) toàn kho.
        advanced_count = 0
        for record in records:
            # Kiểm tra khóa định danh slug duy nhất để sinh UUIDv5 không đụng.
            rec_id = str(record.get("id") or "").strip()
            self.assertTrue(rec_id, "Mỗi bản ghi phải có trường id.")
            self.assertNotIn(
                rec_id,
                seen_ids,
                f"Trùng id trong JSON: {rec_id}",
            )
            seen_ids.add(rec_id)

            # Kiểm tra các trường bắt buộc phục vụ DB và bộ nhúng vector.
            title = str(record.get("title") or "").strip()
            provider_name = str(record.get("provider_name") or "").strip()
            relevance_note = str(record.get("relevance_note") or "").strip()
            content_summary = str(record.get("content_summary") or "").strip()
            url = str(record.get("url") or "").strip()

            self.assertTrue(title)
            self.assertTrue(provider_name)
            self.assertTrue(relevance_note)
            # Cấm tóm tắt rỗng hoặc cụt ngủn (< 40 ký tự) vì làm nhiễu vector
            # embedding và làm nghèo ngữ cảnh mục lục gửi cho LLM bên NestJS.
            self.assertGreaterEqual(
                len(content_summary),
                40,
                (
                    f"content_summary quá ngắn (<40 ký tự) tại {rec_id}: "
                    f"{content_summary!r}"
                ),
            )
            level = str(record.get("level") or "").strip().lower()
            self.assertTrue(level)
            if level == "advanced":
                advanced_count += 1
            for role in record.get("target_roles", []):
                role_key = str(role).upper()
                role_counts[role_key] = role_counts.get(role_key, 0) + 1
            self.assertTrue(str(record.get("resource_type") or "").strip())
            self.assertEqual(record.get("http_status"), 200)
            self.assertRegex(url, VALID_HTTP_URL_REGEX)

            # Chặn hồi quy dữ liệu rác: URL bảo trì, HTML/entity, ghi chú bot,
            # `¶`, stub, ký tự ẩn zero-width, comment HTML và boilerplate UI.
            text_blob = f"{title} {relevance_note} {content_summary}"
            self.assertNotIn(
                "/maintenance",
                url.lower(),
                f"URL bảo trì tại {rec_id}",
            )
            self.assertNotIn("¶", text_blob, f"Còn ký tự ¶ tại {rec_id}")
            self.assertNotIn(
                "<!--",
                content_summary,
                f"Còn comment HTML tại {rec_id}",
            )
            # Lọc BOM (`\ufeff`) và zero-width spaces tránh hỏng tách từ/regex.
            for hidden_ch in ("\u200b", "\u200c", "\u200d", "\ufeff"):
                self.assertNotIn(
                    hidden_ch,
                    text_blob,
                    f"Còn ký tự ẩn Unicode {hidden_ch!r} tại {rec_id}",
                )
            lowered_summary = content_summary.lower()
            # Cấm các câu rác tự sinh từ GitHub, Sphinx/MkDocs và `llms.txt`.
            for noisy_phrase in (
                "note for ai agents",
                "development by creating an account on github",
                "was this page helpful?",
                "main navigation",
                "filesexpand",
            ):
                self.assertNotIn(
                    noisy_phrase,
                    lowered_summary,
                    f"Còn rác '{noisy_phrase}' tại {rec_id}",
                )
            self.assertIsNone(
                re.search(
                    r"</?(?:a|br|p|div|span|intro|youwilllearn)\b[^>]*>",
                    text_blob,
                    re.IGNORECASE,
                ),
                f"Còn thẻ HTML/MDX tại {rec_id}",
            )
            self.assertIsNone(
                re.search(
                    r"&(?:nbsp|amp|lt|gt|quot|apos|#\d+);",
                    text_blob,
                    re.IGNORECASE,
                ),
                f"Còn HTML entity tại {rec_id}",
            )
            self.assertIsNone(
                re.search(
                    r"^(?:client challenge|redirecting(?:\.\.\.| to .+)?|"
                    r"documentation has moved|documentation)$",
                    content_summary,
                    re.IGNORECASE,
                ),
                f"Còn tóm tắt stub tại {rec_id}",
            )
            # Chặn hồi quy web cờ bạc/tên miền bị chiếm (như `d2l.aivivn.com`).
            self.assertIsNone(
                re.search(
                    r"\b(?:slot gacor|pg soft|maxwin|sawer138)\b",
                    text_blob,
                    re.IGNORECASE,
                ),
                f"Còn nội dung spam cờ bạc tại {rec_id}",
            )

            # Chặn hồi quy lỗi gắn nhầm mã chuẩn KB do khớp chuỗi con
            # (ví dụ `dragon` -> `DOMK_RAG`, `trust` -> `PL_RUST`).
            codes_upper = [
                str(code).upper() for code in record.get("canonical_codes", [])
            ]
            lowered_title = title.lower()
            if "DOMK_RAG" in codes_upper:
                self.assertNotIn(
                    "dragon",
                    lowered_title,
                    f"Gắn nhầm DOMK_RAG: {rec_id}",
                )
                self.assertNotIn(
                    "storage costs",
                    lowered_title,
                    f"Gắn nhầm DOMK_RAG: {rec_id}",
                )
            if "PL_RUST" in codes_upper:
                self.assertNotIn(
                    "zero trust",
                    lowered_title,
                    f"Gắn nhầm PL_RUST: {rec_id}",
                )
            if "PL_GO" in codes_upper:
                self.assertNotIn(
                    "go-live",
                    lowered_title,
                    f"Gắn nhầm PL_GO: {rec_id}",
                )

            for code in codes_upper:
                found_codes.add(code)

        # Đảm bảo kho học liệu luôn phủ đủ mã trọng tâm (cả mã mới bổ sung).
        for required_code in (
            "FW_NESTJS",
            "DB_QDRANT",
            "PL_PYTHON",
            "DOMK_RAG",
            "FW_LANGGRAPH",
            "PCERT_OSCP",
            "PCERT_CEH",
            "PCERT_CCNP",
            "DB_ORACLE",
            "DB_SNOWFLAKE",
            "CLD_OCI",
            "LCERT_CEFR_VSTEP",
            "DOMK_EMBEDDED_RTOS",
            "TOOL_DATADOG",
        ):
            self.assertIn(required_code, found_codes)

        # Khóa sàn KPI sau đợt mở rộng: tránh sụt giảm tài liệu ở 3 vai trò
        # từng rất mỏng và bảo đảm tối thiểu 70 học liệu mức `advanced`.
        self.assertGreaterEqual(role_counts.get("SPEC_UI_UX_DESIGN", 0), 20)
        self.assertGreaterEqual(role_counts.get("SPEC_NETWORK", 0), 20)
        self.assertGreaterEqual(role_counts.get("SPEC_PRODUCT_BA_PM", 0), 20)
        self.assertGreaterEqual(advanced_count, 70)

    def test_colab_notebook_syntax_valid(self) -> None:
        """Đảm bảo `colab_runner.ipynb` hợp lệ nbformat 4 và sạch cú pháp."""
        nb_path = SERVICE_ROOT / "notebooks" / "colab_runner.ipynb"
        notebook = json.loads(nb_path.read_text(encoding="utf-8"))
        self.assertEqual(notebook.get("nbformat"), 4)
        code_cells = [
            c
            for c in notebook.get("cells", [])
            if c.get("cell_type") == "code"
        ]
        self.assertGreaterEqual(len(code_cells), 5)

        # Kiểm tra từng code cell bằng `ast.parse` (bỏ qua dòng magic !/%).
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
