#!/usr/bin/env bash
# ==============================================================================
# Script đồng bộ schema `public` và dữ liệu từ Supabase Cloud về PostgreSQL Local
# dành cho macOS / Linux (phiên bản shell tương thích với pull_local.ps1).
#
# Cách chạy từ thư mục `backend/`:
#   ./database/scripts/pull_local.sh
#
# Lưu ý an toàn:
# - Chỉ ghi đè schema `public` trong database chuyên dùng `hireus` có đánh dấu
#   `hireus_sync_meta.replica_v1` (tránh ghi nhầm vào database khác trên máy).
# - Chạy toàn bộ quá trình nạp vào local trong một transaction duy nhất; nếu có
#   lỗi sẽ rollback để bảo toàn bản snapshot local trước đó.
# ==============================================================================

set -euo pipefail

# Xác định thư mục chứa script, thư mục database và thư mục gốc backend (lùi 2 cấp từ scripts/).
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATABASE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKEND_DIR="$(cd "${DATABASE_DIR}/.." && pwd)"

# Tìm file .env theo thứ tự ưu tiên: backend/.env (chuẩn repo) rồi đến vị trí cũ backend/database/.env
ENV_FILE=""
if [[ -f "${BACKEND_DIR}/.env" ]]; then
  ENV_FILE="${BACKEND_DIR}/.env"
elif [[ -f "${DATABASE_DIR}/.env" ]]; then
  ENV_FILE="${DATABASE_DIR}/.env"
else
  echo "Lỗi: Không tìm thấy file .env tại ${BACKEND_DIR}/.env hoặc ${DATABASE_DIR}/.env." >&2
  exit 1
fi

# Đọc file .env bằng Python dạng văn bản thuần để giữ nguyên ký tự đặc biệt (như dấu !)
# trong mật khẩu và xuất cặp NUL-separated an toàn vào môi trường shell.
load_env_file() {
  local file_path="$1"
  while IFS= read -r -d '' entry; do
    local key="${entry%%=*}"
    local val="${entry#*=}"
    export "${key}=${val}"
  done < <(
    python3 - "$file_path" <<'PYEOF'
import re
import sys
from pathlib import Path

path = Path(sys.argv[1])
# Đọc từng biến dạng KEY=VALUE và giữ dòng gốc để báo đúng vị trí lỗi cấu hình.
pattern = re.compile(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$")
for line_no, raw_line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
    stripped = raw_line.strip()
    if not stripped or stripped.startswith("#"):
        continue
    match = pattern.match(raw_line)
    if not match:
        raise SystemExit(f"Sai cú pháp .env tại dòng {line_no}")
    key, value = match.group(1), match.group(2).strip()
    if len(value) >= 2 and value[0] in ("'", '"') and value[-1] == value[0]:
        value = value[1:-1]
    sys.stdout.buffer.write(f"{key}={value}\0".encode("utf-8"))
PYEOF
  )
}

load_env_file "${ENV_FILE}"

# Kiểm tra các biến cấu hình bắt buộc để kết nối Supabase nguồn và PostgreSQL local
SOURCE_HOST="${SUPABASE_DB_HOST:-}"
SOURCE_USER="${SUPABASE_DB_USER:-}"
SOURCE_PORT="${SUPABASE_DB_PORT:-5432}"
SOURCE_PASSWORD="${SUPABASE_DB_PASSWORD:-}"

LOCAL_USER="${LOCAL_DB_USER:-postgres}"
LOCAL_PORT="${LOCAL_DB_PORT:-5432}"
LOCAL_PASSWORD="${LOCAL_DB_PASSWORD:-}"
TARGET_DB="hireus"

if [[ -z "${SOURCE_HOST}" || -z "${SOURCE_USER}" ]]; then
  echo "Lỗi: Thiếu SUPABASE_DB_HOST hoặc SUPABASE_DB_USER trong ${ENV_FILE}." >&2
  exit 1
fi

# Tự dò thư mục chứa bộ công cụ PostgreSQL (pg_dump, pg_restore, psql) trên macOS / Linux
PG_BIN_DIR="${PG_BIN:-}"
if [[ -z "${PG_BIN_DIR}" ]]; then
  if command -v pg_dump >/dev/null 2>&1; then
    PG_BIN_DIR="$(dirname "$(command -v pg_dump)")"
  else
    for candidate in \
      /opt/homebrew/opt/postgresql@18/bin \
      /opt/homebrew/opt/postgresql@17/bin \
      /usr/local/opt/postgresql@18/bin \
      /usr/local/opt/postgresql@17/bin \
      /Applications/Postgres.app/Contents/Versions/latest/bin
    do
      if [[ -x "${candidate}/pg_dump" ]]; then
        PG_BIN_DIR="${candidate}"
        break
      fi
    done
  fi
fi

if [[ -z "${PG_BIN_DIR}" || ! -x "${PG_BIN_DIR}/pg_dump" || ! -x "${PG_BIN_DIR}/psql" ]]; then
  echo "Lỗi: Chưa tìm thấy pg_dump / psql. Hãy cài postgresql@18 hoặc cấu hình PG_BIN trong .env." >&2
  exit 1
fi

# Tạo thư mục tạm riêng để chứa file dump/SQL trung gian và tự động dọn sạch khi kết thúc
TMP_DIR="$(mktemp -d)"
# Xóa các bản dump tạm của lần chạy này sau khi nạp xong hoặc xảy ra lỗi.
cleanup() {
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

ARCHIVE_FILE="${TMP_DIR}/public.dump"
PRE_DATA_SQL="${TMP_DIR}/pre-data.sql"
DATA_SQL="${TMP_DIR}/data.sql"
POST_DATA_SQL="${TMP_DIR}/post-data.sql"
BEFORE_SQL="${TMP_DIR}/before.sql"
AFTER_DATA_SQL="${TMP_DIR}/after-data.sql"

# Bước 1: Tải toàn bộ cấu trúc và dữ liệu schema public từ Supabase Cloud về file dump
echo "Đang tải cấu trúc và dữ liệu từ Supabase (${SOURCE_HOST}:${SOURCE_PORT})..."
if [[ "${SOURCE_HOST}" == "127.0.0.1" || "${SOURCE_HOST}" == "localhost" ]]; then
  SRC_SSLMODE="prefer"
else
  SRC_SSLMODE="require"
fi

PGPASSWORD="${SOURCE_PASSWORD}" PGSSLMODE="${SRC_SSLMODE}" \
  "${PG_BIN_DIR}/pg_dump" \
    -h "${SOURCE_HOST}" \
    -p "${SOURCE_PORT}" \
    -U "${SOURCE_USER}" \
    -d postgres \
    --schema=public \
    --format=custom \
    --no-owner \
    --no-acl \
    --file="${ARCHIVE_FILE}"

# Bước 2: Tách file dump thành 3 phần pre-data, data, post-data để nạp an toàn sau khi dựng auth giả lập
"${PG_BIN_DIR}/pg_restore" --no-owner --no-acl --section=pre-data --file="${PRE_DATA_SQL}" "${ARCHIVE_FILE}"
"${PG_BIN_DIR}/pg_restore" --no-owner --no-acl --section=data --file="${DATA_SQL}" "${ARCHIVE_FILE}"
"${PG_BIN_DIR}/pg_restore" --no-owner --no-acl --section=post-data --file="${POST_DATA_SQL}" "${ARCHIVE_FILE}"

# Thiết lập tham số kết nối PostgreSQL Local
LOCAL_PSQL=("${PG_BIN_DIR}/psql" -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "${LOCAL_PORT}" -U "${LOCAL_USER}")
export PGPASSWORD="${LOCAL_PASSWORD}"
export PGSSLMODE="disable"

# Bước 3: Tạo database chuyên dùng 'hireus' kèm bảng đánh dấu an toàn nếu chưa tồn tại
DB_EXISTS="$("${LOCAL_PSQL[@]}" -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='${TARGET_DB}';")"
if [[ "${DB_EXISTS}" != "1" ]]; then
  echo "Khởi tạo database local '${TARGET_DB}'..."
  "${LOCAL_PSQL[@]}" -d postgres -c "CREATE DATABASE ${TARGET_DB} TEMPLATE template0 ENCODING 'UTF8';"
  "${LOCAL_PSQL[@]}" -d "${TARGET_DB}" -c \
    "CREATE SCHEMA hireus_sync_meta; CREATE TABLE hireus_sync_meta.replica_v1(id int PRIMARY KEY); INSERT INTO hireus_sync_meta.replica_v1 VALUES (1);"
fi

# Bước 4: Chuẩn bị script làm mới schema public và mô phỏng auth.users / auth.uid() / roles của Supabase
cat > "${BEFORE_SQL}" <<'SQLEOF'
-- Khóa đồng bộ và xác minh đúng database chuyên dùng trước khi làm mới schema public
SELECT pg_advisory_xact_lock(831702610);
DO $chk$
BEGIN
  IF current_database() <> 'hireus'
     OR NOT EXISTS (SELECT 1 FROM hireus_sync_meta.replica_v1 WHERE id = 1) THEN
    RAISE EXCEPTION 'Database đích không phải bản sao hireus hợp lệ';
  END IF;
END
$chk$;

DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY);
DELETE FROM auth.users;

