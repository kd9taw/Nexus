//! JT65's and Q65's own controls on the FT screen (Submode, F Tol, and JT65's Sync): each reaches
//! the engine, is kept for the next start, and is there on those two tiers alone.

use super::*;
use crate::dto::EmeDecode;
use crate::settings::EME_FTOL_VALUES_HZ;

fn on(tier: Tier) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN37", 0);
    e.set_tier(tier);
    e
}

fn shown(e: &Engine) -> Option<EmeDecode> {
    e.snapshot().radio.eme_decode
}

#[test]
fn they_are_shown_on_jt65_and_q65_only_and_start_at_wsjtxs_defaults() {
    let start = |sync| {
        Some(EmeDecode {
            submode: 0,
            ftol_hz: 50,
            sync,
        })
    };
    assert_eq!(shown(&on(Tier::Jt65)), start(Some(0)));
    assert_eq!(
        shown(&on(Tier::Q65)),
        start(None),
        "WSJT-X has no Sync there"
    );
    for tier in [Tier::Ft8, Tier::Ft4, Tier::Msk144, Tier::Fst4, Tier::Wspr] {
        assert_eq!(shown(&on(tier)), None, "{tier:?}");
    }
}

#[test]
fn each_reaches_the_engine_for_its_own_mode_and_survives_a_restart() {
    let mut e = on(Tier::Jt65);
    e.set_eme_ftol(Tier::Jt65, 200);
    e.set_eme_ftol(Tier::Q65, 20);
    e.set_jt65_sync(-1);
    e.set_eme_submode(Tier::Jt65, 1);
    e.set_eme_submode(Tier::Q65, 4);
    let jt65 = Some(EmeDecode {
        submode: 1,
        ftol_hz: 200,
        sync: Some(-1),
    });
    let q65 = Some(EmeDecode {
        submode: 4,
        ftol_hz: 20,
        sync: None,
    });
    assert_eq!(shown(&e), jt65);
    // A Settings save carries what its form last read: the live F Tol and Sync stay.
    let mut form = e.settings().clone();
    (form.jt65_ftol_hz, form.q65_ftol_hz, form.jt65_sync) = (50, 50, 0);
    e.apply_settings(form);
    assert_eq!(shown(&e), jt65, "after a settings save");

    let saved = serde_json::to_string(e.settings()).unwrap();
    let mut next = Engine::with_settings(serde_json::from_str(&saved).unwrap());
    next.set_tier(Tier::Jt65);
    assert_eq!(shown(&next), jt65, "after a restart");
    next.set_tier(Tier::Q65);
    assert_eq!(shown(&next), q65, "after a restart");
}

#[test]
fn a_value_wsjtx_does_not_offer_is_not_taken() {
    let mut e = on(Tier::Jt65);
    for hz in EME_FTOL_VALUES_HZ {
        e.set_eme_ftol(Tier::Jt65, hz);
        assert_eq!(shown(&e).unwrap().ftol_hz, hz);
    }
    e.set_eme_ftol(Tier::Jt65, 1350);
    assert_eq!(shown(&e).unwrap().ftol_hz, 50);
    e.set_jt65_sync(99);
    assert_eq!(shown(&e).unwrap().sync, Some(10));
    // JT65 has no D: the letter in use stays.
    e.set_eme_submode(Tier::Jt65, 2);
    e.set_eme_submode(Tier::Jt65, 3);
    assert_eq!(shown(&e).unwrap().submode, 2);
    // A settings file from before these controls, and one edited by hand.
    let mut old = serde_json::to_value(e.settings()).unwrap();
    for key in ["jt65FtolHz", "q65FtolHz", "jt65Sync"] {
        assert!(old.as_object_mut().unwrap().remove(key).is_some(), "{key}");
    }
    let mut old: Settings = serde_json::from_value(old).unwrap();
    assert_eq!(
        (old.jt65_ftol_hz, old.q65_ftol_hz, old.jt65_sync),
        (50, 50, 0)
    );
    (old.jt65_ftol_hz, old.jt65_sync) = (1350, 44);
    let mut odd = Engine::with_settings(old);
    odd.set_tier(Tier::Jt65);
    let odd = shown(&odd).unwrap();
    assert_eq!((odd.ftol_hz, odd.sync), (50, Some(0)));
}

/// The decoder and the next over take the new letter with the tier still in use, and a contact in
/// progress is not ended by it, as a settings save would end it.
#[test]
fn a_new_submode_is_what_is_decoded_and_sent_and_ends_no_contact() {
    let mut e = on(Tier::Jt65);
    e.start_cq(None).unwrap();
    let running = std::mem::discriminant(&e.mode);
    let before = e.decode_epoch;
    e.set_eme_submode(Tier::Jt65, 1);
    assert_eq!(
        e.tier_mode_kind(Tier::Jt65),
        Some(modes::ModeKind::Jt65 { submode: 1 })
    );
    assert_ne!(e.decode_epoch, before, "the decoder still reads JT65A");
    assert_eq!(std::mem::discriminant(&e.mode), running);
    // The same letter again, and the other mode's letter, leave the decoder alone.
    let before = e.decode_epoch;
    e.set_eme_submode(Tier::Jt65, 1);
    e.set_eme_submode(Tier::Q65, 2);
    assert_eq!(e.decode_epoch, before);
}
