#!/bin/sh
set -eu

# Xcode Cloud post-xcodebuild script: uploads dSYM bundles to BugHQ
# so iOS crash reports are automatically symbolicated.

if [ "${CI_XCODEBUILD_ACTION:-}" != "archive" ]; then
  exit 0
fi

if [ -z "${BUGHQ_IOS_UPLOAD_TOKEN:-}" ] || [ -z "${CI_ARCHIVE_PATH:-}" ]; then
  echo "Skipping BugHQ dSYM upload (BUGHQ_IOS_UPLOAD_TOKEN or CI_ARCHIVE_PATH not set)."
  exit 0
fi

DSYM_DIR="$CI_ARCHIVE_PATH/dSYMs"
if [ ! -d "$DSYM_DIR" ]; then
  echo "No dSYMs directory found at $DSYM_DIR"
  exit 0
fi

BUGHQ_HOST="${BUGHQ_HOST:-https://bughq.org}"
RELEASE_TAG="${CI_TAG:-remote-desk@${CI_BUILD_NUMBER:-1}}"
TMP_GZ="$(mktemp -t remote-desk-symbols).gz"
trap 'rm -f "$TMP_GZ"' EXIT

UPLOADED=0
for dsym in "$DSYM_DIR"/*.dSYM; do
  [ -d "$dsym" ] || continue
  if ! /usr/bin/symbols -arch arm64 "$dsym" | gzip -c > "$TMP_GZ"; then
    continue
  fi
  [ -s "$TMP_GZ" ] || continue
  curl --fail --silent --show-error --retry 3 --retry-delay 3 --retry-all-errors --max-time 60 \
    -X POST "${BUGHQ_HOST%/}/api/debug-files?kind=apple" \
    -H "Authorization: Bearer ${BUGHQ_IOS_UPLOAD_TOKEN}" \
    -H "Content-Type: application/gzip" \
    --data-binary "@${TMP_GZ}" >/dev/null
  UPLOADED=$((UPLOADED + 1))
done

echo "Uploaded ${UPLOADED} Remote Desk iOS symbol map(s) to BugHQ for ${RELEASE_TAG}."
