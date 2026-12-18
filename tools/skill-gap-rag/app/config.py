"""Nạp và quản lý cấu hình môi trường cho dịch vụ Skill Gap RAG."""

from __future__ import annotations

# Các thư viện chuẩn phục vụ đọc biến môi trường và xử lý đường dẫn đa hệ điều hành
from dataclasses import dataclass
import os
from pathlib import Path

# Đường dẫn thư mục gốc của dịch vụ `skill-gap-rag` (lùi lên 1 cấp từ `app/config.py`).
# Dùng làm mốc neo cho các đường dẫn tương đối (`.env`, `./qdrant_storage`, `data/verified_resources.json`)
# để dù chạy `uvicorn` từ root workspace, `backend/` hay Colab thì vẫn trỏ đúng tệp.
SERVICE_ROOT = Path(__file__).resolve().parent.parent


def _try_load_dotenv(env_path: Path) -> None:
    """Nạp tệp .env vào `os.environ` nếu tệp tồn tại và đã cài `python-dotenv`.

    Không ném lỗi khi thiếu `python-dotenv` để các môi trường kiểm thử thuần Python
    (chỉ dùng thư viện chuẩn như `unittest`) vẫn nạp được `app.config` bình thường.
    """
    # Nếu chưa tạo tệp `.env` (ví dụ trên Colab cấu hình trực tiếp qua `os.environ`), bỏ qua ngay.
    if not env_path.is_file():
        return
    try:
        from dotenv import load_dotenv
    except ImportError:
        # Không cài `python-dotenv` thì chỉ đọc biến môi trường hệ thống có sẵn.
        return
    # Đặt `override=False` để biến môi trường truyền trực tiếp từ Colab/Docker luôn thắng giá trị trong `.env`.
    load_dotenv(dotenv_path=env_path, override=False)


def _parse_bool(raw: str | None, default: bool) -> bool:
    """Chuyển chuỗi cấu hình dạng 'true'/'1'/'yes'/'on' sang bool, giữ mặc định nếu rỗng.

    Không dùng `bool(raw)` vì trong Python mọi chuỗi khác rỗng (kể cả `'false'` hay `'0'`)
    đều cho kết quả `True`, dễ gây bật nhầm tính năng qua biến môi trường.
    """
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _parse_float(raw: str | None, default: float) -> float:
    """Chuyển chuỗi biến môi trường sang số thực, lùi về `default` nếu người dùng nhập sai định dạng."""
    if raw is None or not raw.strip():
        return default
    try:
        return float(raw.strip())
    except ValueError:
        return default


def _parse_int(raw: str | None, default: int) -> int:
    """Chuyển chuỗi biến môi trường sang số nguyên, lùi về `default` nếu chuỗi không hợp lệ."""
    if raw is None or not raw.strip():
        return default
    try:
        return int(raw.strip())
    except ValueError:
        return default


@dataclass(frozen=True)
class RagSettings:
    """Tập hợp bất biến toàn bộ tham số vận hành dịch vụ FastAPI + Qdrant RAG.

    Đặt `frozen=True` để cấu hình không bị sửa ngẫu nhiên trong runtime sau khi khởi tạo.
    """

    # Chế độ kết nối Qdrant: 'memory' (RAM), 'local' (lưu đĩa/Drive) hoặc 'cloud' (Qdrant Cloud).
    qdrant_mode: str
    # Đường dẫn tuyệt đối tới thư mục lưu vector trên đĩa khi dùng `qdrant_mode='local'`.
    qdrant_path: str
    # URL cụm Qdrant Cloud (bắt buộc khi `qdrant_mode='cloud'`, ví dụ https://xxx.cloud.qdrant.io:6333).
    qdrant_url: str
    # Khóa API của Qdrant Cloud; để trống nếu cụm không bật xác thực hoặc chạy local/memory.
    qdrant_api_key: str
    # Tên collection chứa vector tài liệu học tập trong Qdrant.
    qdrant_collection: str
    # Tên model SentenceTransformer dùng để vector hóa tài liệu và truy vấn (ví dụ E5 hoặc BGE-M3).
    embedding_model: str
    # Thiết bị suy luận ưu tiên: 'auto' (tự chọn cuda -> mps -> cpu), 'cuda', 'mps' hoặc 'cpu'.
    embedding_device: str
    # Khóa bảo mật nội bộ cho header `X-API-Key`; để trống nếu cho phép gọi không cần xác thực.
    rag_api_key: str
    # Ngưỡng điểm tương đồng COSINE tối thiểu [0.0, 1.0] cho Tầng 2 & Tầng 3 trong retriever.
    score_threshold: float
    # Nếu True và collection đang rỗng lúc khởi động, FastAPI tự nạp `verified_resources.json`.
    auto_ingest_on_startup: bool
    # Đường dẫn tuyệt đối tới tệp JSON dữ liệu hạt giống tài liệu học tập chính thống.
    resources_data_path: Path
    # Địa chỉ bind socket của Uvicorn (mặc định '0.0.0.0' để tunnel/Docker kết nối được).
    host: str
    # Cổng TCP của Uvicorn (mặc định 8000).
    port: int


