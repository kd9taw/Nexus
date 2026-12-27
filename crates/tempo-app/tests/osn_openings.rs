//! Nexus's own openings stay on this computer: nothing that talks to the Open Spotting Network
//! reads them.

use std::path::{Path, PathBuf};

const OPENINGS: [&str; 5] = [
    "OpeningView",
    "OpeningEpisode",
    "OpeningTracker",
    "OPENINGS_LOG",
    "detect_openings",
];

/// The sources whose own name, or whose folder's, starts with `osn`.
fn osn_sources(dir: &Path, inside: bool, out: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        let osn = inside || name.starts_with("osn");
        if path.is_dir() {
            osn_sources(&path, osn, out);
        } else if osn && name.ends_with(".rs") {
            out.push(path);
        }
    }
}

#[test]
fn nothing_that_talks_to_the_network_reads_the_openings() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut sources = vec![];
    osn_sources(&root.join("crates/tempo-app/src"), false, &mut sources);
    osn_sources(&root.join("src-tauri/src"), false, &mut sources);
    assert!(sources.len() >= 10, "{sources:?}");
    let mine = ["src-tauri/src/lib.rs", "crates/propagation/src/engine.rs"]
        .map(|p| std::fs::read_to_string(root.join(p)).unwrap())
        .concat();
    for name in OPENINGS {
        assert!(mine.contains(name), "CONTROL: {name} is the app's word");
        for path in &sources {
            let text = std::fs::read_to_string(path).unwrap();
            assert!(!text.contains(name), "{}: {name}", path.display());
        }
    }
}
