"""Điểm khởi chạy FastAPI cho Skill Gap RAG (Colab và triển khai chuẩn)."""

from __future__ import annotations

# Các thư viện chuẩn cho vòng đời async, so sánh khóa an toàn và ghi log.
# `asynccontextmanager`: biến hàm async có `yield` thành móc startup/shutdown.
from contextlib import asynccontextmanager
# `hmac`: cung cấp `compare_digest` chống tấn công dò thời gian (timing).
import hmac
# `logging`: ghi nhật ký trạng thái nạp dữ liệu khi máy chủ khởi động.
import logging
# `Any`: kiểu động cho danh sách dict kết quả trước khi qua Pydantic model.
from typing import Any

# Các thành phần FastAPI phục vụ route, dependency xác thực và mã lỗi HTTP.
from fastapi import (
    # Gắn hàm kiểm tra (như `verify_api_key`) chạy tự động trước route.
    Depends,
    # Lớp ứng dụng web trung tâm quản lý HTTP routes và trạng thái dùng chung.
    FastAPI,
    # Trích giá trị từ HTTP request header (ví dụ `X-API-Key`).
    Header,
    # Ném lỗi HTTP chuẩn (như 401) để FastAPI trả JSON lỗi về client.
    HTTPException,
    # Đại diện HTTP request hiện tại, dùng truy cập `request.app.state`.
    Request,
    # Chứa hằng số mã trạng thái HTTP như `HTTP_401_UNAUTHORIZED`.
    status,
)

# Các module nội bộ của dịch vụ skill-gap-rag.
# Đọc và chuẩn hóa biến môi trường từ `.env` / `os.environ`.
from app.config import RagSettings, load_settings
from app.embeddings import (
    # Wrapper sinh vector embedding (tự chọn CUDA/MPS/CPU).
    SentenceTransformerEmbedder,
    # Ghép siêu dữ liệu tài liệu thành chuỗi văn bản để lập chỉ mục.
    build_resource_embedding_text,
)
from app.retriever import (
    # Bộ điều phối truy xuất 3 tầng kết hợp khử trùng URL.
    SkillGapRetriever,
    # Đọc danh sách tài liệu gốc từ `verified_resources.json`.
    load_resource_records,
)
from app.schemas import (
    # Khuôn JSON trả về cho `GET /health`.
    HealthResponse,
    # Khuôn JSON trả về cho `POST /resources/ingest`.
    IngestResponse,
    # Khuôn JSON từng tài liệu khớp DB `recommended_links`.
    LearningResourceItem,
    # Khuôn JSON đầu vào cho `POST /resources/search`.
    ResourceSearchRequest,
    # Khuôn JSON đầu ra chứa `items` cho `POST /resources/search`.
    ResourceSearchResponse,
)
# Bộ mã hóa BM25 và giao diện dùng chung cho bộ mã hóa thật và giả lập.
from app.sparse import BM25SparseEncoder, SparseEncoderProtocol
# Kho vector Qdrant hỗ trợ 3 chế độ (memory/local/cloud).
from app.vector_store import QdrantResourceStore

# Logger riêng của dịch vụ RAG để theo dõi quá trình tự nạp dữ liệu.
logger = logging.getLogger("skill_gap_rag")


def ingest_default_resources(
    # Cấu hình đang chạy (chứa đường dẫn tới `verified_resources.json`).
    settings: RagSettings,
    # Bộ đổi văn bản tài liệu thành vector embedding.
    embedder: SentenceTransformerEmbedder,
    # Kho vector Qdrant đích nhận dữ liệu.
    store: QdrantResourceStore,
    # Bộ sinh vector thưa BM25 (`None` khi tắt Hybrid Search).
    sparse_encoder: SparseEncoderProtocol | None = None,
) -> int:
    """Đọc dữ liệu hạt giống, sinh vector hàng loạt và nạp vào Qdrant.

    Trả số bản ghi đã upsert thành công (0 nếu JSON rỗng). Hàm chạy tự động
    lúc khởi động (nếu Qdrant rỗng) và chạy lại qua `POST /resources/ingest`.
    """
    records = load_resource_records(settings.resources_data_path)
    # Dừng sớm nếu tệp rỗng để tránh gọi embedding/upsert vô ích.
    if not records:
        return 0
    # Ghép tiêu đề, mã chuẩn, feature keys và từ khóa Việt-Anh trước khi nhúng.
    texts = [build_resource_embedding_text(record) for record in records]
    vectors = embedder.embed_passages(texts)
    # Chỉ mã hóa từ khóa khi bật Hybrid và có bộ mã hóa BM25.
    sparse_vectors = (
        sparse_encoder.encode_passages(records)
        if settings.hybrid_enabled and sparse_encoder is not None
        else None
    )

    # `records` chứa dữ liệu gốc. `vectors` và `sparse_vectors` chứa vector
    # ngữ nghĩa và từ khóa theo cùng thứ tự bản ghi.
    return store.upsert_resources(
        records=records,
        vectors=vectors,
        sparse_vectors=sparse_vectors,
    )


