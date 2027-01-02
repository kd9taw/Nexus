# Install & Verify

Everything you need to install Nexus, verify the download, upgrade, uninstall, and
know where your data lives. Windows is written out step by step below; Linux and
Raspberry Pi are packaged too and are covered where they differ. If you just want to
get on the air, the [Quick Start](quick-start.md) covers install in three paragraphs;
come here for the complete picture.

---

## What you need

- **Windows 10 or 11, 64-bit (x64)**, or **Linux**, or a **Mac running macOS 12 or later**, Apple
  Silicon (M-series) or Intel, or a **64-bit Raspberry Pi** (Pi 3/4/5). All four platforms build
  from the same tree and ship together every release. A Mac takes the `.dmg` for its chip:
  `_aarch64.dmg` for Apple Silicon, `_x64.dmg` for Intel (Apple menu ▸ About This Mac shows the chip). On a slower Pi, **Settings ▸ FT8 and FT4 ▸ Decode depth ▸
  Fast** keeps FT8 and FT4 decoding in real time.
- **On a PC, Linux means Ubuntu 22.04 or newer** — Mint 21 and later, Debian 12 (bookworm)
  and 13 (trixie), Fedora 36+, and anything else built on a C library of at least that
  vintage. Both PC Linux files are built on Ubuntu 22.04, and the AppImage does not change
  this: an AppImage carries the application's own libraries but not the system C library, so
  it needs the same minimum the `.deb` does. On something older — Ubuntu 20.04, or Debian 11 —
  the package installs without complaint and then the app does not start, which is a poor way
  to find out. Check with `ldd --version`: you need 2.35 or higher. The two Raspberry Pi packages
  are separate and each names the Pi OS it is built for.
- **A radio with CAT + audio**, or a network rig (FlexRadio, remote `rigctld`).
  You can install and explore without a radio — the wizard and every panel open —
  but you need a rig connected to transmit.
