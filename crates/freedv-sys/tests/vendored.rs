//! What `vendor/` holds for FreeDV, and what is said about it. No library call: files only.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .unwrap()
}

fn read(path: &str) -> String {
    fs::read_to_string(root().join(path)).unwrap_or_else(|e| panic!("{path}: {e}"))
}

/// `sha256  path` lines, computed by the CMake the build itself needs.
fn sha256(dir: &Path, files: &BTreeSet<String>) -> BTreeMap<String, String> {
    let out = Command::new("cmake")
        .args(["-E", "sha256sum"])
        .args(files)
        .current_dir(dir)
        .output()
        .unwrap();
    assert!(out.status.success(), "{out:?}");
    hash_lines(&String::from_utf8(out.stdout).unwrap())
}

fn hash_lines(text: &str) -> BTreeMap<String, String> {
    text.lines()
        .map(|l| {
            let (hash, path) = l.split_once("  ").expect("hash, two spaces, path");
            (path.to_string(), hash.to_string())
        })
        .collect()
}

fn files_under(dir: &Path, base: &Path, into: &mut BTreeSet<String>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files_under(&path, base, into);
        } else {
            into.insert(path.strip_prefix(base).unwrap().display().to_string());
        }
    }
}

/// `vendor/rade_c.sha256` was made from a clone of upstream at the pinned commit, so this is
/// "nobody edited, added or lost a file", not only "nothing changed since last time".
#[test]
fn every_rade_c_file_is_byte_for_byte_upstreams() {
    let dir = root().join("vendor/rade_c");
    let mut files = BTreeSet::new();
    files_under(&dir, &dir, &mut files);
    let expected = hash_lines(&read("vendor/rade_c.sha256"));
    assert!(expected.len() > 40, "the list is empty or cut short");
    assert_eq!(sha256(&dir, &files), expected);
}

#[test]
fn the_opus_tarball_is_the_pinned_release() {
    let name = "opus-1.6.1.tar.gz".to_string();
    let got = sha256(&root().join("vendor"), &BTreeSet::from([name.clone()]));
    assert_eq!(got[&name], env!("FREEDV_OPUS_SHA256"));
}

/// The one change to upstream is a build list and a new file: no C of rade_c's is edited.
#[test]
fn the_patch_edits_no_c_code_of_upstreams() {
    let patch = read("vendor/rade_c-v2-only.patch");
    let heads: Vec<&str> = patch
        .lines()
        .filter(|l| l.starts_with("--- ") || l.starts_with("+++ "))
        .collect();
    assert_eq!(
        heads,
        [
            "--- a/src/CMakeLists.txt",
            "+++ b/src/CMakeLists.txt",
            "--- /dev/null",
            "+++ b/src/rade_v1_absent.c"
        ]
    );
}

#[test]
fn no_version_1_weights_no_tools_and_no_recordings_are_carried() {
    let dir = root().join("vendor");
    let mut files = BTreeSet::new();
    files_under(&dir, &dir, &mut files);
    for gone in ["rade_c/src/rade_enc_data.c", "rade_c/src/rade_dec_data.c"] {
        assert!(!files.contains(gone), "{gone}");
    }
    for f in &files {
        assert!(!f.ends_with(".wav") && !f.contains("_test"), "{f}");
    }
}

/// Everything directly under `vendor/` is named in NOTICE, and both licence texts are there whole
/// and in `licenses/freedv/`, where an installer will take them from.
#[test]
fn notice_names_every_vendored_path_and_carries_both_licences() {
    let notice = read("NOTICE");
    for entry in fs::read_dir(root().join("vendor")).unwrap() {
        let name = entry.unwrap().file_name().into_string().unwrap();
        assert!(
            notice.contains(&format!("vendor/{name}")),
            "NOTICE does not name vendor/{name}"
        );
    }
    let unquoted: String = notice
        .lines()
        .map(|l| l.strip_prefix("> ").or(l.strip_prefix('>')).unwrap_or(l))
        .map(|l| format!("{}\n", l.trim_end()))
        .collect();
    let rade = read("vendor/rade_c/LICENSE");
    let opus = read("licenses/freedv/COPYING.opus.txt");
    assert_eq!(read("licenses/freedv/LICENSE.rade_c.txt"), rade);
    for (name, text) in [("rade_c's LICENSE", rade), ("Opus's COPYING", opus)] {
        let text: String = text
            .lines()
            .map(|l| format!("{}\n", l.trim_end()))
            .collect();
        assert!(unquoted.contains(text.trim()), "NOTICE lacks {name}");
    }
}

/// The names of the packages in a Cargo.lock that reach every one of `wanted`.
fn reaching_all(lock: &str, wanted: &[&str]) -> Vec<String> {
    let mut deps: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for block in lock.split("[[package]]").skip(1) {
        let name = block
            .lines()
            .find_map(|l| l.strip_prefix("name = "))
            .unwrap()
            .trim_matches('"')
            .to_string();
        // `dependencies = [` then one quoted `name` or `name version` a line. Versions of one
        // crate are merged, which can only find more, never less.
        let list = block.split("dependencies = [").nth(1).unwrap_or("");
        let list = list.split(']').next().unwrap();
        deps.entry(name).or_default().extend(
            list.split('"')
                .skip(1)
                .step_by(2)
                .map(|d| d.split(' ').next().unwrap().to_string()),
        );
    }
    let reach = |start: &str| {
        let mut seen = BTreeSet::new();
        let mut todo = vec![start.to_string()];
        while let Some(n) = todo.pop() {
            if seen.insert(n.clone()) {
                todo.extend(deps.get(&n).cloned().unwrap_or_default());
            }
        }
        seen
    };
    deps.keys()
        .filter(|name| {
            let seen = reach(name);
            wanted.iter().all(|w| seen.contains(*w))
        })
        .cloned()
        .collect()
}

/// Two copies of Opus with the same symbol names must never meet in one program: the linker would
/// quietly take each function from whichever came first.
#[test]
fn nothing_depends_on_both_copies_of_opus() {
    let both = ["freedv-sys", "opusic-sys"];
    // The check itself can fail: a made-up program that reaches one directly and one through a crate.
    let mixed =
        "[[package]]\nname = \"app\"\ndependencies = [\n \"codec\",\n \"freedv-sys 0.1.0\",\n]\n\
                 [[package]]\nname = \"codec\"\ndependencies = [\n \"opusic-sys\",\n]\n\
                 [[package]]\nname = \"freedv-sys\"\n[[package]]\nname = \"opusic-sys\"\n";
    assert_eq!(reaching_all(mixed, &both), ["app"]);

    let workspace = read("Cargo.lock");
    // And it can see both crates in the real file.
    assert!(!reaching_all(&workspace, &["freedv-sys"]).is_empty());
    assert!(reaching_all(&workspace, &["opusic-sys"]).contains(&"tempo-codec".to_string()));
    assert_eq!(reaching_all(&workspace, &both), Vec::<String>::new());
    // The desktop app's own lockfile: not this crate at all.
    assert_eq!(
        reaching_all(&read("src-tauri/Cargo.lock"), &["freedv-sys"]),
        Vec::<String>::new()
    );
}