def verify_api_key(
    # FastAPI tự truyền request vào để đọc `request.app.state.settings`.
    request: Request,
    # Header HTTP `X-API-Key`; mặc định `None` để tự xử lý 401 thay vì 422.
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
) -> None:
    """Kiểm tra header `X-API-Key` nếu đã bật `RAG_API_KEY`.

    Dùng `hmac.compare_digest` thay cho `!=` để tránh rò rỉ độ dài khóa qua
    thời gian phản hồi (timing attack) khi mở URL qua Colab tunnel.
    """
    settings: RagSettings = request.app.state.settings
    expected_key = settings.rag_api_key
    # Khi `RAG_API_KEY` để trống (ví dụ test nội bộ), cho phép gọi tự do.
    if not expected_key:
        return
    if not x_api_key or not hmac.compare_digest(x_api_key, expected_key):
        # Trả HTTP 401 ngay trước khi chạy vào logic truy xuất RAG.
        raise HTTPException(
            # Mã HTTP 401 (chưa xác thực hợp lệ).
            status_code=status.HTTP_401_UNAUTHORIZED,
            # Thông báo lỗi trả về trong body JSON.
            detail="Khóa X-API-Key không hợp lệ hoặc bị thiếu.",
        )


# `@asynccontextmanager` biến `lifespan` thành móc vòng đời cho FastAPI:
# - Code trước `yield` chạy 1 lần lúc startup (tải cấu hình, nối Qdrant).
# - Code sau `yield` trong `finally` chạy 1 lần lúc shutdown (đóng kết nối).
@asynccontextmanager
async def lifespan(app: FastAPI):
    """Khởi tạo cấu hình, embedder, Qdrant và tự nạp dữ liệu ban đầu một lần.

    Gắn các đối tượng vào `app.state` thay vì tạo lại mỗi request để tránh nạp
    model lặp lại. Luôn đóng kết nối Qdrant ở `finally` khi tắt server.
    """
    # Bước 1: Đọc cấu hình từ `.env` hoặc biến môi trường (Colab Cell 1).
    settings = load_settings()

    # Bước 2: Khởi tạo bộ đổi văn bản -> vector (nạp lazy ở lần dùng đầu).
    embedder = SentenceTransformerEmbedder(
        # Tên mô hình trên Hugging Face (mặc định multilingual-e5-small).
        model_name=settings.embedding_model,
        # Phần cứng thực thi ('auto' tự chọn GPU CUDA trên Colab hoặc CPU).
        device=settings.embedding_device,
    )

    # Bước 3: Tạo bộ mã hóa BM25 nếu bật tìm theo từ khóa.
    sparse_encoder: SparseEncoderProtocol | None = (
        BM25SparseEncoder() if settings.hybrid_enabled else None
    )

    # Bước 4: Khởi tạo kho lưu trữ vector Qdrant cho tài liệu học tập.
    store = QdrantResourceStore(
        # Tên collection chứa vector tài liệu.
        collection_name=settings.qdrant_collection,
        # Chế độ chạy: 'memory' (RAM), 'local' (đĩa/Drive) hoặc 'cloud'.
        mode=settings.qdrant_mode,
        # Đường dẫn thư mục lưu file Qdrant khi chọn chế độ 'local'.
        path=settings.qdrant_path,
        # Địa chỉ cụm Qdrant Cloud khi chọn chế độ 'cloud'.
        url=settings.qdrant_url,
        # Khóa bí mật của cụm Qdrant Cloud (nếu có).
        api_key=settings.qdrant_api_key,
        # Khi bật Hybrid, Qdrant lưu riêng kênh `dense` và `sparse`.
        hybrid_enabled=settings.hybrid_enabled,
    )

    # Bước 5: Tạo bộ truy xuất dùng chung hai bộ mã hóa và kho Qdrant.
    retriever = SkillGapRetriever(
        # Bộ đổi chữ thành vector số để đo độ giống nhau.
        embedder=embedder,
        # Kho vector Qdrant đang lưu tài liệu học tập đã mã hóa.
        store=store,
        # Ngưỡng tối thiểu (0.0-1.0); dưới ngưỡng bị loại ở Tầng 2 & 3.
        score_threshold=settings.score_threshold,
        # Khi True, có kết quả khớp canonicalCode ở Tầng 1 sẽ dừng luôn.
        strict_canonical_match=settings.strict_canonical_match,
        # `None` để bộ truy xuất chỉ tìm theo ngữ nghĩa.
        sparse_encoder=sparse_encoder,
        # Ngưỡng lọc điểm từ khóa ở tầng 2 và 3.
        sparse_score_threshold=settings.sparse_score_threshold,
    )

    # Lưu vào `app.state` để mọi endpoint dùng chung, không khởi tạo lại.
    # Cho `verify_api_key`, `/health` và `/resources/ingest` đọc cấu hình.
    app.state.settings = settings
    # Cho `/health` báo model/thiết bị và `/resources/ingest` mã hóa lại.
    app.state.embedder = embedder
    # Cho `/resources/ingest` sinh lại vector thưa BM25 khi nạp dữ liệu.
    app.state.sparse_encoder = sparse_encoder
    # Cho `/health` đếm số point và `/resources/ingest` cập nhật Qdrant.
    app.state.store = store
    # Cho `POST /resources/search` thực hiện truy xuất RAG 3 tầng.
    app.state.retriever = retriever

    # Tự nạp dữ liệu hạt giống khi collection rỗng (hữu ích với RAM Colab).
    if settings.auto_ingest_on_startup and store.count_points() == 0:
        logger.info("Collection Qdrant rỗng tự động nạp dữ liệu hạt giống...")
        # Dùng đường dẫn JSON từ cấu hình, mã hóa dense và sparse rồi ghi
        # vào kho Qdrant đã mở cho phiên chạy này.
        count = ingest_default_resources(
            settings=settings,
            embedder=embedder,
            store=store,
            sparse_encoder=sparse_encoder,
        )
        logger.info(
            "Đã nạp %d tài liệu vào Qdrant (%s).",
            count,
            settings.qdrant_mode,
        )

    try:
        # Tạm dừng tại `yield` để FastAPI phục vụ request tới khi tắt.
        yield
    finally:
        # Giải phóng kết nối Qdrant (đặc biệt file lock SQLite chế độ local).
        store.close()


