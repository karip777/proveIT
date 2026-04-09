#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_PATH="$ROOT_DIR/ios/ProveIT IOS/ProveIT IOS.xcodeproj"
SCHEME="ProveIT IOS"

usage() {
  cat <<'EOF'
Usage: ./scripts/ios-test.sh

Runs the iOS XCTest suite and a simulator build from the repo root using the
checked-in Xcode project and shared scheme.

Environment:
  PROVEIT_IOS_TEST_DESTINATION  Optional explicit xcodebuild destination.
                                Example: platform=iOS Simulator,OS=latest,name=iPhone 17
EOF
}

die() {
  echo "Error: $*" >&2
  exit 1
}

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  usage
  exit 0
fi

command -v xcodebuild >/dev/null 2>&1 || die "xcodebuild is required. Install Xcode first."
[[ -d "$PROJECT_PATH" ]] || die "Xcode project not found at $PROJECT_PATH"

show_destinations() {
  xcodebuild -showdestinations \
    -project "$PROJECT_PATH" \
    -scheme "$SCHEME"
}

find_sim_destination() {
  local destinations line os name

  destinations="$(show_destinations 2>&1 || true)"
  line="$(printf '%s\n' "$destinations" | awk '/platform:iOS Simulator/ && /OS:/ && /name:iPhone/ { print; exit }')"

  if [[ -z "$line" ]]; then
    line="$(printf '%s\n' "$destinations" | awk '/platform:iOS Simulator/ && /OS:/ { print; exit }')"
  fi

  if [[ -n "$line" ]]; then
    os="$(printf '%s\n' "$line" | sed -E 's/.*OS:([^,}]+).*/\1/' | xargs)"
    name="$(printf '%s\n' "$line" | sed -E 's/.*name:([^}]*)}.*/\1/' | xargs)"

    [[ -n "$os" ]] || die "Failed to parse simulator OS from: $line"
    [[ -n "$name" ]] || die "Failed to parse simulator name from: $line"

    printf 'platform=iOS Simulator,OS=%s,name=%s\n' "$os" "$name"
    return
  fi

  # Fallback: discover a simulator via simctl when xcodebuild cannot resolve
  # scheme destinations (e.g. missing xcconfig on CI).
  local runtime device_name
  runtime="$(xcrun simctl list runtimes -j 2>/dev/null \
    | python3 -c "import sys,json; rs=[r for r in json.load(sys.stdin)['runtimes'] if r['isAvailable'] and 'iOS' in r['name']]; print(rs[-1]['identifier'] if rs else '')" 2>/dev/null || true)"

  if [[ -z "$runtime" ]]; then
    die "No available iOS Simulator destination found for scheme \"$SCHEME\"."
  fi

  device_name="$(xcrun simctl list devices "$runtime" -j 2>/dev/null \
    | python3 -c "import sys,json; ds=json.load(sys.stdin)['devices']; iphones=[d['name'] for devs in ds.values() for d in devs if 'iPhone' in d['name'] and d['isAvailable']]; print(iphones[0] if iphones else '')" 2>/dev/null || true)"

  if [[ -z "$device_name" ]]; then
    device_name="$(xcrun simctl list devices "$runtime" -j 2>/dev/null \
      | python3 -c "import sys,json; ds=json.load(sys.stdin)['devices']; avail=[d['name'] for devs in ds.values() for d in devs if d['isAvailable']]; print(avail[0] if avail else '')" 2>/dev/null || true)"
  fi

  [[ -n "$device_name" ]] || die "No available iOS Simulator destination found for scheme \"$SCHEME\"."

  local os_version
  os_version="$(xcrun simctl list runtimes -j 2>/dev/null \
    | python3 -c "import sys,json; rs=[r for r in json.load(sys.stdin)['runtimes'] if r['identifier']=='$runtime']; print(rs[0]['version'] if rs else '')" 2>/dev/null || true)"

  printf 'platform=iOS Simulator,OS=%s,name=%s\n' "$os_version" "$device_name"
}

DESTINATION="${PROVEIT_IOS_TEST_DESTINATION:-$(find_sim_destination)}"
DERIVED_DATA_PATH="$(mktemp -d "${TMPDIR:-/tmp}/proveit-ios-test.XXXXXX")"
trap 'rm -rf "$DERIVED_DATA_PATH"' EXIT

COMMON_ARGS=(
  -project "$PROJECT_PATH"
  -scheme "$SCHEME"
  -configuration Debug
  -destination "$DESTINATION"
  -derivedDataPath "$DERIVED_DATA_PATH"
  CODE_SIGNING_ALLOWED=NO
  CODE_SIGNING_REQUIRED=NO
)

echo "Using iOS Simulator destination: $DESTINATION"
echo "Running XCTest suite..."
xcodebuild "${COMMON_ARGS[@]}" test

echo "Running simulator build..."
xcodebuild "${COMMON_ARGS[@]}" build
