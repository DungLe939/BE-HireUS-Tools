"""Gói đánh giá chất lượng truy xuất offline cho dịch vụ Skill Gap RAG.

Chỉ dùng thư viện chuẩn Python để có thể chạy unit test ngay trên mọi máy
mà không cần cài PyTorch, `sentence-transformers` hay `qdrant-client`.
"""

# Cho phép dùng type hint hiện đại (`dict[str, Any]`, `set[str] | frozenset`).
from __future__ import annotations

# Nhóm module nội bộ: xuất sẵn các hàm chấm điểm và tổng hợp báo cáo chính.
# Dùng relative import (`.metrics`) để tránh báo lỗi trên IDE/Pylance khi mở
# workspace ở thư mục gốc `HireUS-Tools/`.
from .metrics import (
    aggregate_report,  # Gom điểm toàn cục, theo category và độ trễ.
    evaluate_query_result,  # Chấm trọn bộ chỉ số cho một câu hỏi.
    false_positive_rate,  # Tỷ lệ câu bẫy ngoài kho vẫn bị lọt kết quả.
    hit_rate_at_k,  # Có vớt trúng ít nhất 1 tài liệu đúng trong Top K không.
    ndcg_at_k,  # Chất lượng xếp hạng có xét độ sát 0/1/2 và vị trí.
    percentile,  # Tính phân vị độ trễ (ví dụ P95 latency).
    precision_at_k,  # Độ sạch của danh sách Top K trả về.
    recall_at_k,  # Tỷ lệ tài liệu đúng vớt được trong Top K.
    reciprocal_rank,  # Nghịch đảo thứ hạng của tài liệu đúng đầu tiên.
)

# Khai báo tường minh giao diện công khai khi dùng `from eval import *`.
__all__ = [
    "aggregate_report",
    "evaluate_query_result",
    "false_positive_rate",
    "hit_rate_at_k",
    "ndcg_at_k",
    "percentile",
    "precision_at_k",
    "recall_at_k",
    "reciprocal_rank",
]
