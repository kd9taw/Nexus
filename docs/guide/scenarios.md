# Scenarios & troubleshooting

Jobs that cross several chapters. Each one names what you need before you start,
the steps in order, what you should see when it worked, and what to do when it
did not.

The per-section chapters stay the reference for one screen. This page is for the
work that does not live on one screen: stopping a transmission, getting a dead
receive path decoding again, arriving from another program, and running a station
that is not the simple one-radio-online case.

## Stop a transmission

**When you need this:** a transmission is going out and you want it off the air
now — wrong frequency, wrong message, a stuck key, a neighbor on the phone.

**Before you start:** nothing. This is the one job in Nexus that has no
prerequisites by design.

### The rule

**Every operating screen keeps its stop controls on screen at all times.** They are in the
**transmit strip**, the line under the waterfall or scope, and in the dock at the foot of the
screen. Neither is a panel: no board, no **⊞ Panels** list and no **Arrange** can move or
remove them, so nothing you do to a screen's layout can take away the last way to stop
transmitting. That is held by tests that remove every panel on every operating screen, one at
a time and then all at once, and look for the stop controls by name.

### Steps

1. **Press `Esc`.** On every operating screen (Phone, CW, FT, Tempo, RTTY, PSK, JTTY, SSTV,
   APRS and JS8), on Conditions, on Satellites, on POTA/SOTA, and on the Contest screen while a
   contest is running, this stops the transmission from anywhere on that screen, even with the
   cursor in a text box. It is the same stop as **Stop TX**, so it turns transmit off as well: the
   strip's first button then reads **TX Off**. A menu or dialog open on that screen closes on
   the same press. With a drop-down list hanging open, such as **Sort** on POTA/SOTA, the first
   `Esc` only closes the list: press it again. In CW, RTTY and PSK, with an F-key's editor open and nothing on the air,
   `Esc` closes the editor instead and leaves transmit on. In Phone, if you are holding the
   space bar or the **PUSH TO TALK** button, let go (with **Lock** on, press it again).
2. **If `Esc` did nothing, press `Stop TX`.** On an operating screen it is in the transmit
   strip on all ten. On the screens with no transmit strip (Needed, Spots,
   DXpeditions, Logbook, Awards, Stats, Contest, POTA/SOTA, Memories, Repeaters, Mail and
   Settings) it is at the right end of the row under the top bar, beside **Tune**. It is
   never disabled and never hidden. On Satellites it stands there alone, without **Tune**, and
   the Satellites window has it at the top right. Conditions draws no **Stop TX**; `Esc` is the
   stop there. On Satellites, on POTA/SOTA, and on Contest while a contest is running, either
   one stops.
   On the other screens without a strip `Esc` is not a stop, so use the button.
3. **Press `TX Off`, in RTTY, PSK, JTTY, SSTV and APRS.** The strip's first button reads
   **TX On** while transmit is on; pressing it cuts what is on the air, drops what is queued,
   and leaves transmit off so nothing can start again. **In FT, Tempo and JS8 it is not a stop:**
   the message already going out finishes, and only the next one is held. Use **Stop TX**
   there. In Phone and CW, at the station, the same place shows **TX On** or **TX Off**
   as a readout, not a button.
4. **If a tune carrier is up, press `Tune` again.** Tune is a switch: the button stays lit
   while the carrier is up, and the second press drops it. It also stops by itself when the
   tune watchdog runs out.

**Expected result:** the rig unkeys, the TX meters fall to zero, and the TX lamp in the top
bar goes out. In RTTY and PSK the continuous-TX latch drops too, so nothing you typed ahead
goes out.

### Which control is where

The controls that stop a transmission, screen by screen, by the names they have on screen:

