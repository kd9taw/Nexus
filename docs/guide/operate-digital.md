# Operate — FT8/FT4 digital

The Operate cockpit is the production core of Nexus: FT8 and FT4 operating
brought to operational parity with stock WSJT-X, verified line-by-line against
a 207-row behavior matrix and run on the air daily. If you already operate
WSJT-X, everything here works the way you expect — the sequencer state table,
the decode cadence, the split arithmetic, the UDP wire format. Nexus modernizes
the *shell* around that behavior, never the protocol behavior other operators
and tools depend on.

This is the cockpit you land in when the mode switch (top of the left rail) is
set to **FT8/FT4**. Flip it to **Tempo** for the TempoFast/TempoDeep chat cockpit, covered
[at the end of this page](#the-tempo-chat-layer-tempofasttempodeep).

![The Operate cockpit in Classic layout, receiving on 20 m FT8: the 14.0740 MHz rig readout and the mode row run across the top, a full-width waterfall sits beneath them, and the QSO strip — Call CQ, S&P, TX On, Tune, Stop TX, Hold Tx — runs under that, reading "TX — listening". Three columns fill the bottom: Band Activity scrolling at the left, the RX Frequency decodes above the Tx1–Tx6 message panel with DX Call and DX Grid in the centre, and a Stations list of callers with Work and QRZ buttons at the right.](../img/manual/operate-classic.webp)

## The tour

**Waterfall + decode feed.** The waterfall spans the full width of the cockpit
by default, between the rig controls and the QSO strip.
Drag the dividers between panes to resize it (double-click a divider to reset),
or use the ⊞ menu to show and hide panes; **Reset pane sizes** in
[Settings ▸ Appearance ▸ Workspace](settings-reference.md#workspace) restores the
defaults.
Decoding is **always on** — there is no Monitor toggle to forget; the decoder
runs every RX slot regardless of TX state.

**The radio's own scope (opt-in).** Tick **RF scope** in ⊞ Panels to show the radio's panadapter
beside the waterfall. On it, the last slot's FT8 and FT4 decodes are tagged at their real
frequencies (the dial plus their offset), the RX and TX offsets are drawn as green and red lines,
and the frequencies your licence class may not transmit data on are tinted. It only shows: a click
on it tunes nothing, and 🔒 TX LOCKED still decides whether you may transmit.

![The ⊞ Panels menu open over the cockpit, six ticked entries — Waterfall, Band Activity, Tx Messages, Rx Frequency, Stations, TX Meters — with "readings appear on transmit" printed under TX Meters, and Undo last change (greyed) beside Reset layout along the bottom.](../img/manual/operate-panels.webp)

*The ⊞ Panels menu in Nexus 1.10.3. Untick a pane to hide it; **Reset layout**
puts the default arrangement back. An entry with nothing behind it right now says
so in a line under it, as TX Meters does here.*

**Waterfall gestures.** RX and TX are two separate cursors, and the click that
moves one leaves the other where it is. The pane header prints the whole rule
next to the word WATERFALL:

| Gesture | Moves |
|---|---|
| **Left-click** | the **RX** cursor (green) — where the decoder listens |
| **Right-click**, or **Shift**-click | the **TX** cursor (red) — where you will transmit |
| **Ctrl**-click | **both** cursors together |

Working split — answering a station on your own frequency rather than theirs — is
therefore a right-click, and moving the pair together to a clear patch of band is
a Ctrl-click. These are the same three gestures the [quick
start](../quick-start.md#3-a-tour-of-the-digital-cockpit-about-2-minutes) uses in
its two-minute cockpit tour.

**Each cursor is as wide as the signal.** On FT8, FT4, FST4, FST4W, Q65 and JT65 a
cursor is two lines joined by a bar, the way WSJT-X's Wide Graph draws it. The left
line is the frequency you set; the right line is the signal's top tone, 43.75 Hz
higher on FT8 and 62.5 Hz on FT4. The bar runs along the top of the waterfall for TX
and along the bottom for RX. A click still tunes to the exact spot you click, inside
a cursor or not. WSPR, MSK144, FT2 and the Tempo modes keep a single line.

![The waterfall pane's header and the top of the waterfall below it. The header reads WATERFALL, followed by the gesture legend "left = RX · right / Shift = TX · Ctrl = both". Under it FT8 traces scroll across the passband, the frequency ruler running 500, 1000 and 1500 Hz along the bottom edge, with two cursors standing separately in the band: a green line labelled RX low in the pane, and a red line labelled TX a few hundred hertz above it.](../img/manual/operate-waterfall.webp)

**Callsigns on the waterfall.** Each station decoded in the last period is labelled along the top
of the waterfall, over its own audio frequency. The station in the DX Call box is shown in red.
When the labels crowd, they stack in up to three rows: the DX Call station first, then a station
calling you, then the strongest. A count says how many had no room. Clicking a label moves your
RX cursor there, as a left-click on the waterfall does. The **Calls** button in the pane header
turns the labels off and on, and Nexus remembers the choice.

**Band Activity** scrolls chronologically, bottom-pinned, with a reviewing pause
when you scroll up and period separators between T/R cycles. Every row carries
annotations stock WSJT-X never had:

- the **country / DXCC entity** name,
- a **B4** chip when you've worked the call before,
- **new-DXCC** and **new-grid** tags,
- **CQ** and **YOU** badges,
- **AP** / low-confidence markers,
- **JTAlert highlight colors** (honored over UDP if JTAlert is feeding them),
- a teal **L** mark on calls known to upload to LoTW (populate the users list in
  [Settings ▸ Logbook](settings-reference.md#lotw-users-list)).

**The QSO strip** sits directly under the waterfall, above the decode panes,
carrying your transmit controls — **TX On/Off**,
**Tune**, **Stop TX**, **Hold Tx** — beside **Call CQ** and **S&P**. (These live
in the QSO strip in this view; Phone and CW keep the cluster in the top bar.)

![Band Activity scrolling on 40 m FT8. The filter chips — All, CQ, CQ+73, To me, On RX, B4, New, −Blk, −Conf, −B4, Countries, Hide calls — run above a "300 heard" count and a column of decode rows. Each row carries the FT8 badge, the slot time, SNR and DT, the audio frequency, the decoded message, then the annotations: LoTW and L marks, blue CQ badges, green POTA chips, grey B4 chips on calls already worked, and the country name with its bearing and a QRZ button at the right.](../img/manual/operate-band-activity.webp)

*Band Activity in Nexus 1.10.3, with the annotations stock WSJT-X never had.
Rows worked before carry **B4**; **L** and **LoTW** mark calls known to upload to
LoTW; **POTA** flags a park activation; the entity name and bearing sit at the
right of every row.*

**−B4** hides the stations you have worked before. The small menu beside it picks which ones:
**Any band** (the default) hides every station worked before, on any band. **This band** hides
only the stations worked on the band you are on, so a station you have worked only on another
band stays on screen and you can work it for a new band. The Rx Frequency pane follows the same
choice, and Nexus remembers it.

**Classic ↔ Roster.** A single toggle switches the layout:

- **Classic** is the stock-style Band Activity view, with the Tx1–Tx6 message
  panel, editable DX Call / DX Grid fields, and Generate Std Msgs.
- **Roster** is a modern sortable call roster — one row per station, sorted by
  what matters to you. The distance picker in its filter row keeps only the
  stations within a distance of your grid square (**Within 1000 mi**, say, in the
  units set in [Settings ▸ Station ▸ Operator & Radio](settings-reference.md#operator--radio)).
  A station that has not sent a grid yet stays on the list, because its distance
  is not known, and so does the station you are working. Beside **Hide worked** is the
  same window picker the Spots panel has: **Any time** (the default), **Until 0000Z**, **1 h**,
  **4 h**, **24 h** or **7 days**. A station you last worked before the window shows again,
  which suits special-event calls that are on the air all week. A station you still need for
  something always shows. Nexus remembers the choice.

Use Classic when you want the familiar WSJT-X message-by-message control; use
Roster when you're scanning a busy band for the one call worth working.

**Arrange the columns.** In ⊞ Panels ▸ **Arrange**, each pane of the layout you are in is listed
under the column it stands in: Column 1, Column 2 and the side rail in Classic, the main column and
the side rail in Roster. **▲ ▼** move a pane up or down in its column and **◀ ▶** move it into the
column beside it, so the Call Roster and Rx Frequency can share Roster's main column, or Band
Activity can stand over Rx Frequency in Classic. Each layout can show the other's panes too: Classic's
⊞ Panels lists the Call Roster, and Roster's the Tx messages and Stations, unticked. Tick one and it
stands in that layout (the Call Roster under Band Activity, the Tx messages and Stations under Rx
Frequency), where the arrows move it like the rest; its **✕** takes it out of that layout and leaves the
other alone. The Tx messages work wherever they stand: Tx6 still calls CQ, and **Stop TX** stays in the
strip above the columns. Classic and Roster keep separate arrangements, and
switching layouts brings each back as you left it. Two feeds stacked in one column get a divider
between them; the side rail keeps the side you put it on, and a column you empty is not drawn.
Moving a pane changes nothing it does: a double-click still answers the station, and Band Activity
keeps its decodes. In an arranged column the callsign card keeps its size; when the column holds more
than fits, the column scrolls. Nothing moves until you move it, and **Reset layout** puts both layouts
back as they shipped.

**Drag a pane.** You can also pick a pane up by its title bar and drop it where you want it. While you
drag, each column it can go to is outlined, a line shows where it will land (between two panes, or at
the foot of a column), and a column with nothing in it shows a box where it would stand. Let go to drop
it there. **Esc**, or letting go anywhere else (over the strip with **Stop TX**, say), puts it back where
it was; as everywhere on this screen, **Esc** also stops transmit. The Tx messages have no title bar, so
they are picked up by the **⠿** at the start of their DX row. A drop makes exactly the move the arrows
would, so **Undo last change** takes it back, and the rows in ⊞ Panels ▸ **Arrange** drag the same way,
by their name or the **⠿** beside it. A button, a filter or a field in a title still does what it did, a
double-click on a decode still answers the station, and nothing in the strip above the columns can be
dragged. On a touch screen, hold a finger on the title until the pane lifts, then drag; a swipe still
scrolls.

![Band Activity being dragged into the side rail, with a line above Stations where it will land.](../img/manual/operate-arrange-drag.webp)
*Dragging Band Activity into Classic's side rail, in a build after Nexus 1.17.0: the pane is dimmed where it
was, the rail is outlined, and the line marks the drop. **Stop TX** and **Tune** stay in the strip above.*

**Boxes.** Any pane of [Conditions](connect.md) — the Clock, Space Wx, POTA / SOTA, the Spots and
Needed boards and the rest — can also stand in these columns, in up to six boxes. In ⊞ Panels ▸
**Arrange**, each column ends with **+ Add a box**: it puts a box at the foot of that column, showing
the first pane not already on the screen, and the picker in the box's title chooses another. A pane
already on the screen is marked there, and choosing it moves it into this box. Boxes move like panes
and close with their **✕**; hiding or moving one ends nothing. A box shows in Classic and Roster
alike, and each layout keeps where it stands. A click in a box selects the station in the boxes only,
never the station you are working, and nothing in a box transmits: **Work** and **HUNT** move the
radio and open its screen. No box shows until you add one. Boxes are not shown on Nexus Remote or in
this screen's pop-out window.

![The same cockpit with the toggle flipped from Classic to Roster. The Tx1–Tx6 message panel is gone, replaced by a wide sortable Call Roster — one row per station with CALL, NEED, COUNTRY, GRID, DIST, BRG, SNR and AGE columns, sorted by NEED so the GRID and POTA rows sit above the CNF ones, with "Needed only" and "Hide worked" both ticked. Band Activity and the RX Frequency decodes move into a narrow column on the right.](../img/manual/operate-roster.webp)

## Core workflows

### Answer a CQ (search & pounce)

1. Find the station in Band Activity or the roster. New-DXCC/new-grid rows are
   tagged; a **B4** chip means you've worked them before.
2. **Double-click the decode.** Nexus jumps to exactly the Tx step stock WSJT-X
   would choose given what that station last sent, and — with "Double-click arms
   TX" on (the default) — enables TX so your reply goes straight out.
3. The sequencer runs the exchange automatically: your report → their
   roger-report → RR73 → 73. It locks onto the worked station, so a report from
   a bystander never advances your QSO, and portable suffixes are matched by
   base call.
4. On the final 73, TX disarms (WSJT-X default — see "Disable TX after sending
   73" in [Settings ▸ FT8 / FT4](settings-reference.md#ft8-and-ft4)).
   The QSO logs automatically if Auto-log is on.

![The Operate QSO strip mid-exchange, reading TRANSMITTING · AwaitRr73 · W1AW · −13 dB, with the outgoing line W1AW KD9TAW R-13 beneath it and Send and Log beside it.](../img/manual/operate-qso-sequence.webp)

*The sequencer three overs in, in Nexus 1.10.3. The state word is the engine's
own — **AwaitRr73** means your rogered report has gone out and it is waiting for
their RR73 — and the **TX** line is what goes on the next slot.*

![Three logbook rows — W1AW, VE3ABC and G0ABC, all 20 m FT8 on 14.0740 — each with its sent and received report, and a green L in the QSL column of the confirmed one.](../img/manual/operate-qso-logged.webp)

*The same contact after the 73, at the top of the [Logbook](logbook-qsl.md) in
Nexus 1.10.3. Digital reports are logged as the dB figures the mode exchanged,
not as 59.*

### Run CQ (call and work the pileup)

1. Set your band and audio frequency, then click **Call CQ**. Directed CQ (CQ DX,
   CQ NA, CQ POTA, CQ 040…) persists across the run exactly like stock Tx6.
2. When a station answers, the sequencer works them, then **auto-returns to CQ**
   for the next caller.
3. Optional guards in
   [Settings ▸ FT8 / FT4](settings-reference.md#ft8-and-ft4): "Stop CQ
   after N calls" ends an unanswered run; "Auto-CQ: drop a silent caller after N
   overs" abandons a station that answered then went quiet.

A call nobody answers goes on until the TX watchdog
([Settings ▸ FT8 / FT4](settings-reference.md#ft8-and-ft4) ▸ **Tx Watchdog (min)**) turns
transmit off. The QSO strip then shows **TX watchdog stopped the call** in red in place of the
sequencer state, and the window's taskbar button flashes once (the dock icon bounces on macOS),
as WSJT-X does. **TX On** calls again.

Remember to pick your **transmit period** (Tx 1st / even, or Tx 2nd / odd) —
the two stations in a QSO must be on opposite periods. The choice is on the top
bar and in [Settings ▸ FT8 / FT4](settings-reference.md#ft8-and-ft4).

### Work a needed station

The [Needed board](needed-dx.md) ranks everything on the air by what it's worth
to your log. One click on a row QSYs band + mode + exact frequency atomically and
opens this cockpit with the DX ready to work — the same atomic path as
double-clicking a spot on the [Conditions map](connect.md).

### Hound a DXpedition (Fox/Hound)

1. Turn on **DXpedition mode ▸ Hound** in
   [Settings ▸ FT8 / FT4](settings-reference.md#ft8-and-ft4) (or start
   it from a [DXpedition board](dxpeditions.md) row).
2. Nexus spreads your initial calls above 1000 Hz (session-salted so callers
   don't stack) and **auto-moves your TX to the Fox's frequency** the moment
   you're answered.
3. Multi-payload Fox frames are split and attributed safely — a bystander's "73"
   can never fabricate a confirmation in your log.

![The Operate header row with Hound lit amber at the left and, further along, SPLIT lit green beside a − / +5 / + stepper and a green CAT badge.](../img/manual/operate-hound-split.webp)

*Hound armed and split set in Nexus 1.10.3 — nothing in this frame is
transmitting. The split stepper appears only once CAT is answering, because the
offset is programmed into the radio rather than faked in audio.*

Nexus implements the **Hound** side. The **Fox** role (running the DXpedition
end) is not implemented.

### Split, decode depth, and re-decode

- **Split Operation** offers the stock trio in
  [Settings ▸ Radio ▸ Rig & CAT](settings-reference.md#rig--cat): **None**, **Rig**
  (VFO B), and **Fake It** (TX audio held to 1500–2000 Hz with the dial shifted
  in 500 Hz steps for a cleaner signal).
- **A slow CAT link.** With **Rig**, Nexus sends the radio three commands before
  each key, and on a slow serial link they can take seconds. If the radio keys
  only after your period has ended, Nexus unkeys it at once and sends nothing in
  the other station's period, as WSJT-X does, and keeps TX on for your next over;
  the status line says the over was dropped and how late the radio was. However
  many are dropped in a row, TX stays on, as in WSJT-X: the TX watchdog ends a
  run that never gets an over out. A faster CAT baud rate keys sooner.
- **A late reply switches the over on the air**, as in WSJT-X. FT8's full
  decode runs 14.4 s into the period and FT4's at 6.05 s, so a weak R-report or
  RR73 that only the full decode finds can arrive after your over has started.
  The rest of that over becomes the new message; the over keeps its start and
  end, and ALL.TXT gets a second Tx line. Once an over carries your RR73 or 73,
  no reply changes it. A Tx button clicked during an over switches it too.
- **Decode depth** (Fast / Normal / Deep) and the **decoder passband**
  (default 200–2900 Hz) are in
  [Settings ▸ FT8 / FT4](settings-reference.md#ft8-and-ft4).
- **`F6`** re-decodes the retained last period and adds only what the first pass
  missed. **`Esc`** halts TX, **`F4`** clears the DX call, **`Alt+1`–`Alt+6`**
  fire the Tx slots.

## Working with the rest of the shack

Nexus speaks WSJT-X's UDP protocol byte-for-byte, so **GridTracker, JTAlert, and
your logger see Nexus as WSJT-X** once you turn on **WSJT-X UDP API** in
[Settings ▸ Services ▸ Integrations & Feeds](settings-reference.md#integrations--feeds).
It is off by default; its address already matches WSJT-X's default, so nothing
else needs setting. Outbound Heartbeat / Status / Decode /
QsoLogged and inbound HaltTx / Clear / Replay / Location / HighlightCallsign all
use the canonical type numbers.

With the **PSK Reporter** switch on, Nexus spots what WSJT-X spots. A decode is
spotted when it is a CQ or carries the sender's grid, which goes with it; a report,
a roger, a 73, free text, a low-confidence (`?`) decode and your own signal heard
on another radio are not. Below 49 MHz a station is spotted once every five minutes
however often you hear it; on 6 m and up, every decode is. WSPR is not sent to PSK
Reporter (WSJT-X sends it to WSPRnet), and an FST4W beacon is spotted under its call
with its grid. The spots go every five minutes, in packets of at most 952 bytes, the
size WSJT-X sends. JS8 spots by JS8Call's own rules ([JS8](js8.md)).

With the **Open Spotting Network** on, Nexus takes part in an open research and data project
that studies propagation, spotting activity and the chance that a call ends in a contact. The
welcome screen offers it once with its box ticked; untick it there to say no. About once a minute
Nexus sends your callsign, four-character locator, band and mode and the callsigns you are
decoding, and after each station you call at least twice it sends one record of how the call
ended; your station power and antenna go from your Station settings, never asked again. With **Show scores** on, a small percentage beside a station in Band Activity, the station
list and the Needed board is the server's estimate that a call to it on that band ends in a
contact. The scores are still being learned, so most stations show none for now, and the server
withholds about half of the scores it has, so a station with no chip may simply have one hidden.
A chip never sorts, filters, alerts or picks: you choose whom to call. Nothing is asked or sent
during a contest. Both switches, the full list of what is sent and the records waiting to go are
in [Settings ▸ App ▸ Open Spotting Network](settings-reference.md#open-spotting-network).

If another app owns the rig, **Companion mode** rides an upstream WSJT-X/JTDX
decode stream over UDP (default :2237) instead of decoding itself — point it at
the source in
[Settings ▸ Services](settings-reference.md#integrations--feeds).

![Settings ▸ Services: a WSJT-X UDP API toggle switched on above a UDP address field reading 127.0.0.1:2237, and at the far right a Companion UDP address field holding the same host and port.](../img/manual/operate-companion-udp.webp)

*The two ends of the UDP link in Nexus 1.10.3, and they point opposite ways. The
left pair is what Nexus **sends** — the feed GridTracker and JTAlert read. The
right field is what Nexus **listens to** in Companion mode. Loopback here because
both programs are on one PC; across the shack it is the other machine's address.*

## Honest limits

- **Fox role is not implemented** — you can hound a DXpedition, not run one.
- **No RTTY Roundup or WW Digi contest messages.** FT8 and FT4 send WSJT-X's
  contest messages in ARRL Field Day and in the ARRL VHF contests (its NA VHF
  Contest mode): see
  [FT8 and FT4 in each contest](contesting-pota.md#ft8-and-ft4-in-each-contest).

### What each tier can do in 1.10.3

Every tier the dial offers decodes *and* transmits. Two of them transmit on a
schedule instead of working a QSO, and the sequencer is not offered on those.

| Tier | Decode | Transmit | Auto-sequencer |
|---|---|---|---|
| FT8 | yes | yes | yes — plus Fox/Hound (Hound side) and contest exchanges |
| FT4 | yes | yes | yes |
| FT2 | yes | yes | yes |
| Q65 | yes | yes | yes |
| MSK144 | yes | yes | yes |
| FST4 | yes | yes | yes |
| FST4W | yes | yes | **no** — a beacon: callsign, grid and power on a transmit-percentage schedule |
| JT65 | yes | yes | yes |
| WSPR | yes | yes | **no** — a beacon, as FST4W |
| TempoFast | yes | yes | yes |
| TempoDeep | yes | yes | yes |

The table is the code, not a promise: `Capabilities.tx` in
`crates/modes/src/mode.rs` is what the engine reads, `modes::tx_mode` is the only
path to a mode that may key the radio, and
`tx_capability_is_declared_not_inherited` in that file asserts the two agree for
every tier above. A mode that declared no transmitter could not be armed at all —
`Engine::set_tx_enabled` refuses the arm outright.

**One label in the app is wrong about this.** The JT65 pill in the top bar still
carries an **RX** badge and a tooltip reading "Receive only in this build
(transmit is disabled pending a fix)". That was true for 0.19.17 only, as a
mitigation while a decoder fault crashed Windows on Call CQ; the fault was fixed
and the restriction lifted, but the badge and the tooltip were not. **JT65
transmits in 1.10.3** — arm TX and call CQ on it exactly as on FT8.

![The top bar's tier pills, left to right: Tempo Fast, Tempo Deep, FT4, FT8 (selected), FT2, WSPR badged BCN, Q65, MSK144, JT65 badged RX, FST4, and FST4W badged BCN.](../img/manual/operate-tier-pills.webp)

*The tier pills in Nexus 1.10.3. **BCN** on WSPR and FST4W is correct — those are
beacons. **RX** on JT65 is a stale label; that mode transmits.*

---

## The Tempo chat layer (TempoFast/TempoDeep)

Flip the mode switch to **Tempo** and the operating cockpit becomes a
chat-first, per-station conversation surface. This is the original Tempo product,
and still the novel part of Nexus: two experimental weak-signal protocols that
carry the same WSJT-X 77-bit message set as FT8, so structured exchanges stay
bit-compatible with the FT8 ecosystem.

Two tiers share the cockpit, selected on the dial:

- **TempoFast** — a **4-second-cycle** coherent waveform (~−15 dB AWGN threshold in
  simulation). The short cycle is the point: keyboard chat that feels like a
  conversation instead of a slideshow.
- **TempoDeep** — a **15-second** non-coherent 8-FSK robust tier, built to shrug off
  fading (~3.7 dB fading penalty in simulation where coherent modes lose 10+).

Nexus remembers your tier per area, so setting the dial to one tier and stepping
away to another section brings you back to the same tier.

On top of the waveform:

- **Threaded per-station chat** with word-wrapped chunked free text.
- **Presence / heartbeat roster** — who's on frequency and reachable.
- **Presence-gated store-and-forward** — a directed message queues until the
  recipient is actually heard, then delivers with correct attribution.
- **IR-HARQ** (on by default) — a weak frame that fails isn't wasted; its
  retransmissions are joint-combined (RV0 → RV1 → RV2) until the message lands,
  for a simulated ~+2.5 dB / ~2× completion gain in the marginal zone. A session
  rescue counter in the UI shows how often it saved a frame. Toggle it in
  [Settings ▸ FT8 / FT4](settings-reference.md#ft8-and-ft4).
- **Coordinated QSY (Roam)** — an announced, plain-text, in-the-clear frequency
  move for keeping an off-grid net together, with deterministic timing and
  automatic return-home on lost sync. It is a net convenience, **not** privacy
  and **not** encryption; it is off by default.

### Honest status of TempoFast/TempoDeep

Two questions live here and they have different answers. **Do the tiers work on
the air? Yes** — the first over-the-air TempoFast decode was on 2026-07-21 and the
first two-station Tempo QSO (KD9TAW and N9UM, 6 m) completed on 2026-07-26, which
retires the question every new waveform faces. **Did the threshold numbers come
from the air? No.** Every TempoFast and TempoDeep performance figure above is a
**bench number** from AWGN and fading sweeps, and it is labelled that way for that
reason. **TempoFast does not beat FT8 on raw sensitivity — it trades roughly 6 dB
of raw single-shot sensitivity for a nearly 4× faster cycle plus HARQ.** What is
still owed is decode rate against signal level on real paths, and an on-air report
is the single most useful thing you can send. The FT8/FT4 tier carries the
daily-driver load meanwhile.

## Related guides

- [Needed — DX that's on the air now](needed-dx.md)
- [RTTY](rtty.md) — the sibling digital cockpit, free-running instead of slotted
- [SSTV](sstv.md) — the same waterfall instrument, carrying pictures
- [Memories](memories.md) — the bank behind this cockpit's MEM strip
- [Conditions — map + propagation](connect.md)
- [Logbook & QSL](logbook-qsl.md)
- [Settings reference](settings-reference.md)
