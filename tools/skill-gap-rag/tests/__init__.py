"""Khởi tạo gói `tests` cho dịch vụ Skill Gap RAG.

Khi chạy `unittest discover` theo chế độ gói (ví dụ cờ `-t .`), Python nạp
`tests/__init__.py` trước các tệp `test_*.py`. Tệp này chỉ chuyển tiếp sang
`._bootstrap` để tái sử dụng duy nhất một nơi cấu hình `sys.path`.
"""

from __future__ import annotations
from ._bootstrap import SERVICE_ROOT, TESTS_DIR

# Khai báo rõ các hằng số công khai xuất từ gói `tests`.
__all__ = ["SERVICE_ROOT", "TESTS_DIR"]