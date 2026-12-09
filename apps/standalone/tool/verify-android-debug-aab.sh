#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

if [[ $# != 1 || ! -f "$1" || "$1" != *.aab ]]; then
  echo 'Usage: verify-android-debug-aab.sh <debug.aab>' >&2
  exit 2
fi

unzip -tq "$1"
entries=$(unzip -Z -1 "$1")

for entry in BundleConfig.pb base/manifest/AndroidManifest.xml base/dex/classes.dex \
  base/lib/arm64-v8a/libflutter.so base/lib/x86_64/libflutter.so; do
  grep -Fqx -- "$entry" <<<"$entries" || {
    printf 'Missing Android Bundle entry: %s\n' "$entry" >&2
    exit 1
  }
done

# JAR signing (not APK signing) applies to an AAB. The preview workflow uses
# only Gradle's disposable debug identity. Reject unsigned or damaged output;
# do not treat successful JAR verification as Play approval or trust.
grep -Eiq '^META-INF/[^/]+\.SF$' <<<"$entries"
grep -Eiq '^META-INF/[^/]+\.(RSA|DSA|EC)$' <<<"$entries"
verification=$(jarsigner -J-Duser.language=en -J-Duser.country=US -verify "$1")
grep -Fqx 'jar verified.' <<<"$verification"
