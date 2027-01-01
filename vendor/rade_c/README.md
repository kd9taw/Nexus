# C Port of RADE

A C library and set of tools implementing RADE V1 and V2. It was derived from the [reference Python implementation](https://github.com/drowe67/radae) with the assistance of Claude Code, reviewed and tested by the FreeDV team. It passes the same [suite of automated tests](https://github.com/drowe67/radae/pull/66) as the Python version.

## Supported Platforms

Built and tested on Linux-x86, Windows (via wine), and macOS. Linux-x86 (native, gcc) is the reference build where the majority of tests are run.

Due to resource limitations of the core team, we will decline support of additional OSes, instead encouraging the use of externally-maintained fork or patch sets. These patches/forks should be tested using a loss-based test -- examples can be found in [this repo's GitHub workflows](.github/workflows/run_ctest.yml) and the [verification section of drowe67/radae](https://github.com/drowe67/radae/blob/main/doc/verification/verification_procedure.md).

## RADE V2 Status

RADE V2 has been extensively beta tested, including on-air tests by radio amateurs around the world. RADE V1 and V2 are now stable waveforms: any change to the waveform or model weights will be released as a new mode, not as an update to an existing one. Official release announcements are made on the [FreeDV blog](https://freedv.org/blog/). RADE is experimental radio, please see the RADE Introduction and Operator Guide ([FreeDV-036](https://github.com/drowe67/radae/blob/main/doc/rade_intro_waveform.pdf)) for operating tips and known limitations.

## Pipeline Overview

RADE (Radio AutoEncoder) is a neural codec for transmitting speech over HF radio channels. Speech is converted to feature vectors by the FARGAN vocoder (built as part of Opus), encoded by a neural encoder, modulated onto an OFDM waveform, and transmitted as IQ samples. The receive path reverses this: IQ samples are demodulated, decoded by a neural decoder, and synthesised back to speech by FARGAN.

```
  Transmit:
  speech WAV ──► lpcnet_demo ──► features ──► rade_tx_iq ──► IQ @ 8 kHz ──► radio
              (16 kHz)                                      (radio interface)

  Receive:
  speech WAV ◄── lpcnet_demo ◄── features ◄── rade_rx_iq ◄── IQ @ 8 kHz ◄── radio
              (16 kHz)                                      (radio interface)
```

The convenience tools `rade_tx_wav` and `rade_rx_wav` wrap this entire pipeline
in a single command (WAV in, WAV out). For integration into SDR applications,
the `rade_api.h` C API gives direct access to each stage; see
[RadeAPIUse.md](RadeAPIUse.md) for details.

## Build

```
cd rade_c
mkdir build
cd build
cmake -DCMAKE_BUILD_TYPE=Release ..
make -j$(nproc) # or -j$(sysctl -n hw.logicalcpu) on macOS
```

### Opus

librade links in its own copy of Opus (1.6.1), which provides the vocoders
(LPCNet analysis, FARGAN synthesis, bandwidth expansion), with one change to
a buffer size for the RADE V2 decoder (`cmake/PatchOpus.cmake`). By default
the build downloads Opus's release tarball and checks it against the
release's SHA-256. That's the only download, and the tarball already
contains the model data, so nothing else is fetched.

To build without network access (e.g. for a distribution package), give it a
local copy of the tarball, or a directory the tarball's been unpacked into:

```
cmake -DOPUS_URL=/path/to/opus-1.6.1.tar.gz \
      -DOPUS_URL_HASH=SHA256=6ffcb593207be92584df15b32466ed64bbec99109f007c82205f0194572411a1 ..
cmake -DOPUS_URL=/path/to/opus-1.6.1 ..
```

The tarball is downloaded when CMake configures, so without network access
(and without `OPUS_URL` set) configuring stops with these instructions.
Opus is built with the compiler, flags and target CMake is given
(`CMAKE_C_COMPILER`, `CMAKE_C_FLAGS` and the build type's flags, the
compiler launcher, `CMAKE_OSX_DEPLOYMENT_TARGET` and so on), the same as
rade's own sources, so a package build's flags apply to all of librade.

`OPUS_URL` may also be a git snapshot of Opus (e.g. a GitHub archive). That
needs autoconf, automake and libtool, and Opus's `autogen.sh` downloads the
model data from media.xiph.org.

### Building on macOS

Native build using the system Clang/Xcode toolchain -- no cross-compilation
needed. Requires CMake (and sox for the tests); autoconf, automake and
libtool are needed only to build from a git snapshot of Opus (see above):

```
brew install cmake sox
```

Then build as above (`cmake .. && make -j$(sysctl -n hw.logicalcpu)`).

### Installing

`make install` (or `cmake --install .`) installs only what callers need:

- `librade`, which exports just the `rade_*` functions declared in the public
  headers. Its copy of Opus is linked in privately, so it doesn't clash with a
  system `libopus` in the same process.
- `rade_api.h` (the modem) and `rade_speech.h` (speech to features and back,
  and 16 → 48 kHz bandwidth expansion) in `<includedir>/rade`. Neither needs
  Opus or any other header.
- `LICENSE` and `COPYING.opus` in `<docdir>` (see [Licence](#licence)).
- `rade.pc` for pkg-config, and a CMake package providing `rade::rade`:

```
cc app.c $(pkg-config --cflags --libs rade)
```
```cmake
find_package(rade 2.5 REQUIRED)
target_link_libraries(app rade::rade)
```

Set the prefix when configuring (`-DCMAKE_INSTALL_PREFIX=/usr`), as it's
recorded in `rade.pc`.

The command line tools are installed too with `-DRADE_INSTALL_TOOLS=ON`:
`rade_tx_wav` and `rade_rx_wav`, and the [IQ pipeline](#iq-pipeline)'s
`rade_tx_iq`, `rade_rx_iq` and `lpcnet_demo`, which is installed as
`rade_lpcnet_demo` so as not to clash with LPCNet's program of that name.
The test tools aren't installed.

### Cross-compiling for Windows

The `rade` library and its WAV convenience tools (`rade_tx_wav`/`rade_rx_wav`) can be
cross-compiled for Windows from Linux using MinGW-w64. This is the reference cross-compile
setup used to validate the Windows build.

Install the MinGW-w64 toolchain and Wine (Wine is only needed to run/test the result on Linux,
not to build it):

```
sudo apt install mingw-w64 wine
```

Build using the provided toolchain file:

```
cd rade_c
mkdir build-win
cd build-win
cmake -DCMAKE_TOOLCHAIN_FILE=../cmake/toolchain-mingw64.cmake -DCMAKE_BUILD_TYPE=Release ..
make -j$(nproc)
```

Other cross builds work the same way. Opus's `configure` is told the target's GNU triplet
from `CMAKE_C_COMPILER_TARGET` if it's set, or else from the cross compiler itself
(`aarch64-linux-gnu-gcc -dumpmachine`, say), so naming the compiler is enough.

This produces `librade.dll`/`librade.dll.a` (the shared library and its import library) plus
`rade_tx_wav.exe`/`rade_rx_wav.exe`, `rade_tx_iq.exe`/`rade_rx_iq.exe`, `real2iq.exe`,
`rade_v2_text_test.exe`, and `lpcnet_demo.exe`. The remaining CLI test tools
(`rade_bpf_test`, `rade_ber_test`, `rade_v1_text_test`, `rade_dec_v2_test`,
`rade_enc_v2_test`) reference internal (non `rade_api.h`) symbols and don't currently build
on Windows.

Running an `.exe` under Wine needs `libssp-0.dll` (MinGW's `_FORTIFY_SOURCE` runtime support
library) alongside it, since it isn't on Wine's default search path:

Assuming you are in `build-win` just after `make`:
```
cp $(x86_64-w64-mingw32-gcc -print-file-name=libssp-0.dll) src/
cd src && wine ./rade_tx_wav.exe --help
```

**Troubleshooting:**
- Don't reuse a build directory across a native/cross-compile switch -- CMake caches
  `CMAKE_TOOLCHAIN_FILE` on first configure and won't pick up a later change, silently
  producing a native build. Use a fresh directory (e.g. `build-win`, kept separate from
  `build`) when cross-compiling.
- If the Opus `ExternalProject_Add` download step fails with a checksum mismatch, delete
  the corrupted download (`build_opus-prefix/src/build_opus/opus_data-*.tar.gz` under your
  build directory) and rerun. Generic download flakiness, not specific to cross-compiling.

`test/win_loss_check.sh` automates a sanity check that this cross-compiled build is
numerically equivalent to the native Linux build -- (re)builds both the native Linux and
Windows cross-compiled `rade_tx_wav`/`rade_rx_wav` (no separate build step needed first),
runs both through the same TX/RX round trip (the Windows build under Wine), and compares
`loss` (via [radae](https://github.com/drowe67/radae)'s `loss.py`) and the feature files
against a tolerance. This is what CI runs on every push as the Windows check (see
[Supported Platforms](#supported-platforms) above); it can also be run manually:

```
cd ~/rade_c
./test/win_loss_check.sh ~/radae
```

## IQ Pipeline

The primary interface is a streaming IQ pipeline using `rade_tx_iq` and `rade_rx_iq`.
The radio interface — IQ samples produced by `rade_tx_iq` and consumed by `rade_rx_iq` — is
complex float32 (interleaved I,Q) at 8000 Hz. Speech I/O runs at 16000 Hz.

The examples in this README use the sample recordings in this repository (`input_sample.wav` and
`wav/`). They are left out of source tarballs, so run the examples from a git clone, or use your own
speech WAV in their place.

The old names `radae_tx` and `radae_rx` are still built for now but are deprecated, and will be removed
in a future release.

### RADE V1

#### Transmit: WAV → IQ

```
sox ../input_sample.wav -r 16000 -t .s16 -c 1 - | \
  ./src/lpcnet_demo -features /dev/stdin - | \
  ./src/rade_tx_iq > tx1.iq
```

#### Receive: IQ → WAV

```
cat tx1.iq | \
  ./src/rade_rx_iq | \
  ./src/lpcnet_demo -fargan-synthesis /dev/stdin - | \
  sox -t .s16 -r 16000 -c 1 - decoded1.wav
```

### RADE V2

#### Transmit: WAV → IQ

```
sox ../input_sample.wav -r 16000 -t .s16 -c 1 - | \
  ./src/lpcnet_demo -features /dev/stdin - | \
  ./src/rade_tx_iq --v2 > tx2.iq
```

#### Receive: IQ → WAV

```
cat tx2.iq | \
  ./src/rade_rx_iq --v2 | \
  ./src/lpcnet_demo -fargan-synthesis /dev/stdin - | \
  sox -t .s16 -r 16000 -c 1 - decoded2.wav
```

## WAV Convenience Tools

These tools wrap the full pipeline for simple WAV-in, WAV-out use, handling
the real→IQ conversion internally. Useful for quick tests with off-air recordings.

### Quick Start

The simplest way to try RADE is with the WAV convenience tools. From the build directory:

```
# RADE V1
./src/rade_tx_wav ../input_sample.wav tx_rade1.wav
./src/rade_rx_wav tx_rade1.wav decoded_rade1.wav

# RADE V2
./src/rade_tx_wav --v2 ../input_sample.wav tx_rade2.wav
./src/rade_rx_wav --v2 tx_rade2.wav decoded_rade2.wav
```

This encodes `input_sample.wav` to a RADE waveform and decodes it back to speech —
no additional tools required.

### Real-valued input (SSB radio or off-air WAV)

`rade_rx_wav` accepts a real-valued 8 kHz WAV file directly — for example,
audio recorded from a conventional SSB receiver or a KiwiSDR. Use sox to
resample to 8 kHz first if needed:

```
sox offair.wav -r 8000 -c 1 offair_8k.wav
./src/rade_rx_wav --v2 offair_8k.wav decoded.wav
```

If integrating at the API level, note that real-valued input requires a
different scaling factor than complex IQ — see `RADE_INT16_SCALE` in
`rade_api.h` for the full rationale, and `src/rade_rx_wav.c` for a
worked example.

### rade_tx_wav: Speech WAV → RADE WAV

```
rade_tx_wav [--v2] [-v 0|1] <input.wav> <output.wav>
```

### rade_rx_wav: RADE WAV → Speech WAV

```
rade_rx_wav [--v2] [-v 0|1|2|3] [options] <input.wav> <output.wav>
```

These are the common options. Run either tool with `--help` for the full list, including
the `rade_rx_wav` diagnostic options (feature output and per-symbol logs of the V2 receiver
state, timing, frequency offset, AGC gain, SNR and tuning indicator).

## Files

### Common

| File                | Purpose                                             |
| ------------------- | --------------------------------------------------- |
| `src/rade_api.h`    | Public API                                          |
| `src/rade_api.c`    | API implementation (V1/V2 dispatch)                 |
| `src/rade_tx_iq.c`  | Standalone transmitter executable                   |
| `src/rade_rx_iq.c`  | Standalone receiver executable                      |
| `src/lpcnet_demo.c` | Feature extraction / vocoder synthesis              |
| `src/real2iq.c`     | Real baseband → complex IQ converter                |
| `src/rade_dsp.h/c`  | Complex math utilities, constants, pilot generation |
| `src/rade_bpf.h/c`  | Complex bandpass filter                             |

### RADE V1

| File                  | Purpose                                          |
| --------------------- | ------------------------------------------------ |
| `src/rade_ofdm.h/c`   | OFDM modulation/demodulation                     |
| `src/rade_acq.h/c`    | Acquisition and pilot detection                  |
| `src/rade_tx.h/c`     | Transmitter internals                            |
| `src/rade_rx.h/c`     | Receiver with sync state machine                 |
| `src/rade_enc.h/c`    | Neural encoder                                   |
| `src/rade_dec.h/c`    | Neural decoder                                   |
| `src/rade_enc_data.c` | Encoder weights                                  |
| `src/rade_dec_data.c` | Decoder weights                                  |

### RADE V2

| File                     | Purpose                                          |
| ------------------------ | ------------------------------------------------ |
| `src/rade_v2_ofdm.h/c`   | OFDM modulation/demodulation                     |
| `src/rade_tx_v2.h/c`     | Transmitter internals                            |
| `src/rade_rx_v2.h/c`     | Receiver with sync state machine                 |
| `src/rade_enc_v2.h/c`    | Neural encoder                                   |
| `src/rade_dec_v2.h/c`    | Neural decoder                                   |
| `src/rade_sync.h/c`      | Frame synchronisation                            |
| `src/rade_enc_v2_data.c` | Encoder weights                                  |
| `src/rade_dec_v2_data.c` | Decoder weights                                  |
| `src/rade_sync_data.c`   | Sync weights                                     |

## Verifying RADE Integration

Verification of your RADE integration is essential before any on-air use. A loss test confirms that feature vectors are passing correctly through your encode/decode pipeline, catching issues such as dropped sample buffers or signal processing errors before they manifest as degraded audio on air.

Before testing a hardware or software integration, establish a software-only loss baseline using the C port. This is the C port equivalent of the [reference Python verification](https://github.com/drowe67/radae/blob/main/README.md#verifying-rade-integration) in the radae repo.

Run from `rade_c/build` (requires the `radae` Python repo at `~/radae` for `loss.py`):

```
cd rade_c/build
./src/lpcnet_demo -features ../wav/all.wav features_in.f32
cat features_in.f32 | ./src/rade_tx_iq --v2 > tx_c.f32
cat tx_c.f32 | ./src/rade_rx_iq --v2 -v 0 > features_rx_c.f32
PYTHONPATH=~/radae python3 ~/radae/loss.py features_in.f32 features_rx_c.f32 --clip_start 100 --clip_end 300
```

Expected output (software-only reference, `wav/all.wav`, model `250725`):
```
loss: 0.080 start: 224 acq_time:  1.24 s
```

This matches the Python reference result (loss: 0.081) to within ±10%. When testing a real integration, a loss within ±10% of this figure is considered a pass.

## Automated Testing

The full ctest suite runs on every GitHub push on Linux x86 (the reference platform). Linux ARM, macOS and a Windows cross-compile get build, sanity and loss checks. The tests cover V1 and V2 encode/decode pipelines, channel conditions (AWGN, MPP, MPG, MPD), acquisition, SNR estimation, EOO detection, BER, and the WAV convenience tools.

The tests are defined in [test/ctests.cmake](test/ctests.cmake). They use the [radae](https://github.com/drowe67/radae) Python reference, models and tools, so a radae checkout and build is required. CI uses the radae commit `RADAE_REF` in [run_ctest.yml](.github/workflows/run_ctest.yml), and the `rade_c_radae_ref` ctest fails if your radae checkout differs from it:

```
cd ~
git clone https://github.com/drowe67/radae.git
cd radae
git checkout $(awk '/RADAE_REF:/ {print $2}' ~/rade_c/.github/workflows/run_ctest.yml)
mkdir build && cd build
cmake .. && make
cd ~/rade_c/build
cmake -DRADAE_DIR=~/radae ..
ctest -V
```

Run the tests serially (no `ctest -j`), as they share files in the radae checkout.

## Directory Structure

```
rade_c/
├── CMakeLists.txt
├── cmake/
│   └── BuildOpus.cmake
├── test/                      # ctests (test/ctests.cmake) and test scripts
└── src/
    ├── CMakeLists.txt
    ├── rade_api.h             # Public API
    ├── rade_api.c             # API implementation
    ├── rade_tx_iq.c           # Transmitter executable
    ├── rade_rx_iq.c           # Receiver executable
    ├── lpcnet_demo.c          # Feature extraction / vocoder synthesis
    ├── real2iq.c              # Real → IQ converter
    ├── rade_dsp.h/c           # DSP primitives
    ├── rade_bpf.h/c           # Bandpass filter
    ├── rade_ofdm.h/c          # V1 OFDM mod/demod
    ├── rade_acq.h/c           # V1 acquisition
    ├── rade_tx.h/c            # V1 transmitter internals
    ├── rade_rx.h/c            # V1 receiver internals
    ├── rade_enc.h/c           # V1 neural encoder
    ├── rade_dec.h/c           # V1 neural decoder
    ├── rade_enc_data.c        # V1 encoder weights
    ├── rade_dec_data.c        # V1 decoder weights
    ├── rade_v2_ofdm.h/c       # V2 OFDM mod/demod
    ├── rade_tx_v2.h/c         # V2 transmitter internals
    ├── rade_rx_v2.h/c         # V2 receiver internals
    ├── rade_enc_v2.h/c        # V2 neural encoder
    ├── rade_dec_v2.h/c        # V2 neural decoder
    ├── rade_sync.h/c          # V2 frame sync
    ├── rade_enc_v2_data.c     # V2 encoder weights
    ├── rade_dec_v2_data.c     # V2 decoder weights
    └── rade_sync_data.c       # V2 sync weights
```

## Model weights

rade's neural networks run on weights generated from trained PyTorch models
("checkpoints") kept in the [radae](https://github.com/drowe67/radae)
repository, by export scripts there. These files are generated, and aren't
meant to be edited, except as noted:

| Files in `src/` | radae checkpoint | radae export script |
| --- | --- | --- |
| `rade_enc_data.{c,h}`, `rade_dec_data.{c,h}`, `rade_constants.h` (V1) | `model19_check3/checkpoints/checkpoint_epoch_100.pth` | `export_rade_weights.py` |
| `rade_enc_v2_data.{c,h}`, `rade_dec_v2_data.{c,h}`, `rade_sync_data.{c,h}`, `rade_v2_constants.h` (V2) | `250725/checkpoints/checkpoint_epoch_200.pth` (encoder and decoder), `250725a_ml_sync` (frame sync) | `export_rade_v2_weights.py` |

To regenerate them, from a radae checkout:

```
python3 export_rade_weights.py model19_check3/checkpoints/checkpoint_epoch_100.pth out_v1
python3 export_rade_v2_weights.py 250725/checkpoints/checkpoint_epoch_200.pth 250725a_ml_sync out_v2
```

Regenerating them at radae commit `b007911` (the one CI tests against) with
PyTorch 2.8 gives the files here, with two differences:

- The V1 files have one edit: `init_radeenc()` and `init_radedec()` take an
  `input_dim`/`output_dim` argument where the generated code has the
  dimension written in. Re-apply it after regenerating.
- In both decoders, the float weights, `subias` and `scale` of the five GLU
  layers differ in the last bit or so (at most 1.4e-6). Those layers'
  weight normalisation is folded in when exporting, and that rounds
  differently between PyTorch versions. The int8 weights rade computes with
  are the same.

(At that commit, `export_rade_weights.py` passes `weights_only=True` to
`load_state_dict()`, which current PyTorch rejects; dropping that argument
is all it needs.)

The checkpoints were trained by David Rowe with radae's `train.py`, on what
radae's README describes as about 200 hours of speech from open source
databases; the training settings for the V2 model are in radae's README.
radae is under the BSD 2-Clause licence.

## Licence

rade_c is under the BSD 2-Clause licence ([LICENSE](LICENSE)).

Copyright holders, as given in the source files' headers (where a file has
none, it's under rade_c's licence, as its `SPDX-License-Identifier` line
says):

| Who | What |
| --- | --- |
| Peter B Marks | rade_c ([LICENSE](LICENSE)) |
| David Rowe | most of `src/`: the modem, the V1 and V2 transmitters and receivers, the V2 networks, and tools (2024-2026); the trained models the weight files come from (see [Model weights](#model-weights)) |
| Amazon (Jan Buethe) | `rade_core.h`, `rade_enc.{c,h}`, `rade_dec.{c,h}`: the V1 encoder and decoder, derived from Opus's neural network code (BSD) |
| Mozilla | `lpcnet_demo.c` (from LPCNet, BSD) |
| Mooneer Salem | `rade_speech.{c,h}`, `rade_speech_test.c` and the build's header and export checks (2026) |
| Mark Borgerding | KISS FFT (`kiss_fft*`, `_kiss_fft_guts.h`), under the BSD 3-Clause licence in `kiss_fft.c`; used only by the `rade_bpf_test` tool, not by librade |

librade also contains Opus (currently 1.6.1, built from Xiph.Org's release
tarball with one change, `cmake/PatchOpus.cmake`), which provides the
vocoders behind `rade_speech.h` and the neural network layers rade's models
run on. Opus is under the BSD 3-Clause licence, in `COPYING` in its source
(and in Opus's release tarball). Anything distributing librade, or a program
linked with it, in binary form must therefore reproduce both notices: rade's
`LICENSE` and Opus's `COPYING`. `make install` puts both in `<docdir>` (e.g.
`/usr/share/doc/rade_c/`), Opus's as `COPYING.opus`.

Opus's `COPYING` also notes that Opus is subject to royalty-free patent
licences, listed there.

For packagers: Opus is linked into librade privately (none of it is
exported), so it doesn't conflict with a system `libopus`. It's bundled
rather than taken from the system because rade needs parts of Opus that
system builds don't provide: the LPCNet, FARGAN and OSCE functions (hidden
in a shared `libopus`) and Opus's internal headers (not installed), as well
as the buffer size change above.
