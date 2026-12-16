//! Saving a received message's attachments into a folder the operator picked.
//!
//! An attachment's name is whatever the sender put in its `File:` header: bytes from somebody
//! else's computer. It becomes a file name here, so it is **cleaned before it touches a path**:
//!
//! - no path parts: only what follows the last `/` or `\` is kept, so `../../x` and `C:\x` are `x`;
//! - no control characters, and none of the characters Windows refuses in a name (`<>:"|?*`);
//! - no characters that turn the reading direction or show as nothing, so the name on the screen
//!   reads as the name it is;
//! - no leading dots (a `..` is nothing at all) and no trailing dots or spaces, which Windows drops;
//! - no reserved device name (`CON`, `PRN`, `AUX`, `NUL`, `CONIN$`, `CONOUT$`, and `COM` or `LPT`
//!   with a digit or a superscript 1, 2 or 3, with or without an extension, in any case), which gets
//!   a `_` in front;
//! - at most [`MAX_NAME`] bytes, keeping the extension, and never gaining one from the cut;
//! - and when nothing is left, `attachment-<n>`.
//!
//! Two attachments of one message that clean to the same name are told apart (`a-2.txt`), so one
//! save never writes over its own first file.
//!
//! **[`save_names`] is the one place that decides a name.** The screen shows what it gives, the save
//! writes what it gives, and whether a file can run a program when opened ([`SaveName::program`]) is
//! judged here on that same name. It stops at [`MAX_ATTACHMENTS`], so nothing lists or saves more.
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

use std::collections::HashSet;
use std::fs::File;
use std::io::{self, Write};
use std::path::Path;

/// The longest name a save writes, in bytes.
pub const MAX_NAME: usize = 120;

/// The most attachments of one message that are named, and so listed, saved or forwarded. A sender
/// can pack hundreds of thousands of empty ones into a message small enough to accept; a real one
/// has a handful.
pub const MAX_ATTACHMENTS: usize = 100;

/// The longest extension kept whole when a long name is cut, in bytes (with its dot).
const MAX_EXT: usize = 16;

/// Characters Windows refuses in a file name, beyond the control characters.
const REFUSED: &[char] = &['<', '>', ':', '"', '|', '?', '*'];

/// File types that can run a program when opened, lower case: programs and scripts, shortcuts,
/// installers, disk images, and documents that carry macros. Web pages and pictures (`htm`,
/// `html`, `xht`, `svg`) are not among them: they open in a web browser, whose script cannot start
/// a program on the computer, and mail carries them routinely, so a warning on every one would
/// teach the operator to pass the warning by. `hta`, which runs with the operator's rights,
/// is.
const PROGRAM_TYPES: &[&str] = &[
    // Windows programs, scripts and settings files.
    "exe",
    "com",
    "bat",
    "cmd",
    "scr",
    "pif",
    "cpl",
    "hta",
    "reg",
    "inf",
    "ps1",
    "psm1",
    "ps1xml",
    "psd1",
    "vb",
    "vbs",
    "vbe",
    "js",
    "jse",
    "wsf",
    "wsh",
    "wsc",
    "sct",
    "msc",
    "chm",
    "jar",
    "jnlp",
    "gadget",
    "xll",
    // Windows shortcuts.
    "lnk",
    "url",
    "scf",
    "appref-ms",
    "library-ms",
    "search-ms",
    "settingcontent-ms",
    "website",
    // Windows installers.
    "msi",
    "msp",
    "mst",
    "msix",
    "msixbundle",
    "appx",
    "appxbundle",
    "appinstaller",
    // Windows one-click installs, which install and run in one step.
    "application",
    "xbap",
    "vsto",
    // macOS and Linux.
    "sh",
    "bash",
    "zsh",
    "csh",
    "ksh",
    "fish",
    "command",
    "tool",
    "app",
    "workflow",
    "scpt",
    "applescript",
    "terminal",
    "webloc",
    "pkg",
    "mpkg",
    "deb",
    "rpm",
    "appimage",
    "run",
    "apk",
    "desktop",
    "py",
    "pyw",
    "pl",
    "rb",
    // Disk images, which open as a folder of files that carry no warning of their own.
    "iso",
    "img",
    "vhd",
    "vhdx",
    "dmg",
    // Office documents that can carry macros: the older formats all can, the newer ones only as
    // their `m` types.
    "doc",
    "dot",
    "xls",
    "xlt",
    "ppt",
    "pot",
    "pps",
    "docm",
    "dotm",
    "xlsm",
    "xltm",
    "xlsb",
    "xlam",
    "pptm",
    "potm",
    "ppsm",
    "ppam",
    "sldm",
    // Access databases, which run their code when opened.
    "mde",
    "accde",
    "ade",
    "adp",
];

