//! Tempo real-radio transport.
//!
//! Bridges the transport-agnostic [`tempo_app::engine::Engine`] to a real
//! station: sound-card audio (via `cpal`, behind the `device` feature) and
//! PTT/CAT via Hamlib's `rigctld` daemon over TCP (no `libhamlib` build
//! dependency — just run `rigctld`). The slot-clock loop ([`runtime::Transceiver`])
//! transmits the engine's `poll_tx` waveforms on TX slots (keying PTT) and feeds
//! captured 4-second frames to `ingest` on RX slots.
//!
//! ## Layers
//! - [`rig`] — PTT/CAT via rigctld TCP, serial RTS/DTR, or VOX no-op. Pure std; unit-tested.
//! - [`rigctld_proc`] — builds the `rigctld` command line and launches the daemon. Pure args; unit-tested.
//! - [`rigmodels`] — curated Hamlib rig-model table + name lookup for the UI. Pure; tested.
//! - [`ports`] — serial-port enumeration for the UI (feature `serial`; empty Vec otherwise).
//! - [`frames::RxRing`] — rolling buffer of the latest 4 s of audio. Pure; tested.
//! - [`backend::AudioBackend`] — capture/play seam; [`backend::MockBackend`] for tests.
//! - [`runtime::Transceiver`] — the slot loop tying it all together. Tested with a mock backend.
//! - `device::CpalBackend` (feature `device`) — real sound-card I/O via cpal.
//!
//! The pure layers compile and test with no audio libraries. Build the device
//! backend on the station PC with `--features device` (needs ALSA/CoreAudio/WASAPI
//! at build time and a sound card at runtime).

