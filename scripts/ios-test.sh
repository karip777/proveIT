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

die_missing_ios_platform_support() {
  cat >&2 <<'EOF'
Error: Xcode cannot resolve an iOS Simulator destination because iOS Platform Support is missing.

Install it from Xcode > Settings > Components > Platform Support > iOS > Get, or run:
  xcodebuild -downloadPlatform iOS

Then rerun ./scripts/ios-test.sh.
EOF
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

xcodebuild_sim_destination() {
  python3 -c 'import re,sys
def version_key(value):
  return tuple(int(part) for part in re.findall(r"\d+", value))
candidates = []
for line in sys.stdin:
  if "platform:iOS Simulator" not in line or "OS:" not in line or "name:" not in line:
    continue
  os_match = re.search(r"OS:([^,}]+)", line)
  name_match = re.search(r"name:([^,}]+)", line)
  if not os_match or not name_match:
    continue
  name = name_match.group(1).strip()
  if name.startswith("Any "):
    continue
  os_version = os_match.group(1).strip()
  candidates.append((version_key(os_version), "iPhone" in name, os_version, name))
candidates.sort()
print(f"platform=iOS Simulator,OS={candidates[-1][2]},name={candidates[-1][3]}" if candidates else "")' 2>/dev/null || true
}

latest_ios_runtime() {
  xcrun simctl list runtimes -j 2>/dev/null \
    | python3 -c 'import json,re,sys
def version_key(runtime):
  return tuple(int(part) for part in re.findall(r"\d+", runtime.get("version", "")))
runtimes = [
  r for r in json.load(sys.stdin).get("runtimes", [])
  if r.get("isAvailable") and (r.get("platform") == "iOS" or "iOS" in r.get("name", ""))
]
runtimes.sort(key=version_key)
print(runtimes[-1].get("identifier", "") if runtimes else "")' 2>/dev/null || true
}

ios_runtime_version() {
  local runtime="$1"

  xcrun simctl list runtimes -j 2>/dev/null \
    | RUNTIME="$runtime" python3 -c 'import json,os,sys
runtime = os.environ["RUNTIME"]
matches = [r for r in json.load(sys.stdin).get("runtimes", []) if r.get("identifier") == runtime]
print(matches[0].get("version", "") if matches else "")' 2>/dev/null || true
}

available_device_name() {
  local runtime="$1"

  xcrun simctl list devices "$runtime" -j 2>/dev/null \
    | python3 -c 'import json,sys
devices = [d for group in json.load(sys.stdin).get("devices", {}).values() for d in group if d.get("isAvailable")]
iphones = [d["name"] for d in devices if "iPhone" in d.get("name", "")]
print((iphones or [d["name"] for d in devices] or [""])[0])' 2>/dev/null || true
}

latest_iphone_device_type() {
  xcrun simctl list devicetypes -j 2>/dev/null \
    | python3 -c 'import json,re,sys
def version_key(device_type):
  return tuple(int(part) for part in re.findall(r"\d+", device_type.get("name", "")))
device_types = [
  d for d in json.load(sys.stdin).get("devicetypes", [])
  if d.get("name", "").startswith("iPhone")
]
device_types.sort(key=version_key)
print(device_types[-1].get("identifier", "") if device_types else "")' 2>/dev/null || true
}

create_sim_device() {
  local runtime="$1"
  local device_type device_name

  device_type="$(latest_iphone_device_type)"
  [[ -n "$device_type" ]] || die "No iPhone simulator device type found for scheme \"$SCHEME\"."

  device_name="ProveIT CI iPhone"
  xcrun simctl create "$device_name" "$device_type" "$runtime" >/dev/null \
    || die "Failed to create iOS simulator \"$device_name\" for runtime \"$runtime\"."

  printf '%s\n' "$device_name"
}

find_sim_destination() {
  local destinations destination

  destinations="$(show_destinations 2>&1 || true)"
  destination="$(printf '%s\n' "$destinations" | xcodebuild_sim_destination)"

  if [[ -n "$destination" ]]; then
    printf '%s\n' "$destination"
    return
  fi

  if printf '%s\n' "$destinations" | grep -Eiq 'iOS [0-9][^ ]* is not installed|download and install the platform from Xcode > Settings > Components'; then
    die_missing_ios_platform_support
  fi

  # Fallback: discover a simulator via simctl when xcodebuild cannot resolve
  # scheme destinations or the runner image has no pre-created devices.
  local runtime device_name os_version
  runtime="$(latest_ios_runtime)"

  if [[ -z "$runtime" ]]; then
    die "No available iOS Simulator destination found for scheme \"$SCHEME\"."
  fi

  device_name="$(available_device_name "$runtime")"
  [[ -n "$device_name" ]] || device_name="$(create_sim_device "$runtime")"

  os_version="$(ios_runtime_version "$runtime")"
  [[ -n "$os_version" ]] || die "Failed to resolve iOS simulator OS version for runtime \"$runtime\"."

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
