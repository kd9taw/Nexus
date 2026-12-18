//! The contour at the engine (#696): what the Phone screen may ask of a radio that declared one,
//! and what it is shown. Nothing is queued for a radio that declared none or for a number it gave
//! no range; a number asked for is held to the declared range and shown until the radio reads
//! back; and a different radio drops what was waiting for the old one.

use super::*;
use crate::dto::{ContourCaps, ContourRange};

const FTDX10: ContourCaps = ContourCaps {
    freq_range: Some(ContourRange {
        min: 10,
        max: 3200,
        step: 1,
    }),
    level_range: Some(ContourRange {
        min: -40,
        max: 20,
        step: 1,
    }),
};

fn engine() -> Engine {
    Engine::new("W9XYZ", "EN37", 0)
}

#[test]
fn a_radio_that_declared_no_contour_is_asked_nothing() {
    let mut e = engine();
    assert!(!e.request_contour_on(true));
    assert!(!e.request_contour_freq(800));
    assert!(!e.request_contour_level(-10));
    assert!(!e.contour_request_pending());
    assert_eq!(e.take_contour_request(), None);
    assert_eq!(e.snapshot().radio.contour, None);
}

#[test]
fn a_number_with_no_declared_range_is_not_queued() {
    let mut e = engine();
    e.observe_rig_contour_caps(Some(ContourCaps {
        freq_range: None,
        level_range: None,
    }));
    assert!(!e.request_contour_freq(800));
    assert!(!e.request_contour_level(-10));
    assert!(e.request_contour_on(true));
    let (asked, _) = e.take_contour_request().unwrap();
    assert_eq!(
        asked,
        ContourValues {
            on: Some(true),
            freq_hz: None,
            level_db: None
        }
    );
}

#[test]
fn a_number_is_held_to_the_range_shown_until_read_and_then_the_reading_stands() {
    let mut e = engine();
    e.observe_rig_contour_caps(Some(FTDX10));
    e.observe_rig_contour(ContourValues {
        on: Some(false),
        freq_hz: Some(1000),
        level_db: Some(0),
    });
    assert!(e.request_contour_freq(9000));
    assert!(e.request_contour_level(-99));
    let shown = e.snapshot().radio.contour.unwrap();
    assert_eq!(
        (shown.on, shown.freq_hz, shown.level_db),
        (Some(false), Some(3200), Some(-40))
    );
    // A reading taken while they wait does not put the old numbers back.
    e.observe_rig_contour(ContourValues {
        on: Some(false),
        freq_hz: Some(1000),
        level_db: Some(0),
    });
    assert_eq!(e.snapshot().radio.contour.unwrap().freq_hz, Some(3200));
    // Taken by the loop and refused by the radio: the radio's own reading shows again.
    let (asked, _) = e.take_contour_request().unwrap();
    assert_eq!((asked.freq_hz, asked.level_db), (Some(3200), Some(-40)));
    e.contour_written(ContourValues::default());
    let shown = e.snapshot().radio.contour.unwrap();
    assert_eq!((shown.freq_hz, shown.level_db), (Some(1000), Some(0)));
}

#[test]
fn another_radio_drops_what_waited_and_forgets_the_old_reading() {
    let mut e = engine();
    e.observe_rig_contour_caps(Some(FTDX10));
    e.observe_rig_contour(ContourValues {
        on: Some(true),
        freq_hz: Some(1000),
        level_db: Some(-10),
    });
    e.request_contour_level(-20);
    // The same declaration again (every heavy poll) keeps both.
    e.observe_rig_contour_caps(Some(FTDX10));
    assert!(e.contour_request_pending());
    // A radio that declares none: nothing waits and nothing is shown.
    e.observe_rig_contour_caps(None);
    assert!(!e.contour_request_pending());
    assert_eq!(e.snapshot().radio.contour, None);
    // One that declares a contour again starts unread.
    e.observe_rig_contour_caps(Some(FTDX10));
    let shown = e.snapshot().radio.contour.unwrap();
    assert_eq!(
        (shown.on, shown.freq_hz, shown.level_db),
        (None, None, None)
    );
}