pub mod amplifier;
/// Amplifier status poll thread — one serial link, once a second, into the snapshot.
/// Owns status polling and guarded amplifier controls. Nothing here keys, unkeys
/// or gates the exciter's TX; amplifier status never proves that RF has stopped.
pub mod amppoll;
/// APRS (AFSK-1200 / AX.25) RX decode thread — same armed-decoder pattern, RX ONLY.
#[cfg(feature = "device")]
pub mod aprsrx;
/// The audio-device LIST the operator picks from, and the rules that build it
/// (ALSA hint → `{name, label}` naming + pruning). Pure string policy — no cpal, no
/// alsa-lib — so it unit-tests in the headless workspace build and on every CI
/// platform; `device::available_devices` supplies the live enumeration.
pub mod audiodev;
pub mod backend;
/// Test-CAT baud-ladder diagnosis for Icom CI-V rigs — probes the SAME serial port at
/// the other common CI-V rates when the configured probe got zero bytes, and composes
/// the exact "fix the app / fix the rig menu" verdict. Pure logic unit-tested; the real
/// probe rides the `serial` feature and runs only in the `test_cat` command context.
pub mod baud_ladder;
/// Record CAT traffic: the operator's self-ending trace of the frequency, mode, split, VFO, PTT
/// and radio-setting commands Nexus asks a radio link to carry out, written into the diagnostic
/// log. Off at every launch.
pub mod cat_trace;
// The audio a remote over carries each way and what feeds and plays it: tempo-codec's, below the
// engine, so that the client core builds without this crate; named here as they always were.
pub use tempo_codec::{
    capture_resample, mic_decode, mic_encode, receive_audio, receive_decode, receive_encode,
    resample, tci_audio, voice,
};
pub mod civ;
/// Who owns this machine's clock, whether it is working, and whether anything
/// Nexus can do would help. Unprivileged, read-only detection through the OS's
/// own tools; the repair (Windows only) is a decision table, not a reflex.
pub mod clockdiag;
/// Opening a serial port used ONLY for DTR/RTS control lines (CW keyline, FSK
/// keyline, serial PTT): the baud ladder that heals a rig refusing a given rate.
/// Pure fallback logic, unit-tested; the real open rides the `serial` feature.
pub mod control_line;
/// The radio is unkeyed when Nexus dies without its quit: by `exit`, a Fortran `STOP`, or a crash.
#[cfg(feature = "device")]
pub mod dying;
/// Whether a radio has a SECOND RECEIVER, and how its two receivers may be paired — a
/// vendor-sourced table, because Hamlib's VFO list says what can be ADDRESSED and not what
/// can RECEIVE. Three-state; UNKNOWN is never "no". Pure; tested.
///
/// The table lives in `tempo-app`, where the engine can consult it (the engine cannot depend
/// on this crate); re-exported here so `crate::dualrx` reads as it always did.
pub use tempo_app::dualrx;
/// Split Operation Fake It's memory of the radio's SPLIT, kept by the radio loop for the radio it
/// drives, not with its connection: a split last seen on refuses every key until a read answers
/// off, whatever the link.
pub mod fake_it_split;
/// Nexus's own FlexRadio client as a CAT daemon (Beta, opt-in per radio): the SmartSDR session,
/// the rigctld shim for the transmit slice, and the slices' report and intents. Needs tempo-net,
/// so it rides the `device` feature like the other Flex code.
#[cfg(feature = "device")]
pub mod flex;
/// FlexRadio native panadapter orchestrator — needs tempo-net (SmartSDR/VITA parsers), so it
/// rides the `device` feature like the rest of the station-side transport code.
#[cfg(feature = "device")]
pub mod flexspectrum;
pub mod frames;
/// Starts, watches and ends the program that runs FreeDV's modem. Cannot key anything.
pub mod freedv_proc;
/// FreeDV's receiver: from the radio's audio to that program, and its speech to the speaker.
pub mod freedvrx;
/// The Sub receiver of a dual-receiver radio on the Hamlib path (the FTDX101 and the TS-990S),
/// through `rigctld`'s raw CAT pass-through.
pub mod hamlib_sub;
/// This computer's headset for a shack it drives over its own network: the shack's audio and a
/// tone out through a fixed cushion, the microphone in, on wait-free rings; the devices behind the
/// `device` feature.
pub mod headset;
/// Nexus's own Icom network (LAN / Wi-Fi) client (Beta, opt-in per radio): one network session to
/// the radio, the native CI-V daemon carried over it, with keying refused. Needs tempo-net, so it
/// rides the `device` feature like the Flex client.
#[cfg(feature = "device")]
pub mod icomlan;
/// A JS8 frame keyed as JS8Call keys one: its TX delay before its period, its wave on the slot
/// clock, nothing once its last tone has gone.
mod js8_slot;
/// JTTY RX decode thread (armed-decoder-on-the-RX-path, the `pskrx` pattern) over the engine's
/// `jtty_rx` driver. RX ONLY — no TX path.
#[cfg(feature = "device")]
pub mod jttyrx;
/// Whether a level Nexus set still stands on a radio that puts old ones back.
#[cfg(feature = "device")]
mod level_hold;
pub mod monitor;
/// Hamlib as it is with an Icom: it answers from a note, and leaves what it did not read.
#[cfg(test)]
mod noted_hamlib;
/// Notification sounds on an output the operator picks, never on a device the station transmits
/// from (VOX safety). The guard and the tones are pure; the output is behind `device`.
pub mod notify_sound;
/// OmniRig (VE3NEA's Windows COM rig-control server) as a CAT backend — a local
/// rigctld-protocol shim over COM, so `Rig` and every CAT verb are unchanged.
pub mod omnirig;
pub mod plugwatch;
pub mod port_prober;
pub mod ports;
pub mod proc_util;
/// PSK31 RX decode thread (armed-decoder-on-the-RX-path, the `rttyrx` pattern).
/// RX side of PSK31 (TX runs in the radio loop — `service.rs`).
#[cfg(feature = "device")]
pub mod pskrx;
/// PstRotatorAz over its own UDP control, served to Nexus as a rotctld on loopback.
pub mod pstrotator;
pub mod radio_ids;
#[cfg(test)]
mod refilling_ring;
pub mod rig;
pub mod rigctld_proc;
pub mod rigctld_server;
pub mod rigmodels;
pub mod rotator;
pub mod rtty_afsk;
pub mod rtty_fsk;
/// RTTY RX decode thread (armed-decoder-on-the-RX-path, the `aicw` pattern).
/// RX ONLY — no TX path.
#[cfg(feature = "device")]
pub mod rttyrx;
pub mod runtime;
pub mod rxdsp;
pub mod rxjudge;
pub mod rxtap;
/// An SDRplay receiver in the RF scope through SDRplay's SDRconnect, over its WebSocket API.
/// Receive only. Needs tempo-net, so it rides the `device` feature like the TCI client.
#[cfg(feature = "device")]
pub mod sdrconnect;
pub mod serial_keyer;
pub mod slot;
/// The receive S-meter on a connection of its own, beside the radio loop.
pub mod smeter_reader;
/// SSTV image/gallery persistence helpers (BMP writer, preview downscale,
/// gallery.json load/save). Pure — no audio device, unit-tested.
pub mod sstv_store;
/// SSTV RX decode thread (VIS detect → progressive image → gallery save).
/// RX ONLY — no TX path.
#[cfg(feature = "device")]
pub mod sstvrx;
/// The listener a test's stand-in radio waits on, which ends with the test.
#[cfg(test)]
mod stand_in;
/// Nexus's TCI client as a CAT daemon: one session to an SDR program's TCI server, served to the
/// radio loop as rigctld on the radio's own port. Needs tempo-net, so it rides the `device`
/// feature like the Flex and Icom network clients.
#[cfg(feature = "device")]
pub mod tci;
pub mod txextras;
/// Where a serial port and a sound card are plugged in, on every system.
pub mod usbplace;
pub mod usbrig;
/// Which rig a sound card or serial port belongs to, from USB topology (macOS).
pub mod usbtopo;
pub mod vfo_b;
pub mod winkeyer;
/// FT-710 waterfall over the radio's internal FT4222 USB→SPI bridge.
pub mod yaesu_wf;

