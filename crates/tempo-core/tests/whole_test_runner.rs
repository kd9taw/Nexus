//! A test program that ends early with exit code 0 is red. `.cargo/config.toml` makes cargo start
//! every test program on Linux through `scripts/whole-test`, whose header says why.
//!
//! Each test here runs the real cargo, from this repository, on a small crate planted outside it,
//! so what is proven is the config cargo reads and the script it names, not a copy of either.
#![cfg(target_os = "linux")]

use std::path::{Path, PathBuf};
use std::process::Output;

/// The planted crate. `quits` ends its process in the middle of its tests, and the test it never
/// gets to would have failed. `noisy` prints what a run looks like when a thread that a test left
/// behind writes to stderr, in the same place as stdout, while the result line is being written.
const FILES: [(&str, &str); 7] = [
    (
        "Cargo.toml",
        "[package]\nname = \"planted\"\nversion = \"0.0.0\"\nedition = \"2021\"\n[workspace]\n\
         [[test]]\nname = \"noisy\"\nharness = false\n",
    ),
    ("src/lib.rs", ""),
    (
        "src/main.rs",
        "fn main() { println!(\"running 3 tests\"); }\n",
    ),
    (
        "tests/quits.rs",
        "#[test] fn a_passes() {}\n\
         #[test] fn b_quits() { std::process::exit(0) }\n\
         #[test] fn c_would_fail() { panic!(\"never reached\") }\n",
    ),
    (
        "tests/whole.rs",
        "#[test] fn passes() {}\n#[test] #[ignore] fn is_ignored() {}\n",
    ),
    (
        "tests/ends.rs",
        "#[test] fn fails() { panic!(\"planted\") }\n\
         #[test] #[ignore] fn exits_with_3() { std::process::exit(3) }\n\
         #[test] #[ignore] fn aborts() { std::process::abort() }\n",
    ),
    (
        "tests/noisy.rs",
        "fn main() {\n\
         println!(\"running 1 test\\ntest result: a log line\");\n\
         if std::env::args().any(|a| a == \"early\") { return }\n\
         println!(\"ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out\");\n\
         }\n",
    ),
];

struct Planted(PathBuf);

impl Planted {
    fn new(label: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("nexus-whole-{label}-{}", std::process::id()));
        for (file, text) in FILES {
            let path = dir.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        Self(dir)
    }

    /// `cargo <args>` on the planted crate, run in `from`, a directory of this repository: cargo
    /// reads its config from where it is started.
    fn cargo(&self, from: &str, args: &[&str]) -> (Option<i32>, String) {
        let (run, rest) = args.split_first().unwrap();
        let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let out: Output = tempo_core::process::command(env!("CARGO"))
            .arg(run)
            .args(["--offline", "--manifest-path"])
            .arg(self.0.join("Cargo.toml"))
            .args(rest)
            .current_dir(repository.join(from))
            .env("CARGO_TARGET_DIR", self.0.join("target"))
            .output()
            .expect("run cargo");
        let shown = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        (out.status.code(), shown)
    }
}

impl Drop for Planted {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn a_test_program_that_ends_early_with_code_0_is_red_and_named() {
    let planted = Planted::new("early");
    // src-tauri is a workspace of its own, and its tests must be held to the same.
    for from in [".", "src-tauri"] {
        let quits = [
            "test",
            "--test",
            "quits",
            "--test",
            "whole",
            "--no-fail-fast",
        ];
        let (code, shown) = planted.cargo(from, &quits);
        assert_eq!(code, Some(101), "in {from}:\n{shown}");
        assert!(shown.contains("error: quits-"), "in {from}:\n{shown}");
        assert!(shown.contains("ENDED EARLY"), "in {from}:\n{shown}");
        // Only that one: the program beside it ran to its end and is green.
        assert!(!shown.contains("error: whole-"), "in {from}:\n{shown}");
        assert!(shown.contains("ok. 1 passed; 0 failed; 1 ignored"));
    }
    let (code, shown) = planted.cargo(".", &["test", "--test", "noisy", "--", "early"]);
    assert_eq!(code, Some(101), "{shown}");
    assert!(shown.contains("error: noisy-"), "{shown}");
}

#[test]
fn every_other_end_is_what_it_was() {
    let planted = Planted::new("other");
    let ends: [(&[&str], i32); 8] = [
        (&["test", "--test", "whole"], 0),
        // A line that lands inside the result line does not hide the result.
        (&["test", "--test", "noisy"], 0),
        // No test matches, and nothing announced: neither is an early end.
        (&["test", "--test", "whole", "--", "no_such_test"], 0),
        (&["test", "--test", "quits", "--", "--list"], 0),
        (&["test", "--test", "ends"], 101),
        (
            &["test", "--test", "ends", "--", "--ignored", "exits_with_3"],
            3,
        ),
        // Not a test program, whatever it prints.
        (&["run"], 0),
        (
            &["test", "--test", "ends", "--", "--ignored", "aborts"],
            101,
        ),
    ];
    for (args, expected) in ends {
        let (code, shown) = planted.cargo(".", args);
        assert_eq!(code, Some(expected), "{args:?}:\n{shown}");
        assert!(!shown.contains("ENDED EARLY"), "{args:?}:\n{shown}");
        if args.contains(&"aborts") {
            assert!(shown.contains("SIGABRT"), "the signal is named:\n{shown}");
        }
    }
}
