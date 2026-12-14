#!/usr/bin/env bash
# Script khởi chạy nhanh toàn bộ cụm dịch vụ Voice Mock Interview (VMI) trên máy cục bộ:
#   1. Whisper STT (FastAPI, cổng 8001)
#   2. VieNeu TTS (FastAPI, cổng 1920 — có thể tắt bằng --no-tts)
#   3. NestJS Backend (cổng 3000)
#   4. Mini Testbed UI (cổng 8080 — có thể tắt bằng --no-testbed khi nối Next.js)
# Nhấn Ctrl+C một lần để dừng gọn toàn bộ các tiến trình con.

set -euo pipefail

# Xác định thư mục backend dựa theo vị trí file script để chạy được từ bất kỳ đâu.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

ENABLE_TTS=true
ENABLE_TESTBED=true
USE_SUPABASE=false

# Hiển thị hướng dẫn sử dụng ngắn gọn bằng tiếng Việt.
print_help() {
  cat <<'EOF'
Cách dùng: ./scripts/start-vmi-local.sh [tùy chọn]

Tùy chọn:
  --no-tts      Bỏ qua VieNeu TTS (tiết kiệm RAM; Testbed dùng eSpeak NG dự phòng)
  --no-testbed  Chỉ chạy Whisper, VieNeu và NestJS (dùng khi phát triển Frontend Next.js)
  --supabase    Bật VMI_STORAGE_MODE=supabase và VMI_AUTH_MODE=supabase
  -h, --help    Hiển thị hướng dẫn này

Ví dụ:
  ./scripts/start-vmi-local.sh
  ./scripts/start-vmi-local.sh --no-tts
  ./scripts/start-vmi-local.sh --no-testbed --supabase
EOF
}

# Đọc tham số dòng lệnh.
for arg in "$@"; do
  case "$arg" in
    --no-tts) ENABLE_TTS=false ;;
    --no-testbed) ENABLE_TESTBED=false ;;
    --supabase) USE_SUPABASE=true ;;
    -h|--help)
      print_help
      exit 0
      ;;
    *)
      echo "[Lỗi] Tham số không hợp lệ: $arg" >&2
      print_help >&2
      exit 1
      ;;
  esac
done

# Kiểm tra tệp cấu hình bắt buộc của NestJS trước khi khởi động.
if [[ ! -f "$BACKEND_DIR/.env" ]]; then
  echo "[Lỗi] Thiếu tệp $BACKEND_DIR/.env. Hãy sao chép từ .env.example và điền API key." >&2
  exit 1
fi

# Cấu hình đường dẫn mặc định tới các venv và mẫu giọng đã cài sẵn trong scripts/bench/.
MODELS_DIR="${HF_HOME:-$BACKEND_DIR/scripts/bench/envs/models}"
WHISPER_VENV="${WHISPER_VENV:-$BACKEND_DIR/scripts/bench/envs/faster-whisper-small}"
VIENEU_VENV="${VIENEU_VENV:-$BACKEND_DIR/scripts/bench/envs/vieneu-turbo-fp32}"
REF_ALBA="${VIENEU_REF_ALBA:-$BACKEND_DIR/scripts/bench/out/preview/voixa/alba-en.wav}"
REF_NHAT_PHONG="${VIENEU_REF_NHAT_PHONG:-$BACKEND_DIR/scripts/bench/out/preview/voixa/nhat-phong.wav}"

# Tự động khôi phục symlink python 3.12 nếu venv trước đó trỏ vào /tmp đã bị xóa sau khi khởi động lại máy.
ensure_venv_python() {
  local venv_dir="$1"
  local py_link="$venv_dir/bin/python"
  if [[ -x "$py_link" ]]; then
    return 0
  fi
  if [[ ! -d "$venv_dir/bin" ]]; then
    return 1
  fi

  local candidate=""
  for path in \
    "$HOME/.local/share/uv/python/cpython-3.12-linux-x86_64-gnu/bin/python3.12" \
    "$HOME"/.local/share/uv/python/cpython-3.12*/bin/python3.12 \
    "$(command -v python3.12 2>/dev/null || true)"; do
    if [[ -n "$path" && -x "$path" ]]; then
      candidate="$path"
      break
    fi
  done

  if [[ -z "$candidate" ]]; then
    return 1
  fi

  echo "[Tự sửa] Khôi phục symlink Python cho $(basename "$venv_dir") -> $candidate"
  ln -sfn "$candidate" "$py_link"
  if [[ -f "$venv_dir/pyvenv.cfg" ]]; then
    local bin_dir
    bin_dir="$(dirname "$candidate")"
    sed -i "s|^home = .*|home = $bin_dir|" "$venv_dir/pyvenv.cfg"
  fi
  return 0
}

