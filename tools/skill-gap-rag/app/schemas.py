"""Định nghĩa schema Pydantic cho các endpoint của dịch vụ Skill Gap RAG."""

from __future__ import annotations

# Các thành phần Pydantic v2 dùng để kiểm chứng payload JSON và ánh xạ tên trường camelCase <-> snake_case
from pydantic import BaseModel, ConfigDict, Field


class ResourceSearchRequest(BaseModel):
    """Payload yêu cầu tìm kiếm tài liệu học tập gửi từ NestJS Backend (`AdaptiveLearningResourceProvider`).

    Bật `populate_by_name=True` để endpoint chấp nhận cả payload camelCase từ NestJS
    (`featureKey`, `canonicalCode`) lẫn snake_case khi gọi thử bằng Python/curl (`feature_key`, `canonical_code`).
    """

    model_config = ConfigDict(populate_by_name=True)

    # Khóa nhóm thuộc tính kỹ năng trong Knowledge Base; cho phép rỗng khi gọi tìm kiếm tự do theo nhãn.
    feature_key: str = Field(
        default="",
        alias="featureKey",
        description="Khóa nhóm thuộc tính kỹ năng trong Knowledge Base (ví dụ: skills.frameworks).",
    )
    # Mã chuẩn hóa KB (ví dụ 'FW_NESTJS'); dùng để lọc ưu tiên ở Tầng 1 trước khi mở rộng ngữ nghĩa.
    canonical_code: str | None = Field(
        default=None,
        alias="canonicalCode",
        description="Mã chuẩn hóa KB nếu có (ví dụ: FW_NESTJS).",
    )
    # Nhãn mô tả kỹ năng/yêu cầu còn thiếu; bắt buộc có ít nhất 1 ký tự để sinh embedding truy vấn.
    label: str = Field(
        ...,
        min_length=1,
        description="Nhãn mô tả yêu cầu còn thiếu cần tìm tài liệu học tập.",
    )
    # Giới hạn số tài liệu trả về trong đoạn 1..10, khớp đúng phép kẹp `Math.max(1, Math.min(limit, 10))` phía NestJS.
    limit: int = Field(
        default=3,
        ge=1,
        le=10,
        description="Số lượng tài liệu tối đa trả về (1..10).",
    )


class LearningResourceItem(BaseModel):
    """Một tài liệu học tập hợp lệ khớp hợp đồng bảng `public.recommended_links`.

    Các độ dài tối đa (`title <= 300`, `providerName <= 150`) và độ dài tối thiểu của `url`
    bảo đảm bản ghi trả về không vi phạm ràng buộc độ dài/CHECK khi NestJS lưu vào PostgreSQL.
    """

    model_config = ConfigDict(populate_by_name=True)

    # Tiêu đề tài liệu học tập, cắt tối đa 300 ký tự khớp schema NestJS và DB.
    title: str = Field(..., min_length=1, max_length=300)
    # Tên đơn vị phát hành chính thống (serialize ra `providerName` khi dùng `by_alias=True`).
    provider_name: str = Field(
        ...,
        alias="providerName",
        min_length=1,
        max_length=150,
    )
    # Đường dẫn HTTP/HTTPS tối thiểu 8 ký tự (ít nhất dạng `http://a`), đã qua kiểm tra regex trước đó.
    url: str = Field(..., min_length=8)
    # Ghi chú ngắn giải thích mức độ liên quan giữa tài liệu và yêu cầu kỹ năng còn thiếu.
    relevance_note: str = Field(
        ...,
        alias="relevanceNote",
        min_length=1,
    )


class ResourceSearchResponse(BaseModel):
    """Phản hồi danh sách tài liệu học tập cho `POST /resources/search`."""

    # NestJS `AdaptiveLearningResourceProvider` đọc trường `items` (hoặc `resources`) từ JSON phản hồi.
    items: list[LearningResourceItem]


class HealthResponse(BaseModel):
    """Trạng thái hoạt động hiện tại của dịch vụ RAG, model embedding và Qdrant."""

    # Trạng thái tổng quát ('ok' khi FastAPI và kho vector đã khởi tạo xong).
    status: str
    # Chế độ Qdrant đang chạy ('memory', 'local' hoặc 'cloud').
    qdrant_mode: str
    # Tên collection đang phục vụ truy vấn.
    qdrant_collection: str
    # Số lượng point/vector hiện có trong collection (giúp nhận biết đã nạp dữ liệu hay chưa).
    points_count: int
    # Tên model embedding đang cấu hình.
    embedding_model: str
    # Thiết bị thực thi thực tế ('cuda', 'mps' hoặc 'cpu').
    embedding_device: str
    # Cho biết endpoint tìm kiếm/ingest có đang bật kiểm tra `X-API-Key` hay không.
    auth_enabled: bool


class IngestResponse(BaseModel):
    """Kết quả nạp lại kho tài liệu hạt giống vào Qdrant qua `POST /resources/ingest`."""

    # Trạng thái xử lý nạp dữ liệu ('ok').
    status: str
    # Số bản ghi đã upsert thành công trong lượt gọi này.
    ingested_count: int
    # Tổng số point thực tế có trong collection sau khi upsert (có thể lớn hơn nếu trước đó có sẵn bản ghi khác).
    total_points: int
    # Tên collection Qdrant vừa được cập nhật.
    collection: str
