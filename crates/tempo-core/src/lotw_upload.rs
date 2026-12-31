//! Pure helpers for LoTW upload via a TQSL shell-out — the offline, unit-testable
//! core (arg building, exit-code classification, binary-location candidates, and
//! stderr sanitization). The actual `std::process::Command` spawn lives in the
//! Tauri command layer (it can't run headless).
//!
//! Nexus never handles the LoTW certificate or any secret — TQSL owns all of that;
//! we pass only a non-secret Station Location name.

use std::path::PathBuf;

use crate::logbook::UploadOutcome;

/// Build the TQSL argv to SIGN + UPLOAD an ADIF file: `-d` (no date dialog), `-u`
/// (upload), `-x` (batch/exit), `-a compliant` (silently skip dupes/out-of-range),
/// then the input path. When `station_location` is `Some`, sign against that NAMED
/// Station Location (`-l <name>`); when `None`, OMIT `-l` so TQSL signs from the
/// location embedded in the ADIF (STATION_CALLSIGN/MY_GRIDSQUARE) — the traveler
/// workflow. Pure + testable; the caller prepends the resolved `tqsl` binary.
///
/// A Station Location name that starts with `-` is refused, never passed: TQSL's option parser
/// could read it as an option of its own rather than as the name after `-l`. The name comes from
/// Settings or from a station profile, both typed by the operator, so the refusal says where.
pub fn tqsl_args(station_location: Option<&str>, adif_path: &str) -> Result<Vec<String>, String> {
    let mut args = vec![
        "-d".into(),
        "-u".into(),
        "-x".into(),
        "-a".into(),
        "compliant".into(),
    ];
    if let Some(loc) = station_location {
        if loc.trim_start().starts_with('-') {
            return Err(format!(
                "The TQSL Station Location \"{loc}\" starts with \"-\", which TQSL would read as \
                 an option. Rename it in TQSL, then in Nexus (Settings ▸ Uploads and lookups ▸ Confirmations, \
                 or the station profile that names it)."
            ));
        }
        args.push("-l".into());
        args.push(loc.into());
    }
    args.push(adif_path.into());
    Ok(args)
}

/// Map a TQSL process exit code (+ its stderr) to an [`UploadOutcome`], or `None`
/// when the upload should leave state untouched for a clean retry (network error)
/// — and the caller must NOT stamp anything.
///
/// Every code has a defined result: `{0,9}`→Pending, `{8}`→Duplicate (all already
/// on file — a terminal "don't re-send", NOT a no-op), `5` with a cert/station-
/// location stderr marker→AuthFail else a bare `5`→Rejected, `{2,3,4,6,7,10}` and
/// `1` (cancelled) and any **unrecognized** code→Rejected (produced no confirmed
/// upload, so never Pending/Accepted; Rejected self-heals into the next batch),
/// `11` (network)→`None` (retry, no stamp).
pub fn classify_tqsl_exit(code: i32, stderr: &str) -> Option<UploadOutcome> {
    match code {
        0 => Some(UploadOutcome::Pending),
        // 9 = TQSL_EXIT_QSOS_SUPPRESSED: SOME records were dropped and the rest signed.
        // We invoke TQSL with `-x -a compliant`, which sets ignore_err = true, so a bad
        // record is skipped SILENTLY. TQSL does not tell us WHICH, and the caller stamps one
        // outcome across the whole batch — so calling this "Pending" (an is_sent state) marks
        // the dropped QSO as delivered, removes it from lotw_unsent_ids() forever, and it
        // is never retried despite never reaching LoTW. Losing a QSO permanently is far worse
        // than re-offering the accepted ones, which LoTW simply dedupes.
        9 => Some(UploadOutcome::Rejected),
        // 8 = TQSL_EXIT_NO_QSOS: normally "every record was already uploaded" (a true
        // Duplicate). But it is ALSO what we get when every record was rejected — e.g. an
        // whole batch of one unsupported mode. Only the stderr distinguishes them, and
        // guessing Duplicate would silently bury the entire batch.
        8 if stderr_has_rejections(stderr) => Some(UploadOutcome::Rejected),
        8 => Some(UploadOutcome::Duplicate),
        5 if stderr_is_auth(stderr) => Some(UploadOutcome::AuthFail),
        11 => None, // network — retryable, do not stamp
        _ => Some(UploadOutcome::Rejected),
    }
}

