//! Every window's place, one arrangement per monitor set-up: the policy behind `windows.json`.
//!
//! The ask: an operator who builds boards and pops windows out onto three monitors needs each
//! window back where it was at the next start, and back on the shack's monitors after a day away
//! with the laptop alone. The box of ONE window on ONE set of monitors was already remembered
//! ([`super::restore_in_frame`], [`super::capture`]); what this module adds is the filing around
//! it:
//!
//! * **A monitor set-up** is the monitors attached, as a set: each one's pixel size, position on
//!   the desktop and scale factor ([`setup_key`]). Names are kept beside it, never in the key:
//!   they are the least stable part (on Windows the adapter's output number, elsewhere a model
//!   string two identical monitors share).
//! * **One arrangement per set-up.** Recording a window in one set-up never touches another, so
//!   the laptop's arrangement cannot overwrite the shack's ([`WindowsFile::record`]).
//! * **A set-up not seen before** takes each window's place from the most recently used
//!   arrangement that has it ([`WindowsFile::find`]): on the same monitor at its new desktop
//!   position when that monitor is still here ([`Origin::Moved`]), or, when it is gone, on the
//!   monitor the main window is on, stepped one title bar down and right from the window before
//!   it so no two land exactly on top of each other ([`Origin::Lost`], [`stepped`]).
//! * **Which windows were open at the quit** ([`Placement::open`], [`WindowsFile::mark_open`],
//!   [`WindowsFile::reopen_list`]), so the shell can offer them back at the next start.
//!
//! **Clamped on load, every time** (CLAUDE.md, "UI layout contract"). Nothing here replaces the
//! open-time check: every place that leaves this file for a real window goes through
//! [`super::restore_in_frame`] against the monitors present ([`place`]). The pick, the derive and
//! the stepped fallback sit in front of it, never instead of it.
//!
//! Pure, like its parent: the shell transcribes the monitors and the live window and applies the
//! answer. Units are logical px for a window's box (as everywhere in this module's parent) and
//! physical px for a monitor's rectangle (as the operating system reports it).

use super::{
    capture, is_plausible, lands_on, restore_in_frame, Restored, WindowGeometry, WorkArea,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;
use std::time::{Duration, Instant};

/// The file format this code reads and writes. A file of a newer version is left alone entirely.
pub const VERSION: u32 = 1;

/// The most set-ups kept. The least recently used goes first; the one in use never does.
pub const MAX_SETUPS: usize = 12;

/// One title bar, in logical px: how far each window placed by the fallback is stepped down and
/// right from the one before it, so every title bar can be seen and grabbed.
pub const STEP: f64 = 32.0;

/// Windows stepped down one column before the next column starts to the right of it.
pub const STEPS_PER_COLUMN: usize = 6;

/// How long a window must stay still after a move or resize before its place is recorded.
pub const SETTLE: Duration = Duration::from_secs(2);

/// One monitor of a set-up: its whole rectangle on the desktop in PHYSICAL px (not the work
/// area: a taskbar moved is the same set-up), its scale factor, and its name as a tie-breaker.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Monitor {
    #[serde(default)]
    pub name: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub scale: f64,
}

impl Monitor {
    fn sf(&self) -> f64 {
        if self.scale > 0.0 && self.scale.is_finite() {
            self.scale
        } else {
            1.0
        }
    }

    /// The top-left corner in logical px, the unit a window's place is in.
    fn corner(&self) -> (f64, f64) {
        (self.x / self.sf(), self.y / self.sf())
    }

    /// This monitor's whole rectangle as a [`WorkArea`], for the landing test.
    fn as_area(&self) -> WorkArea {
        WorkArea {
            x: self.x,
            y: self.y,
            w: self.w,
            h: self.h,
            scale: self.scale,
        }
    }
}

/// A monitor attached now, as the shell reads it: the monitor itself and its work area (the
/// part a window may use, taskbar excluded), which is what the open-time check caps against.
#[derive(Debug, Clone, PartialEq)]
pub struct Screen {
    pub monitor: Monitor,
    pub work: WorkArea,
}

