# Contributing to Nexus

Thanks for your interest in Nexus — an all-mode amateur radio operations center
(FT8/FT4 digital with WSJT-X parity, CW, SSB phone, propagation intelligence,
logging/awards, POTA/SOTA, Field Day) that also carries the experimental Tempo
TempoFast/TempoDeep chat layer. Contributions of all kinds are welcome: code,
documentation, bug reports, and especially **real on-air decode-rate data from
the TempoFast/TempoDeep tiers** (more on that below).

Nexus is maintained by KD9TAW
&lt;contact@hamradiotools.io&gt;. The canonical repo is
<https://github.com/kd9taw/Nexus>; SourceForge mirrors it.

---

## What we value most

The FT8/FT4 tier is in daily production use — it implements the WSJT-X
protocol and is not what needs validation. The **TempoFast and TempoDeep waveforms** are
**validated by simulation only** — AWGN and fading sweeps. In simulation TempoFast
reaches its 50% decode threshold around **-15 dB** (AWGN), and TempoDeep around
**-18.6 dB** with only a **~3.7 dB** fading penalty (versus 10+ dB for
FT8-class coherent modes). These numbers have **not yet been confirmed on the
air** — that is the TempoFast/TempoDeep tier's hard remaining gate.

So the single most useful thing you can contribute for the TempoFast/TempoDeep tiers is
**honest on-air observation**: decode rates, SNR/path notes,
antenna/band/conditions, dupes, sequencer hiccups, and bug reports from real
QSOs. Simulation tells us the modem *should* work; only operators can tell us
whether it *does*. Please open issues with as much detail as you can — band,
dial, mode/tier, distance, conditions, and what you saw versus what you
expected.

Published Windows binaries are **cross-compiled and unsigned** — built on Linux
targeting Windows, so SmartScreen warns and the SHA-256 published with each release
is how you check the file. Report what breaks.

---

## How the project is organized

Nexus is a Cargo workspace (Rust 2021) plus a Vite/React/TypeScript UI and a
Fortran/C/C++ modem. Core workspace members are listed below; `Cargo.toml` holds
the complete member list.

| Crate | Path | Responsibility |
|-------|------|----------------|
| `tempo-fast-sys` | `crates/tempo-fast-sys` | Raw FFI to `libtempo`. Its `build.rs` runs CMake to build the modem (cross-aware for `windows-gnu`). |
| `tempo-fast` | `crates/tempo-fast` | Safe wrapper over `libtempo`; includes a `deep` module (TempoDeep mode, in `src/lib.rs`) and a `win_smoke` example (`examples/win_smoke.rs`). |
| `tempo-core` | `crates/tempo-core` | Protocol/domain logic: slot timing, virtual channel, message, QSO, roster, inbox, store-and-forward, Field Day, spectrum, text chunking, TX. |
| `tempo-app` | `crates/tempo-app` | UI-facing logic: serde DTOs (camelCase, `src/dto.rs`), settings, and the live TX/RX `Engine` (Chat / QSO / Field Day modes). Headless-testable. |
| `tempo-audio` | `crates/tempo-audio` | Real transport: `cpal` sound card (feature `device`), rig control (`rigctld` launch / serial RTS-DTR / VOX, feature `serial`), rig models (`src/rigmodels.rs`), and the slot-clock service loop. |
| `tempo-net` | `crates/tempo-net` | WSJT-X-compatible UDP API (magic `0xADBCCBDA`, schema 3) and PSK Reporter spotting. Pure std Rust. |

Outside the workspace:

- `src-tauri/` — Tauri v2 desktop shell. **Standalone crate with its own
  `[workspace]`**, so it is built separately from the main workspace. Features:
  `radio` (= `device` + `serial`) and `custom-protocol`. `main.rs` calls
  `tempo_lib::run()`.
- `ui/` — Vite + React + TypeScript web UI (npm). The TypeScript DTO contract
  in `ui/src/types.ts` mirrors `tempo-app/src/dto.rs` — keep the two in sync.
- `libtempo/` — the modem: Fortran + C + C++, FFTW3 single-precision, **no Qt**.
  `tempofast_cabi.f90` is the C ABI; `libtempo/tempodeep/` is the TempoDeep mode; `mingw-w64.cmake`
  is the cross toolchain file.