/// Modes no TQSL configuration knows yet, as the SUBMODE a contact goes out under. TQSL run with
/// `-a compliant` skips such a record silently and exits 9, which [`classify_tqsl_exit`] must
/// read as Rejected for the WHOLE batch (it cannot tell which record went); so a contact under
/// one of these is held back from the batch instead, left unsent, and the upload says so.
///
/// JTTY: WSJT-X's keyboard mode, written `MODE=MFSK SUBMODE=JTTY` as ADIF 3.1.8 registers it.
/// LoTW does not list the mode yet (TQSL's 11.8 configuration was checked). Take it out of this
/// list when LoTW lists JTTY; until then every JTTY contact, under either spelling it was read
/// in, is held back.
const TQSL_UNKNOWN_SUBMODES: [&str; 1] = ["JTTY"];

/// Whether TQSL would drop `r`: it goes out under a SUBMODE LoTW does not list
/// ([`TQSL_UNKNOWN_SUBMODES`]).
pub fn tqsl_drops(r: &crate::logbook::QsoRecord) -> bool {
    crate::logbook::adif_submode(&r.mode).is_some_and(|(_, sub)| {
        TQSL_UNKNOWN_SUBMODES
            .iter()
            .any(|u| sub.eq_ignore_ascii_case(u))
    })
}

/// What the connection log says when an upload holds back `n` contacts TQSL would drop
/// ([`tqsl_drops`]).
pub fn held_sentence(n: usize) -> String {
    if n == 1 {
        "1 JTTY contact was not sent: TQSL does not know the JTTY mode yet and would drop it, so \
         it was held back. It stays marked as not uploaded to LoTW."
            .to_string()
    } else {
        format!(
            "{n} JTTY contacts were not sent: TQSL does not know the JTTY mode yet and would drop \
             them, so they were held back. They stay marked as not uploaded to LoTW."
        )
    }
}

/// Did TQSL report dropping records, rather than finding them already uploaded? Distinguishes
/// "nothing to do" from "nothing survived validation" on exit 8, and is deliberately broad:
/// a false Rejected costs one harmless re-offer that LoTW dedupes, a false Duplicate loses
/// the QSO permanently.
fn stderr_has_rejections(stderr: &str) -> bool {
    let s = stderr.to_ascii_lowercase();
    s.contains("invalid")
        || s.contains("ignored")
        || s.contains("suppressed")
        || s.contains("rejected")
        || s.contains("could not be processed")
}

/// Does the TQSL stderr indicate a **Callsign Certificate** problem — none loaded, or one
/// TQSL will not sign with?
fn stderr_is_certificate(stderr: &str) -> bool {
    let s = stderr.to_ascii_lowercase();
    s.contains("no certificate")
        || s.contains("no certificates")
        || s.contains("certificate")
        || s.contains("callsign certificate")
}

/// Does it indicate a **Station Location** problem — the named location missing, or none
/// given at all?
fn stderr_is_station_location(stderr: &str) -> bool {
    stderr.to_ascii_lowercase().contains("station location")
}

/// Does the TQSL stderr indicate a credential / certificate / station-location
/// problem (→ AuthFail) rather than a generic error?
///
/// One predicate because the OUTCOME is the same for both. WHICH of the two it was is
/// [`tqsl_detail`]'s question, and it matters: the two have opposite fixes.
fn stderr_is_auth(stderr: &str) -> bool {
    stderr_is_certificate(stderr) || stderr_is_station_location(stderr)
}

/// Per-OS default locations to look for the `tqsl` binary, tried before a PATH
/// lookup and before a user-configured override. Pure (no fs touch here).
pub fn tqsl_candidate_paths() -> Vec<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let mut v = Vec::new();
        for env in ["ProgramFiles(x86)", "ProgramFiles"] {
            if let Ok(base) = std::env::var(env) {
                v.push(PathBuf::from(base).join("TrustedQSL").join("tqsl.exe"));
            }
        }
        v.push(PathBuf::from("tqsl.exe"));
        v
    }
    #[cfg(target_os = "macos")]
    {
        let mut v = vec![PathBuf::from(
            "/Applications/TrustedQSL/tqsl.app/Contents/MacOS/tqsl",
        )];
        if let Ok(home) = std::env::var("HOME") {
            v.push(
                PathBuf::from(home).join("Applications/TrustedQSL/tqsl.app/Contents/MacOS/tqsl"),
            );
        }
        v.push(PathBuf::from("tqsl"));
        v
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        vec![
            PathBuf::from("/usr/bin/tqsl"),
            PathBuf::from("/usr/local/bin/tqsl"),
            PathBuf::from("/opt/tqsl/bin/tqsl"),
            PathBuf::from("tqsl"),
        ]
    }
}

