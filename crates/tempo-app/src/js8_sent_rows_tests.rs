//! What the operator is shown of a JS8 message going out, on the engine's real path: sent as the
//! cockpit sends it, framed and handed out by the station, planned and committed. Each frame is
//! booked with its OWN text, as JS8Call prints it in its RX pane (`prepareNextMessageFrame`,
//! mainwindow.cpp:3660-3668) and writes it to ALL.TXT (`write_transmit_entry`, :6994-7019), so a
//! message stands there once, as far as it has gone. No text here is made by hand: what is
//! expected is what the keyed words decode to, and the message written out beside it.
use super::*;
use ::js8::proto::crc16::checksum3;
use ::js8::proto::frame::decode_word;
use ::js8::I3;

const EOT: &str = "\u{2662}";

/// `mycall` in EN52 on 20 m at Normal, TX on at 1500 Hz, ALL.TXT on.
fn engine(mycall: &str) -> Engine {
    let mut e = Engine::new(mycall, "EN52", 0);
    e.settings.write_all_txt = true;
    e.js8_apply_station_config();
    e.js8_enter();
    e.set_frequency(14.078, "20m", "USB");
    e.set_tx_offset(1500.0);
    e.set_tx_enabled(true);
    e
}

/// The next period's slot, for a clock that then counts on by itself.
fn next_slot() -> u64 {
    tempo_core::timing::now_unix_ms() as u64 / 15_000 + 1
}

/// The frame keyed in `slot`, as a receiver decodes it.
fn key(e: &mut Engine, slot: u64) -> Option<(String, I3)> {
    e.js8_tick(slot * 15_000);
    let plan = e.plan_tx(slot)?;
    let TxWaveform::Js8 { speed, word, .. } = &plan.waveform else {
        panic!("a JS8 plan carries the typed waveform");
    };
    let (frame, i3) = decode_word(word, *speed).expect("a keyed word decodes");
    let wave = plan.waveform.build();
    assert!(
        !e.commit_tx(&plan, wave, slot).is_empty(),
        "the over is keyed"
    );
    Some((frame.render(), i3))
}

/// Every frame keyed from `slot` on, until a period keys none.
fn key_all(e: &mut Engine, slot: u64) -> Vec<(String, I3)> {
    (slot..).map_while(|s| key(e, s)).collect()
}

/// The RX pane's lines of my own: a message's first frame starts one, the next ones join it, the
/// last closes it with the end mark (`js8RxLines`).
fn rx_pane(e: &Engine) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for r in e.js8_state().activity.iter().filter(|r| r.mine) {
        let at = r.flags.expect("my own rows say where they stand");
        match lines.last_mut().filter(|_| !at.first) {
            Some(line) => line.push_str(&r.text),
            None => lines.push(r.text.clone()),
        }
        if at.last {
            let line = lines.last_mut().expect("a line");
            *line = format!("{} {EOT}", line.trim_end());
        }
    }
    lines
}

/// My own rows in the Rx-Frequency feed.
fn feed(e: &Engine) -> Vec<String> {
    e.snapshot()
        .recent_decodes
        .iter()
        .filter(|d| d.mine)
        .map(|d| d.message.clone())
        .collect()
}

/// The texts of the `Tx` lines waiting for ALL.TXT, after the speed's letter.
fn all_txt(e: &mut Engine) -> Vec<String> {
    e.take_all_txt_pending()
        .iter()
        .filter(|l| l.contains(" Tx JS8"))
        .map(|l| {
            l.split_once(" 1500 A ")
                .expect("the offset and Normal's letter")
                .1
                .to_string()
        })
        .collect()
}

/// (my call, the To box, the text sent, how many frames, the message as the RX pane shows it).
/// Free text to a call has two spaces after the call, as JS8Call prints it at both ends: the
/// header frame's command is a space, and every header's text closes with one (DecodedText.cpp:246).
fn messages() -> Vec<(&'static str, Option<&'static str>, String, usize, String)> {
    let long = "THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG AND 599 MORE";
    let held = "MEET ON 40M AT 1900Z";
    vec![
        (
            "N4TH",
            None,
            "W7/SM5OEM HEARTBEAT SNR -16".into(),
            2,
            "N4TH: W7/SM5OEM HEARTBEAT SNR -16".into(),
        ),
        (
            "KD9TAW",
            Some("W1AW"),
            "HELLO BOB".into(),
            2,
            "KD9TAW: W1AW  HELLO BOB".into(),
        ),
        (
            "PJ4/KD9TAW",
            None,
            "W1AW SNR +07".into(),
            2,
            "PJ4/KD9TAW: W1AW SNR +07".into(),
        ),
        (
            "KD9TAW",
            None,
            "W7/SM5OEM GRID EN52".into(),
            3,
            "KD9TAW: W7/SM5OEM GRID EN52".into(),
        ),
        (
            "KD9TAW",
            Some("W1AW"),
            long.into(),
            5,
            format!("KD9TAW: W1AW  {long}"),
        ),
        // A checksummed command: the three check characters are keyed, and JS8Call shows them.
        (
            "KD9TAW",
            Some("W1AW"),
            format!("MSG {held}"),
            3,
            format!("KD9TAW: W1AW MSG {held} {}", checksum3(held)),
        ),
    ]
}