/// A window's place in one set-up. Its box is today's record, unchanged ([`WindowGeometry`],
/// flattened, so the box reads as `window-main.json` always did); the rest rides beside it.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct Placement {
    #[serde(flatten)]
    pub geom: WindowGeometry,
    /// The operator asked this window to stay behind other windows.
    #[serde(default)]
    pub behind: bool,
    /// The operator pinned this window in front of other windows.
    #[serde(default)]
    pub on_top: bool,
    /// Index into the set-up's monitors of the one the window's top-left was on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub monitor: Option<usize>,
    /// Whether the window was open when Nexus last quit (or, after a crash, when it was last
    /// moved): the windows to offer back at the next start.
    #[serde(default)]
    pub open: bool,
    /// The band map's edge dock, `left` or `right`; empty for every other window.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub dock: String,
}

/// One monitor set-up and every window's place in it.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Setup {
    /// When this set-up was last recorded in, seconds since the epoch: the cap drops the oldest,
    /// and the open list is read from the newest.
    #[serde(default)]
    pub last_used: u64,
    /// The monitors, sorted as [`setup_key`] sorts them; [`Placement::monitor`] indexes this.
    #[serde(default)]
    pub monitors: Vec<Monitor>,
    #[serde(default)]
    pub windows: BTreeMap<String, Placement>,
}

/// The whole of `windows.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WindowsFile {
    pub version: u32,
    #[serde(default)]
    pub setups: BTreeMap<String, Setup>,
}

impl Default for WindowsFile {
    fn default() -> Self {
        WindowsFile {
            version: VERSION,
            setups: BTreeMap::new(),
        }
    }
}

/// What reading `windows.json` found.
#[derive(Debug, Clone, PartialEq)]
pub enum Loaded {
    /// No file: the first start with this feature, which migrates the old per-window files.
    Missing,
    /// A torn, empty, hand-broken or older-than-known file: nothing saved. It is written over
    /// the next time a window is recorded.
    Unusable,
    /// A file from a newer Nexus: nothing saved, and never written over (that version's places
    /// stay as it left them).
    Newer,
    /// A file that is there but could not be read just now (another program holding it, a
    /// permission): nothing to read, and never written over, since it may hold every place.
    Unreadable(String),
    File(WindowsFile),
}

/// Read the file's text. Never an error: anything that is not a version-1 file is nothing saved.
pub fn parse(text: &str) -> Loaded {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(text) else {
        return Loaded::Unusable;
    };
    match value.get("version").and_then(serde_json::Value::as_u64) {
        Some(v) if v > u64::from(VERSION) => Loaded::Newer,
        Some(v) if v == u64::from(VERSION) => serde_json::from_value(value)
            .map(Loaded::File)
            .unwrap_or(Loaded::Unusable),
        _ => Loaded::Unusable,
    }
}

/// Read `path`. A missing file is [`Loaded::Missing`]; one that cannot be read is
/// [`Loaded::Unreadable`]; bytes that are not text are [`Loaded::Unusable`].
pub fn load(path: &Path) -> Loaded {
    match std::fs::read(path) {
        Ok(bytes) => String::from_utf8(bytes)
            .map(|text| parse(&text))
            .unwrap_or(Loaded::Unusable),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Loaded::Missing,
        Err(e) => Loaded::Unreadable(e.to_string()),
    }
}

/// Write the file whole, through a temporary file renamed over it: one file now holds every
/// window's place, so a write torn by a power cut must not lose them all. The temporary file is
/// flushed to the disk before the rename, or a power cut could leave the name on a file with
/// nothing in it; on Unix the folder is flushed after it, so the rename itself is kept.
pub fn save(path: &Path, file: &WindowsFile) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let json = serde_json::to_string_pretty(file).map_err(std::io::Error::other)?;
    let tmp = path.with_extension("json.tmp");
    let mut out = std::fs::File::create(&tmp)?;
    out.write_all(json.as_bytes())?;
    out.sync_all()?;
    drop(out);
    std::fs::rename(&tmp, path)?;
    #[cfg(unix)]
    if let Some(dir) = path.parent() {
        let dir = if dir.as_os_str().is_empty() {
            Path::new(".")
        } else {
            dir
        };
        std::fs::File::open(dir)?.sync_all()?;
    }
    Ok(())
}

