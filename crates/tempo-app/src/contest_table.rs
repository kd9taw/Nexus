//! ⭐ **THE CONTESTS THE PICKER OFFERS, AS THE SCREEN READS THEM** — one row per contest the
//! loaded rules table carries, with everything a screen used to know about a contest by its id:
//! the sponsor's names and badge, where its log goes, its off-time rule, whether club sync can
//! run it, whether its exchange sends the station's power, and the build it needs.
//!
//! The rules file is the source ([`tempo_core::fd_rules::ContestMeta`]); the club-sync and power
//! answers are read off each ruleset by the same functions the engine uses
//! ([`crate::fdevent::club_refusal`], [`FdRuleset::sent_settings`]). So a contest that arrives as
//! a rules-file row in the existing vocabulary reaches the picker, the setup, the Contest screen and
//! every sentence that names it with no code change — the hand-written lists the UI kept
//! (`CONTESTS`, `CLUB_SYNC_REFUSED`, `CONTESTS_SENDING_POWER`, the off-time table, the county
//! lists) are gone, and nothing here can drift from the engine because nothing here is a copy.
//!
//! ⚠️ **Display and setup only.** Nothing here chooses an FT8/FT4 message set (code, by contest
//! id: `fieldday.rs` `of_contest`), an exchange or a score.

use std::collections::BTreeMap;
use tempo_core::fd_rules::{self, FdRuleset};

/// One contest as the picker lists it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContestEntry {
    /// The rules-file id (`settings.fd_event`).
    pub id: String,
    /// The sponsor's own name, never translated; the id when the file names none.
    pub name: String,
    /// The short form; the name when the file names none.
    pub short: String,
    /// The rail badge's form; the short form when the file names none.
    pub badge: String,
    pub sponsor: String,
    pub group: String,
    pub modes: Vec<String>,
    pub rules_url: String,
    /// Where the sponsor takes the log (a page or an address), or `""`.
    pub submit: String,
    /// The shortest break the sponsor's rules count as off time, in minutes; `None` = the rules
    /// name none.
    pub min_off_minutes: Option<u32>,
    /// The build this contest needs when the running one is older (`"1.27.0"`): the picker greys
    /// the row and the engine will not start it.
    pub needs_build: Option<String>,
    /// Why club sync cannot run it ([`crate::fdevent::ClubRefusal::code`]), or `None`.
    pub club_refusal: Option<String>,
    /// Its sent exchange reads the station's power (`contest_power`): Settings shows Power sent.
    pub sends_power: bool,
}

/// One contest's row, against the build `running`.
pub fn entry(rs: &FdRuleset, running: &str) -> ContestEntry {
    let m = &rs.meta;
    let or = |v: &str, fallback: &str| {
        if v.is_empty() {
            fallback.to_string()
        } else {
            v.to_string()
        }
    };
    let name = or(m.name, rs.event);
    let short = or(m.short, &name);
    let badge = or(m.badge, &short);
    ContestEntry {
        id: rs.event.to_string(),
        name,
        short,
        badge,
        sponsor: m.sponsor.to_string(),
        group: m.group.to_string(),
        modes: m.modes.iter().map(|s| s.to_string()).collect(),
        rules_url: m.rules_url.to_string(),
        submit: m.submit.to_string(),
        min_off_minutes: (m.min_off_minutes > 0).then_some(m.min_off_minutes),
        needs_build: rs.needs_build(running).map(str::to_string),
        club_refusal: crate::fdevent::club_refusal(rs).map(|r| r.code().to_string()),
        sends_power: rs.sent_settings().contains(&"contest_power"),
    }
}

/// ⭐ **Every contest the loaded rules offer**, in the file's order, against the running build.
pub fn list() -> Vec<ContestEntry> {
    fd_rules::rulesets()
        .into_iter()
        .map(|rs| entry(rs, fd_rules::running_build()))
        .collect()
}

/// ⭐ **Why a contest will not start on this build**, or `None` when it runs: its rules-file
/// `since_build` is newer than the build running ([`FdRuleset::too_new`]). Names the contest as the
/// picker does and the version to update to.
pub fn needs_newer(rs: &FdRuleset) -> Option<String> {
    rs.too_new().map(|need| {
        format!(
            "{} needs Nexus {need} or later, and this is Nexus {}. Update Nexus to run it, or \
             pick another contest.",
            crate::fdevent::picker_name(rs.event),
            fd_rules::running_build()
        )
    })
}

/// One legal value of a domain: the code that goes on the air and its name (a tooltip).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct DomainValue {
    pub code: String,
    pub name: String,
}

