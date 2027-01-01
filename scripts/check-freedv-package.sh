#!/usr/bin/env bash
# Is nexus-radev2, the program that decodes RADEV2, in a package, whole and able to start?
#
#   scripts/check-freedv-package.sh <unpacked package> [<the program as built>]
#   scripts/check-freedv-package.sh <the program>
#
# In an unpacked package: exactly one, where Nexus looks for it (resources/freedv/), with the license
# texts of licenses/freedv/ beside it, and byte for byte the one that was built, where that is given
# (not for macOS, where signing changes it, nor for an AppImage, whose tool writes a library path into
# it). Of the program: its size, the libraries it loads, and,
# where this machine can run it, its own word on its version and its answer to Nexus's first message.
# A Windows program is started only on Windows.
#
# bash 3.2: macOS runs it too.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
die() { echo "FreeDV helper: $*" >&2; exit 1; }
[ $# -ge 1 ] && [ -e "$1" ] || die "usage: $0 <unpacked package | program> [<the program as built>]"

program="$1"
if [ -d "$1" ]; then
  found=$(find "$1" -type f \( -name nexus-radev2 -o -name nexus-radev2.exe \))
  [ -n "$found" ] || die "there is no nexus-radev2 in $1"
  [ "$(printf '%s\n' "$found" | wc -l)" -eq 1 ] || die "more than one in $1:
$found"
  old=$(find "$1" -type f \( -name nexus-freedv -o -name nexus-freedv.exe \))
  [ -z "$old" ] || die "it is there under its old name too: $old"
  program="$found"
  dir=$(dirname "$program")
  case "$dir" in */resources/freedv) ;; *) die "it is in $dir, where Nexus does not look" ;; esac
  for text in "$REPO"/licenses/freedv/*; do
    cmp -s "$text" "$dir/$(basename "$text")" || die "$(basename "$text") is missing beside it, or is another text"
  done
fi
if [ $# -ge 2 ]; then
  cmp "$2" "$program" || die "$program is not the one that was built"
fi

# The stand-in for a platform where the library is not built has well under 1 MB; the networks of the
# real one alone have more than this.
size=$(wc -c < "$program" | tr -d ' ')
[ "$size" -gt 10000000 ] || die "$program has only $size bytes: it is without the FreeDV library"

run=yes
case "$program" in
  *.exe)
    # What every Windows has; anything else would have to be in the package, and nothing is.
    objdump=$(command -v x86_64-w64-mingw32-objdump || command -v objdump || true)
    if [ -n "$objdump" ]; then
      dlls=$({ "$objdump" -p "$program" || true; } | sed -n 's/^[[:space:]]*DLL Name: //p' | tr '[:upper:]' '[:lower:]')
      [ -n "$dlls" ] || die "no DLL names were read from $program: the check is broken"
      other=$(printf '%s\n' "$dlls" | grep -vxE '(kernel32|ntdll|advapi32|bcryptprimitives|userenv|ws2_32|msvcrt|ucrtbase|api-ms-win-[a-z0-9-]+)\.dll' || true)
      [ -z "$other" ] || die "$program needs DLLs that Windows does not have:
$other"
    fi
    case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) ;; *) run=no ;; esac
    ;;
  *)
    [ -x "$program" ] || die "$program is not executable"
    if command -v ldd >/dev/null; then
      if ldd "$program" | grep 'not found'; then die "$program needs the libraries above"; fi
    fi
    ;;
esac

if [ "$run" = no ]; then
  echo "FreeDV helper: $program, $size bytes, not started (a Windows program)"
  exit 0
fi
crate="$REPO/crates/freedv-helper"
want="nexus-radev2 $(sed -n 's/^version = "\(.*\)"$/\1/p' "$crate/Cargo.toml" | head -1)"
want="$want, protocol $(sed -n 's/^pub const VERSION: u16 = \([0-9]*\);$/\1/p' "$crate/src/protocol.rs"),"
said=$("$program" --version) || die "$program does not start"
case "$said" in
  "$want "*", callsign"*) ;;
  *) die "it says '$said', not '$want ... callsign'" ;;
esac
# HELLO, protocol 1, speech at 16 kHz (crates/freedv-helper/src/protocol.rs). It opens the networks
# before it answers, and the first byte says what the answer is: 81, READY. The program ends at once
# when its input closes, so that stays open until there is an answer, 20 s at most.
heard=$(mktemp)
{
  printf '\001\000\003\000\001\000\000\000\001\000\000'
  tries=0
  while [ ! -s "$heard" ] && [ "$tries" -lt 100 ]; do sleep 0.2; tries=$((tries + 1)); done
} | "$program" > "$heard" || true
answer=$(od -An -tx1 -N1 < "$heard" | tr -d ' ')
rm -f "$heard"
[ "$answer" = 81 ] || die "it does not answer HELLO with READY but with '${answer:-nothing}'"
echo "FreeDV helper: $program, $size bytes, says $said"
