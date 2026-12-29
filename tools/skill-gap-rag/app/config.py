"""Nạp và quản lý cấu hình môi trường cho dịch vụ Skill Gap RAG."""

# Cho phép dùng kiểu dữ liệu hiện đại (ví dụ `Path | None`) mà Python không
# đánh giá ngay lúc import.
from __future__ import annotations

# Các thư viện chuẩn phục vụ lớp cấu hình bất biến, biến môi trường và đường
# dẫn đa hệ điều hành.
# `dataclass`: decorator tự sinh `__init__`, `__repr__` cho lớp dữ liệu.
from dataclasses import dataclass
# `math`: kiểm tra giá trị float hữu hạn (`isfinite`) cho ngưỡng sparse.
import math
# `os`: đọc biến môi trường hệ thống (`os.getenv`).
import os
# `Path`: xử lý đường dẫn tệp an toàn trên macOS/Linux (Colab) lẫn Windows.
from pathlib import Path

# Đường dẫn thư mục gốc của dịch vụ `skill-gap-rag` (lùi lên 1 cấp từ file).
# Dùng làm mốc neo cho các đường dẫn tương đối (`.env`, `./qdrant_storage`,
# `data/verified_resources.json`) để dù chạy `uvicorn` từ root workspace,
# `backend/` hay Colab thì vẫn trỏ đúng tệp.
SERVICE_ROOT = Path(__file__).resolve().parent.parent


def _try_load_dotenv(env_path: Path) -> None:
    """Nạp tệp `.env` vào `os.environ` nếu tệp tồn tại và có `python-dotenv`.

    Không ném lỗi khi thiếu `python-dotenv` để môi trường kiểm thử thuần
    Python (chỉ dùng `unittest`) vẫn nạp được `app.config` bình thường.
    """
    # Nếu chưa tạo tệp `.env` (ví dụ Colab cấu hình qua `os.environ`), bỏ qua.
    if not env_path.is_file():
        return
    try:
        from dotenv import load_dotenv
    except ImportError:
        # Không cài `python-dotenv` thì chỉ đọc biến môi trường có sẵn.
        return
    # Đọc từng dòng KEY=VALUE trong `.env` và nạp vào tiến trình hiện tại.
    load_dotenv(
        # Đường dẫn tuyệt đối tới tệp `.env` cần nạp.
        dotenv_path=env_path,
        # Giữ nguyên biến đã đặt sẵn từ Colab/Docker, không cho `.env` ghi đè.
        override=False,
    )


def _parse_bool(raw: str | None, default: bool) -> bool:
    """Chuyển chuỗi 'true'/'1'/'yes'/'on' sang bool, giữ mặc định nếu rỗng.

    Không dùng `bool(raw)` vì trong Python mọi chuỗi khác rỗng (kể cả `'false'`
    hay `'0'`) đều cho kết quả `True`, dễ gây bật nhầm tính năng.
    """
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _parse_float(raw: str | None, default: float) -> float:
    """Chuyển chuỗi biến môi trường sang float, lùi về `default` nếu lỗi."""
    if raw is None or not raw.strip():
        return default
    try:
        return float(raw.strip())
    except ValueError:
        return default


def _parse_optional_float(raw: str | None) -> float | None:
    """Đọc ngưỡng điểm sparse từ biến môi trường.

    Ví dụ: `"2.5"` → `2.5`, `"-0.5"` → `0.0`, `""` → `None`.
    """
    # Để trống nghĩa là không lọc theo điểm sparse.
    if raw is None or not raw.strip():
        return None

    # Bỏ qua chuỗi lỗi như `"abc"` để vẫn khởi động được dịch vụ.
    try:
        val = float(raw.strip())
    except ValueError:
        return None

    # `float()` chấp nhận `nan` và `inf`, nhưng Qdrant cần ngưỡng hữu hạn.
    if not math.isfinite(val):
        return None

    # Chặn ngưỡng âm. Điểm BM25/IDF có thể vượt 1.0.
    return max(0.0, val)