- `scripts/` — build and asset scripts (see below).
- `WINDOWS.md`, `LINUX.md`, `MACOS.md` — the authoritative per-platform build and
  setup guides.

---

## Where to put new code

- **Message / protocol types, timing, QSO/Field Day logic** → `tempo-core`.
- **New DTOs or engine behavior exposed to the UI** → `tempo-app` (and mirror
  the DTO in `ui/src/types.ts`).
- **New rig models** → `tempo-audio/src/rigmodels.rs`.
- **Sound card / PTT / CAT transport** → `tempo-audio`.
- **WSJT-X UDP or PSK Reporter changes** → `tempo-net`.
- **UI** → `ui/src`.
- **Modem / waveform changes (TempoFast, TempoDeep, the C ABI)** → `libtempo`, then surface
  through `tempo-fast-sys` (raw) and `tempo-fast` (safe).

When in doubt, match the crate whose responsibility (table above) best fits the
change, and keep the boundary clean — `tempo-core` stays free of I/O,
`tempo-audio` owns the hardware, `tempo-app` glues it together for the UI.

---

## Development environment

### Rust workspace (modem + core + engine + net)

`cargo test --workspace` builds and runs the headless test suite (modem,
engine, net, and TempoDeep round-trips). Because `tempo-fast-sys` compiles `libtempo` via
CMake, the Rust build needs the native modem toolchain available. On
Debian/Ubuntu (or WSL2):

```sh
sudo apt install gfortran cmake ninja-build libfftw3-dev libboost-dev pkg-config make patch python3
```

You need **single-precision FFTW3** (libfftw3-single, included in
`libfftw3-dev`), **Boost headers**, **CMake**, **Ninja**, and **gfortran**.
**make** and **patch** are for the FreeDV library (`crates/freedv-sys`). It is built on 64-bit Linux
(a PC or a Raspberry Pi), on a Mac, and on Windows with the GNU toolchain; [MACOS.md](MACOS.md) and
[WINDOWS.md](WINDOWS.md) say where the two come from there. On any other system Cargo shows a
warning, leaves the library out and builds the rest.
On Linux, `cargo test` and `cargo run` start programs through a **python3** script, `scripts/whole-test`.

> **That list runs the TESTS, not the app.** Building the desktop app needs the GTK/WebKit stack as
> well (`libwebkit2gtk-4.1-dev` is the one people miss). The complete list, and the tests whose
> behaviour depends on whether you have Hamlib installed, are in **[LINUX.md](LINUX.md)**.
Then, from the repo root:

```sh
cargo build
cargo test --workspace   # headless: modem + engine + net + TempoDeep round-trips
```

These tests run headless and do not require a sound card or radio.

### UI (Vite + React + TypeScript)

```sh
npm --prefix ui install
npm --prefix ui run build   # tsc -b && vite build
```

Type-check and run the UI test suite:

```sh
cd ui && npx tsc -b && npx vitest run
```

`npm --prefix ui run dev` starts the Vite dev server for UI work.

### Tauri desktop shell

