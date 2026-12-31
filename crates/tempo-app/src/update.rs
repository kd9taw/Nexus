//! Self-update version check — the PURE parse/compare of the release-version feeds.
//!
//! Two sources, tried in order by the shell: our own update endpoint
//! (`hamradiotools.io/nexus/version.json`, a schema-1 doc with a direct `"latest"` field —
//! parsed by [`parse_latest_from_endpoint`]), and, as a fallback, SourceForge's
//! `best_release.json` (the filename-parsing path in [`parse_latest_version`]). The own endpoint
//! is authoritative and GitHub-first; SF is the safety net so a site outage can't disable the check.
//!
//! The HTTP fetch (IO) lives in the Tauri shell; this module stays pure and unit-tested so the
//! version logic is verifiable without a network — and without building `src-tauri`, which the
//! dev environment can't compile. Phase 1 only tells the operator a newer build exists and opens
//! the download page; it never downloads or runs anything.

/// Parse the latest version from the Nexus update endpoint's `version.json` (schema 1): a top-level
/// `"latest": "X.Y.Z"`. Tolerates a leading `v`. Returns `None` if the JSON is unparseable or
/// `latest` isn't a recognizable version triple — the caller then falls back to the SF feed, never
/// a phantom update.
pub fn parse_latest_from_endpoint(json_body: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(json_body).ok()?;
    let latest = v["latest"].as_str()?.trim().trim_start_matches('v');
    parse_triple(latest).map(|_| latest.to_string())
}

/// The version the notice offers from the endpoint's `version.json`: `latest`, or with `betas` (the
/// operator's "Receive beta updates") the higher of `latest` and `beta.version`, so a stable release
/// still wins over its own betas. A beta counts only when it has a release page to open
/// ([`beta_release_page`]); without a usable one the answer is `latest`, as with `betas` off. `None`
/// exactly when [`parse_latest_from_endpoint`] says so.
pub fn newest_from_endpoint(json_body: &str, betas: bool) -> Option<String> {
    let latest = parse_latest_from_endpoint(json_body)?;
    if !betas {
        return Some(latest);
    }
    let feed: serde_json::Value = serde_json::from_str(json_body).ok()?;
    let beta = feed["beta"]["version"]
        .as_str()
        .map(|b| b.trim().trim_start_matches('v').to_string())
        .filter(|b| beta_release_page(b).is_some() && version_is_newer(b, &latest));
    Some(beta.unwrap_or(latest))
}

/// The GitHub release page of a beta: built from its version, never taken from a feed, so nothing
/// but our own release pages can be opened. `None` for a stable version and for anything that is not
/// a version in plain letters, digits, dots and hyphens.
pub fn beta_release_page(version: &str) -> Option<String> {
    let version = version.trim_start_matches('v');
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '.' || c == '-';
    let is_beta = matches!(parse_version(version), Some((_, _, _, 0, _)));
    (is_beta && version.chars().all(plain))
        .then(|| format!("https://github.com/kd9taw/Nexus/releases/tag/v{version}"))
}

/// Parse the latest Windows release version from a SourceForge `best_release.json` body.
/// Reads `platform_releases.windows.filename`, falling back to `release.filename`, and pulls the
/// `Nexus_X.Y.Z` version out of it (e.g. `/v0.4.1/Nexus_0.4.1_x64-setup.exe` → `"0.4.1"`).
/// Returns `None` if the JSON is unparseable or carries no recognizable Nexus installer name —
/// callers then treat it as "no update info", never a phantom update.
pub fn parse_latest_version(json_body: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(json_body).ok()?;
    let filename = v["platform_releases"]["windows"]["filename"]
        .as_str()
        .or_else(|| v["release"]["filename"].as_str())?;
    version_from_filename(filename)
}

/// Extract `"0.3.0"` from a filename containing `Nexus_0.3.0_…`. `None` if absent/malformed.
fn version_from_filename(filename: &str) -> Option<String> {
    // Try EVERY "Nexus_" occurrence (a parent dir could also carry the token) and take the first
    // that yields a real version.
    filename.split("Nexus_").skip(1).find_map(|after| {
        // Leading run of digits and dots (stops at the '_' before "x64", the '-' before "beta", …).
        let ver: String = after
            .chars()
            .take_while(|c| *c == '.' || c.is_ascii_digit())
            .collect();
        // "Nexus_0.4.1.exe" (no "_x64" separator) leaves a trailing dot — trim before parsing.
        let ver = ver.trim_matches('.');
        parse_triple(ver).map(|_| ver.to_string())
    })
}

