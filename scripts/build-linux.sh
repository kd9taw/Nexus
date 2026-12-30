#!/usr/bin/env bash
# Nexus — native Linux build (Ubuntu/Debian), producing a .deb + AppImage for SourceForge.
#
#   ./scripts/build-linux.sh            # UI + native modem + Tauri .deb/AppImage
#   ./scripts/build-linux.sh --no-gui   # native modem test exes only (fast)
#
# One-time dev deps (Ubuntu 24.04; the script checks and names anything missing):
#   sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
#     librsvg2-dev libxdo-dev libssl-dev libsoup-3.0-dev patchelf build-essential \
#     curl wget file cmake ninja-build gfortran nodejs npm
#   + rustup (https://rustup.rs); cargo-tauri is auto-installed if absent.
#
# Native build uses the SYSTEM FFTW3f (libfftw3f-dev) via pkg-config — no cross FFTW needed.
# CAT on Linux uses the system Hamlib: the .deb depends on libhamlib-utils (rigctld), and the
# AppImage falls back to `rigctld` on PATH, so AppImage users run `sudo apt install libhamlib-utils`.
set -euo pipefail

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
die()  { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Official-build secrets (e.g. CLUBLOG_API_KEY, baked via option_env!) live OUTSIDE the repo.
# shellcheck disable=SC1091
[ -f "$HOME/.nexus-build.env" ] && source "$HOME/.nexus-build.env"

GUI=1
for a in "$@"; do
  case "$a" in
    --no-gui) GUI=0 ;;
    -h|--help) sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option: $a" ;;
  esac
done

# 1 — toolchain + the GTK/WebKit dev libraries the native Tauri build links against ----------
bold "1/4  Toolchain + Linux GUI dev libraries"
miss=()
for t in cc gfortran cmake node npm; do command -v "$t" >/dev/null || miss+=("$t"); done
command -v ninja >/dev/null || command -v make >/dev/null || miss+=("ninja-or-make")
[ "$GUI" = 1 ] && { command -v patchelf >/dev/null || miss+=("patchelf"); }
[ "${#miss[@]}" -eq 0 ] || die "missing tools: ${miss[*]}
  Ubuntu/Debian: sudo apt install build-essential cmake ninja-build gfortran nodejs npm patchelf"
command -v cargo >/dev/null || die "Rust not found — install from https://rustup.rs"
pkg-config --exists fftw3f 2>/dev/null || die "libfftw3f-dev missing — sudo apt install libfftw3-dev"
if [ "$GUI" = 1 ]; then
  pcmiss=()
  for pc in webkit2gtk-4.1 gtk+-3.0 librsvg-2.0; do
    pkg-config --exists "$pc" 2>/dev/null || pcmiss+=("$pc")
  done
  [ "${#pcmiss[@]}" -eq 0 ] || die "missing GUI dev libraries (pkg-config): ${pcmiss[*]}
  Ubuntu/Debian: sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libssl-dev libsoup-3.0-dev"
fi
GEN=Ninja; command -v ninja >/dev/null || GEN="Unix Makefiles"
ok "cc/gfortran/cmake ($GEN)/node, system FFTW3f$([ "$GUI" = 1 ] && echo ', webkit2gtk-4.1, patchelf')"

# The DeepCW AI CW model (AGPL-3.0, (c) e04) is NOT committed — it is gitignored and staged
# into src-tauri/resources/deepcw by the caller (see that folder's README.md). Tauri's resource
# glob matches the directory whether or not the model is in it, so a missing model bundles a
# .deb that installs fine, runs fine, and silently has no AI CW decoder — 14 MB lighter with no
# error anywhere. A CI checkout has no way to obtain the file, so this is the DEFAULT there,
# not an edge case. Fail loudly instead of shipping a quietly-lobotomised build.
if [ "$GUI" = 1 ]; then
  dcw="$REPO/src-tauri/resources/deepcw"
  for f in model.onnx model.onnx.json; do
    [ -s "$dcw/$f" ] || die "missing $dcw/$f — the DeepCW model is gitignored and must be staged
  before bundling, or the build silently ships without the AI CW decoder.
  See src-tauri/resources/deepcw/README.md for provenance and how to fetch/fold it."
  done
  ok "DeepCW model staged ($(du -h "$dcw/model.onnx" | cut -f1))"