/// Whether a file of this name can run a program when opened, by its type.
fn is_program(name: &str) -> bool {
    match name.rfind('.') {
        Some(dot) if dot > 0 => {
            let ext = name[dot + 1..].to_ascii_lowercase();
            PROGRAM_TYPES.contains(&ext.as_str())
        }
        _ => false,
    }
}

/// A character that changes the reading direction or takes no room on the screen. Kept in a name, it
/// makes `photo<U+202E>gpj.exe` read as `photoexe.jpg`.
fn is_unseen(c: char) -> bool {
    matches!(c,
        '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}' | '\u{1160}' | '\u{17b4}' | '\u{17b5}'
        | '\u{180b}'..='\u{180f}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}'
        | '\u{2060}'..='\u{206f}' | '\u{3164}' | '\u{fe00}'..='\u{fe0f}' | '\u{feff}'
        | '\u{ffa0}' | '\u{fff9}'..='\u{fffb}' | '\u{e0000}'..='\u{e0fff}')
}

/// The cleaned file name for one attachment's raw name.
pub fn clean_name(raw: &[u8]) -> String {
    clean_at(raw, 1)
}

/// [`clean_name`], with `n` in the name used when nothing is left.
fn clean_at(raw: &[u8], n: usize) -> String {
    let name = fit(&clean_whole(raw), MAX_NAME);
    if name.is_empty() {
        format!("attachment-{n}")
    } else {
        name
    }
}

/// The cleaned name before it is cut to length. Empty when nothing is left.
fn clean_whole(raw: &[u8]) -> String {
    let text = String::from_utf8_lossy(raw);
    // Only the last path part: nothing before a separator can name a folder.
    let last = text.rsplit(['/', '\\']).next().unwrap_or("");
    let kept: String = last
        .chars()
        .filter(|c| !c.is_control() && !is_unseen(*c))
        .map(|c| if REFUSED.contains(&c) { '_' } else { c })
        .collect();
    let mut name = trim_ends(&kept).to_string();
    if is_reserved(&name) {
        name.insert(0, '_');
    }
    name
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
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$" => true,
        _ => upper
            .strip_prefix("COM")
            .or_else(|| upper.strip_prefix("LPT"))
            .is_some_and(|port| {
                let mut port = port.chars();
                matches!(
                    (port.next(), port.next()),
                    (Some('0'..='9' | '\u{b9}' | '\u{b2}' | '\u{b3}'), None)
                )
            }),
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
/// trailing dot or space left by the cut. A name with no extension to keep is not given one by the
/// cut: the dot that would start it becomes a `_`.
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
    let mut stem = stem[..cut].trim_end_matches(['.', ' ']).to_string();
    if ext.is_empty() {
        let made = split_ext(&stem).1.len();
        if made > 0 {
            let dot = stem.len() - made;
            stem.replace_range(dot..=dot, "_");
        }
    }
    if stem.is_empty() {
        String::new()
    } else {
        format!("{stem}{ext}")
    }
}

/// The name one attachment is shown and saved under, and what opening it could do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SaveName {
    /// The file name.
    pub name: String,
    /// Its type can run a program when opened. Judged on the sender's whole name as well as on the
    /// name after the cut, so a cut cannot hide a type either.
    pub program: bool,
}