def _parse_int(raw: str | None, default: int) -> int:
    """Chuyển chuỗi biến môi trường sang int, lùi về `default` nếu lỗi."""
    if raw is None or not raw.strip():
        return default
    try:
        return int(raw.strip())
    except ValueError:
        return default


# `@dataclass(frozen=True)` tự sinh `__init__` từ các thuộc tính bên dưới và
# khóa cứng đối tượng để mọi nơi chỉ đọc cấu hình, không sửa nhầm lúc chạy.
@dataclass(frozen=True)
class RagSettings:
    """Tập hợp bất biến toàn bộ tham số vận hành FastAPI + Qdrant RAG."""

    # Chế độ Qdrant: 'memory' (RAM), 'local' (đĩa/Drive) hoặc 'cloud'.
    qdrant_mode: str
    # Đường dẫn tuyệt đối thư mục lưu vector khi dùng `qdrant_mode='local'`.
    qdrant_path: str
    # URL cụm Qdrant Cloud (bắt buộc khi `qdrant_mode='cloud'`).
    qdrant_url: str
    # Khóa API của Qdrant Cloud; để trống nếu cụm không bật xác thực.
    qdrant_api_key: str
    # Tên collection chứa vector tài liệu học tập trong Qdrant.
    qdrant_collection: str
    # Tên model SentenceTransformer để vector hóa tài liệu và truy vấn.
    embedding_model: str
    # Thiết bị suy luận ưu tiên: 'auto' (cuda -> mps -> cpu), 'cuda', 'mps'.
    embedding_device: str
    # Khóa bảo mật cho header `X-API-Key`; để trống nếu mở tự do.
    rag_api_key: str
    # Ngưỡng COSINE tối thiểu [0.0, 1.0] cho Tầng 2 và Tầng 3.
    score_threshold: float
    # Khi True, nếu Tầng 1 đã có kết quả `canonical_code` thì không mở rộng.
    strict_canonical_match: bool
    # Nếu True và collection rỗng lúc khởi động, tự nạp JSON hạt giống.
    auto_ingest_on_startup: bool
    # Đường dẫn tuyệt đối tới tệp JSON dữ liệu hạt giống tài liệu học tập.
    resources_data_path: Path
    # Địa chỉ bind socket của Uvicorn ('0.0.0.0' để tunnel/Docker gọi vào).
    host: str
    # Cổng TCP của Uvicorn (mặc định 8000).
    port: int
    # Bật tìm theo ngữ nghĩa và từ khóa, rồi gộp thứ hạng bằng RRF.
    hybrid_enabled: bool = True
    # Điểm sparse tối thiểu ở tầng 2 và 3. `None` bỏ lọc theo điểm.
    sparse_score_threshold: float | None = None