/// The monitors attached now, sorted the way a set-up stores them: by desktop position, then by
/// what they are, so the same monitors give the same list whatever order the system lists them.
pub fn monitors_of(screens: &[Screen]) -> Vec<Monitor> {
    let mut all: Vec<Monitor> = screens.iter().map(|s| s.monitor.clone()).collect();
    all.sort_by(|a, b| {
        (a.x, a.y, a.w, a.h, a.scale)
            .partial_cmp(&(b.x, b.y, b.w, b.h, b.scale))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.name.cmp(&b.name))
    });
    all
}

/// The set-up's key: each monitor (as [`monitors_of`] sorts them) written `WxH@X,Y*scale`,
/// joined by `|`. Names are never in it.
pub fn setup_key(monitors: &[Monitor]) -> String {
    monitors
        .iter()
        .map(|m| {
            format!(
                "{}x{}@{},{}*{:.2}",
                m.w.round() as i64,
                m.h.round() as i64,
                m.x.round() as i64,
                m.y.round() as i64,
                m.scale
            )
        })
        .collect::<Vec<_>>()
        .join("|")
}

/// The monitor a box's top-left is on, by the same landing test the open-time check uses.
fn monitor_under(monitors: &[Monitor], g: &WindowGeometry) -> Option<usize> {
    monitors.iter().position(|m| lands_on(g, &m.as_area()))
}

fn same(a: f64, b: f64) -> bool {
    (a - b).abs() < 0.01
}

/// For each monitor of an old set-up, the monitor attached now that is it, one to one: a monitor
/// attached now is never two old ones. A candidate has the same pixel size; the closest pairs are
/// taken first, closeness being the same scale, then the same desktop position, then the same
/// name, then set-up order. A scale change alone keeps the monitor (its arrangement is derived
/// from the old one); a different pixel size is a different monitor. So with one of two identical
/// monitors unplugged, the one still attached is the twin that is still in its place, and the
/// other twin is gone, rather than both landing on it.
fn matching(old: &[Monitor], now: &[Monitor]) -> Vec<Option<usize>> {
    let mut pairs: Vec<((bool, bool, bool), usize, usize)> = Vec::new();
    for (j, o) in old.iter().enumerate() {
        for (i, m) in now.iter().enumerate() {
            if same(m.w, o.w) && same(m.h, o.h) {
                let closeness = (
                    !same(m.scale, o.scale),
                    !(same(m.x, o.x) && same(m.y, o.y)),
                    o.name.is_empty() || m.name != o.name,
                );
                pairs.push((closeness, j, i));
            }
        }
    }
    pairs.sort();
    let mut to = vec![None; old.len()];
    let mut taken = vec![false; now.len()];
    for (_, j, i) in pairs {
        if to[j].is_none() && !taken[i] {
            to[j] = Some(i);
            taken[i] = true;
        }
    }
    to
}

/// Where a window's place came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origin {
    /// Recorded in this very set-up.
    Exact,
    /// Derived from another set-up: its monitor is here, at another position or scale, and the
    /// window keeps its offset from that monitor's corner.
    Moved,
    /// Derived from another set-up whose monitor for this window is not attached: the shell
    /// places it by the fallback ([`stepped`]).
    Lost,
}

/// A window's place for the monitors attached now, and where it came from.
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub placement: Placement,
    pub origin: Origin,
}

