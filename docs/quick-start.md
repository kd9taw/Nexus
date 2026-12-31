# Quick Start — your first FT8 QSO in 15 minutes

This is the short path from a downloaded installer to a logged contact. The install
step below is written for Windows; macOS, Linux and Raspberry Pi take the same path
from step 2, and [Install & Verify](install.md) covers them all. It assumes a radio with
a USB (or network) connection and a working antenna. Everything here is also covered
in more depth in the [user guide](guide/) — this page is the fast lane.

By the end you will have Nexus installed, your station and rig set up, a screen
full of live decodes, and one FT8 QSO in your log.

Coming from Nexus 1.25 or earlier? The layout changed in 1.26:
[where things went](guide/whats-moved.md) lists every move.

> **Nexus left beta at 1.0.0.** The FT8/FT4 core is built to WSJT-X's behavior
> and exercised on the air daily; it is the production part of the app. Where a
> number still comes from the bench rather than the air, these pages say so, and
> field reports are what close that gap.

---

## 1. Install and get past SmartScreen (about 3 minutes)

Download the file for your platform — `Nexus_<version>_x64-setup.exe` on Windows,
`Nexus_<version>_aarch64.dmg` on a Mac with Apple Silicon, `Nexus_<version>_x64.dmg` on an Intel Mac,
`Nexus_<version>_amd64.AppImage` or `Nexus_<version>_pc_amd64.deb` on Linux,
`Nexus_<version>_pi_arm64_bookworm.deb` / `..._trixie.deb` on a 64-bit Raspberry Pi —
from the
[SourceForge download page](https://sourceforge.net/projects/nexus-ham-radio/files/)
(the source lives there too).
It is a per-user install and needs no administrator rights. WebView2 (Windows) and Hamlib
(every platform) are bundled, so there is nothing else to install.
Full detail, including SHA-256
verification and where your data lives, is in [Install & Verify](install.md).

Run the installer. Because the Windows and Linux binaries are cross-compiled and
**unsigned**, Windows SmartScreen shows a blue *"Windows protected your PC"* dialog.
This is expected. Click **More info**, then **Run anyway**. The macOS DMG is signed
and notarized, so there is no Gatekeeper hoop — open it and drag **Nexus** to
**Applications** (run it from Applications, not from the disk image).

<!-- TODO: capture screenshot — Windows SmartScreen "Windows protected your PC" dialog with More info expanded, showing the Run anyway button -->

If you would rather verify the download first, the release page publishes a
`SHA-256` for each installer — see [Install & Verify](install.md#verify-the-download).

---

## 2. The setup wizard (about 5 minutes)

On first launch Nexus opens **Set up Nexus**, a wizard of seven steps: **About you → Look and feel → Your station → Your rig → Your log → Layout → Finish**.
Every step can be skipped —
*I'll set it up myself* closes it wherever you are — and everything it sets can be changed
later in Settings. Nexus starts with transmit off, and nothing in the wizard keys your radio.

On a clean install the wizard opens by itself. On a machine that is already set up it does
not reappear: reopen it with **Re-run setup wizard…**, under Setup health in
[Settings ▸ Radio](guide/settings-reference.md#setup-health). Run again from Settings, it
edits your station, rig and log and keeps the screens you have on.

<!-- Figure width, deliberate: the wizard captures are the dialog's own size (640 px wide, 900 px on the Look and feel step), captured at a device pixel ratio of 2 and never enlarged. -->

### Step 1 — About you

**How much have you done?** has three answers:

- **New to the hobby** — Nexus starts with FT8, the log and the maps, and offers a short walk
  through your first contact.
- **New to digital** — you work phone or CW and are new to FT8. The Phone and CW screens stay
  on.
- **Experienced** — every screen on and all of Settings open.

The answer sets which screens start on, how much of Settings opens at first and what the last
step offers. Every feature stays in Settings whatever you pick, and the answer can be changed
in [Settings ▸ You](guide/settings-reference.md#operator--radio).

The same step asks **How many radios will Nexus run?** Pick **One radio**, or **Two or more**:
with the second, you set up the first radio on the rig step and add the next there, and Nexus
then asks which radio does which bands and modes.

![Step 1 of the setup wizard, About you, with Experienced and One radio chosen.](img/manual/wizard-about-you.webp)
*Step 1 in Nexus 1.26.0-beta.7. The seven steps are listed across the top of every step.*

### Step 2 — Look and feel

Every theme is a card with a small picture of it. Press a card and the whole window changes at
once, so try a few and keep the one you like. **Text size** (Normal, Large, Larger) is on the
same step. An install that never chooses a theme is Dark. The finer options — night colors,
contrast, motion — are in
[Settings ▸ Look](guide/settings-reference.md#look).

![Step 2 of the setup wizard, Look and feel: a text size choice and a card for each theme, with Dark chosen.](img/manual/wizard-look.webp)
*Step 2 in Nexus 1.26.0-beta.7. The themes shown are the built-in ones.*

### Step 3 — Your station

Enter your **callsign** and **grid square**. The grid is the anchor for
everything location-based: the propagation map, satellite passes, DXpedition
windows, and the range rings all compute from it. Give it **all six** characters,
which is what the app asks for under the box: four (`DM79`) only pins you to the
middle of a ~100-mile square, and that center is where every distance and bearing
is then measured from.

**Your antenna and power**, under them, is optional: the antenna type, its gain and your
station power. A dipole or a loop fills in its usual gain, which you can change. Nexus uses
them to predict how well you are heard and logs your power; your radio's power never changes.

![Step 3 of the setup wizard, Your station, with empty Callsign and Grid square boxes.](img/manual/wizard-station.webp)
*Step 3 on a new install, in Nexus 1.26.0-beta.7.*

### Step 4 — Your rig

Plug in the radio, power it on, and click **Detect my radio**. One scan looks for USB
rigs, for FlexRadios on your network and for an SDR program's TCI server on this
computer. What you see depends on the radio:

- **A named USB rig** (Icom IC-705 / IC-7300 class, and other radios that report
  their model over USB) shows up as a row like *"Icom IC-7300 on COM4"* —
  one click fills the Hamlib model, serial port, and paired audio device together.
- **A Yaesu with two ports** (FTDX10, FT-991A, FT-710 class) shows as *"Looks like a
  Yaesu, model not known"* with *"COM5 is CAT, COM6 is keying"*. One click takes
  the CAT port and opens nothing. Pick your model from the dropdown, then press
  **Test CAT**, which stays grayed until you do. Without a model, **Finish** saves
  the port with no radio on it.
- **A bridge-chip cable** (CH340, FTDI, CP210x, or Prolific reporting only "USB
  Serial") can't tell Nexus what radio is on the far end, or whether it is a radio
  at all, and the row says so. It fills the port
  and names the chip, but leaves the **model blank** — pick your rig
  from the dropdown. The row also says which sound card it fills in, or that you
  choose it yourself. If Windows is missing the chip's driver, Nexus shows the
  download link. This click opens nothing either: pick your model, then press
  **Test CAT**. It looks for the radio on the chosen port only, at other speeds
  too if yours does not answer.
- **Changing from another radio?** The one you click is keyed over CAT, not by the
  old radio's RTS or DTR line or its VOX, and the step says so. If you key through a
  cable of its own, choose RTS or DTR again afterward in Settings ▸ Radio.
- **A FlexRadio on the LAN** shows up as *"FLEX-6400 on the network"*. One click
  configures the WSJT-X-proven path — CAT through the SmartSDR CAT app on this PC
  (`127.0.0.1:5002`, slice A) — and offers a **⚡ Pair DAX audio** button for the
  virtual audio devices.

If the scan finds nothing, the step says so. **Auto-test my ports** is a button of its own: it
opens every USB serial port in turn, a radio's keying port too, to find the one that answers. Under it are
three cards for how the radio connects — **USB / Serial**, **Network** and
**SDR program (TCI)** — and the **Audio in** and **Audio out** lists.

Then click **Test CAT**. Nexus saves what you've entered, starts its bundled
`rigctld`, and reads back the dial frequency. A number like `14.074 MHz` means CAT
is working, and the **Setup health** strip at the foot of the step turns its Rig,
RX audio and TX indicators over to what it actually found. If it fails,
[Troubleshooting → CAT](guide/troubleshooting.md#cat--rig-control) walks through the
usual causes.

![Step 4 of the setup wizard, Your rig, with no radio found: Detect my radio, Auto-test my ports, the three connection cards, the audio lists and Test CAT.](img/manual/wizard-rig.webp)
*Step 4 with no radio plugged in, in Nexus 1.26.0-beta.7. The Setup health strip stands under
Test CAT, below this picture.*

![The wizard's Setup health strip on a working station: Rig responding and RX audio 42 dB with green lights, TX on with a green ring, and a Prove TX button.](img/manual/wizard-setup-health-ok.webp)

*A station that is actually working, in Nexus 1.26.1. **TX on** carries a ring
rather than a filled light: transmit is switched on, and not yet proven until
**Prove TX** has keyed. The dB figure is this station's own; anything from about 15 to 70 decodes, and 0 means no audio is
arriving at all.*

![The same strip with the first two lights red and the third gray: Rig not answering, RX audio error, TX off.](img/manual/wizard-setup-health-fail.webp)

*The same strip with nothing connected. **Rig not answering** is CAT — wrong
port, wrong baud, or the cable; hover the light for the radio's own reply, then
fix it here and press **Test CAT** again. **RX audio error** is the input device
refusing to open, usually because another program holds it. Fix the rig first:
on a one-cable interface the audio device is part of the same radio.*

### Step 5 — Your log

**Import my ADIF log…** reads any standard ADIF (`.adi` / `.adif`) export —
WSJT-X, N1MM, Log4OM, HRD, QRZ, LoTW, ClubLog — and that history is what lights
up **worked-before (B4)** flags, the Needed board's new-DXCC / new-state /
new-grid calls, and your awards progress. Skip it and the app starts blind,
treating every station on the band as new.

The import is local: nothing leaves your computer, and duplicates are detected
and skipped. The step is optional and you can import at any time from the
[Logbook](guide/logbook-qsl.md) — but it is the single biggest thing that makes
the app useful on day one.

**Where your contacts go** is on the same step. Nothing is sent from the wizard. Logins go in
[Settings ▸ Uploads and lookups ▸ Confirmations](guide/settings-reference.md#confirmations), beside each service;
saving a QRZ, ClubLog or eQSL login there turns that service's upload on, and Nexus then sends
it the contacts in your log it has no record of sending there, imported ones included. Tick
**Open Settings ▸ Uploads and lookups ▸ Confirmations when I finish** to go there as the wizard closes.

![Step 5 of the setup wizard, Your log: Import my ADIF log, and under Where your contacts go, the Open Settings ▸ Confirmations when I finish choice.](img/manual/wizard-log.webp)
*Step 5 in Nexus 1.26.0-beta.7.*

### Step 6 — Layout

**How much on screen?** offers two layouts, each with small pictures of its FT8, CW and Phone
screens. **Full** shows everything at once, for a desk monitor. **Simple** shows less, at full
size, for a laptop or a simple job; the rest is one press away. Both do everything Nexus does.
The wizard marks the one it suggests for your screen. Change it at any time with the button
at the right end of the top bar, or in
[Settings ▸ Look ▸ Workspace](guide/settings-reference.md#workspace).

![Step 6 of the setup wizard, Layout: the Full and Simple layouts, each with pictures of its FT8, CW and Phone screens.](img/manual/wizard-layout.webp)
*Step 6 in Nexus 1.26.0-beta.7.*

### Step 7 — Finish

What starts on depends on your answer at step 1: answered **Experienced**, every mode and
every section starts on — FT8/FT4, Phone, CW, RTTY, SSTV, APRS, satellites, the maps, the
lot. Sections come off and on one at a time afterward in
[Settings ▸ Nexus itself ▸ Features](guide/settings-reference.md#features).

The step asks for your **license class**: Novice, Technician, General, Advanced, Amateur
Extra, or **Outside the US**. A US class becomes a real Part 97 transmit lockout — the app
parks the dial in your licensed band segments and refuses to key outside your privileges.
With Outside the US, Nexus blocks no band and warns when you are outside the usual band plan;
you are responsible for your country's rules. It's a safety net, not a substitute for knowing
your license, and the card outlined in the capture below is the state of that station, not a
recommendation.

Further down the step, **Start with some channels?** offers ready-made sets of common
frequencies and nets for your [Memories](guide/memories.md), and two walkthroughs can be
ticked: **Show me Getting started** and **Walk me through my first FT8 contact** (four short
lines after Finish; it changes nothing and sends nothing). Both stay under **Help** afterward.

Click **Finish**, and Nexus drops you onto the FT screen. A new install is then shown one more
screen, once: the Open Spotting Network, with one box, **Take part in the Open Spotting Network**,
unticked. Left unticked, nothing is turned on and nothing is sent, except a callsign when you press
for a [report card](guide/report-card.md).
[Operate](guide/operate-digital.md#working-with-the-rest-of-the-shack) says what taking part
sends.

![The top of step 7 of the setup wizard, Finish: the license class cards, with Outside the US outlined.](img/manual/wizard-finish.webp)
*The top of step 7 in Nexus 1.26.0-beta.7, answered Experienced. The channel sets and the
walkthroughs are further down the same step.*

---

## 3. A tour of the FT screen (about 2 minutes)

Out of the box the dial sits at **14.074 MHz** (FT8, 20 m), decode depth is
**Deep**, and the decoder listens across **200–2900 Hz**. Decoding runs every RX
slot automatically — there is no Monitor toggle to forget.

![The FT screen receiving FT8 on 20 m: the top bar and the row under it, the radio line and waterfall, the transmit strip, the Call Roster beside Band Activity and Rx Frequency, and the dock with Tx 1 to Tx 6 at the foot.](img/manual/operate-screen.webp)
*The FT screen on its Roster board in Nexus 1.26.0-beta.7, with made-up callsigns. From the
top: (1) the top bar, (2) the row of sections and tools, (3) the radio line, (4) the
waterfall, (5) the transmit strip, (6) the panels of the board, (7) the dock.*

Every operating screen is drawn the same way: the radio at the top, the transmit strip
with Stop TX under it, your panels in the middle, the dock at the foot. The things to know:

- **The top bar** holds the eight areas — Operate, Conditions, Hunt, Log, Events, Station,
  Networks, Settings — then the TX lamp, the dial and mode, CAT, the NOW chips and UTC. The
  row under it lists the sections of the area you are in; **FT** is under Operate.
- **The radio line** carries the band, the **FT8**, **FT4** and **FT2** buttons with
  **More modes** beside them, the dial, the tuning steps, VFO A and B, **SPLIT**, decode depth
  and the Rx and Tx offsets.
- **The waterfall** shows signal energy over frequency, and carries
  two independent cursors. **Left-click** moves the green **RX** cursor,
  **right-click** (or **Shift**-click) moves the red **TX** cursor, and
  **Ctrl**-click moves both at once — the same legend the pane header prints. The
  [Operate chapter](guide/operate-digital.md#the-tour) shows it.
- **The transmit strip**, under the waterfall, holds **TX On/Off · Tune · ATU · Stop TX · Hold Tx**,
  then **Call CQ** and **S&P**. It is the same strip on every operating screen, and
  no board or panel choice moves or hides it. Nexus never transmits on its own; TX is always
  something you switch on.
- **Band Activity** is the decode list. Every row carries the country
  name, a **B4** chip if you've worked them before, **NEW ONE** and new-grid
  badges when a station is worth something to your log, and an **L** if they
  upload to LoTW. Rows calling CQ, and rows calling *you*, are flagged.
- **Classic** and **Roster**, in the row under the top bar, are the screen's two main boards:
  Classic is the WSJT-X arrangement (Band Activity and Rx Frequency side by side, the station
  list aside), Roster puts a sortable Call Roster first. **Boards ▾** beside them lists every
  board and lets you make your own — see [Boards](guide/boards.md).
- **The dock**, at the foot, holds **Generate Std Msgs**, **Clear**, **Tx 1** to **Tx 6**, and
  the log line with the DX call and grid boxes. It is there on every board.

---

## 4. Answer a CQ (about 1 minute of watching)

1. Find a station calling **CQ** in Band Activity.
2. **Double-click** the row. Nexus arms the sequencer, sets your slot parity, and
   fires the first transmission at the next period. From there it runs the whole
   exchange for you — grid → report → R-report → RR73 → 73 — advancing on what the
   other station actually sends back. It locks onto that station, so a report from
   a bystander won't derail your QSO.
3. Watch the dock to see which message goes out next: the Tx row in use is underlined.
   That's it — you're making the contact while you learn the rhythm by watching.

A **single click** fills the DX call and grid boxes and shows the station in the **Callsign card**,
without transmitting. The card keeps its place with nobody picked, so the lists under it never
move; its **✕** hides it and gives the room back.
`Esc` halts TX instantly, as **Stop TX** does. `F4` clears the DX call, `F6` re-decodes the
last period for a second look.

![The dock during a contact with K1ABC: Tx 1 to Tx 6 filled in, with Tx 3, K1ABC Q0ABC R-07, underlined as the message in use.](img/manual/operate-dock.webp)
*The dock part-way through a contact, in Nexus 1.26.0-beta.7. The callsign is made up.*

Two reassurances while you find your feet:

- **The license lockout has your back.** If the dial is outside your declared
  segment, the TX button shows a lock and the engine refuses to key — you can't
  accidentally transmit out of band.
- **The TX watchdog is watching too.** After 6 minutes of unattended transmit the
  engine halts itself, so a walk-away never leaves you keyed down.

---

## 5. Logging, and what the Needed board starts telling you

When the QSO completes it is logged automatically (auto-log is on by default),
and — once you configure them — pushed to QRZ and LoTW. Your logbook is a
standard ADIF file; importing an existing log credits your history immediately.

### Four different things, and only one of them is a contact

These get run together everywhere in this hobby, and running them together is
how an operator ends up believing their log says something it does not. They
happen at different moments, and each moves a different number:

1. **A decode** — you heard a station. Nexus prints it in the roster and, if
   PSK Reporter is on, sends it up as a **reception report**: "Q0ABC heard
   W1AW on 20 m at −14 dB". Reports go up every few minutes for **everything**
   you decode, whether or not you ever call. **A reception report is not a contact.**
   It changes nothing in your log — it is a note to the world that
   your receiver was working, and it is what puts you on other people's maps.
   The reverse direction is the same: a station's spot on PSK Reporter means
   somebody *heard* them, not that anybody worked them.
2. **A QSO** — you called, they came back, you exchanged reports and signed.
   That is a contact, and it is the only one of the four that writes a record
   in your logbook. This is what moves the **worked** counts on the Needed
   board, in [Stats](guide/stats.md) and in [Awards](guide/awards-journey.md).
3. **An upload** — Nexus sends that record to LoTW, QRZ, ClubLog, eQSL or WRL.
   You have now told a service what you did. Nothing is confirmed yet, and the
   contact counts toward no award. On its own an upload proves only that your
   half arrived.
4. **A confirmation** — the *other* operator uploaded a matching record, and
   the service paired the two. Only now does anything move in the **confirmed**
   column, and only LoTW and paper cards count toward ARRL awards — an eQSL or
   a QRZ match confirms the contact without earning credit. This one is not
   yours to hurry; it can take a day or a decade, and some contacts are never
   confirmed at all.

The short version: **decodes and reports are about your antenna, contacts are about your log, uploads are about your side of the paperwork, and confirmations are about theirs.**
[Logbook & QSL](guide/logbook-qsl.md) covers uploads and
confirmations properly.

With a callsign and grid set, the **Needed board** begins ranking every station on
the air by what it's worth to *your* log — an all-time-new entity outranks a new
zone, which outranks a new band, and so on. What makes it trustworthy is the
**evidence line** on every row: *who* near you heard that station, how far away,
and how long ago. Those are other operators' reception reports — the same kind
of thing your own decodes send up — which is what makes them evidence that a
path is open rather than a claim that anybody worked it. One click there QSYs
the rig to the right band, mode, and frequency and opens the matching screen.

<!-- TODO: capture screenshot — the Needed board with several ranked rows, each showing its evidence line ("heard by K9LC (DM79, 26 km), 4 min ago") -->

---

## Where to go next

You're on the air. When you want to go deeper, each section has its own guide:

- [Operate: FT8 / FT4](guide/operate-digital.md) — the full click model, split, Hound, directed CQ, and the keyboard.
- [Needed board](guide/needed-dx.md) — how the ranking and evidence rules work.
- [Conditions: map & propagation](guide/connect.md) — the globe, the opening detector, and the boards.
- [Phone](guide/phone.md) and [CW](guide/cw.md) — the voice and Morse screens.
- [Contesting & POTA/SOTA](guide/contesting-pota.md) — hunting and event operating.
- [Logbook & QSL](guide/logbook-qsl.md) and [Awards & Journey](guide/awards-journey.md) — DXCC/WAS/WAZ math and the LoTW/QRZ/ClubLog/eQSL connectors.
- [Chat (Tempo)](guide/chat.md) — the weak-signal chat tiers (on the air; published thresholds are bench figures, and on-air reports are wanted).

Stuck on something? Start with [Troubleshooting](guide/troubleshooting.md).
