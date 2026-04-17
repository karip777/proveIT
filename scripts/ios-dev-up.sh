#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
IOS_DIR="$ROOT_DIR/ios/ProveIT IOS"
CONFIG_XCCONFIG="$IOS_DIR/Config.xcconfig"
SECRETS_XCCONFIG="$IOS_DIR/Secrets.xcconfig"
CERT_FILE="$BACKEND_DIR/certs/local-https/dev-cert.pem"
KEY_FILE="$BACKEND_DIR/certs/local-https/dev-key.pem"
BACKEND_PORT=3000
HEALTH_URL="https://localhost:${BACKEND_PORT}/health"
CLOUDFLARE_URL_REGEX='https://[A-Za-z0-9.-]+\.trycloudflare\.com'
ANSI_RESET=$'\033[0m'
ANSI_BOLD=$'\033[1m'
ANSI_CYAN=$'\033[36m'

TEAM_ID_OVERRIDE=""
BUNDLE_ID_OVERRIDE=""
ALLOW_DEGRADED_BACKEND="false"

BACKEND_HEALTH_STATUS=""
PUBLIC_URL=""
API_BASE_URL=""
TUNNEL_PROTOCOL="quic"
TUNNEL_FALLBACK_USED="false"
STARTUP_GUIDANCE_PRINTED="false"

TMP_DIR=""
BACKEND_LOG=""
TUNNEL_LOG=""
BACKEND_PID=""
TUNNEL_PID=""
BACKEND_TAIL_PID=""
TUNNEL_TAIL_PID=""

