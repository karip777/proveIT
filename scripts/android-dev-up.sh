#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
ANDROID_DIR="$ROOT_DIR/android"
LOCAL_PROPERTIES="$ANDROID_DIR/local.properties"
CERT_FILE="$BACKEND_DIR/certs/local-https/dev-cert.pem"
KEY_FILE="$BACKEND_DIR/certs/local-https/dev-key.pem"
HEALTH_URL="https://localhost:3000/health"
CLOUDFLARE_URL_REGEX='https://[A-Za-z0-9.-]+\.trycloudflare\.com'

SDK_DIR_OVERRIDE=""

TMP_DIR=""
BACKEND_LOG=""
TUNNEL_LOG=""
BACKEND_PID=""
TUNNEL_PID=""
BACKEND_TAIL_PID=""
TUNNEL_TAIL_PID=""

usage() {
  cat <<'EOF'
Usage: ./scripts/android-dev-up.sh [--sdk-dir PATH]

Starts the local HTTPS backend, opens a Cloudflare quick tunnel to it,
and writes android/local.properties for Android emulator or device testing.

Options:
  --sdk-dir PATH   Override the Android SDK root used by android-dev-setup.sh
  --help           Show this help message
EOF
}

die() {
  echo "Error: $*" >&2
  exit 1
}

require_command() {
  local command_name="$1"
  local install_hint="$2"
  if ! command -v "$command_name" >/dev/null 2>&1; then
    die "$command_name is required. $install_hint"
  fi
}

normalize_api_url() {
  local raw_url="$1"
  local output

  if ! output="$(node - "$raw_url" 2>&1 <<'EOF'
const rawUrl = process.argv[2];

try {
  const url = new URL(rawUrl);

  if (url.protocol !== 'https:') {
    throw new Error('cloudflare tunnel URL must use https');
  }

  if (!url.hostname) {
    throw new Error('missing hostname');
  }

  if (url.pathname === '' || url.pathname === '/') {
    url.pathname = '/api/v1/';
  } else if (!url.pathname.endsWith('/')) {
    url.pathname = `${url.pathname}/`;
  }

  console.log(url.toString());
} catch (error) {
  console.error(`Malformed Cloudflare tunnel URL: ${rawUrl}`);
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
EOF
)"; then
    die "$output"
  fi

  printf '%s\n' "$output"
}

wait_for_backend() {
  local attempts=60

  for ((i=1; i<=attempts; i++)); do
    if curl --silent --show-error --fail --insecure "$HEALTH_URL" >/dev/null 2>&1; then
      return 0
    fi

    if [[ -n "$BACKEND_PID" ]] && ! kill -0 "$BACKEND_PID" 2>/dev/null; then
      echo >&2
      tail -n 40 "$BACKEND_LOG" >&2 || true
      die "Backend process exited before $HEALTH_URL became ready."
    fi

    sleep 1
  done

  echo >&2
  tail -n 40 "$BACKEND_LOG" >&2 || true
  die "Backend readiness check failed. $HEALTH_URL did not become ready in time."
}

wait_for_tunnel_url() {
  local attempts=60
  local tunnel_url=""

  for ((i=1; i<=attempts; i++)); do
    tunnel_url="$(grep -Eo "$CLOUDFLARE_URL_REGEX" "$TUNNEL_LOG" | head -n 1 || true)"
    if [[ -n "$tunnel_url" ]]; then
      printf '%s\n' "$tunnel_url"
      return 0
    fi

    if [[ -n "$TUNNEL_PID" ]] && ! kill -0 "$TUNNEL_PID" 2>/dev/null; then
      echo >&2
      tail -n 40 "$TUNNEL_LOG" >&2 || true
      die "Cloudflare tunnel exited before emitting a public URL."
    fi

    sleep 1
  done

  echo >&2
  tail -n 40 "$TUNNEL_LOG" >&2 || true
  die "Timed out waiting for a Cloudflare quick tunnel URL."
}

tail_with_prefix() {
  local file_path="$1"
  local prefix="$2"
  tail -n +1 -F "$file_path" | sed -u "s/^/${prefix} /"
}

