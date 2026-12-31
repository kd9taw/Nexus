//! Tempo transceiver core.
//!
//! This crate sits between the [`ft1`] modem (encode/decode of a single 4-second
//! frame) and the application: it handles **slot timing**, a **virtual-air
//! channel** for headless loopback testing, and the **TX** path. The RX
//! acquisition path is wired in once `libtempo` exposes the full
//! sync+search decoder (`ft1_decode_frame`).
//!
//! Audio devices are intentionally abstracted away: on this development host
//! there is no sound hardware, so the M2 milestone is proven over an in-process
//! [`channel::VirtualAir`]. A real `cpal` audio backend slots in behind the same
//! frame-in/frame-out boundary later (see task #10).

pub use tempo_base::applog;
pub mod aprs;
pub mod beacon;
pub mod callbook_cache;
pub mod callook;
pub mod channel;
pub mod clublog;
pub mod contest;
pub mod contest_calendar;
pub mod cw;
pub mod cw_decode;
pub mod cw_parse;
pub mod cw_turn;
pub mod diagnostics;
pub mod doppler;
pub mod eqsl;
pub mod fd_rules;
pub mod fieldday;
pub mod hamqth;
pub mod heard_reports;
pub mod hrdlog;
pub mod inbox;
pub mod journal;
pub mod keep_aside;
pub mod logbook;
pub mod login_check;
pub mod lotw;
pub mod lotw_sat_fix;
pub mod lotw_upload;
pub mod message;
pub mod pota;
pub mod pota_awards;
pub mod process;
pub mod psk;
pub mod qrz;
pub mod qrz_correct;
pub mod qso;
pub mod qsy;
pub mod reconcile;
pub mod roster;
pub mod rotator;
pub mod rtty;
pub mod spectrum;
pub mod store;
pub mod text;
pub mod textmode;
pub mod timing;
pub mod tx;
pub mod tx4;
mod voices;
pub mod wavfile;
pub mod winlink;
pub mod wrl;

pub use modes;
pub use tempo_fast;
