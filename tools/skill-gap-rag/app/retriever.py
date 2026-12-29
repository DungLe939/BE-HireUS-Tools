"""Luồng truy xuất RAG lọc mã chuẩn KB và tìm ngữ nghĩa cho Skill Gap."""

from __future__ import annotations

# Các thư viện chuẩn phục vụ đọc JSON hạt giống, kiểm tra URL và kiểu tĩnh.
# Đọc tệp dữ liệu tài liệu học tập verified_resources.json.
import json
# Nhận đường dẫn tệp dữ liệu dạng đối tượng Path.
from pathlib import Path
# Kiểm tra định dạng URL hợp lệ trước khi trả về cho NestJS lưu DB.
import re
# Kiểu tĩnh giúp tách giao diện kho vector khỏi Qdrant thật.
from typing import Any, Mapping, Protocol, Sequence

# Giao diện trừu tượng của bộ sinh vector embedding (dùng chung thật/mock).
from app.embeddings import EmbeddingProvider
# Bộ mã hóa thưa và hàm ghép tên kỹ năng với đoạn trích từ JD.
from app.sparse import SparseEncoderProtocol, build_sparse_query_text

# Regex URL khớp đúng CHECK của bảng `public.recommended_links` và phía NestJS:
# - Bắt buộc bắt đầu bằng `http://` hoặc `https://` kèm tên miền hợp lệ.
# - Hợp lệ: `https://docs.nestjs.com/`, `http://localhost:8000/docs`.
# - Bị từ chối: `javascript:alert(1)`, `ftp://example.com`, `docs.nestjs.com`.
VALID_HTTP_URL_REGEX = re.compile(
    r"^https?://[^\s/?#]+([/?#]\S*)?$",
    re.IGNORECASE,
)


class VectorStoreProtocol(Protocol):
    """Giao diện kho vector dùng trong `SkillGapRetriever` để dễ mock test."""

    def search(
        self,
        # Vector câu truy vấn cần tìm.
        query_vector: Sequence[float],
        # Số kết quả tối đa mong muốn.
        limit: int,
        # Lọc theo mã chuẩn KB (nếu có).
        canonical_code: str | None = None,
        # Lọc theo nhóm feature (nếu có).
        feature_keys: Sequence[str] | None = None,
        # Ngưỡng điểm tối thiểu (`None` nếu bỏ qua ngưỡng).
        score_threshold: float | None = None,
        # Vector BM25 của truy vấn khi bật Hybrid.
        query_sparse: Any = None,
        # Điểm sparse tối thiểu. `None` bỏ lọc theo điểm.
        sparse_score_threshold: float | None = None,
    ) -> Sequence[Any]:
        """Tìm danh sách hit phù hợp từ kho vector."""
        ...


def load_resource_records(data_path: Path) -> list[dict[str, Any]]:
    """Đọc tệp JSON chứa danh mục tài liệu học tập chính thống đã duyệt.

    Báo lỗi rõ ràng nếu thiếu tệp hoặc không phải mảng JSON để dừng sớm.
    """
    if not data_path.is_file():
        raise FileNotFoundError(
            f"Không tìm thấy tệp dữ liệu tài liệu học tập tại: {data_path}"
        )
    with data_path.open("r", encoding="utf-8") as handle:
        data = json.load(handle)
    if not isinstance(data, list):
        raise ValueError(
            "Tệp verified_resources.json phải chứa một mảng JSON."
        )
    # Chỉ giữ các phần tử dạng object/dict và sao chép nông sang dict chuẩn.
    return [dict(item) for item in data if isinstance(item, Mapping)]


