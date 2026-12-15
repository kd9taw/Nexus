//! Saving a received message's attachments into a folder the operator picked.
//!
//! An attachment's name is whatever the sender put in its `File:` header: bytes from somebody
//! else's computer. It becomes a file name here, so it is **cleaned before it touches a path**:
//!
//! - no path parts: only what follows the last `/` or `\` is kept, so `../../x` and `C:\x` are `x`;
//! - no control characters, and none of the characters Windows refuses in a name (`<>:"|?*`);
//! - no leading dots (a `..` is nothing at all) and no trailing dots or spaces, which Windows drops;
//! - no reserved device name (`CON`, `PRN`, `AUX`, `NUL`, `COM0`-`COM9`, `LPT0`-`LPT9`, with or
//!   without an extension, in any case), which gets a `_` in front;
//! - at most [`MAX_NAME`] bytes, keeping the extension;
//! - and when nothing is left, `attachment-<n>`.
//!
//! Two attachments of one message that clean to the same name are told apart (`a-2.txt`), so one
//! save never writes over its own first file.
//!
//! **Nothing is written outside the chosen folder.** [`save_into`] refuses a name that is not
//! already clean, joins it to the folder, and checks the result's parent is the folder. A new file
//! is made with `create_new`, so a file already there, or a link planted under that name, is
//! reported and left alone. Replacing one (only after the operator said yes) writes a fresh file
//! beside it and renames it over the name, which replaces a link itself rather than writing where
//! it points.
//!
//! **Nothing here opens or runs what it saved**, and a saved file gets the ordinary permissions a
//! new file gets: never an executable bit.

use std::io::{self, Write};
use std::path::Path;

/// The longest name a save writes, in bytes.
pub const MAX_NAME: usize = 120;

/// The longest extension kept whole when a long name is cut, in bytes (with its dot).
const MAX_EXT: usize = 16;

/// Characters Windows refuses in a file name, beyond the control characters.
const REFUSED: &[char] = &['<', '>', ':', '"', '|', '?', '*'];

/// The cleaned file name for one attachment's raw name.
pub fn clean_name(raw: &[u8]) -> String {
    clean_at(raw, 1)
}

/// [`clean_name`], with `n` in the name used when nothing is left.
fn clean_at(raw: &[u8], n: usize) -> String {
    let text = String::from_utf8_lossy(raw);
    // Only the last path part: nothing before a separator can name a folder.
    let last = text.rsplit(['/', '\\']).next().unwrap_or("");
    let kept: String = last
        .chars()
        .filter(|c| !c.is_control())
        .map(|c| if REFUSED.contains(&c) { '_' } else { c })
        .collect();
    let mut name = trim_ends(&kept).to_string();
    if is_reserved(&name) {
        name.insert(0, '_');
    }
    let name = fit(&name, MAX_NAME);
    if name.is_empty() {
        format!("attachment-{n}")
    } else {
        name
    }
}

/// No leading dots or spaces (a hidden file, or `..`), no trailing ones (Windows drops them).
fn trim_ends(s: &str) -> &str {
    s.trim_start_matches(['.', ' '])
        .trim_end_matches(['.', ' '])
}

/// A Windows device name, with or without an extension, in any case.
fn is_reserved(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end_matches(' ');
    let upper = stem.to_ascii_uppercase();
    match upper.as_str() {
        "CON" | "PRN" | "AUX" | "NUL" => true,
        _ => {
            let b = upper.as_bytes();
            b.len() == 4
                && (upper.starts_with("COM") || upper.starts_with("LPT"))
                && b[3].is_ascii_digit()
        }
    }
}

/// The name split at its extension's dot: `("photo", ".jpg")`, or `(name, "")`.
fn split_ext(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(i) if i > 0 && name.len() - i <= MAX_EXT => name.split_at(i),
        _ => (name, ""),
    }
}

/// `name` cut to at most `max` bytes on a character boundary, keeping its extension, and with no
/// trailing dot or space left by the cut.
fn fit(name: &str, max: usize) -> String {
    if name.len() <= max {
        return name.to_string();
    }
    let (stem, ext) = split_ext(name);
    let room = max.saturating_sub(ext.len());
    let mut cut = room.min(stem.len());
    while !stem.is_char_boundary(cut) {
        cut -= 1;
    }
    let stem = stem[..cut].trim_end_matches(['.', ' ']);
    if stem.is_empty() {
        String::new()
    } else {
        format!("{stem}{ext}")
    }
}

/// The cleaned names of a message's attachments, in order, none the same as another. A name that
/// cleans to one already taken (in any case, as Windows compares them) gets `-<its position>`.
pub fn save_names(raw: &[&[u8]]) -> Vec<String> {
    let mut out: Vec<String> = Vec::with_capacity(raw.len());
    let taken = |out: &[String], name: &str| out.iter().any(|o| o.eq_ignore_ascii_case(name));
    for (i, r) in raw.iter().enumerate() {
        let name = clean_at(r, i + 1);
        if !taken(&out, &name) {
            out.push(name);
            continue;
        }
        let mut k = i + 1;
        let unique = loop {
            let (stem, ext) = split_ext(&name);
            let suffix = format!("-{k}");
            let stem = fit(stem, MAX_NAME.saturating_sub(ext.len() + suffix.len()));
            let next = format!("{stem}{suffix}{ext}");
            if !taken(&out, &next) {
                break next;
            }
            k += raw.len();
        };
        out.push(unique);
    }
    out
}