# Khởi tạo ứng dụng FastAPI chính (`uvicorn app.main:app` sẽ nạp biến này).
app = FastAPI(
    # Tiêu đề hiển thị trên giao diện tài liệu API tự động (`/docs`).
    title="HireUS Skill Gap RAG Service",
    # Phiên bản API hiển thị trong OpenAPI schema.
    version="1.0.0",
    # Mô tả ngắn cho Swagger UI.
    description=(
        "Dịch vụ tìm kiếm tài liệu học tập chính thống bằng "
        "Qdrant + SentenceTransformers."
    ),
    # Gắn hàm vòng đời startup/shutdown ở trên vào ứng dụng.
    lifespan=lifespan,
)


# Route `GET /health` kiểm tra server còn sống hay đã nạp xong dữ liệu.
@app.get(
    # Đường dẫn tương đối của endpoint.
    "/health",
    # Kiểm chứng đầu ra đúng khuôn `HealthResponse` trước khi gửi JSON.
    response_model=HealthResponse,
)
def health_check(request: Request) -> HealthResponse:
    """Kiểm tra trạng thái FastAPI, model embedding và Qdrant.

    Cố ý không yêu cầu `X-API-Key` để Colab notebook và probe dễ kiểm tra.
    """
    settings: RagSettings = request.app.state.settings
    embedder: SentenceTransformerEmbedder = request.app.state.embedder
    store: QdrantResourceStore = request.app.state.store
    return HealthResponse(
        # Báo hiệu máy chủ FastAPI đang hoạt động bình thường.
        status="ok",
        # Chế độ Qdrant đang chạy ('memory' | 'local' | 'cloud').
        qdrant_mode=settings.qdrant_mode,
        # Tên collection hiện tại.
        qdrant_collection=settings.qdrant_collection,
        # Tổng số tài liệu đã có vector trong Qdrant (0 nghĩa là chưa nạp).
        points_count=store.count_points(),
        # Tên model embedding đang cấu hình.
        embedding_model=embedder.model_name,
        # Phần cứng đang gánh model ('cuda', 'mps' hay 'cpu').
        embedding_device=embedder.device,
        # Cho biết server có đang yêu cầu `X-API-Key` hay không.
        auth_enabled=bool(settings.rag_api_key),
    )