/// `"1.2.3"` → `(1, 2, 3)`. Accepts 1–3 dotted numeric parts (missing parts are 0); rejects
/// empty, non-numeric, or 4+-part strings so a junk capture never compares as a real version.
fn parse_triple(v: &str) -> Option<(u32, u32, u32)> {
    if v.is_empty() {
        return None;
    }
    let mut it = v.split('.');
    let a = it.next()?.parse().ok()?;
    let b = it.next().unwrap_or("0").parse().ok()?;
    let c = it.next().unwrap_or("0").parse().ok()?;
    if it.next().is_some() {
        return None; // more than 3 parts — not a version we recognize
    }
    Some((a, b, c))
}

/// A comparable version: the numeric triple, then RELEASE-BEATS-PRERELEASE, then the
/// prerelease tag itself so `-test2` follows `-test1`.
///
/// ⚠️ WHY THE PRERELEASE ARM EXISTS AT ALL. Tester builds take a suffix (`1.7.1-test1`) rather
/// than eating a public patch number, so a tester is never left holding a version whose number
/// a later public build reuses with different contents. Without this arm the rule backfired:
/// `parse_triple` rejected the suffixed string, and an unparseable CURRENT version makes
/// `version_is_newer` answer false for every candidate — the tester would be offered nothing,
/// ever. A rule the comparator cannot read is not a rule.
///
/// This is semver's precedence for the shapes we ship, not a semver implementation: build
/// metadata (`+sha`) is not handled because nothing here produces it. The prerelease tag is
/// compared identifier by identifier ([`PreId`]), so `-beta.10` follows `-beta.9`; compared as
/// one string it sorted below it, and a `-beta.9` tester was never offered a later beta.
fn parse_version(v: &str) -> Option<(u32, u32, u32, u8, Vec<PreId>)> {
    let (core, pre) = match v.split_once('-') {
        Some((core, pre)) if !pre.is_empty() => (core, Some(pre)),
        Some(_) => return None, // "1.7.1-" — a truncated tag, not a version
        None => (v, None),
    };
    let (a, b, c) = parse_triple(core)?;
    // 0 sorts a prerelease BELOW the release of the same number; 1 is the release itself.
    Some(match pre {
        Some(tag) => (
            a,
            b,
            c,
            0,
            tag.split('.').map(PreId::parse).collect::<Option<_>>()?,
        ),
        None => (a, b, c, 1, Vec::new()),
    })
}

/// One dot-separated prerelease identifier, in semver's order: a numeric identifier compares as
/// a number and sorts below every alphanumeric one, an alphanumeric one compares as text. The
/// derived order of the variants and of a `Vec` of them is exactly that, and a longer set sorts
/// above a shorter set it starts with (`alpha.1` > `alpha`).
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
enum PreId {
    Num(u64),
    Alpha(String),
}

impl PreId {
    /// `None` for an empty identifier (`beta..1`, `beta.`): a malformed tag, not a version.
    fn parse(id: &str) -> Option<PreId> {
        if id.is_empty() {
            None
        } else if id.bytes().all(|b| b.is_ascii_digit()) {
            id.parse().ok().map(PreId::Num)
        } else {
            Some(PreId::Alpha(id.to_string()))
        }
    }
}