/// One block of a multiplier board.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct DomainGroup {
    pub label: String,
    pub values: Vec<DomainValue>,
}

/// One value list a contest's exchange draws on, as the entry strip's while-typing verdict and
/// the multiplier board read it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ContestDomain {
    pub id: String,
    /// The board's blocks, in display order: the ruleset's `meta.domain_groups`, or one block with
    /// no label.
    pub groups: Vec<DomainGroup>,
    /// Codes that count as another code of this list (`NL` → `NF`), the scorer's own table
    /// (`same_province_as`). Empty for every list that names each place once.
    pub same: BTreeMap<String, String>,
}

/// The domain `d` of ruleset `rs`, grouped as its meta says.
fn domain_of(rs: &FdRuleset, d: &tempo_core::contest::Domain) -> ContestDomain {
    let value = |(code, name): &(&str, &str)| DomainValue {
        code: code.to_string(),
        name: name.to_string(),
    };
    let groups = match rs.meta.domain_groups.iter().find(|(id, _)| *id == d.id) {
        None => vec![DomainGroup {
            label: String::new(),
            values: d.values.iter().map(value).collect(),
        }],
        Some((_, groups)) => {
            let listed = |code: &str| groups.iter().any(|g| g.codes.contains(&code));
            groups
                .iter()
                .map(|g| DomainGroup {
                    label: g.label.to_string(),
                    // The domain's own order within a block, whatever order the group lists.
                    values: d
                        .values
                        .iter()
                        .filter(|(code, _)| {
                            if g.codes.is_empty() {
                                !listed(code)
                            } else {
                                g.codes.contains(code)
                            }
                        })
                        .map(value)
                        .collect(),
                })
                .collect()
        }
    };
    let same = d
        .values
        .iter()
        .filter_map(|(code, _)| {
            tempo_core::contest::scoring::same_province_as(d.id, code)
                .map(|to| (code.to_string(), to.to_string()))
        })
        .collect();
    ContestDomain {
        id: d.id.to_string(),
        groups,
        same,
    }
}

