//! The callsign carried under a RADE V2 signal: one bit a modem frame, sent round and round.

#![cfg(freedv_built)]

use freedv_sys::*;
use std::fs;
use std::os::raw::{c_char, c_int, c_void};
use std::path::Path;
use std::process::Command;

/// Symbols in one coded block of up to eight characters.
const BLOCK: usize = 112;

/// Pushes what was decoded onto the `Vec<String>` behind `state`.
unsafe extern "C" fn heard(_: rade_text_t, text: *const c_char, len: c_int, state: *mut c_void) {
    let bytes = std::slice::from_raw_parts(text.cast::<u8>(), len as usize);
    let list = &mut *state.cast::<Vec<String>>();
    list.push(String::from_utf8(bytes.to_vec()).unwrap());
}

fn sent(text: &str, symbols: usize) -> Vec<f32> {
    unsafe {
        let tx = rade_text_create();
        rade_text_generate_tx_string(tx, text.as_ptr().cast(), text.len() as c_int);
        let out = (0..symbols).map(|_| rade_text_tx_next_symbol(tx)).collect();
        rade_text_destroy(tx);
        out
    }
}

/// Every text a fresh receiver reports for these symbols.
fn received(symbols: &[f32]) -> Vec<String> {
    let mut list: Vec<String> = Vec::new();
    unsafe {
        let rx = rade_text_create();
        rade_text_set_rx_callback(rx, Some(heard), (&raw mut list).cast());
        for s in symbols {
            rade_text_rx_symbol(rx, *s);
        }
        rade_text_destroy(rx);
    }
    list
}

/// A fixed run of numbers in -1..1, the same on every machine.
fn noise(seed: u64) -> impl Iterator<Item = f32> {
    let mut x = seed;
    std::iter::repeat_with(move || {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        (x >> 40) as f32 / (1u64 << 23) as f32 - 1.0
    })
}

fn assert_only(got: &[String], want: &str) {
    assert!(!got.is_empty(), "{want} was not received");
    assert!(got.iter().all(|g| g == want), "{want} came as {got:?}");
}

#[test]
fn a_call_comes_back_as_it_was_sent() {
    for (call, blocks) in [
        ("W1AW", 1),
        ("KH8/W1AW", 1),
        ("VE3/KH8/W1AW/MM", 2),
        ("ABCDEFGHIJKLMNOPQRSTUVWXYZ012345", 4),
    ] {
        let symbols = sent(call, BLOCK * (blocks + 1) + 20);
        assert!(symbols.iter().all(|s| s.abs() == 1.0));
        // It repeats after its own number of blocks, which is what a listener waits for.
        assert_eq!(symbols[0], symbols[BLOCK * blocks]);
        assert_only(&received(&symbols), call);
    }
}

/// A listener who tunes in part way through a block gets the call as well.
#[test]
fn a_call_is_found_from_the_middle_of_a_block() {
    assert_only(&received(&sent("W1AW", 400)[57..]), "W1AW");
}

/// What the alphabet cannot carry is dropped by upstream without a word, so a caller must check
/// the call first; and 32 characters are the most that is sent.
#[test]
fn only_letters_digits_and_the_slash_are_sent() {
    let far = BLOCK * 5 + 20;
    assert_only(&received(&sent("w1aw-7 é!", far)), "W1AW7");
    assert_only(
        &received(&sent(&"W1AW/".repeat(8), far)),
        &"W1AW/".repeat(8)[..32],
    );
}

/// Eight wrong bits of 112 in every copy, at different places, are put right.
#[test]
fn wrong_bits_are_corrected() {
    let mut symbols = sent("KH8/W1AW", BLOCK * 3);
    for block in 0..3 {
        for k in 0..8 {
            symbols[block * BLOCK + (k * 13 + block * 5) % BLOCK] *= -1.0;
        }
    }
    assert_only(&received(&symbols), "KH8/W1AW");
}

/// Noise alone does make up a call now and then: eight check bits let about one a modem hour
/// through (11 in ten hours measured; upstream's own figure is 0.8 an hour). Half an hour here, at
/// three strengths. More than three would mean the check no longer checks.
#[test]
fn noise_seldom_makes_up_a_call() {
    let made_up: Vec<String> = [(1, 0.1), (2, 1.0), (3, 10.0)]
        .into_iter()
        .flat_map(|(seed, strength)| {
            let symbols: Vec<f32> = noise(seed).take(15_000).map(|n| n * strength).collect();
            received(&symbols)
        })
        .collect();
    assert!(made_up.len() <= 3, "{made_up:?}");
}

/// After a reset nothing of the first station is left to mix with the next.
#[test]
fn a_reset_forgets_the_last_station() {
    let mut list: Vec<String> = Vec::new();
    unsafe {
        let rx = rade_text_create();
        rade_text_set_rx_callback(rx, Some(heard), (&raw mut list).cast());
        let first = sent("W1AW", BLOCK);
        for s in &first[..100] {
            rade_text_rx_symbol(rx, *s);
        }
        rade_text_rx_reset(rx);
        // The 12 that would have completed it, and time for the search to finish.
        for s in first[100..].iter().copied().chain(noise(4).take(60)) {
            rade_text_rx_symbol(rx, s);
        }
        assert_eq!(list, Vec::<String>::new());
        for s in sent("KH8/W1AW", BLOCK + 20) {
            rade_text_rx_symbol(rx, s);
        }
        rade_text_destroy(rx);
    }
    assert_only(&list, "KH8/W1AW");
}

