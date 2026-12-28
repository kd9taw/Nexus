# vendor/

Other projects' source, pinned, for FreeDV digital voice. Licences and credits: [NOTICE](../NOTICE),
*FreeDV digital voice*. Built by `crates/freedv-sys`, with no network. Do not edit these files:
that crate's tests compare them with upstream's hashes.

| Path | What | Pin |
|---|---|---|
| `rade_c/` | FreeDV's RADE library, <https://github.com/freedv/rade_c>, 52 of its files as published | tag `v2.0.0`, commit `9d7a950dd6139d3a054a57a98aa19fae52471f6c` |
| `rade_c.sha256` | the hashes of those files, taken from a clone of upstream at that commit | |
| `rade_c-v2-only.patch` | Nexus's one change, applied to a copy in the build folder | |
| `freedv-backend/` | the callsign code of FreeDV's backend, <https://github.com/freedv/freedv-backend>, 4 of its files as published | tag `v2.0.0`, commit `43761e38920012c790c4941e39e1b0b2a2cefd59` |
| `freedv-backend.sha256` | the hashes of those files, taken from a clone of upstream at that commit | |
| `opus-1.6.1.tar.gz` | Xiph.Org's release, whole, from <https://downloads.xiph.org/releases/opus/> | SHA-256 `6ffcb593207be92584df15b32466ed64bbec99109f007c82205f0194572411a1` |

## Left out of rade_c

| Files | Why |
|---|---|
| `src/rade_enc_data.c`, `src/rade_dec_data.c` | version 1's model data, 49 MB. Nexus is version 2 only |
| `src/lpcnet_demo.c`, `src/rade_*_wav.c`, `src/rade_*_iq.c`, `src/real2iq.c` | command-line tools |
| `src/*_test.c`, `src/kiss_fft*`, `src/_kiss_fft_guts.h`, `src/public_headers_check/`, `test/`, `cmake/CheckExports.cmake` | tests, and the FFT only a test uses |
| `src/rade.map`, `src/rade.pc.in`, `src/radeConfig.cmake.in` | for building and installing the shared library, which Nexus does not |
| `wav/`, `FDV_offair.wav`, `input_sample.wav` | recordings of people's voices, with no licence statement |
| `RadeAPIUse.md`, `.github/`, `.gitattributes`, `.gitignore` | not part of the build |

Version 1's hand-written code stays, because `rade_api.c` calls it and is not edited. With no model
data it cannot run: `rade_open()` without `RADE_MODE_V2` returns NULL.

## Left out of freedv-backend

Everything but `src/pipeline/rade_text.{h,cpp}`, `ldpc_code.h` and `HRA_56_56.h`. Of its near
neighbours:

| Files | Why |
|---|---|
| `src/util/audio_spin_mutex.h`, `src/util/logging/ulog.h` | `rade_text.cpp` includes them. Nexus has its own two in `crates/freedv-sys/callsign/`: a standard mutex, and log macros that do nothing |
| `src/pipeline/ldpc_encode.{h,cpp}`, `ldpc_decode.{h,cpp}` | a second way into `ldpc_code.h`, which `rade_text.cpp` does not use |
| `src/pipeline/HRA_56_56.txt` | the same table as text |
| `src/pipeline/test/` | tests |

## Platforms

Built for each platform Nexus has a package for. `scripts/build-freedv-helper.sh` builds the program,
starts it and puts it where the bundler takes it from. A release build without it stops
(`src-tauri/freedv_gate.rs`). On any other platform `crates/freedv-sys` leaves the library out with a
warning, so the rest of the workspace still builds; its `build.rs` has the list.

| Platform | State |
|---|---|
| Linux x86-64 | built and tested |
| Windows x86-64, cross-built from Linux with MinGW-w64 | built, linked and started on Windows; no signal decoded there yet |
| macOS, Apple silicon and Intel | in the list, **not tried yet.** Needs `cmake`, and Apple's command line tools for `make`, `patch` and the compiler. Each kind must be built on a Mac of that kind: no cross build is set up. `MACOSX_DEPLOYMENT_TARGET` is read by CMake and passed on to Opus by upstream's `BuildOpus.cmake`. The callsign code links Apple's `libc++` |
| Raspberry Pi and other 64-bit ARM Linux | in the list, **not tried yet.** Built on ARM itself, as Nexus's Pi packages are. Needs `cmake` and Debian's `build-essential`, which brings `make` and `patch` |
| Windows, built on Windows (MSYS2) | in the list, **not tried yet.** Opus is built by its `configure`, so MSYS2's `make`, `patch` and `sh` are needed |

## Moving to a new version

Clone the new tag, copy the same files, and make its `.sha256` from the clone, not from the copy.
The patch is applied with no fuzz, so it stops the build if the lines around it changed. Repeat the
licence walk of every file, and update NOTICE.