usage() {
  cat <<'EOF'
Usage: ./scripts/ios-dev-up.sh [--team-id TEAM_ID] [--bundle-id BUNDLE_ID] [--allow-degraded]

Starts the local HTTPS backend, opens a Cloudflare quick tunnel to it,
and writes ios/ProveIT IOS/Secrets.xcconfig for iPhone testing.

Options:
  --team-id TEAM_ID       Override PROVEIT_DEVELOPMENT_TEAM in Secrets.xcconfig
  --bundle-id BUNDLE_ID   Override PROVEIT_BUNDLE_IDENTIFIER in Secrets.xcconfig
  --allow-degraded        Continue when /health returns 503 but the backend is serving
  --help                  Show this help message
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

read_xcconfig_setting() {
  local file_path="$1"
  local key="$2"
  if [[ ! -f "$file_path" ]]; then
    return 0
  fi

  sed -n "s/^${key}[[:space:]]*=[[:space:]]*//p" "$file_path" | tail -n 1
}

read_effective_setting() {
  local key="$1"
  local secrets_value=""
  local config_value=""

  secrets_value="$(read_xcconfig_setting "$SECRETS_XCCONFIG" "$key")"
  if [[ -n "$secrets_value" ]]; then
    printf '%s\n' "$secrets_value"
    return 0
  fi

  config_value="$(read_xcconfig_setting "$CONFIG_XCCONFIG" "$key")"
  printf '%s\n' "$config_value"
}

escape_xcconfig_value() {
  local value="$1"
  local slash_placeholder='$(PROVEIT_URL_SLASH)'
  printf '%s' "${value//\//${slash_placeholder}}"
}

normalize_api_url() {
  local raw_url="$1"
  local output

  if ! output="$(node - "$raw_url" 2>&1 <<'EOF'
const rawUrl = process.argv[2];

try {
  const url = new URL(rawUrl);

  if (url.protocol !== 'https:') {
    console.error(
      'Physical-device iOS development requires HTTPS. ' +
      'Refusing to write an insecure API_BASE_URL to Secrets.xcconfig.'
    );
    process.exit(2);
  }

  if (!url.hostname) {
    throw new Error('missing hostname');
  }

  if (url.pathname === '' || url.pathname === '/') {
    url.pathname = '/api/v1';
  } else if (url.pathname.endsWith('/')) {
    url.pathname = url.pathname.replace(/\/+$/, '');
  }

  const normalized = url.toString().replace(/\/$/, '');
  console.log(normalized);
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
  local http_code=""

  for ((i=1; i<=attempts; i++)); do
    http_code="$(
      curl \
        --silent \
        --show-error \
        --output /dev/null \
        --write-out '%{http_code}' \
        --insecure \
        "$HEALTH_URL" 2>/dev/null || true
    )"

    if [[ "$http_code" == "200" ]]; then
      BACKEND_HEALTH_STATUS="ok"
      return 0
    fi

    if [[ "$ALLOW_DEGRADED_BACKEND" == "true" && "$http_code" == "503" ]]; then
      BACKEND_HEALTH_STATUS="degraded"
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
  if [[ "$ALLOW_DEGRADED_BACKEND" == "true" ]]; then
    die "Backend readiness check failed. $HEALTH_URL did not return 200 or 503 in time."
  fi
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
      return 1
    fi

    sleep 1
  done

  return 1
}

write_secrets_xcconfig() {
  local api_url="$1"
  local team_id="$2"
  local bundle_id="$3"
  local escaped_api_url

  escaped_api_url="$(escape_xcconfig_value "$api_url")"

  {
    echo "// Generated by scripts/ios-dev-up.sh"
    echo "// This file is git-ignored."
    echo "API_BASE_URL = $escaped_api_url"
    if [[ -n "$team_id" ]]; then
      echo "PROVEIT_DEVELOPMENT_TEAM = $team_id"
    fi
    if [[ -n "$bundle_id" ]]; then
      echo "PROVEIT_BUNDLE_IDENTIFIER = $bundle_id"
    fi
  } >"$SECRETS_XCCONFIG"
}

tail_with_prefix() {
  local file_path="$1"
  local prefix="$2"
  tail -n +1 -F "$file_path" | sed -u "s/^/${prefix} /"
}

print_cloudflare_box() {
  local public_url="$1"
  local api_url="$2"
  local title="Cloudflare Tunnel"
  local public_label="Public URL: "
  local api_label="API URL:    "
  local max_content_width=${#title}
  local public_width=$(( ${#public_label} + ${#public_url} ))
  local api_width=$(( ${#api_label} + ${#api_url} ))
  local inner_width
  local border
  local public_padding=""
  local api_padding=""

  if (( public_width > max_content_width )); then
    max_content_width=$public_width
  fi
  if (( api_width > max_content_width )); then
    max_content_width=$api_width
  fi

  inner_width=$(( max_content_width + 2 ))
  printf -v border '%*s' "$inner_width" ''
  border="${border// /─}"
  printf -v public_padding '%*s' $(( max_content_width - public_width )) ''
  printf -v api_padding '%*s' $(( max_content_width - api_width )) ''

  echo
  printf '┌%s┐\n' "$border"
  printf '│ %s%*s │\n' "${ANSI_BOLD}${title}${ANSI_RESET}" $(( max_content_width - ${#title} )) ''
  printf '├%s┤\n' "$border"
  printf '│ %s%b%s%b%s │\n' "$public_label" "$ANSI_CYAN" "$public_url" "$ANSI_RESET" "$public_padding"
  printf '│ %s%b%s%b%s │\n' "$api_label" "$ANSI_CYAN" "$api_url" "$ANSI_RESET" "$api_padding"
  printf '└%s┘\n' "$border"
  echo
}

print_tunnel_failure_log() {
  echo >&2
  tail -n 40 "$TUNNEL_LOG" >&2 || true
}

print_active_tunnel_details() {
  local public_url="$1"
  local api_url="$2"

  print_cloudflare_box "$public_url" "$api_url"

  echo
  echo "Active API URL: $api_url"
  echo "Wrote local config: $SECRETS_XCCONFIG"
  if [[ -n "$TEAM_ID" ]]; then
    echo "Development team: $TEAM_ID"
    echo "Backend App Attest team: $TEAM_ID"
  fi
  if [[ -n "$BUNDLE_ID" ]]; then
    echo "Bundle identifier: $BUNDLE_ID"
    echo "Backend App Attest bundle: $BUNDLE_ID"
  fi
  echo

  if [[ "$STARTUP_GUIDANCE_PRINTED" != "true" ]]; then
    echo "Next steps:"
    echo "  1. Open Xcode:"
    echo "     open \"$IOS_DIR/ProveIT IOS.xcodeproj\""
    echo "  2. Run the app on your iPhone."
    echo "  3. Keep this script running while testing."
    echo "  4. Press Ctrl-C here when finished."
    echo
    STARTUP_GUIDANCE_PRINTED="true"
  fi
}

start_tunnel() {
  local protocol="$1"

  TUNNEL_PROTOCOL="$protocol"
  : >"$TUNNEL_LOG"

  echo "Starting Cloudflare quick tunnel (protocol: $protocol)..."
  (
    cd "$ROOT_DIR" &&
    cloudflared tunnel \
      --url "https://localhost:${BACKEND_PORT}" \
      --no-tls-verify \
      --no-autoupdate \
      --protocol "$protocol"
  ) >"$TUNNEL_LOG" 2>&1 &
  TUNNEL_PID="$!"
}

provision_tunnel() {
  local protocol="$1"

  start_tunnel "$protocol"

  if ! PUBLIC_URL="$(wait_for_tunnel_url)"; then
    print_tunnel_failure_log
    return 1
  fi

  API_BASE_URL="$(normalize_api_url "$PUBLIC_URL")"
  write_secrets_xcconfig "$API_BASE_URL" "$TEAM_ID" "$BUNDLE_ID"
  print_active_tunnel_details "$PUBLIC_URL" "$API_BASE_URL"
  return 0
}

fallback_to_http2() {
  echo "Warning: Cloudflare QUIC tunnel became unavailable. Retrying with HTTP/2..."

  if [[ -n "$TUNNEL_PID" ]]; then
    wait "$TUNNEL_PID" 2>/dev/null || true
  fi

  if ! provision_tunnel "http2"; then
    die "Cloudflare tunnel fallback to HTTP/2 failed."
  fi

  TUNNEL_FALLBACK_USED="true"
  echo "Warning: tunnel protocol switched to HTTP/2."
  echo "Warning: quick tunnel URLs change on restart; rerun the app if it was already open."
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
    --team-id)
      [[ $# -ge 2 ]] || die "--team-id requires a value."
      TEAM_ID_OVERRIDE="$2"
      shift 2
      ;;
    --bundle-id)
      [[ $# -ge 2 ]] || die "--bundle-id requires a value."
      BUNDLE_ID_OVERRIDE="$2"
      shift 2
      ;;
    --allow-degraded)
      ALLOW_DEGRADED_BACKEND="true"
      shift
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
require_command lsof "lsof is required to detect conflicting listeners on port $BACKEND_PORT."
require_command mkcert "Install with: brew install mkcert nss"
require_command cloudflared "Install with: brew install cloudflared"

if [[ ! -d "$BACKEND_DIR" ]]; then
  die "Backend directory not found at $BACKEND_DIR"
fi

if lsof -iTCP:"$BACKEND_PORT" -sTCP:LISTEN -n -P >/dev/null 2>&1; then
  die "Port $BACKEND_PORT is already in use. Stop the existing listener before running ./scripts/ios-dev-up.sh."
fi

if [[ ! -f "$CERT_FILE" || ! -f "$KEY_FILE" ]]; then
  echo "Local HTTPS certs not found. Running backend HTTPS setup..."
  (cd "$BACKEND_DIR" && npm run https:setup)
fi

TMP_DIR="$(mktemp -d)"
BACKEND_LOG="$TMP_DIR/backend.log"
TUNNEL_LOG="$TMP_DIR/tunnel.log"

TEAM_ID="${TEAM_ID_OVERRIDE:-$(read_effective_setting PROVEIT_DEVELOPMENT_TEAM)}"
BUNDLE_ID="${BUNDLE_ID_OVERRIDE:-$(read_effective_setting PROVEIT_BUNDLE_IDENTIFIER)}"

echo "Starting backend HTTPS dev server..."
(
  cd "$BACKEND_DIR" &&
  PORT="$BACKEND_PORT" \
  APPLE_TEAM_ID="$TEAM_ID" \
  APPLE_BUNDLE_ID="$BUNDLE_ID" \
  npm run dev:https
) >"$BACKEND_LOG" 2>&1 &
BACKEND_PID="$!"

wait_for_backend
if [[ "$BACKEND_HEALTH_STATUS" == "degraded" ]]; then
  echo "Backend responding at $HEALTH_URL (degraded)"
  echo "Warning: continuing because --allow-degraded was set."
  echo "Warning: backend routes that depend on Postgres/Supabase may still fail."
else
  echo "Backend ready at $HEALTH_URL"
fi

if ! provision_tunnel "quic"; then
  echo "Warning: Cloudflare QUIC tunnel startup failed. Falling back to HTTP/2..."
  if ! provision_tunnel "http2"; then
    die "Cloudflare tunnel could not be established over QUIC or HTTP/2."
  fi
  TUNNEL_FALLBACK_USED="true"
fi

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
    if [[ "$TUNNEL_PROTOCOL" == "quic" && "$TUNNEL_FALLBACK_USED" != "true" ]]; then
      fallback_to_http2
      continue
    fi

    wait "$TUNNEL_PID" || true
    die "Cloudflare tunnel process exited."
  fi

  sleep 1
done
