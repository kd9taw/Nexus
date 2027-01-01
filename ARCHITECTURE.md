# Nexus architecture map

One page to orient before editing. The authoritative crate list is `ls crates/`; each crate's
`//!` module header is its contract — read it first.

## The three layers

```
ui/            React + TypeScript (Vite)  — views, cockpits, panels
   ↕ Tauri invoke/events (ui/src/api.ts ↔ #[tauri::command] fns)
src-tauri/     the shell — ~240 commands, settings, caches, connectors glue
   ↕ plain Rust calls
crates/        domain logic (workspace)   — DSP, protocol, propagation, logbook
   ↕ FFI (cabi shims)
libtempo/      CMake-built native cores   — vendored WSJT-X Fortran/C + FT1 modem
```

Data flows down as commands, up as Tauri events. The UI holds no domain truth; snapshots are
rebuilt from Rust state (do not assume a UI field is stale-frozen — it usually is not).

## Nexus Remote

The shack PC keeps the radio and stays the authority. Everything a remote operator sees is the
station's own Nexus, and everything they do reaches it as input to that Nexus or as one of a
handful of lease and Stop requests; the station decides what is legal and what transmits. The
hosted half (`remote/`: a Cloudflare Worker, one Durable Object room per station, D1 for accounts,
stations, devices and entitlement) carries pictures, sound, signalling and ciphertext and nothing
else. The trust model, routes and limits are in [remote/README.md](remote/README.md).

**Three ways in, one authority.**

- **The hosted page is a stream.** `ui/src/remote-web` builds a page whose operating surface is
  `StreamView.tsx`: the station's own window over WebRTC (VP8 picture, data channels for input,
  PTT and the operation requests, Opus audio both ways), plus Listen (receive audio on the room's
  audio lane) and Stop TX. The station's side is `src-tauri/src/remote_service/stream.rs` over
  `crates/tempo-stream` (`session`, `offer`, `video`, `stun`, `keep_awake`). The old command page,
  which drove the station through its own forms, and its separate FT8/FT4 transmit and logging
  permissions are gone: `remote_service/operations.rs` answers anything that page sent
  `stationUnsupported`, and nothing runs.