/// The names of a message's attachments, in order, none the same as another: the first
/// [`MAX_ATTACHMENTS`] of them, and no more. A name that cleans to one already taken (in any case,
/// as Windows compares them) gets `-<its position>`.
pub fn save_names(raw: &[&[u8]]) -> Vec<SaveName> {
    let raw = &raw[..raw.len().min(MAX_ATTACHMENTS)];
    let mut taken: HashSet<String> = HashSet::with_capacity(raw.len());
    let mut out = Vec::with_capacity(raw.len());
    for (i, r) in raw.iter().enumerate() {
        let name = unique_name(clean_at(r, i + 1), i + 1, raw.len(), &taken);
        taken.insert(name.to_ascii_lowercase());
        let program = is_program(&clean_whole(r)) || is_program(&name);
        out.push(SaveName { name, program });
    }
    out
}

/// `name`, or when it is taken, `name` with `-<k>` before its extension, `k` going up by `step`.
fn unique_name(name: String, mut k: usize, step: usize, taken: &HashSet<String>) -> String {
    if !taken.contains(&name.to_ascii_lowercase()) {
        return name;
    }
    let (stem, ext) = split_ext(&name);
    loop {
        let suffix = format!("-{k}");
        let room = MAX_NAME.saturating_sub(ext.len() + suffix.len());
        let next = format!("{}{suffix}{ext}", fit(stem, room));
        if !taken.contains(&next.to_ascii_lowercase()) {
            return next;
        }
        k += step;
    }
}

/// What one save did with each name: written, left alone because a file of that name was already in
/// the folder, or failed.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Saved {
    /// Written.
    pub saved: Vec<String>,
    /// Already there, and not written.
    pub exists: Vec<String>,
    /// Not written, because the disk or the system refused. Nothing of these files is left behind.
    pub failed: Vec<String>,
    /// Why the first of `failed` failed, in the system's words.
    pub why: Option<String>,
}

/// Writes each `(name, bytes)` into `dir`. Without `replace`, a name already in `dir` is listed in
/// [`Saved::exists`] and not written; with it, the file of that name is replaced.
///
/// One file that cannot be written does not stop the others: it is listed in [`Saved::failed`], and
/// the part of it that was written is removed.
///
/// Each name must already be clean ([`clean_name`] gives it back unchanged); anything else is
/// refused with [`io::ErrorKind::InvalidInput`] before a path is built.
pub fn save_into(dir: &Path, files: &[(String, &[u8])], replace: bool) -> io::Result<Saved> {
    save_with(dir, files, replace, &|f, data| {
        f.write_all(data)?;
        f.sync_all()
    })
}

/// Puts one file's bytes on the disk.
type WriteAll<'a> = &'a dyn Fn(&mut File, &[u8]) -> io::Result<()>;

/// [`save_into`] with its write in hand, so a test can make one fail part way.
fn save_with(
    dir: &Path,
    files: &[(String, &[u8])],
    replace: bool,
    write: WriteAll,
) -> io::Result<Saved> {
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
        let done = if replace {
            replace_file(dir, name, data, write)
        } else {
            new_file(&path, data, write)
        };
        match done {
            Ok(()) => out.saved.push(name.clone()),
            Err(e) if !replace && e.kind() == io::ErrorKind::AlreadyExists => {
                out.exists.push(name.clone());
            }
            Err(e) => {
                out.failed.push(name.clone());
                out.why.get_or_insert_with(|| e.to_string());
            }
        }
    }
    Ok(out)
}

/// Opens a file that must not be there yet. `create_new` fails on anything already under the name, a
/// link included, without following it.
fn create_new(path: &Path) -> io::Result<File> {
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
}