/// The whole way: over the RADE V2 signal as 16-bit audio, under a voice.
#[test]
fn a_call_crosses_the_modem() {
    let mut list: Vec<String> = Vec::new();
    unsafe {
        rade_initialize();
        let r = rade_open(c"".as_ptr().cast_mut(), RADE_MODE_V2 | RADE_VERBOSE_0);
        assert!(!r.is_null());
        let text = rade_text_create();
        rade_text_set_rx_callback(text, Some(heard), (&raw mut list).cast());
        let call = "KH8/W1AW";
        rade_text_generate_tx_string(text, call.as_ptr().cast(), call.len() as c_int);

        let enc = rade_speech_enc_open();
        let mut features = vec![0f32; rade_n_features_in_out(r) as usize];
        let mut out = vec![RADE_COMP::default(); rade_n_tx_out(r) as usize];
        let mut air: Vec<i16> = Vec::new();
        let mut at = 0usize;
        // 14 seconds: three times the 4.48 s one block takes.
        for _ in 0..350 {
            for frame in features.chunks_exact_mut(RADE_SPEECH_NB_FEATURES) {
                // A 125 Hz buzz, on and off twice a second.
                let pcm: [i16; RADE_SPEECH_FRAME_SAMPLES] = std::array::from_fn(|i| {
                    let n = at + i;
                    let on = n % 8_000 < 5_000;
                    if on {
                        6_000 - (n % 128) as i16 * 94
                    } else {
                        0
                    }
                });
                at += pcm.len();
                rade_speech_enc_frame(enc, pcm.as_ptr(), frame.as_mut_ptr());
            }
            rade_tx_set_data_symbol(r, rade_text_tx_next_symbol(text));
            let n = rade_tx(r, out.as_mut_ptr(), features.as_mut_ptr()) as usize;
            air.extend(out[..n].iter().map(|c| (c.real * RADE_INT16_SCALE) as i16));
        }
        rade_speech_enc_close(enc);

        let mut rx = vec![RADE_COMP::default(); rade_nin_max(r) as usize];
        let mut rest = &air[..];
        while rest.len() >= rade_nin(r) as usize {
            let (now, later) = rest.split_at(rade_nin(r) as usize);
            for (slot, s) in rx.iter_mut().zip(now) {
                *slot = RADE_COMP {
                    real: f32::from(*s) * 2.0 / RADE_INT16_SCALE,
                    imag: 0.0,
                };
            }
            rest = later;
            let mut end = 0;
            let null = std::ptr::null_mut();
            if rade_rx(r, features.as_mut_ptr(), &mut end, null, rx.as_mut_ptr()) > 0 {
                rade_text_rx_symbol(text, rade_rx_get_data_symbol(r));
            }
        }
        rade_text_destroy(text);
        rade_close(r);
        rade_finalize();
    }
    assert_only(&list, "KH8/W1AW");
}

/// Nexus's own lock, which upstream's code is built against, keeps a second thread out until it
/// is let go. The same program with a lock that does nothing must say so, or it proves nothing.
#[test]
fn the_lock_keeps_a_second_thread_out() {
    let program = r#"
        #include <atomic>
        #include <chrono>
        #include <thread>
        #ifdef NO_LOCK
        struct audio_spin_mutex { void lock() {} void unlock() {} };
        #else
        #include "util/audio_spin_mutex.h"
        #endif
        static audio_spin_mutex held;
        int main() {
            std::atomic<bool> started{false}, inside{false};
            held.lock();
            std::thread second([&] { started = true; held.lock(); inside = true; held.unlock(); });
            while (!started) std::this_thread::yield();
            std::this_thread::sleep_for(std::chrono::milliseconds(300));
            const bool came_in = inside;
            held.unlock();
            second.join();
            return came_in ? 1 : inside ? 0 : 2;
        }
    "#;
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join("lock");
    fs::create_dir_all(&dir).unwrap();
    let source = dir.join("lock.cpp");
    fs::write(&source, program).unwrap();
    let outcome = |name: &str, flags: &[&str]| {
        let exe = dir.join(name);
        let built = Command::new(std::env::var("CXX").unwrap_or_else(|_| "c++".into()))
            .args(["-std=c++20", "-pthread", "-I"])
            .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/callsign"))
            .args(flags)
            .arg(&source)
            .arg("-o")
            .arg(&exe)
            .output()
            .unwrap();
        assert!(built.status.success(), "{built:?}");
        Command::new(&exe).status().unwrap().code()
    };
    assert_eq!(outcome("none", &["-DNO_LOCK"]), Some(1));
    assert_eq!(outcome("ours", &[]), Some(0));
}
