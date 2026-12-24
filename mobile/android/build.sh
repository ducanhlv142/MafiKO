#!/usr/bin/env bash
# Build an unsigned release APK and a debuggable test APK with the Android SDK only (no Gradle, no libraries).
# Usage: ANDROID_HOME=... mobile/android/build.sh <version name> <version code>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); out="$root/dist/native/android"
name=$1; code=$2
tools=$(ls -d "$ANDROID_HOME"/build-tools/* | grep -Ev 'rc|preview' | sort -V | tail -1); jar="$ANDROID_HOME/platforms/android-35/android.jar"
rm -rf "$out"; mkdir -p "$out/gen" "$out/classes" "$out/dex"
node "$root/mobile/prepare.mjs" "$out/assets"
"$tools/aapt2" compile --dir "$here/res" -o "$out/res.zip"
# Gradle keeps the package name outside the manifest; aapt2 needs it inside.
sed 's/<manifest /<manifest package="vn.kuvko.mafiko" /' "$here/AndroidManifest.xml" > "$out/AndroidManifest.xml"
link() { "$tools/aapt2" link -I "$jar" --manifest "$out/AndroidManifest.xml" -A "$out/assets" --java "$out/gen" --min-sdk-version 26 --target-sdk-version 35 --version-code "$code" --version-name "$name" "$@" "$out/res.zip"; }
link -o "$out/release.zip"; link --debug-mode -o "$out/debug.zip"
javac -Xlint:-options -source 11 -target 11 -encoding UTF-8 -classpath "$jar" -d "$out/classes" $(find "$here/java" "$out/gen" -name '*.java')
"$tools/d8" --release --lib "$jar" --min-api 26 --output "$out/dex" $(find "$out/classes" -name '*.class')
for kind in release debug; do
  (cd "$out/dex" && zip -q -X "$out/$kind.zip" classes.dex)
  "$tools/zipalign" -f -p 4 "$out/$kind.zip" "$out/mafiko-$kind-unsigned.apk"
done
cp "$tools/lib/apksigner.jar" "$out/apksigner.jar"
"$tools/aapt2" dump badging "$out/mafiko-release-unsigned.apk" | grep -E "^package|uses-permission|sdkVersion|targetSdk|permission|application-label:" 
ls -la "$out"/*.apk