/// ⭐ **Every value list the offered contests declare**, each once by id, in the file's order. The
/// screen reads them once at launch: a keystroke's verdict then costs no call. Two contests that
/// declare one id declare the same list (a test holds the seed to it), so the first is the list.
pub fn domains() -> Vec<ContestDomain> {
    let mut out: Vec<ContestDomain> = Vec::new();
    for rs in fd_rules::rulesets() {
        for d in rs.domains {
            if !out.iter().any(|o| o.id == d.id) {
                out.push(domain_of(rs, d));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// ⭐ **The screen's tests read the station's own answer.** `contest-table.json` is
    /// [`list`] and [`domains`] over the bundled seed, written by this test; the UI suite loads it
    /// into the contest table the app fills at launch, so a component test sees exactly what the
    /// station would serve. A seed edit that changes it fails here until the file is written again
    /// (`NEXUS_BLESS_CONTEST_TABLE=1`), and the diff is the review.
    #[test]
    fn the_ui_fixture_is_the_stations_answer() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../ui/src/features/__fixtures__/contest-table.json");
        let want = serde_json::to_string_pretty(&serde_json::json!({
            "contests": list(),
            "domains": domains(),
        }))
        .unwrap()
            + "\n";
        if std::env::var_os("NEXUS_BLESS_CONTEST_TABLE").is_some() {
            std::fs::write(&path, &want).expect("write the fixture");
        }
        let have = std::fs::read_to_string(&path).unwrap_or_default();
        assert!(
            have == want,
            "{} is not the station's answer for the bundled seed: run this test with \
             NEXUS_BLESS_CONTEST_TABLE=1 and review the diff",
            path.display()
        );
    }

    fn row(id: &str) -> ContestEntry {
        list()
            .into_iter()
            .find(|c| c.id == id)
            .unwrap_or_else(|| panic!("{id} is offered"))
    }

    /// ⭐ **Club sync's answer is the engine's, for every offered contest** — the screen reads it
    /// from here, so the two cannot disagree. Serial-number and transmitter-column contests are
    /// refused; the rest run.
    #[test]
    fn the_club_refusal_on_each_row_is_the_engines() {
        for c in list() {
            let rs = fd_rules::ruleset_by_id(&c.id, fd_rules::CURRENT_RULES_YEAR).unwrap();
            assert_eq!(
                c.club_refusal.as_deref(),
                crate::fdevent::club_refusal(rs).map(|r| r.code()),
                "{}",
                c.id
            );
        }
        // POSITIVE CONTROLS, one of each answer.
        assert_eq!(row("cqp").club_refusal.as_deref(), Some("serial"));
        assert_eq!(row("cqww_cw").club_refusal.as_deref(), Some("transmitter"));
        assert_eq!(row("ilqp").club_refusal, None);
    }

    /// ⭐ **Power sent is offered for exactly the contests whose exchange sends it** — read off each
    /// ruleset's sent exchange. None of the shipped contests sends it.
    #[test]
    fn power_sent_is_offered_exactly_where_the_exchange_sends_it() {
        for c in list() {
            let rs = fd_rules::ruleset_by_id(&c.id, fd_rules::CURRENT_RULES_YEAR).unwrap();
            assert_eq!(
                c.sends_power,
                rs.sent_settings().contains(&"contest_power"),
                "{}",
                c.id
            );
        }
        assert!(list().iter().all(|c| !c.sends_power));
        // POSITIVE CONTROL: the same reading finds a setting the shipped exchanges DO send.
        let cq_zone: Vec<String> = list()
            .into_iter()
            .filter(|c| {
                fd_rules::ruleset_by_id(&c.id, fd_rules::CURRENT_RULES_YEAR)
                    .unwrap()
                    .sent_settings()
                    .contains(&"contest_cq_zone")
            })
            .map(|c| c.id)
            .collect();
        assert_eq!(cq_zone, ["cqww_cw", "cqww_ssb", "cqww_rtty"]);
    }

    /// Every seeded contest runs on every build, and the names fall back as the screen expects.
    #[test]
    fn the_rows_carry_the_names_and_need_no_newer_build() {
        let all = list();
        assert!(all.len() >= 22);
        assert!(all.iter().all(|c| c.needs_build.is_none()));
        let vhf = row("arrlvhf_sep");
        assert_eq!(
            (vhf.name.as_str(), vhf.short.as_str(), vhf.badge.as_str()),
            ("ARRL September VHF Contest", "September VHF", "Sep VHF")
        );
        let oh = row("ohqp");
        assert_eq!(oh.badge, "OhQP", "no badge of its own: the short name");
        assert_eq!(row("cqww_cw").min_off_minutes, Some(60));
        assert_eq!(row("ohqp").min_off_minutes, None);
    }

    /// ⭐ **One domain id, one list**: the screen keeps the lists by id, so two contests that
    /// declare the same id must declare the same values (both Sweepstakes, CQP and NYQP's `DX`).
    #[test]
    fn a_domain_id_two_contests_declare_is_one_list() {
        let mut seen: BTreeMap<&str, &[(&str, &str)]> = BTreeMap::new();
        let mut shared = 0;
        for rs in fd_rules::rulesets() {
            for d in rs.domains {
                match seen.get(d.id) {
                    Some(v) => {
                        shared += 1;
                        assert_eq!(*v, d.values, "{} differs in {}", d.id, rs.event);
                    }
                    None => {
                        seen.insert(d.id, d.values);
                    }
                }
            }
        }
        assert!(shared >= 2, "the check compared nothing");
    }

    /// The board's blocks hold every value once, in the domain's order, and the province pairs
    /// are the scorer's.
    #[test]
    fn the_served_domains_group_every_value_once() {
        let all = domains();
        for d in &all {
            let rs = fd_rules::rulesets()
                .into_iter()
                .find(|rs| rs.domains.iter().any(|x| x.id == d.id))
                .unwrap();
            let src = rs.domains.iter().find(|x| x.id == d.id).unwrap();
            let mut served: Vec<&str> = d
                .groups
                .iter()
                .flat_map(|g| g.values.iter().map(|v| v.code.as_str()))
                .collect();
            served.sort_unstable();
            let mut want: Vec<&str> = src.values.iter().map(|(c, _)| *c).collect();
            want.sort_unstable();
            assert_eq!(served, want, "{}", d.id);
        }
        let il = all.iter().find(|d| d.id == "il_mults").unwrap();
        assert_eq!(
            il.groups
                .iter()
                .map(|g| g.label.as_str())
                .collect::<Vec<_>>(),
            ["W", "VE"]
        );
        assert_eq!(il.same.get("NL").map(String::as_str), Some("NF"));
        assert_eq!(il.same.get("PE").map(String::as_str), Some("PEI"));
        let oh = all.iter().find(|d| d.id == "oh_counties").unwrap();
        assert_eq!(oh.groups.len(), 1);
        assert!(oh.same.is_empty());
    }
}