/// A window's place from another set-up, moved onto the monitors attached now.
fn derive(src: &Setup, p: &Placement, now: &[Monitor]) -> Found {
    let old = p
        .monitor
        .filter(|&j| j < src.monitors.len())
        .or_else(|| monitor_under(&src.monitors, &p.geom));
    let Some((old, i)) =
        old.and_then(|j| matching(&src.monitors, now)[j].map(|i| (&src.monitors[j], i)))
    else {
        return Found {
            placement: p.clone(),
            origin: Origin::Lost,
        };
    };
    let (ox, oy) = old.corner();
    let (nx, ny) = now[i].corner();
    Found {
        placement: Placement {
            geom: WindowGeometry {
                x: nx + (p.geom.x - ox),
                y: ny + (p.geom.y - oy),
                ..p.geom
            },
            monitor: Some(i),
            ..p.clone()
        },
        origin: Origin::Moved,
    }
}

impl WindowsFile {
    /// `name`'s place for the monitors attached now: this set-up's own record when it has a box;
    /// otherwise derived from the most recently used set-up that has one; otherwise this set-up's
    /// record without a box (it may still say the window stays behind or is pinned), or `None`
    /// for a window never recorded at all.
    ///
    /// The stay-behind and pin choices always come from this set-up's record when there is one.
    pub fn find(&self, screens: &[Screen], name: &str) -> Option<Found> {
        let now = monitors_of(screens);
        let key = setup_key(&now);
        let own = self.setups.get(&key).and_then(|s| s.windows.get(name));
        if let Some(p) = own.filter(|p| is_plausible(&p.geom)) {
            return Some(Found {
                placement: p.clone(),
                origin: Origin::Exact,
            });
        }
        let source = self
            .setups
            .iter()
            .filter(|(k, _)| **k != key)
            .filter_map(|(_, s)| {
                s.windows
                    .get(name)
                    .filter(|p| is_plausible(&p.geom))
                    .map(|p| (s, p))
            })
            .max_by_key(|(s, _)| s.last_used);
        match source {
            Some((s, p)) => {
                let mut found = derive(s, p, &now);
                if let Some(own) = own {
                    found.placement.behind = own.behind;
                    found.placement.on_top = own.on_top;
                    found.placement.open = own.open;
                }
                Some(found)
            }
            None => own.map(|p| Found {
                placement: p.clone(),
                origin: Origin::Exact,
            }),
        }
    }

    /// The set-up for these monitors, made if new, marked as used `now`.
    fn setup_mut(&mut self, now_monitors: Vec<Monitor>, now: u64) -> (&mut Setup, String) {
        let key = setup_key(&now_monitors);
        let setup = self.setups.entry(key.clone()).or_default();
        setup.monitors = now_monitors;
        setup.last_used = setup.last_used.max(now);
        (setup, key)
    }

    /// Drop the least recently used set-ups down to [`MAX_SETUPS`], never `keep`.
    fn cap(&mut self, keep: &str) {
        while self.setups.len() > MAX_SETUPS {
            let oldest = self
                .setups
                .iter()
                .filter(|(k, _)| k.as_str() != keep)
                .min_by_key(|(_, s)| s.last_used)
                .map(|(k, _)| k.clone());
            match oldest {
                Some(k) => {
                    self.setups.remove(&k);
                }
                None => break,
            }
        }
    }

    /// Record `name`'s live box in the set-up attached now, by the main window's rule
    /// ([`super::capture`]: minimised writes nothing, maximised keeps the restore box). `open`
    /// sets whether it counts as open (`None` leaves it). The stay-behind, pin and dock choices
    /// ride over from its place as [`find`](Self::find) gives it. `false` when nothing was
    /// written: minimised, an unbelievable box, or no monitor to file it under.
    pub fn record(
        &mut self,
        screens: &[Screen],
        name: &str,
        cur: WindowGeometry,
        minimized: bool,
        open: Option<bool>,
        now: u64,
    ) -> bool {
        let monitors = monitors_of(screens);
        if monitors.is_empty() {
            return false;
        }
        let found = self.find(screens, name);
        let prev = found
            .as_ref()
            .filter(|f| f.origin != Origin::Lost && is_plausible(&f.placement.geom))
            .map(|f| f.placement.geom);
        let Some(geom) = capture(prev, cur, minimized) else {
            return false;
        };
        let base = found.map(|f| f.placement).unwrap_or_default();
        let monitor = monitor_under(&monitors, &geom);
        let (setup, key) = self.setup_mut(monitors, now);
        setup.windows.insert(
            name.to_string(),
            Placement {
                geom,
                monitor,
                open: open.unwrap_or(base.open),
                ..base
            },
        );
        self.cap(&key);
        true
    }

