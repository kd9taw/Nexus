//! ⭐ An FT2 over is built while a decode holds the modem, as an FT8 or FT4 over is.
//!
//! The FT2 decoder holds the modem for its whole pass, and on a slow computer that pass outlasts
//! FT2's 3.75 s period. An over built with the vendored encoder needed the same modem, so it waited
//! for the decode and keyed late, or not at all when its slot had ended meanwhile. FT2's encoder
//! is FT4's at half the symbol length, and FT4's is built without the modem (`modes::wsjt77`), so
//! FT2's is now too: neither WSJT-X nor the program FT2 comes from ever makes a transmission wait
//! for its decoder.
//!
//! A test binary of its own because the modem is one per process: holding it here can stall no
//! other suite's decode.

use std::sync::mpsc;
use std::time::Duration;
use tempo_app::engine::TxWaveform;

/// Build `waveform` while another thread holds the modem, as a running decode does. `Some` with
/// the audio when the build finished while the modem was still held; `None` when it waited.
fn build_while_the_modem_is_held(waveform: TxWaveform) -> Option<Vec<f32>> {
    let (held_tx, held_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let decode = std::thread::spawn(move || {
        let modem = loop {
            match modes::Ft8A7ResetGuard::try_acquire() {
                Some(modem) => break modem,
                None => std::thread::sleep(Duration::from_millis(1)),
            }
        };
        held_tx.send(()).unwrap();
        // Held until the test lets go, however long the build takes.
        let _ = release_rx.recv_timeout(Duration::from_secs(30));
        drop(modem);
    });
    held_rx.recv().unwrap();
    let (built_tx, built_rx) = mpsc::channel();
    let build = std::thread::spawn(move || {
        let _ = built_tx.send(waveform.build());
    });
    let built = built_rx.recv_timeout(Duration::from_secs(3)).ok();
    release_tx.send(()).unwrap();
    decode.join().unwrap();
    build.join().unwrap();
    built
}

#[test]
fn an_ft2_over_is_built_while_a_decode_holds_the_modem() {
    for text in ["CQ KD9TAW EN52", "K1ABC KD9TAW R-12", "K1ABC/P KD9TAW RR73"] {
        let over = || TxWaveform::Native {
            kind: modes::ModeKind::Ft2,
            text: text.into(),
            f0: 1_500.0,
        };
        let wave = build_while_the_modem_is_held(over())
            .unwrap_or_else(|| panic!("the FT2 over {text:?} waited for the decode"));
        assert!(!wave.is_empty(), "the FT2 over {text:?} was built");
        // The same over with the modem free: the same audio.
        assert_eq!(wave, over().build(), "{text:?}");
    }
}
