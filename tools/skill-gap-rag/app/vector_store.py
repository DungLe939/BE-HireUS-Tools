"""Kho vector Qdrant hỗ trợ chế độ memory, local (đĩa/Drive) và cloud."""

from __future__ import annotations

# Các thư viện chuẩn cho kiểu dữ liệu trả về và sinh UUIDv5 tất định.
# Decorator tự sinh class bất biến lưu điểm số và payload trả về.
from dataclasses import dataclass
# Kiểu dữ liệu tĩnh dùng cho tham số và kết quả.
from typing import Any, Mapping, Sequence
# Sinh UUIDv5 cố định từ slug để tránh tạo bản sao khi nạp lại dữ liệu.
import uuid


@dataclass(frozen=True)
class StoredResourceHit:
    """Một kết quả tìm kiếm vector Qdrant (điểm tương đồng và payload)."""

    # Điểm tương đồng COSINE (0.0 -> 1.0); càng cao càng sát ngữ nghĩa.
    score: float
    # Siêu dữ liệu gốc của tài liệu (title, provider_name, url...).
    payload: dict[str, Any]


def deterministic_point_id(record_id: str) -> str:
    """Sinh UUIDv5 cố định từ slug để thao tác upsert luôn idempotent.

    Không dùng `uuid.uuid4()` ngẫu nhiên vì mỗi lần chạy lại `ingest.py` sẽ
    tạo ID mới làm trùng lặp collection. Ví dụ: `'fw-nestjs-official-docs'`
    luôn cho đúng một UUID duy nhất.
    """
    return str(
        uuid.uuid5(
            # Không gian tên chuẩn RFC dùng để băm chuỗi thành UUIDv5 ổn định.
            uuid.NAMESPACE_URL,
            # Ghép prefix riêng của HireUS tránh đụng với hệ thống khác.
            f"hireus-skill-gap:{record_id}",
        )
    )