    /// Change `name`'s flags (stay behind, pin, dock, open) in every set-up that holds it, and in
    /// the set-up attached now (with no box, if it was never recorded here). A choice the
    /// operator makes is theirs on every set of monitors, not only this one.
    pub fn set_flags(
        &mut self,
        screens: &[Screen],
        name: &str,
        now: u64,
        change: impl Fn(&mut Placement),
    ) {
        let monitors = monitors_of(screens);
        let base = self.find(screens, name).map(|f| f.placement);
        for setup in self.setups.values_mut() {
            if let Some(p) = setup.windows.get_mut(name) {
                change(p);
            }
        }
        if monitors.is_empty() {
            return;
        }
        let (setup, key) = self.setup_mut(monitors, now);
        setup.windows.entry(name.to_string()).or_insert_with(|| {
            let mut p = Placement {
                geom: WindowGeometry::default(),
                monitor: None,
                ..base.unwrap_or_default()
            };
            change(&mut p);
            p
        });
        self.cap(&key);
    }

    /// The quit: the windows in `open` are the ones open as it began, and every other window of
    /// the set-up attached now is closed. Taken BEFORE the main window's close closes the rest,
    /// so that cascade is never read as the operator closing them.
    pub fn mark_open(&mut self, screens: &[Screen], open: &[String], now: u64) {
        let monitors = monitors_of(screens);
        if monitors.is_empty() {
            return;
        }
        let bases: Vec<(String, Option<Placement>)> = open
            .iter()
            .map(|n| (n.clone(), self.find(screens, n).map(|f| f.placement)))
            .collect();
        let (setup, key) = self.setup_mut(monitors, now);
        for (name, p) in setup.windows.iter_mut() {
            p.open = open.contains(name);
        }
        for (name, base) in bases {
            setup.windows.entry(name).or_insert_with(|| Placement {
                geom: WindowGeometry::default(),
                monitor: None,
                open: true,
                ..base.unwrap_or_default()
            });
        }
        self.cap(&key);
    }