fi

# 2 — libtempo native modem test exes (proves the native chain; system FFTW3f via pkg-config) --
bold "2/4  libtempo native modem test exes"
# WX selects the WSJT-X-derived modem source. Unset (the normal case) means the in-tree
# vendored copy at libtempo/vendor/wsjtx. Export WX=/path/to/wsjtx-source to build against a
# different checkout; ft1-sys/build.rs reads the same variable, so both stay in step.
cmake -S "$REPO/libtempo" -B "$REPO/libtempo/build-linux" -G "$GEN" -DCMAKE_BUILD_TYPE=Release \
  ${WX:+-DWX="$WX"} >/dev/null
cmake --build "$REPO/libtempo/build-linux" >/dev/null
for e in tempodeep_test_standalone roundtrip tempofast_test_standalone acquire; do
  [ -f "$REPO/libtempo/build-linux/$e" ] && ok "$e" || warn "$e not produced"
done

if [ "$GUI" = 0 ]; then bold "Modem exes done (--no-gui)."; exit 0; fi

# 3 — UI build deps ---------------------------------------------------------------------------
bold "3/4  Web UI dependencies"
( cd "$REPO/ui" && npm ci >/dev/null )
ok "ui/node_modules"

# 4 — the GUI app + offline .deb + AppImage ---------------------------------------------------
bold "4/4  Nexus GUI app + .deb + AppImage"
cargo tauri --version >/dev/null 2>&1 || { warn "installing tauri-cli…"; cargo install tauri-cli --version "=2.11.5" --locked; }
[ -f "$REPO/src-tauri/icons/128x128.png" ] || python3 "$REPO/scripts/gen-icons.py"
# Linux BUNDLES its own Hamlib as of 2026-08-24 — see scripts/fetch-hamlib-unix.sh for why: the
# AppImage installs nothing by definition, so "apt install libhamlib-utils" was a CAT-dead
# default for the one package whose whole promise is that you do not have to. The .deb keeps its
# `depends: libhamlib-utils` as belt-and-braces; the bundled copy wins regardless, because the
# resolver checks beside-the-executable paths before PATH.
#
# The Windows .dll/.exe still must not ride along in a Linux bundle. The Windows build re-stages
# them via fetch-hamlib.sh, so removing them here is safe.
#
# Remove ONLY the untracked Windows binaries. This used to `rm -rf` the whole directory and
# recreate it with just a README — which DELETED four TRACKED Hamlib license files
# (AUTHORS/COPYING/COPYING.LIB/LICENSE) on every run, leaving the working tree dirty and, worse,
# one `git add -A` away from committing the removal of the license texts Hamlib's LGPL requires
# us to ship. The tracked README.txt is byte-identical to what that heredoc wrote, so nothing
# was gained by recreating it. Bit us for real on 2026-07-20.
"$REPO/scripts/fetch-hamlib-unix.sh"

find "$REPO/src-tauri/resources/hamlib" -type f \
  \( -name '*.dll' -o -name '*.exe' -o -name '*.lib' -o -name '*.def' \) -delete
# Safety net for the delete above: if it ever touches a TRACKED file (the LGPL license
# texts Hamlib requires us to ship), stop. Only meaningful inside a git work tree — the
# Pi Docker build COPYs the source WITHOUT .git (.dockerignore excludes it), so skip the
# check there rather than error on "not a git repository".
if git -C "$REPO" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git -C "$REPO" diff --quiet -- src-tauri/resources/hamlib || \
    die "build-linux.sh modified TRACKED files under src-tauri/resources/hamlib — refusing to
  continue. Those are the LGPL license texts Hamlib requires us to distribute; restore with
  'git checkout -- src-tauri/resources/hamlib/'."
