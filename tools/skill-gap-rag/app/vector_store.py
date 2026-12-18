"""Kho lưu trữ vector Qdrant hỗ trợ chế độ memory, local (đĩa/Drive) và cloud."""

from __future__ import annotations

# Các thư viện chuẩn phục vụ định nghĩa kiểu dữ liệu trả về và sinh UUIDv5 tất định
from dataclasses import dataclass
from typing import Any, Mapping, Sequence
import uuid


@dataclass(frozen=True)
class StoredResourceHit:
    """Một kết quả trả về từ tìm kiếm vector trong Qdrant (kèm điểm tương đồng và payload)."""

    # Điểm tương đồng COSINE (0.0 -> 1.0); điểm càng cao thì càng sát ngữ nghĩa truy vấn.
    score: float
    # Toàn bộ siêu dữ liệu gốc của tài liệu (title, provider_name, url, canonical_codes...).
    payload: dict[str, Any]


def deterministic_point_id(record_id: str) -> str:
    """Sinh UUIDv5 cố định từ slug bản ghi để thao tác upsert luôn idempotent.

    Không dùng `uuid.uuid4()` ngẫu nhiên vì mỗi lần chạy lại `scripts/ingest.py` sẽ sinh ID mới
    làm phình collection với các bản sao trùng lặp; UUIDv5 bảo đảm cùng `record_id` luôn ghi đè
    đúng một point duy nhất trong Qdrant. Ví dụ: `'fw-nestjs-official-docs'` luôn cho cùng một UUID.
    """
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"hireus-skill-gap:{record_id}"))


