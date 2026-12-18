"""Script CLI nạp toàn bộ tài liệu học tập chính thống từ JSON vào Qdrant."""

from __future__ import annotations

# Các thư viện chuẩn phục vụ xử lý đường dẫn và bổ sung sys.path khi chạy độc lập
from pathlib import Path
import sys

# Neo thư mục gốc `skill-gap-rag` vào `sys.path` trước khi import các module `app.*`.
# Lý do: người dùng/Colab có thể gọi `python backend/tools/skill-gap-rag/scripts/ingest.py` từ
# thư mục khác (root hoặc `backend/`) chứ không nhất thiết phải `cd` vào `skill-gap-rag`.
SERVICE_ROOT = Path(__file__).resolve().parent.parent
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

# Các module nội bộ của dịch vụ RAG (đặt sau bước chỉnh sys.path nên dùng # noqa: E402)
from app.config import load_settings  # noqa: E402 — Nạp cấu hình .env và đường dẫn tệp dữ liệu
from app.embeddings import (  # noqa: E402 — Sinh embedding song ngữ Việt-Anh và ghép văn bản chỉ mục
    SentenceTransformerEmbedder,
    build_resource_embedding_text,
)
from app.retriever import load_resource_records  # noqa: E402 — Đọc và kiểm tra cấu trúc mảng JSON hạt giống
from app.vector_store import QdrantResourceStore  # noqa: E402 — Kết nối và upsert idempotent vào Qdrant


def main() -> int:
    """Đọc dữ liệu hạt giống, tạo vector embedding và upsert vào collection Qdrant.

    Phù hợp khi dùng `QDRANT_MODE=local` hoặc `QDRANT_MODE=cloud` để nạp trước hoặc cập nhật
    kho tài liệu mà không cần khởi động toàn bộ máy chủ FastAPI. Trả về mã thoát tiến trình (0).
    """
    # Nạp cấu hình môi trường hiện hành (bao gồm `QDRANT_MODE`, `EMBEDDING_MODEL`, `RESOURCES_DATA_PATH`).
    settings = load_settings()
    records = load_resource_records(settings.resources_data_path)
    # Nếu tệp JSON rỗng thì dừng sớm với mã 0 để tránh khởi tạo model embedding tốn thời gian.
    if not records:
        print("Không có bản ghi nào trong tệp dữ liệu tài liệu học tập.")
        return 0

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

    try:
        # Ghép toàn bộ metadata mỗi tài liệu thành chuỗi văn bản rồi mã hóa hàng loạt một lần.
        texts = [build_resource_embedding_text(record) for record in records]
        vectors = embedder.embed_passages(texts)
        upserted = store.upsert_resources(records, vectors)
        total_points = store.count_points()
        print(
            f"Đã nạp {upserted} tài liệu vào collection '{settings.qdrant_collection}' "
            f"(mode={settings.qdrant_mode}, device={embedder.device}, tổng={total_points})."
        )
    finally:
        # Luôn đóng client Qdrant ngay cả khi lỗi xảy ra để nhả file lock SQLite ở `mode=local`.
        store.close()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
