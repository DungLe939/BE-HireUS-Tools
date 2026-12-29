"""Định nghĩa schema Pydantic cho các endpoint của dịch vụ Skill Gap RAG."""

from __future__ import annotations

# Các thành phần Pydantic v2 kiểm chứng JSON và ánh xạ camelCase/snake_case.
from pydantic import (
    # Lớp cha tự động đọc JSON, kiểm tra kiểu và trả HTTP 422 nếu sai.
    BaseModel,
    # Cấu hình hành vi schema (ví dụ chấp nhận cả camelCase và snake_case).
    ConfigDict,
    # Khai báo mặc định, giới hạn độ dài/min-max và tên JSON alias.
    Field,
)


class ResourceSearchRequest(BaseModel):
    """Payload yêu cầu tìm kiếm tài liệu học tập gửi từ NestJS Backend.

    Bật `populate_by_name=True` để nhận cả camelCase từ NestJS (`featureKey`)
    lẫn snake_case khi gọi thử bằng Python/curl (`feature_key`).
    """

    model_config = ConfigDict(
        # Cho phép truyền theo tên biến Python hoặc theo `alias` JSON.
        populate_by_name=True,
    )

    # Khóa nhóm thuộc tính trong KB; rỗng khi tìm kiếm tự do theo nhãn.
    feature_key: str = Field(
        # Mặc định rỗng nếu client bỏ trống (bỏ qua lọc Tầng 2).
        default="",
        # Tên khóa JSON bên phía NestJS gửi sang.
        alias="featureKey",
        # Mô tả hiển thị trên Swagger `/docs`.
        description=(
            "Khóa nhóm thuộc tính kỹ năng trong Knowledge Base "
            "(ví dụ: skills.frameworks)."
        ),
    )
    # Mã chuẩn hóa KB (vd 'FW_NESTJS'); dùng lọc ưu tiên ở Tầng 1.
    canonical_code: str | None = Field(
        # Cho phép `null` hoặc bỏ trống khi JD chưa ánh xạ mã chuẩn KB.
        default=None,
        # Tên khóa JSON bên phía NestJS gửi sang.
        alias="canonicalCode",
        description="Mã chuẩn hóa KB nếu có (ví dụ: FW_NESTJS).",
    )
    # Nhãn kỹ năng còn thiếu; `...` nghĩa là trường bắt buộc.
    label: str = Field(
        # Bắt buộc client gửi `label`, không có giá trị mặc định.
        ...,
        # Cấm chuỗi rỗng vì cần văn bản tạo vector tìm kiếm.
        min_length=1,
        description="Nhãn mô tả yêu cầu còn thiếu cần tìm tài liệu học tập.",
    )
    # Số tài liệu trả về (1..10), khớp kẹp `Math.max(1, Math.min(limit, 10))`.
    limit: int = Field(
        # Mặc định lấy tối đa 3 tài liệu cho mỗi kỹ năng thiếu.
        default=3,
        # Tối thiểu 1 tài liệu (`ge` = greater or equal).
        ge=1,
        # Tối đa 10 tài liệu (`le` = less or equal).
        le=10,
        description="Số lượng tài liệu tối đa trả về (1..10).",
    )
    # Trích dẫn nguyên văn yêu cầu JD giúp tìm trúng Deep Link chuyên sâu.
    jd_quote: str | None = Field(
        # Tùy chọn; giữ tương thích client chỉ gửi `label`.
        default=None,
        alias="jdQuote",
        description=(
            "Trích dẫn nguyên văn yêu cầu từ JD để làm rõ ngữ cảnh tìm kiếm."
        ),
    )
    # Mã chuyên môn đích của JD (ví dụ `SPEC_AI_ML`, `SPEC_DEVOPS_CLOUD`).
    target_role: str | None = Field(
        # Tùy chọn; có sẽ ưu tiên tài liệu gắn đúng Role này.
        default=None,
        alias="targetRole",
        description=(
            "Mã chuyên môn mục tiêu của JD "
            "(ví dụ: SPEC_AI_ML, SPEC_BACKEND)."
        ),
    )


class LearningResourceItem(BaseModel):
    """Một tài liệu học tập khớp hợp đồng bảng `public.recommended_links`.

    Giới hạn `title <= 300`, `providerName <= 150` và `url >= 8` giúp tránh
    vi phạm ràng buộc độ dài/CHECK khi NestJS ghi vào PostgreSQL.
    """

    model_config = ConfigDict(
        # Hỗ trợ tạo đối tượng từ cả khóa snake_case lẫn camelCase.
        populate_by_name=True,
    )

    # Tiêu đề tài liệu học tập (<= 300 ký tự khớp DB).
    title: str = Field(
        ...,
        min_length=1,
        # Khớp cột DB `recommended_links.title`.
        max_length=300,
    )
    # Tên nguồn phát hành (xuất ra `providerName` khi bật `by_alias`).
    provider_name: str = Field(
        ...,
        alias="providerName",
        min_length=1,
        # Khớp cột DB `recommended_links.provider_name`.
        max_length=150,
    )
    # URL HTTP/HTTPS tối thiểu 8 ký tự (vd `http://a`), đã lọc regex.
    url: str = Field(
        ...,
        min_length=8,
    )
    # Ghi chú ngắn giải thích vì sao tài liệu bù đắp kỹ năng còn thiếu.
    relevance_note: str = Field(
        ...,
        alias="relevanceNote",
        min_length=1,
    )
    # Metadata làm giàu tùy chọn cho LLM bên NestJS đọc mục lục thật.
    # Cấp độ học tập (`beginner` | `intermediate` | `advanced` | `all`).
    level: str | None = Field(default=None)
    # Loại tài liệu (`docs`, `course`, `book`, `practice`, `roadmap`...).
    resource_type: str | None = Field(default=None, alias="resourceType")
    # Ngôn ngữ tài liệu (`vi` | `en` | `bilingual`).
    language: str | None = Field(default=None)
    # Mục lục và mô tả thật trích từ trang tài liệu.
    content_summary: str | None = Field(default=None, alias="contentSummary")


class ResourceSearchResponse(BaseModel):
    """Phản hồi danh sách tài liệu học tập cho `POST /resources/search`."""

    # NestJS `AdaptiveLearningResourceProvider` đọc `items` từ JSON phản hồi.
    items: list[LearningResourceItem]


class HealthResponse(BaseModel):
    """Trạng thái hoạt động hiện tại của dịch vụ RAG, model và Qdrant."""

    # Trạng thái tổng quát ('ok' khi FastAPI và kho vector đã sẵn sàng).
    status: str
    # Chế độ Qdrant đang chạy ('memory', 'local' hoặc 'cloud').
    qdrant_mode: str
    # Tên collection đang phục vụ truy vấn.
    qdrant_collection: str
    # Số lượng point/vector hiện có trong collection.
    points_count: int
    # Tên model embedding đang cấu hình.
    embedding_model: str
    # Thiết bị thực thi thực tế ('cuda', 'mps' hoặc 'cpu').
    embedding_device: str
    # Cho biết endpoint tìm kiếm/ingest có bật kiểm tra `X-API-Key` không.
    auth_enabled: bool


class IngestResponse(BaseModel):
    """Kết quả nạp lại kho tài liệu qua `POST /resources/ingest`."""

    # Trạng thái xử lý nạp dữ liệu ('ok').
    status: str
    # Số bản ghi đã upsert thành công trong lượt gọi này.
    ingested_count: int
    # Tổng số point thực tế có trong collection sau khi upsert.
    total_points: int
    # Tên collection Qdrant vừa được cập nhật.
    collection: str
