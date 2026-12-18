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
    let (asked, _, _) = e.take_contour_request().unwrap();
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
    let (asked, _, _) = e.take_contour_request().unwrap();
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

/// A TYPED FREQUENCY LANDS ON THE RADIO'S OWN STEP. The FTDX5000, FTDX3000, FTDX1200 and FT-2000
/// declare 100..4000 Hz in steps of 100, and Hamlib sends the frequency in hundreds: a typed 150
/// would go out as 100 while the screen said 150 until the next read. Rounded to the nearest step
/// from the bottom of the range, then held to the range; a radio whose step is 1 Hz keeps the
/// number typed.
#[test]
fn a_typed_frequency_is_snapped_to_the_radios_step() {
    let hundreds = ContourCaps {
        freq_range: Some(ContourRange {
            min: 100,
            max: 4000,
            step: 100,
        }),
        level_range: None,
    };
    let mut wrong = Vec::new();
    for (caps, typed, sent) in [
        (hundreds, 150, 200),
        (hundreds, 149, 100),
        (hundreds, 1260, 1300),
        (hundreds, 30, 100),
        (hundreds, 4070, 4000),
        (hundreds, 9000, 4000),
        (FTDX10, 777, 777),
        (FTDX10, 3333, 3200),
    ] {
        let mut e = engine();
        e.observe_rig_contour_caps(Some(caps));
        assert!(e.request_contour_freq(typed));
        let shown = e.snapshot().radio.contour.unwrap().freq_hz;
        let (asked, _, _) = e.take_contour_request().unwrap();
        if (asked.freq_hz, shown) != (Some(sent), Some(sent)) {
            wrong.push(format!(
                "step {}: typed {typed}, sent {:?}, shown {shown:?}, want {sent}",
                caps.freq_range.unwrap().step,
                asked.freq_hz
            ));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// ⛔ A CONTOUR WAITING WHEN THE MODE CHANGES IS DROPPED, by the IF shift's rule: asked for on
/// Phone and still waiting when FT8 is picked, it would land on the filter FT8 decodes through.
/// Not sent late either: back on Phone, nothing waits.
#[test]
fn a_contour_asked_for_before_a_mode_change_is_dropped() {
    let on_phone = || {
        let mut e = engine();
        e.set_operating_mode("phone", true);
        e.observe_rig_contour_caps(Some(FTDX10));
        e.observe_rig_contour(ContourValues {
            on: Some(false),
            freq_hz: Some(1000),
            level_db: Some(0),
        });
        assert!(e.request_contour_on(true));
        assert!(e.request_contour_level(-30));
        e
    };
    // CONTROL: with the mode unchanged it is taken, with the mode it was asked in.
    let mut e = on_phone();
    let ctx = e.passband_context();
    let (asked, _, in_mode) = e.take_contour_request().expect("control: taken");
    assert_eq!((asked.on, asked.level_db), (Some(true), Some(-30)));
    assert_eq!(in_mode, ctx);

    let mut e = on_phone();
    e.set_operating_mode("digital", true);
    assert_eq!(e.take_contour_request(), None, "dropped on the way to FT8");
    let shown = e.snapshot().radio.contour.unwrap();
    assert_eq!(
        (shown.on, shown.level_db),
        (Some(false), Some(0)),
        "the radio's own reading again"
    );
    e.set_operating_mode("phone", true);
    assert!(!e.contour_request_pending(), "and not sent late");
}
