#!/bin/sh
set -eu

# Xcode Cloud post-clone script for Remote Desk iOS companion app.
# Installs Bun + project dependencies and builds the compiled Craft iOS assets.

export PATH="$HOME/.bun/bin:$HOME/.pantry/bin:$PATH"
if ! command -v bun >/dev/null 2>&1; then
  curl -fsSL https://bun.sh/install | bash
  export PATH="$HOME/.bun/bin:$PATH"
fi

cd "${CI_PRIMARY_REPOSITORY_PATH:-$PWD}"
bun install --frozen-lockfile

if [ -n "${CI_BUILD_NUMBER:-}" ]; then
  export IOS_BUILD_NUMBER="$CI_BUILD_NUMBER"
  export MOBILE_BUILD_NUMBER="$CI_BUILD_NUMBER"
fi

export APP_ENV=production
export NODE_ENV=production
export MOBILE_URL="${MOBILE_URL:-https://desk.localtunnel.dev}"

./buddy build:ios --skip-xcodegen