/// Writes a new file, and removes it again if the write fails part way.
fn new_file(path: &Path, data: &[u8], write: WriteAll) -> io::Result<()> {
    let mut f = create_new(path)?;
    let written = write(&mut f, data);
    drop(f);
    if written.is_err() {
        let _ = std::fs::remove_file(path);
    }
    written
}

/// Writes a fresh file beside `name` and renames it over the name, so a link there is replaced,
/// never written through.
fn replace_file(dir: &Path, name: &str, data: &[u8], write: WriteAll) -> io::Result<()> {
    let mut attempt = 0u32;
    let (tmp, mut f) = loop {
        let tmp = dir.join(format!(
            ".{name}.nexus-part-{}-{attempt}",
            std::process::id()
        ));
        match create_new(&tmp) {
            Ok(f) => break (tmp, f),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && attempt < 100 => attempt += 1,
            Err(e) => return Err(e),
        }
    };
    let written = write(&mut f, data);
    drop(f);
    let written = written.and_then(|()| std::fs::rename(&tmp, dir.join(name)));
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

    fn plain(names: &[SaveName]) -> Vec<String> {
        names.iter().map(|n| n.name.clone()).collect()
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
            // The superscript digits and the console's own two names, which Windows reserves too.
            ("COM\u{b9}".as_bytes(), "_COM\u{b9}"),
            ("com\u{b2}.txt".as_bytes(), "_com\u{b2}.txt"),
            ("Com\u{b3}.a.b".as_bytes(), "_Com\u{b3}.a.b"),
            ("LPT\u{b9}.log".as_bytes(), "_LPT\u{b9}.log"),
            ("lpt\u{b2}".as_bytes(), "_lpt\u{b2}"),
            ("LPT\u{b3}".as_bytes(), "_LPT\u{b3}"),
            ("COM\u{2074}".as_bytes(), "COM\u{2074}"),
            (b"CONIN$", "_CONIN$"),
            (b"conout$.txt", "_conout$.txt"),
            (b"CONIN", "CONIN"),
            // Characters that turn the reading direction or take no room on the screen.
            ("photo\u{202e}gpj.exe".as_bytes(), "photogpj.exe"),
            ("a\u{2066}b\u{2069}\u{200f}.txt".as_bytes(), "ab.txt"),
            (
                "\u{feff}r\u{200b}un\u{200d}.ex\u{2060}e".as_bytes(),
                "run.exe",
            ),
            ("soft\u{ad}hyphen\u{2028}.txt".as_bytes(), "softhyphen.txt"),
            ("C\u{200b}ON".as_bytes(), "_CON"),
            ("\u{202e}.hidden".as_bytes(), "hidden"),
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
            plain(&names),
            [
                "a.txt",
                "a-2.txt",
                "A-3.TXT",
                "attachment-4",
                "attachment-5"
            ]
        );
    }

    /// What the screen is told about one attachment, by the name the sender gave it.
    fn judged(raw: &str) -> (String, bool) {
        let [SaveName { name, program }] = &save_names(&[raw.as_bytes()])[..] else {
            panic!("one name in, one out");
        };
        (name.clone(), *program)
    }

    #[test]
    fn a_program_is_known_by_the_name_it_is_saved_under() {
        for raw in [
            "run.exe\u{1}",
            "run.e\u{1}xe",
            "run.ex\u{200b}e",
            "run.exe. . ",
            "x/run.EXE",
        ] {
            let (name, program) = judged(raw);
            assert!(name.eq_ignore_ascii_case("run.exe"), "{raw:?}: {name}");
            assert!(program, "{raw:?}");
        }
        assert_eq!(
            judged("photo\u{202e}gpj.exe"),
            ("photogpj.exe".into(), true)
        );
        for ext in [
            "com", "BAT", "cmd", "msi", "ps1", "sh", "jar", "vbs", "scr", "lnk", "url", "desktop",
            "scf", "inf", "msix", "chm", "iso", "docm", "xlsm", "pptm", "dmg", "xbap", "vsto",
            "doc", "dot", "xls", "xlt", "ppt", "pot", "pps", "mde", "accde", "ade", "adp",
            "ps1xml", "psd1", "website",
        ] {
            assert!(judged(&format!("a.{ext}")).1, "{ext}");
        }
        assert!(judged("a.application").1, "application");
        for plain in [
            "a.txt",
            "b.jpg",
            "c.pdf",
            "exe",
            ".exe",
            "notes.exe.txt",
            "form.xml",
            "d.docx",
            "e.xlsx",
            "f.html",
            "g.htm",
            "h.svg",
        ] {
            assert!(!judged(plain).1, "{plain}");
        }
    }

    #[test]
    fn the_cut_to_length_neither_makes_a_program_nor_hides_one() {
        // Cut at 120 bytes, this would end in `.exe`.
        let made = format!("{}.exe{}", "a".repeat(116), "b".repeat(60));
        assert_eq!(judged(&made), (format!("{}_exe", "a".repeat(116)), false));
        // A type longer than the cut keeps goes, and the file is still called a program.
        let hidden = format!("{}.settingcontent-ms", "a".repeat(200));
        let (name, program) = judged(&hidden);
        assert!(name.len() <= MAX_NAME && program, "{name}");
        // An ordinary long name keeps its type through the cut.
        let (name, program) = judged(&format!("{}.exe", "a".repeat(200)));
        assert!(name.ends_with(".exe") && program, "{name}");
        for (raw, (name, _)) in [&made, &hidden].map(|r| (r, judged(r))) {
            assert_eq!(clean_name(name.as_bytes()), name, "{raw}: not clean");
        }
    }

    #[test]
    fn names_stop_at_the_limit_and_a_flood_of_them_is_quick() {
        let flood: Vec<&[u8]> = vec![b"a.txt"; 600_000];
        let t0 = std::time::Instant::now();
        let names = save_names(&flood);
        assert_eq!(names.len(), MAX_ATTACHMENTS);
        assert!(t0.elapsed().as_secs() < 5, "{:?}", t0.elapsed());
        let unlike: HashSet<String> = plain(&names).into_iter().collect();
        assert_eq!(unlike.len(), MAX_ATTACHMENTS);
    }

    /// Writes half of `bad`, then fails as a full disk does; everything else is written whole.
    fn half_of(bad: &'static [u8]) -> impl Fn(&mut File, &[u8]) -> io::Result<()> {
        move |f, data| {
            if data != bad {
                return f.write_all(data);
            }
            f.write_all(&data[..data.len() / 2])?;
            Err(io::Error::other("the disk is full"))
        }
    }

    #[test]
    fn a_write_that_fails_leaves_no_part_of_the_file_and_says_what_was_saved() {
        let dir = tmp("partial");
        let files = [
            ("a.txt".to_string(), &b"first"[..]),
            ("b.txt".to_string(), &b"broken"[..]),
            ("c.txt".to_string(), &b"third"[..]),
        ];
        let done = save_with(&dir, &files, false, &half_of(b"broken")).unwrap();
        assert_eq!(done.saved, ["a.txt", "c.txt"]);
        assert_eq!(done.failed, ["b.txt"]);
        assert_eq!(done.why.as_deref(), Some("the disk is full"));
        assert!(done.exists.is_empty());
        assert_eq!(tree(&dir), ["a.txt", "c.txt"]);

        // A replace that fails leaves the file that was there.
        std::fs::write(dir.join("b.txt"), b"mine").unwrap();
        let done = save_with(&dir, &files, true, &half_of(b"broken")).unwrap();
        assert_eq!(done.saved, ["a.txt", "c.txt"]);
        assert_eq!(done.failed, ["b.txt"]);
        assert_eq!(std::fs::read(dir.join("b.txt")).unwrap(), b"mine");
        assert_eq!(tree(&dir), ["a.txt", "b.txt", "c.txt"], "no temporary file");
        let _ = std::fs::remove_dir_all(&dir);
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
        let names = plain(&save_names(&raws));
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
