#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$ROOT_DIR/android"

RUN_CLEAN=0
RUN_ASSEMBLE=0

usage() {
  cat <<'EOF'
Usage: ./scripts/android-test.sh [--clean] [--assemble]

Runs the Android unit test suite from the repo root using the checked-in
Gradle wrapper.

Options:
  --clean      Run Gradle clean first.
  --assemble   Also run assembleDebug after the tests pass.
  --help       Show this help message.
EOF
}

die() {
  echo "Error: $*" >&2
  exit 1
}

if command -v brew >/dev/null 2>&1 && brew list openjdk@17 >/dev/null 2>&1 && [[ -z "${JAVA_HOME:-}" || ! -x "${JAVA_HOME}/bin/java" ]]; then
  export JAVA_HOME="$(brew --prefix openjdk@17)/libexec/openjdk.jdk/Contents/Home"
  export PATH="$JAVA_HOME/bin:$PATH"
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --clean)
      RUN_CLEAN=1
      shift
      ;;
    --assemble)
      RUN_ASSEMBLE=1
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

[[ -x "$ANDROID_DIR/gradlew" ]] || die "Android Gradle wrapper not found at $ANDROID_DIR/gradlew"
[[ -f "$ANDROID_DIR/local.properties" ]] || die "android/local.properties is missing. Run ./scripts/android-dev-setup.sh or ./scripts/android-dev-up.sh first."
command -v java >/dev/null 2>&1 || die "java is required. Run ./scripts/android-dev-setup.sh or ./scripts/android-dev-up.sh first."

cd "$ANDROID_DIR"

if [[ "$RUN_CLEAN" -eq 1 ]]; then
  ./gradlew clean
fi

./gradlew testDebugUnitTest

if [[ "$RUN_ASSEMBLE" -eq 1 ]]; then
  ./gradlew assembleDebug
fi