- **Nexus on another computer, the full client.** Client mode (`src-tauri/src/client_mode.rs`)
  restarts Nexus with no station of its own and sends every command its screens make to the shack,
  routed and admitted at both ends by one class table (`crates/tempo-client/src/classes.rs`,
  enforced by `src-tauri/src/command_dispatch.rs`; `command_classes.rs` fails a registered command
  with no row). The command link (`tempo-client`'s `link`, `wire`, `tls`) is TLS 1.3 with both raw
  keys pinned. On the shack's own
  network it is a direct connection to `remote_service/lan.rs`, which listens only on one private
  IPv4 address, never a VPN or virtual adapter, and is found by name through Windows' DNS-SD
  (`tempo_stream::lan`). Over the internet the same TLS channel runs inside a pipe through the
  station's room (`remote/src/pipe.ts`, `remote_service/tunnel.rs`), which the room passes on
  unread; the station proves its pairing key and admits only a computer approved at the shack.
  Beside the link run Stop's road and the audio road, each a UDP socket keyed from the link's TLS
  session, found by ICE with a TURN fallback on the internet (`tempo-client`'s `stop_road`,
  `audio_road`, `ice`, `turn`). `still_there.rs` ends an idle internet link after fifteen minutes
  without operator input and a minute more without an answer. `tempo-client` has no Tauri, webview
  or engine in it: without its `device` feature it builds on no engine crate (the log and what
  Stop's road carries of the engine's state are `crates/tempo-base`; the Opus codecs, resamplers
  and headset rings both ends use are `crates/tempo-codec`).
- **A stream window on the shack's network.** A paired computer's Stations on this network window
  (`ui/src/lan`, served by `src-tauri/src/lan_client.rs` from a loopback origin with no Nexus
  command) shows the same stream over the LAN listener.

**Sign-in, pairing and keys.** A station is paired by a code made and approved at the shack, and
can be bound to its owner's account by a sign-in at the shack (`remote_service/account.rs`); the
station checks the issuer's proof itself, with the issuer's keys cached for when the internet is
down. A device listed by the service on the strength of a sign-in is granted control at once
(`GRANTS_ON_SIGN_IN` is on), but held from transmitting: the station holds it for 15 minutes
(`TX_HOLD`) and until the service confirms it emailed the owner. Approve or Allow to transmit at
the shack lifts the hold; a computer paired or enrolled on the shack's own network is never held.
The hold is the station's own record (`remote_service/operations.rs`): the service's device list
cannot lift it, and a restart keeps it while the list still names the device.
Each pairing has a station signing key (P-256, kept in the OS credential store,
`remote_service/station_key.rs`) whose public half is
pinned at the service: the station signs every stream answer with it, and a page checks each
answer against the key the service lists, refuses one without a good signature, keeps the first key
it saw for the station (refusing the stream while the service lists another) and shows that key's
fingerprint for comparison with the shack's. In the other direction, the browser's own device key,
pinned when it was approved, signs its stream offer, and its DTLS certificate must match; the
relay's operation and audio lanes carry a per-message proof from the same key
(`remote_service/lanes.rs`), except `state` and `stopTransmit`.

**Grants, the lease and presence** (`remote_service/operations.rs`). Only a control grant (given
at the shack, given on a sign-in the station checked itself, or restored after a restart for a
device still approved) lets a device take the one controller lease. The lease is five seconds,
renewed by heartbeats, bound to the connection that
took it, and shared by every road; a computer driving the station (on the LAN or through the room)
can take control from the one holding it, whose over ends as a Stop ends it. No grant and no lease
arms TX. While a streamed or client session is attached, the engine holds a transmit presence
permit for it (`crates/tempo-app/src/engine/remote_stream.rs`), minted from the lease and renewed
only by a heartbeat that names a fresh picture (for the full client, a heartbeat on Stop's road
naming a snapshot pushed under two seconds before). When it lapses, the next radio-loop poll runs
`halt_tx`, which ends every transmission at the station, however it started. Presence only ever
stops. A PTT held from afar is honoured only while presence is live, in Phone, and only with the
operator's microphone audio arriving (`engine/remote_mic.rs`); a 200 ms gap in either ends the
over.

**Stop.** Any device holding station control may stop, and an admitted Stop stops everything
transmitting at the station, however it started; it is never refused for its age. Stop's admission
does not wait on the Engine, a file write, D1 or an ordinary command
(`crates/tempo-app/src/remote_control.rs`, `remote_service/operations/transmit_stop.rs`). Each
road has its own way to it: the room's operation lane (no proof needed), the stream's data channel,
and for the full client both the command link and Stop's road, either of which alone stops the
station.

**Audio.** `crates/tempo-codec/src/receive_audio.rs` holds bounded, device-rate copies of the
station's receive audio, published by the RX DSP thread (`crates/tempo-audio/src/rxdsp.rs`)
without draining its capture ring, and copies nothing while no one reads it. One Opus encoder
(`receive_encode.rs`, fanned out by `remote_service/audio.rs`) exists only while someone listens
and feeds every listener: Listen on the relay's audio lane, a stream's audio channel, the client's
audio road. Each listener has its own bounded backlog and
loses its own oldest frames when it falls behind. Listen and a stream's audio need the control
grant and a live lease.

**Entitlement and billing.** Access is the account's entitlement as the Worker reads it from D1: a
trial that starts when a code-paired station is approved at the radio (a station bound by a
sign-in: at its first internet use), a grant made by hand, or a subscription.
Subscriptions go through a separate, private billing Worker that holds the payment keys. Its
binding is written into a deploy only when that environment's `billing.deployed` is true in
`remote/scripts/staging-common.mjs`, and both environments ship with it false, so billing is off
by default and the `billing/checkout` and `billing/portal` routes answer `billingNotAvailable`.

No arbitrary Tauri bridge exists: a page reaches the station only through the requests above, and
the station's native routes refuse any request carrying an `Origin` header.

**Roles on the paired list** (`remote_service/lan/book.rs`). A computer paired over the shack's
network may *operate* (everything above), *log* to the shared station log (below), or both; each
role is its own press at the shack, and a pairing window pairs for one role, which is bound into
both proofs (`lan/pairing.rs`). The paired-computers credential entry keeps exactly its old
meaning, the computers that may operate, and it alone feeds TLS, the hello and the grant: a
logging-only computer is never admitted to operate. The log role lives in an entry of its own
that an older Nexus never reads, so moving between builds fails safe both ways.

## The shared station log

Several computers log into one station log (`crates/tempo-app/src/sharelog`, the store's half in
`crates/tempo-core/src/logbook/share.rs`, the messages in `share_wire.rs`). One computer is
**Home**: it holds the log, the upload logins and the only upload worker. Each other computer is a
**Client** with a full copy of the log in its own store, so every screen reads its log unchanged.

- **Every change goes through one door.** The station's commit asks `sharelog::share_tag` what a
  change carries. On a Client, the change's rows are read into outbox entries (`share_ops.rs`) and
  written in the change's own transaction, so a crash keeps both or neither.
- **The Client's lane** (`sharelog/client.rs`, one per data folder, held by an OS lock file) sends
  the outbox to Home in order and takes Home's change feed into the copy through the same commit,
  so the hot index follows it and nothing echoes back. An entry leaves the outbox only when Home
  has answered it.
- **Home** (`EngineLogHome`) applies each change through its own write path (`logwrite`), by the
  contact's id, and answers only once the change is on disk. Its high-water per Client outbox makes
  a resend harmless. The feed is a table kept by triggers on `qso`, so every write from every
  source moves it. A peer's contact keeps its id and nothing a peer may not say: no confirmation,
  credit or bookkeeping.
- **Only Home uploads.** On a Client the upload queue keeps only the local programs beside it
  (DXKeeper, N3FJP); a Client's contest contacts are held at Home until that Client's switch goes
  off.
- **Join and leave** (`sharelog/join.rs`). A joining computer's log is kept aside, then merged into
  Home's once, by Home's own import and duplicate rule; leaving makes the copy its own log again.
- **The road is a seam.** The session takes a framed channel (`sharelog/session.rs`, `Frames`),
  so Remote's LAN listener can carry it, and the room's tunnel later, with no change above it.

The loopback suite (`crates/tempo-app/tests/sharedlog_loopback.rs`) runs one Home and two Clients
over TCP through an outage, a kill between commit and answer, and a Field Day club event.

## Crates (roles, not an exhaustive list)

| Crate | Role |
|---|---|
| `tempo-core` | Transceiver core: FT1 protocol state, framing, HARQ, presence |
| `tempo-app` | UI-facing application logic wrapping tempo-core; `engine.rs` is the hub (decode passes, QSO log journal, spectrum feeds) |
| `tempo-audio` | Real-radio transport (feature `device`): sound card loop, CAT, PTT, CW keying dispatch (`service.rs`) |
| `tempo-fast` / `tempo-fast-sys` | Safe wrapper / raw FFI for the FT1 4-CPM turbo modem in libtempo |
| `ft8`, `ft4`, … | One thin crate per WSJT-X mode wrapping libtempo's vendored decoder (pattern repeats as modes are added: fst4, q65, jt65, msk144, wspr) |
| `modes` | Mode + signal-source abstractions — the spine that lets cockpits share one rig |
| `propagation` | Openings intelligence, needs engine, spots, repeaters/Program, p533 HF prediction, live fetchers (feature `live`) |
| `tempo-net` | WSJT-X-compatible UDP telemetry + PSK Reporter |
| `tempo-sstv` | SSTV encode/decode |
| `freedv-sys` | Raw FFI to rade_c, the FreeDV project's RADE V2 library, and to freedv-backend's callsign code, built with a copy of Opus of their own from `vendor/`. For a helper program only: nothing may link it beside Nexus Remote's Opus |
| `deepcw` | ONNX inference for the AI CW decoder (model is gitignored — a build without it must fail loudly, not silently ship) |
| `freedv-helper` | `nexus-radev2`, a program of its own around `freedv-sys`: speech and modem samples over stdin and stdout, no device, file or network, and no way to key a radio. `src/protocol.rs` is the contract; `tempo-audio`'s `freedv_proc.rs` starts, watches and ends it |

## Navigating the big files

There are four files where most edits land. Don't scroll them — search them:

- `src-tauri/src/lib.rs` (~11K lines, ~240 commands): find the `#[tauri::command]` whose name the
  UI calls in `ui/src/api.ts`; work outward from there.
- `crates/tempo-app/src/engine.rs` (~15K lines): organized by `impl` blocks
  (SpectrumFeed, DecodePass, DecodeJob, PendingMsgJournal, …) — search the type, not the line.
- `crates/tempo-audio/src/service.rs` (~8K lines): the device-thread loop; keying dispatch lives
  here. Transmit-safety invariants concentrate in this file — smallest possible diffs.
- `ui/src/components/SettingsPanel.tsx` (~7.5K lines): the panel's state, saving, the tab rail and the sections not yet
  split out; most tabs are drawn by a `Settings…Tab.tsx` beside it. Search the visible label text.

## Vendored native code

`libtempo/vendor/` holds WSJT-X DSP sources (GPL) plus other vendored cores, built by
`libtempo/CMakeLists.txt` via each crate's build.rs. Rules: keep per-file license headers, keep
NOTICE current, prefer byte-identical vendoring with local patches documented in the commit
message. `modem-state-manifest.toml` tracks Fortran module-scope state (`save` symbols) — the
audit gate for decoder re-entrancy.

## Test geography

| Layer | Where | What it proves |
|---|---|---|
| Unit | `#[cfg(test)]` in-crate (~1.8K tests) + fixtures in `tests/fixtures/` | Domain logic, parsers, protocol state |
| UI | `ui/src/**/*.test.ts*` (vitest, ~850) | Components, feature logic |
| CI matrix | `.github/workflows/ci.yml` | Workspace + feature-gated builds, the real-daemon tests with the Hamlib we ship, clippy `-D warnings`, MSRV, cargo-deny, Windows cross, Pi ARM |
| Decode parity | maintainer-side lab (recorded corpora vs stock WSJT-X) | The decoders decode what the reference decodes |
| On-air | maintainer with real rig | TX behavior, timing, interop — not automatable here |

Release mechanics: `scripts/release-prep <version>` aligns the three version manifests
(`src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `ui/package.json`), stamps the
CHANGELOG, and re-cuts the bundled TLE seed snapshot
(`src-tauri/resources/tles/tles.json` — the installer's offline satellite catalog, a
committed snapshot with no other moment that refreshes it; best-effort, a stale seed
warns and never fails the bump). Tagging and publishing are maintainer-gated (see
CLAUDE.md).
