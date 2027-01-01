//! What `vendor/` holds for FreeDV, and what is said about it. No library call: files only.

use std::collections::{BTreeMap, BTreeSet};
use std::env;
use std::fs;
use std::path::{Components, Path, PathBuf};
use std::process::Command;

#[cfg(all(
    target_os = "linux",
    target_arch = "x86_64",
    target_env = "gnu",
    not(freedv_built)
))]
compile_error!("the FreeDV library was left out where it must be built, so nothing here tests it");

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

/// A relative path as the lists here write it: with `/`, on Windows too.
fn slashed(path: Components) -> String {
    let names: Vec<_> = path.map(|c| c.as_os_str().to_str().unwrap()).collect();
    names.join("/")
}

/// The files under `dir`, by their path from `base`.
fn files_under(dir: &Path, base: &Path, into: &mut BTreeSet<String>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files_under(&path, base, into);
        } else {
            into.insert(slashed(path.strip_prefix(base).unwrap().components()));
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

/// Four files of freedv-backend and no more: upstream's hashes, taken from a clone at its tag. None
/// of its `src/util`, two headers of which `rade_text.cpp` includes: those two are Nexus's own.
#[test]
fn the_callsign_files_are_upstreams_and_nothing_else_of_theirs_is_here() {
    let dir = root().join("vendor/freedv-backend");
    let mut files = BTreeSet::new();
    files_under(&dir, &dir, &mut files);
    let names: Vec<&str> = files.iter().map(String::as_str).collect();
    assert_eq!(
        names,
        [
            "src/pipeline/HRA_56_56.h",
            "src/pipeline/ldpc_code.h",
            "src/pipeline/rade_text.cpp",
            "src/pipeline/rade_text.h"
        ]
    );
    let expected = hash_lines(&read("vendor/freedv-backend.sha256"));
    assert_eq!(sha256(&dir, &files), expected);

    let included: Vec<String> = names
        .iter()
        .flat_map(|n| {
            let text = fs::read_to_string(dir.join(n)).unwrap();
            let own = text.lines().filter_map(|l| l.strip_prefix("#include \""));
            own.map(|l| l.trim_end().trim_end_matches('"').to_string())
                .filter(|i| i.contains("util/"))
                .collect::<Vec<_>>()
        })
        .collect();
    assert_eq!(
        included,
        ["../util/logging/ulog.h", "../util/audio_spin_mutex.h"]
    );
    for ours in included {
        let ours = ours.replace("../", "crates/freedv-sys/callsign/");
        assert!(read(&ours).starts_with("// Nexus's own"), "{ours}");
    }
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

/// Everything directly under `vendor/` is named in NOTICE, and the licence texts are there whole
/// and in `licenses/freedv/`, where an installer will take them from.
#[test]
fn notice_names_every_vendored_path_and_carries_every_licence() {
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
    let callsign = read("licenses/freedv/LICENSE.freedv-backend.txt");
    for (name, text) in [
        ("rade_c's LICENSE", rade),
        ("Opus's COPYING", opus),
        ("freedv-backend's LICENSE", callsign),
    ] {
        let text: String = text
            .lines()
            .map(|l| format!("{}\n", l.trim_end()))
            .collect();
        assert!(unquoted.contains(text.trim()), "NOTICE lacks {name}");
    }
}

/// Every copyright notice in `text`, without comment marks and extra spaces: the line with the word
/// and a year, and the lines it runs on into (a line after a comma, or one that opens with a year).
/// Or an "Authors:" line, the only name in freedv-backend's headers.
fn notices(text: &str) -> BTreeSet<String> {
    let year_at = |w: &[u8]| {
        (w.starts_with(b"19") || w.starts_with(b"20")) && w.iter().all(u8::is_ascii_digit)
    };
    let lines: Vec<String> = text
        .lines()
        .map(|l| l.trim_matches(|c: char| c.is_whitespace() || "/*#;@|".contains(c)))
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .collect();
    let mut found = BTreeSet::new();
    for (i, line) in lines.iter().enumerate() {
        let low = line.to_lowercase();
        let dated = line.as_bytes().windows(4).any(year_at);
        let copyright = (low.contains("copyright") || low.contains("(c)")) && dated;
        if !copyright && !line.starts_with("Authors:") {
            continue;
        }
        let mut notice = line.clone();
        for next in &lines[i + 1..] {
            let opens_with_year = next.as_bytes().get(..4).is_some_and(year_at);
            if next.is_empty() || !(notice.ends_with(',') || opens_with_year) {
                break;
            }
            notice = format!("{notice}\n{next}");
        }
        found.insert(notice);
    }
    found
}

fn notices_under(dir: &Path, wanted: impl Fn(&str) -> bool) -> BTreeSet<String> {
    let mut files = BTreeSet::new();
    files_under(dir, dir, &mut files);
    files
        .iter()
        .filter(|f| wanted(f))
        .flat_map(|f| notices(&String::from_utf8_lossy(&fs::read(dir.join(f)).unwrap())))
        .collect()
}

/// The licences ask that a program built from these files repeats their copyright notices. The
/// list is what the files say, no more and no less, and NOTICE repeats all of it.
#[test]
fn every_copyright_notice_in_the_files_is_in_notice() {
    let planted = "/* Copyright (c) 2008-2011 A Company,\n   Another\n   2023 A Third */\n\
                   ; (C) COPYRIGHT 1999  Someone\n// the above copyright notice, this list\n";
    assert_eq!(
        notices(planted).into_iter().collect::<Vec<_>>(),
        [
            "(C) COPYRIGHT 1999 Someone",
            "Copyright (c) 2008-2011 A Company,\nAnother\n2023 A Third"
        ]
    );

    let opus = Path::new(env!("CARGO_TARGET_TMPDIR")).join("opus-notices");
    if opus.exists() {
        fs::remove_dir_all(&opus).unwrap();
    }
    fs::create_dir_all(&opus).unwrap();
    let unpacked = Command::new("cmake")
        .args(["-E", "tar", "xzf"])
        .arg(root().join("vendor/opus-1.6.1.tar.gz"))
        .current_dir(&opus)
        .status()
        .unwrap();
    assert!(unpacked.success());
    let mut in_files = notices_under(&opus, |f| {
        [".c", ".h", ".s", ".S", ".pl", ".s.in"]
            .iter()
            .any(|end| f.ends_with(end))
    });
    assert!(in_files.len() > 50, "Opus was not read");
    for dir in ["vendor/rade_c", "vendor/freedv-backend"] {
        in_files.extend(notices_under(&root().join(dir), |_| true));
    }

    let list = read("licenses/freedv/COPYRIGHTS.txt");
    assert_eq!(notices(&list), in_files);
    let quoted: String = list
        .lines()
        .map(|l| format!("{}\n", format!("> {l}").trim_end()))
        .collect();
    assert!(read("NOTICE").contains(&quoted), "NOTICE lacks the list");
}

/// One `[[package]]` of a Cargo.lock.
struct Package {
    name: String,
    version: String,
    /// Where it is downloaded from. `None`: it is in this repository.
    source: Option<String>,
    /// `name`, or `name version` where the file holds more than one version.
    dependencies: Vec<String>,
}

fn packages(lock: &str) -> Vec<Package> {
    let one = |block: &str| {
        let value = |key: &str| {
            let line = block.lines().find_map(|l| l.strip_prefix(key));
            line.map(|l| l.trim_matches('"').to_string())
        };
        // `dependencies = [` then one quoted package a line.
        let list = block.split("dependencies = [").nth(1).unwrap_or("");
        let list = list.split(']').next().unwrap();
        Package {
            name: value("name = ").unwrap(),
            version: value("version = ").unwrap(),
            source: value("source = "),
            dependencies: list
                .split('"')
                .skip(1)
                .step_by(2)
                .map(str::to_string)
                .collect(),
        }
    };
    lock.split("[[package]]").skip(1).map(one).collect()
}

/// `start` and everything it depends on, however far down.
fn reached<'a>(packages: &'a [Package], start: &'a Package) -> Vec<&'a Package> {
    let mut seen = vec![start];
    let mut next = 0;
    while let Some(package) = seen.get(next).copied() {
        next += 1;
        for d in &package.dependencies {
            let (name, version) = d.split_once(' ').unwrap_or((d, ""));
            let these = packages
                .iter()
                .filter(|p| p.name == name && (version.is_empty() || p.version == version));
            for p in these {
                if !seen.iter().any(|s| std::ptr::eq(*s, p)) {
                    seen.push(p);
                }
            }
        }
    }
    seen
}

/// Everything that is ever in one program with `with`: what each package that reaches it reaches.
fn together<'a>(packages: &'a [Package], with: &str) -> Vec<&'a Package> {
    let mut all: Vec<&Package> = Vec::new();
    for program in packages.iter().map(|p| reached(packages, p)) {
        if names(&program).contains(with) {
            all.extend(program);
        }
    }
    all.sort_by_key(|p| (&p.name, &p.version));
    all.dedup_by_key(|p| (&p.name, &p.version));
    all
}

