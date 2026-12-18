"""Luồng truy xuất RAG kết hợp lọc mã chuẩn KB và tìm kiếm ngữ nghĩa cho Skill Gap."""

from __future__ import annotations

# Các thư viện chuẩn phục vụ đọc JSON hạt giống, kiểm tra URL bằng regex và khai báo kiểu
import json
from pathlib import Path
import re
from typing import Any, Mapping, Protocol, Sequence

# Giao diện trừu tượng của bộ sinh vector embedding (dùng chung cho cả model thật và fake embedder trong test)
from app.embeddings import EmbeddingProvider

# Biểu thức kiểm tra URL khớp đúng ràng buộc CHECK của bảng `public.recommended_links`
# và `VALID_HTTP_URL_REGEX` bên phía NestJS (`learning-resource.provider.ts`):
# - Bắt buộc bắt đầu bằng `http://` hoặc `https://`, theo sau bởi tên miền không chứa khoảng trắng/`/`/`?`/`#`.
# - Ví dụ hợp lệ: `https://docs.nestjs.com/`, `http://localhost:8000/docs`.
# - Ví dụ bị từ chối: `javascript:alert(1)`, `ftp://example.com`, `docs.nestjs.com` (thiếu scheme).
VALID_HTTP_URL_REGEX = re.compile(r"^https?://[^\s/?#]+([/?#]\S*)?$", re.IGNORECASE)


class VectorStoreProtocol(Protocol):
    """Giao diện kho vector dùng trong `SkillGapRetriever` (cho phép mock trong unit test)."""

    def search(
        self,
        query_vector: Sequence[float],
        limit: int,
        canonical_code: str | None = None,
        feature_keys: Sequence[str] | None = None,
        score_threshold: float | None = None,
    ) -> Sequence[Any]:
        """Tìm danh sách hit phù hợp từ kho vector."""
        ...


def load_resource_records(data_path: Path) -> list[dict[str, Any]]:
    """Đọc tệp JSON chứa danh mục tài liệu học tập chính thống đã kiểm duyệt.

    Báo lỗi rõ ràng nếu tệp không tồn tại hoặc không phải mảng JSON để dừng sớm lúc ingest/startup.
    """
    if not data_path.is_file():
        raise FileNotFoundError(
            f"Không tìm thấy tệp dữ liệu tài liệu học tập tại: {data_path}"
        )
    with data_path.open("r", encoding="utf-8") as handle:
        data = json.load(handle)
    if not isinstance(data, list):
        raise ValueError("Tệp verified_resources.json phải chứa một mảng JSON.")
    # Chỉ giữ các phần tử dạng object/dict và sao chép nông thành dict chuẩn Python.
    return [dict(item) for item in data if isinstance(item, Mapping)]


def build_feature_key_candidates(feature_key: str) -> list[str]:
    """Tạo danh sách khóa feature ứng viên gồm khóa chi tiết và tiền tố nhóm cấp 1.

    Ví dụ: với `feature_key = "languages.english"`, hàm trả về `["languages.english", "languages."]`.
    Lý do: kho tài liệu có cả bản ghi gắn cụ thể theo feature lẫn bản ghi dùng chung cho cả nhóm
    (như `languages.`, `certifications.`, `soft_skills.`). Khi tìm Tầng 2 cần khớp được cả hai.
    """
    normalized = (feature_key or "").strip().lower()
    if not normalized:
        return []
    candidates = [normalized]
    if "." in normalized:
        # Cắt lấy phần tiền tố trước dấu chấm đầu tiên kèm dấu `.` (ví dụ `'skills.frameworks'` -> `'skills.'`).
        group_prefix = f"{normalized.split('.', 1)[0]}."
        if group_prefix not in candidates:
            candidates.append(group_prefix)
    return candidates


def build_search_query_text(
    label: str,
    feature_key: str = "",
    canonical_code: str | None = None,
) -> str:
    """Tổng hợp câu truy vấn ngữ nghĩa từ nhãn yêu cầu, mã chuẩn KB và nhóm thuộc tính.

    Ví dụ: `label='NestJS'`, `canonical_code='FW_NESTJS'`, `feature_key='skills.frameworks'`
    -> `'NestJS | FW_NESTJS | skills frameworks'`, giúp embedding hiểu cả ngữ cảnh nhóm kỹ năng.
    """
    parts = [label.strip()]
    if canonical_code and canonical_code.strip():
        parts.append(canonical_code.strip().upper())
    if feature_key and feature_key.strip():
        # Thay `.` và `_` bằng khoảng trắng để tokenizer tách từ tự nhiên hơn.
        parts.append(feature_key.strip().replace(".", " ").replace("_", " "))
    return " | ".join(p for p in parts if p)


def sanitize_resource_item(
    raw: Mapping[str, Any],
    fallback_label: str,
) -> dict[str, str] | None:
    """Chuẩn hóa và kiểm tra điều kiện hợp lệ của một bản ghi tài liệu trước khi trả về NestJS.

    Trả về `None` nếu thiếu `title`, thiếu `providerName` hoặc `url` không vượt qua `VALID_HTTP_URL_REGEX`.
    Tự động cắt `title` tối đa 300 ký tự và `providerName` tối đa 150 ký tự để khớp DB PostgreSQL.
    """
    title = str(raw.get("title") or "").strip()
    # Chấp nhận cả key camelCase lẫn snake_case từ payload Qdrant hoặc nguồn dữ liệu khác.
    provider_name = str(
        raw.get("providerName") or raw.get("provider_name") or ""
    ).strip()
    url = str(raw.get("url") or "").strip()
    relevance_note = str(
        raw.get("relevanceNote") or raw.get("relevance_note") or ""
    ).strip()

    if not title or not provider_name or not VALID_HTTP_URL_REGEX.match(url):
        return None

    return {
        "title": title[:300],
        "providerName": provider_name[:150],
        "url": url,
        # Nếu bản ghi thiếu ghi chú liên quan, điền câu mặc định bám theo nhãn yêu cầu của người dùng.
        "relevanceNote": (
            relevance_note
            or f"Tài liệu tham khảo trực tiếp cho yêu cầu '{fallback_label}'."
        ),
    }