def load_settings(env_file: Path | None = None) -> RagSettings:
    """Đọc cấu hình từ môi trường (kèm `.env` nếu có) và chuẩn hóa biên.

    Hàm luôn bảo đảm `qdrant_mode` thuộc 3 giá trị hợp lệ, `score_threshold`
    nằm trong `[0.0, 1.0]` và đường dẫn tương đối neo theo `SERVICE_ROOT`.
    """
    # Nạp `.env` mặc định tại `skill-gap-rag/.env` nếu không truyền riêng.
    _try_load_dotenv(env_file or (SERVICE_ROOT / ".env"))

    # Chuẩn hóa chế độ Qdrant; nếu gõ sai thì lùi về 'memory' thay vì crash.
    qdrant_mode = (os.getenv("QDRANT_MODE") or "memory").strip().lower()
    if qdrant_mode not in {"memory", "local", "cloud"}:
        qdrant_mode = "memory"

    # Nếu `QDRANT_PATH` tương đối (vd './qdrant_storage'), neo theo
    # `SERVICE_ROOT`. Nếu tuyệt đối (vd đường dẫn Google Drive Colab), giữ.
    raw_qdrant_path = (os.getenv("QDRANT_PATH") or "./qdrant_storage").strip()
    qdrant_path_obj = Path(raw_qdrant_path)
    if not qdrant_path_obj.is_absolute():
        qdrant_path_obj = (SERVICE_ROOT / qdrant_path_obj).resolve()

    # Tương tự, chuẩn hóa đường dẫn tệp dữ liệu hạt giống.
    raw_data_path = (
        os.getenv("RESOURCES_DATA_PATH") or "data/verified_resources.json"
    ).strip()
    data_path_obj = Path(raw_data_path)
    if not data_path_obj.is_absolute():
        data_path_obj = (SERVICE_ROOT / data_path_obj).resolve()

    # Đóng gói toàn bộ biến đã chuẩn hóa; `lifespan` trong `main.py` sẽ lưu
    # đối tượng này vào `app.state.settings` để mọi endpoint dùng chung.
    return RagSettings(
        # Chế độ kho vector: 'memory' (RAM), 'local' (đĩa) hoặc 'cloud'.
        qdrant_mode=qdrant_mode,
        # Thư mục lưu dữ liệu Qdrant trên đĩa khi `qdrant_mode='local'`.
        qdrant_path=str(qdrant_path_obj),
        # Địa chỉ HTTPS cụm Qdrant Cloud (chỉ dùng khi `qdrant_mode='cloud'`).
        qdrant_url=(os.getenv("QDRANT_URL") or "").strip(),
        # Khóa bí mật truy cập Qdrant Cloud (nếu có).
        qdrant_api_key=(os.getenv("QDRANT_API_KEY") or "").strip(),
        # Tên bảng/collection trong Qdrant chứa vector tài liệu học tập.
        qdrant_collection=(
            os.getenv("QDRANT_COLLECTION") or "hireus_learning_resources"
        ).strip(),
        # Tên mô hình embedding; mặc định hỗ trợ song ngữ Việt - Anh.
        embedding_model=(
            os.getenv("EMBEDDING_MODEL") or "intfloat/multilingual-e5-small"
        ).strip(),
        # Phần cứng chạy AI: 'auto' tự tìm GPU trước, không có thì dùng CPU.
        embedding_device=(
            os.getenv("EMBEDDING_DEVICE") or "auto"
        ).strip().lower(),
        # Khóa cho header `X-API-Key`; rỗng nghĩa là mở tự do.
        rag_api_key=(os.getenv("RAG_API_KEY") or "").strip(),
        # Kẹp ngưỡng trong [0.0, 1.0] (mặc định 0.55) cho Tầng 2 và Tầng 3.
        score_threshold=max(
            0.0,
            min(1.0, _parse_float(os.getenv("RAG_SCORE_THRESHOLD"), 0.55)),
        ),
        # Mặc định True để không bù nhầm link khác khi đã khớp mã chuẩn KB.
        strict_canonical_match=_parse_bool(
            os.getenv("RAG_STRICT_CANONICAL_MATCH"),
            True,
        ),
        # Mặc định True để Colab RAM tự nạp dữ liệu JSON khi FastAPI khởi động.
        auto_ingest_on_startup=_parse_bool(
            os.getenv("AUTO_INGEST_ON_STARTUP"),
            True,
        ),
        # Đường dẫn tuyệt đối tới `verified_resources.json`.
        resources_data_path=data_path_obj,
        # Lắng nghe trên mọi card mạng để tunnel Cloudflare/ngrok gọi vào được.
        host=(os.getenv("HOST") or "0.0.0.0").strip(),
        # Cổng chạy dịch vụ FastAPI (mặc định 8000).
        port=_parse_int(os.getenv("PORT"), 8000),
        # Bật Hybrid mặc định nếu biến môi trường chưa được đặt.
        hybrid_enabled=_parse_bool(os.getenv("RAG_HYBRID_ENABLED"), True),
        # Đọc ngưỡng sparse riêng. Để trống thì vẫn tìm theo từ khóa.
        sparse_score_threshold=_parse_optional_float(
            os.getenv("RAG_SPARSE_SCORE_THRESHOLD")
        ),
    )
