"""Điểm khởi chạy FastAPI cho dịch vụ Skill Gap RAG (tương thích Colab & triển khai chuẩn)."""

from __future__ import annotations

# Các thư viện chuẩn cho quản lý vòng đời async, so sánh khóa an toàn và ghi log
from contextlib import asynccontextmanager
import hmac
import logging
from typing import Any

# Các thành phần khung web FastAPI phục vụ khai báo route, dependency xác thực và mã lỗi HTTP
from fastapi import Depends, FastAPI, Header, HTTPException, Request, status

# Các module nội bộ của dịch vụ skill-gap-rag
from app.config import RagSettings, load_settings  # Đọc và chuẩn hóa biến môi trường
from app.embeddings import (
    SentenceTransformerEmbedder,  # Wrapper sinh vector embedding (auto CUDA/MPS/CPU)
    build_resource_embedding_text,  # Ghép siêu dữ liệu tài liệu thành chuỗi để lập chỉ mục
)
from app.retriever import (
    SkillGapRetriever,  # Điều phối truy xuất 3 tầng kết hợp khử trùng URL
    load_resource_records,  # Đọc danh sách tài liệu từ verified_resources.json
)
from app.schemas import (
    HealthResponse,
    IngestResponse,
    LearningResourceItem,
    ResourceSearchRequest,
    ResourceSearchResponse,
)
from app.vector_store import QdrantResourceStore  # Kho vector Qdrant (memory/local/cloud)

# Logger riêng của dịch vụ RAG để theo dõi quá trình tự nạp dữ liệu khi khởi động
logger = logging.getLogger("skill_gap_rag")


def ingest_default_resources(
    settings: RagSettings,
    embedder: SentenceTransformerEmbedder,
    store: QdrantResourceStore,
) -> int:
    """Đọc tệp dữ liệu hạt giống, sinh vector embedding hàng loạt và nạp vào Qdrant.

    Trả về số lượng bản ghi đã upsert thành công (0 nếu tệp JSON không có phần tử nào).
    """
    records = load_resource_records(settings.resources_data_path)
    # Dừng sớm nếu tệp dữ liệu rỗng để tránh gọi embedding/upsert vô ích.
    if not records:
        return 0
    # Ghép đầy đủ tiêu đề, mã chuẩn, feature keys và từ khóa Việt–Anh trước khi mã hóa vector.
    texts = [build_resource_embedding_text(record) for record in records]
    vectors = embedder.embed_passages(texts)
    return store.upsert_resources(records, vectors)


