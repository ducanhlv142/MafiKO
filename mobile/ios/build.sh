#!/usr/bin/env bash
# Build an unsigned IPA for iPhone/iPad and a simulator test app with swiftc only (no Xcode project, no libraries).
# Usage: mobile/ios/build.sh <version> <build number>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); out="$root/dist/native/ios"
rm -rf "$out"; mkdir -p "$out"
make_app() { # <sdk> <target> <platform name> <directory> [swift flags]
  local sdk=$1 target=$2 platform=$3 app="$4/MafiKO.app"; shift 4
  mkdir -p "$app"
  xcrun -sdk "$sdk" swiftc -swift-version 5 -parse-as-library -O -module-name MafiKO -target "$target" "$@" "$here/App.swift" -o "$app/MafiKO"
  node "$root/mobile/prepare.mjs" "$app/web"
  cp "$here"/icons/*.png "$app/"
  cp "$here/Info.plist" "$app/Info.plist"
  plutil -replace CFBundleShortVersionString -string "$version" "$app/Info.plist"
  plutil -replace CFBundleVersion -string "$build" "$app/Info.plist"
  plutil -insert CFBundleSupportedPlatforms -json "[\"$platform\"]" "$app/Info.plist"
  plutil -insert DTPlatformName -string "$sdk" "$app/Info.plist"
  plutil -insert DTSDKName -string "$sdk$(xcrun -sdk "$sdk" --show-sdk-version)" "$app/Info.plist"
  printf 'APPL????' > "$app/PkgInfo"
}
version=$1; build=$2
make_app iphoneos arm64-apple-ios16.0 iPhoneOS "$out/Payload"
make_app iphonesimulator "$(uname -m)-apple-ios16.0-simulator" iPhoneSimulator "$out/simulator" -D SMOKE
node "$root/mobile/smoke/steps.mjs" > "$out/simulator/MafiKO.app/smoke.json"
codesign --force --sign - "$out/simulator/MafiKO.app"
(cd "$out" && zip -qry -X MafiKO-unsigned.ipa Payload)
file "$out/Payload/MafiKO.app/MafiKO"; ls -la "$out/MafiKO-unsigned.ipa"
