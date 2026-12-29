#!/usr/bin/env bash
# Regression suite for scripts/check-appimage-permissions.sh and for build-linux.sh's use of it.
#
#   ./scripts/check-appimage-permissions.test.sh
#   BUILD_LINUX=/path/to/build-linux.sh ./scripts/check-appimage-permissions.test.sh   # section 2
#
# Section 1 plants one fault at a time in a small AppDir: each must be refused by name, and what
# build-linux.sh's `chmod -R a+rX` can cure must then pass.
#
# Section 2 runs build-linux.sh's own repack block, not a copy, with a stand-in for the packer
# whose AppImage hands back the files it was given: a closed AppDir must come out open, and an
# AppImage that is closed in spite of that must stop the build.
set -u

HERE=$(cd "$(dirname "$0")" && pwd)
CHECK="$HERE/check-appimage-permissions.sh"
BUILD="${BUILD_LINUX:-$HERE/build-linux.sh}"
LAB=$(mktemp -d "${TMPDIR:-/tmp}/nexus-appimage-perm.XXXXXX")
trap 'rm -rf "$LAB"' EXIT
umask 022
fails=0
pass() { echo "ok   $1"; }
fail() { echo "FAIL $1"; fails=$((fails + 1)); }

appdir() {  # <dir>: a small, sound AppDir; a sourced hook, a data file and a link among it
  mkdir -p "$1/usr/bin" "$1/usr/lib" "$1/usr/libexec" "$1/apprun-hooks"
  printf '#!/bin/sh\n' > "$1/AppRun"
  printf '#!/bin/sh\n' > "$1/usr/bin/tool"
  printf '#!/bin/sh\n' > "$1/apprun-hooks/hook.sh"
  echo data > "$1/usr/lib/data"
  cp "$(command -v readelf)" "$1/usr/libexec/helper"
  ln -s /nowhere "$1/usr/lib/link"
  chmod 755 "$1/AppRun" "$1/usr/bin/tool" "$1/usr/libexec/helper"
}

echo "== 1. the check"
appdir "$LAB/good"
if "$CHECK" "$LAB/good" > "$LAB/out" 2>&1; then pass "a sound AppDir passes"; else fail "a sound AppDir is refused: $(cat "$LAB/out")"; fi
chmod 4755 "$LAB/good/usr/bin/tool"; chmod -R a+rX "$LAB/good"
if [ "$(stat -c %a "$LAB/good/usr/bin/tool")" = 4755 ] && [ -L "$LAB/good/usr/lib/link" ] && "$CHECK" "$LAB/good" >/dev/null 2>&1
then pass "set-uid and links stay as they are"; else fail "the cure changed set-uid or a link"; fi

n=0
planted() {  # <mode> <path in the AppDir> <cured by chmod: yes|no>
  n=$((n + 1)); local d="$LAB/bad$n"
  appdir "$d"; mkdir "$d/usr/share"; echo x > "$d/usr/share/x"; chmod "$1" "$d/$2"
  if "$CHECK" "$d" > "$LAB/out" 2>&1; then fail "$1 $2 passes"
  elif ! grep -qF " $d/$2" "$LAB/out"; then fail "$1 $2 is refused without its name: $(cat "$LAB/out")"
  else pass "$1 $2 is refused by name"; fi
  chmod -R a+rX "$d"
  "$CHECK" "$d" >/dev/null 2>&1; local rc=$?
  if [ "$3" = yes ]; then [ $rc = 0 ] && pass "  and passes after the cure" || fail "$1 $2 is still refused after the cure"
  else [ $rc != 0 ] && pass "  and stays refused, chmod cannot cure it" || fail "$1 $2 passes after the cure"; fi
}
planted 600 usr/lib/data yes
planted 640 usr/lib/data yes
planted 700 usr/share yes
planted 711 usr/share yes
planted 700 AppRun yes
planted 771 usr/bin/tool yes
planted 744 usr/libexec/helper yes
planted 644 AppRun no
planted 644 usr/bin/tool no
planted 644 usr/libexec/helper no
appdir "$LAB/top"; chmod 700 "$LAB/top"
if "$CHECK" "$LAB/top" >/dev/null 2>&1; then fail "a closed top folder passes"; else pass "a closed top folder is refused"; fi
mkdir "$LAB/empty"
if "$CHECK" "$LAB/empty" >/dev/null 2>&1; then fail "an empty folder passes"; else pass "an empty folder is refused"; fi

echo "== 2. build-linux.sh's repack block"
sed -n '/^# ONE repack, always\./,/^rm -rf "\$work"$/p' "$BUILD" > "$LAB/block"
grep -q -- '--appdir squashfs-root' "$LAB/block" && grep -q '^rm -rf "\$work"$' "$LAB/block" \
  || { fail "the repack block was not found in $BUILD"; : > "$LAB/block"; }
mkdir "$LAB/tools"
# The packer keeps the AppDir beside the AppImage; the AppImage copies it out again. CLOSE names a
# file to close on the way, which stands for any fault that comes in at or after the packing.
cat > "$LAB/tools/linuxdeploy-plugin-appimage.AppImage" <<'PACKER'
#!/bin/sh
cp -a "$2" "$STORE"
[ -z "$CLOSE" ] || chmod 600 "$STORE/$CLOSE"
printf '#!/bin/sh\ncp -a "%s" squashfs-root\n' "$STORE" > "$OUTPUT"
chmod +x "$OUTPUT"
PACKER
chmod +x "$LAB/tools/linuxdeploy-plugin-appimage.AppImage"
repack() {  # <name> <file the packer closes, or empty>: runs the block over $LAB/<name>/squashfs-root
  ( set -euo pipefail
    bold() { :; }; ok() { :; }; die() { echo "$*" >&2; exit 1; }
    export STORE="$LAB/$1.store" CLOSE="$2"
    # shellcheck disable=SC2034  # read by the block
    REPO="$HERE/.." work="$LAB/$1" appimage="$LAB/$1.AppImage" tauri_tools="$LAB/tools"
    # shellcheck disable=SC1091
    . "$LAB/block" ) > "$LAB/out" 2>&1
}
mkdir "$LAB/r1" "$LAB/r2"
appdir "$LAB/r1/squashfs-root"; chmod 600 "$LAB/r1/squashfs-root/usr/lib/data"; chmod 700 "$LAB/r1/squashfs-root/usr/lib" "$LAB/r1/squashfs-root"
if repack r1 "" && "$CHECK" "$LAB/r1.store" >/dev/null 2>&1; then pass "a closed file and folder are packed open"; else fail "a closed AppDir is packed closed: $(cat "$LAB/out")"; fi
appdir "$LAB/r2/squashfs-root"
if repack r2 usr/lib/data; then fail "a finished AppImage with a closed file is let through"
elif grep -q "squashfs-root/usr/lib/data" "$LAB/out"; then pass "a finished AppImage with a closed file stops the build, by name"
else fail "the build stopped for another reason: $(cat "$LAB/out")"; fi

[ "$fails" = 0 ] || { echo "$fails failed"; exit 1; }
echo "all passed"