- **Nothing else to install on Windows.** The installer bundles the **WebView2**
  runtime and **Hamlib** (`rigctld.exe` plus its DLLs), so CAT and rotor control work
  offline out of the box. There is no separate Hamlib, WebView2, or driver download for
  supported radios. (USB bridge-chip drivers are the one exception — see
  [Troubleshooting → drivers](guide/troubleshooting.md#driver-hint-usb-bridge-chip-detected-but-the-rig-wont-open).)
  The same is true on **Linux, the Pi and macOS** since 1.9.0: Hamlib rides inside
  the download, so there is nothing to apt-install or brew-install. If Nexus's own
  copy ever fails to start it falls back to a system Hamlib, and it searches the
  Homebrew/MacPorts prefixes itself — no PATH setup needed.

The installer is roughly **250 MB** because it carries the WebView2 runtime,
Hamlib, and the DSP stack so a bare PC works with no internet. Expect the
WebView2 step to take a few quiet minutes — that is normal, let it finish.

---

## Download

Six installer files ship per release (alongside them the release page also carries
the self-updater's own artifacts and the `SHA256SUMS` list — this table is the
files you download by hand):

| File | Platform |
|---|---|
| `Nexus_<version>_x64-setup.exe` | Windows 10/11 x64 — NSIS, per-user, bundles WebView2 and Hamlib |
| `Nexus_<version>_aarch64.dmg` | macOS 12+ on Apple Silicon — signed + notarized; bundles Hamlib |
| `Nexus_<version>_x64.dmg` | macOS 12+ on an Intel Mac — signed + notarized; bundles Hamlib |
| `Nexus_<version>_amd64.AppImage` | Linux on a PC, portable — one file, updates itself in place (Ubuntu 22.04 or newer) |
| `Nexus_<version>_pc_amd64.deb` | Debian / Ubuntu on a PC (Ubuntu 22.04 / Debian 12 or newer) |
| `Nexus_<version>_pi_arm64_bookworm.deb` | Raspberry Pi OS bookworm, 64-bit |
| `Nexus_<version>_pi_arm64_trixie.deb` | Raspberry Pi OS trixie, 64-bit |

The `.deb` names changed at 1.0.0. Before that the PC and Pi packages were told apart
only by `amd64` versus `arm64`, so picking the right one meant already knowing that
`amd64` means "PC" here. They say `pc` and `pi` now, and the two Pi files name the Pi
OS base they are built against — match yours (`cat /etc/os-release`).

**Which `.deb` is yours:** run `dpkg --print-architecture`. `amd64` (any Intel/AMD PC,
including one running Debian 13 "trixie") takes `_pc_amd64.deb`; `arm64` (a Raspberry Pi
or other ARM board) takes the `_pi_arm64_` file for your base. The Pi files are for ARM
only, even the one named trixie — on a PC, apt rejects them with every library "not
installable".

Get them from:

- **GitHub Releases:** <https://github.com/kd9taw/Nexus/releases/latest>
- **SourceForge:** <https://sourceforge.net/projects/nexus-ham-radio/files/latest/download>

Both host the identical binary and its SHA-256 checksum. Use whichever is faster
for you.

---

## Verify the download

Because the installer is **unsigned** (see the next section), verifying the
checksum is the way to confirm you have an untampered copy. Each release publishes
a `SHA-256` alongside the `.exe`.

In PowerShell, from the folder where you saved the installer:

```powershell
Get-FileHash .\Nexus_<version>_x64-setup.exe -Algorithm SHA256
```

On macOS or Linux, in a terminal:

```sh
shasum -a 256 Nexus_<version>_aarch64.dmg
```

Compare the printed hash against the value on the release page — they must match
exactly (case doesn't matter). If they differ, delete the file and download again
from the official source above.

<!-- TODO: capture screenshot — the GitHub release page showing the Nexus installer asset and its published SHA-256 checksum -->

---

## Install and the SmartScreen warning

Run the installer. The published Windows and Linux binaries are cross-compiled and
**unsigned**, so Windows SmartScreen shows a blue *"Windows protected your PC"* dialog.
This is expected for an unsigned installer and does not indicate a problem with the
file — which is exactly why the SHA-256 check above is worth doing. (The macOS DMG is
the exception: it is signed and notarized, so Gatekeeper opens it without a warning —
see the macOS section below.)

Click **More info**, then **Run anyway**.

<!-- TODO: capture screenshot — Windows SmartScreen "Windows protected your PC" dialog with More info expanded, showing the Run anyway button -->

If you would rather avoid the prompt entirely, you can
[build from source](../WINDOWS.md) instead.

### Where it installs

Nexus installs **per-user** — no administrator rights, no system-wide changes. The
program files land under your user profile (`%LOCALAPPDATA%\Programs\` for the
default NSIS per-user install), and a Start-menu entry is created for your account
only.

### macOS

The DMG is **signed and notarized**, so there is no Gatekeeper warning to click
through:

1. Open `Nexus_<version>_aarch64.dmg` (Apple Silicon) or `Nexus_<version>_x64.dmg` (Intel).
2. Drag **Nexus** into **Applications**, then eject the disk image.
3. Launch Nexus from Applications (or Spotlight). Running it from inside the mounted
   disk image works once, but self-update needs the app in Applications, so move it
   first.
4. CAT rig control needs nothing else installed — Hamlib is inside the app since
   1.9.0.

On first launch macOS asks for **microphone access** — that is the rig's RX audio
path; Nexus decodes nothing without it. If you declined it, re-enable it under
**System Settings ▸ Privacy & Security ▸ Microphone** and relaunch.

**If your rig is on the network** (a FlexRadio, or `rigctld` on another machine),
macOS 15 also gates that behind the **Local Network** permission — and Nexus does
not yet ship the usage string that asks for it, so you may get no prompt at all.
A denial is silent, not an error: Detect finds nothing on the LAN and CAT reports
that nothing answered. Check **System Settings ▸ Privacy & Security ▸ Local
Network**, enable **Nexus** if it is listed, and relaunch. A rig on `127.0.0.1`
is unaffected.

### Chromebook (ChromeOS Linux)

Nexus runs on a Chromebook inside the ChromeOS Linux container, using the AppImage.
Nothing about this is officially supported — the notes below come from Pete-the-Geek,
who worked the whole procedure out and posted it in the discussions. Three things trip
people up, and none of them are Nexus itself:

**The container ships an old Debian.** ChromeOS Linux still installs Bookworm, which is
older than Nexus needs. Upgrade the container to Trixie first (`sudo apt dist-upgrade`
after switching your apt sources), then install the pieces the AppImage expects:

```
sudo apt install -y gnome-keyring dbus-x11 pavucontrol alsa-utils
```

**Saved passwords need a keyring that is actually running.** The container starts
without a session bus or an unlocked keyring, so Nexus has nowhere to put your logbook
and cluster credentials and secure storage fails. Start both in your `~/.bashrc`:

```
if [ -z "$DBUS_SESSION_BUS_ADDRESS" ]; then
    eval $(dbus-launch --sh-syntax)
fi
eval $(echo -n "" | gnome-keyring-daemon --start --components=secrets 2>/dev/null)
export DBUS_SESSION_BUS_ADDRESS
```

Then launch with `--no-sandbox`, which the container requires.

**Your radio has to be handed to the container.** Share the rig's USB device with Linux
from ChromeOS settings, and add yourself to `dialout` (`sudo adduser $USER dialout`) so
the serial port is readable — log out and back in for that to take.

Audio is the fiddly part. If the rig's USB CODEC does not reach the container, clearing
`~/.config/pulse` and using `pavucontrol` to pick the right capture device usually sorts
it. On some Chromebooks the opposite works better: leave the CODEC with ChromeOS, make it
the default device there, and turn system sounds off so nothing else transmits into your
radio.

---

## Upgrading

**Nexus updates itself on Windows, on macOS, and on the Linux AppImage.** A new version
downloads quietly in the background and then offers to install. Nothing installs
behind your back and nothing happens on a schedule: the button waits for you, and it
stands down while you are transmitting, tuning, in a contact or running CQ, and tells
you which — restarting mid-contact would lose the contact. Every update is signed and
verified before it is applied, and an altered installer is refused.

**The `.deb` packages are managed by your package system** — the PC one and both
Raspberry Pi ones. Nexus notifies you that a new version exists rather than replacing
a file apt owns.

To upgrade by hand at any time, download the newer file and install it over the
existing version. Your settings and logbook live in a separate location (below) and
are left untouched, so upgrading never disturbs your data — 1.0.0 installs over 0.27.0
and reads your existing log, settings and layouts as they are.

To confirm you're on the build you expect, check the build hash in the Settings
header against the release you installed.

---

## Uninstalling

On Windows, uninstall from **Settings ▸ Apps ▸ Installed apps** (or the Start-menu
uninstaller) like any other program. On macOS, drag **Nexus** from Applications to
the Trash. On Linux and the Pi, remove the package with
your package manager (`apt remove`), or delete the AppImage file. Every route removes
the program files but **leaves your data** — settings and logbook — in place, so
reinstalling later picks up exactly where you left off. If you want a truly clean
removal, delete the data folders below by hand after uninstalling.

---

## Where your data lives

Windows keys off `%APPDATA%`; macOS, Linux and Raspberry Pi key off `$XDG_CONFIG_HOME`,
which is `~/.config` unless you have set it. The folder is called `tempo` everywhere,
from the app's original name. Yes, on a Mac that means `~/.config/tempo`, not
`~/Library/Application Support` — deliberate, so a settings backup restores across
platforms. `~/.config` is hidden in Finder: press **⌘⇧.** in an Open dialog, or use
**Go ▸ Go to Folder…**.

| What | Windows | macOS / Linux / Raspberry Pi | Notes |
|---|---|---|---|
| Settings | `%APPDATA%\tempo\settings.json` | `~/.config/tempo/settings.json` | JSON, camelCase keys; partial files merge with defaults, so it's safe to hand-edit |
| **Logbook** | `%APPDATA%\tempo\log.sqlite3` | `~/.config/tempo/log.sqlite3` | The logbook itself, a database. Never copy it while Nexus is running |
| **Logbook, as ADIF** | `%APPDATA%\tempo\log.adi` | `~/.config/tempo/log.adi` | ADIF 3.1.8 — every contact, kept up to date a moment after each change. **This is the file to back up** |
| Logbook backups | `%APPDATA%\tempo\backups\` | `~/.config/tempo/backups/` | Dated copies of `log.adi` Nexus takes by itself — see [Restoring the logbook](#restoring-the-logbook-from-a-backup-copy) |
| Received-audio recordings | `%APPDATA%\tempo\recordings\` | `~/.config/tempo/recordings/` | Only if you enable audio saving; can get large |
| UI state | `%LOCALAPPDATA%\com.kd9taw.tempo\` | the webview's own store for `com.kd9taw.tempo` | Theme, UI scale, panel layout, wizard-seen flag, board filters |

Running a second instance against a second radio puts its settings in a
profile-suffixed folder beside the first (`tempo-<profile>`), and both instances
share the one logbook. `NEXUS_DATA_DIR` moves that shared logbook somewhere
else for a multi-PC shack. **Keep it on a drive inside the computer.** Nexus keeps
the logbook in a database, and a database on a network drive can be damaged by the
way file locking works across a network, so choosing one in Settings is refused; a
network drive already in use is reported in Settings rather than moved for you.

Two things worth understanding:

- **Your contacts are the irreplaceable part.** Everything else can be rebuilt or
  re-entered; your contacts can't. They live in `log.sqlite3`, and Nexus keeps
  `log.adi` beside it as a plain ADIF copy of every contact, up to date a moment
  after each change. Back up `log.adi`: any logger can read it, it is safe to copy
  while Nexus is running (the database is not), and Nexus rebuilds its database from
  it when you restore.
- **UI preferences don't roam with settings.** Theme, UI scale, and layout live in the
  webview's own store — WebView2 on Windows, WKWebView on macOS, WebKitGTK on Linux
  and the Pi — not in
  `settings.json`. Copying `settings.json` to another machine carries your rig and
  station config but not your theme or window layout, and clearing that store resets
  them to defaults.

Credentials for online services (LoTW, QRZ, ClubLog, eQSL, HRDLog) are **not** in
any of these files — they live in the OS keychain (Windows Credential Manager, the
macOS Keychain, or the Secret Service keyring on Linux and the Pi) and are never
written to config or logs.

---

## Backing up

Before a reinstall, a PC migration, or just periodically, copy:

- `log.adi` — every contact in your logbook, as ADIF (**the important one**)
- `settings.json` — your rig/station config, to save re-entering it

Both live in `%APPDATA%\tempo\` on Windows and `~/.config/tempo/` on macOS, Linux
and the Pi. To restore onto a fresh install, install Nexus, then drop those files back into
that folder before launching: the first launch turns `log.adi` into the logbook database.
Online-service credentials will need to be re-entered from Settings, since they don't leave
the origin machine's keychain.

### Restoring the logbook from a backup copy

Nexus keeps copies of its own beside the logbook:

- **`backups/`** — dated copies of `log.adi` (`log-YYYYMMDD-HHMMSS.adi`): at most one a
  day while the log changes, and one more whenever a change is about to make the log
  *smaller* (a delete, a purge) — those end in `-shrink.adi`. The folder keeps up to ten,
  and at most four times the size of your `log.adi` (never less than 64 MB), oldest first
  out.
- **`log.adi.pre-sqlite`** — your log as it was before Nexus first moved it into the
  database, kept for good.

To go back to one of them — or to a copy of `log.adi` you made yourself:

1. Quit Nexus.
2. In the data folder, make a new folder (say `before-restore`) and **move** `log.sqlite3`
   into it, with `log.sqlite3-wal` and `log.sqlite3-shm` if they are there. Move them, don't
   delete them: they are how you undo the restore.
3. Copy the backup you want over `log.adi` — for example `backups/log-20260920-120000.adi`.
4. Start Nexus. It turns `log.adi` into a new logbook database, as it did the first time,
   and the start-up screen says so while it works.

Contacts logged after that copy was taken are not in the restored log. To undo the restore,
quit Nexus and move the files from `before-restore` back, replacing the new ones.

**Putting a copy over `log.adi` with the database still in place does not restore it.**
An export from any logger, Nexus included, is taken in the way the Logbook's Import does,
adding the contacts the database lacks and never removing one, and then Nexus rewrites
`log.adi` from the database. A copy of `log.adi` itself, one from `backups/` too, is not even
read: Nexus takes it for its own file and replaces it at the next change to the log. To take
in the contacts of such a copy, use the Logbook's Import.

---

## See also

- [Quick Start](quick-start.md) — install to first QSO in 15 minutes.
- [User guide](guide/index.md) — every section of the app, a chapter each.
- [Rig setup guides](rigs/index.md) — CAT, PTT, and audio in depth, per brand.
- [Troubleshooting](guide/troubleshooting.md) — when something doesn't work.