def verify_api_key(
    request: Request,
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
) -> None:
    """Kiểm tra header `X-API-Key` nếu dịch vụ đã bật khóa bảo mật `RAG_API_KEY`.

    Dùng `hmac.compare_digest` thay cho phép so sánh `!=` thông thường để tránh rò rỉ độ dài
    khóa qua thời gian phản hồi (timing attack) khi mở URL công khai qua Colab tunnel.
    """
    settings: RagSettings = request.app.state.settings
    expected_key = settings.rag_api_key
    # Khi `RAG_API_KEY` để trống (ví dụ chạy test nội bộ), cho phép gọi trực tiếp không cần header.
    if not expected_key:
        return
    if not x_api_key or not hmac.compare_digest(x_api_key, expected_key):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Khóa X-API-Key không hợp lệ hoặc bị thiếu.",
        )


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Khởi tạo cấu hình, model embedding, Qdrant và tự nạp dữ liệu ban đầu một lần duy nhất.

    Gắn các đối tượng vào `app.state` thay vì tạo lại theo từng request để tránh tốn thời gian
    nạp model hay mở file lock lặp lại. Luôn đóng kết nối Qdrant ở khối `finally` khi tắt server.
    """
    settings = load_settings()
    embedder = SentenceTransformerEmbedder(
        model_name=settings.embedding_model,
        device=settings.embedding_device,
    )
    store = QdrantResourceStore(
        collection_name=settings.qdrant_collection,
        mode=settings.qdrant_mode,
        path=settings.qdrant_path,
        url=settings.qdrant_url,
        api_key=settings.qdrant_api_key,
    )
    retriever = SkillGapRetriever(
        embedder=embedder,
        store=store,
        score_threshold=settings.score_threshold,
    )

    app.state.settings = settings
    app.state.embedder = embedder
    app.state.store = store
    app.state.retriever = retriever

    # Tự động nạp dữ liệu hạt giống khi collection chưa có point nào:
    # đặc biệt hữu ích khi chạy `QDRANT_MODE=memory` trên Colab vì RAM trống sau mỗi lần restart runtime.
    if settings.auto_ingest_on_startup and store.count_points() == 0:
        logger.info("Collection Qdrant đang rỗng; tiến hành nạp dữ liệu hạt giống...")
        count = ingest_default_resources(settings, embedder, store)
        logger.info("Đã nạp %d tài liệu vào Qdrant (%s).", count, settings.qdrant_mode)

    try:
        yield
    finally:
        # Giải phóng kết nối Qdrant (đặc biệt là file lock SQLite ở `mode='local'`) khi tắt ứng dụng.
        store.close()


# Khởi tạo ứng dụng FastAPI gắn vòng đời `lifespan` ở trên.
app = FastAPI(
    title="HireUS Skill Gap RAG Service",
    version="1.0.0",
    description="Dịch vụ tìm kiếm tài liệu học tập chính thống bằng Qdrant + SentenceTransformers.",
    lifespan=lifespan,
)


@app.get("/health", response_model=HealthResponse)
def health_check(request: Request) -> HealthResponse:
    """Kiểm tra trạng thái sẵn sàng của FastAPI, model embedding và Qdrant.

    Endpoint cố ý không yêu cầu `X-API-Key` để notebook Colab và health probe dễ kiểm tra live.
    """
    settings: RagSettings = request.app.state.settings
    embedder: SentenceTransformerEmbedder = request.app.state.embedder
    store: QdrantResourceStore = request.app.state.store
    return HealthResponse(
        status="ok",
        qdrant_mode=settings.qdrant_mode,
        qdrant_collection=settings.qdrant_collection,
        points_count=store.count_points(),
        embedding_model=embedder.model_name,
        embedding_device=embedder.device,
        auth_enabled=bool(settings.rag_api_key),
    )


@app.post(
    "/resources/search",
    response_model=ResourceSearchResponse,
    response_model_by_alias=True,
    dependencies=[Depends(verify_api_key)],
)
def search_learning_resources(
    payload: ResourceSearchRequest,
    request: Request,
) -> ResourceSearchResponse:
    """Tìm tối đa `limit` tài liệu học tập phù hợp với điều kiện Skill Gap gửi từ NestJS.

    Bật `response_model_by_alias=True` để JSON trả về dùng khóa camelCase (`providerName`,
    `relevanceNote`) khớp trực tiếp với `AdaptiveLearningResourceProvider`.
    """
    retriever: SkillGapRetriever = request.app.state.retriever
    items: list[dict[str, Any]] = retriever.search(
        label=payload.label,
        feature_key=payload.feature_key,
        canonical_code=payload.canonical_code,
        limit=payload.limit,
    )
    return ResourceSearchResponse(
        items=[LearningResourceItem(**item) for item in items]
    )


@app.post(
    "/resources/ingest",
    response_model=IngestResponse,
    dependencies=[Depends(verify_api_key)],
)
def trigger_ingest(request: Request) -> IngestResponse:
    """Nạp lại dữ liệu từ tệp `verified_resources.json` vào Qdrant khi cập nhật kho tài liệu.

    Bắt buộc đi qua `verify_api_key` để người ngoài không thể kích hoạt ghi đè/tái nhúng vector tùy ý.
    """
    settings: RagSettings = request.app.state.settings
    embedder: SentenceTransformerEmbedder = request.app.state.embedder
    store: QdrantResourceStore = request.app.state.store
    ingested_count = ingest_default_resources(settings, embedder, store)
    return IngestResponse(
        status="ok",
        ingested_count=ingested_count,
        total_points=store.count_points(),
        collection=settings.qdrant_collection,
    )
