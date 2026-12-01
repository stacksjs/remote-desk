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

TMP_ZIP="$(mktemp -t remote-desk-dsyms).zip"
trap 'rm -f "$TMP_ZIP"' EXIT
(cd "$DSYM_DIR" && zip -qr "$TMP_ZIP" .)

BUGHQ_HOST="${BUGHQ_HOST:-https://bughq.org}"
RELEASE_TAG="${CI_TAG:-remote-desk@${CI_BUILD_NUMBER:-1}}"

curl --fail --silent --show-error \
  -X POST "${BUGHQ_HOST%/}/api/v1/symbols/dsym" \
  -H "Authorization: Bearer ${BUGHQ_IOS_UPLOAD_TOKEN}" \
  -F "platform=ios" \
  -F "release=${RELEASE_TAG}" \
  -F "file=@${TMP_ZIP}" >/dev/null

echo "Uploaded Remote Desk iOS dSYMs to BugHQ for ${RELEASE_TAG}."
