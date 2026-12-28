#!/usr/bin/env bash
# deb-install-test.sh IMAGE DEB — install a built .deb into a clean container of IMAGE the way an
# operator does (`apt install ./file.deb`), then prove the installed app can load every library it
# links. Exit 0 only when both hold.
#
# WHY. Until this ran, no .deb was ever installed by CI: the build jobs prove each package is
# well-formed (architecture, payload, model, Depends names libssl3) and nothing more, so whether apt
# can actually resolve its Depends on the distros docs/install.md names was proven only by an
# operator trying. A Debian 13 install failure (2026-12) had to be diagnosed by hand against the
# live archive indexes. Its first run found every .deb linking libasound.so.2 without declaring
# libasound2, so an install without Recommends could not start the app. release.yml runs this for
# the PC .deb on every supported PC distro and for each Pi .deb on its own base, and the release
# does not publish a package that fails it.
#
# WHAT IT CHECKS, inside the container:
#   1. `apt-get install --no-install-recommends` of the .deb succeeds — Depends alone must be
#      enough, so Recommends cannot hide a missing dependency.
#   2. `ldd` on the app binary, the bundled rigctld and nexus-freedv reports nothing "not found" (a missing
#      library, or a glibc symbol version newer than the distro has).
#   3. Positive control for 2: ldd's output for the app must name libwebkit2gtk-4.1. An ldd that
#      failed outright, or ran on the wrong file, would otherwise "find nothing missing".
#   4. The bundled rigctld and nexus-freedv run (`--version`). The app itself needs a display and has no
#      --version, so this is the no-display proof that the package's executables execute here.
#
# A .deb of another architecture than the container FAILS step 1 (apt reports every dependency as
# not installable) — that is the negative control, and the failure a wrong-file download meets.
#
# Needs docker. Pulls IMAGE (pin it by digest in the workflow) and the distro's packages from its
# own archive, which apt verifies but does not pin.
set -euo pipefail

die() { echo "deb-install-test: $*" >&2; exit 1; }
[ $# -eq 2 ] || die "usage: $0 IMAGE DEB"
image=$1
deb=$2
[ -f "$deb" ] || die "no such file: $deb"
dir=$(cd "$(dirname "$deb")" && pwd)
name=$(basename "$deb")

echo "== $name in $image"
# The inner script is single-quoted so nothing in it expands out here; DEB reaches it via -e.
docker run --rm -v "$dir:/debs:ro" -e "DEB=/debs/$name" -e DEBIAN_FRONTEND=noninteractive \
  "$image" bash -euo pipefail -c '
    apt-get update -qq
    apt-get install -y --no-install-recommends "$DEB"
    bin=/usr/bin/Nexus
    rig=/usr/lib/Nexus/resources/hamlib/rigctld
    [ -x "$bin" ] || { echo "the package installed no $bin"; exit 1; }
    [ -x "$rig" ] || { echo "the package installed no $rig"; exit 1; }
    freedv=/usr/lib/Nexus/resources/freedv/nexus-freedv
    [ -x "$freedv" ] || { echo "the package installed no $freedv"; exit 1; }
    for f in "$bin" "$rig" "$freedv"; do
      out=$(ldd "$f" 2>&1) || { echo "ldd $f failed:"; echo "$out"; exit 1; }
      if grep -F "not found" <<<"$out"; then echo "$f cannot load the libraries above on this distro"; exit 1; fi
    done
    grep -q "libwebkit2gtk-4\.1" <<<"$(ldd "$bin")" \
      || { echo "ldd of $bin does not name libwebkit2gtk-4.1 — the check is broken, not the package"; exit 1; }
    "$rig" --version
    "$freedv" --version
    echo "installed, every library resolves, rigctld and nexus-freedv run — ok"
  '