| Screen | In the transmit strip | In the dock | Keyboard |
|---|---|---|---|
| FT (FT8, FT4 and the other FT modes) | **Stop TX** · **Tune** (the tune carrier only) | — | `Esc` · `Alt+H` |
| Tempo | **Stop TX** · **Tune** (the tune carrier only) | — | `Esc` |
| Phone | **Stop TX** · **Tune** (the tune carrier only) | **PUSH TO TALK**: let go (with **Lock** on, press it again). While you are keyed it reads **ON AIR — release to stop**. | `Esc` · the space bar: let go (with **Lock** off) |
| CW | **Stop TX** · **Tune** (the tune carrier only) | — | `Esc` |
| RTTY | **Stop TX** · **TX Off** · **Tune** (the tune carrier only) · **Auto on**: press it off · **Esc Abort**, live while an automatic contact is running | **Esc Stop**, live while an over is going out or continuous TX is latched | `Esc` |
| PSK | **Stop TX** · **TX Off** · **Tune** (the tune carrier only) | **Esc Stop**, live while an over is going out or continuous TX is latched | `Esc` |
| JTTY | **Stop TX** · **TX Off** · **Tune** (the tune carrier only) | **Esc Stop**, live while a message is going out | `Esc` |
| JS8 | **Stop TX** · **Tune** (the tune carrier only) | — | `Esc` |
| SSTV | **Stop TX** · **TX Off** · **Tune** (the tune carrier only) | **Stop**, beside **Send**, live while a picture is going out | `Esc` |
| APRS | **Stop TX** · **TX Off** · **Tune** (the tune carrier only; offered where the radio reports a tuner) | — | `Esc` |
| Satellites | No strip: **Stop TX** alone at the right end of the row under the top bar; in the Satellites window, at the top right | — | `Esc` |
| Conditions | No strip and no **Stop TX** | — | `Esc` |
| Contest, while a contest is running | No strip: **Stop TX** and **Tune** at the right end of the row under the top bar | — | `Esc` |
| POTA/SOTA | No strip: **Stop TX** and **Tune** at the right end of the row under the top bar | — | `Esc` |
| Needed, Spots, DXpeditions, Logbook, Awards, Stats, Memories, Repeaters, Mail, Settings, and Contest with no contest running | No strip: **Stop TX** and **Tune** at the right end of the row under the top bar | — | None: `Esc` is not a stop on these screens |

Three notes on the table:

- **TX On / TX Off is in the strip on every operating screen**, and it is listed only where
  pressing it off stops what is on the air. In FT, Tempo and JS8 the message going out
  finishes first; in Phone and CW, at the station, it is a readout.
- **RTTY's and PSK's Continuous key in the dock is not a stop.** It is the key marked
  **TX**, and it reads **On air** while it is latched; pressed off, it lets what you already
  typed finish. JS8's **Drop queue** is the same kind: it empties the queue and lets the
  frame on the air finish.
