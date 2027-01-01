#!/usr/bin/env bash
# Build nexus-radev2, the program that decodes RADEV2 for Nexus, and stage it at
# src-tauri/resources/freedv/, from where the bundler takes it as it takes Hamlib's programs from
# src-tauri/resources/hamlib/. Its license texts come from licenses/freedv/ (tauri.conf.json).
#
#   ./scripts/build-freedv-helper.sh                           # for this machine
#   ./scripts/build-freedv-helper.sh x86_64-pc-windows-gnu     # for Windows, from Linux with MinGW-w64
#
# Its sources are all in this repository (vendor/README.md), so nothing is downloaded for it. Run by
# build-linux.sh (the Raspberry Pi packages too), build-windows-cross.sh and build-windows.sh; the
# macOS release job runs it itself. A package without it installs and runs, with a gray RADEV2
# button, so src-tauri/build.rs refuses a release build where it is missing.
#
# Always asks cargo, never "already staged": cargo knows whether it is up to date, a file does not.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$REPO/src-tauri/resources/freedv"
TARGET="${1:-$(rustc -vV | sed -n 's/^host: //p')}"
case "$TARGET" in
  *windows*) name=nexus-radev2.exe ;;
  *)         name=nexus-radev2 ;;
esac

# Both names: the folder is one for every target, and what another build left there would be packed.
rm -f "$DEST/nexus-radev2" "$DEST/nexus-radev2.exe"
# Its name before: the bundler would pack one that a build of then left here.
rm -f "$DEST/nexus-freedv" "$DEST/nexus-freedv.exe"
( cd "$REPO" && cargo build --release -p freedv-helper --target "$TARGET" )
built="${CARGO_TARGET_DIR:-$REPO/target}/$TARGET/release/$name"
# Where freedv-sys does not know the platform a stand-in is built. This refuses it.
"$REPO/scripts/check-freedv-package.sh" "$built"
cp "$built" "$DEST/$name"
echo "nexus-radev2 for $TARGET staged → $DEST ($(wc -c < "$DEST/$name" | tr -d ' ') bytes)"
