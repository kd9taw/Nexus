//! The check of the contest calendar's list, before it is changed or published: every fault by
//! contest, or the dates each rule gives, to hold beside the sponsor's page.
//!
//! ```text
//! cargo run -p tempo-core --bin contest-calendar-check -- [path]
//! ```
//!
//! Exit 0 = no fault. Exit 1 = a fault, or the file could not be read. A thin shell around
//! [`tempo_core::contest_calendar::check`]; the list in the program is held to the same check by
//! `cargo test -p tempo-core --test contest_calendar`.

use std::process::ExitCode;
use tempo_core::contest_calendar::{check, read};
use tempo_core::fd_rules::dates::window_text;
use tempo_core::logbook::datetime_utc;

const DEFAULT_PATH: &str = "crates/tempo-core/src/contest_calendar.json";

fn main() -> ExitCode {
    let path = std::env::args()
        .nth(1)
        .unwrap_or_else(|| DEFAULT_PATH.to_string());
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    let year = datetime_utc(now.map_or(0, |d| d.as_secs())).0 as u16;
    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) => {
            eprintln!("contest calendar: cannot read {path}: {e}");
            return ExitCode::FAILURE;
        }
    };
    let faults = check(&text);
    if let Ok((contests, _)) = read(&text) {
        for c in &contests {
            println!("{} · {} · {:?}", c.id, c.name, c.quote);
            for w in [year, year + 1]
                .into_iter()
                .flat_map(|y| c.dates.windows_in(y).into_iter().take(6))
            {
                let known = c.published.contains(&w);
                println!(
                    "  {}{}",
                    window_text(w),
                    if known { " (published)" } else { "" }
                );
            }
        }
        println!("{} contests", contests.len());
    }
    for fault in &faults {
        eprintln!("FAULT {fault}");
    }
    if faults.is_empty() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