-- Mô phỏng auth.uid() từ giá trị sub để có thể nạp các policy của Supabase ở local.
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $fn$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$fn$;

-- Bổ sung các role được policy tham chiếu khi cluster local chưa có các role này.
DO $roles$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', r);
    END IF;
  END LOOP;
END
$roles$;
SQLEOF

# Đảm bảo tồn tại schema public nếu file pre-data không tự sinh CREATE SCHEMA public
if ! grep -qE '^CREATE SCHEMA "?public"?;' "${PRE_DATA_SQL}"; then
  echo "CREATE SCHEMA IF NOT EXISTS public;" >> "${BEFORE_SQL}"
fi

# Sau khi nạp data public.users, chèn ID tương ứng vào auth.users để giữ toàn vẹn FK trước bước post-data
cat > "${AFTER_DATA_SQL}" <<'SQLEOF'
INSERT INTO auth.users(id)
SELECT id FROM public.users
ON CONFLICT (id) DO NOTHING;
SQLEOF

# Bước 5: Nạp toàn bộ snapshot vào database local trong một transaction duy nhất
echo "Đang nạp cấu trúc và dữ liệu vào 127.0.0.1:${LOCAL_PORT}/${TARGET_DB}..."
"${LOCAL_PSQL[@]}" -d "${TARGET_DB}" --single-transaction -q \
  -f "${BEFORE_SQL}" \
  -f "${PRE_DATA_SQL}" \
  -f "${DATA_SQL}" \
  -f "${AFTER_DATA_SQL}" \
  -f "${POST_DATA_SQL}"

echo "Đã đồng bộ thành công vào 127.0.0.1:${LOCAL_PORT}/${TARGET_DB}."