fi
# THE GTK PLUGIN IS PINNED. The AppImage's GTK start-up hook (apprun-hooks/linuxdeploy-plugin-gtk.sh:
# where GTK looks for modules, which theme, GDK_BACKEND=x11) is written by linuxdeploy-plugin-gtk.sh,
# which tauri's bundler downloads from the `master` branch of tauri's fork — skipping the download
# only when the file is already in its tools directory (tauri-bundler 2.9.4,
# bundle/linux/appimage/linuxdeploy.rs, `if !gtk.exists()`). A moving branch let the shipped
# AppImage change with no commit here, and it did: the fork's 2026-09-20 sync with upstream is why
# 1.14.0 printed `Failed to load module "canberra-gtk-module"` at start-up and 1.13.0 did not (the
# GTK_PATH repair further down). So the file is put there first, from a fixed commit, and refused
# unless its digest matches. The pin is the commit 1.14.0 was built with, so the hook is the one
# already in the field plus that repair. To move it, read the script's diff, then change both
# values together. The directory is the bundler's own: dirs::cache_dir() (an absolute
# XDG_CACHE_HOME, else ~/.cache) joined with `tauri` — bundle.useLocalToolsDir would move it, and
# nothing sets that.
#
# AND SO IS EVERYTHING ELSE THAT BUNDLER DOWNLOADS (`prepare_tools`, same file): AppRun, linuxdeploy,
# and its gstreamer and appimage plugins, each fetched only when absent, two from moving refs (the
# gstreamer plugin from `master`; the appimage plugin from a `continuous` release its CI rebuilds on
# the 1st of every month). And that plugin's appimagetool downloads the AppImage RUNTIME, the first
# code an operator's machine runs when the AppImage starts, from type2-runtime's `continuous` release
# on every pack unless it is handed one. It is handed the pinned one through LDAI_RUNTIME_FILE, here
# and in the repack below, and release.yml's Verify step proves the shipped AppImage carries it. The
# two `continuous` builds have no fixed URL, so those pins are the last tagged releases:
# linuxdeploy-plugin-appimage 1-alpha-20250213-1, and type2-runtime 20251108 (the runtime source
# 1.15.0 shipped, built by an older toolchain). Only the x86_64 tools are pinned, because no arm64
# AppImage is built anywhere (the Pi packages are .deb only).
case "${XDG_CACHE_HOME:-}" in /*) tauri_tools="$XDG_CACHE_HOME/tauri" ;; *) tauri_tools="$HOME/.cache/tauri" ;; esac
pinned=()
# pin_tool <file> <url> <sha256> [<sha256 of the file as the bundler leaves it>]
pin_tool() {
  local f="$tauri_tools/$1"
  if ! echo "$3  $f" | sha256sum -c --status - 2>/dev/null \
     && ! { [ -n "${4:-}" ] && echo "$4  $f" | sha256sum -c --status - 2>/dev/null; }; then
    mkdir -p "$tauri_tools"
    curl -fsSL -o "$f.part" "$2" || die "could not download $1 from $2"
    echo "$3  $f.part" | sha256sum -c --status - \
      || die "$1 from $2 does not match its pinned sha256 (got $(sha256sum "$f.part" | cut -d' ' -f1))
  — refusing to build an AppImage with a tool nobody has read."
    mv -f "$f.part" "$f"
  fi
  chmod +x "$f"
  pinned+=("$1 $3 ${4:-}")
}
pin_tool linuxdeploy-plugin-gtk.sh \
  https://raw.githubusercontent.com/tauri-apps/linuxdeploy-plugin-gtk/dda522bce37387f1b853d9095713bfaa924c8423/linuxdeploy-plugin-gtk.sh \
  7804c9eef13e59bf2783aad9882ef9db8f3f3f9e8d631874b1d348d550a3693f
if [ "$(uname -m)" = x86_64 ]; then
  pin_tool AppRun-x86_64 \
    https://github.com/tauri-apps/binary-releases/releases/download/apprun-old/AppRun-x86_64 \
    f30140a43a0a59e46db21bdefdf749b9e9f2c6946e92afabbacf98b8ae73fb4f
  # The bundler zeroes three bytes of this one in place on every build (its AppImage magic, so that
  # desktop-integration tools leave it alone), hence the second digest.
  pin_tool linuxdeploy-x86_64.AppImage \
    https://github.com/tauri-apps/binary-releases/releases/download/linuxdeploy/linuxdeploy-x86_64.AppImage \
    e762bea85c8eb0d4b3508d46e5c1f037f717d0f9303ae3b4aafc8b04991fa1ef \
    20eebde3c18ae2e44279bd624fc72482503aece216d5d77f10932235342f71c1
  pin_tool linuxdeploy-plugin-gstreamer.sh \
    https://raw.githubusercontent.com/tauri-apps/linuxdeploy-plugin-gstreamer/2a2e67491c32995a3f279ad0ecbe77abd512b42a/linuxdeploy-plugin-gstreamer.sh \
    c107b49d84edbffc6ab226ed1007e0626a4f7aa2c3a36b7782bef62351d49e94
  pin_tool linuxdeploy-plugin-appimage.AppImage \
    https://github.com/linuxdeploy/linuxdeploy-plugin-appimage/releases/download/1-alpha-20250213-1/linuxdeploy-plugin-appimage-x86_64.AppImage \
    992d502a248e14ab185448ddf6f6e7d25558cb84d4623c354c3af350c25fccb3
  pin_tool runtime-x86_64 \
    https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64 \
    2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d
  export LDAI_RUNTIME_FILE="$tauri_tools/runtime-x86_64"
fi
ok "the bundler's tools are pinned and sha256-verified (${#pinned[@]})"
# BUILD PATHS: map $HOME to `~` for every compiler `cargo tauri build` runs, as
# build-windows-cross.sh does (its comment has the detail). rustc embeds source paths for panic
# locations, gcc for __FILE__, gfortran for its run-time and I/O error messages, and built under a
# home directory each of them carries the account name into the binary. Not set before
# fetch-hamlib-unix.sh: Hamlib's configure leaves out its default -O2 when CFLAGS is set, and it
# builds in a temporary directory, so it embeds no home path anyway. RUSTFLAGS REPLACES `rustflags`
# from a cargo config file rather than adding to it; this repo sets none there. gfortran ignores
# -ffile-prefix-map for those paths, hence the launcher.
export RUSTFLAGS="${RUSTFLAGS:+$RUSTFLAGS }--remap-path-prefix=$HOME=~"
export CFLAGS="${CFLAGS:+$CFLAGS }-ffile-prefix-map=$HOME=~"
export CXXFLAGS="${CXXFLAGS:+$CXXFLAGS }-ffile-prefix-map=$HOME=~"
export CMAKE_Fortran_COMPILER_LAUNCHER="$REPO/scripts/fortran-remap-home.sh${CMAKE_Fortran_COMPILER_LAUNCHER:+;$CMAKE_Fortran_COMPILER_LAUNCHER}"
# nexus-radev2, the program that decodes RADEV2: built from vendor/, after the paths above are mapped.
bash "$REPO/scripts/build-freedv-helper.sh"
ok "FreeDV helper staged"
# The signature Tauri makes HERE is over bytes the repack below replaces, so it is deleted the
# moment the build finishes and remade at the end over the final file. `latest.json` is generated
# FROM the `.sig`, and a stale one does NOT fail anything: it ships, and every Linux self-update
# then fails verification. Deleting it is what makes that unrepresentable rather than merely
# avoided — after this point no `.sig` exists until the one made over the shipped bytes.
#
# ⚠️ DO NOT withhold the key without `--no-sign` (`env -u` alone is what this file did until
# 1.8.0, and it broke the release build). Tauri treats "a pubkey is configured but no private key
# is present" as a FATAL error, not a warning — it bundles both artifacts and then exits 1 with
# "A public key has been found, but no private key". `--no-sign` is the supported way to build
# without the key, and it is passed exactly when no key is present. That is how release.yml runs
# this script: its build job never sees the key, and a separate job signs the finished AppImage.
# A local build with the key in ~/.nexus-build.env still signs, below.
no_sign=(); [ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ] || no_sign=(--no-sign)
( cd "$REPO/src-tauri" && cargo tauri build --features radio,custom-protocol --bundles deb,appimage "${no_sign[@]}" )
# Kill the premature signature immediately — before the repack, so there is no window in which a
# stale one could be picked up by anything.
find "$REPO/src-tauri/target/release/bundle/appimage" -name '*.AppImage.sig' -delete 2>/dev/null || true
ok "Nexus .deb + AppImage"
# The pins only hold while the bundler leaves the files alone. tauri-cli 2.12.0 does not: it
# re-downloads the gtk script from `master` on every build, and this check refused the 1.15.0
# AppImage for it. So tauri-cli is pinned at 2.11.5 (above, and in release.yml and the Windows scripts).
for p in "${pinned[@]}"; do
  read -r name sha alt <<<"$p"
  echo "$sha  $tauri_tools/$name" | sha256sum -c --status - 2>/dev/null \
    || { [ -n "$alt" ] && echo "$alt  $tauri_tools/$name" | sha256sum -c --status - 2>/dev/null; } \
    || die "the pinned $name was replaced during the build — the AppImage was made with an unpinned
  copy. Check the bundler's download logic before shipping it."
done

# --- The Wayland client library has to come from the HOST (#138) --------------------------------
#
# linuxdeploy's GTK plugin copies GTK's dependencies wholesale into the AppDir, and that sweeps in
# `libwayland-client.so.0`. A Wayland client library talks a protocol version to the compositor it
# finds at runtime, so it must be the HOST's copy — which is why it is on AppImage's own
# excludelist (`AppImage/pkg2appimage/excludelist`), and the plugin's bulk copy bypasses that list.
#
# Shipping ours meant Nexus opened to a blank white window on Fedora 44 (#138, M0LHJ): the bundled
# Ubuntu-built copy loses to the host's newer compositor, graphics init fails, nothing is drawn.
# His own workaround is the proof of the mechanism —
# `LD_PRELOAD=/usr/lib64/libwayland-client.so.0` forces the system copy back in front and Nexus
# starts. Confusingly the app is not even a Wayland client: the AppRun forces `GDK_BACKEND=x11`,
# so this runs under XWayland and the library is still loaded further down the stack.
#
# ONLY that one library is removed. Its three siblings (`-egl`, `-cursor`, `-server`) are bundled
# too but are NOT on the excludelist, and nothing in the report points at them — removing them
# would be a guess, and a guess here is a build that fails to start for somebody else.
# ⚠️ AN ABSENT AppImage IS NORMAL, NOT AN ERROR. `scripts/Dockerfile.pi` seds the bundle list down
# to `--bundles deb` and runs this same script for both Raspberry Pi bases, so on those builds
# there is no AppImage to repack and nothing to sign. Failing here would take out both Pi jobs.
appimage=$(find "$REPO/src-tauri/target/release/bundle/appimage" -name '*.AppImage' -print -quit \
  2>/dev/null || true)
# The FreeDV helper is looked up in the finished packages themselves, and started from them.
deb=$(ls -t "$REPO/src-tauri/target/release/bundle/deb"/*.deb | head -1)
debdir=$(mktemp -d)
dpkg-deb -x "$deb" "$debdir" || die "could not unpack the .deb"
bash "$REPO/scripts/check-freedv-package.sh" "$debdir" "$REPO/src-tauri/resources/freedv/nexus-radev2"
rm -rf "$debdir"
if [ -z "$appimage" ]; then
  ok "no AppImage in this bundle set (.deb-only build) — nothing to repack or sign"
else

work=$(mktemp -d)
( cd "$work" && "$appimage" --appimage-extract >/dev/null ) || die "could not unpack the AppImage"

# ─────────────────────────────────────────────────────────────────────────────────────────
# GSTREAMER PLUGINS — without these every alert tone in the app is silently dead.
#
# linuxdeploy bundles GStreamer's ten CORE libraries and ZERO plugins, then unconditionally
# exports GST_PLUGIN_SYSTEM_PATH_1_0 pointing INSIDE the AppImage at a directory it never
# created. Setting that variable suppresses GStreamer's default scan, so the host's plugins
# are not found either: measured on a real machine, 257 plugins visible normally, ONE with
# the AppImage's environment. The bundled libgstreamer is also relocatable and derives the
# same missing path on its own, so it is broken twice over.
#
# WebKitGTK implements Web Audio on GStreamer — appsrc and autoaudiosink for output, appsink
# for decodeAudioData — which is exactly the three elements an operator sees it fail to find:
#     GStreamer element appsink not found. Please install it.
# The band-edge tones, the alert sounds and the DXped alarm all go through Web Audio, so in
# the AppImage they simply never sound. RX/TX audio is untouched (that is native cpal).
#
# The plugins are COPIED IN rather than pointed at on the host, deliberately: a host with a
# newer GStreamer than the core libraries linuxdeploy bundled would fail in a different and
# harder-to-read way. These come from the same machine that supplied the core, so they match.
# About 1.4 MB against a 116 MB AppImage.
gst_dst="$work/squashfs-root/usr/lib/gstreamer-1.0"
if [ -d "$gst_dst" ] && [ -n "$(ls -A "$gst_dst" 2>/dev/null)" ]; then
  ok "the AppImage already carries GStreamer plugins — leaving them alone"
else
  gst_src=""
  for d in /usr/lib/x86_64-linux-gnu/gstreamer-1.0 /usr/lib64/gstreamer-1.0 /usr/lib/gstreamer-1.0; do
    [ -d "$d" ] && { gst_src="$d"; break; }
  done
  if [ -z "$gst_src" ]; then
    warn "no host GStreamer plugin directory found — the AppImage will ship without alert"
    warn "tones. Install gstreamer1.0-plugins-base and gstreamer1.0-plugins-good and rebuild."
  else
    mkdir -p "$gst_dst"
    copied=0
    for plug in coreelements app autodetect audioconvert audioresample pulseaudio \
                typefindfunctions playback; do
      f="$gst_src/libgst$plug.so"
      [ -f "$f" ] && { cp "$f" "$gst_dst/" && copied=$((copied + 1)); }
    done
    # A positive control on the copy: the three elements WebKit asks for by name live in
    # coreelements (appsink/appsrc come from `app`, autoaudiosink from `autodetect`), so a
    # count alone would not prove the right ones landed.
    for need in app autodetect coreelements; do
      [ -f "$gst_dst/libgst$need.so" ] \
        || die "libgst$need.so did not reach the AppImage — refusing to ship an AppImage whose
  alert tones cannot work. Is gstreamer1.0-plugins-base/-good installed on this machine?"
    done
    ok "bundled $copied GStreamer plugins ($(du -sh "$gst_dst" | cut -f1)) — alert tones will sound"
  fi
fi

# ─────────────────────────────────────────────────────────────────────────────────────────
# GST-PLUGIN-SCANNER — the plugins' out-of-process loader, and the second half of the fix
# above. GStreamer prefers to introspect plugins in a helper CHILD process (a bad plugin
# then crashes the helper, not WebKit); the bundled relocatable libgstreamer derives the
# helper's path relative to itself, inside the AppImage, where nothing ever put it. Field
# report (the same Linux operator who confirmed the file-chooser fix):
#     GStreamer-WARNING: External plugin loader failed ... You might need to set the
#     GST_PLUGIN_SCANNER environment variable ...
# GStreamer falls back to loading plugins IN-PROCESS — which is why the tones work anyway —
# but the fallback trades away the crash isolation and scares every operator who reads the
# log. Bundle the helper from the same machine that supplied the plugins, and point
# GST_PLUGIN_SCANNER at it from the hook AppRun already sources.
scanner_dst="$work/squashfs-root/usr/libexec/gstreamer-1.0"
if [ -f "$scanner_dst/gst-plugin-scanner" ]; then
  ok "the AppImage already carries gst-plugin-scanner — leaving it alone"
else
  scanner_src=""
  for c in /usr/lib/x86_64-linux-gnu/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner            /usr/libexec/gstreamer-1.0/gst-plugin-scanner            /usr/lib64/gstreamer-1.0/gst-plugin-scanner            /usr/lib/gstreamer-1.0/gst-plugin-scanner; do
    [ -f "$c" ] && { scanner_src="$c"; break; }
  done
  if [ -z "$scanner_src" ]; then
    warn "gst-plugin-scanner not found on this machine — the AppImage will keep GStreamer's"
    warn "in-process fallback (works, but warns in the log and loses crash isolation)."
  else
    mkdir -p "$scanner_dst"
    cp "$scanner_src" "$scanner_dst/" && chmod +x "$scanner_dst/gst-plugin-scanner"
    [ -x "$scanner_dst/gst-plugin-scanner" ]       || die "gst-plugin-scanner did not land executable — refusing to repack"
    # The env var, in the hook AppRun sources (falling back to AppRun itself — it is a
    # shell script). Idempotent: skip if some earlier run already added it.
    hook="$work/squashfs-root/apprun-hooks/linuxdeploy-plugin-gtk.sh"
    [ -f "$hook" ] || hook="$work/squashfs-root/AppRun"
    if grep -q "GST_PLUGIN_SCANNER" "$hook"; then
      ok "GST_PLUGIN_SCANNER already exported in $(basename "$hook")"
    else
      printf '\nexport GST_PLUGIN_SCANNER="$APPDIR/usr/libexec/gstreamer-1.0/gst-plugin-scanner" # bundled helper — see build-linux.sh\n' >> "$hook"
      # Positive control: the export must actually be in the file we ship.
      grep -q 'GST_PLUGIN_SCANNER="\$APPDIR' "$hook"         || die "the GST_PLUGIN_SCANNER export did not reach $(basename "$hook") — refusing to repack"
    fi
    ok "bundled gst-plugin-scanner + exported GST_PLUGIN_SCANNER — the loader warning goes away"
  fi
fi

# ─────────────────────────────────────────────────────────────────────────────────────────
# THE DESKTOP'S OWN GTK MODULES — event sounds (canberra-gtk-module), and the theme and
# window-decoration helpers some desktops add. The desktop asks GTK to load them (GTK_MODULES, or
# the Gtk/Modules XSETTING gnome-settings-daemon publishes), and GTK 3 looks ONLY in GTK_PATH and
# then $GTK_EXE_PREFIX/lib/gtk-3.0. The hook points both inside the AppImage, which carries none
# of them, so each one fails on every start, once per place the desktop names it:
#     Gtk-Message: ...: Failed to load module "canberra-gtk-module"
# Up to 1.13.0 the hook came from tauri's fork of the plugin, which appended the host's GTK 3
# directories (fork commit c273eb7a96, after tauri#3715 — these same messages); its 2026-09-20
# sync with upstream dropped them, and 1.14.0 printed the lines. They go back AFTER the bundled
# directory, in 1.13's order, so a module the AppImage carries still wins. Measured on GTK 3.24.41
# with the shipped hooks: 1.13.0's loads the host's canberra module, 1.14.0's cannot see it.
#
# The hook is EVALUATED, the way AppRun sources it, not grepped: the fork's wording listed the host
# directories inline and upstream's does not, and both must come out right — a hook that already
# reaches them is left alone. The appended line is a bare export on purpose: AppRun sources the hook
# under `set -e`, so a line there that can fail stops the AppImage from starting at all.
hook_gtk_path() {  # the GTK_PATH a hook hands GTK, with APPDIR stubbed as /APPDIR
  ( set +euo pipefail; export APPDIR=/APPDIR; unset GTK_PATH
    # shellcheck disable=SC1090  # the hook is generated at bundle time, so there is no fixed path
    . "$1" >/dev/null 2>&1; printf '%s' "${GTK_PATH:-}" )
}
hook_reaches_host_gtk3() {  # <hook> <dirs>: bundled directory first, then every one of <dirs>
  local path d
  path=":$(hook_gtk_path "$1"):"
  case "$path" in ":/APPDIR/"*) ;; *) return 1 ;; esac
  local IFS=:
  for d in $2; do
    case "$path" in *":$d:"*) ;; *) return 1 ;; esac
  done
}
host_gtk3="/usr/lib64/gtk-3.0:/usr/lib/$(dpkg-architecture -qDEB_HOST_MULTIARCH 2>/dev/null \
  || echo "$(uname -m)-linux-gnu")/gtk-3.0"
gtk_hook="$work/squashfs-root/apprun-hooks/linuxdeploy-plugin-gtk.sh"
[ -f "$gtk_hook" ] || die "the AppImage has no apprun-hooks/linuxdeploy-plugin-gtk.sh — the GTK plugin
  did not run, and the AppImage would start without its GTK environment. Refusing to repack."
if hook_reaches_host_gtk3 "$gtk_hook" "$host_gtk3"; then
  ok "the GTK hook already reaches the host's GTK 3 modules — leaving it alone"
else
  # shellcheck disable=SC2016  # $GTK_PATH is for the hook to expand at launch, not for this script
  printf '\nexport GTK_PATH="$GTK_PATH:%s" # the host GTK 3 modules, after the bundled ones — see build-linux.sh\n' \
    "$host_gtk3" >> "$gtk_hook"
  # Positive control: the hook we ship must now evaluate to the bundled directory first and the
  # host's after it, or the repack below would ship the lines while reporting success.
  hook_reaches_host_gtk3 "$gtk_hook" "$host_gtk3" \
    || die "the AppImage's GTK_PATH still does not reach the host's GTK 3 modules
  ($(hook_gtk_path "$gtk_hook")) — refusing to repack"
  ok "GTK_PATH: bundled modules first, then the host's ($host_gtk3)"
fi

if [ -e "$work/squashfs-root/usr/lib/libwayland-client.so.0" ]; then
  bold "Dropping the host-owned libwayland-client"
  rm -f "$work/squashfs-root/usr/lib/libwayland-client.so.0"
  # A positive control on the removal itself: if the file is still there the repack would ship the
  # bug while reporting success, which is the failure mode this whole section exists to prevent.
  [ ! -e "$work/squashfs-root/usr/lib/libwayland-client.so.0" ] \
    || die "libwayland-client.so.0 survived removal — refusing to repack"
  ok "libwayland-client.so.0 dropped; the host's copy is used instead"
else
  warn "libwayland-client.so.0 is not in this AppImage — nothing to strip (upstream may have"
  warn "fixed it)."
fi

# ONE repack, always. Unpacking gives every folder the umask's mode, not the one it has in the
# package, so a folder closed to others can only be ruled out in the AppDir that is packed here.
bold "Repacking the AppImage"
# The pinned packer placed above, the one that produced the original, so the repack adds no new
# dependency. LDAI_RUNTIME_FILE (exported above) hands it the pinned runtime again.
packer="$tauri_tools/linuxdeploy-plugin-appimage.AppImage"
[ -x "$packer" ] || die "linuxdeploy's appimage plugin is not in $tauri_tools — expected the pinned
  copy placed before 'cargo tauri build'."
# Everyone may read every file and enter every folder, whatever umask and tools this machine has.
chmod -R a+rX "$work/squashfs-root"
"$REPO/scripts/check-appimage-permissions.sh" "$work/squashfs-root" \
  || die "the AppImage would not start for everyone — refusing to repack"
( cd "$work" && APPIMAGE_EXTRACT_AND_RUN=1 ARCH="${ARCH:-x86_64}" OUTPUT=repacked.AppImage \
    "$packer" --appdir squashfs-root >/dev/null 2>&1 ) \
  || die "repacking the AppImage failed"
mv "$work/repacked.AppImage" "$appimage"
chmod +x "$appimage"
ok "AppImage repacked"
# And the files in the finished AppImage, which do come out with the modes they have in it.
( umask 022; mkdir "$work/final" && cd "$work/final" && "$appimage" --appimage-extract >/dev/null ) \
  || die "could not unpack the finished AppImage"
"$REPO/scripts/check-appimage-permissions.sh" "$work/final/squashfs-root" \
  || die "the finished AppImage would not start for everyone — refusing to ship it"
# Not compared with the built one: linuxdeploy writes a library path into every program it packs.
bash "$REPO/scripts/check-freedv-package.sh" "$work/final/squashfs-root"
rm -rf "$work"

# --- Sign, now that the bytes are final ---------------------------------------------------------
# Unsigned when no key is present: a developer build, and release.yml, which signs the finished
# AppImage in a job of its own so that the key never reaches the runner that runs this script.
if [ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
  # It must not exist yet: the build's own signature was deleted above, so anything here would be
  # a signature over pre-repack bytes and every Linux self-update would fail verification.
  [ ! -e "$appimage.sig" ] \
    || die "a .sig already exists before signing — it would cover pre-repack bytes; refusing"
  ( cd "$REPO/src-tauri" && cargo tauri signer sign "$appimage" >/dev/null )
  [ -s "$appimage.sig" ] || die "signing produced no .sig beside the AppImage"
  # Newer than the file it signs, which is the only cheap check that catches a signature made
  # over the wrong bytes.
  [ "$appimage.sig" -nt "$appimage" ] \
    || die "the .sig is older than the AppImage it signs — refusing to publish it"
  ok "AppImage signed for self-update"
else
  warn "no TAURI_SIGNING_PRIVATE_KEY — AppImage left unsigned (a developer build, or release.yml, which signs it in its own job)"
fi

fi  # end: an AppImage was produced

bold "Done ✓  Linux artifacts:"
echo "  .deb     : src-tauri/target/release/bundle/deb/*.deb"
echo "  AppImage : src-tauri/target/release/bundle/appimage/*.AppImage"
echo "  binary   : src-tauri/target/release/nexus"
echo
hlver="$("$REPO/src-tauri/resources/hamlib/rigctld" --version 2>/dev/null | head -1 | awk '{print $3}')"
ok "CAT: Hamlib ${hlver:-?} bundled in both artifacts — nothing for the operator to install."