/// What one save did: the names written, and the names left alone because a file of that name was
/// already in the folder.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Saved {
    /// Written.
    pub saved: Vec<String>,
    /// Already there, and not written.
    pub exists: Vec<String>,
}

/// Writes each `(name, bytes)` into `dir`. Without `replace`, a name already in `dir` is listed in
/// [`Saved::exists`] and not written; with it, the file of that name is replaced.
///
/// Each name must already be clean ([`clean_name`] gives it back unchanged); anything else is
/// refused with [`io::ErrorKind::InvalidInput`] before a path is built.
pub fn save_into(dir: &Path, files: &[(String, &[u8])], replace: bool) -> io::Result<Saved> {
    for (name, _) in files {
        if name.is_empty() || clean_name(name.as_bytes()) != *name {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("{name:?} is not a clean file name"),
            ));
        }
    }
    let mut out = Saved::default();
    for (name, data) in files {
        let path = dir.join(name);
        // Belt and braces: a clean name is one path part, so the file sits directly in `dir`.
        if path.parent() != Some(dir) || path.file_name().and_then(|f| f.to_str()) != Some(name) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("{name:?} would leave the folder"),
            ));
        }
        if replace {
            replace_file(dir, name, data)?;
            out.saved.push(name.clone());
            continue;
        }
        // `create_new` fails on anything already under the name, a link included, without
        // following it.
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut f) => {
                f.write_all(data)?;
                f.sync_all()?;
                out.saved.push(name.clone());
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => out.exists.push(name.clone()),
            Err(e) => return Err(e),
        }
    }
    Ok(out)
}

