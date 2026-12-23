//! Directed messaging inbox: turns a stream of decodes into roster updates and
//! attributed chat messages.
//!
//! Because FT1 free-text frames carry no callsign, a station precedes a free-text
//! message with an identifying frame (its beacon, or a directed `TO FROM …` frame
//! naming the recipient). The chunks that follow are attributed by WHERE they are
//! heard: the sender's audio tone and transmit period, and the time since his last
//! frame ([`crate::voices`]). So several stations can write at once, and a frame of
//! somebody else's between two chunks changes nothing.
//!
//! A line that fits one free-text frame has no chunk header, and is attributed to the
//! last station that identified itself, anywhere on the band.

use crate::message::{looks_like_call, Msg};
use crate::roster::Roster;
use crate::text;
use crate::voices::{Beside, Heard, Piece, Voices, Whole};
use modes::{Decode, ModeKind};

/// Prefix that marks free text as an open broadcast (sender embedded).
pub const BROADCAST_PREFIX: &str = "DE";

/// If `text` is a `DE <CALL> <body>` open broadcast, return `(call, body)`.
///
/// The sender call is the first token after `DE`; the body is everything after
/// it (must be non-empty — `DE <CALL>` alone is just an identify, not a message).
pub fn parse_broadcast(text: &str) -> Option<(String, String)> {
    let rest = text.strip_prefix(BROADCAST_PREFIX)?;
    // Require a separating space so "DESK" isn't mistaken for a broadcast.
    let rest = rest.strip_prefix(' ')?;
    let mut parts = rest.splitn(2, ' ');
    let call = parts.next()?.trim();
    let body = parts.next().unwrap_or("").trim();
    if call.is_empty() || body.is_empty() {
        return None;
    }
    Some((call.to_string(), body.to_string()))
}

/// Render an open-broadcast free-text string: `DE <MYCALL> <body>`.
pub fn broadcast_text(mycall: &str, body: &str) -> String {
    format!("{BROADCAST_PREFIX} {mycall} {body}")
}

/// A received chat message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChatMessage {
    /// Attributed sender, if known.
    pub from: Option<String>,
    /// Recipient, if the preceding directed frame named one (else broadcast).
    pub to: Option<String>,
    pub text: String,
    pub slot: u64,
    /// True if `to` matched our callsign.
    pub directed_to_me: bool,
    /// `Some((have, tot))` when this is a message that NEVER fully arrived — the chunks that
    /// did land, surfaced so the thread shows "2 of 3 received" instead of the message simply
    /// never appearing. A chat client does not silently swallow a message;
    /// the operator hit exactly that on the first
    /// two-station QSO, seeing fragments in band activity and an empty chat window.
    pub incomplete: Option<(usize, usize)>,
    /// The letter the line's chunks carried; `None` without a chunk header.
    id: Option<char>,
    /// It arrived whole more than once: our "got it" is not getting through.
    again: bool,
}

/// Processes decodes into a roster + chat messages.
pub struct Inbox {
    pub mycall: String,
    pub roster: Roster,
    voices: Voices,
    /// Most recently identified talker (sender of the last standard frame).
    current_from: Option<String>,
    /// Recipient named by the last directed frame, if any.
    current_to: Option<String>,
    pub messages: Vec<ChatMessage>,
    /// ACKs we owe: each directed-to-me message we just fully received, as `(sender,
    /// chunk-id)`. Recorded on EVERY completion (including a resend we suppress from the
    /// display), so a lost ACK recovers when the sender resends. Drained by the engine.
    owed_acks: Vec<(String, char)>,
}

impl Inbox {
    pub fn new(mycall: &str) -> Self {
        Self {
            mycall: mycall.to_string(),
            roster: Roster::new(),
            voices: Voices::default(),
            current_from: None,
            current_to: None,
            messages: Vec::new(),
            owed_acks: Vec::new(),
        }
    }

    /// Drain the id-bearing ACKs we owe (directed-to-me messages we received). The engine
    /// sends one `"<sender> <me> RR73 <id>"` per entry.
    pub fn take_owed_acks(&mut self) -> Vec<(String, char)> {
        std::mem::take(&mut self.owed_acks)
    }

    /// Process all decodes heard in a slot.
    pub fn observe(&mut self, decodes: &[Decode], slot: u64) {
        for d in decodes {
            self.roster.observe(d, slot);
            // A WSPR or FST4W beacon is no chat frame and names no talker: read as one, a Type 1
            // beacon (`TI4JWC EK70 30`) made its grid the current talker, and the Type 2 line
            // after it (`KI4TWB/0 23`) was filed as text from that "station" (#408).
            if crate::beacon::is_beacon_mode(d.mode) {
                continue;
            }
            let heard = Heard { freq: d.freq, slot };
            let m = Msg::parse(&d.message);
            // A FREE-TEXT frame can masquerade as a structured one: a chunk ending in "73"
            // ("A22NOON ES 73") and a bare broadcast ("DE KD9TAW 73") both parse as `Bye73`,
            // and a Letter-Digit-Digit DX call ("A79AA K2DEF 73") is a REAL roger. The
            // distinguisher: a genuine standard frame is a recognized variant whose every
            // callsign field is a plausible call — `looks_like_call` (callsign OR compound
            // OR i3=4 hashed `<...>`), NOT plain `is_callsign`, so a compound/hashed QSO
            // frame ("<W9XYZ> PJ4/K1ABC R-10") stays standard instead of leaking into chat.
            // Anything else is CONTENT — route a chunk to the reassembler and everything
            // else (bare broadcast, plain line) to push_text, which sorts a "DE <CALL>
            // <body>" broadcast from a directed line.
            //
            // #512 made a grid-less call between two plain calls a standard frame, and the
            // first chunk of a chat line can read as one: `A13DE W9XYZ` is the header `A13`
            // and `DE W9XYZ`, and `chkcall` passes `A13DE`. Nexus's chat frames go through
            // `pack77` like any other text, so on the air that chunk IS the Type 1 frame of a
            // call to `A13DE`, and neither the frame's i3 nor anything else tells them apart.
            // Here, where chat is reassembled, such a chunk-shaped pair stays chat, as it was
            // before #512. (A slashed or hashed pair was standard before, and still is.)
            let chunk_not_call = matches!(&m, Msg::Grid { grid, .. } if grid.is_empty())
                && !d.message.contains(['/', '<'])
                && text::parse_chunk(&d.message).is_some();
            let is_standard = !chunk_not_call
                && !matches!(m, Msg::Other(_))
                && m.sender().is_none_or(looks_like_call)
                && m.addressee().is_none_or(looks_like_call);
            if !is_standard {
                if let Some(piece) = Piece::read(&d.message) {
                    let beside: Vec<Beside> = decodes
                        .iter()
                        .filter(|o| o.message != d.message)
                        .map(|o| {
                            let piece = Piece::read(&o.message);
                            let from = match piece {
                                Some(_) => None,
                                None => Msg::parse(&o.message).sender().map(str::to_string),
                            };
                            Beside {
                                freq: o.freq,
                                from,
                                piece,
                            }
                        })
                        .collect();
                    let last_named = (self.current_from.as_deref(), self.current_to.as_deref());
                    let whole = self
                        .voices
                        .piece(&piece, heard, &d.message, last_named, &beside);
                    if let Some(whole) = whole {
                        self.push_whole(whole, slot, d.snr, d.mode);
                    }
                    // else: a partial chunk — buffered, nothing to emit yet.
                } else {
                    self.push_text(d.message.clone(), slot, d.snr, d.mode);
                }
                continue;
            }
            // A standard frame identifies the current talker (and maybe a directed
            // recipient), establishing attribution context.
            if let Some(sender) = m.sender() {
                self.current_from = Some(sender.to_string());
            }
            // A sign-off (RR73 / RRR / 73) ENDS the directed exchange — clear the recipient
            // context so a following courtesy free-text line isn't tagged directed-to-me
            // (which would emit a spurious ACK and misattribute a following `DE` broadcast).
            self.current_to = match &m {
                Msg::Rr73 { .. } | Msg::Rrr { .. } | Msg::Bye73 { .. } => None,
                _ => m.addressee().map(|s| s.to_string()),
            };
            if let Some(sender) = m.sender() {
                self.voices
                    .named(sender, self.current_to.as_deref(), heard, &d.message);
            }
        }
    }