cleanup() {
  local exit_code=$?
  trap - EXIT INT TERM

  for pid_var in BACKEND_TAIL_PID TUNNEL_TAIL_PID TUNNEL_PID BACKEND_PID; do
    local pid="${!pid_var:-}"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done

  for pid_var in BACKEND_TAIL_PID TUNNEL_TAIL_PID TUNNEL_PID BACKEND_PID; do
    local pid="${!pid_var:-}"
    if [[ -n "$pid" ]]; then
      wait "$pid" 2>/dev/null || true
    fi
  done

  if [[ -n "$TMP_DIR" && -d "$TMP_DIR" ]]; then
    rm -rf "$TMP_DIR"
  fi

  exit "$exit_code"
}

trap cleanup EXIT INT TERM

while [[ $# -gt 0 ]]; do
  case "$1" in
    --sdk-dir)
      [[ $# -ge 2 ]] || die "--sdk-dir requires a value."
      SDK_DIR_OVERRIDE="$2"
      shift 2
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      die "Unknown argument: $1. Run with --help for usage."
      ;;
  esac
done

require_command npm "Install Node.js 20+ from https://nodejs.org/."
require_command node "Install Node.js 20+ from https://nodejs.org/."
require_command curl "curl is required to perform readiness checks."
require_command lsof "lsof is required to detect conflicting listeners on port 3000."
require_command mkcert "Install with: brew install mkcert nss"
require_command cloudflared "Install with: brew install cloudflared"

if [[ ! -d "$BACKEND_DIR" ]]; then
  die "Backend directory not found at $BACKEND_DIR"
fi

if lsof -iTCP:3000 -sTCP:LISTEN -n -P >/dev/null 2>&1; then
  die "Port 3000 is already in use. Stop the existing listener before running ./scripts/android-dev-up.sh."
fi

if [[ ! -f "$CERT_FILE" || ! -f "$KEY_FILE" ]]; then
  echo "Local HTTPS certs not found. Running backend HTTPS setup..."
  (cd "$BACKEND_DIR" && npm run https:setup)
fi

TMP_DIR="$(mktemp -d)"
BACKEND_LOG="$TMP_DIR/backend.log"
TUNNEL_LOG="$TMP_DIR/tunnel.log"

echo "Starting backend HTTPS dev server..."
(cd "$BACKEND_DIR" && npm run dev:https) >"$BACKEND_LOG" 2>&1 &
BACKEND_PID="$!"

wait_for_backend
echo "Backend ready at $HEALTH_URL"

echo "Starting Cloudflare quick tunnel..."
(
  cd "$ROOT_DIR" &&
  cloudflared tunnel --url https://localhost:3000 --no-tls-verify --no-autoupdate
) >"$TUNNEL_LOG" 2>&1 &
TUNNEL_PID="$!"

PUBLIC_URL="$(wait_for_tunnel_url)"
API_BASE_URL="$(normalize_api_url "$PUBLIC_URL")"
APP_BASE_URL="${PUBLIC_URL%/}"

echo "Configuring Android local properties..."
SETUP_ARGS=(--api-base-url "$API_BASE_URL" --app-base-url "$APP_BASE_URL")
if [[ -n "$SDK_DIR_OVERRIDE" ]]; then
  SETUP_ARGS+=(--sdk-dir "$SDK_DIR_OVERRIDE")
fi
"$ROOT_DIR/scripts/android-dev-setup.sh" "${SETUP_ARGS[@]}"

echo
echo "Active API URL: $API_BASE_URL"
echo "Active app URL: $APP_BASE_URL"
echo "Wrote local config: $LOCAL_PROPERTIES"
echo
echo "Next steps:"
echo "  1. Open Android Studio:"
echo "     open -a \"Android Studio\" \"$ANDROID_DIR\""
echo "  2. Run the app on your emulator or Android device."
echo "  3. Keep this script running while testing."
echo "  4. Shared verify links will use the Cloudflare tunnel URL."
echo "  5. Press Ctrl-C here when finished."
echo

tail_with_prefix "$BACKEND_LOG" "[backend]" &
BACKEND_TAIL_PID="$!"
tail_with_prefix "$TUNNEL_LOG" "[tunnel]" &
TUNNEL_TAIL_PID="$!"

while true; do
  if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    wait "$BACKEND_PID" || true
    die "Backend process exited."
  fi

  if ! kill -0 "$TUNNEL_PID" 2>/dev/null; then
    wait "$TUNNEL_PID" || true
    die "Cloudflare tunnel process exited."
  fi

  sleep 1
done