fn names(packages: &[&Package]) -> BTreeSet<String> {
    packages.iter().map(|p| p.name.clone()).collect()
}

/// Where Cargo keeps a package's source. It is there without asking the network: what is in one
/// program with freedv-sys was needed to build this test.
fn source_of(package: &Package) -> PathBuf {
    let Some(source) = &package.source else {
        return root().join("crates").join(&package.name);
    };
    let folder = format!("{}-{}", package.name, package.version);
    assert!(source.starts_with("registry+"), "{folder} from {source}");
    let home = env::var_os("CARGO_HOME").map_or_else(
        || {
            let user = env::var_os("HOME").or(env::var_os("USERPROFILE"));
            PathBuf::from(user.unwrap()).join(".cargo")
        },
        PathBuf::from,
    );
    let registries = fs::read_dir(home.join("registry/src")).unwrap();
    registries
        .map(|r| r.unwrap().path().join(&folder))
        .find(|f| f.exists())
        .unwrap_or_else(|| panic!("no source of {folder} here: run `cargo fetch`"))
}

/// Whether a crate links a library called something with "opus": it says so in its Cargo.toml
/// (`links`) or its build script tells rustc to (`rustc-link-lib`).
fn links_opus(manifest: &str, build_script: &str) -> bool {
    let has = |l: &str| l.to_lowercase().contains("opus");
    let says = |l: &str| l.split('=').next().unwrap().trim() == "links" && has(l);
    manifest.lines().any(says)
        || build_script
            .lines()
            .any(|l| l.contains("link-lib") && has(l))
}