class QdrantResourceStore:
    """Quản lý collection và truy vấn vector có lọc metadata trên Qdrant.

    Trì hoãn tạo `QdrantClient` tới lúc dùng thật (lazy-init) để việc import
    module không mở kết nối mạng hoặc tạo file lock ngoài ý muốn.
    """

    def __init__(
        self,
        # Tên collection (tương tự bảng trong SQL) chứa vector tài liệu.
        collection_name: str,
        # Chế độ kết nối: 'memory' (RAM), 'local' (đĩa) hoặc 'cloud'.
        mode: str = "memory",
        # Đường dẫn thư mục lưu file dữ liệu khi `mode='local'`.
        path: str = "./qdrant_storage",
        # URL cụm Qdrant Cloud khi `mode='cloud'`.
        url: str = "",
        # Khóa API truy cập Qdrant Cloud khi `mode='cloud'`.
        api_key: str = "",
    ) -> None:
        self.collection_name = collection_name
        self.mode = mode
        self.path = path
        self.url = url
        self.api_key = api_key
        # Thực thể `QdrantClient` dùng chung; giữ `None` trước lần dùng đầu.
        self._client: Any = None

    def _get_client(self) -> Any:
        """Khởi tạo lazy QdrantClient theo chế độ (`cloud`/`local`/`memory`)."""
        if self._client is not None:
            return self._client

        from qdrant_client import QdrantClient

        if self.mode == "cloud":
            # Chế độ cloud bắt buộc có URL cụm; thiếu sẽ báo lỗi sớm rõ ràng.
            if not self.url:
                raise ValueError(
                    "Chế độ QDRANT_MODE=cloud yêu cầu cấu hình biến QDRANT_URL."
                )
            # Tạo kết nối HTTPS tới cụm Qdrant Cloud từ xa.
            self._client = QdrantClient(
                # Địa chỉ cụm Qdrant Cloud.
                url=self.url,
                # Khóa API; truyền `None` nếu rỗng để bỏ qua header auth.
                api_key=self.api_key or None,
                # Chờ tối đa 30 giây vì gọi từ Colab ra Cloud có thể trễ.
                timeout=30.0,
            )
        elif self.mode == "local":
            # Chế độ lưu đĩa (SQLite/mmap) giữ index bền vững trên ổ/Drive.
            self._client = QdrantClient(
                # Thư mục đĩa nơi Qdrant tự tạo và quản lý chỉ mục cục bộ.
                path=self.path,
            )
        else:
            # Mặc định 'memory': chạy trong RAM, nhanh và sạch trên Colab.
            self._client = QdrantClient(
                # Từ khóa đặc biệt báo Qdrant lưu hoàn toàn trong RAM.
                location=":memory:",
            )

        return self._client

    def close(self) -> None:
        """Đóng kết nối QdrantClient khi tắt ứng dụng.

        Quan trọng với `mode='local'` để nhả file lock SQLite trên thư mục.
        """
        if self._client is not None and hasattr(self._client, "close"):
            try:
                self._client.close()
            except Exception:
                # Không để lỗi lúc đóng kết nối che lấp lỗi chính khi tắt.
                pass
            self._client = None

    def count_points(self) -> int:
        """Đếm số vector hiện có trong collection (0 nếu chưa tồn tại)."""
        client = self._get_client()
        if not client.collection_exists(self.collection_name):
            return 0
        # Gửi lệnh đếm để biết collection có đang rỗng lúc startup không.
        result = client.count(
            # Tên collection cần đếm.
            collection_name=self.collection_name,
            # Yêu cầu đếm chính xác 100% thay vì ước lượng nhanh.
            exact=True,
        )
        return int(getattr(result, "count", 0))

    def ensure_collection(self, vector_size: int) -> None:
        """Tạo collection COSINE nếu chưa có và khai báo payload index."""
        from qdrant_client import models

        client = self._get_client()
        if not client.collection_exists(self.collection_name):
            # Tạo collection độ đo COSINE khớp vector chuẩn hóa L2.
            client.create_collection(
                # Tên collection sẽ tạo mới.
                collection_name=self.collection_name,
                vectors_config=models.VectorParams(
                    # Số chiều mỗi vector (vd 384 với e5-small, 1024 bge-m3).
                    size=vector_size,
                    # Dùng góc COSINE đo độ tương đồng ngữ nghĩa.
                    distance=models.Distance.COSINE,
                ),
            )

        # Qdrant Cloud bắt buộc khai báo payload index trước khi lọc bằng
        # `FieldCondition`; chế độ `memory`/`local` không yêu cầu.
        if self.mode == "cloud":
            for field_name in ("canonical_codes", "feature_keys"):
                try:
                    client.create_payload_index(
                        # Tên collection trên cloud cần gắn chỉ mục phụ.
                        collection_name=self.collection_name,
                        # Tên trường trong payload dùng để lọc chính xác.
                        field_name=field_name,
                        # Kiểu KEYWORD để so khớp chuỗi nguyên vẹn.
                        field_schema=models.PayloadSchemaType.KEYWORD,
                    )
                except Exception:
                    # Bỏ qua nếu index đã tồn tại từ lần chạy trước.
                    pass

    def upsert_resources(
        self,
        # Danh sách bản ghi tài liệu đọc từ JSON.
        records: Sequence[Mapping[str, Any]],
        # Danh sách vector embedding tương ứng từng bản ghi.
        vectors: Sequence[Sequence[float]],
    ) -> int:
        """Nạp hoặc cập nhật danh sách tài liệu kèm vector vào Qdrant.

        Giả định `vectors[i]` là embedding tương ứng với `records[i]`.
        """
        from qdrant_client import models

        if len(records) != len(vectors):
            raise ValueError("Số lượng bản ghi và số lượng vector không khớp.")
        if not records:
            return 0

        # Đảm bảo collection tồn tại đúng số chiều vector hiện tại.
        self.ensure_collection(len(vectors[0]))
        points = []
        for record, vector in zip(records, vectors):
            # Ưu tiên `id` slug làm khóa UUIDv5; fallback sang `url` nếu thiếu.
            slug = str(record.get("id") or record.get("url") or "").strip()
            point_id = deterministic_point_id(slug)
            # Chuẩn hóa hoa cho `canonical_codes`, thường cho `feature_keys`
            # để bộ lọc `MatchValue`/`MatchAny` khớp không lệ thuộc hoa/thường.
            payload = {
                "id": slug,
                "title": str(record.get("title") or "").strip(),
                "provider_name": str(
                    record.get("provider_name")
                    or record.get("providerName")
                    or ""
                ).strip(),
                "url": str(record.get("url") or "").strip(),
                "relevance_note": str(
                    record.get("relevance_note")
                    or record.get("relevanceNote")
                    or ""
                ).strip(),
                "canonical_codes": [
                    str(c).strip().upper()
                    for c in (record.get("canonical_codes") or [])
                    if str(c).strip()
                ],
                "feature_keys": [
                    str(k).strip().lower()
                    for k in (record.get("feature_keys") or [])
                    if str(k).strip()
                ],
                "target_roles": [
                    str(r).strip().upper()
                    for r in (record.get("target_roles") or [])
                    if str(r).strip()
                ],
                "keywords": [
                    str(kw).strip()
                    for kw in (record.get("keywords") or [])
                    if str(kw).strip()
                ],
                # Lưu thêm metadata phân loại và tóm tắt thật phục vụ đa dạng.
                "level": str(record.get("level") or "all").strip().lower(),
                "resource_type": str(
                    record.get("resource_type") or "docs"
                ).strip().lower(),
                "language": str(
                    record.get("language") or "en"
                ).strip().lower(),
                "source_origin": str(
                    record.get("source_origin") or "curated_official"
                ).strip().lower(),
                "content_summary": str(
                    record.get("content_summary") or ""
                ).strip(),
                "verified_at": str(record.get("verified_at") or "").strip(),
            }
            # Đóng gói mỗi tài liệu thành `PointStruct` gồm ID, vector, payload.
            points.append(
                models.PointStruct(
                    # UUIDv5 cố định để lần nạp sau ghi đè thay vì nhân đôi.
                    id=point_id,
                    # Vector embedding (ép list float thuần Python).
                    vector=list(vector),
                    # Thông tin tài liệu trả về NestJS khi tìm thấy.
                    payload=payload,
                )
            )

        client = self._get_client()
        # Ghi hàng loạt (`upsert` = cập nhật nếu trùng ID, chèn nếu mới).
        client.upsert(
            # Tên collection đích.
            collection_name=self.collection_name,
            # Danh sách PointStruct cần lưu.
            points=points,
            # Chờ Qdrant ghi xong để truy vấn ngay sau đó thấy dữ liệu mới.
            wait=True,
        )
        return len(points)

    def search(
        self,
        # Vector câu truy vấn kỹ năng cần tìm tài liệu.
        query_vector: Sequence[float],
        # Số kết quả tối đa muốn Qdrant trả về.
        limit: int,
        # Nếu có, chỉ giữ bản ghi chứa đúng mã chuẩn KB này.
        canonical_code: str | None = None,
        # Nếu có, chỉ giữ bản ghi thuộc 1 trong các nhóm feature này.
        feature_keys: Sequence[str] | None = None,
        # Ngưỡng điểm COSINE tối thiểu; `None` là không lọc điểm.
        score_threshold: float | None = None,
    ) -> list[StoredResourceHit]:
        """Tìm vector gần nhất, hỗ trợ lọc `canonical_code`/`feature_keys`."""
        from qdrant_client import models

        client = self._get_client()
        # Nếu chưa tạo collection thì trả rỗng thay vì để Qdrant ném 404.
        if not client.collection_exists(self.collection_name):
            return []

        # Gom các điều kiện lọc metadata vào mệnh đề `must` (AND).
        conditions: list[Any] = []
        if canonical_code:
            # Dùng `MatchValue` vì `canonical_codes` là mảng chuỗi.
            conditions.append(
                models.FieldCondition(
                    # Trường mảng mã chuẩn trong payload Qdrant.
                    key="canonical_codes",
                    # Khớp chính xác mã viết hoa (ví dụ 'FW_NESTJS').
                    match=models.MatchValue(
                        value=canonical_code.strip().upper()
                    ),
                )
            )
        if feature_keys:
            normalized_keys = [
                k.strip().lower() for k in feature_keys if k and k.strip()
            ]
            if normalized_keys:
                # Dùng `MatchAny` khớp khóa chi tiết hoặc tiền tố nhóm.
                conditions.append(
                    models.FieldCondition(
                        # Trường mảng nhóm thuộc tính trong payload Qdrant.
                        key="feature_keys",
                        # Chỉ cần chứa ít nhất 1 khóa trong danh sách.
                        match=models.MatchAny(any=normalized_keys),
                    )
                )

        query_filter = models.Filter(must=conditions) if conditions else None

        # Tương thích cả `qdrant-client >= 1.10` (`query_points`) lẫn bản cũ
        # (`search`), vì Google Colab có thể cài sẵn phiên bản khác nhau.
        if hasattr(client, "query_points"):
            response = client.query_points(
                # Tên collection cần tìm kiếm.
                collection_name=self.collection_name,
                # Vector câu truy vấn cần so khớp.
                query=list(query_vector),
                # Bộ lọc metadata (`None` nếu tìm toàn kho ở Tầng 3).
                query_filter=query_filter,
                # Số kết quả tối đa lấy về.
                limit=limit,
                # Ngưỡng độ tương đồng tối thiểu.
                score_threshold=score_threshold,
                # Trả kèm đầy đủ payload (`title`, `url`, `provider_name`...).
                with_payload=True,
            )
            raw_points = getattr(response, "points", []) or []
        else:
            raw_points = client.search(
                # Tên collection cần tìm kiếm.
                collection_name=self.collection_name,
                # Vector câu truy vấn (API cũ đặt tên `query_vector`).
                query_vector=list(query_vector),
                # Bộ lọc metadata tương ứng.
                query_filter=query_filter,
                # Số kết quả tối đa lấy về.
                limit=limit,
                # Ngưỡng điểm COSINE tối thiểu.
                score_threshold=score_threshold,
                # Trả kèm đầy đủ payload tài liệu.
                with_payload=True,
            )

        hits: list[StoredResourceHit] = []
        for point in raw_points:
            payload = dict(getattr(point, "payload", None) or {})
            score = float(getattr(point, "score", 0.0) or 0.0)
            hits.append(
                StoredResourceHit(
                    # Điểm tương đồng COSINE do Qdrant chấm.
                    score=score,
                    # Siêu dữ liệu tài liệu trả về retriever kiểm tra.
                    payload=payload,
                )
            )
        return hits
