from __future__ import annotations
from pathlib import Path
import sys

TESTS_DIR = Path(__file__).resolve().parent
SERVICE_ROOT = TESTS_DIR.parent

# Chèn `TESTS_DIR` trước, `SERVICE_ROOT` sau để `SERVICE_ROOT` đứng đầu
# `sys.path`: vừa tìm được `from _bootstrap import ...` ở chế độ gói (`-t .`),
# vừa import được `app.*` và `eval.*` từ mọi thư mục làm việc.
for _path in (TESTS_DIR, SERVICE_ROOT):
    _path_str = str(_path)
    if _path_str not in sys.path:
        sys.path.insert(0, _path_str)

# Khai báo rõ các hằng số công khai khi các tệp test import từ `_bootstrap`.
__all__ = ["SERVICE_ROOT", "TESTS_DIR"]
