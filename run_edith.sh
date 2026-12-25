#!/usr/bin/env bash
set -euo pipefail

# EDITH Cross-Platform Launcher (macOS & Linux)
# Launches Python Backend, Voice Worker, and React Native / Expo target.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV_PYTHON="$ROOT_DIR/.venv/bin/python"
BACKEND_PORT="${EDITH_PORT:-18425}"
METRO_PORT="${METRO_PORT:-8081}"
MODE="metro"
RELOAD="true"

for arg in "$@"; do
  case "$arg" in
    --desktop) MODE="desktop" ;;
    --android) MODE="android" ;;
    --ios) MODE="ios" ;;
    --metro-only) MODE="metro" ;;
    --no-reload) RELOAD="false" ;;
  esac
done

export EDITH_USER_NAME="${EDITH_USER_NAME:-Boss}"
export EDITH_USER_TITLE="${EDITH_USER_TITLE:-Boss}"
export EDITH_PORT="$BACKEND_PORT"
export EDITH_RELOAD="$RELOAD"

if [[ ! -x "$VENV_PYTHON" ]]; then
  echo "Error: Virtual environment python not found at $VENV_PYTHON" >&2
  exit 1
fi

mkdir -p "$ROOT_DIR/data"

BACKEND_PID=""
VOICE_PID=""
METRO_PID=""

cleanup() {
  echo ""
  echo "Shutting down EDITH services..."
  for pid in "$METRO_PID" "$VOICE_PID" "$BACKEND_PID"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  echo "[OK] EDITH services stopped cleanly."
}
trap cleanup EXIT INT TERM

echo "=========================================================="
echo "      E.D.I.T.H. - Even Dead, I'm The Hero"
echo "  Cross-Platform Launcher ($(uname -s))"
echo "=========================================================="

"$VENV_PYTHON" "$ROOT_DIR/backend/run_backend.py" &
BACKEND_PID=$!

"$VENV_PYTHON" "$ROOT_DIR/voice_worker/run_worker.py" &
VOICE_PID=$!

if command -v adb >/dev/null 2>&1; then
  while read -r dev state; do
    if [[ "$state" == "device" ]]; then
      adb -s "$dev" reverse "tcp:$BACKEND_PORT" "tcp:$BACKEND_PORT" >/dev/null 2>&1 || true
      adb -s "$dev" reverse "tcp:$METRO_PORT" "tcp:$METRO_PORT" >/dev/null 2>&1 || true
      echo "  [USB ADB] Forwarded ports $BACKEND_PORT & $METRO_PORT to $dev"
    fi
  done < <(adb devices | tail -n +2)
fi

cd "$ROOT_DIR/frontend"
case "$MODE" in
  desktop)
    echo "[3/3] Launching EDITH Expo Web Desktop (http://localhost:1420)..."
    npx expo start --web --port 1420
    ;;
  android)
    echo "[3/3] Starting Metro ($METRO_PORT) & launching Android..."
    npx react-native start --port "$METRO_PORT" --host 0.0.0.0 &
    METRO_PID=$!
    sleep 4
    npx react-native run-android --no-packager --active-arch-only
    wait "$METRO_PID"
    ;;
  ios)
    echo "[3/3] Starting Metro ($METRO_PORT) & launching iOS..."
    npx react-native start --port "$METRO_PORT" --host 0.0.0.0 &
    METRO_PID=$!
    sleep 4
    npx react-native run-ios --no-packager
    wait "$METRO_PID"
    ;;
  *)
    echo "[3/3] Launching React Native Metro Bundler on port $METRO_PORT..."
    npx react-native start --port "$METRO_PORT" --host 0.0.0.0
    ;;
esac
