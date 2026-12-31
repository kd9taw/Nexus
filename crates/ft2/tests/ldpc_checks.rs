//! Every parity check of the LDPC(174,91) code pushes the right way in the error correction FT2 uses.
//!
//! A soft bit above zero means "this bit is 1", so what a check over an ODD number of bits tells one
//! of them has the opposite sign of what an even one does. 24 of the 83 checks have 7 bits. FT2 had a
//! decoder that treated both alike; a single wrong check would hardly show in a decode test, so each
//! check is tried on its own here: bits are erased (soft value 0) so that the word can be completed
//! through that check and in no other way.

use std::collections::BTreeSet;

const N: usize = 174;

extern "C" {
    /// `lib/ft8/decode174_91.f90`, the error correction `ft2_triggered_decode` calls.
    #[allow(clippy::too_many_arguments)]
    fn decode174_91_(
        llr: *const f32,
        keff: *const i32,
        maxosd: *const i32,
        norder: *const i32,
        apmask: *const i8,
        message91: *mut i8,
        cw: *mut i8,
        ntype: *mut i32,
        nharderror: *mut i32,
        dmin: *mut f32,
    );
}

/// The bits of each check, counted from 0, from the decoder's own table (`Nm`: 7 a check, 0 = none).
fn checks() -> Vec<Vec<usize>> {
    let table = include_str!("../../../libtempo/vendor/wsjtx/lib/ft8/ldpc_174_91_c_parity.f90");
    let nm = &table[table.find("data Nm/").expect("Nm") + 8..table.find("data nrw/").expect("nrw")];
    let bits: Vec<usize> = nm
        .split(|c: char| !c.is_ascii_digit())
        .filter_map(|n| n.parse().ok())
        .collect();
    let checks: Vec<Vec<usize>> = bits
        .chunks(7)
        .map(|c| c.iter().filter(|&&b| b > 0).map(|b| b - 1).collect())
        .collect();
    assert_eq!(checks.len(), 83);
    checks
}

/// The checks that have exactly one erased bit, and so can fill it in.
fn ready(checks: &[Vec<usize>], erased: &BTreeSet<usize>) -> Vec<usize> {
    (0..checks.len())
        .filter(|&k| checks[k].iter().filter(|b| erased.contains(b)).count() == 1)
        .collect()
}

/// At most 25 erased bits that check `j` alone can begin to fill in and that all get filled in then,
/// or `None` if this try finds none. From one bit of check `j`, every other check with a single
/// erased bit gets a second one, the one that leaves the fewest such checks.
fn word_that_needs(
    checks: &[Vec<usize>],
    j: usize,
    below: &mut impl FnMut(usize) -> usize,
) -> Option<BTreeSet<usize>> {
    let mut erased = BTreeSet::from([checks[j][below(checks[j].len())]]);
    while let Some(k) = ready(checks, &erased).into_iter().find(|&k| k != j) {
        let second = checks[k]
            .iter()
            .filter(|b| !checks[j].contains(b) && !erased.contains(b))
            .min_by_key(|&&b| {
                let mut more = erased.clone();
                more.insert(b);
                (ready(checks, &more).len(), below(1000))
            });
        erased.insert(*second?);
        if erased.len() > 25 {
            return None;
        }
    }
    let mut left = erased.clone();
    while let Some(&k) = ready(checks, &left).first() {
        left.retain(|b| !checks[k].contains(b));
    }
    left.is_empty().then_some(erased)
}

/// A sent word: FT2's own tones, back through its Gray map, sync symbols left out.
fn sent_word(msg: &str) -> Vec<i8> {
    let tones = ft2::encode(msg).expect("packs");
    let data = tones[4..33]
        .iter()
        .chain(&tones[37..66])
        .chain(&tones[70..99]);
    let word: Vec<i8> = data
        .flat_map(|&t| [[0, 0], [0, 1], [1, 1], [1, 0]][t as usize])
        .collect();
    assert_eq!(word.len(), N);
    word
}

#[test]
fn every_check_completes_a_word_that_needs_it() {
    let checks = checks();
    let word = sent_word("K1ABC KD9TAW R-07");
    for (j, check) in checks.iter().enumerate() {
        let sum: i32 = check.iter().map(|&b| i32::from(word[b])).sum();
        assert_eq!(sum % 2, 0, "premise: check {j} holds in a sent word");
    }
    assert_eq!(checks.iter().filter(|c| c.len() % 2 == 1).count(), 24);

    let mut seed = 1u64;
    let mut below = |n: usize| {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) as usize % n
    };
    let mut wrong = Vec::new();
    for j in 0..checks.len() {
        let erased = (0..1_000)
            .find_map(|_| word_that_needs(&checks, j, &mut below))
            .unwrap_or_else(|| panic!("no word that needs check {j}"));
        let llr: Vec<f32> = (0..N)
            .map(|b| match (erased.contains(&b), word[b]) {
                (true, _) => 0.0,
                (_, 1) => 4.0,
                _ => -4.0,
            })
            .collect();
        let (mut message, mut cw) = ([0i8; 91], [0i8; N]);
        let (mut ntype, mut nharderror, mut dmin) = (0, -1, 0.0);
        {
            let _modem = tempo_fast_sys::modem_lock();
            // SAFETY: arrays of the sizes the routine declares, under the lock every caller holds.
            unsafe {
                decode174_91_(
                    llr.as_ptr(),
                    &91,
                    &-1,
                    &3,
                    [0i8; N].as_ptr(),
                    message.as_mut_ptr(),
                    cw.as_mut_ptr(),
                    &mut ntype,
                    &mut nharderror,
                    &mut dmin,
                );
            }
        }
        if nharderror < 0 || cw[..] != word[..] {
            wrong.push((j, checks[j].len(), erased.len()));
        }
    }
    assert!(
        wrong.is_empty(),
        "checks (number, bits, erased) that did not complete the word: {wrong:?}"
    );
}