- **A window you have torn off stops the station too.** `Esc` in the contest's own windows
  (the logger, the Contest screen's second window, the scoreboard, the club board), in a
  torn-off Phone or CW band map, and in a board's own window sends the same stop.

One more stop can be put away: Phone's voice keyer has its own **■ Stop** in the dock, and
folding the keyer to its one button takes that **■ Stop** with it. Folding also stops a
voice message that is playing. **Stop TX**, **PUSH TO TALK** and `Esc` stay where they are.

### If the rig is still keyed

**A latched RTTY or PSK over has one more stop that nobody presses.** Those two
modes hold the transmitter up with no pre-computed end, so the engine re-checks
every transmit gate continuously and drops the latch — not just the text feed —
the moment one goes down. Leaving the section, a QSY out of your privileges, a
tune, or a radio handoff each unkey it within a tick. That is a property of the
continuous-TX latch; do not count on it in the other modes.

Otherwise:

1. **Unkey at the radio.** The rig's own PTT, or its power switch, is the
   backstop and it always wins. Nothing in software outranks it.
2. **A held mic PTT is not something Nexus can release.** If the app says "Mic
   PTT is held", the key is down outside the app: a stuck foot switch, a mic
   button, or a CAT-broker client holding PTT. Nexus deliberately does not
   override a held key.
3. **Stop the radio's own voice memory at the radio.** If the radio is playing a
   message from its own voice memory and has stopped answering Nexus, **Stop TX**
   may not end that message.

If a stuck transmitter survived a **Stop TX**, that is a defect worth reporting —
say which screen, which control you pressed, and what the transmit strip showed.

## The rig will not key

**When you need this:** you press send and nothing goes out, or a refusal message
appears.

**Before you start:** know your callsign is set, and know which band and mode the
rig is actually on.

Nexus refuses a transmission for one of a small number of reasons, and it always
says which. Work down the list:

1. **"TX locked."** With a US license class set, the message says which of four
   things it is, and the way out. *The mode:* no class may use it there, so change
   the mode or go where it says the mode starts or ends. *The band:* the frequency
   is outside the US ham bands. *Your class:* it names the lowest class that may
   transmit there and the one you have set; if that one is wrong, correct it in
   [Settings ▸ You ▸ Operator & Radio](settings-reference.md#operator--radio).
   *An edge:* the dial is right and your signal would reach past the end of your
   segment, so tune a little the way it says. Nexus also checks the other sideband
   of the dial in some places, and says so when only that is past the edge: below
   10 MHz it checks LSB too, so a General in USB on 3.800 reads it. In RADEV2 you read
   it only until your radio has reported that it is on USB, or if it never does.
   Until you set a US class Nexus assumes **Open**, and locks nothing for your
   license. Under split, the message names the frequency it is judging — the
   *transmit* one, which is not the one you are listening on. In FT8, FT4, FT2 and JS8 the
   whole signal counts, its top as well as your TX offset: near the edge of your
   privileges, move the TX offset further inside.
2. **Transmit is off.** The first button of the transmit strip reads **TX Off**. Click it
   on. Receive works with it off; nothing transmits.
3. **Your callsign is not set.** Every network- and air-facing path checks it.
   [Settings ▸ You](settings-reference.md#operator--radio).
4. **Something else holds the transmitter.** Nexus arbitrates one transmitter
   between eight owners, and names the one holding it:

   | What it says | Who has it | What to do |
   |---|---|---|
   | Another transmission is in flight — stop it first | The FT8/FT4 slot sequencer | `Esc`, or **Stop TX** |
   | Tune carrier is up — stop tuning first | The tune carrier | Press **Tune** again |
   | Mic PTT is held — release it first | A held mic key, yours or a CAT-broker client's | Release the key at the rig |
   | A voice message is transmitting — stop it first | The voice keyer | **■ Stop** in the voice keyer, or **Stop TX** |
   | CW is sending — stop it first | The CW queue | `Esc` |
   | RTTY is transmitting — stop it first | An RTTY over, or the continuous-TX latch | `Esc` |
   | PSK is transmitting — stop it first | A PSK over, or the continuous-TX latch | `Esc` |
   | An SSTV image is transmitting — stop it first | An image in flight | **Stop** |

5. **The transmit watchdog tripped.** A continuous-TX limit was reached and
   transmit auto-halted. Re-enable TX to clear it.
6. **RTTY only, on the FSK backend:** the data line and a serial PTT line are
   configured onto the same physical line. Fix it in
   [Settings ▸ RTTY and PSK ▸ RTTY](settings-reference.md#rtty).

**Nothing refused and still no RF?** Then the software thinks it transmitted and
the problem is downstream. Use **Prove TX** on the
[Setup health strip](settings-reference.md#setup-health) in Settings ▸ Radio: it keys a
~2-second tune carrier to test the whole CAT → PTT → RF path, asks for
confirmation first, and shows forward power while it keys. Have an antenna or
dummy load connected. If Prove TX produces power and your mode does not, the
fault is in that mode's audio path or drive; if Prove TX produces nothing, it is
CAT, PTT wiring, or the radio.

## Nothing is decoding

**When you need this:** the waterfall is blank, or it looks alive but no text
appears.

**Before you start:** know which sound card the radio's receive audio arrives on.

1. **Look at the waterfall first.** Band noise should show as a moving floor. A
   flat, dead waterfall means no audio is reaching the app — this is a device
   problem, not a decoder problem. Go to step 2. A lively waterfall with no text
   means the decoder is not armed or is looking in the wrong place — go to step 4.
2. **Check the input device.**
   [Settings ▸ Radio ▸ Audio](settings-reference.md#audio) ▸ **Input Device (RX)**.
   The **Live input spectrum** on that page shows what the selected
   device hears; if it is flat there too, the device is wrong. **Refresh**
   re-scans, which matters after plugging a USB interface in.
3. **Check the level.** **RX Level** on the same page should read around 30 dB, and the
   sentence under it says whether the sound is too quiet, good or too loud and what to turn.
   Anything from about 15 to 60 dB decodes. Red is too hot — turn the rig's audio
   output down. Under 15 dB, raise **RX Gain** until the meter comes up; the
   meter responds when you release the slider.
4. **Check the section is armed.** RTTY and PSK do not decode until their
   receiver is armed — see [RTTY](rtty.md) and [PSK](psk.md) for what arms them
   and what the pane head shows when it is not armed. FT8/FT4, JS8 and SSTV
   decode without arming.
5. **Check you are on the right frequency and mode.** The rig has to be in a data
   mode with a wide enough filter, on the dial the mode expects.
   [Settings ▸ FT8 and FT4 ▸ Working Frequencies](settings-reference.md#working-frequencies)
   holds the dial each mode starts on.
6. **Check the clock.** FT8, FT4, JS8, Tempo and the other slotted modes decode
   against UTC slots. On the FT and Tempo screens the clock chip, with the slot timing in
   the row under the top bar, shows the clock offset; a machine more than a second or two
   out decodes badly or not at all. Fix it with the operating system's time sync, not in
   Nexus.

**Expected result:** the waterfall shows a moving noise floor, RX Level sits near
30 dB, and decodes appear at the end of each period.

## Move over from WSJT-X

**When you need this:** you have been running WSJT-X and want Nexus to be the
station instead — or alongside.

**Before you start:** a copy of your existing log as ADIF, and WSJT-X closed if
it is holding the same sound card and CAT port. Two programs cannot own one
serial port.

1. **Set your station up** — callsign, grid, license class, rig, sound card.
   The first-run wizard covers all four.
2. **Bring the log across.** **Import ADIF** in the logbook takes a WSJT-X
   `wsjtx_log.adi` (or an export from any other logger). It adds contacts you do
   not have and applies confirmations and award credits to ones you do. A toast
   reports the two counts separately. See
   [Logbook & QSL](logbook-qsl.md).
3. **Point your existing tools at Nexus.** If you run JTAlert or GridTracker,
   turn on **WSJT-X UDP API** in
   [Settings ▸ Other programs ▸ WSJT-X and programs that speak its UDP](settings-reference.md#wsjt-x-and-programs-that-speak-its-udp)
   — default `127.0.0.1:2237`, the address those tools already expect. For
   loggers that tail a decode file, turn on **Write ALL.TXT decode log**; it is
   written only while that is on, and the file first appears after the next
   decode.
4. **Turn on your confirmation services** in
   [Settings ▸ Uploads and lookups ▸ Confirmations](settings-reference.md#confirmations)
   — LoTW, QRZ, ClubLog, eQSL, HRDLog. Then pull your confirmations down once;
   the first pull covers your whole history.

**Expected result:** your entity, band and mode counts in
[Awards & Journey](awards-journey.md) match what you had. If they do not, the
import is the thing to check first — Awards counts the local log and nothing
else.

**The keyboard you know.** The FT screen answers WSJT-X's keys: `Esc`, `F4`, `F6`,
`F11` and `F12` (with `Shift` or `Ctrl` too), `Alt+1`–`Alt+6` and `Ctrl+1`–`Ctrl+6` for the Tx rows, and the `Alt` and
`Ctrl` letter keys (`Alt+N` TX On / TX Off, `Alt+H` Stop TX, `Alt+T` Tune, `Alt+D`,
`Alt+E`, `Alt+G`, `Alt+Q`, `Alt+R`, `Ctrl+R`, `Ctrl+L`, `Ctrl+E`, `Shift+E`, `Ctrl+F`).
`F4` clears the DX call even with the cursor in a box. The
[keyboard reference](index.md#keyboard-shortcuts) says what each one does.

## Run two radios

**When you need this:** a second rig on the desk, or one rig for HF and another
for VHF.

**Before you start:** each radio needs its own CAT connection and its own sound
card. Add and route them in
[Settings ▸ Radio ▸ Radios](settings-reference.md#radios) — the roster, band
routing, and which radio is ACTIVE.

The chapter that carries the worked example is
[Settings reference ▸ Radio](settings-reference.md#radios). What matters for
every other page: **one transmitter is arbitrated at a time**, and a radio
handoff is one of the events that unkeys within a tick. If a transmission stops
when you did not stop it, a band change or a handoff is the usual reason.

## Run a club event

**When you need this:** Field Day, Winter Field Day, or any multi-operator event
on one log.

**Before you start:** the class, section and exchange for your entry, set in
[Settings ▸ Contests ▸ Field Day](settings-reference.md#field-day);
and, for more than one position, a host on the LAN in
[Settings ▸ Contests ▸ Club Sync](settings-reference.md#club-sync).

Both are written up in [Field Day & POTA/SOTA](contesting-pota.md). The
cross-cutting pieces:

- **The club band board tears off** onto a second monitor or a TV, set in glance
  type because it is read across a tent rather than at the keyboard. See
  [Windows you can tear off](index.md#windows-you-can-tear-off).
- **The CW macros change** during a Field Day event — the exchange set replaces
  the ragchew set. [CW](cw.md) has both tables.
- **Dupes are shared live.** With club sync on, each position's contacts stream
  to the host as they are logged, and the host pushes back the club-wide dupe
  list that drives the while-typing dupe warning. It is not a merge afterward.
- **While hosting is on, anyone who can reach the host can join**, on any
  network it is on, public Wi-Fi included: there is no join password. Turn
  hosting off when you are not at a club site. Contacts logged while the
  network is down re-send on reconnect, and hosting can move to any other
  position if the host PC dies.

## Operate with the feeds down

**When you need this:** no internet at the site, or the cluster and PSK Reporter
are unreachable.

Nexus is built so the station still works. What changes:

| Still works offline | Needs a feed |
|---|---|
| Every mode: decode, transmit, log | The [Needed board](needed-dx.md) — every row is a spot or a reception report |
| The [logbook](logbook-qsl.md), including edits and export | [Spots](spots.md) — the raw cluster and RBN traffic |
| [Awards & Journey](awards-journey.md) — counted from the local log, no network at all | [DXpeditions](dxpeditions.md) — the expedition list |
| [Stats](stats.md) | Confirmation upload and download |
| [Satellites](satellites.md) pass prediction, from the orbital elements already downloaded | Fresh orbital elements — refresh them before you leave |
| [Memories](memories.md) and [Repeaters](program.md) channel lists you already have | Repeater lookups for a new location |

**Before you go:** refresh the orbital elements
([Settings ▸ Satellites ▸ Orbital elements](settings-reference.md#orbital-elements)),
the country file
([Settings ▸ Logbook ▸ Country file (DXCC)](settings-reference.md#country-file-dxcc)),
and the LoTW users list
([Settings ▸ Logbook ▸ LoTW users list](settings-reference.md#lotw-users-list)).
All three are local files once fetched.

The feed chips among the **NOW** chips in the top bar tell "connected but quiet" apart
from "down", so a dead cluster reads as dead rather than as a quiet band.

## Keep good time with no internet

**When you need this:** FT8 or FT4 at a site with no internet, such as Field Day
in a field or a park.

**Why it matters.** FT8 and FT4 transmit and decode in fixed UTC slots, so your
clock has to be within about a second of UTC. WSJT-X asks for the same ±1 second.
Other stations' clocks are off by a little too, so a clock that is a second or
more out starts to cost you decodes. When it is a few seconds out you decode
nothing and nobody decodes you.

**What Nexus already does.**

- **It corrects its own FT timing.** With **Clock check (NTP)** on (the default,
  [Settings ▸ FT8 and FT4](settings-reference.md#ft8-and-ft4)), Nexus
  measures the PC's clock against internet time servers. It then moves its own
  transmit and decode windows by the difference. The Windows clock is not
  changed. The clock chip, in the row under the top bar on the FT screen, shows the
  offset it is correcting for, such as "clock +0.40s ✓", and its tooltip says how old the measurement is.
- **It keeps correcting for a while after the internet goes.** Nexus goes on
  using the last measurement for as long as the PC's clock can be trusted not to
  drift far. That is about 80 minutes on a PC whose drift it has not measured.
  After that the chip reads "clock unchecked" and slot timing follows the PC's
  own clock again.
- **It does not correct a big error.** A clock more than a minute out is shown
  and not corrected, because your logged contact times would be wrong by the same
  amount. Logged times always come from the PC's own clock.
- **It can tell from what it decodes.** Before any measurement has come back,
  the chip reads **Sync** or **No Sync** from how far the stations you decode land
  from the slot edge. **No Sync** means the median over your recent decodes is
  half a second or more.

None of this sets the PC's clock. With no internet Nexus has no source of true
time. So set the clock right before you go, and keep it right on site:

1. **Sync before you leave.** Connect to the internet and sync the clock. On
   Windows use Settings ▸ Time & Language ▸ Date & time ▸ **Sync now**. On a Mac,
   turn on "Set time and date automatically". Start Nexus while you are still
   online, so the clock chip shows a ✓. A clock synced this way starts the day
   right, and Nexus's correction then carries on for the first part of the event.
2. **Use a phone's hotspot on site.** If a phone has a cell signal, connect the
   laptop to its hotspot for a minute and sync the clock again. Nexus's clock
   check measures the clock on that connection too.
3. **Use a GPS receiver when there is no signal at all.** A USB GPS receiver and
   a program that sets the clock from it give you UTC with no network. On Linux,
   gpsd with chrony does this. A receiver that only sends NMEA sentences is good
   to about a second, according to gpsd's own documentation. That is enough for
   FT8 but has little to spare. A receiver with a PPS output does much better.
4. **Check it on the air.** Once you are decoding, watch the chip and the DT on
   each decode row. Decodes that sit near 0.0 DT mean your clock agrees with the band.

**For a club event.** Set every laptop's clock before the event starts, all from
the same good source (the internet before you leave, or the GPS on site). The
host's club board has a **Clock** column showing how far each position's clock
is from the host's. That tells you the positions agree with each other, not that
any of them is right. If the host is a second out, every laptop copied from it
is a second out too, so set the host from a true source first. Nexus never
changes a clock on any position: put a wrong one right in that PC's own date and
time settings. See
[Run the whole club on Nexus](contesting-pota.md#run-the-whole-club-on-nexus-club-sync).

## Honest limits

- **This page is not a substitute for the section chapters.** It carries the
  cross-cutting path only; the control-by-control detail stays where the control
  lives.
- **Nexus cannot release a PTT it does not hold.** A stuck foot switch, a mic
  button or a CAT-broker client holding PTT is outside the app, and only the
  radio ends it.
- **A refusal message is the app's own reasoning, not a measurement of the air.**
  "TX locked" means the software gate said no; it does not prove the rig
  did or did not emit.
- **Nothing here has been verified against every rig.** The CAT, PTT and amplifier
  paths differ per model, and several are documented as not verified on hardware.

## Related guides

- [Settings reference](settings-reference.md) — every field, by tab
- [Operate — FT8/FT4 digital](operate-digital.md) — the cockpit most of these
  scenarios start in
- [Logbook & QSL](logbook-qsl.md) — import, export and the connectors
- [Guide overview](index.md) — the keyboard reference and the pop-out matrix
