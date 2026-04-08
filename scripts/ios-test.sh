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

  destinations="$(show_destinations)"
  line="$(printf '%s\n' "$destinations" | awk '/platform:iOS Simulator/ && /OS:/ && /name:iPhone/ { print; exit }')"

  if [[ -z "$line" ]]; then
    line="$(printf '%s\n' "$destinations" | awk '/platform:iOS Simulator/ && /OS:/ { print; exit }')"
  fi

  [[ -n "$line" ]] || die "No available iOS Simulator destination found for scheme \"$SCHEME\"."

  os="$(printf '%s\n' "$line" | sed -E 's/.*OS:([^,}]+).*/\1/' | xargs)"
  name="$(printf '%s\n' "$line" | sed -E 's/.*name:([^}]*)}.*/\1/' | xargs)"

  [[ -n "$os" ]] || die "Failed to parse simulator OS from: $line"
  [[ -n "$name" ]] || die "Failed to parse simulator name from: $line"

  printf 'platform=iOS Simulator,OS=%s,name=%s\n' "$os" "$name"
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