STT_PORT="${VMI_STT_PORT:-8001}"
TTS_PORT="${VMI_TTS_PORT:-1920}"
NEST_PORT="${PORT:-3000}"
TESTBED_PORT="${TESTBED_PORT:-8080}"

LOG_DIR="/tmp/hireus-vmi-logs"
mkdir -p "$LOG_DIR"

PIDS=()

# Dọn dẹp toàn bộ tiến trình con khi nhận tín hiệu dừng hoặc có lỗi khởi chạy.
cleanup() {
  local exit_code=$?
  trap - EXIT INT TERM
  if [[ ${#PIDS[@]} -gt 0 ]]; then
    echo ""
    echo "Đang dừng các dịch vụ VMI..."
    for pid in "${PIDS[@]}"; do
      if kill -0 "$pid" 2>/dev/null; then
        kill "$pid" 2>/dev/null || true
      fi
    done
    wait 2>/dev/null || true
  fi
  echo "Đã dừng toàn bộ dịch vụ."
  exit "$exit_code"
}
trap cleanup EXIT INT TERM

# Chờ một dịch vụ HTTP sẵn sàng (kiểm tra cả tiến trình còn sống để báo lỗi sớm).
wait_for_http() {
  local name="$1"
  local url="$2"
  local pid="$3"
  local log_file="$4"
  local timeout_sec="$5"
  local elapsed=0

  while (( elapsed < timeout_sec )); do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "[Lỗi] $name dừng bất thường. Xem log: $log_file" >&2
      tail -n 20 "$log_file" >&2 || true
      return 1
    fi
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      echo "[OK] $name đã sẵn sàng ($url)"
      return 0
    fi
    sleep 1
    elapsed=$((elapsed + 1))
  done

  echo "[Cảnh báo] $name quá thời gian chờ (${timeout_sec}s). Xem log: $log_file" >&2
  return 1
}

echo "=== Khởi chạy cụm dịch vụ HireUS VMI ==="
echo "Thư mục log: $LOG_DIR"

# 1. Khởi chạy Whisper STT nếu có venv sẵn (gọi trực tiếp python -m uvicorn để tránh lỗi shebang có dấu cách).
if ensure_venv_python "$WHISPER_VENV"; then
  echo "-> Đang bật Whisper STT (127.0.0.1:$STT_PORT)..."
  (
    cd "$BACKEND_DIR"
    HF_HOME="$MODELS_DIR" \
    HF_HUB_OFFLINE="${HF_HUB_OFFLINE:-1}" \
    WHISPER_DEVICE="${WHISPER_DEVICE:-cpu}" \
    VMI_AUDIO_MAX_BYTES="${VMI_AUDIO_MAX_BYTES:-15728640}" \
    VMI_AUDIO_MAX_DURATION_MS="${VMI_AUDIO_MAX_DURATION_MS:-195000}" \
    exec "$WHISPER_VENV/bin/python" -B -m uvicorn --app-dir services/stt-whisper main:app \
      --host 127.0.0.1 --port "$STT_PORT" --no-access-log
  ) >"$LOG_DIR/whisper.log" 2>&1 &
  WHISPER_PID=$!
  PIDS+=("$WHISPER_PID")
else
  echo "[Cảnh báo] Không tìm thấy Python 3.12 cho Whisper venv tại $WHISPER_VENV — bỏ qua STT." >&2
  WHISPER_PID=""
fi

# 2. Khởi chạy VieNeu TTS nếu được bật và đủ venv + mẫu giọng tham chiếu.
TTS_ENGINE="${VMI_TTS_ENGINE:-vieneu}"
VIENEU_PID=""
if [[ "$ENABLE_TTS" == true ]]; then
  if ensure_venv_python "$VIENEU_VENV" && [[ -f "$REF_ALBA" && -f "$REF_NHAT_PHONG" ]]; then
    echo "-> Đang bật VieNeu TTS (127.0.0.1:$TTS_PORT)..."
    (
      cd "$BACKEND_DIR"
      HF_HOME="$MODELS_DIR" \
      HF_HUB_OFFLINE="${HF_HUB_OFFLINE:-1}" \
      VIENEU_REF_ALBA="$REF_ALBA" \
      VIENEU_REF_NHAT_PHONG="$REF_NHAT_PHONG" \
      exec "$VIENEU_VENV/bin/python" -B -m uvicorn --app-dir services/tts-vieneu main:app \
        --host 127.0.0.1 --port "$TTS_PORT" --no-access-log
    ) >"$LOG_DIR/vieneu.log" 2>&1 &
    VIENEU_PID=$!
    PIDS+=("$VIENEU_PID")
  else
    echo "[Cảnh báo] Thiếu venv hoặc mẫu giọng VieNeu — chuyển sang chế độ dự phòng." >&2
    ENABLE_TTS=false
  fi
fi

# 3. Khởi chạy NestJS Backend.
STORAGE_MODE="${VMI_STORAGE_MODE:-memory}"
AUTH_MODE="${VMI_AUTH_MODE:-temp}"
if [[ "$USE_SUPABASE" == true ]]; then
  STORAGE_MODE="supabase"
  AUTH_MODE="supabase"
fi

echo "-> Đang bật NestJS Backend (127.0.0.1:$NEST_PORT, storage=$STORAGE_MODE, auth=$AUTH_MODE)..."
(
  cd "$BACKEND_DIR"
  HOST=127.0.0.1 \
  PORT="$NEST_PORT" \
  VMI_STORAGE_MODE="$STORAGE_MODE" \
  VMI_AUTH_MODE="$AUTH_MODE" \
  VMI_TTS_ENGINE="$TTS_ENGINE" \
  VIENEU_TTS_BASE_URL="http://127.0.0.1:$TTS_PORT" \
  WHISPER_STT_BASE_URL="http://127.0.0.1:$STT_PORT" \
  VMI_TAGGED_QUESTION_BANK_ENABLED="${VMI_TAGGED_QUESTION_BANK_ENABLED:-true}" \
  VMI_START_BANK_FALLBACK_ENABLED="${VMI_START_BANK_FALLBACK_ENABLED:-true}" \
  exec npm run start:dev
) >"$LOG_DIR/nestjs.log" 2>&1 &
NEST_PID=$!
PIDS+=("$NEST_PID")

# 4. Khởi chạy Mini Testbed UI nếu không tắt bằng --no-testbed.
TESTBED_PID=""
if [[ "$ENABLE_TESTBED" == true ]]; then
  echo "-> Đang bật Mini Testbed UI (127.0.0.1:$TESTBED_PORT)..."
  (
    cd "$BACKEND_DIR"
    TESTBED_PORT="$TESTBED_PORT" \
    BACKEND_URL="http://127.0.0.1:$NEST_PORT" \
    STT_URL="http://127.0.0.1:$STT_PORT" \
    exec python3 scripts/serve-testbed.py
  ) >"$LOG_DIR/testbed.log" 2>&1 &
  TESTBED_PID=$!
  PIDS+=("$TESTBED_PID")
fi

# Chờ các dịch vụ nạp xong model và sẵn sàng nhận yêu cầu.
if [[ -n "$WHISPER_PID" ]]; then
  wait_for_http "Whisper STT" "http://127.0.0.1:$STT_PORT/health" "$WHISPER_PID" "$LOG_DIR/whisper.log" 90
fi
if [[ -n "$VIENEU_PID" ]]; then
  wait_for_http "VieNeu TTS" "http://127.0.0.1:$TTS_PORT/health" "$VIENEU_PID" "$LOG_DIR/vieneu.log" 90
fi
# Kiểm tra route gốc công khai của NestJS để hoạt động đúng cả khi bật VMI_AUTH_MODE=supabase.
wait_for_http "NestJS Backend" "http://127.0.0.1:$NEST_PORT/" "$NEST_PID" "$LOG_DIR/nestjs.log" 60
if [[ -n "$TESTBED_PID" ]]; then
  wait_for_http "Testbed UI" "http://127.0.0.1:$TESTBED_PORT/health" "$TESTBED_PID" "$LOG_DIR/testbed.log" 15
fi

echo ""
echo "================================================================="
echo "HireUS VMI đã sẵn sàng!"
if [[ "$ENABLE_TESTBED" == true ]]; then
  echo "  Phòng phỏng vấn thử : http://localhost:$TESTBED_PORT"
fi
echo "  NestJS Backend API  : http://127.0.0.1:$NEST_PORT"
echo "  Xem log realtime    : tail -f $LOG_DIR/*.log"
echo "  Nhấn Ctrl+C để dừng toàn bộ dịch vụ."
echo "================================================================="

# Giữ script chạy cho đến khi người dùng nhấn Ctrl+C hoặc một dịch vụ thoát bất thường.
wait -n "${PIDS[@]}"
echo "[Cảnh báo] Một dịch vụ vừa dừng đột ngột. Kiểm tra log trong $LOG_DIR." >&2
exit 1