#[cfg(all(feature = "device", feature = "ai-cw"))]
pub mod aicw;
/// The AI CW decode thread's stitch rule (pure; built without the model so it is tested).
pub mod aicw_stitch;

/// Settle the AI CW decoder's CPU-cache probe before any thread exists.
///
/// A pass-through to [`deepcw::warm_cpu_cache_probe`], which is where the reason lives:
/// `tract-linalg` runs `wmic` on Windows without `CREATE_NO_WINDOW`, and that is the
/// command-prompt flash operators reported on the CW screen. The shell calls it through
/// here because `deepcw` is not one of its own dependencies.
///
/// Call once, from the top of the app's entry point — it mutates `PATH` around the probe
/// and is only safe while the process is single-threaded. A no-op build without the AI CW
/// decoder never links `tract` at all, so there is nothing to settle.
pub fn warm_cpu_cache_probe() {
    #[cfg(feature = "ai-cw")]
    deepcw::warm_cpu_cache_probe();
}
#[cfg(feature = "device")]
pub mod device;
#[cfg(feature = "device")]
mod import_worker;
#[cfg(feature = "device")]
pub mod recording_writer;
#[cfg(feature = "device")]
pub mod service;

/// Taken for its whole body by every test here that holds the process's modem lock on purpose (a
/// stand-in for a decode in flight), so no two of them run at once.
///
/// ⚠️ THE MODEM LOCK IS THE WHOLE PROCESS'S, and it is not fair: a test that polls for it can take
/// it the moment another test's stand-in lets it go, ahead of the build that was waiting for it.
/// One such scene keys a boundary whose build waited for its own stand-in, and asserts WSJT-X's
/// window from where that key lands; a sibling's hold of up to 1.5 s taken in between pushes the
/// key past the window, and the over is then keyed late or not at all, exactly as the product
/// should. Holding this for the whole test keeps every such hold out of every other such test.
/// Only these tests take it, and two that decode for minutes on end; ordinary decodes and builds
/// elsewhere do not wait on it.
#[cfg(test)]
pub(crate) fn one_modem_holder() -> std::sync::MutexGuard<'static, ()> {
    static MODEM_HOLDERS: std::sync::Mutex<()> = std::sync::Mutex::new(());
    MODEM_HOLDERS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}
