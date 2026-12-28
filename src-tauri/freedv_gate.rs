//! Is `nexus-freedv`, the program that decodes RADEV2, where the bundler takes it from? Asked by
//! `build.rs`; its tests run with the library's (`src/lib.rs`).
//!
//! The same hole as Hamlib's: the program is built, not committed, and the glob
//! `resources/freedv/*` matches the tracked README without it. A package made like that installs,
//! starts, and has a gray RADEV2 button. So a release build stops here and says for which platform.
//! A debug build only warns.

/// What the packages for this target call themselves, and the program's file name in them. `None`:
/// Nexus has no package for it. In step with the platforms in `crates/freedv-sys/build.rs`.
pub fn package(os: &str, arch: &str) -> Option<(&'static str, &'static str)> {
    match (os, arch) {
        ("windows", "x86_64") => Some(("Windows", "nexus-freedv.exe")),
        ("linux", "x86_64") => Some(("Linux on a PC", "nexus-freedv")),
        ("linux", "aarch64") => Some(("the Raspberry Pi", "nexus-freedv")),
        ("macos", "aarch64") => Some(("macOS on Apple silicon", "nexus-freedv")),
        ("macos", "x86_64") => Some(("macOS on Intel", "nexus-freedv")),
        _ => None,
    }
}

/// The real program has over 10 MB of networks in it; the stand-in for a platform where the library
/// is not built has none.
const MIN_BYTES: u64 = 10_000_000;

/// What is wrong with the staged program, `bytes` long or not there. `None`: nothing.
pub fn problem(platform: &str, file: &str, bytes: Option<u64>) -> Option<String> {
    let found = match bytes {
        Some(n) if n > MIN_BYTES => return None,
        Some(n) => format!("has only {n} bytes: it was built without the FreeDV library"),
        None => "is MISSING".into(),
    };
    Some(format!(
        "\nresources/freedv/{file} {found}. This release build for {platform} would ship with a \
         RADEV2 button that stays gray.\n\
         Stage it with:  ./scripts/build-freedv-helper.sh  (and the Rust target, when it is not \
         this machine's)\n\
         or set NEXUS_ALLOW_MISSING_FREEDV=1 to build a Nexus that knowingly has no RADEV2.\n"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_release_without_the_program_names_its_platform_and_the_way_out() {
        for (os, arch, name) in [
            ("windows", "x86_64", "Windows"),
            ("linux", "x86_64", "Linux on a PC"),
            ("linux", "aarch64", "the Raspberry Pi"),
            ("macos", "aarch64", "macOS on Apple silicon"),
            ("macos", "x86_64", "macOS on Intel"),
        ] {
            let (platform, file) = package(os, arch).expect(name);
            assert_eq!((platform, file.ends_with(".exe")), (name, os == "windows"));
            for bytes in [None, Some(0), Some(500_000)] {
                let said = problem(platform, file, bytes).expect("it went through");
                for word in [
                    name,
                    file,
                    "build-freedv-helper.sh",
                    "NEXUS_ALLOW_MISSING_FREEDV",
                ] {
                    assert!(said.contains(word), "{word} is not in: {said}");
                }
            }
            assert_eq!(problem(platform, file, Some(15_000_000)), None);
        }
        assert_eq!(package("freebsd", "x86_64"), None);
    }
}