class QdrantResourceStore:
    """Quản lý collection và truy vấn vector có lọc metadata trên Qdrant.

    Lớp trì hoãn khởi tạo `QdrantClient` tới lúc sử dụng thực tế (lazy-init) để việc import
    module không mở kết nối mạng hoặc tạo file lock trên đĩa ngoài ý muốn.
    """

    def __init__(
        self,
        collection_name: str,
        mode: str = "memory",
        path: str = "./qdrant_storage",
        url: str = "",
        api_key: str = "",
    ) -> None:
        self.collection_name = collection_name
        self.mode = mode
        self.path = path
        self.url = url
        self.api_key = api_key
        # Lưu thực thể `QdrantClient` dùng chung trong suốt vòng đời store; giữ `None` trước khi gọi lần đầu.
        self._client: Any = None

    def _get_client(self) -> Any:
        """Khởi tạo lazy QdrantClient theo chế độ cấu hình (`cloud`, `local` hoặc `memory`)."""
        if self._client is not None:
            return self._client

        from qdrant_client import QdrantClient

        if self.mode == "cloud":
            # Khi chọn chế độ cloud bắt buộc phải có URL cụm Qdrant; thiếu sẽ báo sớm để tránh lỗi mơ hồ.
            if not self.url:
                raise ValueError(
                    "Chế độ QDRANT_MODE=cloud yêu cầu cấu hình biến QDRANT_URL."
                )
            # Đặt timeout 30s vì truy vấn qua mạng từ Colab tới Qdrant Cloud có thể trễ hơn local.
            self._client = QdrantClient(
                url=self.url,
                api_key=self.api_key or None,
                timeout=30.0,
            )
        elif self.mode == "local":
            # Chế độ lưu đĩa (SQLite/mmap nội bộ của Qdrant), giữ index bền vững trên ổ cứng hoặc Google Drive.
            self._client = QdrantClient(path=self.path)
        else:
            # Mặc định 'memory': chạy trực tiếp trong RAM, tốc độ cao và không cần dọn file tạm trên Colab.
            self._client = QdrantClient(location=":memory:")

        return self._client

    def close(self) -> None:
        """Đóng kết nối QdrantClient nếu hỗ trợ khi ứng dụng tắt.

        Đặc biệt quan trọng với `mode='local'` để nhả file lock SQLite trên thư mục `qdrant_storage`.
        """
        if self._client is not None and hasattr(self._client, "close"):
            try:
                self._client.close()
            except Exception:
                # Không để lỗi lúc đóng kết nối che lấp ngoại lệ chính khi shutdown ứng dụng.
                pass
            self._client = None

    def count_points(self) -> int:
        """Đếm số vector hiện có trong collection (trả về 0 nếu collection chưa tồn tại)."""
        client = self._get_client()
        if not client.collection_exists(self.collection_name):
            return 0
        # Dùng `exact=True` để lấy số đếm chính xác tuyệt đối phục vụ kiểm tra collection rỗng lúc startup.
        result = client.count(collection_name=self.collection_name, exact=True)
        return int(getattr(result, "count", 0))

    def ensure_collection(self, vector_size: int) -> None:
        """Tạo collection COSINE nếu chưa có và khai báo payload index khi dùng cloud."""
        from qdrant_client import models

        client = self._get_client()
        if not client.collection_exists(self.collection_name):
            # Độ đo COSINE khớp với vector đã chuẩn hóa L2 của SentenceTransformer.
            client.create_collection(
                collection_name=self.collection_name,
                vectors_config=models.VectorParams(
                    size=vector_size,
                    distance=models.Distance.COSINE,
                ),
            )

        # Qdrant Cloud yêu cầu khai báo payload index trước mới cho lọc bằng `FieldCondition`;
        # chế độ `memory`/`local` không bắt buộc nên bỏ qua để tiết kiệm bước khởi tạo.
        if self.mode == "cloud":
            for field_name in ("canonical_codes", "feature_keys"):
                try:
                    client.create_payload_index(
                        collection_name=self.collection_name,
                        field_name=field_name,
                        field_schema=models.PayloadSchemaType.KEYWORD,
                    )
                except Exception:
                    # Bỏ qua nếu index đã tồn tại từ lần chạy `ingest.py` trước đó.
                    pass

    def upsert_resources(
        self,
        records: Sequence[Mapping[str, Any]],
        vectors: Sequence[Sequence[float]],
    ) -> int:
        """Nạp hoặc cập nhật danh sách tài liệu cùng vector tương ứng vào Qdrant.

        Giả định phần tử thứ `i` trong `vectors` là embedding tương ứng với `records[i]`.
        """
        from qdrant_client import models

        if len(records) != len(vectors):
            raise ValueError("Số lượng bản ghi và số lượng vector không khớp.")
        if not records:
            return 0

        # Bảo đảm collection đã tồn tại với đúng số chiều vector của model hiện tại.
        self.ensure_collection(len(vectors[0]))
        points = []
        for record, vector in zip(records, vectors):
            # Ưu tiên lấy `id` slug làm khóa sinh UUIDv5; fallback sang `url` nếu bản ghi thiếu `id`.
            slug = str(record.get("id") or record.get("url") or "").strip()
            point_id = deterministic_point_id(slug)
            # Chuẩn hóa chữ hoa cho `canonical_codes` và chữ thường cho `feature_keys` ngay khi lưu
            # để bộ lọc `MatchValue`/`MatchAny` lúc truy vấn khớp tuyệt đối không lệ thuộc hoa/thường.
            payload = {
                "id": slug,
                "title": str(record.get("title") or "").strip(),
                "provider_name": str(
                    record.get("provider_name") or record.get("providerName") or ""
                ).strip(),
                "url": str(record.get("url") or "").strip(),
                "relevance_note": str(
                    record.get("relevance_note") or record.get("relevanceNote") or ""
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
                "keywords": [
                    str(kw).strip()
                    for kw in (record.get("keywords") or [])
                    if str(kw).strip()
                ],
            }
            points.append(
                models.PointStruct(
                    id=point_id,
                    vector=list(vector),
                    payload=payload,
                )
            )

        client = self._get_client()
        # Đặt `wait=True` để ngay sau khi hàm trả về thì `count_points()` và `search()` thấy dữ liệu mới ngay.
        client.upsert(collection_name=self.collection_name, points=points, wait=True)
        return len(points)

    def search(
        self,
        query_vector: Sequence[float],
        limit: int,
        canonical_code: str | None = None,
        feature_keys: Sequence[str] | None = None,
        score_threshold: float | None = None,
    ) -> list[StoredResourceHit]:
        """Tìm vector gần nhất theo truy vấn, hỗ trợ lọc `canonical_code` hoặc `feature_keys`."""
        from qdrant_client import models

        client = self._get_client()
        # Nếu collection chưa được tạo (chưa ingest lần nào), trả mảng rỗng thay vì để Qdrant ném 404.
        if not client.collection_exists(self.collection_name):
            return []

        # Gom các điều kiện lọc metadata vào mệnh đề `must` (AND).
        conditions: list[Any] = []
        if canonical_code:
            # Dùng `MatchValue` vì `canonical_codes` là mảng chuỗi và chỉ cần khớp 1 mã chuẩn đang tìm.
            conditions.append(
                models.FieldCondition(
                    key="canonical_codes",
                    match=models.MatchValue(value=canonical_code.strip().upper()),
                )
            )
        if feature_keys:
            normalized_keys = [
                k.strip().lower() for k in feature_keys if k and k.strip()
            ]
            if normalized_keys:
                # Dùng `MatchAny` để khớp bản ghi thuộc khóa chi tiết (ví dụ 'languages.english')
                # hoặc bản ghi dùng chung của cả nhóm (ví dụ 'languages.').
                conditions.append(
                    models.FieldCondition(
                        key="feature_keys",
                        match=models.MatchAny(any=normalized_keys),
                    )
                )

        query_filter = models.Filter(must=conditions) if conditions else None

        # Tương thích cả `qdrant-client >= 1.10` (`query_points`) lẫn bản cũ hơn (`search`),
        # vì môi trường Google Colab có thể cài sẵn phiên bản `qdrant-client` khác nhau.
        if hasattr(client, "query_points"):
            response = client.query_points(
                collection_name=self.collection_name,
                query=list(query_vector),
                query_filter=query_filter,
                limit=limit,
                score_threshold=score_threshold,
                with_payload=True,
            )
            raw_points = getattr(response, "points", []) or []
        else:
            raw_points = client.search(
                collection_name=self.collection_name,
                query_vector=list(query_vector),
                query_filter=query_filter,
                limit=limit,
                score_threshold=score_threshold,
                with_payload=True,
            )

        hits: list[StoredResourceHit] = []
        for point in raw_points:
            payload = dict(getattr(point, "payload", None) or {})
            score = float(getattr(point, "score", 0.0) or 0.0)
            hits.append(StoredResourceHit(score=score, payload=payload))
        return hits