# Route chính `POST /resources/search` do NestJS gọi sang.
@app.post(
    # Đường dẫn endpoint tìm tài liệu theo kỹ năng thiếu.
    "/resources/search",
    # Kiểm chứng phản hồi đúng hợp đồng `ResourceSearchResponse`.
    response_model=ResourceSearchResponse,
    # Xuất JSON khóa camelCase (`providerName`, `relevanceNote`) khớp NestJS.
    response_model_by_alias=True,
    # Bắt buộc chạy `verify_api_key` kiểm tra `X-API-Key` trước khi vào hàm.
    dependencies=[Depends(verify_api_key)],
)
def search_learning_resources(
    # FastAPI tự parse body JSON và kiểm tra ràng buộc schema.
    payload: ResourceSearchRequest,
    # Đối tượng request dùng lấy `retriever` từ `request.app.state`.
    request: Request,
) -> ResourceSearchResponse:
    """Tìm tối đa `limit` tài liệu phù hợp với điều kiện Skill Gap.

    Bật `response_model_by_alias=True` để JSON trả về dùng khóa camelCase
    khớp trực tiếp với `AdaptiveLearningResourceProvider` bên NestJS.
    """
    retriever: SkillGapRetriever = request.app.state.retriever
    # Gọi bộ truy xuất 3 tầng với các tham số client gửi trong body JSON.
    items: list[dict[str, Any]] = retriever.search(
        # Nhãn kỹ năng/yêu cầu còn thiếu (ví dụ 'NestJS Backend Framework').
        label=payload.label,
        # Khóa nhóm trong KB (ví dụ 'skills.frameworks') dùng cho Tầng 2.
        feature_key=payload.feature_key,
        # Mã chuẩn KB (ví dụ 'FW_NESTJS') dùng cho Tầng 1.
        canonical_code=payload.canonical_code,
        # Số lượng tài liệu tối đa trả về (1..10).
        limit=payload.limit,
        # Trích dẫn JD gốc giúp vector search khớp đúng Deep Link.
        jd_quote=payload.jd_quote,
        # Mã chuyên môn đích (`SPEC_*`) để ưu tiên tài liệu đúng Role.
        target_role=payload.target_role,
    )
    return ResourceSearchResponse(
        # Bọc mỗi dict thành `LearningResourceItem` để validate lần cuối.
        items=[LearningResourceItem(**item) for item in items],
    )


# Route quản trị `POST /resources/ingest` nạp lại dữ liệu khi cập nhật JSON.
@app.post(
    # Đường dẫn kích hoạt nạp lại dữ liệu vào Qdrant.
    "/resources/ingest",
    # Khuôn JSON trả kết quả thống kê số bản ghi đã nạp.
    response_model=IngestResponse,
    # Bắt buộc đi qua `verify_api_key` tránh bị ép re-ingest trái phép.
    dependencies=[Depends(verify_api_key)],
)
def trigger_ingest(request: Request) -> IngestResponse:
    """Nạp lại dữ liệu từ `verified_resources.json` vào Qdrant."""
    settings: RagSettings = request.app.state.settings
    embedder: SentenceTransformerEmbedder = request.app.state.embedder
    store: QdrantResourceStore = request.app.state.store
    # Một số bài test tạo state thủ công, nên mặc định thiếu BM25 là `None`.
    sparse_encoder: SparseEncoderProtocol | None = getattr(
        request.app.state,
        "sparse_encoder",
        None,
    )

    # Cấu hình chỉ tệp nguồn. Hai bộ mã hóa và kho đích được lấy từ state
    # để luồng nạp thủ công dùng cùng định dạng vector như lúc khởi động.
    ingested_count = ingest_default_resources(
        settings=settings,
        embedder=embedder,
        store=store,
        sparse_encoder=sparse_encoder,
    )
    return IngestResponse(
        # Báo nạp dữ liệu hoàn tất.
        status="ok",
        # Số bản ghi vừa được mã hóa và upsert trong lượt gọi này.
        ingested_count=ingested_count,
        # Tổng số point thực tế hiện nằm trong collection Qdrant.
        total_points=store.count_points(),
        # Tên collection vừa cập nhật.
        collection=settings.qdrant_collection,
    )
