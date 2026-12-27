//! The callsign under the signal, one bit a modem frame, by freedv-backend's `rade_text`. Compiled
//! only when `vendor/freedv-backend/` is in the tree; `no_callsign.rs` stands in otherwise.

use crate::protocol::can_be_carried;
use freedv_sys::*;
use std::os::raw::{c_char, c_int, c_void};

pub struct Callsign {
    coder: rade_text_t,
    /// Where [`note`] leaves what it is given. Made by `Box::into_raw` and never freed: the coder
    /// keeps it for as long as the program runs.
    noted: *mut Option<Vec<u8>>,
}

/// Runs inside `rade_text_rx_symbol`.
unsafe extern "C" fn note(_: rade_text_t, text: *const c_char, len: c_int, noted: *mut c_void) {
    if text.is_null() || len < 0 {
        return;
    }
    // Safety: `text` is `len` bytes for as long as this call lasts, and `noted` is the box that
    // `open` gave, which nothing else touches during it.
    let text = std::slice::from_raw_parts(text.cast::<u8>(), len as usize);
    // Noise makes up a text now and then, and some of those are empty.
    if can_be_carried(text) {
        *noted.cast::<Option<Vec<u8>>>() = Some(text.to_vec());
    }
}

impl Callsign {
    pub const BUILT_IN: bool = true;

    pub fn open() -> Result<Self, String> {
        let noted = Box::into_raw(Box::new(None));
        // Safety: `noted` outlives the coder.
        unsafe {
            let coder = rade_text_create();
            if coder.is_null() {
                return Err("no callsign coder".into());
            }
            rade_text_set_rx_callback(coder, Some(note), noted.cast());
            Ok(Self { coder, noted })
        }
    }

    /// From the next bit on, send this one, from its start. [`can_be_carried`] is true of it.
    pub fn send(&mut self, call: &[u8]) {
        // Safety: it copies `call` before it returns.
        unsafe {
            rade_text_generate_tx_string(self.coder, call.as_ptr().cast(), call.len() as c_int);
        }
    }

    pub fn next_bit(&mut self) -> Option<f32> {
        // Safety: the coder is open.
        Some(unsafe { rade_text_tx_next_symbol(self.coder) })
    }

    /// Take the bit of one decoded frame. The text it completes, if it does.
    pub fn hear(&mut self, symbol: f32) -> Option<Vec<u8>> {
        // Safety: `note` runs inside the first call and has returned when `noted` is read.
        unsafe {
            rade_text_rx_symbol(self.coder, symbol);
            (*self.noted).take()
        }
    }

    pub fn forget_heard(&mut self) {
        // Safety: this is the thread that feeds symbols.
        unsafe { rade_text_rx_reset(self.coder) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn noted(text: &[u8]) -> Option<Vec<u8>> {
        let mut slot: Option<Vec<u8>> = None;
        let place = (&raw mut slot).cast();
        // Safety: as the coder calls it.
        unsafe {
            let coder = std::ptr::null_mut();
            note(coder, text.as_ptr().cast(), text.len() as c_int, place);
        }
        slot
    }

    /// Of what noise can make up, the empty text and anything the signal cannot carry go no further.
    #[test]
    fn an_empty_text_goes_no_further() {
        assert_eq!(noted(b""), None);
        assert_eq!(noted(b"W1 AW"), None);
        assert_eq!(noted(&[b'A'; 33]), None);
        assert_eq!(noted(b"SYC4Y0CM"), Some(b"SYC4Y0CM".to_vec()));
    }

    /// The real coder, on two runs of noise in which it makes up a text (on the computer where they
    /// were found): `WD58N335` after 13 seconds of the first, an empty one after 40 of the second.
    #[test]
    fn what_noise_makes_up_is_never_empty() {
        let mut callsign = Callsign::open().unwrap();
        for start in [1_217u64, 200_174] {
            let mut x = start;
            callsign.forget_heard();
            for _ in 0..1_100 {
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                if let Some(text) = callsign.hear((x >> 40) as f32 / (1u64 << 23) as f32 - 1.0) {
                    assert!(can_be_carried(&text), "{text:?}");
                }
            }
        }
    }
}