def load_settings(env_file: Path | None = None) -> RagSettings:
    """Đọc cấu hình từ môi trường (kèm `.env` nếu có) và chuẩn hóa giá trị biên.

    Hàm luôn bảo đảm `qdrant_mode` thuộc 3 giá trị hợp lệ, `score_threshold` nằm trong
    đoạn `[0.0, 1.0]` và mọi đường dẫn tương đối được neo theo `SERVICE_ROOT`.
    """
    # Nạp `.env` mặc định tại `skill-gap-rag/.env` nếu người gọi không truyền đường dẫn riêng.
    _try_load_dotenv(env_file or (SERVICE_ROOT / ".env"))

    # Chuẩn hóa chế độ Qdrant; nếu người dùng gõ sai chính tả thì lùi về 'memory' thay vì crash lúc boot.
    qdrant_mode = (os.getenv("QDRANT_MODE") or "memory").strip().lower()
    if qdrant_mode not in {"memory", "local", "cloud"}:
        qdrant_mode = "memory"

    # Nếu `QDRANT_PATH` là đường dẫn tương đối (ví dụ './qdrant_storage'), neo theo `SERVICE_ROOT`.
    # Nếu là đường dẫn tuyệt đối (ví dụ '/content/drive/MyDrive/hireus-rag/qdrant_storage' trên Colab), giữ nguyên.
    raw_qdrant_path = (os.getenv("QDRANT_PATH") or "./qdrant_storage").strip()
    qdrant_path_obj = Path(raw_qdrant_path)
    if not qdrant_path_obj.is_absolute():
        qdrant_path_obj = (SERVICE_ROOT / qdrant_path_obj).resolve()

    # Tương tự, chuẩn hóa đường dẫn tệp dữ liệu hạt giống `RESOURCES_DATA_PATH`.
    raw_data_path = (
        os.getenv("RESOURCES_DATA_PATH") or "data/verified_resources.json"
    ).strip()
    data_path_obj = Path(raw_data_path)
    if not data_path_obj.is_absolute():
        data_path_obj = (SERVICE_ROOT / data_path_obj).resolve()

    return RagSettings(
        qdrant_mode=qdrant_mode,
        qdrant_path=str(qdrant_path_obj),
        qdrant_url=(os.getenv("QDRANT_URL") or "").strip(),
        qdrant_api_key=(os.getenv("QDRANT_API_KEY") or "").strip(),
        qdrant_collection=(
            os.getenv("QDRANT_COLLECTION") or "hireus_learning_resources"
        ).strip(),
        embedding_model=(
            os.getenv("EMBEDDING_MODEL") or "intfloat/multilingual-e5-small"
        ).strip(),
        embedding_device=(os.getenv("EMBEDDING_DEVICE") or "auto").strip().lower(),
        rag_api_key=(os.getenv("RAG_API_KEY") or "").strip(),
        # Kẹp `score_threshold` trong đoạn [0.0, 1.0] để tránh truyền ngưỡng âm hoặc > 1 vào Qdrant COSINE.
        score_threshold=max(
            0.0, min(1.0, _parse_float(os.getenv("RAG_SCORE_THRESHOLD"), 0.35))
        ),
        auto_ingest_on_startup=_parse_bool(
            os.getenv("AUTO_INGEST_ON_STARTUP"), True
        ),
        resources_data_path=data_path_obj,
        host=(os.getenv("HOST") or "0.0.0.0").strip(),
        port=_parse_int(os.getenv("PORT"), 8000),
    )