The desktop app lives in `src-tauri/` (its own workspace). Building the full
app with the live radio loop pulls in `tempo-audio` and needs the platform
audio dev libraries (ALSA / CoreAudio / WASAPI) at build time. Without the
`radio` feature the shell serves app state but does not key the radio — handy
for UI-only work. You'll need `tauri-cli` v2 (`cargo install tauri-cli
--version '^2'`).

### Windows build

Windows is the primary target. Two supported paths, both documented fully in
[`WINDOWS.md`](WINDOWS.md):

- **Native (MSYS2 UCRT64)** — `scripts/build-windows.sh`, with the PowerShell
  wrapper `scripts/build-windows.ps1`. Needs the MSYS2 UCRT64 toolchain
  (`mingw-w64-ucrt-x86_64-{gcc,gcc-fortran,cmake,ninja,fftw,boost,pkgconf}`),
  the Rust GNU toolchain (`rustup default stable-x86_64-pc-windows-gnu`),
  Node.js LTS, and `tauri-cli` v2.
- **Cross-compile from Linux / WSL2** — `scripts/build-windows-cross.sh` (no
  MSYS2 needed). Needs `gcc-mingw-w64-x86-64 g++-mingw-w64-x86-64
  gfortran-mingw-w64-x86-64 cmake ninja-build nodejs npm nsis`, the
  `x86_64-pc-windows-gnu` Rust target, and `tauri-cli`. The script cross-builds
  FFTW3f for you.

Supporting scripts: `scripts/fetch-hamlib.sh` (stages `rigctld` + DLLs as a
Tauri bundle resource so the installer ships CAT control offline) and
`scripts/gen-icons.py` (app icons).

### macOS build

Apple Silicon, documented fully in [`MACOS.md`](MACOS.md). Needs
`brew install cmake ninja gcc fftw boost node` (`gcc` is what provides
`gfortran`; macOS ships no system Fortran), rustup's default host toolchain, and
`tauri-cli` v2 — then `cargo tauri build --features radio,custom-protocol
--bundles app,dmg` from `src-tauri/`.

> **Export `PKG_CONFIG_PATH="$(brew --prefix)/lib/pkgconfig"` first.** Both the
> `libtempo` CMake project and `tempo-fast-sys/build.rs` find FFTW through
> `pkg-config`, and a MacPorts `pkg-config` earlier on `PATH` cannot see
> Homebrew's `.pc` files — which fails as `No package 'fftw3f' found` on a
> machine where FFTW is installed. `MACOS.md` also covers why the Fortran
> runtimes are linked statically (a dynamically-linked `.app` is dead on arrival
> on any Mac without your Homebrew tree) and why there is no universal binary.

---

## Code style

- **Rust 2021.** Before opening a PR, run all three and make sure they pass:

  ```sh
  cargo fmt --all
  cargo clippy --all-targets
  cargo test --workspace
  ```

- **Keep Clippy clean.** `cargo clippy --all-targets` is currently warning-free;
  please keep it that way. If a lint genuinely doesn't apply, prefer a narrow,
  commented `#[allow(...)]` over a blanket suppression.
- **Run `cargo fmt`** — formatting is non-negotiable so diffs stay small.
- **UI:** the build runs `tsc -b`, so it must typecheck. Match the existing
  style in `ui/src`.
- **User-visible strings.** Nexus ships in English, and a small part of the UI now reads its
  text from a catalog so it can be translated later. If you touch one of the migrated files,
  put your string in `ui/src/i18n/en.ts` and call `t()` — a test will tell you if you forget.
  Everything else is still hardcoded English and that is fine; don't migrate a file you were
  not otherwise changing. What must **never** be translated or locale-formatted is
  frequencies, signal reports, callsigns, grids, band/mode names, ADIF fields and macro
  tokens — see [`docs/i18n.md`](docs/i18n.md), which explains the rule and why a decimal comma
  in a frequency is an operating fault rather than a cosmetic one.
- Keep changes minimal and focused — touch only what the change requires.

---

## Branch / PR workflow

1. Fork (or branch off `main` if you have push access) — don't commit
   directly to `main`.
2. Make your change on a topic branch, with focused commits.
3. Run `cargo fmt --all`, `cargo clippy --all-targets`, and
   `cargo test --workspace` locally; if you touched the UI, also run
   `cd ui && npx tsc -b && npx vitest run`; for a cross-compiled Windows
   build, run `./scripts/build-windows-cross.sh`.
4. Open a pull request against `main` describing **what** changed and **why**.
   For modem/waveform or protocol changes, say how you validated it (and call
   out clearly if it's simulation-only).
5. Expect review and iteration — small, well-scoped PRs merge fastest.

If you're reporting a bug rather than fixing one, an issue with reproduction
details (and, for on-air problems, band/conditions/SNR) is hugely valuable on
its own.

---

## License & Developer Certificate of Origin

Nexus is licensed under **GPL-3.0-only** (full text in
[`COPYING`](COPYING)). By submitting, you agree your contribution is licensed
under **GPL-3.0-only**, the project's license.

Nexus derives from WSJT-X (Joe Taylor K1JT and the WSJT Development Group,
GPLv3) and bundles/links other free software — see [`NOTICE`](NOTICE) for the
heritage and third-party licenses. Keep new dependencies license-compatible
with GPLv3.

Please **sign off** your commits to certify the
[Developer Certificate of Origin](https://developercertificate.org/):

```sh
git commit -s
```

This adds a `Signed-off-by: Your Name <you@example.com>` trailer, asserting you
have the right to submit the contribution under the project's license.

---

Welcome aboard, and 73. The fastest way to help Nexus cross the TempoFast/TempoDeep
remaining gate is to get it on the air and tell us what you hear.
