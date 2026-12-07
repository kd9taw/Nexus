# CW

The CW cockpit is a casual/ragchew CW station in software. It is deliberately
scoped: you key every message yourself, and there is no auto-sequencing. What it
gives you is a keyboard keyer with F-key macros, a live
CW decoder so you can read the other station, on-the-fly speed control, a
zero-beat scope, and your license privileges enforced — so you can call CQ and
hold a conversation without a paddle and without copying by ear if you'd rather
not.

CW ships enabled — the wizard turns everything on; there is no mode picker to
miss it in. No goal profile enables it, though, so if you pick one in
[Settings ▸ App ▸ Features](settings-reference.md#features), switch CW
back on there — or take **Everything (expert)**, which includes it.

![The CW cockpit receiving on 14.0310 MHz. Its header carries the Keyer dropdown set to CAT, the Speed slider at 22 WPM, Pitch and the MEM strip, with ⊞ Panels · 2 hidden, Tune and Stop TX on the row above the CW audio zero-beat scope. Below the scope the Decode pane holds the transcript, its title bar carrying the AI badge, the decoded 28 WPM, the AI switch and Clear; Band activity sits under it and the Log pane (WC1D, 599 sent and received) takes the right-hand column, with the eight F-key macros and the type-and-send field along the bottom.](../img/manual/cw-cockpit.webp)

## The tour

**Keyer back-ends.** Four ship, on the header's **Keyer** dropdown. Hovering the
dropdown explains the one you are keying with; each entry in the list carries its
own explanation, so you can read the others before you switch:

- **CAT** — the rig generates the Morse (Hamlib `send_morse`), with speed pushed
  over CAT. Zero extra hardware; needs a rig that supports CW keying over CAT.
- **Serial** — Nexus toggles DTR or RTS into the rig's KEY jack and the rig
  shapes the signal (rig in CW). This is the clean method for a rig with no
  CAT keying command. Set the keyline port and line in
  [Settings ▸ CW](settings-reference.md#cw).
- **WinKeyer** — a K1EL WinKeyer hardware keyer over serial (rig in CW). It's the
  no-ambiguity option: real hardware timing, nothing to route. Set its serial
  port under **WinKeyer port** in
  [Settings ▸ CW](settings-reference.md#cw).
- **Soundcard** — Nexus synthesizes PARIS-timed, click-free Morse (5 ms
  raised-cosine envelopes) through the TX audio path, for rigs without a CW keyer
  command. This is the workaround, not the clean path: it works **only** if
  Nexus's audio output is routed to the rig (as for FT8) *and* PTT works, and you
  must keep drive below ALC — otherwise it looks like it's sending and nothing
  reaches the air. **This path takes the radio out of CW**, into a data mode
  (DATA-U/DATA-L) — the same mode FT8 uses, and for the same reason: on the common
  Icom and default-Yaesu wiring, plain SSB takes its transmit audio from the MIC
  socket, so the rig would key and radiate nothing. CW mode comes back when you
  pick another keyer. If your interface feeds the rig's **mic jack** instead of its
  data input, tick **plain SSB for data modes** on that radio in
  [Settings ▸ Radio](settings-reference.md#radio) and this path uses plain SSB for
  you, exactly as it does for FT8.

  On a Yaesu FT-710 or FTX-1, CAT keying is flagged as **unproven** where you pick it:
  its Hamlib backend may send a keying command the radio doesn't accept and reports
  success either way, so if nothing goes out Nexus cannot tell you. It is a notice, not
  a block. If CW doesn't go out, use the Serial keyline, WinKeyer, or Soundcard keyer.

**The CW decoder.** The **AI** decoder is the default: a neural net (the DeepCW
model by e04) reads the whole 400–1200 Hz window rather than one pitch, which is
what makes it copy a station you have not zero-beat and hold on through QSB. The
switch beside the **AI** badge in the Decode pane's title bar turns it off and
falls back to the classic single-pitch decoder, which reads only the tone at your
marker. Either way you get a running transcript that persists as text scrolls by,
the decoded **WPM** beside it — leave WPM on auto and the keyer follows the
station's speed — and a **Clear** button that wipes the decoded and sent
transcripts together. A **Copilot** pane shows the decoded callsigns as chips;
click one to make that station your worked peer.

**Speed.** WPM runs 5–50 (default 25). Nudge it on the fly with **PgUp / PgDn**
(±2 WPM, hold Shift for ±4).

**The AF scope** is a narrow 300–1100 Hz display with a hairline drawn at your
sidetone pitch, so you can zero-beat a station by ear and eye.

Where the radio reports its filter width, the scope also shades the CW filter around your
pitch; drag either edge to set the width, in the BW buttons' 50 Hz steps from 50 to 2000 Hz.
It is not offered on the soundcard keyer, which puts the rig in a DATA mode. On a dual-receiver
radio whose Sub frequency Nexus knows, a cyan **SUB** line marks it on the radio's own scope when
it is in view; it is only a mark, and a click on it tunes nothing. Tab to the scope and ← and →
tune (Shift for bigger steps), Enter zero-beats the signal in the passband, [ and ] narrow and
widen the filter, and ↑ and ↓ scroll back while paused.

CW spots on your band are tagged on the scope where they are, faded by age; a spot on your
pitch hairline is zero-beat. Click a tag to work the station, as in Band Activity. The scope
also tints the frequencies your licence class may not send CW on; 🔒 TX LOCKED still decides.

**The zero-beat light** goes further: Nexus measures the tone actually coming in
and tells you where it sits against your pitch. A light comes on when you are on
pitch, and beside it a needle and a signed offset in Hz say which way and how far
off you are — being 80 Hz out no longer looks the same as being 400 Hz out. How
close counts as on pitch follows your rig's CW filter: 25 Hz behind the usual
500 Hz one, tighter behind a narrow filter. With several signals in the passband it
follows the one nearest your marker rather than the loudest, so it does not jump to
a strong station 300 Hz away while you are closing in.

On a dead band it goes quiet and stays quiet. A reading only appears once a tone has
held the same frequency long enough to be a signal you are tuning rather than the
loudest thing the receiver happened to hear — otherwise the needle would twitch at
band noise between overs. That costs about a fifth of a second before a new signal
shows, and the wait is paid when a station starts sending, never between their
letters. It is a display only: it never touches your dial.

**⊞ Panels** in the header shows and hides the panes under the scope, and an
entry with nothing on screen behind it right now says why in a line under it —
it stays keyboard-reachable and reads that reason with the panel name.
**Scope Controls** command the radio's own panadapter, so they appear only while
an Icom CI-V or FlexRadio scope is streaming; **DSP Toggles** and **RX DSP
Levels** offer only what your radio reports over CAT. Those three draw inside one
**Rig controls** card and sit on a single row at the default width, which is one
title bar and one border instead of three — they are still three separate menu
entries, each switching its own group and explaining itself when your radio
cannot feed it. **Sent Echo** holds what you have transmitted this session, so it
is empty until your first over; **TX Meters** read on transmit and keep the last
send's readings on screen, dimmed, once the key is up. The line explains
the screen; the tick is still yours — untick Sent Echo at start-up and it stays away after your first over,
rather than making you transmit before you can hide it. Once you have unticked an
entry its line goes with it: the pane is off your screen because you said so, not
because of anything the rig is doing. **Esc** closes the menu and puts focus back
on the ⊞ button. See [Phone](phone.md) for the same menu on the voice side.

**Spots** and **Needed** are the [Spots](spots.md) and [Needed](needed-dx.md)
boards as panes of this screen, the same two the Phone screen offers, and they
start unticked. Tick one and it joins the screen: on a wide window Spots goes
under Decode and the Sent echo, and Needed under Band Activity and the Copilot;
on a narrower one both go at the bottom of the left-hand column, after Rig
controls, Band Activity and the Copilot, with a divider between them that you
drag to share the height. On a small window the column scrolls; hide a pane you
do not need to give them more room.

**Drag a pane.** As on [Phone](phone.md), a pane or a box can also be picked up by its title bar and
dropped onto a column or between two panes; **Esc** or letting go anywhere else puts it back, and
**Stop TX**, **Tune** and the dock cannot be dragged.

**Boxes.** As on [Phone](phone.md), ⊞ Panels ▸ **Arrange** ends each column with **+ Add a
box**, for up to six panes of [Conditions](connect.md) among this screen's own. Clicking a station
in a box selects it in the boxes only, so the call a macro's **!** sends is never changed from a
box, and nothing in a box transmits. Spots opens on the CW spots on the band your
radio is on (a spot in the CW part of the band and a skimmer's CW decode, never a
skimmer's RTTY or FT8 decode there) and moves with the radio when you change
band; its Filter chips widen it to other modes and bands. Needed opens on the CW
needs, and its chips widen it the same way. Each pane keeps its own filters,
apart from the Spots and Needed screens' and the Phone screen's panes. A click on
a row works the station exactly as it does on those screens and keys nothing.
**Reset layout** unticks both again, and closing either ends nothing.

**What the cockpit gives room to.** The Decode transcript is the pane a CW
operator works from, and it is the one the layout grows: everything beside it —
the Sent echo, Rig controls, Band Activity, the Copilot — is exactly as tall as
what it holds, and the transcript takes the rest (a ticked Spots or Needed pane
in the same column shares it, at a third of the transcript's part each). There
is a floor under it, so a column full of control strips can no longer starve it
toward nothing. At the
window Nexus opens at that comes to four lines of copy with one short drag left
to scroll; on a wide window the aux panes get a column of their own and the
transcript keeps the whole gain. The leading column scrolls when it stands taller
than the space it has, so a control never renders past the edge. **Stop TX**,
**Tune** and **Esc** sit outside the pane region — no layout you save can put
them out of reach.

<!-- TODO: capture screenshot — the eight F-key macro buttons with the recommended-next highlight -->

## Macros

Eight F-key macros cover a normal ragchew, in the order you'd send them:

| Key | Label | Sends |
|---|---|---|
| `F1` | CQ | `CQ CQ DE {MYCALL} {MYCALL} K` |
| `F2` | Call | answer a CQ with just your call (so they copy it — no report yet) |
| `F3` | Reply | your report + name, once they've come back to you |
| `F4` | 73 | sign off (`TU 73 SK`) |
| `F5` | My Call | `{MYCALL}` |
| `F6` | His Call | the worked station's call |
| `F7` | AGN | `AGN AGN` |
| `F8` | ? | a bare `?` |

Macros expand `{MYCALL}`, `{NAME}`, `{RST}`, and his-call tokens, and **599 is
cut down to `5NN`** automatically. Set your operator name (for `{NAME}`) in
[Settings ▸ Station](settings-reference.md#station).

**To change a macro** from the cockpit, hover it (or tab to it) and click **✎**,
right-click it, or press **Ctrl+Shift** with its F-key (**Ctrl+Shift+F3** for F3,
wherever the cursor is in the cockpit). None of these sends anything. The editor is the
one RTTY and PSK use: **Title**, **Message** (a right-click or the shortcut puts the
cursor at its end), the tokens (click one to insert it; `!` is the worked station's
call), **Save**, **Send once**, **Cancel** and **Reset this button**. The F-keys do
not send while it is open.

- **Save** keeps the change on the key, in the active macro profile: the same keys
  [Settings ▸ CW](settings-reference.md#cw) ▸ Macros shows and edits. A profile still on
  the built-in keys becomes your own set the first time you save one: the eight keys the
  dock showed with yours changed, exactly as **Customize** in Settings makes it.
  **Reset to defaults** in Settings puts the built-in keys back. During a contest, a change
  to a profile still on the built-in keys goes instead into a profile of its own named for
  the contest (ILQP, Field Day): the contest's eight keys with yours changed, and Enter Sends
  Message keeps sending the same keys for the same steps. The CW screen shows that profile
  in that contest only, so your everyday keys stay as they were. Saving a key changes
  nothing else: an FT message waiting to go out and a Remote browser's control both stay.
- **Send once** sends the message as it stands, one time, exactly as the key sends its
  own: the tokens are filled in from the same places, a call you typed in His call is
  taken first, and outside your license it is refused as the key is. The key keeps its
  message. The editor closes once the message has reached the station; if it does not
  get there, the editor stays open with your text. A message the station takes and then
  drops (during a clock correction, say) still closes the editor. Until the answer comes,
  a second press sends nothing, and Esc stops as it does with an over going out.
- **Reset this button** puts back the built-in key the dock would show (the contest's
  during a contest).
- **Esc** closes the editor when nothing is on the air and leaves TX on. With an over
  going out, a tune carrier or anything else keying, it stops as it always does, and the
  editor stays open.

### Contest and Field Day keys

While a contest runs, the eight keys change to the standard contest layout, the one
[Enter Sends Message](contesting-pota.md#enter-sends-message-esm) steps through. A macro profile
of your own takes precedence over every built-in set below, Field Day included.

#### The Field Day set

Active in ARRL Field Day and Winter Field Day, where `{EXCH}` expands to your class and section:
working K9AAA as 3A WI, `F2` sends `K9AAA 3A WI` and `F6` sends `TU 3A WI`.

| Key | Label | Content |
|---|---|---|
| `F1` | CQ FD | `CQ FD DE {MYCALL} {MYCALL} K` |
| `F2` | Exch | `! {EXCH}` |
| `F3` | TU | `TU {MYCALL}` |
| `F4` | My Call | `{MYCALL}` |
| `F5` | His Call | `! ` |
| `F6` | S&P exch | `TU {EXCH}` |
| `F7` | B4 | `! QSO B4` |
| `F8` | AGN | `AGN AGN` |

#### The contest set

Active in any other contest you pick on the Contesting tab whose exchange has a signal report:
the QSO parties, CQ WW and CQ WPX. It calls `CQ TEST`: Field Day's `CQ FD` belongs to Field Day,
and keying it in the Illinois QSO Party or CQ WW CW calls for somebody else's event. `{EXCH}` is
that contest's own exchange without the signal report — your zone in CQ WW CW, your county in a
QSO party — so the keys that send it send `{RST}` before it. In the Illinois QSO Party from Cook
County, working K9AAA: `F2` sends `K9AAA 5NN COOK`, `F3` sends `TU <your call>`, `F6` sends
`TU 5NN COOK` and `F7` sends `K9AAA QSO B4`.

| Key | Label | Content |
|---|---|---|
| `F1` | CQ TEST | `CQ TEST DE {MYCALL} {MYCALL} K` |
| `F2` | Exch | `! {RST} {EXCH}` |
| `F3` | TU | `TU {MYCALL}` |
| `F4` | My Call | `{MYCALL}` |
| `F5` | His Call | `! ` |
| `F6` | S&P exch | `TU {RST} {EXCH}` |
| `F7` | B4 | `! QSO B4` |
| `F8` | AGN | `AGN AGN` |

#### The contest set without a report

Active in a contest whose exchange has no signal report: Sweepstakes, the California QSO Party
and the ARRL VHF contests. A 5NN there would be a wrong exchange, so `F2` and `F6` leave
`{RST}` out.

| Key | Label | Content |
|---|---|---|
| `F1` | CQ TEST | `CQ TEST DE {MYCALL} {MYCALL} K` |
| `F2` | Exch | `! {EXCH}` |
| `F3` | TU | `TU {MYCALL}` |
| `F4` | My Call | `{MYCALL}` |
| `F5` | His Call | `! ` |
| `F6` | S&P exch | `TU {EXCH}` |
| `F7` | B4 | `! QSO B4` |
| `F8` | AGN | `AGN AGN` |

## Turn cue

If you copy CW with the decoder rather than by ear, it is hard to hear when the other station has
finished and it is your turn. The **turn cue** says so. It is a small lamp at the start of the send
row, in front of His Call, and it lights the F-key that fits:

| Lamp | What it means |
|---|---|
| `◌ Listening` | Nothing heard lately. |
| `≋ W1ABC sending` | The other station is sending. |
| `≋ W1ABC finishing…` | Their over has just ended on K, KN or a call. The key that fits gets a dashed outline. |
| `▶ Your turn · F3` | Your turn to send. The key that fits glows: F2 to answer a CQ, F3 when a station has come back to you, F5 for your call once. With no key that fits (in a ragchew), it says `Your turn · type`. |
| `▶ Probably you · F5 once` | The other station sent part of a call that matches yours, like `KD9?`. |
| `⏸ Hold · W2XYZ` | Not your turn: the over was for another station. |
| `⇡ UP · split off` | The DX listens above his frequency and your split is off. |
| `? Not sure · F7` | A long silence, and nothing said whose turn it is. F7 (AGN) gets a dotted outline. |
| `● You're sending` | You are keying. |
| `◔ Listening for a reply` | Your over has ended. After a CQ or a call the ring empties while you wait, then the lamp says `No reply`. |
| `✓ 73 · log it` | They are signing. F4 (73) glows. |

**Your turn needs silence AND an end marker** — K, KN, BK, QRZ, AGN, a `?` after part of a call,
UP, a CQ ending on the caller's call, or TU in a contest. Silence alone only gives `Not sure`. The
lamp waits for what the decoder has actually heard, and it takes the turn back the moment the
classic decoder hears keying again at your pitch. Your own over is never read as theirs: letters
heard while you are keying (a radio that feeds its sidetone back) are ignored.

When a DX station comes back to you in a pileup (`KD9TAW 5NN`), no key glows: F3 would send a whole
ragchew reply. The lamp says `Your turn · send 5NN TU`. In a contest the keys are the contest set's
(F4 your call, F6 your exchange, F3 TU), and with **Enter Sends Message** on, ESM lights its own
keys and the lamp says `Your turn · Enter`.

**It never transmits.** It only lights a key and says what fits. Every send is still your own key
press, and nothing is held back: a key pressed while the lamp says the other station is sending
still sends.

**Pace.** With the turn cue on, the Decode pane's speed readout reads `them 18 · you 25 WPM`, with a `⇣`
and an amber outline when you are 3 WPM or more faster. Click it to send at their speed for this
contact; your saved speed does not change.

**When it shows.** Only with the AI decoder on and the Decode pane shown, and never in an
unassisted contest entry (no CW decoder output shows there). To hide it for good, untick
**Turn Cue** in ⊞ Panels. A screen reader hears "Your turn" and "Hold" once per over through the
announcements in **Settings → Appearance ▸ Accessibility & eyes-free** ("Not sure" and "No reply"
only at the fullest setting). A sound is there too, off until you turn on **CW turn sound** in the
same section: a short rising chirp, never while you transmit.

**Timing.** The AI decoder's copy lands about a second after a letter is sent, so the cue comes about
a second after the other station stops. That is in time for a ragchew or an answer to a CQ, tight
for a contest's search and pounce, and too slow to win a pileup race. There its value is telling you
when *not* to call.

## Core workflows

### Keying backends, and what each one puts the rig into

Entering the cockpit commands the rig's mode for you, and **which mode depends on
the keyer you picked**. Three of the four leave the rig in CW and let it shape the
signal; the Soundcard backend plays an audio tone, so it needs the rig on the SSB
side in a data submode — the same reason FT8 does.

![The CW cockpit header row with the Keyer dropdown open. Left to right: the Speed slider at 24 WPM, the Keyer control reading WinKeyer with its list open below it — CAT, Serial, WinKeyer (highlighted), Soundcard — then Pitch 600 and BW 500.](../img/manual/cw-keyer-backends.webp)

*The four keyer backends in Nexus 1.10.3. Each entry in the list explains itself
on hover, so you can read the others before you switch.*

| Keyer | What makes the Morse | Mode Nexus commands | Does Nexus key PTT? | TX audio | Extra setup |
|---|---|---|---|---|---|
| **CAT** | the rig's own keyer (Hamlib `send_morse`, fed one word at a time) | **CW** at 30 m and up, **CW-L** (Hamlib `CWR`) on 160/80/40 m | no — the rig keys itself | not used | none |
| **Serial** | the rig, keyed by DTR or RTS on its KEY jack | same as CAT | no — the rig keys off its KEY line | not used | **Keyline serial port** and **Keying line** in [Settings ▸ CW](settings-reference.md#cw) |
| **WinKeyer** | a K1EL WinKeyer over serial | same as CAT | no — the keyer and the rig handle it | not used | **WinKeyer port** in [Settings ▸ CW](settings-reference.md#cw) |
| **Soundcard** | Nexus, as a keyed audio tone | **DATA-U** at 30 m and up, **DATA-L** on 160/80/40 m — plain USB/LSB only if **plain SSB for data modes** is ticked for that radio | **yes** | yes — the same TX audio path FT8 uses | your PTT method, plus Nexus's audio routed to the rig and drive under ALC |

The 10 MHz split is the ordinary CW and sideband convention: below it the lower
side, above it the upper. It is the same rule the Phone cockpit follows, and it
is why a rig on 40 m lands in CW-L rather than CW-U.

**When nothing goes out**, the cockpit names the backend that failed rather than
leaving you guessing:

- **CAT** — "Your rig didn't accept CAT CW keying (Hamlib `send_morse`)", followed
  by what the radio actually answered. Many Hamlib backends serve frequency, mode
  and PTT but not keying; the quoted answer is how you tell a refusal (`RPRT -11`,
  the backend has no keying command) from a reply that never arrived. Move to
  WinKeyer or Soundcard.
- **Serial** — the operating system's own error on the port, verbatim, with the
  reminder that CAT or another program may be holding it.
- **Soundcard** — "the rig didn't accept PTT". Audio-routing faults cannot be
  detected here: a tone that plays locally while the rig is in plain SSB on a
  data-input interface radiates nothing, and looks identical to a good send.
- On a **Yaesu FT-710 or FTX-1**, CAT keying is flagged **unproven** where you pick it:
  its Hamlib backend may send a keying command the radio doesn't accept and reports
  success either way, so a silent failure cannot be reported. It is a notice, not a
  block. If CW doesn't go out, use the Serial keyline, WinKeyer, or Soundcard keyer.

### Call CQ and work an answer

1. Set your band and frequency. Entering the cockpit commands the rig's mode for
   you — CW (CW-L below 10 MHz) on the CAT, Serial and WinKeyer keyers, a DATA
   submode on the Soundcard keyer. See the table above.
2. Press **`F1`** to send CQ.
3. When someone answers, type or click their call into the his-call field, then
   run **`F3`** (report + name) → **`F4`** (73) as the QSO progresses. You send
   each over — nothing fires automatically.
4. **`Esc`** aborts keying instantly: it clears the queue and stops the rig.

![The CW macro row, F1 CQ through F8, over the type-and-send field holding W1AW DE KD9TAW R R TNX JIM UR 599 599 IN MADISON WI BK, with a Send button at the right.](../img/manual/cw-typed-buffer.webp)

*The macro row and the typed buffer in Nexus 1.10.3. Enter sends what is in the
field, and it queues behind whatever a macro is already sending.*

### Read the other station

1. Watch the transcript fill in, with the decoded WPM beside it. Leave WPM on
   auto and the keyer matches the station's speed for you. With the AI decoder on
   you do not have to zero-beat first — it reads the whole 400–1200 Hz window.
2. If you turn AI off, the classic decoder reads only the tone at your marker, so
   zero-beat the station you want using the AF scope's hairline.
3. **Clear** wipes the decoded and sent transcripts together and re-pins both to
   follow the next copy, even if you had scrolled up.
4. Click a decoded-call chip in the Copilot to make that station your worked peer
   — it fills the his-call token in your macros and the Log pane.

![The CW Decode pane holding a full exchange with W1AW, its head carrying an AI badge, 24 WPM and the AI switch on, beside a Copilot pane reading Working W1AW · 579 · JIM with two runner-up call chips.](../img/manual/cw-decode-copilot.webp)

*Decode and Copilot in Nexus 1.10.3. The WPM beside the AI badge is the speed
read off the air, not a setting. The Copilot's first chip is its best candidate
for the call and the two after it are the near-misses it also considered.*

### Land here from the Needed board

Click a CW row on the [Needed board](needed-dx.md) and Nexus QSYs to the spot and
opens this cockpit with the **callsign already typed** in the Log pane, ready
for your first over. The Log pane pre-fills **CW / 599**.

## Honest limits

- **The decoder prints one transcript, not a skimmer's rows.** The AI decoder
  reads the whole 400–1200 Hz window, but everything it copies lands in the same
  running text — it does not split two stations into two columns the way a
  full-band skimmer does. Expect ordinary machine-copy behavior either way: clean
  sending decodes well, heavy QSB and swamped signals less so. The classic
  decoder is narrower still, reading only your marker pitch.
- **The AI model ships as an app resource** (DeepCW, AGPL-3.0, © e04). A build
  without it says so in the pane and the classic decoder carries on — nothing
  else in the cockpit is affected.
- **Unassisted mode turns CW decoding off entirely**, whatever the AI switch says,
  because CQ WW counts a CW decoder as assistance. Neither the AI nor the classic
  decoder runs: no copy, no call chips, no His Call guess, no report or name for
  the log and no speed, and the Decode and Copilot panes say why. CW speed match
  sends at your own speed. Ending the entry brings the decoder back as you had it.

The license-class gate blocks keying outside your segment — including the
Technician CW-only segments on 80/40/15 m. Set your class in
[Settings ▸ Station](settings-reference.md#station).

## Related guides

- [Phone (SSB)](phone.md)
- [RTTY](rtty.md) — the other type-it-and-send-it mode, with its own F-key macros
  and live decoder
- [Memories](memories.md) — the bank behind this cockpit's MEM strip
- [Operate — FT8/FT4 digital](operate-digital.md)
- [Needed — DX that's on the air now](needed-dx.md)
- [Settings reference](settings-reference.md)