/// WHY a TQSL run ended as it did, for the per-QSO stamp — the CLASS, off the exit code.
///
/// ⛔ Deliberately not [`sanitize_detail`]'s output. That is TQSL's own words, this value is
/// written into `log.adi`, and `log.adi` is the file TQSL then SIGNS and uploads to ARRL —
/// so whatever a subprocess printed would go out under the operator's callsign certificate.
/// See [`crate::logbook::UploadDetail`]. TQSL's stderr still reaches the operator: it is the
/// upload report's `detail`, which is a toast.
///
/// Reading the stderr to CLASSIFY is fine and already happens — [`classify_tqsl_exit`] does
/// it for the cert/station-location and the record-rejection markers. This function reuses
/// that decision rather than re-reading the stderr; the one thing it asks the stderr itself
/// is WHICH of the two auth markers matched, because the outcome cannot carry it and the two
/// have completely different fixes.
pub fn tqsl_detail(code: i32, stderr: &str) -> Option<crate::logbook::UploadDetail> {
    use crate::logbook::UploadDetail as D;
    match classify_tqsl_exit(code, stderr)? {
        // Nothing went wrong that needs explaining beyond the outcome.
        UploadOutcome::Pending | UploadOutcome::Accepted | UploadOutcome::Duplicate => None,
        // ⛔ Not one class. A missing Callsign Certificate is requested from ARRL and loaded
        // into TQSL; a bad Station Location is created or renamed in TQSL (or corrected in
        // Settings). Telling an operator with a station-location typo to go and renew a
        // certificate is a wrong answer delivered confidently. This is not a guess: AuthFail
        // is only reachable through `stderr_is_auth`, so at least one of the two markers
        // matched — and when both did, the certificate wins, because TQSL cannot get as far
        // as choosing a location without one.
        UploadOutcome::AuthFail => Some(if stderr_is_certificate(stderr) {
            D::CallsignCertificate
        } else {
            D::StationLocation
        }),
        UploadOutcome::Rejected => match code {
            // 9 = some records signed, the rest silently dropped, and TQSL does not say
            // which — the one thing here the outcome alone cannot express.
            9 => Some(D::BatchPartlySigned),
            // 8 with rejection markers: nothing survived validation.
            8 => Some(D::RecordRefused),
            _ => Some(D::Unclassified),
        },
    }
}

/// Sanitize a TQSL stderr tail for the operator's TOAST: redact any absolute-path run
/// (Windows drive `X:\…` / UNC `\\…`, or a POSIX `/…`) to its last component, flatten
/// whitespace, and truncate. Avoids leaking the cert path, a custom tqsl path, or
/// the temp `.adi` path echoed on file errors. Returns `None` for empty input.
///
/// ⛔ **A screen, not a record.** This is a path redactor and knows nothing about
/// credentials; it was feeding the persisted `UploadStatus.detail` and that is what let a
/// service's reply reach `log.adi`. Its output may go to a toast or the connection log and
/// nowhere else — [`tqsl_detail`] is what the stamp takes.
pub fn sanitize_detail(stderr: &str) -> Option<String> {
    let flat = stderr.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.is_empty() {
        return None;
    }
    let redacted = flat
        .split(' ')
        .map(redact_token)
        .collect::<Vec<_>>()
        .join(" ");
    let out: String = redacted.chars().take(200).collect();
    Some(out)
}