    /// A chunked line has fully arrived.
    fn push_whole(&mut self, mut whole: Whole, slot: u64, snr: i32, mode: Option<ModeKind>) {
        // `DE <CALL> <body>` is for everyone, whoever its sender was writing to when he began it,
        // unless he was the last station to give its call and named somebody then.
        let broadcast = parse_broadcast(&whole.text);
        if broadcast.is_some() {
            whole.to = match &self.current_from {
                from if *from == whole.from => self.current_to.clone(),
                _ => None,
            };
        }
        // A directed-to-me message completed → owe an id-ACK to its sender, recorded EVERY time
        // we hear it complete (so the sender's resend re-triggers the ACK if the first was lost),
        // independent of the display resend-dedup inside `push_message`.
        let directed_to_me = whole.to.as_deref() == Some(self.mycall.as_str());
        if let (true, Some(from)) = (directed_to_me, &whole.from) {
            self.owed_acks.push((from.clone(), whole.id));
        }
        let mut msg = match broadcast {
            Some((de, body)) if whole.to.is_none() || whole.from.as_deref() != Some(&de) => {
                ChatMessage {
                    from: Some(de),
                    to: None,
                    text: body,
                    slot,
                    directed_to_me: false,
                    incomplete: None,
                    id: None,
                    again: false,
                }
            }
            _ => ChatMessage {
                from: whole.from,
                to: whole.to,
                text: whole.text,
                slot,
                directed_to_me,
                incomplete: None,
                id: None,
                again: false,
            },
        };
        msg.id = Some(whole.id);
        self.push_message(msg, slot, snr, mode);
    }

    fn push_text(&mut self, text: String, slot: u64, snr: i32, mode: Option<ModeKind>) {
        // An open broadcast embeds its sender as a `DE <CALL> ` prefix (FT8-style "to
        // everyone"). Route it to the band-activity bucket (to = None) when we're NOT mid
        // directed exchange, OR when its embedded sender is a DIFFERENT station than the
        // current directed talker — i.e. a THIRD party broadcasting mid-QSO, which must
        // not be mis-tagged as coming from the talker and addressed to me (a stale
        // `current_to == mycall` would otherwise flag it directed-to-me + owe a stray ACK).
        let msg = match parse_broadcast(&text) {
            Some((de, body))
                if self.current_to.is_none()
                    || self.current_from.as_deref() != Some(de.as_str()) =>
            {
                ChatMessage {
                    from: Some(de),
                    to: None,
                    text: body,
                    slot,
                    directed_to_me: false,
                    incomplete: None,
                    id: None,
                    again: false,
                }
            }
            _ => self.directed_message(text, slot),
        };
        self.push_message(msg, slot, snr, mode);
    }

    fn push_message(&mut self, msg: ChatMessage, slot: u64, snr: i32, mode: Option<ModeKind>) {
        // Presence unification (the "reply stuck waiting" fix): a free-text/broadcast frame
        // carries no structured sender, so `Roster::observe` skipped it above — but WE just
        // attributed it to `msg.from`. Refresh that peer's roster presence so the
        // store-and-forward release gate (`Roster::is_active`) sees the same peer the operator
        // sees in this conversation. Done BEFORE the display dedup below: hearing a resend
        // still proves the peer is present, even when we suppress the duplicate bubble.
        if let Some(from) = &msg.from {
            self.roster.mark_heard(from, slot, snr, mode);
        }
        // Resend dedup: store-and-forward retransmits the same message every few cycles
        // until it's ACKed, and the reassembler re-emits each completed copy. Skip an
        // identical message (same sender + recipient + text) within a short window so it
        // isn't double-shown or double-ACKed (which would over-mark the send queue).
        //
        // A resend carries the letter of the first copy, and the sender's next line another one:
        // so the same words to us under a new letter are a second line ("OK", and "OK" again).
        // Not when the first copy came more than once: then he does not hear our ACKs, has given
        // the line up, and may have sent it afresh, under a new letter, with his Resend button.
        const RESEND_DEDUP_SLOTS: u64 = 40;
        let dup = self.messages.iter_mut().rev().take(24).find(|m| {
            let second_line =
                msg.to.is_some() && msg.id.is_some() && m.id.is_some() && m.id != msg.id;
            m.from == msg.from
                && m.to == msg.to
                && m.text == msg.text
                && slot.saturating_sub(m.slot) < RESEND_DEDUP_SLOTS
                && (!second_line || m.again)
        });
        match dup {
            Some(first) => first.again |= slot > first.slot,
            None => self.messages.push(msg),
        }
    }

    /// Build a directed/attributed message from the current talker context.
    fn directed_message(&self, text: String, slot: u64) -> ChatMessage {
        let to = self.current_to.clone();
        let directed_to_me = to.as_deref() == Some(self.mycall.as_str());
        ChatMessage {
            from: self.current_from.clone(),
            to,
            text,
            slot,
            directed_to_me,
            incomplete: None,
            id: None,
            again: false,
        }
    }

    /// Retire chunk sets that never completed, pushing each into the conversation as a visibly
    /// INCOMPLETE message rather than letting it vanish.
    ///
    /// A chat client never silently swallows a message. On the
    /// first two-station QSO the operator watched fragments arrive in band activity while the chat
    /// window stayed empty and nothing explained it — the set was one chunk short and buffered
    /// forever. Now it surfaces with what did arrive and a "2 of 3" marker.
    ///
    /// `max_age` is the caller's, not a constant here: a chunk can legitimately land many cycles
    /// late after a lost burst, so the sender's whole retry budget is the floor.
    pub fn sweep_incomplete(&mut self, now_slot: u64, max_age: u64) {
        for (to, inc) in self.voices.age_out(now_slot, max_age) {
            let from = (!inc.from.is_empty()).then(|| inc.from.clone());
            let directed_to_me = to.as_deref() == Some(self.mycall.as_str());
            self.messages.push(ChatMessage {
                from,
                to,
                text: inc.text,
                slot: now_slot,
                directed_to_me,
                incomplete: Some((inc.have, inc.tot)),
                id: None,
                again: false,
            });
        }
    }

