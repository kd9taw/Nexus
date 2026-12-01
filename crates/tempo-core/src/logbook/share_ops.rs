//! What a Client sends Home for one change it made: the change's rows, as the station committed
//! them, read as the lane's ops ([`super::share_wire::ShareOp`]).
//!
//! # Why the rows, and not the op the caller built
//!
//! Every change to the log reaches the store as `(before, after)` row pairs through ONE door, the
//! station's commit. Reading the outbox's ops off those pairs there means no caller can make a
//! change that never reaches Home: the FT auto-log, the log form, an edit, a QSL mark, an undo, an
//! import, a contest merge and a contact another program logged all pass the same door. An op
//! built at each call site instead would be one more thing a new caller can forget, and a forgotten
//! one is a contact that silently never leaves the computer.
//!
//! The ops are still the lane's typed, addressed ones, and Home still applies each through the code
//! path its own window uses, so a Client's change and a Home change cannot diverge:
//!
//! - a contact put in → [`ShareOp::AppendOne`], or [`ShareOp::AppendRows`] for several in one
//!   change (a contest log merged), in order, in chunks the wire takes;
//! - a contact taken out → [`ShareOp::Delete`];
//! - a contact changed → [`ShareOp::Edit`] with the edit form's view of it as it now stands and the
//!   edit key of the row as it stood ([`QsoEdit::key`]), where that view moved — which carries the
//!   QSL-sent and paper-card marks too — and, for what the form does not carry, a
//!   [`ShareOp::SetSatTag`], a [`ShareOp::SetDxcc`] and a [`ShareOp::SetFields`] of the
//!   kept-as-written fields the contact card may write.
//!
//! **Never sent:** an upload stamp, a confirmation, granted credit — Home's own bookkeeping, which
//! reaches a Client on the feed. A change that moved only those makes no op at all.

use super::hot::RowPair;
use super::share::OutboxEntry;
use super::share_wire::{ShareOp, RECORDS};
use super::{adif_record_own_log, FieldEdit, QsoEdit, QsoRecord, RecordId};

/// The outbox entries for one change a Client made: `pairs` as the station committed them, in log
/// order, `contest` when its contest switch was on, made at `made_unix`.
pub fn entries(pairs: &[RowPair], made_unix: i64, contest: bool) -> Vec<OutboxEntry> {
    let mut out = Vec::new();
    let mut appended: Vec<(String, Option<RecordId>)> = Vec::new();
    let entry = |op: ShareOp, base_key: Option<String>, mine: Vec<RecordId>| OutboxEntry {
        op: serde_json::to_string(&op).expect("an op always serializes"),
        base_key,
        made_unix,
        contest,
        mine,
    };
    let flush = |appended: &mut Vec<(String, Option<RecordId>)>, out: &mut Vec<OutboxEntry>| {
        for chunk in std::mem::take(appended).chunks(RECORDS) {
            let mine = chunk.iter().filter_map(|(_, id)| *id).collect();
            let op = match chunk {
                [(one, _)] => ShareOp::AppendOne {
                    record: one.clone(),
                },
                many => ShareOp::AppendRows {
                    records: many.iter().map(|(r, _)| r.clone()).collect(),
                },
            };
            out.push(entry(op, None, mine));
        }
    };
    for (before, after) in pairs {
        match (before, after) {
            (None, Some(a)) => appended.push((adif_record_own_log(a), a.id)),
            (Some(b), None) => {
                flush(&mut appended, &mut out);
                if let Some(id) = b.id {
                    out.push(entry(ShareOp::Delete { id }, None, Vec::new()));
                }
            }
            (Some(b), Some(a)) => {
                flush(&mut appended, &mut out);
                for (op, key) in changed(b, a) {
                    out.push(entry(op, key, Vec::new()));
                }
            }
            (None, None) => {}
        }
    }
    flush(&mut appended, &mut out);
    out
}

/// The ops that take `before` to `after` at Home, each with the edit key it carries.
fn changed(before: &QsoRecord, after: &QsoRecord) -> Vec<(ShareOp, Option<String>)> {
    let Some(id) = after.id.or(before.id) else {
        return Vec::new();
    };
    let mut ops = Vec::new();
    let was = QsoEdit::project(before);
    let now = QsoEdit::project(after);
    if was != now {
        let base_key = was.key();
        ops.push((
            ShareOp::Edit {
                id,
                edit: Box::new(now),
                base_key: base_key.clone(),
            },
            Some(base_key),
        ));
    }
    let sat = |r: &QsoRecord| {
        r.prop_mode
            .as_deref()
            .is_some_and(|m| m.eq_ignore_ascii_case("SAT"))
            .then(|| r.sat_name.clone())
            .flatten()
    };
    if sat(before) != sat(after) {
        ops.push((
            ShareOp::SetSatTag {
                id,
                sat_name: sat(after),
            },
            None,
        ));
    }
    if before.dxcc != after.dxcc {
        ops.push((
            ShareOp::SetDxcc {
                id,
                dxcc: after.dxcc,
                country: after.country.clone(),
            },
            None,
        ));
    }
    let fields = kept_fields(before, after);
    if !fields.is_empty() {
        ops.push((ShareOp::SetFields { id, fields }, None));
    }
    ops
}

