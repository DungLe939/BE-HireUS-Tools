"""Script CLI nạp toàn bộ tài liệu học tập chính thống từ JSON vào Qdrant."""

from __future__ import annotations

# Thư viện chuẩn để tìm thư mục dịch vụ và thêm vào đường dẫn import.
from pathlib import Path
import sys

# Tìm gốc dịch vụ từ vị trí script để import `app.*` khi chạy từ `backend/`,
# workspace hoặc Colab.
SERVICE_ROOT = Path(__file__).resolve().parent.parent
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

# Cấu hình, bộ mã hóa và kho Qdrant. Import sau khi đã thêm `SERVICE_ROOT`.
from app.config import load_settings  # noqa: E402
from app.embeddings import (  # noqa: E402
    SentenceTransformerEmbedder,
    build_resource_embedding_text,
)
from app.retriever import load_resource_records  # noqa: E402
from app.sparse import BM25SparseEncoder  # noqa: E402
from app.vector_store import QdrantResourceStore  # noqa: E402


def main() -> int:
    """Mã hóa tài liệu học tập trong JSON rồi nạp vào Qdrant.

    Dùng để nạp trước kho `local` hoặc `cloud` khi FastAPI chưa chạy.
    Trả mã thoát `0` khi nạp xong hoặc tệp JSON rỗng.
    """
    # Đọc cấu hình để tìm tệp JSON, mô hình và collection đích.
    settings = load_settings()
    records = load_resource_records(settings.resources_data_path)
    # Tệp rỗng thì dừng trước khi tải mô hình embedding.
    if not records:
        print("Không có bản ghi nào trong tệp dữ liệu tài liệu học tập.")
        return 0

    # Chỉ tạo bộ mã hóa từ khóa khi bật Hybrid.
    sparse_encoder = BM25SparseEncoder() if settings.hybrid_enabled else None

    embedder = SentenceTransformerEmbedder(
        model_name=settings.embedding_model,  # Mô hình embedding cần nạp.
        device=settings.embedding_device,  # `auto`, `cuda`, `mps` hoặc `cpu`.
    )
    store = QdrantResourceStore(
        collection_name=settings.qdrant_collection,  # Tên collection đích.
        mode=settings.qdrant_mode,  # Chế độ: memory, local hoặc cloud.
        path=settings.qdrant_path,  # Đường dẫn lưu khi dùng `local`.
        url=settings.qdrant_url,  # URL cụm Qdrant Cloud (nếu có).
        api_key=settings.qdrant_api_key,  # Khóa API Qdrant Cloud (nếu có).
        hybrid_enabled=settings.hybrid_enabled,  # Chọn cách lưu hai kênh.
    )

    try:
        # Ghép metadata thành văn bản trước khi mã hóa dense hàng loạt.
        texts = [build_resource_embedding_text(record) for record in records]
        vectors = embedder.embed_passages(texts)

        # Khi có bộ mã hóa BM25, sinh một vector thưa cho mỗi bản ghi.
        sparse_vectors = (
            sparse_encoder.encode_passages(records)
            if sparse_encoder is not None
            else None
        )
        # Nạp các danh sách theo cùng thứ tự để vector khớp với tài liệu.
        upserted = store.upsert_resources(
            records=records,
            vectors=vectors,
            sparse_vectors=sparse_vectors,
        )
        total_points = store.count_points()
        print(
            f"Đã nạp {upserted} tài liệu vào collection "
            f"'{settings.qdrant_collection}' "
            f"(mode={settings.qdrant_mode}, device={embedder.device}, "
            f"hybrid={settings.hybrid_enabled}, tổng={total_points})."
        )
    finally:
        # Nhả khóa tệp SQLite của Qdrant local, kể cả khi nạp lỗi.
        store.close()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
