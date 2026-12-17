#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/.."
npm run tauri -- build --target aarch64-apple-darwin --bundles app --ci -- --locked

version=$(node -p 'require("./package.json").version')
app="src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Git Release.app"
product="Git-Release"
if [[ "${VITE_RELEASE_PROTOTYPE:-}" == 1 ]]; then
  product="Git-Release-Prototype"
fi
image="artifacts/${product}_${version}_macos-arm64.dmg"
stage=$(mktemp -d "${TMPDIR:-/tmp}/git-release-dmg.XXXXXX")
trap 'rm -rf "$stage"' EXIT

ditto "$app" "$stage/Git Release.app"
if ! codesign --verify --deep --strict "$stage/Git Release.app" 2>/dev/null; then
  codesign --force --deep --sign - "$stage/Git Release.app"
fi
codesign --verify --deep --strict "$stage/Git Release.app"
ln -s /Applications "$stage/Applications"
mkdir -p artifacts
hdiutil create -ov -volname "Git Release" -srcfolder "$stage" -format UDZO "$image"
hdiutil verify "$image"