/// ⭐ A MESSAGE STANDS ONCE IN THE RX PANE, WHATEVER ITS NUMBER OF FRAMES, right to the letter, one
/// end mark after its last. The Rx-Frequency feed and ALL.TXT have one row and one line a frame,
/// each with that frame's own text.
#[test]
fn a_message_of_any_number_of_frames_is_shown_once() {
    for (mycall, to, text, n, shown) in messages() {
        let mut e = engine(mycall);
        e.js8_send(to.map(String::from), text.clone())
            .expect("queued");
        let keyed = key_all(&mut e, next_slot());
        assert_eq!(keyed.len(), n, "{text}: {keyed:?}");
        assert_eq!(rx_pane(&e), [format!("{shown} {EOT}")], "{text}");
        let words: Vec<String> = keyed.into_iter().map(|(t, _)| t).collect();
        assert_eq!(feed(&e), words, "{text}: the Rx-Frequency feed");
        let trimmed: Vec<&str> = words.iter().map(|w| w.trim()).collect();
        assert_eq!(all_txt(&mut e), trimmed, "{text}: ALL.TXT");
    }
}

/// Free text is cut wherever a frame is full, in the middle of a word too: the control that the
/// messages above have such a seam.
#[test]
fn the_long_message_is_cut_inside_a_word() {
    let (mycall, to, text, ..) = messages().swap_remove(4);
    let mut e = engine(mycall);
    e.js8_send(to.map(String::from), text).expect("queued");
    let keyed = key_all(&mut e, next_slot());
    assert!(
        keyed
            .windows(2)
            .any(|w| !w[0].0.ends_with(' ') && !w[1].0.starts_with(' ')),
        "{keyed:?}"
    );
}

/// ⭐ NOTHING OF WHAT HAS NOT GONE OUT IS SHOWN: after each frame the pane holds the frames so far
/// and no end mark, and a message stopped part way stays as far as it went.
#[test]
fn a_message_part_way_out_shows_only_what_has_gone() {
    for (mycall, to, text, n, shown) in messages() {
        for stop_after in 1..n {
            let mut e = engine(mycall);
            e.js8_send(to.map(String::from), text.clone())
                .expect("queued");
            let slot = next_slot();
            let mut gone = String::new();
            for k in 0..stop_after as u64 {
                gone.push_str(&key(&mut e, slot + k).expect("a frame").0);
                assert_eq!(rx_pane(&e), [gone.clone()], "{text}, frame {}", k + 1);
            }
            assert!(
                shown.starts_with(gone.trim_end()) && gone.trim_end().len() < shown.len(),
                "{gone:?} is the start of {shown:?}"
            );
            e.halt_tx();
            assert_eq!(key(&mut e, slot + stop_after as u64), None);
            assert_eq!(rx_pane(&e), [gone], "{text}: stopped after {stop_after}");
        }
    }
}

/// ⭐ WHAT IS SHOWN IS WHAT WAS KEYED when the text is changed while it goes out: the words sent
/// before the change, then the changed ones, and nothing of what they replaced.
#[test]
fn text_changed_while_it_goes_out_is_shown_as_it_was_keyed() {
    let mut e = engine("KD9TAW");
    e.js8_send(Some("W1AW".into()), "HELLO THERE FROM THE LAKE".into())
        .expect("queued");
    let slot = next_slot();
    let mut keyed = key(&mut e, slot).expect("the header").0;
    keyed.push_str(&key(&mut e, slot + 1).expect("the first words").0);
    e.js8_typeahead(keyed.chars().count(), " AND 73 FROM ZANZIBAR".into())
        .expect("taken");
    for (text, _) in key_all(&mut e, slot + 2) {
        keyed.push_str(&text);
    }
    assert!(keyed.ends_with(" AND 73 FROM ZANZIBAR"), "{keyed:?}");
    assert!(!keyed.contains("LAKE"), "control: replaced: {keyed:?}");
    assert_eq!(rx_pane(&e), [format!("{keyed} {EOT}")]);
}

/// The whole message stays what the cockpit's queue and the station's "last sent" show, from its
/// first frame on.
#[test]
fn the_queue_and_last_sent_keep_the_whole_message() {
    let mut e = engine("N4TH");
    e.js8_send(None, "W7/SM5OEM HEARTBEAT SNR -16".into())
        .expect("queued");
    let whole = "N4TH: W7/SM5OEM HEARTBEAT SNR -16";
    key(&mut e, next_slot()).expect("the first frame");
    assert_eq!(e.js8_station.last_tx_display(), Some(whole));
    let queue: Vec<String> = e.js8_state().queue.into_iter().map(|q| q.display).collect();
    assert_eq!(queue, [whole]);
}
