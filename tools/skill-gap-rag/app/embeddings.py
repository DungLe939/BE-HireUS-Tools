"""Bộ sinh vector embedding cho tài liệu học tập và truy vấn Skill Gap."""

from __future__ import annotations

# Các kiểu tĩnh hỗ trợ giao diện trừu tượng giữa model thật và mock embedder.
from typing import (
    # Đối tượng bất kỳ (ví dụ SentenceTransformer nạp động lúc chạy).
    Any,
    # Kiểu dict chỉ đọc giúp tránh sửa nhầm dữ liệu bản ghi gốc.
    Mapping,
    # Hợp đồng giao diện (giống interface TS/Java) cho các lớp cài đặt.
    Protocol,
    # Kiểu danh sách chỉ đọc (list, tuple) truyền vào hàm.
    Sequence,
)


class EmbeddingProvider(Protocol):
    """Giao diện chuẩn cho bộ sinh embedding phục vụ tách rời khi kiểm thử.

    Mọi cài đặt (model thật hoặc mock trong unittest) đều cần `embed_query`
    cho câu truy vấn và `embed_passages` cho danh sách tài liệu lập chỉ mục.
    Dấu `...` báo cho Python biết đây chỉ là khuôn mẫu, cài đặt ở lớp con.
    """

    # `@property` cho phép đọc như biến (`embedder.model_name`).
    @property
    def model_name(self) -> str:
        """Tên mô hình embedding đang dùng."""
        ...

    @property
    def device(self) -> str:
        """Thiết bị suy luận thực tế (cuda, mps hoặc cpu)."""
        ...

    @property
    def dimension(self) -> int:
        """Số chiều vector đầu ra của mô hình."""
        ...

    def embed_query(self, text: str) -> list[float]:
        """Tạo vector cho câu truy vấn tìm kiếm tài liệu."""
        ...

    def embed_passages(self, texts: Sequence[str]) -> list[list[float]]:
        """Tạo vector hàng loạt cho danh sách văn bản tài liệu."""
        ...


def resolve_torch_device(preferred: str = "auto") -> str:
    """Tự động chọn GPU (CUDA / Apple MPS) khi khả dụng, mặc định về CPU.

    Thứ tự ưu tiên khi `preferred='auto'`: `cuda` (GPU Colab/server) -> `mps`
    (Apple Silicon) -> `cpu`. Không ép cứng `cuda` để chạy tốt trên máy Mac.
    """
    normalized = (preferred or "auto").strip().lower()
    # Nếu người dùng chỉ định rõ thiết bị (vd 'cpu'), tôn trọng tuyệt đối.
    if normalized != "auto":
        return normalized

    try:
        # Import `torch` trong hàm để tránh lỗi nếu môi trường thiếu PyTorch.
        import torch

        if torch.cuda.is_available():
            return "cuda"
        # Dùng `getattr` vì bản PyTorch tối giản có thể thiếu `backends.mps`.
        if (
            getattr(torch.backends, "mps", None)
            and torch.backends.mps.is_available()
        ):
            return "mps"
    except Exception:
        # Mọi lỗi phát hiện GPU (driver cũ, thiếu thư viện...) đều về CPU.
        pass
    return "cpu"


def build_resource_embedding_text(record: Mapping[str, Any]) -> str:
    """Ghép siêu dữ liệu tài liệu thành đoạn mô tả giàu ngữ nghĩa để nhúng.

    Không chỉ nhúng mỗi `title`, hàm ghép cả nhà cung cấp, mã chuẩn KB,
    feature keys, vai trò đích, từ khóa Việt-Anh và tóm tắt nội dung thật.

    Ví dụ bản ghi `FW_NESTJS` sẽ tạo văn bản nhiều dòng:
    `Title: NestJS Official Documentation\\nProvider: NestJS\\n...`
    """
    title = str(record.get("title") or "").strip()
    # Hỗ trợ cả hai quy ước snake_case (JSON) và camelCase (payload API).
    provider = str(
        record.get("provider_name") or record.get("providerName") or ""
    ).strip()
    relevance = str(
        record.get("relevance_note") or record.get("relevanceNote") or ""
    ).strip()
    # Lọc bỏ chuỗi rỗng ở các trường danh sách tránh sinh dòng nhãn thừa.
    canonical_codes = [
        str(code).strip()
        for code in (record.get("canonical_codes") or [])
        if str(code).strip()
    ]
    feature_keys = [
        str(key).strip()
        for key in (record.get("feature_keys") or [])
        if str(key).strip()
    ]
    target_roles = [
        str(role).strip().upper()
        for role in (record.get("target_roles") or [])
        if str(role).strip()
    ]
    keywords = [
        str(kw).strip()
        for kw in (record.get("keywords") or [])
        if str(kw).strip()
    ]
    # Bổ sung metadata làm giàu (`level`, `resource_type`, `language`,
    # `content_summary`) để vector phản ánh cả mục lục trang tài liệu thật.
    level = str(record.get("level") or "").strip()
    resource_type = str(record.get("resource_type") or "").strip()
    language = str(record.get("language") or "").strip()
    content_summary = str(record.get("content_summary") or "").strip()

    codes_str = ", ".join(canonical_codes)
    keys_str = ", ".join(feature_keys)
    roles_str = ", ".join(target_roles)
    keywords_str = ", ".join(keywords)
    parts = [
        f"Title: {title}" if title else "",
        f"Provider: {provider}" if provider else "",
        f"Type: {resource_type}" if resource_type else "",
        f"Level: {level}" if level else "",
        f"Language: {language}" if language else "",
        f"Canonical codes: {codes_str}" if canonical_codes else "",
        f"Feature keys: {keys_str}" if feature_keys else "",
        f"Target roles: {roles_str}" if target_roles else "",
        f"Keywords: {keywords_str}" if keywords else "",
        f"Note: {relevance}" if relevance else "",
        f"Summary: {content_summary}" if content_summary else "",
    ]
    # Chỉ nối các dòng có nội dung thật để vector không bị nhiễu dòng trống.
    return "\n".join(part for part in parts if part)