fn package_links_opus(package: &Package) -> bool {
    let dir = source_of(package);
    let manifest = fs::read_to_string(dir.join("Cargo.toml")).unwrap();
    let script = manifest
        .lines()
        .find_map(|l| l.strip_prefix("build = \""))
        .map_or("build.rs", |l| l.trim_end_matches('"'));
    let script = fs::read_to_string(dir.join(script)).unwrap_or_default();
    links_opus(&manifest, &script)
}

/// Two copies of Opus with the same symbol names must never meet in one program: the linker would
/// quietly take each function from whichever came first. The other copy is known by the library it
/// links, not by the crate's name. A crate that links it in neither of those two ways is not seen.
#[test]
fn nothing_depends_on_both_copies_of_opus() {
    assert!(links_opus("[package]\nlinks = \"libopus\"", ""));
    assert!(links_opus(
        "",
        "println!(\"cargo:rustc-link-lib=static=opus\");"
    ));
    assert!(!links_opus(
        "name = \"opus\"\nlinks = \"rade\"",
        "// Opus\n\"cargo:rustc-link-lib=m\""
    ));

    // The check itself can fail: a made-up program that reaches one directly and one through a
    // crate, and one beside it that reaches only the other.
    let mixed = [
        ("app", " \"codec\",\n \"freedv-sys 0.1.0\",\n"),
        ("codec", " \"opusic-sys\",\n"),
        ("freedv-sys", ""),
        ("opusic-sys", ""),
        ("remote", " \"codec\",\n"),
    ]
    .map(|(name, on)| {
        format!("[[package]]\nname = \"{name}\"\nversion = \"0.1.0\"\ndependencies = [\n{on}]\n")
    })
    .concat();
    let mixed = packages(&mixed);
    let found = names(&together(&mixed, "freedv-sys"));
    let expected = ["app", "codec", "freedv-sys", "opusic-sys"];
    assert!(found.iter().eq(&expected), "{found:?}");

    let workspace = packages(&read("Cargo.lock"));
    // And it can see the other copy in the real file.
    let codec = workspace.iter().find(|p| p.name == "tempo-codec").unwrap();
    assert!(names(&reached(&workspace, codec)).contains("opusic-sys"));
    let mut beside = together(&workspace, "freedv-sys");
    assert!(!names(&beside).contains("opusic-sys"));
    beside.retain(|p| package_links_opus(p));
    // This crate itself is found, so the files that are read are the right ones.
    assert!(
        names(&beside).iter().eq(["freedv-sys"]),
        "{:?}",
        names(&beside)
    );

    // The desktop app's own lockfile: not this crate at all.
    let app = packages(&read("src-tauri/Cargo.lock"));
    assert!(app.len() > 100);
    assert!(app.iter().all(|p| p.name != "freedv-sys"));
}
