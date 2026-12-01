#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
if [[ "$(uname -s)" != Darwin ]]; then
  echo 'A Mac with Xcode is required to archive MineCord for iOS.' >&2
  exit 1
fi
if [[ ! "${1:-}" =~ ^[1-9][0-9]*$ || -z "${APPLE_DEVELOPMENT_TEAM:-}" ]]; then
  echo 'Set APPLE_DEVELOPMENT_TEAM and supply a unique positive build number.' >&2
  exit 1
fi
command -v xcodegen >/dev/null
if [[ ! -f src-tauri/gen/apple/project.yml ]]; then
  npm run tauri -- ios init --ci
fi
npm run generate:icons
npm run tauri -- ios build --target aarch64 --build-number "$1" --archive-only