    /// The windows that were open at the last quit: those marked open in the most recently used
    /// set-up (the one the quit was in, whatever is attached now), in name order.
    ///
    /// Read it as a start begins, before that run records anything: the main window's first
    /// record on another set of monitors makes that set-up the most recently used.
    pub fn reopen_list(&self) -> Vec<String> {
        self.setups
            .values()
            .max_by_key(|s| s.last_used)
            .map(|s| {
                s.windows
                    .iter()
                    .filter(|(_, p)| p.open)
                    .map(|(n, _)| n.clone())
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Remove every window `gone` names, from every set-up (a board that was deleted). Says how
    /// many records went.
    pub fn forget(&mut self, gone: impl Fn(&str) -> bool) -> usize {
        let mut n = 0;
        for setup in self.setups.values_mut() {
            let before = setup.windows.len();
            setup.windows.retain(|name, _| !gone(name));
            n += before - setup.windows.len();
        }
        n
    }
}

/// The first `windows.json`, from the records the previous version kept one file a window:
/// filed under the set-up attached at this start, every field kept, none open (the Needed board's
/// own tick still decides whether it opens). `None` with no monitor to file them under, or nothing
/// to migrate.
pub fn migrated(
    old: Vec<(String, Placement)>,
    screens: &[Screen],
    now: u64,
) -> Option<WindowsFile> {
    let monitors = monitors_of(screens);
    if monitors.is_empty() || old.is_empty() {
        return None;
    }
    let mut file = WindowsFile::default();
    let windows = old
        .into_iter()
        .map(|(name, p)| {
            let monitor = monitor_under(&monitors, &p.geom);
            (
                name,
                Placement {
                    monitor,
                    open: false,
                    ..p
                },
            )
        })
        .collect();
    let (setup, _) = file.setup_mut(monitors, now);
    setup.windows = windows;
    Some(file)
}

/// Where the `n`th window placed by the fallback goes (counting from 0) on `work`, the main
/// window's monitor: a title bar in from the top-left corner, each further one a title bar down
/// and right of the last, [`STEPS_PER_COLUMN`] to a column and then a fresh column to the right.
/// Its own size, cut so the whole window fits from there, never under `min`. Logical px.
pub fn stepped(
    g: &WindowGeometry,
    work: &WorkArea,
    n: usize,
    min: (f64, f64),
    frame: (f64, f64),
) -> WindowGeometry {
    let sf = if work.scale > 0.0 { work.scale } else { 1.0 };
    let (left, top) = (work.x / sf, work.y / sf);
    let (lw, lh) = work.logical_size();
    let row = n % STEPS_PER_COLUMN;
    // Columns three title bars apart, wrapping before they reach the middle of the screen, so a
    // large number of windows can never march off the right edge.
    let columns = ((lw / 2.0) / (STEP * 3.0)).floor().max(1.0) as usize;
    let col = (n / STEPS_PER_COLUMN) % columns;
    let x = left + STEP * (row + 1) as f64 + STEP * 3.0 * col as f64;
    let y = top + STEP * (row + 1) as f64;
    let (fx, fy) = (frame.0.max(0.0), frame.1.max(0.0));
    WindowGeometry {
        w: g.w.min(left + lw - x - fx).max(min.0),
        h: g.h.min(top + lh - y - fy).max(min.1),
        x,
        y,
        maximized: g.maximized,
    }
}

/// What to apply when opening a window from its [`Found`] place: the open-time check
/// ([`super::restore_in_frame`]) against the monitors attached now, always. A place whose monitor
/// is gone goes first to the fallback position on `lost_on` (the main window's work area and this
/// window's turn in the fallback); with no `lost_on` its old position is checked like any other
/// and dropped, which centres it. `None` leaves the window at its default box.
pub fn place(
    found: Option<&Found>,
    screens: &[Screen],
    primary: Option<WorkArea>,
    lost_on: Option<(WorkArea, usize)>,
    min: (f64, f64),
    frame: (f64, f64),
) -> Option<Restored> {
    let found = found?;
    let works: Vec<WorkArea> = screens.iter().map(|s| s.work).collect();
    let mut g = found.placement.geom;
    if let (Origin::Lost, Some((work, n))) = (found.origin, lost_on) {
        if is_plausible(&g) {
            g = stepped(&g, &work, n, min, frame);
        }
    }
    restore_in_frame(Some(g), &works, primary, min, frame)
}

/// The two-second recording timer: a window's place is recorded once it has been still for
/// [`SETTLE`] after a move or resize, so a crash or a power cut loses nothing, and a drag writes
/// once rather than once per frame.
#[derive(Debug, Default)]
pub struct Settle {
    last: BTreeMap<String, Instant>,
}

impl Settle {
    /// A window was moved or resized at `at`.
    pub fn note(&mut self, label: &str, at: Instant) {
        self.last.insert(label.to_string(), at);
    }

    /// The windows still for [`SETTLE`] by `now`, each given once and then forgotten until it
    /// moves again.
    pub fn due(&mut self, now: Instant) -> Vec<String> {
        let ready: Vec<String> = self
            .last
            .iter()
            .filter(|(_, &at)| now.saturating_duration_since(at) >= SETTLE)
            .map(|(l, _)| l.clone())
            .collect();
        for l in &ready {
            self.last.remove(l);
        }
        ready
    }

    /// Whether any window is waiting to settle.
    pub fn is_empty(&self) -> bool {
        self.last.is_empty()
    }
}

#[cfg(test)]
mod tests;