/// If a whitespace-delimited token looks like an absolute path, reduce it to its
/// basename; otherwise return it unchanged.
fn redact_token(tok: &str) -> String {
    let looks_abs = tok.starts_with('/')
        || tok.starts_with("\\\\")
        || (tok.len() >= 3
            && tok.as_bytes()[1] == b':'
            && (tok.as_bytes()[2] == b'\\' || tok.as_bytes()[2] == b'/'));
    if !looks_abs {
        return tok.to_string();
    }
    tok.rsplit(['/', '\\'])
        .find(|s| !s.is_empty())
        .unwrap_or(tok)
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args_sign_and_upload() {
        let a = tqsl_args(Some("Home FT8"), "/tmp/x.adi").expect("a plain name");
        assert_eq!(
            a,
            vec![
                "-d",
                "-u",
                "-x",
                "-a",
                "compliant",
                "-l",
                "Home FT8",
                "/tmp/x.adi"
            ]
        );
    }

    #[test]
    fn args_omit_location_for_adif_signing() {
        // Traveler mode: no `-l`, so TQSL signs from the location embedded in the ADIF.
        let a = tqsl_args(None, "/tmp/x.adi").expect("no name");
        assert_eq!(a, vec!["-d", "-u", "-x", "-a", "compliant", "/tmp/x.adi"]);
        assert!(!a.iter().any(|s| s == "-l"), "no -l in ADIF-location mode");
    }

    /// A Station Location name TQSL could read as an option is refused, never put after `-l`.
    /// CONTROL: a dash inside the name is an ordinary name.
    #[test]
    fn args_refuse_a_station_location_that_reads_as_an_option() {
        for name in ["-x", "--help", " -Home"] {
            let refused = tqsl_args(Some(name), "/tmp/x.adi").expect_err("refused");
            assert!(
                refused.contains(name),
                "the refusal names {name:?}: {refused}"
            );
        }
        assert_eq!(
            tqsl_args(Some("Home-2"), "/tmp/x.adi").expect("a plain name")[6],
            "Home-2"
        );
    }

    #[test]
    fn exit_codes_map_exhaustively() {
        use UploadOutcome::*;
        assert_eq!(classify_tqsl_exit(0, ""), Some(Pending));
        // 9 was previously mapped to Pending ("partial = success"). That is the exact belief
        // that loses a QSO: TQSL runs with -x -a compliant, so a rejected record is skipped
        // SILENTLY and unidentified, and the caller stamps ONE outcome across the whole
        // batch. Pending is an is_sent() state, so the dropped QSO left lotw_unsent_ids()
        // permanently without ever reaching LoTW.
        assert_eq!(classify_tqsl_exit(9, ""), Some(Rejected));
        assert_eq!(classify_tqsl_exit(8, ""), Some(Duplicate)); // all dupes (terminal!)
                                                                // ...but exit 8 with rejection evidence is NOT "already uploaded" — it is "nothing
                                                                // survived validation", and calling it Duplicate would bury the entire batch.
        assert_eq!(
            classify_tqsl_exit(8, "Invalid MODE (TEMPOFAST)"),
            Some(Rejected)
        );
        assert_eq!(classify_tqsl_exit(8, "1 QSO ignored"), Some(Rejected));
        assert_eq!(classify_tqsl_exit(2, "rejected"), Some(Rejected));
        assert_eq!(classify_tqsl_exit(3, ""), Some(Rejected));
        assert_eq!(classify_tqsl_exit(4, ""), Some(Rejected));
        assert_eq!(classify_tqsl_exit(6, ""), Some(Rejected));
        assert_eq!(classify_tqsl_exit(7, ""), Some(Rejected));
        assert_eq!(classify_tqsl_exit(10, ""), Some(Rejected));
        assert_eq!(classify_tqsl_exit(1, ""), Some(Rejected)); // cancelled → Rejected (never Pending)
        assert_eq!(classify_tqsl_exit(99, ""), Some(Rejected)); // unknown → Rejected
        assert_eq!(classify_tqsl_exit(11, ""), None); // network → no stamp / retry
    }

    #[test]
    fn exit_5_discriminates_auth_vs_generic() {
        use UploadOutcome::*;
        assert_eq!(
            classify_tqsl_exit(5, "Error: No certificate for KD9TAW"),
            Some(AuthFail)
        );
        assert_eq!(
            classify_tqsl_exit(5, "Error: station location 'Home' not found"),
            Some(AuthFail)
        );
        assert_eq!(
            classify_tqsl_exit(5, "internal tqsllib error"),
            Some(Rejected)
        );
    }

    /// ⛔ TWO FAILURES WITH OPPOSITE FIXES MUST NOT ARRIVE AS ONE SENTENCE.
    ///
    /// Both reach the operator as `AuthFail` — the outcome is the same, and it is the one
    /// that suspends the automatic upload. The DETAIL is where they have to separate: a
    /// missing Callsign Certificate is requested from ARRL and loaded into TQSL, while a
    /// Station Location is created in TQSL or renamed in Settings. They collapsed into one
    /// `Credentials` class whose sentence sends the operator to Settings ▸ Connectors, which
    /// is the wrong place for both of them.
    #[test]
    fn a_tqsl_cert_failure_and_a_station_location_failure_are_different_classes() {
        use crate::logbook::UploadDetail as D;
        assert_eq!(
            tqsl_detail(5, "Error: No certificate for KD9TAW"),
            Some(D::CallsignCertificate)
        );
        assert_eq!(
            tqsl_detail(5, "Error: station location 'Home' not found"),
            Some(D::StationLocation)
        );
        // Both markers in one message: the certificate wins, because TQSL cannot get as far
        // as choosing a location without one.
        assert_eq!(
            tqsl_detail(5, "No certificate found; station location 'Home' unusable"),
            Some(D::CallsignCertificate)
        );
        // The controls. Without the first, a mapping that answered CallsignCertificate for
        // every auth failure would pass every assertion above; without the second, one that
        // answered it for every exit code would.
        assert_ne!(
            tqsl_detail(5, "Error: station location 'Home' not found"),
            tqsl_detail(5, "Error: No certificate for KD9TAW"),
            "control: the two answers must actually differ"
        );
        assert_eq!(
            tqsl_detail(5, "internal tqsllib error"),
            Some(D::Unclassified)
        );
        // …and the two sentences must actually name the two different fixes, or the split is
        // a token the operator never sees.
        assert!(D::CallsignCertificate
            .sentence()
            .contains("Callsign Certificate"));
        assert!(D::StationLocation.sentence().contains("Station Location"));
        assert_ne!(
            D::CallsignCertificate.sentence(),
            D::StationLocation.sentence()
        );
    }

    #[test]
    fn sanitize_redacts_paths_and_truncates() {
        let s = sanitize_detail("Unable to open C:\\Users\\alex\\tmp\\up.adi for reading").unwrap();
        assert!(!s.contains("Users"), "windows path redacted: {s}");
        assert!(s.contains("up.adi"));
        let p = sanitize_detail("cannot read /home/alex/.tqsl/cert.p12 now").unwrap();
        assert!(!p.contains("/home/alex"), "posix path redacted: {p}");
        assert!(p.contains("cert.p12"));
        assert_eq!(sanitize_detail("   ").map(|s| s.len()), None);
        let long = "x ".repeat(300);
        assert!(sanitize_detail(&long).unwrap().chars().count() <= 200);
    }

    /// TQSL does not know JTTY yet, so the upload holds every JTTY contact back rather than let
    /// TQSL lose it: one logged here, and one read under either spelling, all of which go out as
    /// `MODE=MFSK SUBMODE=JTTY`. Every mode TQSL knows goes, MFSK's other submodes among them.
    #[test]
    fn tqsl_drops_every_jtty_contact_and_nothing_else() {
        let row = |mode: &str| {
            crate::logbook::parse_adif(&format!(
                "<EOH><CALL:5>C56YK<QSO_DATE:8>20260701<TIME_ON:6>012345<BAND:3>20m{mode}<EOR>"
            ))
            .remove(0)
        };
        let mut own = row("<MODE:3>FT8");
        own.mode = "JTTY".into();
        assert!(tqsl_drops(&own), "a JTTY contact logged here");
        for held in [
            "<MODE:4>JTTY",
            "<MODE:4>jtty",
            "<MODE:4>MFSK<SUBMODE:4>JTTY",
            "<MODE:4>mfsk<SUBMODE:4>jtty",
        ] {
            assert!(tqsl_drops(&row(held)), "{held}");
        }
        for kept in [
            "<MODE:3>FT8",
            "<MODE:4>MFSK<SUBMODE:3>FT4",
            "<MODE:4>MFSK",
            "<MODE:4>RTTY",
            "<MODE:3>PSK<SUBMODE:5>PSK31",
            "<MODE:4>MFSK<SUBMODE:9>TEMPOFAST",
        ] {
            assert!(!tqsl_drops(&row(kept)), "{kept}");
        }
    }

    #[test]
    fn the_held_sentence_says_how_many_and_why() {
        assert_eq!(
            held_sentence(1),
            "1 JTTY contact was not sent: TQSL does not know the JTTY mode yet and would drop it, \
             so it was held back. It stays marked as not uploaded to LoTW."
        );
        assert_eq!(
            held_sentence(3),
            "3 JTTY contacts were not sent: TQSL does not know the JTTY mode yet and would drop \
             them, so they were held back. They stay marked as not uploaded to LoTW."
        );
    }

    #[test]
    fn candidate_paths_nonempty_and_end_with_tqsl() {
        let v = tqsl_candidate_paths();
        assert!(!v.is_empty());
        assert!(v
            .iter()
            .all(|p| p.to_string_lossy().to_lowercase().contains("tqsl")));
    }
}