    /// Chunk sets still arriving — for a live "incomplete (2 of 3)" indicator while the sender
    /// is still retrying, before `sweep_incomplete` gives up on them.
    pub fn pending_incomplete(&self) -> Vec<crate::text::Incomplete> {
        self.voices.pending()
    }

    /// Messages directed specifically to me.
    pub fn for_me(&self) -> Vec<&ChatMessage> {
        self.messages.iter().filter(|m| m.directed_to_me).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dec(msg: &str) -> Decode {
        Decode {
            message: msg.to_string(),
            sync: 1.0,
            snr: -8,
            dt: 0.0,
            freq: 1500.0,
            nap: 0,
            qual: 1.0,
            rv: None,
            raw: None,
            unchecked: false,
            mode: None,
        }
    }

    // Slots as on the air: a station sends one frame every SECOND slot, the chunks straight
    // after its identifying frame.

    #[test]
    fn attributes_freetext_to_identified_sender() {
        let mut inbox = Inbox::new("K2DEF");
        // W9XYZ identifies via a directed frame to me, then sends a 2-chunk msg.
        inbox.observe(&[dec("K2DEF W9XYZ EN37")], 0); // directed grid to me (identify)
        let frames = text::chunk("MEET AT THE REPEATER AT NOON", 'A');
        for (i, f) in frames.iter().enumerate() {
            inbox.observe(&[dec(f)], 2 * (i as u64) + 2);
        }
        let mine = inbox.for_me();
        assert_eq!(mine.len(), 1, "messages: {:?}", inbox.messages);
        assert_eq!(mine[0].from.as_deref(), Some("W9XYZ"));
        assert!(mine[0].directed_to_me);
        assert_eq!(
            mine[0].text,
            text::normalize("MEET AT THE REPEATER AT NOON")
        );
        assert!(inbox.roster.get("W9XYZ").is_some());
    }

    #[test]
    fn reassembles_a_message_whose_chunk_looks_like_a_standard_frame() {
        // Regression: a chat line ending in "73" produces a final chunk like
        // "A22NOON ES 73" that Msg::parse reads as `Bye73`. If chunk-detection didn't run
        // first, that chunk went to the attribution branch and the message never
        // reassembled. Chunks must be detected BEFORE Msg::parse.
        let mut inbox = Inbox::new("K2DEF");
        inbox.observe(&[dec("K2DEF W9XYZ EN37")], 0); // identify (directed to me)
        let frames = text::chunk("MEET AT NOON ES 73", 'A');
        assert!(
            frames.iter().any(|f| f.ends_with("73")),
            "test premise: a chunk ends in 73 ({frames:?})"
        );
        for (i, f) in frames.iter().enumerate() {
            inbox.observe(&[dec(f)], 2 * (i as u64) + 2);
        }
        let mine = inbox.for_me();
        assert_eq!(
            mine.len(),
            1,
            "the '...73' message reassembled: {:?}",
            inbox.messages
        );
        assert_eq!(mine[0].from.as_deref(), Some("W9XYZ"));
        assert_eq!(mine[0].text, text::normalize("MEET AT NOON ES 73"));
    }

    #[test]
    fn dx_call_roger_is_not_swallowed_as_a_chunk() {
        // "A79AA K2DEF 73" (a Qatar A7 call signing off) matches parse_chunk's shape
        // (A-uppercase, 7, 9...) but is a REAL standard frame — both A79AA and K2DEF are
        // valid calls — so it must set attribution, not feed the reassembler and corrupt
        // an in-flight chat buffer.
        let mut inbox = Inbox::new("K2DEF");
        inbox.observe(&[dec("A79AA K2DEF 73")], 0);
        assert!(
            inbox.messages.is_empty(),
            "a DX roger must not produce a phantom chat: {:?}",
            inbox.messages
        );
    }

    #[test]
    fn re_owes_the_ack_on_a_resend_so_a_lost_ack_recovers() {
        // The ACK obligation is recorded on EVERY directed-to-me completion — including a
        // resend whose DISPLAY we dedup — so if the first RR73 is lost on air, the next
        // resend re-owes it and the ACK goes out again (M2 lost-ACK recovery).
        let mut inbox = Inbox::new("K2DEF");
        let id_frame = "K2DEF W9XYZ EN37";
        let frames = text::chunk("HELLO", 'A');
        inbox.observe(&[dec(id_frame)], 0);
        for (i, f) in frames.iter().enumerate() {
            inbox.observe(&[dec(f)], 2 * (i as u64) + 2);
        }
        assert_eq!(
            inbox.take_owed_acks().len(),
            1,
            "owe an ACK on first receipt"
        );
        // Sender resends (our ACK was lost). The display dedups, but we MUST re-owe.
        inbox.observe(&[dec(id_frame)], 10);
        for (i, f) in frames.iter().enumerate() {
            inbox.observe(&[dec(f)], 2 * (i as u64) + 12);
        }
        assert_eq!(
            inbox.take_owed_acks().len(),
            1,
            "re-owe the ACK on a resend so a lost ACK recovers"
        );
    }

    #[test]
    fn compound_hashed_qso_frame_is_not_leaked_as_chat() {
        // Regression: an i3=4 frame renders ONE call hashed (`<W9XYZ>`). is_callsign rejects
        // the angle brackets, so a gate using it mis-routed this real standard frame into
        // chat (the task-#21 phantom-leak class) and lost attribution. looks_like_call
        // accepts hashed/compound, so it stays a standard frame → attribution, not a message.
        let mut inbox = Inbox::new("K2DEF");
        inbox.observe(&[dec("<W9XYZ> PJ4/K1ABC R-10")], 0);
        assert!(
            inbox.messages.is_empty(),
            "no phantom chat from a compound QSO frame: {:?}",
            inbox.messages
        );
    }

    #[test]
    fn bare_short_broadcast_threads_as_a_broadcast() {
        // S3 fast-path: a short broadcast goes out as ONE bare frame "DE W9XYZ 73" (no
        // chunk header). It parses as Bye73, but it is NOT a real two-call exchange, so it
        // must thread as an OPEN broadcast (from W9XYZ, body "73") — not vanish into
        // attribution as it would if "...73" frames were treated as standard rogers.
        let mut inbox = Inbox::new("K2DEF");
        inbox.observe(&[dec("DE W9XYZ 73")], 0);
        let m = inbox.messages.last().expect("the bare broadcast threaded");
        assert_eq!(m.from.as_deref(), Some("W9XYZ"));
        assert_eq!(m.to, None, "open broadcast, not directed");
        assert!(m.text.contains("73"), "carried the body: {:?}", m.text);
    }

    #[test]
    fn third_party_broadcast_mid_exchange_is_not_misattributed() {
        let mut inbox = Inbox::new("W1AW");
        // Mid directed exchange: W9XYZ is talking to me (current_from=W9XYZ, current_to=W1AW).
        inbox.observe(&[dec("W1AW W9XYZ EN37")], 0);
        // A THIRD station broadcasts. It must thread as an open broadcast FROM K2DEF, not a
        // directed-to-me message attributed to W9XYZ (which would owe a stray ACK).
        inbox.observe(&[dec("DE K2DEF CQ POTA")], 1);
        let m = inbox.messages.last().expect("the broadcast threaded");
        assert_eq!(m.from.as_deref(), Some("K2DEF"));
        assert_eq!(m.to, None, "open broadcast");
        assert!(!m.directed_to_me);
    }

    #[test]
    fn signoff_ends_the_directed_context() {
        // A roger to me ends the exchange: a following courtesy free-text line must NOT be
        // tagged directed-to-me (which would owe a spurious ACK and re-key us).
        let mut inbox = Inbox::new("K2DEF");
        inbox.observe(&[dec("K2DEF W9XYZ RR73")], 0); // roger addressed to me
        inbox.observe(&[dec("GE TNX QSO ALL")], 1); // following courtesy free text
        let last = inbox.messages.last().expect("the courtesy line threaded");
        assert!(
            !last.directed_to_me,
            "sign-off cleared the directed-to-me context"
        );
    }

    #[test]
    fn freetext_and_broadcast_refresh_roster_presence() {
        // THE "reply stuck waiting" fix. The store-and-forward release gate reads the roster
        // (Roster::is_active). Free-text and `DE <CALL>` broadcast frames are Msg::Other, so
        // Roster::observe skips them — but the operator sees the peer in the conversation and
        // expects to be able to reply. Presence must track what the operator sees.
        //
        // A peer heard ONLY via an open broadcast (never a structured frame):
        let mut inbox = Inbox::new("K2DEF");
        inbox.observe(&[dec("DE W9XYZ HELLO ALL")], 5);
        assert!(
            inbox.roster.is_active("W9XYZ", 5, 30),
            "a broadcast-heard peer must be present to the release gate"
        );

        // A peer who identifies (directed to me) then sends free-text chunks: presence must
        // advance to the LATEST chunk slot, not stay stuck at the identify slot.
        let mut inbox = Inbox::new("K2DEF");
        inbox.observe(&[dec("K2DEF W9XYZ EN37")], 0); // structured identify → roster at slot 0
        let frames = text::chunk("MEET AT NOON", 'A');
        let last_slot = 2 * frames.len() as u64; // chunks at slots 2, 4..=2 * len
        for (i, f) in frames.iter().enumerate() {
            inbox.observe(&[dec(f)], 2 * (i as u64) + 2);
        }
        let heard = inbox.roster.get("W9XYZ").expect("peer in roster");
        assert_eq!(
            heard.last_heard_slot, last_slot,
            "presence advances to the latest free-text chunk, not the identify slot"
        );
    }

    #[test]
    fn parse_broadcast_splits_sender_and_body() {
        assert_eq!(
            parse_broadcast("DE W9XYZ HELLO ALL"),
            Some(("W9XYZ".to_string(), "HELLO ALL".to_string()))
        );
        // `DE <CALL>` with no body is an identify, not a broadcast.
        assert_eq!(parse_broadcast("DE W9XYZ"), None);
        // Must have the `DE ` prefix (with separating space).
        assert_eq!(parse_broadcast("DESK W9XYZ HI"), None);
        assert_eq!(parse_broadcast("HELLO ALL"), None);
    }

    #[test]
    fn broadcast_freetext_routes_as_broadcast_to_embedded_sender() {
        let mut inbox = Inbox::new("K2DEF");
        // A bare `DE W9XYZ HELLO ALL` free-text frame, with no prior directed
        // context, is an open broadcast attributed to W9XYZ (to = None).
        inbox.observe(&[dec("DE W9XYZ HELLO ALL")], 0);
        assert_eq!(inbox.messages.len(), 1, "messages: {:?}", inbox.messages);
        let m = &inbox.messages[0];
        assert_eq!(m.from.as_deref(), Some("W9XYZ"));
        assert_eq!(m.to, None, "broadcast has no recipient");
        assert_eq!(m.text, "HELLO ALL");
        assert!(!m.directed_to_me);
    }

    /// #512: a grid-less call between two standard calls is a standard message (WSJT-X packs it
    /// Type 1), so it identifies its sender like any directed frame and is not chat.
    #[test]
    fn a_gridless_standard_call_identifies_and_is_not_chat() {
        let mut inbox = Inbox::new("K2DEF");
        inbox.observe(&[dec("K2DEF W9XYZ")], 0);
        assert!(
            inbox.messages.is_empty(),
            "a call is not a chat line: {:?}",
            inbox.messages
        );
        let frames = text::chunk("HELLO", 'A');
        for (i, f) in frames.iter().enumerate() {
            inbox.observe(&[dec(f)], 2 * (i as u64) + 2);
        }
        let m = inbox.messages.last().expect("the chunked line arrived");
        assert_eq!(m.from.as_deref(), Some("W9XYZ"));
        assert!(m.directed_to_me);
    }

    /// The collision #512 opened: the first chunk of a broadcast, `A13DE W9XYZ` (header `A13`,
    /// then `DE W9XYZ`), is two words that `chkcall` passes, and on the air it is the same Type 1
    /// frame as a grid-less call to `A13DE` — Nexus's chat frames go through `pack77` like
    /// everything else. The chat reading keeps it, as before #512.
    #[test]
    fn chunked_broadcast_reassembles_and_routes() {
        let mut inbox = Inbox::new("K2DEF");
        // A longer broadcast is chunked; reassembled text keeps the DE prefix.
        let frames = text::chunk(&broadcast_text("W9XYZ", "NET ON 7130 AT 0200Z"), 'A');
        for (i, f) in frames.iter().enumerate() {
            inbox.observe(&[dec(f)], 2 * i as u64);
        }
        assert_eq!(inbox.messages.len(), 1, "messages: {:?}", inbox.messages);
        let m = &inbox.messages[0];
        assert_eq!(m.from.as_deref(), Some("W9XYZ"));
        assert_eq!(m.to, None);
        assert_eq!(m.text, text::normalize("NET ON 7130 AT 0200Z"));
    }

    // ----- several senders at once -----------------------------------------
    //
    // Slots as on the air: one frame every second slot, the pieces straight after the
    // announcement. "me" is K2DEF.

    fn at(msg: &str, freq: f32) -> Decode {
        Decode { freq, ..dec(msg) }
    }

    /// The frames of a line from `from` to K2DEF, as the store-and-forward queue sends them.
    fn line_to_me(from: &str, text: &str, id: char) -> Vec<String> {
        let mut frames = vec![format!("K2DEF {from} EN37")];
        frames.extend(text::chunk(text, id));
        frames
    }

    /// What the operator reads: (sender, addressee, text), whole lines only.
    fn read(inbox: &Inbox) -> Vec<(&str, &str, &str)> {
        inbox
            .messages
            .iter()
            .filter(|m| m.incomplete.is_none())
            .map(|m| {
                (
                    m.from.as_deref().unwrap_or("?"),
                    m.to.as_deref().unwrap_or("*"),
                    m.text.as_str(),
                )
            })
            .collect()
    }

    #[test]
    fn a_got_it_in_the_middle_does_not_change_whom_the_line_is_for() {
        let mut inbox = Inbox::new("K2DEF");
        let frames = line_to_me("W9XYZ", "THE ANTENNA IS UP AND WORKING", 'A');
        assert_eq!(frames.len(), 5);
        // His "got it" for a line of ours goes out before the rest of his own.
        for (i, f) in [
            &frames[0],
            &frames[1],
            "K2DEF W9XYZ RR73",
            &frames[2],
            &frames[3],
            &frames[4],
        ]
        .iter()
        .enumerate()
        {
            inbox.observe(&[at(f, 1200.0)], 100 + 2 * i as u64);
        }
        assert_eq!(
            read(&inbox),
            [("W9XYZ", "K2DEF", "THE ANTENNA IS UP AND WORKING")]
        );
        assert_eq!(inbox.take_owed_acks(), [("W9XYZ".to_string(), 'A')]);
    }

    #[test]
    fn a_third_stations_cq_does_not_change_whose_line_it_is() {
        // In the slot of a piece, before it and after it in the list, and in the other period.
        for (cq_slot, first) in [(104, true), (104, false), (105, true)] {
            let mut inbox = Inbox::new("K2DEF");
            let frames = line_to_me("W9XYZ", "THE ANTENNA IS UP AND WORKING", 'A');
            for (i, f) in frames.iter().enumerate() {
                let slot = 100 + 2 * i as u64;
                let mut heard = vec![at(f, 1200.0)];
                if slot == cq_slot {
                    let cq = at("CQ N5ABC EM12", 2000.0);
                    heard.insert(usize::from(!first), cq);
                }
                inbox.observe(&heard, slot);
                if slot + 1 == cq_slot {
                    inbox.observe(&[at("CQ N5ABC EM12", 2000.0)], cq_slot);
                }
            }
            assert_eq!(
                read(&inbox),
                [("W9XYZ", "K2DEF", "THE ANTENNA IS UP AND WORKING")],
                "CQ in slot {cq_slot}"
            );
            assert_eq!(inbox.take_owed_acks(), [("W9XYZ".to_string(), 'A')]);
        }
    }

    #[test]
    fn two_stations_writing_at_once_keep_their_own_words() {
        // Both on letter A, both in three pieces, in the same slots, either one first in the list.
        let a = line_to_me("W9XYZ", "SELL THE OLD RADIO TODAY", 'A');
        let c = line_to_me("N5ABC", "KEEP THAT NEW TOWER THERE", 'A');
        assert_eq!(a.len(), c.len());
        for swap in [false, true] {
            let mut inbox = Inbox::new("K2DEF");
            for (i, (a, c)) in a.iter().zip(&c).enumerate() {
                let mut heard = [at(a, 1000.0), at(c, 2000.0)];
                if swap ^ (i % 2 == 1) {
                    heard.reverse();
                }
                inbox.observe(&heard, 100 + 2 * i as u64);
            }
            let mut got = read(&inbox);
            got.sort_unstable();
            assert_eq!(
                got,
                [
                    ("N5ABC", "K2DEF", "KEEP THAT NEW TOWER THERE"),
                    ("W9XYZ", "K2DEF", "SELL THE OLD RADIO TODAY"),
                ]
            );
            let mut acks = inbox.take_owed_acks();
            acks.sort();
            assert_eq!(
                acks,
                [("N5ABC".to_string(), 'A'), ("W9XYZ".to_string(), 'A')]
            );
        }
    }

    #[test]
    fn a_sender_who_drifts_is_still_one_sender() {
        // 4 Hz an over: 28 Hz by the end, with another station writing at once.
        let text = "ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN";
        let a = line_to_me("W9XYZ", text, 'A');
        let c = line_to_me(
            "N5ABC",
            "ZERO ZERO ZERO ZERO ZERO ZERO ZERO ZERO ZERO ZERO",
            'A',
        );
        assert!(a.len() >= 7);
        let mut inbox = Inbox::new("K2DEF");
        for i in 0..a.len().max(c.len()) {
            let mut heard = Vec::new();
            heard.extend(c.get(i).map(|f| at(f, 2000.0)));
            heard.extend(a.get(i).map(|f| at(f, 1200.0 + 4.0 * i as f32)));
            inbox.observe(&heard, 100 + 2 * i as u64);
        }
        assert!(
            read(&inbox).contains(&("W9XYZ", "K2DEF", text)),
            "{:?}",
            read(&inbox)
        );
    }

    #[test]
    fn a_station_alone_may_move_anywhere_in_the_middle_of_a_line() {
        let mut inbox = Inbox::new("K2DEF");
        let frames = line_to_me("W9XYZ", "MEET AT THE REPEATER AT NOON", 'A');
        for (i, f) in frames.iter().enumerate() {
            let freq = if i < 2 { 1200.0 } else { 1850.0 };
            inbox.observe(&[at(f, freq)], 100 + 2 * i as u64);
        }
        assert_eq!(
            read(&inbox),
            [("W9XYZ", "K2DEF", "MEET AT THE REPEATER AT NOON")]
        );
    }

    #[test]
    fn two_senders_on_nearly_the_same_tone_are_never_mixed() {
        let a = line_to_me("W9XYZ", "SELL THE OLD RADIO TODAY", 'A');
        let c = line_to_me("N5ABC", "KEEP THAT NEW TOWER THERE", 'A');
        // Every way of losing overs of the line and its repeat, two bits a slot. Left out is what
        // no receiver can tell: an announcement never heard, and never both stations in one slot.
        for apart in [2.0, 6.0] {
            for losses in 0..1u32 << 16 {
                let lost = |i: usize, who: usize| losses >> (2 * i + who) & 1 == 1;
                let named = |who: usize| !lost(0, who);
                let together = (1..4).any(|i| !lost(i, 0) && !lost(i, 1));
                if !(together || named(0) && named(1)) {
                    continue;
                }
                let mut inbox = Inbox::new("K2DEF");
                for i in 0..8 {
                    let slot = 100 + 2 * i as u64 + if i < 4 { 0 } else { 4 };
                    let mut heard = Vec::new();
                    if !lost(i, 0) {
                        heard.push(at(&a[i % 4], 1500.0));
                    }
                    if !lost(i, 1) {
                        heard.push(at(&c[i % 4], 1500.0 + apart));
                    }
                    inbox.observe(&heard, slot);
                }
                for (from, _, text) in read(&inbox) {
                    let whose = match text {
                        "SELL THE OLD RADIO TODAY" => ("W9XYZ", named(0)),
                        "KEEP THAT NEW TOWER THERE" => ("N5ABC", named(1)),
                        mixed => panic!("{apart} Hz apart, losses {losses:016b}: {mixed}"),
                    };
                    assert!(
                        from == whose.0 || from == "?" || !whose.1,
                        "{apart} Hz apart, losses {losses:016b}: {text} from {from}"
                    );
                }
            }
        }
    }

    #[test]
    fn a_line_that_could_be_either_stations_gets_no_got_it() {
        let mut inbox = Inbox::new("K2DEF");
        let both = [
            at("K2DEF W9XYZ EN37", 1500.0),
            at("K2DEF N5ABC EM12", 1502.0),
        ];
        inbox.observe(&both, 100);
        inbox.observe(&[at("A11OK", 1501.0)], 102);
        assert_eq!(read(&inbox), [("?", "*", "OK")]);
        assert!(inbox.take_owed_acks().is_empty());
    }

    #[test]
    fn the_same_tone_in_the_other_period_is_another_sender() {
        let a = line_to_me("W9XYZ", "SELL THE OLD RADIO TODAY", 'A');
        let c = line_to_me("N5ABC", "KEEP THAT NEW TOWER THERE", 'A');
        // Whatever is lost of the first, the second is read as sent.
        for losses in 0..16u32 {
            let mut inbox = Inbox::new("K2DEF");
            for (i, (a, c)) in a.iter().zip(&c).enumerate() {
                if losses >> i & 1 == 0 {
                    inbox.observe(&[at(a, 1500.0)], 100 + 2 * i as u64);
                }
                inbox.observe(&[at(c, 1500.0)], 101 + 2 * i as u64);
            }
            let first = ("W9XYZ", "K2DEF", "SELL THE OLD RADIO TODAY");
            let second = ("N5ABC", "K2DEF", "KEEP THAT NEW TOWER THERE");
            let got = read(&inbox);
            match losses {
                0 => assert_eq!(got, [first, second]),
                _ => assert!(got.ends_with(&[second]), "losses {losses:04b}: {got:?}"),
            }
            assert!(got.iter().all(|m| m.2 == first.2 || m.2 == second.2));
        }
    }

    #[test]
    fn a_piece_decoded_twice_counts_once() {
        let mut inbox = Inbox::new("K2DEF");
        let frames = line_to_me("W9XYZ", "MEET AT THE REPEATER AT NOON", 'A');
        for (i, f) in frames.iter().enumerate() {
            inbox.observe(&[at(f, 1500.0), at(f, 1501.5)], 100 + 2 * i as u64);
        }
        assert_eq!(
            read(&inbox),
            [("W9XYZ", "K2DEF", "MEET AT THE REPEATER AT NOON")]
        );
        assert_eq!(inbox.take_owed_acks().len(), 1);
        assert!(inbox.pending_incomplete().is_empty());
        inbox.sweep_incomplete(300, 60);
        assert_eq!(inbox.messages.len(), 1, "{:?}", inbox.messages);
    }

    #[test]
    fn a_piece_from_before_a_restart_is_not_joined_to_the_new_line() {
        let mut inbox = Inbox::new("K2DEF");
        let old = line_to_me("W9XYZ", "SELL THE OLD RADIO TODAY", 'A');
        let new = line_to_me("W9XYZ", "KEEP THAT NEW TOWER THERE", 'A');
        // Of the old line the first piece was lost. A minute later he is back, at letter A again.
        for i in [0, 2, 3] {
            inbox.observe(&[at(&old[i], 1500.0)], 100 + 2 * i as u64);
        }
        for (i, f) in new.iter().enumerate() {
            inbox.observe(&[at(f, 1500.0)], 122 + 2 * i as u64);
        }
        assert_eq!(
            read(&inbox),
            [("W9XYZ", "K2DEF", "KEEP THAT NEW TOWER THERE")]
        );
        // What was left of the old line is still reported, as his.
        inbox.sweep_incomplete(300, 60);
        let last = inbox.messages.last().expect("the unfinished line");
        assert_eq!(last.incomplete, Some((2, 3)));
        assert_eq!(last.from.as_deref(), Some("W9XYZ"));
        assert_eq!(last.to.as_deref(), Some("K2DEF"));
    }

    #[test]
    fn a_line_is_still_one_line_when_we_sent_through_most_of_it() {
        // On his own period we hear nothing while we send. Of his line we heard the call and the
        // first piece, and of the repeat, 12 slots later, only the other two.
        let mut inbox = Inbox::new("K2DEF");
        let frames = line_to_me("W9XYZ", "SELL THE OLD RADIO TODAY", 'A');
        for (i, slot) in [(0, 100), (1, 102), (2, 116), (3, 118)] {
            inbox.observe(&[at(&frames[i], 1500.0)], slot);
        }
        let line = ("W9XYZ", "K2DEF", "SELL THE OLD RADIO TODAY");
        assert_eq!(read(&inbox), [line]);
        // A long line, of which only the call and the end got through, is still for us.
        let mut inbox = Inbox::new("K2DEF");
        let long = "ALPHA BRAVO CHARLIE DELTA ECHO FOXTROT GOLF HOTEL INDIA";
        let frames = line_to_me("W9XYZ", long, 'A');
        let n = frames.len() - 1;
        assert!(n >= 7, "{frames:?}");
        inbox.observe(&[at(&frames[0], 1500.0)], 100);
        inbox.observe(&[at(&frames[n], 1500.0)], 100 + 2 * n as u64);
        for (i, f) in frames.iter().enumerate().take(n) {
            inbox.observe(&[at(f, 1500.0)], 106 + 2 * (n + i) as u64);
        }
        assert_eq!(read(&inbox), [("W9XYZ", "K2DEF", long)]);
        assert_eq!(inbox.take_owed_acks().len(), 1);
    }

    #[test]
    fn a_line_after_the_first_survives_a_repeat_that_was_lost_altogether() {
        let old = line_to_me("W9XYZ", "SELL THE OLD RADIO TODAY", 'B');
        let hear = |inbox: &mut Inbox, frames: &[String], which: &[usize], slot: u64| {
            for &i in which {
                inbox.observe(&[at(&frames[i], 1500.0)], slot + 2 * i as u64);
            }
        };
        // 28 slots without a word from him. A program that restarts begins at letter A, so a
        // line that goes on at B is the one he began before.
        let mut inbox = Inbox::new("K2DEF");
        hear(&mut inbox, &old, &[0, 2, 3], 100);
        hear(&mut inbox, &old, &[1], 132);
        assert_eq!(
            read(&inbox),
            [("W9XYZ", "K2DEF", "SELL THE OLD RADIO TODAY")]
        );

        // He did restart: letter A was heard, so what comes at B is new.
        let mut inbox = Inbox::new("K2DEF");
        hear(&mut inbox, &old, &[0, 2, 3], 100);
        hear(&mut inbox, &line_to_me("W9XYZ", "HI", 'A'), &[0, 1], 126);
        let new = line_to_me("W9XYZ", "KEEP THAT NEW TOWER THERE", 'B');
        hear(&mut inbox, &new, &[0, 1, 2, 3], 134);
        assert_eq!(
            read(&inbox),
            [
                ("W9XYZ", "K2DEF", "HI"),
                ("W9XYZ", "K2DEF", "KEEP THAT NEW TOWER THERE"),
            ]
        );
    }

    #[test]
    fn a_repeat_fills_in_the_piece_that_was_lost() {
        // The "got it" goes out as soon as the line is whole, not at the end of the repeat.
        let mut inbox = Inbox::new("K2DEF");
        let frames = line_to_me("W9XYZ", "SELL THE OLD RADIO TODAY", 'A');
        for i in [0, 2, 3] {
            inbox.observe(&[at(&frames[i], 1500.0)], 100 + 2 * i as u64);
        }
        assert!(inbox.take_owed_acks().is_empty());
        inbox.observe(&[at(&frames[0], 1500.0)], 112);
        inbox.observe(&[at(&frames[1], 1500.0)], 114);
        assert_eq!(
            read(&inbox),
            [("W9XYZ", "K2DEF", "SELL THE OLD RADIO TODAY")]
        );
        assert_eq!(inbox.take_owed_acks().len(), 1);
        // The rest of the repeat is no unfinished line.
        inbox.observe(&[at(&frames[2], 1500.0)], 116);
        inbox.observe(&[at(&frames[3], 1500.0)], 118);
        inbox.sweep_incomplete(300, 60);
        assert_eq!(inbox.messages.len(), 1, "{:?}", inbox.messages);
    }

    #[test]
    fn a_line_to_everybody_owes_no_got_it() {
        // W9XYZ wrote to us, a third station called CQ, and now he writes to everybody.
        let mut inbox = Inbox::new("K2DEF");
        for (i, f) in line_to_me("W9XYZ", "HELLO", 'A').iter().enumerate() {
            inbox.observe(&[at(f, 1200.0)], 100 + 2 * i as u64);
        }
        assert_eq!(inbox.take_owed_acks().len(), 1);
        inbox.observe(&[at("CQ N5ABC EM12", 2000.0)], 108);
        let all = text::chunk(&broadcast_text("W9XYZ", "NET ON 7130 AT 0200Z"), 'A');
        for (i, f) in all.iter().enumerate() {
            inbox.observe(&[at(f, 1200.0)], 110 + 2 * i as u64);
        }
        assert_eq!(
            read(&inbox).last(),
            Some(&("W9XYZ", "*", "NET ON 7130 AT 0200Z"))
        );
        assert!(inbox.take_owed_acks().is_empty());

        // The same line put in front of one he has just announced to us, as a broadcast is.
        let mut inbox = Inbox::new("K2DEF");
        let to_me = line_to_me("W9XYZ", "HELLO", 'B');
        let frames: Vec<&String> = to_me[..1].iter().chain(&all).chain(&to_me[1..]).collect();
        for (i, f) in frames.iter().enumerate() {
            let slot = 100 + 2 * i as u64;
            inbox.observe(&[at(f, 1200.0)], slot);
            if i == 1 {
                inbox.observe(&[at("CQ N5ABC EM12", 2000.0)], slot + 1);
            }
            let whole_to_all = i == all.len();
            if whole_to_all {
                assert_eq!(read(&inbox), [("W9XYZ", "*", "NET ON 7130 AT 0200Z")]);
                assert!(inbox.take_owed_acks().is_empty());
            }
        }
    }

    #[test]
    fn the_same_words_again_are_a_second_line_unless_it_is_a_resend() {
        let hear = |inbox: &mut Inbox, id: char, slot: u64| {
            for (i, f) in line_to_me("W9XYZ", "OK", id).iter().enumerate() {
                inbox.observe(&[at(f, 1500.0)], slot + 2 * i as u64);
            }
        };
        let ok = ("W9XYZ", "K2DEF", "OK");
        // Two lines, a minute apart.
        let mut inbox = Inbox::new("K2DEF");
        hear(&mut inbox, 'A', 100);
        hear(&mut inbox, 'B', 116);
        assert_eq!(read(&inbox), [ok, ok]);

        // One line whose "got it" was lost: he repeats it by himself, under the same letter…
        let mut inbox = Inbox::new("K2DEF");
        hear(&mut inbox, 'A', 100);
        hear(&mut inbox, 'A', 108);
        hear(&mut inbox, 'A', 116);
        assert_eq!(read(&inbox), [ok]);
        assert_eq!(inbox.take_owed_acks().len(), 3, "answered every time");
        // …gives up, and presses Resend.
        hear(&mut inbox, 'B', 130);
        assert_eq!(read(&inbox), [ok]);
        assert_eq!(inbox.take_owed_acks().len(), 1);
    }

    #[test]
    fn a_got_it_or_a_cq_right_after_the_announcement_does_not_change_whom_the_line_is_for() {
        for between in ["K2DEF W9XYZ RR73", "CQ W9XYZ EN37"] {
            let mut inbox = Inbox::new("K2DEF");
            let f = line_to_me("W9XYZ", "THE ANTENNA IS UP AND WORKING", 'A');
            let frames = [&f[0], between, &f[1], &f[2], &f[3], &f[4]];
            for (i, f) in frames.iter().enumerate() {
                inbox.observe(&[at(f, 1200.0)], 100 + 2 * i as u64);
            }
            assert_eq!(
                read(&inbox),
                [("W9XYZ", "K2DEF", "THE ANTENNA IS UP AND WORKING")],
                "{between}"
            );
        }
    }

    #[test]
    fn a_line_whose_call_was_missed_once_is_read_when_it_is_repeated_with_its_call() {
        // One station alone at its place. Of the first sending the call and the last piece were
        // lost; of the second everything is heard.
        let mut inbox = Inbox::new("K2DEF");
        let frames = line_to_me("W9XYZ", "SELL THE OLD RADIO TODAY", 'A');
        for i in [1, 2] {
            inbox.observe(&[at(&frames[i], 1500.0)], 100 + 2 * i as u64);
        }
        for (i, f) in frames.iter().enumerate() {
            inbox.observe(&[at(f, 1500.0)], 112 + 2 * i as u64);
        }
        assert_eq!(
            read(&inbox),
            [("W9XYZ", "K2DEF", "SELL THE OLD RADIO TODAY")]
        );
        assert_eq!(inbox.take_owed_acks(), [("W9XYZ".to_string(), 'A')]);
    }

    // Two others on ONE tone and in one period: of two overs in a slot only one is read.

    #[test]
    fn on_one_tone_a_line_heard_with_its_call_is_read_although_the_other_has_not_finished() {
        // Of the other's line a piece was lost. His own has the same letter and more pieces.
        let other = line_to_me("N5ABC", "KEEP THAT NEW TOWER THERE", 'A');
        let his = line_to_me("W9XYZ", "THE ANTENNA IS UP AND WORKING", 'A');
        for silent in [4, 6, 20, 40] {
            let mut inbox = Inbox::new("K2DEF");
            for i in [0, 1, 3] {
                inbox.observe(&[at(&other[i], 1500.0)], 100 + 2 * i as u64);
            }
            for (i, f) in his.iter().enumerate() {
                inbox.observe(&[at(f, 1500.0)], 106 + silent + 2 * i as u64);
            }
            assert_eq!(
                read(&inbox),
                [("W9XYZ", "K2DEF", "THE ANTENNA IS UP AND WORKING")],
                "{silent} slots after the other"
            );
            assert_eq!(inbox.take_owed_acks(), [("W9XYZ".to_string(), 'A')]);
        }
    }

    #[test]
    fn on_one_tone_a_line_that_could_be_the_others_is_read_when_it_comes_again() {
        // The other's line is whole and answered. When his pause is over, a new line begins that
        // could be his next: the call may be one station's and the pieces the other's.
        let mut inbox = Inbox::new("K2DEF");
        let other = line_to_me("N5ABC", "KEEP THAT NEW TOWER THERE", 'A');
        let his = line_to_me("W9XYZ", "SELL THE OLD RADIO TODAY", 'B');
        let hear = |inbox: &mut Inbox, frames: &[String], slot: u64| {
            for (i, f) in frames.iter().enumerate() {
                inbox.observe(&[at(f, 1500.0)], slot + 2 * i as u64);
            }
        };
        hear(&mut inbox, &other, 100);
        let first = ("N5ABC", "K2DEF", "KEEP THAT NEW TOWER THERE");
        assert_eq!(read(&inbox), [first]);
        assert_eq!(inbox.take_owed_acks().len(), 1);
        hear(&mut inbox, &his, 112);
        assert_eq!(read(&inbox), [first]);
        assert!(inbox.take_owed_acks().is_empty());
        hear(&mut inbox, &his, 124);
        let second = ("W9XYZ", "K2DEF", "SELL THE OLD RADIO TODAY");
        assert_eq!(read(&inbox), [first, second]);
        assert_eq!(inbox.take_owed_acks(), [("W9XYZ".to_string(), 'B')]);
    }

    #[test]
    fn a_line_heard_without_its_call_is_not_his_whose_own_words_were_others() {
        // W9XYZ's second line is whole. The other one's second line comes with its call lost.
        let mut inbox = Inbox::new("K2DEF");
        let his = line_to_me("W9XYZ", "SELL THE OLD RADIO TODAY", 'B');
        let other = line_to_me("N5ABC", "NO THANKS", 'B');
        for (i, f) in his.iter().enumerate() {
            inbox.observe(&[at(f, 1500.0)], 100 + 2 * i as u64);
        }
        assert_eq!(inbox.take_owed_acks().len(), 1);
        for (i, f) in other.iter().enumerate().skip(1) {
            inbox.observe(&[at(f, 1500.0)], 120 + 2 * i as u64);
        }
        let first = ("W9XYZ", "K2DEF", "SELL THE OLD RADIO TODAY");
        let nobodys = ("?", "*", "NO THANKS");
        assert_eq!(read(&inbox), [first, nobodys]);
        assert!(inbox.take_owed_acks().is_empty());
        // He repeats it, and now his call is heard.
        for (i, f) in other.iter().enumerate() {
            inbox.observe(&[at(f, 1500.0)], 130 + 2 * i as u64);
        }
        let named = ("N5ABC", "K2DEF", "NO THANKS");
        assert_eq!(read(&inbox), [first, nobodys, named]);
        assert_eq!(inbox.take_owed_acks(), [("N5ABC".to_string(), 'B')]);
    }

    #[test]
    fn on_one_tone_a_line_known_to_be_the_others_never_becomes_his() {
        // N5ABC's line is whole, but our "got it" was lost and it goes on repeating it. W9XYZ
        // calls in the same slots, and twice his call is read and then the other's pieces.
        let mut inbox = Inbox::new("K2DEF");
        let other = line_to_me("N5ABC", "KEEP THAT NEW TOWER THERE", 'A');
        for (i, f) in other.iter().enumerate() {
            inbox.observe(&[at(f, 1500.0)], 100 + 2 * i as u64);
        }
        inbox.take_owed_acks();
        for start in [112, 124] {
            inbox.observe(&[at("K2DEF W9XYZ EN37", 1500.0)], start);
            for (i, f) in other.iter().enumerate().skip(1) {
                inbox.observe(&[at(f, 1500.0)], start + 2 * i as u64);
            }
        }
        assert!(read(&inbox).iter().all(|m| m.0 != "W9XYZ"));
        assert!(inbox.take_owed_acks().iter().all(|a| a.0 != "W9XYZ"));
    }

    #[test]
    fn on_one_tone_the_others_pieces_after_his_call_are_not_his() {
        // Both have been heard, each with a line of his own. Then they send in the same slots,
        // twice, and in each slot either one is read: every way that can go.
        let earlier = [
            line_to_me("W9XYZ", "GOOD MORNING", 'A'),
            line_to_me("N5ABC", "HELLO ALL OF YOU", 'A'),
        ];
        let now = [
            line_to_me("W9XYZ", "SELL THE OLD RADIO TODAY", 'B'),
            line_to_me("N5ABC", "KEEP THAT NEW TOWER THERE", 'B'),
        ];
        let texts = ["SELL THE OLD RADIO TODAY", "KEEP THAT NEW TOWER THERE"];
        for picked in 0..1u32 << 8 {
            let who = |i: usize| (picked >> i & 1) as usize;
            // Left out is what no receiver can tell: the same piece after the wrong call twice.
            if (1..4).any(|i| who(i) == who(i + 4) && who(i) != who(0) && who(i) != who(4)) {
                continue;
            }
            let mut inbox = Inbox::new("K2DEF");
            let mut slot = 100;
            for f in earlier.iter().flatten() {
                inbox.observe(&[at(f, 1500.0)], slot);
                slot += 2;
            }
            assert_eq!(inbox.take_owed_acks().len(), 2);
            slot += 4;
            for i in 0..8 {
                inbox.observe(&[at(&now[who(i)][i % 4], 1500.0)], slot);
                slot += if i == 3 { 6 } else { 2 };
            }
            for (from, _, text) in read(&inbox).into_iter().skip(2) {
                let whose = ["W9XYZ", "N5ABC"][usize::from(text == texts[1])];
                assert!(texts.contains(&text), "{picked:08b}: {text}");
                assert!(
                    from == whose || from == "?",
                    "{picked:08b}: {text} from {from}"
                );
            }
        }
    }
}