class SkillGapRetriever:
    """Bộ điều phối truy xuất tài liệu học tập 3 tầng: mã chuẩn KB -> nhóm feature -> ngữ nghĩa toàn cục.

    Tách riêng khỏi FastAPI và QdrantClient cụ thể để kiểm thử đơn vị nhanh bằng fake embedder/store.
    """

    def __init__(
        self,
        embedder: EmbeddingProvider,
        store: VectorStoreProtocol,
        score_threshold: float = 0.35,
    ) -> None:
        self.embedder = embedder
        self.store = store
        self.score_threshold = score_threshold

    def search(
        self,
        label: str,
        feature_key: str = "",
        canonical_code: str | None = None,
        limit: int = 3,
    ) -> list[dict[str, str]]:
        """Tìm tối đa `limit` tài liệu hợp lệ, ưu tiên khớp mã chuẩn rồi mới mở rộng ngữ nghĩa.

        Luồng tìm kiếm gồm 3 tầng dừng sớm ngay khi gom đủ `clamped_limit` (1..10) mục khác URL:
        1. Tầng 1 (`canonical_code`): không đặt `score_threshold` để luôn giữ tài liệu chuẩn khớp đúng mã KB.
        2. Tầng 2 (`feature_keys`): mở rộng cùng nhóm thuộc tính, áp `self.score_threshold` tránh lạc đề.
        3. Tầng 3 (toàn cục): tìm ngữ nghĩa toàn collection cho kỹ năng mới chưa nằm trong KB.
        """
        # Kẹp `limit` trong đoạn 1..10 đồng bộ với Pydantic schema và phía NestJS.
        clamped_limit = max(1, min(int(limit), 10))
        cleaned_label = (label or "").strip()
        if not cleaned_label:
            return []

        query_text = build_search_query_text(
            label=cleaned_label,
            feature_key=feature_key,
            canonical_code=canonical_code,
        )
        # Chỉ tính vector truy vấn một lần duy nhất rồi tái sử dụng cho cả 3 tầng tìm kiếm.
        query_vector = self.embedder.embed_query(query_text)

        # Danh sách kết quả cuối giữ nguyên thứ tự ưu tiên từ Tầng 1 -> Tầng 2 -> Tầng 3.
        collected: list[dict[str, str]] = []
        # Tập URL đã chuẩn hóa chữ thường để khử trùng giữa các tầng (ví dụ HTTPS://DOCS.NESTJS.COM/ trùng https://docs.nestjs.com/).
        seen_urls: set[str] = set()

        def _append_hits(hits: Sequence[Any]) -> None:
            """Lọc hợp lệ, khử trùng URL và nối thêm vào `collected` cho tới khi đủ `clamped_limit`."""
            for hit in hits:
                # Hỗ trợ cả đối tượng có thuộc tính `.payload` (Qdrant hit) lẫn dict thuần trong test/mock.
                payload = getattr(hit, "payload", None)
                if payload is None and isinstance(hit, Mapping):
                    payload = hit.get("payload", hit)
                if not isinstance(payload, Mapping):
                    continue
                item = sanitize_resource_item(payload, cleaned_label)
                if item is None:
                    continue
                url_key = item["url"].lower()
                if url_key in seen_urls:
                    continue
                seen_urls.add(url_key)
                collected.append(item)
                if len(collected) >= clamped_limit:
                    break

        # Tầng 1: Lọc chính xác theo `canonical_code` (nếu có).
        # Không áp ngưỡng `score_threshold` ở tầng này vì đã có bộ lọc mã chuẩn đảm bảo đúng chủ đề,
        # tránh trường hợp nhãn JD quá ngắn khiến điểm COSINE thấp hơn ngưỡng mà bỏ sót tài liệu chuẩn.
        normalized_code = (canonical_code or "").strip().upper()
        if normalized_code:
            tier1_hits = self.store.search(
                query_vector=query_vector,
                limit=clamped_limit,
                canonical_code=normalized_code,
                score_threshold=None,
            )
            _append_hits(tier1_hits)

        # Tầng 2: Nếu Tầng 1 chưa đủ `clamped_limit`, mở rộng sang các tài liệu cùng `feature_key` hoặc tiền tố nhóm.
        # Lấy `limit = clamped_limit * 2` để dự phòng trường hợp có bản ghi trùng URL với Tầng 1 bị loại bớt.
        feature_candidates = build_feature_key_candidates(feature_key)
        if len(collected) < clamped_limit and feature_candidates:
            tier2_hits = self.store.search(
                query_vector=query_vector,
                limit=clamped_limit * 2,
                feature_keys=feature_candidates,
                score_threshold=self.score_threshold,
            )
            _append_hits(tier2_hits)

        # Tầng 3: Nếu vẫn thiếu, tìm ngữ nghĩa trên toàn bộ collection (hữu ích cho kỹ năng mới ngoài KB).
        if len(collected) < clamped_limit:
            tier3_hits = self.store.search(
                query_vector=query_vector,
                limit=clamped_limit * 2,
                score_threshold=self.score_threshold,
            )
            _append_hits(tier3_hits)

        return collected[:clamped_limit]
