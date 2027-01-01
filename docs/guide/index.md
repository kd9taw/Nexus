# Nexus User Guide

<!-- CHAPTER ORDER LIVES HERE: the PDF and EPUB builders take the book's order from the -->
<!-- FIRST bare link to a chapter page in this file, so a chapter link added above "The -->
<!-- sections" silently moves that chapter to the front of the book. A cross-reference -->
<!-- higher up carries an anchor (cw.md#macros), which does not claim the slot. -->
<!-- House rules for editing the guide: docs/manual-style-guide.md -->

Nexus is a free, open-source ham radio workstation for Windows, macOS, Linux and
Raspberry Pi that puts the whole station — digital, phone, CW, satellites,
propagation, DX chasing, logging, and awards — into one app. This guide is the
per-section reference: pick the section you are working in and jump to its page.

Nexus left beta at 1.0.0. The habit the beta was written with does not close with
it: where a feature is opt-in, or a number comes from simulation rather than the
air, these pages say so, and each page ends with what its section does **not** do.

**This guide documents Nexus 1.27.0.** These pages ship inside the app, and the same files are
synced to the website and built into the PDF and EPUB at each release — so a copy matches the
release it came out with. It cannot promise to match the build *you* are running. The website
and the downloads track the latest release; your installed copy may be older, or newer than a
PDF you saved months ago. **Check it:** the Settings panel's header carries your build stamp —
version and build date — beside a **Check for updates** button. If that version is not the one
named above, read the difference as a difference rather than a mistake, and prefer the app's
own tooltips and hint text, which are generated from the shipped build.

The layout is drawn for windows from **1366×768** up. On a smaller window, or under heavy
display scaling, every control is still reachable and Stop TX stays on screen, but panels
get tight.

## Start here

If Nexus is not installed yet, [install it](../install.md) first, then run the
[quick start](../quick-start.md).

What the app needs from you before it can do anything:

- **Your callsign and grid.** Nothing else is required. Set them in
  [Settings ▸ You ▸ Operator & Radio](settings-reference.md#operator--radio).
- **A radio, if you want CAT and transmit.** Receive-only operation works with
  audio alone. Rig setup is
  [Settings ▸ Radio ▸ Rig & CAT](settings-reference.md#rig--cat).
- **A sound card the radio is connected to**, for any mode that decodes or
  transmits audio — [Settings ▸ Radio ▸ Audio](settings-reference.md#audio).

On first launch **Set up Nexus** walks those in seven steps: **About you**, **Look and feel**,
**Your station**, **Your rig**, **Your log**, **Layout** and **Finish**. Nexus starts
with transmit off, and nothing in the wizard keys your radio.

- **About you** asks how much you have done: **New to the hobby**, **New to digital** or
  **Experienced**. The answer picks which screens start on: Experienced starts with every
  screen and mode on, the two "new" answers with fewer, and a new ham is offered a short walk
  through a first FT8 contact (also under **Help**). The same step asks how many radios
  Nexus will run: with two or more, you set up the first on the rig step and add the next
  there, and Nexus then asks which radio does which bands and modes.
- **Look and feel** picks the theme and the text size. An install that never chooses is Dark.
- **Your station**, **Your rig** and **Your log** take your callsign and grid (and, if you
  like, your antenna and power, for the predictions), find and test the radio, and import an
  ADIF log. Nothing is uploaded from the wizard: logins stay in
  [Settings ▸ Uploads and lookups ▸ Confirmations](settings-reference.md#confirmations).
- **Layout** picks **Full** or **Simple**. The button at the right end of the top bar changes
  it at any time.
- **Finish** asks for your license class, and says three things worth knowing: **Stop TX** is
  always in the strip under the waterfall or scope, **Boards ▾** changes what a screen shows,
  and **Help** has the guides and the way to report a problem.

Every step is skippable and everything it sets stays editable later: the answer in
[Settings ▸ You](settings-reference.md#operator--radio), any section on or off in
[Settings ▸ Nexus itself ▸ Features](settings-reference.md#features). Run again from Settings, the
wizard edits station, rig and log only and keeps the screens you have on. The
[quick start](../quick-start.md) goes through the seven steps one at a time, with a picture
of each.

If you used Nexus before 1.26, read [where things went](whats-moved.md#the-frame-on-every-screen)
first: every control that moved is listed there.

## How to read this guide

Every section chapter is built the same way, so you can skip to the part you
need:

| Heading | What is in it |
|---|---|
| **The tour** | What is on the screen and what each control does. |
| **Core workflows** | Numbered procedures. One action per step, and what you should see after it. |
| **Honest limits** | What the section does not do, and what it will not tell you. |
| **Related guides** | Where the neighboring job is written up. |

**Illustrative settings are not recommendations.** Screenshots are of one real
station. The numbers in them — power, WPM, band, cluster host — are that
operator's, not advice.

### How this guide marks evidence

Claims about what the app does are not all the same strength, and the guide keeps
them apart:

- **Plain statement** — read off the source or observed in the shipped build. If
  a page says a control does something, that is the claim.
- **"reported"** — behavior we have from operators or a bug report but have not
  reproduced here. The page names who reported it and on what.
- **"not verified on hardware"** — the code path is written and tested, but no
  one has run it against that rig, rotator or amplifier. Common on serial CAT
  work, where the vendor's own document and the driver library disagree.

The app marks evidence too, and means something narrower by it: on the
[Needed board](needed-dx.md#reading-an-evidence-line) an *evidence line* is the receipt for one row —
where the report came from and how old it is. It has four forms:

| Evidence line | Where it comes from | Age shown |
|---|---|---|
| `decoded by YOUR radio on this band` | Your own receiver, this band, inside the freshness window. | None — the row exists only while the decode is fresh. |
| `heard by <call> (<grid>, <km>) + …` | PSK Reporter reception reports from receivers near you, nearest first, three named then `+N more`. | Time of the most recent report. |
| `spotted by <call> + … via cluster/RBN` | DX cluster and RBN skimmer spots. | The spot's own receive time off the wire; for a spot from before you connected, the time it was made. |
| `your signal reaches their area (via <call>)` | An inference: a third party hears the DX, and your signal has been copied in that area on that band. Nobody near you has heard this station. | Time of the reception report the inference rests on. |

Ages read `just now` under 90 seconds, then `N min ago`. Spots age out at 15
minutes.

## How the app is laid out

One bar runs across the top of every screen. It holds your callsign, the eight **areas** —
Operate, Conditions, Hunt, Log, Events, Station, Networks and Settings — then the TX lamp,
the dial and mode, CAT, the **NOW chips** and the UTC clock. The NOW chips answer "is the
band open / am I getting out / what do I need"; on a full bar they are behind the **NOW**
button.

The row under the bar lists the sections of the area you are in, with that screen's own tools
at its right end: Help, the slot timing, **Boards ▾** and the rest. Operate's sections are
the operating screens — Phone, CW, FT, Tempo, RTTY, PSK, JTTY, SSTV, APRS and JS8. Every
operating screen is drawn the same way: the radio at the top, the transmit strip with Stop TX
under it, your panels in the middle, the dock at the foot. [Coming from 1.25](whats-moved.md#the-frame-on-every-screen)
has the table of which section is in which area.

Seventeen panels tear off into their own OS window — see
[Windows you can tear off](#windows-you-can-tear-off) below.

## The sections

### Coming from an earlier version
- **[Coming from 1.25 — where things went](whats-moved.md)** — every control that moved in
  the 1.26 redesign: where it was and where it is now.

### Operating
- **[Operate — FT8/FT4 digital](operate-digital.md)** — the digital cockpit with
  WSJT-X-grade sequencing, country/worked-before flags on every decode, and
  one-click "work it."
- **[Phone (SSB)](phone.md)** — a traditional rig panel: live dial read-back,
  fast colored bandscope, voice keyer, QSO recording.
- **[CW](cw.md)** — a casual/ragchew keyboard CW station with F-key macros.
- **[RTTY](rtty.md)** — a 45.45 baud Baudot teleprinter: per-character decode
  confidence, a click-to-net waterfall, macros, and AFSK or true FSK keying.
- **[Chat (Tempo)](chat.md)** — Nexus's own weak-signal text mode: a roster, threaded
  conversations, and messages that queue until the other station is actually heard.
- **[PSK](psk.md)** — PSK31 and QPSK31 keyboard ragchewing at 31.25 baud: click a
  warble on the waterfall and it prints, type into a live transmission, four macros.
- **[JTTY](jtty.md)** — WSJT-X's keyboard mode: WSJT-X's two decode panes, its Rx, Tx and
  F Tol, F1–F8 contest messages and live typing, and calls you can look up once two separate
  messages have confirmed them.
- **[SSTV](sstv.md)** — receive-first slow-scan; pictures decode themselves into
  a local gallery, and transmit is always an explicit **Send**.
- **[APRS](aprs.md)** — a 2 m AFSK-1200 packet monitor with its own map, plus
  position beacons and short messages you send by hand.
- **[JS8](js8.md)** — JS8Call-compatible keyboard chat on FT8's waveform: heartbeats,
  directed messages, relay and a store-and-forward inbox, all four speeds decoded at once.
- **[Memories](memories.md)** — the saved-channel bank behind the cockpit MEM
  strip: one click tunes the rig, applies the shift and tone, and opens the
  cockpit that mode belongs in.
- **[Report card](report-card.md)** — how strongly your station is heard and how well it
  hears, band by band, asked for only when you press.
- **[Tempo chat (TempoFast/TempoDeep)](operate-digital.md#the-tempo-chat-layer-tempofasttempodeep)** — the
  original weak-signal chat tiers, covered at the end of the Operate guide.

### DX & awards
- **[Needed — DX that's on the air now](needed-dx.md)** — every station on the
  air ranked by what it's worth to *your* log, each row carrying the evidence.
- **[Spots](spots.md)** — the same cluster and RBN traffic raw: the last twenty
  minutes unranked and unscored, sorted however you like.
- **[DXpeditions](dxpeditions.md)** — active and upcoming expeditions, your
  modeled best window per day, and a wake-me alarm.
- **[Logbook & QSL](logbook-qsl.md)** — the ADIF logbook, confirmation sources,
  and the online-service connectors (LoTW/QRZ/ClubLog/eQSL/HRDLog).
- **[Awards & Journey](awards-journey.md)** — offline DXCC/Challenge/Honor
  Roll/WAS/WAZ, plus the local-only Journey achievement layer.
- **[Stats](stats.md)** — the same logbook counted rather than judged: QSOs by
  band, mode, year, hour, entity and confirmation.

### Propagation & satellites
- **[Conditions — map + propagation](connect.md)** — the shaded 3-D globe, grayline,
  live spots, aurora, MUF, moving satellites, the opening detector, and the
  assignable pane grid.
- **[Satellites](satellites.md)** — pass predictions for your grid, favorites,
  polar plots, frequencies, and rotor auto-track.

### Contesting & portable
- **[Field Day & POTA/SOTA](contesting-pota.md)** — Contest mode for ARRL/Winter Field
  Day and every other contest in the picker, with Cabrillo and club interop, plus the
  POTA/SOTA hunter.
- **[Contest calendar](contest-calendar.md)** — which contests are on now and next, in UTC and on
  your own clock, with the setup for those Nexus logs and a reminder for those you star.

### System
- **[Boards](boards.md)** — arrange a screen your way: move, resize, add and remove its
  panels, keep several arrangements, tag them, and share them as files. Transmit controls
  are never part of a board.
- **[Mail](mail.md)** — Winlink email over the internet: read, write and send,
  with nothing keyed on your radio. Hidden for now; that page says why.
- **[Repeaters](program.md)** — the radio-programming workbench: the repeaters
  around a location become a channel list, and the list becomes a CHIRP CSV.
- **[Remote](remote.md)** — operate the station from a web browser or a second
  Windows PC, on the shack's own network or over the internet (Beta).
- **[Settings reference](settings-reference.md)** — a walk through every Settings
  tab, field by field.

### When something is wrong
- **[Scenarios & troubleshooting](scenarios.md)** — jobs that cross several
  chapters: stopping a transmission, getting a dead receive path decoding again,
  moving over from WSJT-X, running two radios, a club event, and operating with
  the feeds down.
- **[Troubleshooting](troubleshooting.md)** — the problems that come up: install, CAT, audio, no decodes, TX, feeds.
- **[FAQ](faq.md)** — short answers to the questions new and experienced operators ask most.
- **[FreeDV beside Nexus](freedv.md)** — talk and listen in RADEV2 digital voice in Nexus itself, or run FreeDV's own app beside it: it shares the radio, and its contacts land in your log.
- **[Programs that share the radio](share-the-radio.md)** — what to set in WSJT-X, JS8Call, fldigi, VarAC, CQRLOG, Log4OM, gpredict and SDR++ so they use the radio through Nexus, and what does not work yet.

### Community
- **[Videos](videos.md)** — videos about Nexus made by other operators; each link opens
  the video on YouTube.

## Find it fast

Where the common jobs live. These links land on the exact section, not the top
of a page.

| I want to… | Go to |
|---|---|
| Set my callsign, grid or license class | [Settings ▸ You ▸ Operator & Radio](settings-reference.md#operator--radio) |
| Pick a COM port, rig model or baud rate | [Settings ▸ Radio ▸ Rig & CAT](settings-reference.md#rig--cat) |
| Connect a Hermes Lite 2, or another SDR run by Thetis or piHPSDR | [Hermes Lite 2 and SDR Program Setup](../rigs/sdr-programs.md) |
| Pick the sound card the radio is on | [Settings ▸ Radio ▸ Audio](settings-reference.md#audio) |
| Hear the radio through the computer's speakers | [Settings ▸ Radio ▸ Receive audio on this computer](settings-reference.md#receive-audio-on-this-computer) |
| Check why the rig is not connecting | The [Setup health strip](settings-reference.md#setup-health) in Settings ▸ Radio |
| Add a second radio, or route bands between radios | [Settings ▸ Radio ▸ Radios](settings-reference.md#radios) |
| Cap transmit power, or set the TX watchdog and what else stops a transmission | [Settings ▸ Power and safety ▸ What stops a transmission](settings-reference.md#what-stops-a-transmission) |
| Share the rig with another program | [Settings ▸ Other programs ▸ Programs that use this radio (rigctld)](settings-reference.md#programs-that-use-this-radio-rigctld) |
| Let another program key the radio | [Settings ▸ Power and safety ▸ Who else may transmit](settings-reference.md#who-else-may-transmit) |
| Set up a rotator | [Settings ▸ Antenna and rotator ▸ Rotator](settings-reference.md#rotator) |
| Set up an amplifier | [Settings ▸ Power and safety ▸ Amplifier](settings-reference.md#amplifier) |
| Turn auto-sequencing, TX enable or decode depth up or down | [Settings ▸ FT8 and FT4](settings-reference.md#ft8-and-ft4) |
| Change the dial frequency a mode starts on | [Settings ▸ FT8 and FT4 ▸ Working Frequencies](settings-reference.md#working-frequencies) |
| Set keyer speed, sidetone or the keying backend | [Settings ▸ CW](settings-reference.md#cw) |
| Set repeater shift, CTCSS tone or mic gain | [Settings ▸ Phone ▸ Phone (SSB / FM)](settings-reference.md#phone-ssb--fm) |
| Add a DX cluster, RBN or PSK Reporter feed | [Settings ▸ Spots and alerts](settings-reference.md#where-spots-come-from-and-who-hears-you) |
| Feed WSJT-X, GridTracker or JTAlert over UDP | [Settings ▸ Other programs ▸ WSJT-X and programs that speak its UDP](settings-reference.md#wsjt-x-and-programs-that-speak-its-udp) |
| Turn on LoTW, QRZ, ClubLog, eQSL or HRDLog upload | [Settings ▸ Uploads and lookups ▸ Confirmations](settings-reference.md#confirmations) |
| See whether an upload actually went | [Settings ▸ Uploads and lookups ▸ Connections](settings-reference.md#connections) |
| Change how "worked before" is decided | [Settings ▸ Logbook ▸ Worked-before (B4) & dupes](settings-reference.md#worked-before-b4--dupes) |
| Get an alert when a new one appears | [Settings ▸ Spots and alerts ▸ Pounce](settings-reference.md#pounce--new-one-alert) |
| Set the Field Day class, section and exchange | [Settings ▸ Contests ▸ Field Day](settings-reference.md#field-day) |
| Change theme, contrast or Night | [Settings ▸ Look ▸ Theme](settings-reference.md#theme) |
| Change UI scale, text size or density, or pick a one-tap look | [Settings ▸ Look ▸ Workspace](settings-reference.md#workspace) |
| Turn a whole section off | [Settings ▸ Nexus itself ▸ Features](settings-reference.md#features) |
| Turn on screen-reader announcements | [Settings ▸ Look ▸ Screen reader](settings-reference.md#screen-reader) |
| Turn on sound cues for operating by ear | [Settings ▸ Spots and alerts ▸ Alert sounds](settings-reference.md#alert-sounds) |
| Back up, restore or reset everything | [Settings ▸ Nexus itself ▸ Backup & reset](settings-reference.md#backup--reset) |
| Stop a transmission that is already going out | [Scenarios ▸ Stop a transmission](scenarios.md#stop-a-transmission) |
| Work out why nothing is decoding | [Scenarios ▸ Nothing is decoding](scenarios.md#nothing-is-decoding) |
| Work out why the rig will not key | [Scenarios ▸ The rig will not key](scenarios.md#the-rig-will-not-key) |

Settings also has its own **Find a setting** box at the top of the panel, which
searches the same vocabulary these rows are named for.

## Keyboard shortcuts

Shortcuts fall into three scopes:

- **Global** — anywhere in the main window. Suppressed while the cursor is in a
  text field, and absent from torn-off windows, which run their own panel and
  not the app shell.
- **Section** — only while that section is the one on screen. RTTY, PSK, JS8 and
  SSTV keep decoding in the background while you are elsewhere, but their keys
  still belong to the section you are looking at: `Esc` in the Needed board does
  not stop an RTTY over.
- **List** — only while that list has keyboard focus.

A few keys deliberately ignore the typing rule, because the moment you reach for
them is the moment your hands are in a field. Those are called out below. On
macOS, FT's `Alt` (`⌥`) and `Ctrl` (`⌃`) letter keys act only outside a text
field: there `⌥`+letter types an accented character and `⌃E`, `⌃F` and `⌃L` move
the cursor.

| Keys | Scope | What it does |
|---|---|---|
| `Ctrl+Shift+1`–`Ctrl+Shift+9` (`⌃⇧1`–`⌃⇧9` on macOS) | Global | Recall favorite memory 1–9: tunes the rig and opens that mode's screen. `Ctrl+1`–`Ctrl+9` do not recall a memory: `Ctrl+1`–`Ctrl+6` are FT's Tx rows. On macOS `⌘⇧` works too, except `⌘⇧3`–`⌘⇧5`, which the system keeps for screenshots. |
| `Esc` | FT — **fires while typing too** | Stop TX: cuts what is on the air and turns transmit off. |
| `Alt+H` | FT — **fires while typing too** | Stop TX, as `Esc`. |
| `F4` | FT — **fires while typing too** | Clear the DX call. |
| `F6` | FT | Decode the last period again, adding only what the first pass missed. |
| `Alt+1`–`Alt+6`, `Ctrl+1`–`Ctrl+6` | FT | Send that Tx row, exactly as clicking it in the dock does. Held down, a key sends once. |
| `Alt+N` | FT — **fires while typing too** | TX On / TX Off, as the strip's button. |
| `Alt+T` | FT — **fires while typing too** | Tune on / off. |
| `Alt+D` | FT — **fires while typing too** | Decode the last period again, as `F6`. |
| `Alt+E` | FT — **fires while typing too** | Erase, as WSJT-X 3.0.2: Band Activity (Rx Frequency with **Alternate Erase button behavior** off, Settings ▸ FT8 and FT4 ▸ Decoder, and then both windows in WSPR and FST4W); pressed again within half a second, both windows. Each window's own **Erase** empties only that window, and never counts toward this double press. |
| `Alt+G` | FT — **fires while typing too** | Generate the standard messages. |
| `Alt+Q` | FT — **fires while typing too** | Log QSO. |
| `Alt+R` | FT — **fires while typing too** | Make Tx4 RR73 when it is RRR, as WSJT-X does (the same switch as Settings' RRR choice). It changes the message only; nothing transmits. Already RR73, it does nothing. A compound call such as `/MM` that is not on WSJT-X's short list always sends RRR, so there it does nothing either. |
| `Ctrl+R` | FT — **fires while typing too** | Make Tx4 RRR when it is RR73, as WSJT-X does. It changes the message only; nothing transmits. It does nothing in FT4, which always sends RR73. On the FT screen it never reloads the window. |
| `Ctrl+L` | FT — **fires while typing too** | Open the DX call's QRZ page. |
| `Ctrl+E` / `Shift+E` | FT — `Ctrl+E` **fires while typing too** | Transmit in the 1st (even) / the 2nd (odd) period. |
| `Ctrl+F` | FT — **fires while typing too** | Put the cursor in the free-text box. |
| `F11` / `F12` | FT — **fire while typing too** | Move the Rx offset down / up by 1 Hz. |
| `Shift+F11` / `Shift+F12` | FT — **fire while typing too** | Move the Tx offset down / up by 60 Hz in FT8, 90 Hz in FT4 and 60 Hz in the other modes, as WSJT-X does. It stops at the Tx box's 200 and 4000 Hz. It moves the box exactly as typing the number does, and never keys the transmitter. On WSPR and FST4W it does nothing: there the Tx box is the beacon's transmit frequency, which WSJT-X's key does not move. |
| `Ctrl+F11` / `Ctrl+F12` | FT — **fire while typing too** | Move the Rx offset down / up by 1 Hz, and the Tx offset with it when the two are the same, as WSJT-X does. On WSPR and FST4W it does nothing. |
| `Esc` | Tempo, JTTY, SSTV, APRS, Satellites, Conditions, POTA/SOTA — **fires while typing too** | Stop TX, as the transmit strip's **Stop TX** does (on Satellites and POTA/SOTA, the one at the right end of the row under the top bar). Conditions draws no **Stop TX**; this is its stop. |
| `F1`–`F8` | CW — **fire while typing too** | Send that macro (not while its editor is open). `F9`–`F12` too when the dock is set to 12 or 16 keys. Held down, a key sends once; with Alt, Ctrl or Cmd held it is left to the system. |
| `Esc` | CW — **fires while typing too** | Abort keying: clears the queue and stops the rig. With a macro's editor open and nothing on the air, it closes the editor and leaves TX on. |
| `PgUp` / `PgDn` | CW — **fire while typing too** | Nudge WPM ±2, with Shift ±4. |
| `Space` (hold) | Phone | Push-to-talk, with **Lock** off. The press is ignored in a text box; the release always unkeys, wherever the cursor has moved. |
| `F1`–`F6`, `F8` | Phone, while the voice keyer is open — **fire while typing too** | Play that recorded message. Ignored while a recording is in progress. `F1`–`F12` are all kept from the window there, so `F5` cannot reload the app; with Alt, Ctrl or Cmd held a key is left to the system (`Alt+F4` still closes the window). |
| `Esc` | Phone — **fires while typing too** | Stop TX, as the transmit strip's **Stop TX** does. With the voice keyer open and the cursor outside a text box, it stops playback as well. |
| `K` | Phone, while **Still talking?** is showing | Keep talking: answers the question **Lock** asks before it ends. Ignored in a text box. |
| `F1`–`F8` | RTTY, PSK — **fire while typing too** | Send that macro (not while its editor is open). `F9`–`F12` too when the dock is set to 12 or 16 keys. |
| `Ctrl+Shift+F1`–`Ctrl+Shift+F8` | RTTY, PSK, CW — **fire while typing too** | Open that macro's editor, with the cursor in its message; `F9`–`F12` the same where the dock shows them. It never sends; the editor's **Send once** does, through the key's own checks. |
| `Esc` | RTTY, PSK, JS8 — **fires while typing too** | Stop TX: drops the queue, drops the continuous-TX latch and unkeys. In RTTY and PSK, with a macro's editor open and nothing on the air, it closes the editor instead. |
| `F1`–`F8` | JTTY — **fire while typing too** | Send that message, as clicking its key does. Held down, a key sends once. |
| `F5` | JS8 — **fires while typing too** | Log the contact, as the log box's **Log** button does. It sends nothing. |
| `Enter` | The contest log strip in CW, RTTY and Phone, with [Enter Sends Message](settings-reference.md#enter-sends-message) on | Send the contact's next message from your F-keys; the contact logs at its last step. It never turns TX on. |
| `Ctrl+D` | Any screen showing the contest log strip, and the Contest screen while a contest runs — **fires while typing too** | Remove your newest contest contact: the first press names it on the strip, a second within 5 seconds removes it. Held down, it is one press; with Alt, Shift or Cmd it does nothing. It never keys or stops TX. |
| `Ctrl+Y` | Any screen showing the contest log strip, and the Contest screen while a contest runs — **fires while typing too** | Edit your newest contest contact, in place of the strip's boxes: Enter saves, Esc leaves it as it was. It keeps its time and serial. With Alt, Shift or Cmd it does nothing; at a club it is not offered yet. It never keys or stops TX. |
| `Alt+M` | Any screen showing the contest log strip, and the Contest screen while a contest runs — **fires while typing too** | Mark the dial on the band map with the call in the log line. It never keys or stops TX. |
| `Alt+W` (`⌥+W` on macOS) or `Ctrl+W` | Every screen with a log line: Phone, CW, RTTY, PSK, JTTY, JS8 and Satellites, the Contest screen while a contest runs, and the logger window — `Alt+W` **fires while typing too**; `Ctrl+W` fires in the log line's own boxes and outside any text box, and is left to any other text box | Wipe the log line: the call and every box, exchange boxes included. `Alt+W` pressed again right after, with no other key between, puts the line back; `Ctrl+W` cannot be undone, as in N1MM Logger+. It never keys or stops TX. |
| `Ctrl+O` | Any screen showing the contest log strip, the Contest screen while a contest runs, and the logger window — **fires while typing too** | Put the cursor in the operator box: the Contest screen opens with it, or in the logger window its own. The mode and the radio stay as they are. |
| `Esc` | Contest screen, while a contest runs — **fires while typing too** | Stop TX, as the **Stop TX** at the right end of the row under the top bar does. The log line keeps what it holds. |
| `Esc` | The contest's own windows (the logger, the Contest screen's second window, the scoreboard, the club board), a torn-off Phone or CW band map, the Satellites window, and a board's own window — **fires while typing too** | Stop TX. In the logger window the same press clears the log line as well. |
| `Ctrl+K` (`⌘K` on macOS) | Settings — **fires while typing too** | Put the cursor in **Find a setting**. |
| `↑` `↓` `Home` `End` | List | Move between rows. The list is one Tab stop. |
| `Enter` / `Space` | List | Work the focused row, once however long the key is held. On Phone only `Enter` does: `Space` is push-to-talk there, and with **Lock** on it does nothing to a row. |
| `Esc` | Any open dialog, menu or station card | Close it. On a screen where `Esc` stops TX, the same press stops it too. |

**`Esc` is not a stop everywhere.** On Needed, Spots, DXpeditions, Logbook, Awards, Stats,
Memories, Repeaters, Mail and Settings, and on the Contest screen with no contest
running, `Esc` only closes what is open. Press **Stop TX**, at the right end of the row under
the top bar. [Stop a transmission](scenarios.md#stop-a-transmission) has every screen's stop
controls in one table.

**FT's keys work in FT's torn-off window as well.** The memory keys do not: see
[Windows you can tear off](#windows-you-can-tear-off).

**Mac keyboards eat bare F-keys as media keys.** Hold `fn`, or turn on "Use F1,
F2, etc. as standard function keys" in macOS keyboard settings.

**The F-keys do nothing on the Contest screen and in the contest's own windows.** While a
contest runs they are held there, so an `F5` pressed out of habit cannot reload the window in
the middle of a contact. With Alt, Ctrl or Cmd held a key is left to the system.

## Windows you can tear off

Seventeen panels open in their own OS window for a multi-monitor shack. The
control sits on the panel's own header — **⧉ Pop out** in most places, **↗ Pop out**
on Memories, **⧉ Pop out board** on the club band board, and a bare **⧉**
on Operate and Satellites. Where a panel has no such control, it does not
detach, and **most sections do not**: there is no pop-out for awards, stats,
Repeaters, Settings, chat, or the Phone, CW, RTTY, PSK, SSTV, APRS and JS8 cockpits.

**Or right-click a screen's button**, without leaving the screen you are on: its area or its
section in the two rows at the top, or its line in an area's quick list. The screen opens in its
own window, the same one its ⧉ opens. An area's button opens the section a click on it would
have taken you to. From the keyboard, press the Menu key or `Shift+F10` on the button. A screen
with no window of its own says so and nothing opens.

| Panel | Control | Notes |
|---|---|---|
| Operate cockpit | ⧉ in the cockpit header | The full cockpit, keyboard shortcuts included. |
| Waterfall | ⧉ on the waterfall pane head, in Operate | One of two pop-outs that vacate their place in the main window (the Contest screen is the other); closing it re-docks the pane. There is also a manual re-dock control if it does not. Its room on the screen is free at once when you pop it out, and taken again at once when you re-dock it, also with TX on. During a transmission neither moves anything, so **Stop TX** stays where it is: the change waits until TX is off. If you re-docked it during a transmission, you can also click **Re-dock waterfall** again once nothing is being transmitted. |
| Map | **Map** in the Operate header | Opens with the Parks layer on, independent of the Conditions map's layer picks. |
| Conditions | ⧉ Pop out, Conditions header | The globe with its own pane grid. |
| Needed board | ⧉ Pop out, Needed header | A header checkbox, **open at launch**, force-opens it every start. |
| Spots board | ⧉ Pop out, Spots header | Its filters are its own and last while the window is open: it starts on the Spots view's filters as they are when you press Pop out. |
| DXpeditions | ⧉ Pop out, DXpeditions header | |
| Satellites | ⧉ in the Satellites header | |
| Logbook | **Tools ▸ ⧉ Pop out**, Logbook toolbar | The whole Logbook, editing included. Both windows show the same log. [More](logbook-qsl.md#the-logbook-in-a-window-of-its-own) |
| Memories | ↗ Pop out, Memories toolbar | |
| POTA / SOTA | POTA/SOTA header | |
| Contest calendar | ⧉ Pop out, Calendar header | |
| Contest scoreboard | ⧉ Pop out, over the Contest screen's score tiles | |
| Contest screen | ⧉ Pop out, at the end of the Contest screen's top line | Everything below the log line. The main window keeps the log line and the last contacts; closing the window brings the rest back. Opens where it was last put. |
| Club band board | ⧉ Pop out board on the Contest screen, and Club Board under Contest in the left bar | Opens wider and shorter, set in glance type: it is read across a tent. |
| Band map (Phone) | ⧉ on the band-map pane head, in Phone | Docks to a screen edge as a full-height strip; size, position and dock survive a restart. |
| Band map (CW) | ⧉ on the band-map pane head, in CW | Same. |

The POTA/SOTA, Field Day, Contest screen and club-board buttons hide themselves inside the
window they already opened, so you cannot stack a second copy.

How they behave:

- **One window per panel.** Clicking ⧉ again focuses the window that is already
  open rather than making a second one.
- **The engine is shared.** A pop-out is another client of the same radio
  engine, so the rig, the log, TX state and the selected station stay consistent
  across every window. Working a station in a torn-off Needed board moves the
  same radio.
- **View preferences are per window.** Zoom, map projection, filters and pane
  choices start from whatever the main window is using, then go their own way
  the first time you change them in the pop-out.
- **They are ordinary windows.** Nothing is pinned always-on-top; you can send a
  pop-out behind the main window.
- **They do not survive a restart.** Only the main window is restored. Band-map
  geometry is remembered, but the window itself is not reopened.
- **The memory hotkeys do not work in a pop-out.** `Ctrl+Shift+1`–`Ctrl+Shift+9` belong to
  the app shell, which a torn-off window does not run.

Nexus 1.10.3.