/// True only when `latest` is a strictly newer version than `current`, compared NUMERICALLY
/// (so 0.10.0 > 0.9.0, which a lexical string compare gets wrong). Either side being unparseable
/// yields false — never nag the operator over a version string we don't understand.
pub fn version_is_newer(latest: &str, current: &str) -> bool {
    match (parse_version(latest), parse_version(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

/// Resolve the BETA channel's update target from a GitHub `/releases` API response.
///
/// The beta channel is "the newest build, pre-releases included" — and GitHub offers no
/// "latest pre-release" download redirect, so an opted-in app lists releases and picks the
/// target itself. That pick is made HERE, purely, so it is unit-tested without a network.
///
/// Returns `(version, manifest_url)` of the highest-versioned NON-DRAFT release that carries a
/// `latest.json` updater manifest asset: `version` from its `tag_name` (leading `v` trimmed),
/// `manifest_url` the asset's `browser_download_url`, which the caller hands to the Tauri
/// updater's `endpoints()`. Chosen by highest VERSION (not newest-published) for two reasons —
/// a re-cut of an older tag can never shove a lower build at a tester, and the eventual stable
/// release, which outranks every `-beta.N` of the same number, supersedes the betas on its own.
/// A draft, a release without a manifest asset, or unparseable JSON never wins; `None` means
/// "nothing to offer", never a downgrade. Pre-releases are deliberately NOT filtered out — being
/// on the leading edge is the whole point of the channel.
pub fn newest_release_manifest(releases_json: &str) -> Option<(String, String)> {
    let value = serde_json::from_str::<serde_json::Value>(releases_json).ok()?;
    let arr = value.as_array()?;
    let mut best: Option<(String, String)> = None; // (version, manifest_url)
    for rel in arr {
        if rel["draft"].as_bool().unwrap_or(false) {
            continue; // a draft is not published — never a channel target
        }
        let tag = rel["tag_name"]
            .as_str()
            .unwrap_or("")
            .trim_start_matches('v');
        if parse_version(tag).is_none() {
            continue; // not a version we recognize
        }
        let manifest = rel["assets"].as_array().and_then(|assets| {
            assets.iter().find_map(|a| {
                if a["name"].as_str() == Some("latest.json") {
                    a["browser_download_url"].as_str()
                } else {
                    None
                }
            })
        });
        let Some(url) = manifest else {
            continue; // no updater manifest ⇒ not installable via the updater; skip it
        };
        // Keep the highest VERSION seen — comparison reuses the tested prerelease-aware ordering.
        let wins = best
            .as_ref()
            .is_none_or(|(bv, _)| version_is_newer(tag, bv));
        if wins {
            best = Some((tag.to_string(), url.to_string()));
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    // Shape mirrors the live SF response: `release` + per-platform entries, mac/linux null.
    const SAMPLE: &str = r#"{
        "release": {"filename": "/v0.3.0-beta/Nexus_0.3.0_x64-setup.exe"},
        "platform_releases": {
            "windows": {"filename": "/v0.4.1/Nexus_0.4.1_x64-setup.exe"},
            "mac": null,
            "linux": null
        }
    }"#;

    // A TESTER BUILD MUST STILL BE OFFERED THE PUBLIC RELEASE THAT SUPERSEDES IT.
    //
    // The versioning rule says tester builds take a prerelease suffix (1.7.1-test1) rather
    // than eating a public patch number, precisely so the holder is never stranded on a
    // version that shares a number with different content. But `parse_triple` split on '.'
    // and parsed each part as a u32, so "1.7.1-test1" failed on its third part, and an
    // unparseable CURRENT version makes `version_is_newer` false for EVERYTHING — the tester
    // would never be offered another build again. The rule and the comparator disagreed, and
    // the comparator wins on the operator's machine.
    #[test]
    fn a_prerelease_is_older_than_its_release_and_newer_than_the_patch_below() {
        assert!(
            version_is_newer("1.7.1", "1.7.1-test1"),
            "the public release supersedes it"
        );
        assert!(version_is_newer("1.7.2", "1.7.1-test1"));
        assert!(version_is_newer("1.8.0", "1.7.1-test1"));
        assert!(
            !version_is_newer("1.7.0", "1.7.1-test1"),
            "an older public build is not an update"
        );
        assert!(
            !version_is_newer("1.7.1-test1", "1.7.1"),
            "a tester build never supersedes a release"
        );
        // Successive tester builds on the same machine.
        assert!(version_is_newer("1.7.1-test2", "1.7.1-test1"));
        assert!(!version_is_newer("1.7.1-test1", "1.7.1-test2"));
        // Control: the ordinary cases still hold, including the numeric one this exists for.
        assert!(version_is_newer("0.10.0", "0.9.0"));
        assert!(!version_is_newer("1.7.0", "1.7.0"));
        assert!(!version_is_newer("garbage", "1.7.0"));
    }

    // PRERELEASE TAGS ORDER BY SEMVER IDENTIFIERS, NOT AS ONE STRING.
    //
    // Betas are numbered `-beta.N`. Compared as a plain string, "beta.10" sorts BELOW "beta.9"
    // ('1' < '9'), so a beta.9 tester would never be offered beta.10 or anything after it until
    // the stable release. Dot-separated identifiers compare one by one: numeric ones as numbers,
    // alphanumeric ones lexically, numeric below alphanumeric, and a longer set above a shorter
    // set it starts with.
    #[test]
    fn prerelease_identifiers_compare_the_semver_way() {
        assert!(
            version_is_newer("1.25.0-beta.10", "1.25.0-beta.9"),
            "beta.10 follows beta.9"
        );
        assert!(!version_is_newer("1.25.0-beta.9", "1.25.0-beta.10"));
        assert!(version_is_newer("1.25.0-beta.2", "1.25.0-beta.1"));
        assert!(!version_is_newer("1.25.0-beta.2", "1.25.0-beta.2"));
        assert!(
            version_is_newer("1.25.0", "1.25.0-beta.10"),
            "the release supersedes every beta"
        );
        assert!(!version_is_newer("1.25.0-beta.10", "1.25.0"));
        assert!(version_is_newer("1.25.1-beta.1", "1.25.0"));
        assert!(!version_is_newer("1.25.0", "1.25.1-beta.1"));
        // The rest of semver's prerelease precedence.
        assert!(
            version_is_newer("1.0.0-alpha.1", "1.0.0-alpha"),
            "longer set wins"
        );
        assert!(
            version_is_newer("1.0.0-alpha.beta", "1.0.0-alpha.1"),
            "alpha above numeric"
        );
        assert!(version_is_newer("1.0.0-beta", "1.0.0-alpha.beta"));
        assert!(version_is_newer("1.0.0-rc.1", "1.0.0-beta.11"));
        // An empty identifier ("beta..1", "beta.") is malformed, never a version.
        assert!(!version_is_newer("1.25.0-beta..1", "1.24.0"));
        assert!(!version_is_newer("1.25.0-beta.", "1.24.0"));
    }

    #[test]
    fn beta_channel_picks_beta_10_over_beta_9() {
        let body = format!(
            "[{},{}]",
            release(
                "v1.25.0-beta.9",
                false,
                true,
                Some("https://x/beta9/latest.json")
            ),
            release(
                "v1.25.0-beta.10",
                false,
                true,
                Some("https://x/beta10/latest.json")
            ),
        );
        assert_eq!(
            newest_release_manifest(&body),
            Some((
                "1.25.0-beta.10".to_string(),
                "https://x/beta10/latest.json".to_string()
            ))
        );
    }

    #[test]
    fn parses_the_windows_installer_version() {
        assert_eq!(parse_latest_version(SAMPLE), Some("0.4.1".to_string()));
    }

    #[test]
    fn falls_back_to_release_filename_when_windows_is_null() {
        let j = r#"{"release":{"filename":"Nexus_0.3.0_x64-setup.exe"},
                    "platform_releases":{"windows":null,"mac":null,"linux":null}}"#;
        assert_eq!(parse_latest_version(j), Some("0.3.0".to_string()));
    }

    #[test]
    fn version_from_filename_survives_odd_names() {
        assert_eq!(
            version_from_filename("Nexus_0.4.1.exe"),
            Some("0.4.1".into())
        ); // trailing dot
        assert_eq!(
            version_from_filename("/Nexus_Setup/Nexus_0.4.1_x64-setup.exe"),
            Some("0.4.1".into()) // parent dir also has "Nexus_"
        );
        assert_eq!(
            version_from_filename("/v0.4.1-beta/Nexus_0.4.1_x64-setup.exe"),
            Some("0.4.1".into())
        );
        assert_eq!(version_from_filename("readme.txt"), None);
        assert_eq!(version_from_filename("Nexus_setup.exe"), None); // "Nexus_" but no version
    }

    #[test]
    fn none_on_garbage_or_a_non_nexus_filename() {
        assert_eq!(parse_latest_version("not json"), None);
        assert_eq!(
            parse_latest_version(r#"{"release":{"filename":"readme.txt"}}"#),
            None
        );
        assert_eq!(parse_latest_version("{}"), None);
    }

    // The live endpoint shape (schema 1): a direct `latest`, plus downloads/mirrors we ignore here.
    const ENDPOINT_SAMPLE: &str = r#"{
        "schema": 1,
        "latest": "0.11.1",
        "downloads": {"windows": {"url": "…"}, "linuxAppimage": {"url": "…"}},
        "mirrors": {"github": "…", "sourceforge": "…"}
    }"#;

    #[test]
    fn parses_latest_from_endpoint_json() {
        assert_eq!(
            parse_latest_from_endpoint(ENDPOINT_SAMPLE),
            Some("0.11.1".to_string())
        );
        // tolerate a leading "v"
        assert_eq!(
            parse_latest_from_endpoint(r#"{"latest":"v0.12.0"}"#),
            Some("0.12.0".to_string())
        );
    }

    #[test]
    fn endpoint_none_on_missing_or_bad_latest() {
        assert_eq!(parse_latest_from_endpoint("not json"), None);
        assert_eq!(parse_latest_from_endpoint(r#"{"schema":1}"#), None); // no `latest`
        assert_eq!(parse_latest_from_endpoint(r#"{"latest":"soon"}"#), None); // not a version
        assert_eq!(parse_latest_from_endpoint(r#"{"latest":123}"#), None); // wrong type
    }

    /// The endpoint's shape with a beta beside `latest`, as publish.yml writes it.
    fn feed(latest: &str, beta: &str) -> String {
        format!(
            r#"{{"schema":1,"latest":"{latest}","beta":{{"version":"{beta}",
                "notesUrl":"https://elsewhere.example/v{beta}","downloads":{{}}}}}}"#
        )
    }

    /// #831: with the beta channel on, the notice offers the higher of the two.
    #[test]
    fn with_betas_on_the_endpoint_offers_the_higher_of_stable_and_beta() {
        for (latest, beta, offered) in [
            ("1.26.4", "1.27.0-beta.2", "1.27.0-beta.2"),
            ("1.26.4", "v1.27.0-beta.10", "1.27.0-beta.10"),
            ("1.27.0", "1.27.0-beta.2", "1.27.0"), // the release wins over its own betas
            ("1.27.1", "1.27.0-beta.2", "1.27.1"),
        ] {
            assert_eq!(
                newest_from_endpoint(&feed(latest, beta), true).as_deref(),
                Some(offered),
                "latest {latest}, beta {beta}"
            );
        }
    }

    #[test]
    fn with_betas_off_the_endpoint_offers_the_stable_release_only() {
        assert_eq!(
            newest_from_endpoint(&feed("1.26.4", "1.27.0-beta.2"), false).as_deref(),
            Some("1.26.4")
        );
    }

    /// No beta, or one that cannot be used, is the stable answer and never an error; no readable
    /// `latest` is still `None`, which sends the check to its fallback feed.
    #[test]
    fn a_missing_or_broken_beta_leaves_the_stable_answer() {
        for beta in [
            "null",
            "{}",
            r#""1.27.0-beta.2""#,
            r#"{"version":12}"#,
            r#"{"version":"soon"}"#,
            r#"{"version":"1.27.0"}"#, // not a beta: its page would not be a beta's
            r#"{"version":"1.27.0-beta.2/../../x"}"#,
        ] {
            let body = format!(r#"{{"latest":"1.26.4","beta":{beta}}}"#);
            assert_eq!(
                newest_from_endpoint(&body, true).as_deref(),
                Some("1.26.4"),
                "{beta}"
            );
        }
        assert_eq!(
            newest_from_endpoint(ENDPOINT_SAMPLE, true).as_deref(),
            Some("0.11.1")
        );
        assert_eq!(
            newest_from_endpoint(r#"{"beta":{"version":"1.27.0-beta.2"}}"#, true),
            None
        );
        assert_eq!(newest_from_endpoint("not json", true), None);
    }

    #[test]
    fn a_beta_opens_its_own_release_page_and_nothing_else_does() {
        for version in ["1.27.0-beta.2", "v1.27.0-beta.2"] {
            assert_eq!(
                beta_release_page(version).as_deref(),
                Some("https://github.com/kd9taw/Nexus/releases/tag/v1.27.0-beta.2")
            );
        }
        for not_a_beta in [
            "1.27.0",
            "",
            "soon",
            "1.27.0-",
            "1.27.0-beta..2",
            "1.27.0-beta.2/../../../other",
            "1.27.0-beta.2?x=1",
            "1.27.0-beta.2#x",
            "1.27.0-beta 2",
            "https://elsewhere.example/v1.27.0-beta.2",
        ] {
            assert_eq!(beta_release_page(not_a_beta), None, "{not_a_beta}");
        }
    }

    #[test]
    fn newer_is_numeric_not_lexical() {
        assert!(version_is_newer("0.4.0", "0.3.0"));
        assert!(version_is_newer("0.10.0", "0.9.0")); // lexical would wrongly say 0.10 < 0.9
        assert!(version_is_newer("1.0.0", "0.9.9"));
        assert!(!version_is_newer("0.3.0", "0.3.0")); // equal is not newer
        assert!(!version_is_newer("0.2.9", "0.3.0"));
        assert!(!version_is_newer("garbage", "0.3.0")); // never nag on an unparseable version
        assert!(!version_is_newer("0.4.0", "junk"));
    }

    // A GitHub /releases response: newest-published first (as the API returns it), but the
    // resolver picks by VERSION, not array order. Mixes drafts, a manifest-less release, and a
    // prerelease so one fixture exercises every skip rule.
    fn release(tag: &str, draft: bool, prerelease: bool, manifest: Option<&str>) -> String {
        let assets = match manifest {
            Some(u) => format!(
                r#"[{{"name":"latest.json","browser_download_url":"{u}"}},
                                   {{"name":"Nexus_x64-setup.exe","browser_download_url":"x"}}]"#
            ),
            None => r#"[{"name":"Nexus_amd64.deb","browser_download_url":"x"}]"#.to_string(),
        };
        format!(
            r#"{{"tag_name":"{tag}","draft":{draft},"prerelease":{prerelease},"assets":{assets}}}"#
        )
    }

    #[test]
    fn beta_channel_picks_the_highest_versioned_release_with_a_manifest() {
        // Newest published (array-first) is a DRAFT beta.3 — must be ignored; the highest
        // PUBLISHED build is beta.2, and its manifest URL is the one returned.
        let body = format!(
            "[{},{},{}]",
            release(
                "v1.10.3-beta.3",
                true,
                true,
                Some("https://x/beta3/latest.json")
            ),
            release(
                "v1.10.3-beta.2",
                false,
                true,
                Some("https://x/beta2/latest.json")
            ),
            release(
                "v1.10.2",
                false,
                false,
                Some("https://x/stable/latest.json")
            ),
        );
        assert_eq!(
            newest_release_manifest(&body),
            Some((
                "1.10.3-beta.2".to_string(),
                "https://x/beta2/latest.json".to_string()
            ))
        );
    }

    #[test]
    fn beta_channel_lets_a_stable_release_supersede_the_betas() {
        // Once the final 1.10.3 ships, it outranks every 1.10.3-beta.N and becomes the target.
        let body = format!(
            "[{},{}]",
            release("v1.10.3", false, false, Some("https://x/final/latest.json")),
            release(
                "v1.10.3-beta.9",
                false,
                true,
                Some("https://x/beta9/latest.json")
            ),
        );
        assert_eq!(
            newest_release_manifest(&body),
            Some((
                "1.10.3".to_string(),
                "https://x/final/latest.json".to_string()
            ))
        );
    }

    #[test]
    fn beta_channel_skips_a_higher_release_that_carries_no_manifest() {
        // A .deb-only (or manual) release with no latest.json is not installable via the
        // updater — the resolver falls back to the highest build that IS installable, never
        // stalling the channel on an un-updatable top release.
        let body = format!(
            "[{},{}]",
            release("v1.10.4-beta.1", false, true, None),
            release(
                "v1.10.3-beta.2",
                false,
                true,
                Some("https://x/beta2/latest.json")
            ),
        );
        assert_eq!(
            newest_release_manifest(&body),
            Some((
                "1.10.3-beta.2".to_string(),
                "https://x/beta2/latest.json".to_string()
            ))
        );
    }

    #[test]
    fn beta_channel_none_on_empty_or_garbage() {
        assert_eq!(newest_release_manifest("[]"), None);
        assert_eq!(newest_release_manifest("not json"), None);
        assert_eq!(newest_release_manifest(r#"{"not":"an array"}"#), None);
        // A lone draft: nothing published ⇒ nothing to offer.
        let only_draft = format!(
            "[{}]",
            release("v9.9.9-beta.1", true, true, Some("https://x/latest.json"))
        );
        assert_eq!(newest_release_manifest(&only_draft), None);
        // Published but manifest-less ⇒ nothing installable.
        let no_manifest = format!("[{}]", release("v1.2.3", false, false, None));
        assert_eq!(newest_release_manifest(&no_manifest), None);
    }
}