def build_feature_key_candidates(feature_key: str) -> list[str]:
    """Tạo danh sách khóa feature ứng viên gồm khóa chi tiết và tiền tố nhóm.

    Ví dụ: `languages.english` -> `["languages.english", "languages."]`.
    Lý do: kho tài liệu có cả bản ghi gắn cụ thể lẫn bản ghi dùng chung cho
    cả nhóm (`languages.`, `certifications.`, `soft_skills.`).
    """
    normalized = (feature_key or "").strip().lower()
    if not normalized:
        return []
    candidates = [normalized]
    if "." in normalized:
        # Cắt lấy tiền tố trước dấu chấm đầu kèm dấu `.`.
        group_prefix = f"{normalized.split('.', 1)[0]}."
        if group_prefix not in candidates:
            candidates.append(group_prefix)
    return candidates


def build_search_query_text(
    # Nhãn mô tả kỹ năng/yêu cầu còn thiếu (ví dụ 'NestJS').
    label: str,
    # Khóa nhóm thuộc tính KB để bổ sung ngữ cảnh truy vấn.
    feature_key: str = "",
    # Mã chuẩn KB nếu có (ví dụ 'FW_NESTJS').
    canonical_code: str | None = None,
    # Trích dẫn nguyên văn yêu cầu JD giúp khớp Deep Link chuyên sâu.
    jd_quote: str | None = None,
    # Mã chuyên môn đích của JD (ví dụ 'SPEC_AI_ML').
    target_role: str | None = None,
) -> str:
    """Tổng hợp truy vấn ngữ nghĩa từ nhãn, trích dẫn JD, role và mã KB."""
    parts = [label.strip()]
    if jd_quote and jd_quote.strip():
        # Lấy tối đa 300 ký tự đầu của trích dẫn JD để tránh làm loãng vector.
        cleaned_quote = " ".join(jd_quote.split())[:300]
        if cleaned_quote.lower() != label.strip().lower():
            parts.append(cleaned_quote)
    if canonical_code and canonical_code.strip():
        parts.append(canonical_code.strip().upper())
    if target_role and target_role.strip():
        parts.append(target_role.strip().upper())
    if feature_key and feature_key.strip():
        # Đổi `.` và `_` thành khoảng trắng để tokenizer tách từ tự nhiên.
        parts.append(feature_key.strip().replace(".", " ").replace("_", " "))
    return " | ".join(p for p in parts if p)


def sanitize_resource_item(
    # Bản ghi tài liệu thô lấy từ payload Qdrant hoặc nguồn dữ liệu.
    raw: Mapping[str, Any],
    # Nhãn gốc dùng điền ghi chú mặc định nếu thiếu `relevance_note`.
    fallback_label: str,
) -> dict[str, str] | None:
    """Chuẩn hóa và kiểm tra hợp lệ một bản ghi trước khi trả về NestJS.

    Trả `None` nếu thiếu `title`, thiếu `providerName` hoặc `url` sai regex.
    Tự cắt `title <= 300` và `providerName <= 150` khớp DB PostgreSQL.
    """
    title = str(raw.get("title") or "").strip()
    # Chấp nhận cả key camelCase lẫn snake_case từ payload Qdrant.
    provider_name = str(
        raw.get("providerName") or raw.get("provider_name") or ""
    ).strip()
    url = str(raw.get("url") or "").strip()
    relevance_note = str(
        raw.get("relevanceNote") or raw.get("relevance_note") or ""
    ).strip()

    if not title or not provider_name or not VALID_HTTP_URL_REGEX.match(url):
        return None

    result: dict[str, str] = {
        "title": title[:300],
        "providerName": provider_name[:150],
        "url": url,
        # Thiếu ghi chú liên quan thì điền câu mặc định bám theo nhãn gốc.
        "relevanceNote": (
            relevance_note
            or f"Tài liệu tham khảo trực tiếp cho yêu cầu '{fallback_label}'."
        ),
    }

    # Đính kèm metadata làm giàu nếu có để LLM bên NestJS gợi ý sát mục lục.
    level = str(raw.get("level") or "").strip().lower()
    resource_type = str(
        raw.get("resourceType") or raw.get("resource_type") or ""
    ).strip().lower()
    language = str(raw.get("language") or "").strip().lower()
    content_summary = str(
        raw.get("contentSummary") or raw.get("content_summary") or ""
    ).strip()

    if level:
        result["level"] = level
    if resource_type:
        result["resourceType"] = resource_type
    if language:
        result["language"] = language
    if content_summary:
        result["contentSummary"] = content_summary[:500]

    return result