/// The kept-as-written fields ([`QsoRecord::extra`]) that differ between the two, as the contact
/// card's changes — only those the card may write ([`FieldEdit::check`]): the rest are parts of a
/// field the log models, which the edit carries or Home keeps.
fn kept_fields(before: &QsoRecord, after: &QsoRecord) -> Vec<FieldEdit> {
    let value = |r: &QsoRecord, tag: &str| {
        r.extra
            .iter()
            .find(|(k, _)| k == tag)
            .map(|(_, v)| v.clone())
    };
    let mut tags: Vec<&str> = before
        .extra
        .iter()
        .chain(&after.extra)
        .map(|(k, _)| k.as_str())
        .collect();
    tags.sort_unstable();
    tags.dedup();
    tags.into_iter()
        .filter(|tag| *tag != "IOTA")
        .map(|tag| FieldEdit {
            tag: tag.to_string(),
            old: value(before, tag),
            new: value(after, tag),
        })
        .filter(|f| f.old != f.new && f.check().is_ok())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::logbook::share_wire::{decode_to_home, encode, ToHome};
    use crate::logbook::{parse_adif, QslVia, RecordId};
    use std::sync::Arc;

    fn rec(call: &str, n: u64) -> Arc<QsoRecord> {
        let mut r = parse_adif(&format!(
            "<CALL:{}>{call}<QSO_DATE:8>20260701<TIME_ON:6>010203<BAND:3>20m<MODE:3>FT8\
             <CNTY:7>IL,COOK<EOR>",
            call.len()
        ))
        .remove(0);
        r.id = Some(RecordId::Provisional {
            hash: n,
            ordinal: 0,
        });
        Arc::new(r)
    }

    fn ops(pairs: &[RowPair]) -> Vec<ShareOp> {
        entries(pairs, 1, false)
            .into_iter()
            .map(|e| {
                // Every entry is a message Home's decoder takes whole.
                let wire = encode(&ToHome::Op {
                    n: 1,
                    contest: false,
                    op: serde_json::from_str(&e.op).unwrap(),
                })
                .unwrap();
                match decode_to_home(&wire).unwrap() {
                    ToHome::Op { op, .. } => op,
                    other => panic!("{other:?}"),
                }
            })
            .collect()
    }

    /// ★ Each kind of change reads as the op Home applies it with, and the contact's own id
    /// travels: an append, appends in one change, a delete.
    #[test]
    fn puts_and_takes_read_as_appends_and_deletes() {
        let a = rec("K1ABC", 1);
        let b = rec("K2ABC", 2);
        let got = ops(&[(None, Some(a.clone()))]);
        match &got[..] {
            // The contact's own id travels with it: Home keeps it, so every later op names it.
            [ShareOp::AppendOne { record }] => assert_eq!(parse_adif(record)[0].id, a.id),
            other => panic!("{other:?}"),
        }
        let got = ops(&[(None, Some(a.clone())), (None, Some(b.clone()))]);
        assert!(matches!(&got[..], [ShareOp::AppendRows { records }] if records.len() == 2));
        let got = ops(&[(Some(a.clone()), None)]);
        assert_eq!(got, [ShareOp::Delete { id: a.id.unwrap() }]);
        // A merge too big for one message goes in several, in order.
        let many: Vec<_> = (0..RECORDS as u64 + 3)
            .map(|i| (None, Some(rec("K9ZZ", 100 + i))))
            .collect();
        let got = ops(&many);
        assert!(
            matches!(&got[..], [ShareOp::AppendRows { records }, ShareOp::AppendRows { records: r2 }]
                if records.len() == RECORDS && r2.len() == 3)
        );
    }

    /// ★ An edit carries the form's view as it now stands and the key of the row as it stood, so
    /// Home refuses it where its row moved since; the QSL marks ride it.
    #[test]
    fn an_edit_carries_the_row_it_was_made_against() {
        let a = rec("K1ABC", 1);
        let mut edited = QsoRecord::clone(&a);
        edited.name = Some("Ann".into());
        edited.qsl_sent.sent = true;
        edited.qsl_sent.via = Some(QslVia::Bureau);
        let got = ops(&[(Some(a.clone()), Some(Arc::new(edited.clone())))]);
        match &got[..] {
            [ShareOp::Edit { id, edit, base_key }] => {
                assert_eq!(Some(*id), a.id);
                assert_eq!(*base_key, QsoEdit::project(&a).key());
                assert_eq!(**edit, QsoEdit::project(&edited));
            }
            other => panic!("{other:?}"),
        }
    }

    /// ★ What the form does not carry goes as its own op: the satellite tag, the DXCC, a kept
    /// field. A stamp or a confirmation alone makes no op at all.
    #[test]
    fn the_rest_goes_as_its_own_op_and_bookkeeping_never_goes() {
        let a = rec("K1ABC", 1);
        let mut b = QsoRecord::clone(&a);
        b.prop_mode = Some("SAT".into());
        b.sat_name = Some("AO-91".into());
        b.dxcc = Some(291);
        b.country = Some("United States".into());
        b.extra.retain(|(k, _)| k != "CNTY");
        let got = ops(&[(Some(a.clone()), Some(Arc::new(b)))]);
        let id = a.id.unwrap();
        assert_eq!(
            got,
            [
                ShareOp::SetSatTag {
                    id,
                    sat_name: Some("AO-91".into())
                },
                ShareOp::SetDxcc {
                    id,
                    dxcc: Some(291),
                    country: Some("United States".into())
                },
                ShareOp::SetFields {
                    id,
                    fields: vec![FieldEdit {
                        tag: "CNTY".into(),
                        old: Some("IL,COOK".into()),
                        new: None
                    }]
                },
            ]
        );
        let mut stamped = QsoRecord::clone(&a);
        stamped.confirmed = true;
        stamped.award_confirmed = true;
        stamped.credit_granted = vec!["DXCC".into()];
        assert!(ops(&[(Some(a.clone()), Some(Arc::new(stamped)))]).is_empty());
    }
}
