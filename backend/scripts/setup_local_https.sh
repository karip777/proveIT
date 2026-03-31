#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CERT_DIR="$ROOT_DIR/certs/local-https"
CERT_FILE="$CERT_DIR/dev-cert.pem"
KEY_FILE="$CERT_DIR/dev-key.pem"

if ! command -v mkcert >/dev/null 2>&1; then
  echo "mkcert is required for trusted local HTTPS."
  echo "Install with: brew install mkcert nss"
  echo "Then rerun: npm run https:setup"
  exit 1
fi

mkdir -p "$CERT_DIR"

HOSTS=()
add_host() {
  local candidate="$1"
  if [[ -z "$candidate" ]]; then
    return
  fi
  for existing in "${HOSTS[@]-}"; do
    if [[ "$existing" == "$candidate" ]]; then
      return
    fi
  done
  HOSTS+=("$candidate")
}

add_host "localhost"
add_host "127.0.0.1"
add_host "::1"

LOCAL_HOSTNAME="$(scutil --get LocalHostName 2>/dev/null || true)"
if [[ -n "$LOCAL_HOSTNAME" ]]; then
  add_host "$LOCAL_HOSTNAME"
  add_host "$LOCAL_HOSTNAME.local"
fi

for iface in en0 en1; do
  add_host "$(ipconfig getifaddr "$iface" 2>/dev/null || true)"
done

if [[ -n "${LAN_IP:-}" ]]; then
  add_host "$LAN_IP"
fi

for extra_host in "$@"; do
  add_host "$extra_host"
done

echo "Installing local CA (mkcert -install)..."
mkcert -install

echo "Generating certificate for: ${HOSTS[*]}"
mkcert -cert-file "$CERT_FILE" -key-file "$KEY_FILE" "${HOSTS[@]}"

echo
echo "Created:"
echo "  cert: $CERT_FILE"
echo "  key : $KEY_FILE"
echo
echo "Run HTTPS dev server:"
echo "  npm run dev:https"
echo
echo "Try from iPhone (same Wi-Fi):"
for host in "${HOSTS[@]-}"; do
  if [[ "$host" == "localhost" || "$host" == "127.0.0.1" || "$host" == "::1" ]]; then
    continue
  fi
  echo "  https://$host:3000"
done
