#!/usr/bin/env bash
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$TESTS_DIR/.." && pwd)"
JSC="/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
cd "$ROOT_DIR"

# 1. Hygiene checks: zero native browser confirm() calls, zero synth names in common/*.js
if grep -rn "confirm(" "$ROOT_DIR" --include="*.js" --exclude-dir="tests" >/dev/null; then
  echo "FAIL: Found native browser confirm() call in JS:" >&2
  grep -rn "confirm(" "$ROOT_DIR" --include="*.js" --exclude-dir="tests" >&2
  exit 1
fi

if grep -rniE "blofeld|matrix-?1000|pro-?800|oberheim|behringer|waldorf|sequential|sci-max|kawai|k4r|xd-?5|deepmind|jp-?8000|roland" "$ROOT_DIR/common/" --include="*.js" >/dev/null; then
  echo "FAIL: Found synth-specific reference inside common/*.js:" >&2
  grep -rniE "blofeld|matrix-?1000|pro-?800|oberheim|behringer|waldorf|sequential|sci-max|kawai|k4r|xd-?5|deepmind|jp-?8000|roland" "$ROOT_DIR/common/" --include="*.js" >&2
  exit 1
fi
echo "OK: Hygiene checks passed (no native confirm(), common/*.js synth-agnostic)."

# 2. Codec, syntax & bank-store verification
"$JSC" -m "$TESTS_DIR/verify_modules.mjs"
"$JSC" -m "$TESTS_DIR/verify_pro800.mjs"
"$JSC" -m "$TESTS_DIR/verify_blofeld.mjs"
"$JSC" -m "$TESTS_DIR/verify_k4r.mjs"
"$JSC" -m "$TESTS_DIR/verify_xd5.mjs"
"$JSC" -m "$TESTS_DIR/verify_deepmind12.mjs"
"$JSC" -m "$TESTS_DIR/verify_jp8000.mjs"

# 3. HTML/JS DOM ID & container audits
python3 "$TESTS_DIR/verify_dom.py"
python3 "$TESTS_DIR/verify_pro800_dom.py"
python3 "$TESTS_DIR/verify_blofeld_dom.py"
python3 "$TESTS_DIR/verify_k4r_dom.py"
python3 "$TESTS_DIR/verify_xd5_dom.py"
python3 "$TESTS_DIR/verify_deepmind12_dom.py"
python3 "$TESTS_DIR/verify_jp8000_dom.py"

# 4. Headless boot() & interaction smoke tests
"$JSC" -m "$TESTS_DIR/test_boot.mjs" -- Max
"$JSC" -m "$TESTS_DIR/test_boot.mjs" -- Matrix1000
"$JSC" -m "$TESTS_DIR/test_boot_pro800.mjs"
"$JSC" -m "$TESTS_DIR/test_boot_blofeld.mjs"
"$JSC" -m "$TESTS_DIR/test_boot_k4r.mjs"
"$JSC" -m "$TESTS_DIR/test_boot_xd5.mjs"
"$JSC" -m "$TESTS_DIR/test_boot_deepmind12.mjs"
"$JSC" -m "$TESTS_DIR/test_boot_jp8000.mjs"

echo "ALL WEB MIDI EDITORS VERIFICATION SUITES PASSED."