/// Writes a fresh file beside `name` and renames it over the name, so a link there is replaced,
/// never written through.
fn replace_file(dir: &Path, name: &str, data: &[u8]) -> io::Result<()> {
    let mut attempt = 0u32;
    let (tmp, mut f) = loop {
        let tmp = dir.join(format!(
            ".{name}.nexus-part-{}-{attempt}",
            std::process::id()
        ));
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
        {
            Ok(f) => break (tmp, f),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && attempt < 100 => attempt += 1,
            Err(e) => return Err(e),
        }
    };
    let written = f
        .write_all(data)
        .and_then(|()| f.sync_all())
        .and_then(|()| {
            drop(f);
            std::fs::rename(&tmp, dir.join(name))
        });
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    written
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("wl-attach-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// Every file under `dir`, as paths relative to it.
    fn tree(dir: &Path) -> Vec<String> {
        let mut out = Vec::new();
        let mut stack = vec![dir.to_path_buf()];
        while let Some(d) = stack.pop() {
            for e in std::fs::read_dir(&d).unwrap() {
                let p = e.unwrap().path();
                if p.is_dir() {
                    stack.push(p.clone());
                }
                out.push(p.strip_prefix(dir).unwrap().display().to_string());
            }
        }
        out.sort();
        out
    }

    #[test]
    fn a_name_is_cleaned_of_paths_control_characters_and_reserved_names() {
        let cases: &[(&[u8], &str)] = &[
            (b"report.txt", "report.txt"),
            (b"ICS 213 form.xml", "ICS 213 form.xml"),
            (b"../../etc/passwd", "passwd"),
            (b"..\\..\\Windows\\win.ini", "win.ini"),
            (b"/etc/shadow", "shadow"),
            (b"C:\\Users\\x\\evil.exe", "evil.exe"),
            (b"C:evil.txt", "C_evil.txt"),
            (b"\\\\server\\share\\a.txt", "a.txt"),
            (b"dir/", "attachment-1"),
            (b"..", "attachment-1"),
            (b".", "attachment-1"),
            (b"", "attachment-1"),
            (b".bashrc", "bashrc"),
            (b"a\x00b\x1bc\x7f.txt", "abc.txt"),
            (b"line\r\nbreak.txt", "linebreak.txt"),
            (b"what?<>|\"*.txt", "what______.txt"),
            (b"trailing. . .", "trailing"),
            (b"CON", "_CON"),
            (b"con.txt", "_con.txt"),
            (b"Nul.tar.gz", "_Nul.tar.gz"),
            (b"aux ", "_aux"),
            (b"COM1.log", "_COM1.log"),
            (b"lpt9", "_lpt9"),
            (b"COM10.txt", "COM10.txt"),
            (b"CONSOLE.txt", "CONSOLE.txt"),
            (b"caf\xc3\xa9.jpg", "caf\u{e9}.jpg"),
            (b"bad\xffbyte.bin", "bad\u{fffd}byte.bin"),
        ];
        for (raw, want) in cases {
            assert_eq!(clean_name(raw), *want, "{:?}", String::from_utf8_lossy(raw));
        }
        let long = format!("{}.jpeg", "x".repeat(400));
        let cut = clean_name(long.as_bytes());
        assert!(cut.len() <= MAX_NAME, "{}", cut.len());
        assert!(cut.ends_with(".jpeg"), "{cut}");
        let wide = "\u{e9}".repeat(200);
        assert!(clean_name(wide.as_bytes()).len() <= MAX_NAME);
    }

    #[test]
    fn a_cleaned_name_is_clean() {
        for raw in [
            &b"../../x"[..],
            b"CON",
            b"..",
            b"a\x01b",
            b"x. ",
            b"COM3.txt",
        ] {
            let once = clean_name(raw);
            assert_eq!(clean_name(once.as_bytes()), once, "{raw:?}");
        }
    }

    #[test]
    fn two_attachments_that_clean_alike_are_told_apart() {
        let names = save_names(&[b"a.txt", b"../a.txt", b"A.TXT", b"", b""]);
        assert_eq!(
            names,
            [
                "a.txt",
                "a-2.txt",
                "A-3.TXT",
                "attachment-4",
                "attachment-5"
            ]
        );
    }

    #[test]
    fn a_malicious_name_cannot_leave_the_chosen_folder() {
        let base = tmp("escape");
        let dir = base.join("chosen");
        std::fs::create_dir_all(&dir).unwrap();
        let raws: [&[u8]; 8] = [
            b"../outside.txt",
            b"../../outside2.txt",
            b"/tmp/abs.txt",
            b"..\\win.txt",
            b"sub/dir/deep.txt",
            b"CON",
            b"..",
            b"ok\x00.txt",
        ];
        let names = save_names(&raws);
        let files: Vec<(String, &[u8])> = names.iter().map(|n| (n.clone(), &b"x"[..])).collect();
        let saved = save_into(&dir, &files, false).unwrap();
        assert_eq!(saved.saved.len(), raws.len());
        assert_eq!(tree(&base), {
            let mut want: Vec<String> = std::iter::once("chosen".to_string())
                .chain(names.iter().map(|n| format!("chosen/{n}")))
                .collect();
            want.sort();
            want
        });
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn a_name_that_is_not_clean_is_refused_before_a_path_is_built() {
        let base = tmp("refuse");
        let dir = base.join("chosen");
        std::fs::create_dir_all(&dir).unwrap();
        for bad in ["../x.txt", "/abs.txt", "a/b.txt", "..", "", "CON", "a\nb"] {
            let err = save_into(&dir, &[(bad.to_string(), &b"x"[..])], false).unwrap_err();
            assert_eq!(err.kind(), io::ErrorKind::InvalidInput, "{bad:?}");
        }
        assert_eq!(tree(&base), ["chosen"]);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn a_save_never_overwrites_unless_asked_to() {
        let dir = tmp("overwrite");
        std::fs::write(dir.join("a.txt"), b"mine").unwrap();
        let files = [
            ("a.txt".to_string(), &b"theirs"[..]),
            ("b.txt".to_string(), &b"new"[..]),
        ];
        let first = save_into(&dir, &files, false).unwrap();
        assert_eq!(first.saved, ["b.txt"]);
        assert_eq!(first.exists, ["a.txt"]);
        assert_eq!(std::fs::read(dir.join("a.txt")).unwrap(), b"mine");
        assert_eq!(std::fs::read(dir.join("b.txt")).unwrap(), b"new");

        let again = save_into(&dir, &files[..1], true).unwrap();
        assert_eq!(again.saved, ["a.txt"]);
        assert_eq!(std::fs::read(dir.join("a.txt")).unwrap(), b"theirs");
        assert_eq!(tree(&dir), ["a.txt", "b.txt"], "no temporary file left");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_under_the_name_is_never_written_through() {
        let base = tmp("link");
        let dir = base.join("chosen");
        std::fs::create_dir_all(&dir).unwrap();
        let target = base.join("victim.txt");
        std::fs::write(&target, b"keep me").unwrap();
        std::os::unix::fs::symlink(&target, dir.join("a.txt")).unwrap();
        let files = [("a.txt".to_string(), &b"evil"[..])];

        let first = save_into(&dir, &files, false).unwrap();
        assert_eq!(first.exists, ["a.txt"]);
        assert_eq!(std::fs::read(&target).unwrap(), b"keep me");

        save_into(&dir, &files, true).unwrap();
        assert_eq!(
            std::fs::read(&target).unwrap(),
            b"keep me",
            "the link's target"
        );
        assert!(!std::fs::symlink_metadata(dir.join("a.txt"))
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(std::fs::read(dir.join("a.txt")).unwrap(), b"evil");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn a_saved_file_is_never_executable() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tmp("mode");
        let files = [
            ("run.sh".to_string(), &b"#!/bin/sh\n"[..]),
            ("x.exe".to_string(), &b"MZ"[..]),
        ];
        save_into(&dir, &files, false).unwrap();
        save_into(&dir, &files, true).unwrap();
        for (name, _) in &files {
            let mode = std::fs::metadata(dir.join(name))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o111, 0, "{name}: {mode:o}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
