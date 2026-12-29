#!/usr/bin/env bash
# check-appimage-permissions.sh — fail unless everyone may use every file of an unpacked AppImage.
#
#   usage: scripts/check-appimage-permissions.sh <AppDir>
#
# An AppImage keeps the permissions its files had on the build machine and hands them to root. A
# file only its owner may read there is a file nobody but root may read at the operator's, so
# Nexus starts for the person who built it and for nobody else. build-linux.sh runs this on the
# folder it is about to pack and again on what comes out of the finished AppImage (that second
# look proves the files only: --appimage-extract gives folders the umask's mode, not their own).
#
# For everyone (owner, group and others alike): files readable, folders readable and enterable,
# and a file that is a program for somebody a program for all. AppRun, usr/bin/* and every ELF
# program must be executable at all; a sourced script (apprun-hooks/*) or a library need not be.
#
# Permission BITS are read, never tried: the release build runs as root, which may open anything.
# Links are skipped, they have no permissions of their own.
set -euo pipefail

[ $# -eq 1 ] || { echo "usage: $0 <AppDir>" >&2; exit 2; }
dir=${1%/}
# Without these a wrong path, or an AppImage that did not unpack, would pass as an empty folder.
[ -f "$dir/AppRun" ] || { echo "check-appimage-permissions: no AppRun in $dir, so this is not an unpacked AppImage" >&2; exit 1; }
command -v readelf >/dev/null || { echo "check-appimage-permissions: readelf (binutils) is missing" >&2; exit 1; }

bad=$(find "$dir" \
  \( -type d ! -perm -0555 -printf '%m %p (folder)\n' \) -o \
  \( -type f ! -perm -0444 -printf '%m %p\n' \) -o \
  \( -type f -perm /0111 ! -perm -0111 -printf '%m %p (program)\n' \))
# Programs nobody may run. A library can name an interpreter as well, hence the *.so* exception.
while IFS= read -r -d '' f; do
  case "$f" in
    "$dir/AppRun" | "$dir"/usr/bin/*) ;;
    *.so | *.so.*) continue ;;
    *) grep -q INTERP <<<"$(readelf -lW "$f" 2>/dev/null)" || continue ;;
  esac
  bad+=${bad:+$'\n'}"$(stat -c '%a %n (program)' "$f")"
done < <(find "$dir" -type f -perm -0444 ! -perm /0111 -print0)

if [ -n "$bad" ]; then
  {
    echo "check-appimage-permissions: not everyone may read, enter or run these:"
    sed 's/^/  /' <<<"$bad"
  } >&2
  exit 1
fi
echo "check-appimage-permissions: everyone may use all $(find "$dir" -type f | wc -l) files in $dir"
