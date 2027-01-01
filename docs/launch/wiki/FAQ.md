# FAQ

Answers for new operators and for hams evaluating Nexus against the tools they
already run. **Nexus left beta at 1.0.0**: the FT8/FT4 core is production-grade
and verified against WSJT-X behavior, and where a number still comes from the bench
rather than the air these answers say so. Field reports are still what closes those
gaps.

---

## Operating and modes

### Is this a WSJT-X replacement?

For **FT8 and FT4 operating**, that is the goal. The sequencer is built to WSJT-X's
behavior and verified against a 207-row parity matrix, and Nexus adds things stock
WSJT-X doesn't have — country and worked-before flags on every decode, one-click
"work it" that jumps band/mode/frequency together, and a Needed board that ranks the
stations on the air by what they are worth to *your* log.

Nexus now transmits and receives **Q65, FST4, FST4W, MSK144, JT65 and WSPR** as well, so
the mode gap has largely closed. And
Nexus speaks WSJT-X's UDP protocol, so you don't have to choose all-or-nothing — your
GridTracker/JTAlert/logger workflow survives either way. See [interop and companion setup](https://github.com/kd9taw/Nexus/blob/main/docs/interop.md).

### What is TempoFast, in one sentence?

FT8's message set on a 4-second cycle with cellular-style retransmission combining —
keyboard chat at conversation speed, still down in the weak-signal noise. It works on
the air; the published threshold figures are still bench numbers. The longer story is in
[TempoFast](https://github.com/kd9taw/Nexus/blob/main/docs/protocols/tempofast.md).

### Is TempoFast more sensitive than FT8?

**No — and this is the most important thing to understand about it.** TempoFast trades
roughly 6 dB of raw single-shot sensitivity against FT8 (about 2.5 dB against FT4)
for a nearly 4× faster cycle plus an IR-HARQ path that lets weak retransmissions
combine instead of being wasted. FT8's ~−21 dB threshold is the most sensitive here;
TempoFast's ~−15 dB sits about where FT4 does. Those numbers are **bench figures only.**
If you want maximum reach in
one shot, use FT8; if you want a conversation, use TempoFast. When the path is fading, use
[TempoDeep](https://github.com/kd9taw/Nexus/blob/main/docs/protocols/tempodeep.md).

### What is TempoDeep?

The robust tier: non-coherent 8-FSK on a 15-second cycle, built to shrug off the
fading that collapses coherent modes (a ~3.7 dB fading penalty in simulation, where
coherent modes lose 10+ dB). It gives up some raw sensitivity to stay decodable on
NVIS, polar, and rough paths. Details in [TempoDeep](https://github.com/kd9taw/Nexus/blob/main/docs/protocols/tempodeep.md).

### Are the TempoFast/TempoDeep performance numbers proven?

The modes work on the air: first TempoFast decode 2026-07-21, first two-station QSO
on 6 m 2026-07-26. The **numbers** come from AWGN and Rayleigh-fading bench sweeps,
re-checked in the test suite and the Windows cross-build, rather than from the air.
Decode-rate-versus-SNR on real bands is the project's #1 remaining gate, and on-air
reports are what close it. Every dB figure Nexus publishes is labeled "simulated" for
exactly this reason.

### How do I help close that gap?

Send honest on-air reports: band, dial frequency, which tier (TempoFast or TempoDeep), distance
and rough conditions, and what you decoded versus what you expected — including the
surprises (false decodes, retransmissions that combined, stations you saw that others
didn't). Field reports are the single most useful contribution right now. Use the
issue tracker at <https://github.com/kd9taw/Nexus/issues/new/choose>.

One thing worth checking before you try: read the clock in the top bar at **both**
ends. A few tenths of a second of UTC error is invisible on FT8 and is fatal to
Tempo.

### Is TempoFast legal to transmit?

TempoFast and TempoDeep are digital data emissions and fall under Part 97 rules for data. Nexus
ships **proposed, editable** default calling frequencies chosen to fall inside US General-class
data privileges and clear of established watering holes (FT8/FT4/JS8/WSPR, CW calling, FM
calling, APRS, satellite). **You are responsible for operating within your own license privileges and local or national band plan.**
US Technician licensees: only the 10 m and 6 m
Nexus channels are within your HF/VHF data privileges. Region 1 and Region 3 operators must check
against their national plan.

The Coordinated QSY (Roam) feature — if enabled — is plain-text, in-the-clear announced frequency
coordination, not encryption or secret hopping. See the [frequency plan](https://github.com/kd9taw/Nexus/blob/main/docs/FREQUENCIES.md).

### Is the Fox (DXpedition) role available?

**Not yet.** Only Hound mode is implemented — you can work a running Fox, and the Hound spread
salts your initial TX offset by a session hash so two hounds are unlikely to collide on the same
audio frequency. Fox multi-payload frames (`K1ABC RR73; W9XYZ <FOX> -08`) are split at ingest and
the sequencer closes cleanly. Running as the Fox is not shipped.

SuperFox mode is **permanently removed**: the QPC table file carries a license that bars use
outside WSJT-X. A settings file with `superhound` saved from an older build loads as plain Hound.

### What about contests?

Contest mode runs ARRL Field Day and Winter Field Day with a dupe-checked all-mode log, the
event's scoring, its bonus checklist, N3FJP and N1MM+ interop, and Cabrillo and ADIF export. The
same mode runs every other contest on the picker in
[Settings ▸ Contests ▸ Event](https://github.com/kd9taw/Nexus/blob/main/docs/guide/settings-reference.md#event), each with its own exchange,
dupe rules, scoring and Cabrillo file. Fully unattended operation is intentionally not
implemented. See [Contesting & POTA/SOTA](https://github.com/kd9taw/Nexus/blob/main/docs/guide/contesting-pota.md).

### Can Nexus decode CW (receive Morse)?

Yes — a live single-signal decoder follows the station at your marker pitch and shows the decoded
text and its speed (it is not a full-band skimmer). Transmit goes through one of the keyer
back-ends described in the [CW chapter](https://github.com/kd9taw/Nexus/blob/main/docs/guide/cw.md). Paddle/iambic input through the app is not
supported — connect paddles to the rig or the WinKeyer directly.

---

## Setup and safety

### Do I need to install Hamlib, WebView2, or drivers first?

On **Windows**, no. Hamlib (for CAT and rotator control) and the WebView2 runtime are
**bundled** in the installer, so Nexus works on a bare PC with no separate installs.
If Windows is missing a USB bridge-chip driver for your rig's interface, the
first-run wizard detects that and gives you the right download link.

That is true on **every** platform now — Windows, Linux (`.deb`, AppImage and both
Pi bases) and macOS all carry Hamlib inside the download. Nothing to install, no
Homebrew, no apt.

Before 1.9.0 only Windows did. Linux leaned on the `.deb`'s `libhamlib-utils`
dependency and macOS on `brew install hamlib`, which left AppImage users — who
install nothing by design — with no CAT until they worked out unaided that they
needed a package nobody had mentioned.

If you ever *do* see Nexus ask for Hamlib, it means its own copy would not start;
installing the system one (`sudo apt install libhamlib-utils` /
`brew install hamlib`) is still a valid fallback. Worth knowing either way: WSJT-X
or your logger working proves only the Hamlib *library* is present — Nexus drives
the radio through the `rigctld` *program*, a separate package those apps don't use.

### Will Nexus transmit on its own?

**Never on launch.** Nexus starts passive — it listens. Every transmission is an
explicit operator action (you send a message, answer, or call CQ). On top of that
there is a transmit watchdog and a **license-class lockout** (Technician / General /
Extra per Part 97, including the 2026 60 m rules) that blocks every transmit path in
software outside your privileges. The presence beacon is off by default.

### About 50 rigs are "supported" — is mine one?

Around 50 rigs are curated out of the box (Icom including the IC-9700 and IC-705;
Yaesu FTDX10, FT-991A, FT-710; Kenwood; Elecraft; FlexRadio; Xiegu; QRP Labs QMX and
more), and Hamlib is bundled, so CAT and rotator control work offline. "Detect my
radio" scans USB and finds FlexRadios on the LAN, then fills in the model, port, and
paired audio in one click.

**Field-verified so far:** the Yaesu FTDX10 and FT-991A, and native-CI-V Icom, where the
IC-9700's own spectrum scope streams into the cockpit as a real panadapter — all on real
hardware. Other rigs use Hamlib's well-established support but have not each been
bench-verified in Nexus specifically, so confirming your particular rig is useful feedback
whatever the version number says.

### What's the story with FlexRadio and Xiegu?

Both work today over **Hamlib CAT** — Flex via SmartSDR's network CAT, Xiegu over
serial — and Flex is discoverable on the LAN with one-click DAX audio pairing. Honest
status:

- **FlexRadio:** there are two paths. Hamlib network CAT is the default and is the
  verified one, on a FLEX-6400M. The **native SmartSDR path** — the Flex native client
  (Nexus's own SmartSDR client), the SmartSDR panadapter, DAX RX and TX audio through
  that client, and the rig's native meters over VITA-49 — ships, and it keeps
  working under Remote Desktop where the DAX sound devices are invisible. It is
  **opt-in, off by default, and not yet confirmed on hardware here**; turn it back off
  if decodes stop.
- **Xiegu:** supported via Hamlib CAT (e.g. the G90), but **not yet verified on hardware**
  in Nexus. If you run one, a field report is welcome.

### Why is the download about 210 MB?

Because everything is bundled: the WebView2 runtime, Hamlib (CAT + rotator), and the
whole DSP stack. That is the tradeoff for working offline on a bare PC with no
separate installs and no admin rights — a per-user install that just runs.

### Why does the installer warn that it's unsigned?

Nexus ships **unsigned** today, so Windows SmartScreen will show a warning when you
run the installer. This is what an unsigned build from an individual developer looks
like — code-signing certificates are a paid, identity-verified process, and 1.0 does not
change that. To install safely,
**verify the SHA-256 hash** of the download against the value published on the release
page before running it. Click "More info → Run anyway" once the hash matches.

### I am a non-US operator. Does the license lockout block me?

The default license class is **Open** (no lockout), so Nexus does not restrict transmit on a fresh
install. The lockout enforces US FCC Part 97 Region 2 sub-band rules only (Technician / General /
Amateur Extra segments and the grandfathered Novice and Advanced ones, including the 2026 60 m
subband; transmitter power limits are not checked). Non-US operators should leave the class set to
Open. No other national band plans are modeled.

### Nexus says a radio was plugged in. What did it do to my radio?

Nothing. It read the computer's own list of USB devices and opened no port. **Never for this one**
stops the message for that device; see
[Settings ▸ Radio ▸ Rig & CAT](https://github.com/kd9taw/Nexus/blob/main/docs/guide/settings-reference.md#rig--cat) for what each button does.

### How does "Detect my radio" work?

Click **Detect** in [Settings ▸ Radio ▸ Rig & CAT](https://github.com/kd9taw/Nexus/blob/main/docs/guide/settings-reference.md#rig--cat). Nexus reads
USB descriptors: if the bridge-chip vendor ID matches Silicon Labs CP210x, FTDI, WCH CH340, or
Prolific PL2303, it gives an OS-aware driver hint. If the radio names itself over USB (`IC-705`,
`QMX`, or an Icom such as the IC-7300 that writes its model in its USB serial number), it fills in
the Hamlib model. A radio you have already set up is listed under your own name for it. Two serial
ports on one Silicon Labs chip are listed as "Looks like a Yaesu", with which port is CAT and which
one is keying: the model is not known, so you pick it. Detect opens no serial port and sends nothing to a radio. The setup
wizard's Detect also looks for an SDR program's TCI server on this computer. It finds the radio's
sound card by where it is plugged in: the same USB device or the same USB hub as the radio's port.
Where that does not tell, one radio and one sound card with a radio's name (`USB Audio CODEC`, as
in a SignaLink) are put together, and the row asks you to check it. In any other case Nexus picks
no sound card and says so. On a generic cable (e.g. a CH340 cable reporting only "USB Serial") you
get the serial port, but must pick the rig model yourself.

**Copy USB details**, under the list, copies what USB says about these devices: names and numbers
only, and the model an Icom writes in its serial number. The serial number, your callsign and any
port or file path are left out.

### Can I share the radio with WSJT-X while running Nexus?

Yes — **Settings ▸ Other programs ▸ Programs that use this radio (rigctld) ▸ Share this radio with other programs**
is on by default. Nexus listens on a configurable port (default 4532) as a rigctld-compatible TCP
server. WSJT-X or any Hamlib NET rigctl client points at `localhost:4532`, and Nexus passes
frequency, mode and PTT through to the rig, behind its own transmit guards. If another program
already holds the port, Nexus shares on another one and shows that address there. What to set
in each program: [Programs that share the radio](https://github.com/kd9taw/Nexus/blob/main/docs/guide/share-the-radio.md).

Nexus can also ride an upstream WSJT-X or JTDX decode stream over UDP port 2237 in companion
mode — see [interop](https://github.com/kd9taw/Nexus/blob/main/docs/interop.md).

### Will JTAlert and GridTracker still work?

Yes, once you turn on **WSJT-X UDP API** in Settings ▸ Other programs ▸ WSJT-X and programs that speak its UDP — it is
**off by default**. Its address already defaults to `127.0.0.1:2237`, WSJT-X's own, so nothing
else needs setting. Nexus then sends the standard WSJT-X UDP datagrams (Decode, Status,
QsoLogged, LoggedADIF, Heartbeat) and accepts HaltTx, Clear, Replay, Location,
HighlightCallsign, FreeText and Reply. During Field Day the Status message sets
`special_op = 3`, so JTAlert and GridTracker switch to their Field Day behavior.

### Can I keep my existing logger (N1MM+, HRD, Log4OM)?

Yes, two ways:

- **UDP QsoLogged datagrams** go to `127.0.0.1:2237` just as WSJT-X sends them; N1MM+, HRD and
  Log4OM can receive these and log the contact on their side.
- **Sharing the radio** (above) lets those programs read and set the rig through Nexus.

For Field Day, Nexus also pushes each contact to N3FJP over TCP and broadcasts N1MM+
contactinfo datagrams. See [interop](https://github.com/kd9taw/Nexus/blob/main/docs/interop.md) and
[Contesting & POTA/SOTA](https://github.com/kd9taw/Nexus/blob/main/docs/guide/contesting-pota.md).

---

## Data, licensing, and platforms

### Where does my data go?

Your log stays **local**, in an ADIF file on your machine. Uploads happen **only** to
the services you explicitly configure — LoTW, QRZ, ClubLog, eQSL, HRDLog.net — and
those credentials live in the **OS keychain** (Windows Credential Manager, the macOS
Keychain, or the Secret Service keyring on Linux and the Pi), never in a plaintext
config file.
Journey/achievement progress never leaves your computer. Nexus has no analytics and no
phone-home about how you use the program. The outbound traffic is the connectors you turn on,
PSK Reporter spot uploads, the Open Spotting Network below if you take part, and a callsign when you
press for a [report card](https://github.com/kd9taw/Nexus/blob/main/docs/guide/report-card.md).

PSK Reporter uploads are **on by default**, and what they send is public: the stations you
hear, with your callsign and grid, go to PSK Reporter's public map, where anyone can see
them. Turn them off in Settings ▸ Spots and alerts
(**PSK Reporter**).

### What is the Open Spotting Network, and what does it send?

The [Open Spotting Network](https://openspotting.org) is an open amateur
radio research and data project. It studies propagation, spotting activity and
the chance that a call to a station ends in a contact. Nexus can take part, and **it is off until you turn it on**:
the welcome screen shows one box, "Take part in the Open Spotting
Network", unticked, and both of its settings go on only if you tick it and continue. The same tick
also starts the band figures in Conditions, with their opening and closing notices. Left
unticked, nothing is turned on and nothing is sent, except a callsign when you press for a
[report card](https://github.com/kd9taw/Nexus/blob/main/docs/guide/report-card.md). You can also turn it on later in
**Settings ▸ Spots and alerts ▸ Open Spotting Network**. If you said yes in 1.26.0-beta.6, where the box
started ticked, that yes still counts: it stays on until you turn it off there.

While it is on, about once a minute Nexus sends the network's server your callsign, your
four-character locator, your band and mode, and the callsigns you are decoding with how strongly
each is heard, and gets back a score for those stations. Each time you call a station at least twice, it also sends one record:
whom you called and when, how strongly you were decoding them, how many times you transmitted, and
whether a contact was made and logged. It also sends your station details, taken from your
settings (your station power, and the antenna of your active station profile with its
gain and whether it turns): the network never asks you for anything Nexus already knows. Records
carry your callsign, so they show when you were on the air and whom you called. No audio, no logbook and no exact location are sent, only FT8 and FT4
calls are recorded, and nothing is sent while a contest is running. The server sees your internet
address. It does not store the address itself: with each record, and with what your radio decodes, it stores a scrambled marker of it,
the same for one address on one day. For about a month, though, whoever runs the server could match
a marker to the address it came from, and Cloudflare, which hosts the server, keeps the address in
its request logs for up to seven days. While "Share how my calls end" is on, the server also keeps
its own copy of each reply for eight days, then only the part for a station you called, for as long
as that call's record. What the network keeps, and how to have your records removed, is at
[openspotting.org/your-data](https://openspotting.org/your-data); questions go to
hello@openspotting.org. To have your records removed, write there and name your callsign. What your
radio decoded is not deleted: it is kept, with your callsign as the receiver, the times you were transmitting and that day's scrambled marker of your internet address. Only the messages you sent are taken out of it, with their audio offset and power.

**Band figures.** The network also publishes band figures, and Nexus can show them in Conditions:
which bands are likely open from your area in the next hour, the DXCC entities being heard there,
and where you may be heard. For the band figures in Conditions, Nexus asks the server and sends the
first two letters of your locator and, for "Who may hear me", the band, with no callsign. It asks
while one of those boxes is on screen and for up to a minute and a half after, and about every 15
minutes while notices are on; sooner after a failed or late answer. Cloudflare, which hosts the
server, keeps your internet address in its request logs with those two letters and, for "Who may
hear me", the band, for up to seven days. Your logbook is not sent. The "New" marks beside entities
are worked out on this computer. Nothing is asked during a contest, Field Day or an Unassisted
entry. In Settings ▸ Spots and alerts ▸ Open Spotting Network you can turn them on later, or stop them with “Stop
using the band figures”.

**The report card.** [Station ▸ Report card](https://github.com/kd9taw/Nexus/blob/main/docs/guide/report-card.md) is apart from all of the above: it works
whether or not you take part, and it sends only when you press its button. A press sends the callsign
in its box, yours or another, and **Open** sends the card's callsign and the band. What is kept of it,
and by whom, stands beside the button.

**What your radio decodes.** “Share what my radio decodes” goes with “Share how my calls end”: the
welcome screen's tick turns both on. If you already shared how your calls end before this version,
Nexus asks you once, on a page of its own, and sends none of it until you tick that box and continue;
a no saved on that switch in Settings is your answer, and the page is not shown.
It starts with the first period that begins after your yes, or after a contest ends.
While it is on, about once a minute Nexus sends the FT8 and FT4 messages your radio decoded, with
your callsign and four-character locator: the start of each period, the band and dial frequency, and
each message as decoded with its signal report, time offset and audio offset. It also says in which
periods your radio decoded nothing (only periods in which Nexus was really listening for FT8 or FT4
on the band) and in which you were transmitting, and for those the message you
sent, with any locator in it cut to four characters, its audio offset and, only if you entered your
radio's rated power and the radio reports a level, its power (never your **Station power** setting). Only what Nexus decodes itself is sent, not what WSJT-X or JTDX passes to it. These are kept
with no time limit and may be published with your callsign as the receiver, much as PSK Reporter
shows who heard whom. Nothing is sent during a contest, Field Day or an Unassisted entry. To stop
only this, turn off “Share what my radio decodes” in Settings ▸ Spots and alerts ▸ Open Spotting Network.

After each test of the score, every call made between the start of the tested version and the
test is published without your callsign: a number in its place (the same for all your calls in
that test), the hour, band and mode, the score, the signal report, whether a contact was made, and
the callsign of the station you called. Published calls cannot be taken back. Someone who compares
these calls with public reception reports, or the station you called, may be able to tell which
number is you, and so see all your calls in that test. This is more likely while few operators
take part.

To turn it off, or to see what is waiting to be sent and delete it (the call records exactly as they
will go; for what your radio decodes, how many periods and messages), open **Settings ▸ Spots and alerts ▸ Open Spotting Network**:
"Share how my calls end", "Show scores" and "Share what my radio decodes" are separate
switches there. See the [settings reference](https://github.com/kd9taw/Nexus/blob/main/docs/guide/settings-reference.md#open-spotting-network).

### Is Nexus really free? What's the license?

Yes — Nexus is **free and open source under the GPL-3.0.** There is no paid tier, no
subscription, and no "pro" upsell. The GPL means you get the complete source, you can
study and modify it, and any distributed derivative must also be GPL-3.0. Nexus builds
on WSJT-X's GPL heritage (the 77-bit message packing, LDPC FEC, and FFTW
infrastructure), which is why the shared message layer is compatible with the modes
you already run.

### Where is the source code, and can I contribute?

The repository is <https://github.com/kd9taw/Nexus>. Contributions are welcome —
issues, field reports, and pull requests all help. The most valuable ones are **on-air decode reports**
for TempoFast and TempoDeep (see "How do I help close that gap?" above)
and **rig confirmations** for radios beyond the ones the author has bench-verified. Bugs,
propagation-model feedback, and interop reports against your particular logger or cluster
are all useful.

### Mac or Linux?

**Linux ships**, as `Nexus_<version>_pc_amd64.deb` and `Nexus_<version>_amd64.AppImage`,
and 64-bit **Raspberry Pi OS** on a Pi 3, 4 or 5 gets its own `.deb` per base —
`Nexus_<version>_pi_arm64_bookworm.deb` and `Nexus_<version>_pi_arm64_trixie.deb`. All
platforms build from the same tree and ship together every release. Hamlib is bundled, so CAT
works out of the box on all three. On a slower Pi,
**Settings ▸ FT8 and FT4 ▸ Decode depth ▸ Fast** keeps FT8 and FT4 decoding in real time.

**macOS ships too, since 1.5.0**, as `Nexus_<version>_aarch64.dmg` for Apple Silicon
(M-series) and, since 1.22.0, `Nexus_<version>_x64.dmg` for Intel Macs, both
for macOS 12 or later — signed and notarized, so Gatekeeper opens them without a warning, and
they self-update like the Windows build. Hamlib is bundled, so CAT needs nothing installed.

### Will there be automatic updates?

They already work. A new version downloads quietly in the background and then offers to
install. Nothing installs behind your back and nothing happens on a schedule: the button
waits for you, and it stands down while you are transmitting, tuning, in a contact or
running CQ, and tells you which. Every update is signed and verified before it is applied,
and an altered installer is refused. Windows, macOS and the Linux AppImage update in
place; the `.deb` packages, both Raspberry Pi ones included, are managed by your package
system and notify you instead.

Nexus asks you once whether you want beta versions, the first time you start 1.27 after an
update or the third time you start a new install, and you can change your answer any time in
**Settings ▸ Nexus itself ▸ App updates**.

### Why does eQSL not count toward DXCC here?

ARRL's DXCC rules accept only LoTW, paper QSL, and approved bureau cards for award credit; eQSL
is not an accepted confirmation source for DXCC or any other ARRL award. Nexus keeps the two
apart: an eQSL confirmation marks the contact confirmed (you did make it) but does not count it
toward DXCC, WAS, Honor Roll or Challenge, so eQSL-confirmed contacts never inflate your DXCC
count.

CQ's awards are different. CQ accepts eQSLs from Authenticity Guaranteed (AG) members for WAZ and
WPX, and Nexus counts AG eQSLs toward WAZ, as CQ does.

### Where is my log file?

In Nexus's data folder: the logbook is a database, `log.sqlite3`, and beside it `log.adi`, a
plain ADIF 3.1.8 copy of every contact kept up to date a moment after each change. `log.adi` is
the file to back up, and any logger can read it. The folder for each platform, and the backups
Nexus takes by itself, are listed in [Install](Install#where-your-data-lives).

### Do the upload connectors (LoTW, QRZ, ClubLog, eQSL) run automatically?

Only if you turn them on. Upload on log for QRZ Logbook, ClubLog and eQSL is **off by default**
(Settings ▸ Uploads and lookups ▸ Connections). LoTW upload is manual by default and goes through your
installed TQSL, which Nexus does not bundle. An opt-in **Upload to LoTW automatically** switch
(Settings ▸ Uploads and lookups ▸ Confirmations ▸ LoTW) runs the same batch on a timer every few hours; it
needs a Station Location, it is refused while "Sign from ADIF location" is on, and one refused
batch stops it until you fix the cause.

**ClubLog also needs a developer API key.** Official installer builds bundle one, so you only
need your ClubLog email and Application Password. If you build from source (the key is never in
the public repository), pushes fail with an error that says how to get a free key and where to
add it.

Confirmation downloads (LoTW, eQSL InBox) are started by hand. The QRZ delta sync (**Pull confirmations automatically**)
is the other timer, opt-in and off by default.

---

**More:** [Quick Start](Quick-Start) · [Install](Install) · [Rig Setup](Rig-Setup)
· [Documentation](Documentation) · the deep protocol docs
[on GitHub](https://github.com/kd9taw/Nexus/tree/main/docs).

*License: GPL-3.0 · by KD9TAW · Repository: <https://github.com/kd9taw/Nexus>*