class SkillGapRetriever:
    """Bộ điều phối truy xuất 3 tầng: mã KB -> feature -> ngữ nghĩa toàn cục.

    Tách riêng khỏi FastAPI và QdrantClient để unit test nhanh bằng mock.
    """

    def __init__(
        self,
        # Bộ biến đổi chuỗi kỹ năng thành vector số (`embed_query`).
        embedder: EmbeddingProvider,
        # Kho vector Qdrant đang lưu tài liệu học tập đã nhúng.
        store: VectorStoreProtocol,
        # Ngưỡng điểm tương đồng tối thiểu [0.0, 1.0] cho Tầng 2 và Tầng 3.
        score_threshold: float = 0.55,
        # True: nếu Tầng 1 có kết quả thì dừng luôn tránh lệch công nghệ.
        strict_canonical_match: bool = True,
        # Bộ sinh vector thưa BM25 (`None` để giữ chế độ Dense-only cũ).
        sparse_encoder: SparseEncoderProtocol | None = None,
        # Ngưỡng điểm tối thiểu riêng cho nhánh Sparse ở Tầng 2–3.
        sparse_score_threshold: float | None = None,
    ) -> None:
        # Lưu các phụ thuộc để dùng lại cho mọi lượt gọi `search(...)`.
        self.embedder = embedder
        self.store = store
        self.score_threshold = score_threshold
        self.strict_canonical_match = strict_canonical_match
        # Dùng cùng bộ mã hóa và ngưỡng sparse cho các lần tìm kiếm.
        self.sparse_encoder = sparse_encoder
        self.sparse_score_threshold = sparse_score_threshold

    def search(
        self,
        # Nhãn yêu cầu còn thiếu cần tìm tài liệu (bắt buộc).
        label: str,
        # Khóa nhóm thuộc tính trong KB dùng cho Tầng 2 (tùy chọn).
        feature_key: str = "",
        # Mã chuẩn KB dùng lọc ưu tiên ở Tầng 1 (tùy chọn).
        canonical_code: str | None = None,
        # Số tài liệu tối đa cần trả về (sẽ kẹp về 1..10).
        limit: int = 3,
        # Trích dẫn JD gốc giúp tìm trúng Deep Link sát nhu cầu thực tế.
        jd_quote: str | None = None,
        # Mã chuyên môn đích (`SPEC_*`) để ưu tiên tài liệu đúng Role.
        target_role: str | None = None,
    ) -> list[dict[str, str]]:
        """Tìm tối đa `limit` tài liệu, ưu tiên mã chuẩn rồi mở rộng nghĩa.

        Luồng 3 tầng dừng sớm ngay khi gom đủ `clamped_limit` (1..10) URL:
        1. Tầng 1 (`canonical_code`): bỏ `score_threshold` để giữ tài liệu KB.
        2. Tầng 2 (`feature_keys`): cùng nhóm thuộc tính, áp ngưỡng điểm.
        3. Tầng 3 (toàn cục): tìm ngữ nghĩa toàn collection cho kỹ năng mới.
        """
        # Kẹp `limit` trong đoạn 1..10 đồng bộ với Pydantic và NestJS.
        clamped_limit = max(1, min(int(limit), 10))
        cleaned_label = (label or "").strip()
        if not cleaned_label:
            return []

        # Tổng hợp nhãn, trích dẫn JD, vai trò, feature_key và canonical_code.
        query_text = build_search_query_text(
            # Nhãn kỹ năng đã cắt khoảng trắng hai đầu.
            label=cleaned_label,
            # Khóa nhóm thuộc tính (ví dụ 'skills.frameworks').
            feature_key=feature_key,
            # Mã chuẩn KB (ví dụ 'FW_NESTJS') nếu có.
            canonical_code=canonical_code,
            # Trích dẫn JD để hướng vector search vào đúng Deep Link.
            jd_quote=jd_quote,
            # Mã Role mục tiêu để đẩy ngữ cảnh chuyên môn vào truy vấn.
            target_role=target_role,
        )
        # Tính vector truy vấn đúng 1 lần rồi tái sử dụng cho cả 3 tầng.
        query_vector = self.embedder.embed_query(query_text)

        # Mã hóa truy vấn BM25 một lần rồi dùng lại cho cả ba tầng.
        query_sparse: Any = None
        if self.sparse_encoder is not None:
            # Ví dụ: ghép `NestJS` với đoạn JD, bỏ mã nội bộ như `FW_NESTJS`
            # để BM25 chỉ chấm theo từ xuất hiện trong học liệu.
            sparse_query_text = build_sparse_query_text(
                label=cleaned_label,
                jd_quote=jd_quote,
            )
            query_sparse = self.sparse_encoder.encode_query(sparse_query_text)

        def _search_store(
            # Số kết quả tối đa yêu cầu kho vector trả về.
            search_limit: int,
            # Mã chuẩn KB lọc ở Tầng 1 (`None` ở Tầng 2–3).
            store_canonical_code: str | None = None,
            # Danh sách khóa feature lọc ở Tầng 2 (`None` ở Tầng 1 và 3).
            store_feature_keys: Sequence[str] | None = None,
            # Ngưỡng COSINE áp dụng cho nhánh Dense (`None` ở Tầng 1).
            store_score_threshold: float | None = None,
            # Ngưỡng BM25 áp dụng cho nhánh Sparse (`None` ở Tầng 1).
            store_sparse_threshold: float | None = None,
        ) -> Sequence[Any]:
            """Gửi truy vấn và bộ lọc của từng tầng xuống kho vector.

            Tầng 1 lọc theo mã chuẩn. Tầng 2 lọc theo nhóm kỹ năng.
            Tầng 3 tìm trên toàn bộ kho.
            """
            # Ba tham số chung cho mọi tầng: vector dense, số kết quả
            # và ngưỡng điểm dense (có thể là `None` ở tầng 1).
            search_kwargs: dict[str, Any] = {
                "query_vector": query_vector,
                "limit": search_limit,
                "score_threshold": store_score_threshold,
            }

            # Chỉ gửi bộ lọc khi tầng hiện tại yêu cầu.
            if store_canonical_code is not None:
                search_kwargs["canonical_code"] = store_canonical_code
            if store_feature_keys is not None:
                search_kwargs["feature_keys"] = store_feature_keys

            # Kho dense cũ không nhận hai tham số sparse.
            if self.sparse_encoder is not None:
                search_kwargs["query_sparse"] = query_sparse
                search_kwargs["sparse_score_threshold"] = (
                    store_sparse_threshold
                )

            return self.store.search(**search_kwargs)

        # Kết quả cuối giữ thứ tự ưu tiên từ Tầng 1 -> Tầng 2 -> Tầng 3.
        collected: list[dict[str, str]] = []
        # Tập URL chữ thường khử trùng giữa các tầng (bỏ qua hoa/thường).
        seen_urls: set[str] = set()

        def _append_hits(hits: Sequence[Any]) -> None:
            """Lọc hợp lệ, khử trùng URL và nối vào `collected` tới limit."""
            for hit in hits:
                # Hỗ trợ cả đối tượng `.payload` (Qdrant) lẫn dict thuần mock.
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

        normalized_role = (target_role or "").strip().upper()

        def _prioritize_diverse_hits(hits: Sequence[Any]) -> list[Any]:
            """Ưu tiên tài liệu khớp `target_role`, phối đa dạng loại.

            Trong nhóm khớp Role rồi nhóm còn lại, lượt 1 lấy mỗi loại
            (`book`, `course`, `certification`, `practice`, `docs`, `roadmap`,
            `guide`) một mục điểm cao nhất trước khi lấy tiếp mục cùng loại.
            """
            def _extract_payload(hit: Any) -> Mapping[str, Any]:
                payload = getattr(hit, "payload", None)
                if payload is None and isinstance(hit, Mapping):
                    payload = hit.get("payload", hit)
                return payload if isinstance(payload, Mapping) else {}

            def _diversify(bucket: Sequence[Any]) -> list[Any]:
                first_per_type: list[Any] = []
                remaining: list[Any] = []
                seen_types: set[str] = set()
                for hit in bucket:
                    payload = _extract_payload(hit)
                    raw_type = payload.get("resource_type") or "docs"
                    rtype = str(raw_type).strip().lower()
                    if rtype not in seen_types:
                        seen_types.add(rtype)
                        first_per_type.append(hit)
                    else:
                        remaining.append(hit)
                return first_per_type + remaining

            if not normalized_role:
                return _diversify(hits)

            role_matched: list[Any] = []
            other_hits: list[Any] = []
            for hit in hits:
                payload = _extract_payload(hit)
                roles = {
                    str(r).strip().upper()
                    for r in (payload.get("target_roles") or [])
                    if str(r).strip()
                }
                if normalized_role in roles:
                    role_matched.append(hit)
                else:
                    other_hits.append(hit)

            return _diversify(role_matched) + _diversify(other_hits)

        # Tầng 1: Lấy tối đa gấp ba số kết quả để còn chọn theo vai trò
        # và loại tài liệu. Giữ mọi tài liệu khớp mã, dù điểm thấp.
        normalized_code = (canonical_code or "").strip().upper()
        if normalized_code:
            tier1_hits = _search_store(
                search_limit=clamped_limit * 3,
                store_canonical_code=normalized_code,
                store_score_threshold=None,
                store_sparse_threshold=None,
            )
            _append_hits(_prioritize_diverse_hits(tier1_hits))

        # Khi `strict_canonical_match=True` và Tầng 1 đã có ít nhất 1 mục,
        # dừng ngay thay vì tràn Tầng 2/3 tránh gợi ý lệch công nghệ.
        if self.strict_canonical_match and normalized_code and collected:
            return collected[:clamped_limit]

        # Tầng 2: Mở rộng cùng `feature_key` hoặc tiền tố nhóm (lấy dư 2x để
        # bù các mục trùng URL với Tầng 1 bị khử bớt).
        feature_candidates = build_feature_key_candidates(feature_key)
        if len(collected) < clamped_limit and feature_candidates:
            tier2_hits = _search_store(
                # Lấy dư gấp đôi để bù URL trùng. Áp cả hai ngưỡng điểm
                # khi mở rộng từ mã chuẩn sang nhóm kỹ năng.
                search_limit=clamped_limit * 2,
                store_feature_keys=feature_candidates,
                store_score_threshold=self.score_threshold,
                store_sparse_threshold=self.sparse_score_threshold,
            )
            _append_hits(_prioritize_diverse_hits(tier2_hits))

        # Tầng 3: Nếu vẫn thiếu, tìm ngữ nghĩa toàn collection.
        if len(collected) < clamped_limit:
            tier3_hits = _search_store(
                # Bù URL đã lấy ở hai tầng trước. Giữ ngưỡng của cả hai kênh
                # vì lúc này đã bỏ lọc theo nhóm kỹ năng.
                search_limit=clamped_limit * 2,
                store_score_threshold=self.score_threshold,
                store_sparse_threshold=self.sparse_score_threshold,
            )
            _append_hits(_prioritize_diverse_hits(tier3_hits))

        return collected[:clamped_limit]
