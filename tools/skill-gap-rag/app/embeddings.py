"""Bộ sinh vector embedding cho tài liệu học tập và truy vấn Skill Gap."""

from __future__ import annotations

# Các kiểu tĩnh hỗ trợ giao diện trừu tượng giữa model thật và mock embedder trong unit test
from typing import Any, Mapping, Protocol, Sequence


class EmbeddingProvider(Protocol):
    """Giao diện chuẩn cho bộ sinh embedding phục vụ tách rời logic khi kiểm thử.

    Mọi cài đặt (thật bằng SentenceTransformer hoặc giả lập trong unittest) đều phải cung cấp
    `embed_query` cho câu truy vấn và `embed_passages` cho danh sách tài liệu lập chỉ mục.
    """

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
    """Tự động chọn thiết bị GPU (CUDA / Apple MPS) khi khả dụng, mặc định lùi về CPU.

    Thứ tự ưu tiên khi `preferred='auto'`: `cuda` (GPU Colab/server) -> `mps` (GPU Apple Silicon)
    -> `cpu`. Không ép cứng `cuda` để cùng một mã nguồn chạy được cả trên máy Mac không có NVIDIA GPU.
    """
    normalized = (preferred or "auto").strip().lower()
    # Nếu người dùng chỉ định rõ thiết bị (ví dụ 'cpu' để tiết kiệm VRAM), tôn trọng tuyệt đối.
    if normalized != "auto":
        return normalized

    try:
        # Import `torch` bên trong hàm để các file chỉ cần hàm phụ trợ không bị lỗi nếu thiếu PyTorch.
        import torch

        if torch.cuda.is_available():
            return "cuda"
        # Kiểm tra thêm `getattr` vì một số bản PyTorch build tối giản không có thuộc tính `backends.mps`.
        if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            return "mps"
    except Exception:
        # Mọi lỗi phát hiện GPU (driver cũ, thiếu thư viện...) đều lùi an toàn về CPU.
        pass
    return "cpu"


def build_resource_embedding_text(record: Mapping[str, Any]) -> str:
    """Ghép siêu dữ liệu tài liệu thành đoạn mô tả giàu ngữ nghĩa để lập chỉ mục vector.

    Không chỉ nhúng mỗi `title`, hàm ghép cả tên nhà cung cấp, mã chuẩn KB, khóa nhóm feature,
    từ khóa song ngữ Việt–Anh và ghi chú liên quan để tìm kiếm ngữ nghĩa khớp tốt hơn với JD.

    Ví dụ bản ghi `FW_NESTJS` sẽ tạo thành văn bản nhiều dòng:
    `Title: NestJS Official Documentation\\nProvider: NestJS\\nCanonical codes: FW_NESTJS\\n...`
    """
    title = str(record.get("title") or "").strip()
    # Hỗ trợ cả hai quy ước khóa snake_case (trong JSON) và camelCase (khi nhận từ payload API).
    provider = str(record.get("provider_name") or record.get("providerName") or "").strip()
    relevance = str(
        record.get("relevance_note") or record.get("relevanceNote") or ""
    ).strip()
    # Lọc bỏ chuỗi rỗng ở các trường danh sách để không tạo ra dòng nhãn thừa kiểu 'Keywords: '.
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
    keywords = [
        str(kw).strip()
        for kw in (record.get("keywords") or [])
        if str(kw).strip()
    ]

    parts = [
        f"Title: {title}" if title else "",
        f"Provider: {provider}" if provider else "",
        f"Canonical codes: {', '.join(canonical_codes)}" if canonical_codes else "",
        f"Feature keys: {', '.join(feature_keys)}" if feature_keys else "",
        f"Keywords: {', '.join(keywords)}" if keywords else "",
        f"Note: {relevance}" if relevance else "",
    ]
    # Chỉ nối các dòng có nội dung thật để vector không bị nhiễu bởi dòng trống.
    return "\n".join(part for part in parts if part)


class SentenceTransformerEmbedder:
    """Wrapper dùng SentenceTransformer (tự thêm prefix `query:`/`passage:` với họ E5).

    Mô hình chỉ được tải vào RAM/VRAM khi có lệnh nhúng đầu tiên (lazy-load) nhằm giữ cho
    quá trình import module nhanh và không làm nặng unit test khi chưa cần suy luận thật.
    """

    def __init__(
        self,
        model_name: str = "intfloat/multilingual-e5-small",
        device: str = "auto",
    ) -> None:
        self._model_name = model_name
        # Chốt sẵn thiết bị đích ngay lúc khởi tạo để `/health` báo được trước hoặc sau khi load.
        self._device = resolve_torch_device(device)
        # Lưu tham chiếu mô hình đã nạp; giữ `None` tới khi `_ensure_loaded()` được gọi lần đầu.
        self._model: Any = None
        # Bộ nhớ đệm số chiều vector để không phải dò lại mỗi lần tạo collection Qdrant.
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

        Một số model tùy biến trả về `None` từ `get_sentence_embedding_dimension()`;
        khi đó hàm tự mã hóa một chuỗi ngắn để đo chính xác độ dài vector đầu ra.
        """
        model = self._ensure_loaded()
        if self._dimension is None:
            raw_dim = model.get_sentence_embedding_dimension()
            if raw_dim is None:
                raw_dim = len(self.embed_query("dimension probe"))
            self._dimension = int(raw_dim)
        return self._dimension

    def _uses_e5_prefix(self) -> bool:
        """Kiểm tra model có thuộc họ E5 cần tiền tố 'query:' và 'passage:' hay không.

        Các mô hình họ `intfloat/*e5*` được huấn luyện bất đối xứng: thiếu hai tiền tố này
        sẽ làm tụt chất lượng độ tương đồng COSINE đáng kể.
        """
        lowered = self._model_name.lower()
        return "e5" in lowered

    def _ensure_loaded(self) -> Any:
        """Nạp lazy mô hình SentenceTransformer một lần duy nhất trong vòng đời tiến trình."""
        if self._model is None:
            from sentence_transformers import SentenceTransformer

            self._model = SentenceTransformer(self._model_name, device=self._device)
        return self._model

    def embed_query(self, text: str) -> list[float]:
        """Sinh vector chuẩn hóa L2 cho câu truy vấn tìm tài liệu.

        Bật `normalize_embeddings=True` để tích vô hướng khớp chuẩn độ đo COSINE trên Qdrant.
        """
        model = self._ensure_loaded()
        cleaned = (text or "").strip()
        # Ví dụ với `multilingual-e5-small`: 'NestJS | FW_NESTJS' -> 'query: NestJS | FW_NESTJS'.
        formatted = f"query: {cleaned}" if self._uses_e5_prefix() else cleaned
        vector = model.encode(
            formatted,
            normalize_embeddings=True,
            show_progress_bar=False,
        )
        # Ép từng phần tử về `float` thuần Python để Pydantic/QdrantClient serialize JSON an toàn.
        return [float(x) for x in vector.tolist()]

    def embed_passages(self, texts: Sequence[str]) -> list[list[float]]:
        """Sinh vector chuẩn hóa L2 hàng loạt cho danh sách đoạn mô tả tài liệu."""
        # Trả danh sách rỗng sớm để không gọi `model.encode([])` dễ gây lỗi ở một số bản thư viện.
        if not texts:
            return []
        model = self._ensure_loaded()
        formatted = [
            f"passage: {t.strip()}" if self._uses_e5_prefix() else t.strip()
            for t in texts
        ]
        vectors = model.encode(
            formatted,
            normalize_embeddings=True,
            show_progress_bar=False,
        )
        return [[float(val) for val in row] for row in vectors.tolist()]