class SentenceTransformerEmbedder:
    """Wrapper SentenceTransformer (tự gắn prefix `query:`/`passage:` họ E5).

    Mô hình chỉ tải vào RAM/VRAM ở lần nhúng đầu (lazy-load) để việc import
    module nhanh và không làm nặng unit test khi chưa cần suy luận thật.
    """

    def __init__(
        # Tên model trên Hugging Face dùng mặc định nếu không cấu hình.
        self,
        model_name: str = "intfloat/multilingual-e5-small",
        # Thiết bị chạy ('auto', 'cuda', 'mps' hoặc 'cpu').
        device: str = "auto",
    ) -> None:
        self._model_name = model_name
        # Chốt thiết bị ngay lúc khởi tạo để `/health` báo được cả khi chưa nạp.
        self._device = resolve_torch_device(device)
        # Tham chiếu model đã nạp; giữ `None` cho tới lần gọi đầu tiên.
        self._model: Any = None
        # Đệm số chiều vector để không dò lại mỗi lần tạo collection Qdrant.
        self._dimension: int | None = None

    @property
    def model_name(self) -> str:
        """Trả tên mô hình embedding đang cấu hình."""
        return self._model_name

    @property
    def device(self) -> str:
        """Trả tên thiết bị chạy mô hình."""
        return self._device

    @property
    def dimension(self) -> int:
        """Trả kích thước vector của mô hình sau khi nạp.

        Một số model trả `None` từ `get_sentence_embedding_dimension()`; khi đó
        hàm tự mã hóa một chuỗi ngắn để đo chính xác độ dài vector đầu ra.
        """
        model = self._ensure_loaded()
        if self._dimension is None:
            raw_dim = model.get_sentence_embedding_dimension()
            if raw_dim is None:
                raw_dim = len(self.embed_query("dimension probe"))
            self._dimension = int(raw_dim)
        return self._dimension

    def _uses_e5_prefix(self) -> bool:
        """Kiểm tra model có thuộc họ E5 cần tiền tố 'query:'/'passage:'.

        Họ `intfloat/*e5*` được huấn luyện bất đối xứng: thiếu tiền tố sẽ làm
        tụt độ chính xác COSINE đáng kể.
        """
        lowered = self._model_name.lower()
        return "e5" in lowered

    def _ensure_loaded(self) -> Any:
        """Nạp lazy SentenceTransformer một lần duy nhất trong tiến trình."""
        if self._model is None:
            from sentence_transformers import SentenceTransformer

            # Tải trọng số từ Hugging Face (nếu chưa cache) và đưa lên thiết bị.
            self._model = SentenceTransformer(
                # Tên hoặc đường dẫn cục bộ tới mô hình embedding.
                self._model_name,
                # Đưa model lên GPU ('cuda'/'mps') hoặc 'cpu'.
                device=self._device,
            )
        return self._model

    def embed_query(self, text: str) -> list[float]:
        """Sinh vector chuẩn hóa L2 cho câu truy vấn tìm tài liệu.

        Bật `normalize_embeddings=True` để tích vô hướng khớp độ đo COSINE.
        """
        model = self._ensure_loaded()
        cleaned = (text or "").strip()
        # Ví dụ E5: 'NestJS | FW_NESTJS' -> 'query: NestJS | FW_NESTJS'.
        formatted = f"query: {cleaned}" if self._uses_e5_prefix() else cleaned
        # Biến chuỗi truy vấn thành mảng số thực để gửi sang Qdrant so khớp.
        vector = model.encode(
            # Chuỗi truy vấn đã gắn tiền tố `query:` (nếu là họ E5).
            formatted,
            # Chuẩn hóa độ dài vector về 1 (L2) để tính COSINE chính xác.
            normalize_embeddings=True,
            # Tắt thanh tiến trình vì chỉ mã hóa 1 câu rất nhanh.
            show_progress_bar=False,
        )
        # Ép từng phần tử về `float` thuần Python để serialize JSON an toàn.
        return [float(x) for x in vector.tolist()]

    def embed_passages(self, texts: Sequence[str]) -> list[list[float]]:
        """Sinh vector chuẩn hóa L2 hàng loạt cho danh sách tài liệu."""
        # Trả rỗng sớm để tránh gọi `model.encode([])` dễ lỗi ở một số bản.
        if not texts:
            return []
        model = self._ensure_loaded()
        formatted = [
            f"passage: {t.strip()}" if self._uses_e5_prefix() else t.strip()
            for t in texts
        ]
        # Mã hóa đồng loạt danh sách mô tả tài liệu thành ma trận vector.
        vectors = model.encode(
            # Danh sách văn bản đã gắn tiền tố `passage:` (nếu là họ E5).
            formatted,
            # Chuẩn hóa L2 đồng bộ với vector truy vấn ở `embed_query`.
            normalize_embeddings=True,
            # Không in thanh tiến trình làm rối log uvicorn.
            show_progress_bar=False,
        )
        return [[float(val) for val in row] for row in vectors.tolist()]
