# Operate — FT8/FT4 digital

The FT screen is the production core of Nexus: FT8 and FT4 operating
brought to operational parity with stock WSJT-X, verified line-by-line against
a 207-row behavior matrix and run on the air daily. If you already operate
WSJT-X, everything here works the way you expect — the sequencer state table,
the decode cadence, the split arithmetic, the UDP wire format. Nexus modernizes
the *shell* around that behavior, never the protocol behavior other operators
and tools depend on.

This is the **FT** section of the **Operate** area: click **Operate** in the top bar, then
**FT** in the row under it. **Tempo**, beside it in the same row, is the TempoFast/TempoDeep
chat screen, covered [at the end of this page](#the-tempo-chat-layer-tempofasttempodeep). If
you knew this screen in 1.25, [Coming from 1.25](whats-moved.md#ft8-and-ft4) lists what moved.

![The FT screen receiving FT8 on 20 m: the top bar and the row under it, the radio line and waterfall, the transmit strip, the Call Roster beside Band Activity and Rx Frequency, and the dock with Tx 1 to Tx 6 at the foot.](../img/manual/operate-screen.webp)
*The FT screen on its Roster board in Nexus 1.26.0-beta.7, with made-up callsigns. From the
top: (1) the top bar, (2) the row of sections and tools, (3) the radio line, (4) the
waterfall, (5) the transmit strip, (6) the panels of the board, (7) the dock.*

## The tour

**One frame, as on every operating screen.** The radio is at the top (the radio line and the
waterfall), the transmit strip is under it, the panels of the board fill the middle, and the
dock is at the foot. The transmit controls belong to the frame, not to the panels: no board,
no **⊞ Panels** choice and no rearranging moves or hides **Stop TX**, and Tx 1 to Tx 6 are in
the dock on every board. Nothing above the transmit strip can be shown, hidden or changed
while you transmit; the panels below it can.

**The radio line** runs across the top of the screen.

![The left part of the FT radio line: More, the band channel menu, the FT8, FT4 and FT2 buttons, More modes, the dial reading 14.0740 MHz, the tuning buttons and step, VFO A and B, and SPLIT with its stepper.](../img/manual/operate-radio-line.webp)
*The radio line in Nexus 1.26.0-beta.7. Decode depth, the Rx and Tx offsets and **Decode** are
at its right end, outside this picture.*

- **More ▾**, first on the line, holds what has no room on the line at this window width. On
  a laptop or Full HD window that is **RIT** and **XIT**; a dot on the dial shows one that is on.
- **The band menu** picks a channel for the mode. To go anywhere else, click the large MHz
  frequency, type a new one and press Enter. Clicking the top half of a digit steps it up by
  that digit's value, and the bottom half steps it down. The last digit is 10 Hz. To set the
  digits to its right to zero as you step, turn on **Zero the lower digits** in Settings ▸
  Radio ▸ More radio settings.
- **FT8**, **FT4** and **FT2** pick the mode. **More modes** holds WSPR, Q65, MSK144, JT65,
  FST4, FST4W and the two Tempo tiers; the last one you used stays on the line as a button.
- **A**, **B** and **⇄** choose and swap the VFOs. **SPLIT**, with its **−** and **+**, works
  split, 1 kHz a step. During a satellite pass whose uplink Nexus steers, **−** and **+** change
  nothing and say why, and **SPLIT** on always means the [satellite's uplink](satellites.md).
- **Fast / Norm / Deep** set the decode depth, **Rx** and **Tx** are the audio offsets in Hz,
  and **Decode** decodes the last period again (`F6`).

**The row under the top bar** holds this screen's tools at its right end: the gear (this
screen's settings), **Help**, **Field** (larger type and maximum contrast for operating
outdoors), the slot timing (the countdown to the next slot, the clock check and DT), **Radio**
(Record QSO audio, Hound, the decode source and spotting a call), **Classic** and **Roster**,
**Arrange**, **Boards ▾**, **⊞ Panels**, **Map**, the button that opens this screen in a
window of its own, and the RX audio level (aim for about 30 dB, as in WSJT-X).

![The right end of the row under the top bar on the FT screen: the settings gear, Help, Field, the slot timing, Radio, Classic and Roster, Arrange, Boards, Panels, Map, the pop-out button and the RX level.](../img/manual/shell-tools.webp)
*The FT screen's tools in Nexus 1.26.0-beta.7.*

**Help ▸ Support Nexus…** opens the PayPal donation page in your browser, if you would like to
give something; the same button is at the top of Settings.

**The waterfall** stands under the radio line, across the full width.
Decoding is **always on** — there is no Monitor toggle to forget; the decoder
runs every RX slot regardless of TX state. The controls in its header pick the
palette and span, set gain and zero, turn the scroll direction, switch to a 3-D view, pause
it, and pop it out into a window of its own.

**The radio's own scope (opt-in).** Tick **RF scope** in ⊞ Panels to show the radio's panadapter
beside the waterfall. On it, the last slot's FT8 and FT4 decodes are tagged at their real
frequencies (the dial plus their offset), the RX and TX offsets are drawn as green and red lines,
and the frequencies your license class may not transmit data on are tinted. It only shows: a click
on it tunes nothing, and 🔒 TX LOCKED still decides whether you may transmit.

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
start](../quick-start.md#3-a-tour-of-the-ft-screen-about-2-minutes) uses in
its two-minute tour.

**Each cursor is as wide as the signal.** On FT8, FT4, FST4, FST4W, Q65 and JT65 a
cursor is two lines joined by a bar, the way WSJT-X's Wide Graph draws it. The left
line is the frequency you set; the right line is the signal's top tone, 43.75 Hz
higher on FT8 and 62.5 Hz on FT4. The bar runs along the top of the waterfall for TX
and along the bottom for RX. A click still tunes to the exact spot you click, inside
a cursor or not. WSPR, MSK144, FT2 and the Tempo modes keep a single line.

![The left half of the waterfall pane: the header with the gesture legend and the Calls button, callsign labels over FT8 traces, and the green RX and red TX cursors at 1500 Hz.](../img/manual/operate-waterfall.webp)
*The waterfall in Nexus 1.26.0-beta.7, with made-up callsigns. The legend beside the word
WATERFALL is the gesture table above.*

**Callsigns on the waterfall.** Each station decoded in the last period is labeled along the top
of the waterfall, over its own audio frequency. The station in the DX Call box is shown in red.
When the labels crowd, they stack in up to three rows: the DX Call station first, then a station
calling you, then the strongest. A count says how many had no room. Clicking a label moves your
RX cursor there, as a left-click on the waterfall does. The **Calls** button in the pane header
turns the labels off and on, and Nexus remembers the choice.

**Band Activity** scrolls chronologically, bottom-pinned, with a reviewing pause
when you scroll up and period separators between T/R cycles. Every row carries
annotations stock WSJT-X never had:

- the **country / DXCC entity** name,
- a **B4** chip when you've worked the call before (ever, this year, or since a date you pick in
  [Settings ▸ Logbook](settings-reference.md#worked-before-b4--dupes)); rest the pointer on it to
  see when you last worked them, and on which band and mode,
- **new-DXCC** and **new-grid** tags,
- **CQ** and **YOU** badges,
- **AP** / low-confidence markers,
- **JTAlert highlight colors** (honored over UDP if JTAlert is feeding them),
- a teal **L** mark on calls known to upload to LoTW (populate the users list in
  [Settings ▸ Logbook](settings-reference.md#lotw-users-list)),
- a green **H** mark on a station that reported hearing you (below).

![Band Activity on 20 m FT8: the filter chips, a count of stations heard, and decode rows carrying CQ, B4, NEW ONE and L marks with the country and bearing at the right.](../img/manual/operate-band-activity.webp)

*Band Activity in Nexus 1.26.0-beta.7, with made-up callsigns. Rows worked before carry
**B4**; **L** marks calls known to upload to LoTW; **NEW ONE** marks an entity you have never
worked; the entity name and bearing sit at the right of every row.*

**Bigger or bolder decodes.** Band Activity and Rx Frequency each have a text size of their own,
80 to 160 % on top of your Text size setting, and **Bold** for the messages. Press **⠿ Arrange**
(or **Boards ▾ ▸ Edit this board…**), open the **⚙** in that panel's title bar and pick **Text size: larger**,
as often as you need, or **Bold**; **Done** leaves. Where a panel is too narrow for the bigger
text, each message goes on a line of its own under the time and report, so none is cut. The size
belongs to the board you are on.

**Who heard you.** A green **H** in Band Activity, Rx Frequency and the Call Roster marks a station
that has reported hearing **you**: on the band and in the mode of its row, within the last 30
minutes. In Band Activity and Rx Frequency it stands left of the audio frequency, in the Call
Roster in the SNR column. Point at it for the signal report they gave you and for **report received
at**, the time that report reached Nexus: they heard you before that, often by a minute or more.
The reports are the ones
[Getting Out](connect.md) lists, from PSK Reporter, so a mark comes a little after you transmit,
not at once, and **Start fresh** there clears the marks from before it too. A station with no **H**
may hear you very well: many stations never send reports, so no mark means only that there is no
report. DL1AA and DL1AA/P are two stations here: a report from one does not mark the other. The mark changes nothing about the row: a
double-click on it works the station as anywhere else on the line.

**The transmit strip** sits directly under the waterfall, on every board.

![The FT transmit strip: TX Off, Tune, ATU, Stop TX, Hold Tx, Call CQ and S&P, and under them the state, the free-text box with Send, the period button, Skip Tx1, the slot countdown and the Drive slider.](../img/manual/operate-transmit-strip.webp)
*The transmit strip with transmit off, in Nexus 1.26.0-beta.7.*

- **TX On / TX Off** is the transmit latch (WSJT-X's Enable Tx). Off, receive keeps decoding.
- **Tune** keys a tune carrier. **ATU** is live when the radio reports a tuner.
- **Stop TX** stops transmitting at once, and cuts an over already in flight.
- **Hold Tx** keeps your TX offset where you put it when you double-click a station. Off,
  your TX moves onto theirs, as in WSJT-X.
- **Call CQ** calls CQ, works each station that answers and returns to CQ. **S&P** listens;
  double-click a CQ to call that station.
- The second line shows the state and the station being worked, a free-text box
  (Tx5) with **Send**, the **period button** (even, odd or auto), **Skip Tx1**, the countdown
  to the next slot, and **Drive** with **−** and **+** for one-percent steps. The TX meters
  beside it show readings while you transmit.

**The dock** is at the foot of the screen, on every board.

![The FT dock during a contact with K1ABC: Generate Std Msgs and Clear, then Tx 1 to Tx 6 filled in, with Tx 3 underlined as the message in use.](../img/manual/operate-dock.webp)
*The Tx rows of the dock part-way through a contact, in Nexus 1.26.0-beta.7.*

![The right end of the dock: the DX call box reading K1ABC, the grid box reading FN42, Sent -07 Rcvd -07, and the Log, QRZ and Form buttons.](../img/manual/operate-log-line.webp)
*The log line at the right end of the dock.*

It holds **Generate Std Msgs**, **Clear** (`F4`), **Tx 1** to **Tx 6**, and the log line: the
DX call and grid boxes, the reports sent and received, **Log**, **QRZ** and **Form**. Click a
Tx button to send that message next; the row in use is underlined. **Tx 5** is free text.
**Tx 6** is your CQ, and the small **CQ ▾** between Tx 6 and its box picks the word the CQ
carries: **DX**, **POTA**, **NA**, **SA**, **EU**, **AS**, **AF**, **OC**, **TEST**,
**Other…** for your own (1 to 4 letters, or exactly 3 digits), or **Plain CQ**. Picking a word
writes Tx 6 again and sends nothing by itself.

**−B4** hides the stations you have worked before. The small menu beside it picks which ones:
**Any band** (the default) hides every station worked before, on any band. **This band** hides
only the stations worked on the band you are on, so a station you have worked only on another
band stays on screen and you can work it for a new band. The Rx Frequency pane follows the same
choice, and Nexus remembers it. Under the **B4** chip, which shows only the stations you have
worked, −B4 does nothing, so it is grayed out there; on the other chips it is back as you left it.

**Countries** hides the stations of the countries you tick, or of a whole continent under **Hide
whole continents**. Stations calling you and the one you are working always show, and so, unless
you say otherwise, does a station that is new to you: a new entity, or one new on this band. With a
young log that is much of a continent, so to hide those too, tick **Hide them even when they're new
to you** near the top of the menu. A station whose country Nexus does not know always shows. The
tick is off until you set it, and you can set it before you hide anything: it hides nothing by
itself. The menu says **Nothing is hidden yet** until you tick a country or a continent. The Call
Roster follows everything you set here. With **Spots too** ticked, off until you set it, the
[Spots](spots.md) board hides the same stations.

**Classic and Roster.** The two buttons in the row under the top bar switch between this
screen's two main boards:

- **Classic** is the WSJT-X arrangement: Band Activity and Rx Frequency side by side, with the
  Stations list aside.
- **Roster** puts a sortable Call Roster first — one row per station, sorted by
  what matters to you — with Band Activity and Rx Frequency aside. The distance picker in its
  filter row keeps only the
  stations within a distance of your grid square (**Within 1000 mi**, say, in the
  units set in [Settings ▸ You ▸ Operator & Radio](settings-reference.md#operator--radio)).
  A station that has not sent a grid yet stays on the list, because its distance
  is not known, and so does the station you are working. Beside **Hide worked** is the
  same window picker the Spots panel has: **Any time** (the default), **Today (UTC)**, **1 h**,
  **4 h**, **24 h** or **7 days**. A station you last worked before the window shows again,
  which suits special-event calls that are on the air all week. A station you still need for
  something always shows. Nexus remembers the choice. If you also set
  [**B4 counts from**](settings-reference.md#worked-before-b4--dupes), a station is hidden only
  when you worked it inside both: this year and in the last 7 days, say.

Tx 1 to Tx 6, the DX call and grid boxes and Generate Std Msgs are in the dock on both.

![The Classic board: Band Activity at the left, Rx Frequency in the middle, and the Stations list with Work and QRZ buttons at the right.](../img/manual/operate-classic.webp)
*The panels of the Classic board in Nexus 1.26.0-beta.7, between the transmit strip and the
dock.*

![The Call Roster: one row per station with CALL, CALLING, NEED, COUNTRY, STATE, GRID, DIST, BRG, SNR and AGE columns, under the Needed only, Hide worked, Hide blocked and distance filters.](../img/manual/operate-roster.webp)
*The Call Roster on the Roster board in Nexus 1.26.0-beta.7.*

Use Classic when you want the two familiar WSJT-X windows; use
Roster when you're scanning a busy band for the one call worth working.

**EME, a board for moonbounce.** Pick **EME** in **Boards ▾** for Band Activity, Rx Frequency and
the **Moon** panel side by side. The Moon panel shows where the Moon is and how long it stays up,
the Doppler shift of your own echo and its delay. Type a DX grid and it adds the Moon as that
station sees it, the shift of its signal, and until when you both see the Moon. Times are in UTC;
point at one for your own time too. The panel only shows the figures: tune for the Doppler shift by
hand. On any other board, tick **Moon** in **⊞ Panels**.

**Decoding JT65 off the Moon.** Turn on **VHF and submode features** in Settings ▸ Weak signal ▸
JT65, as you would in WSJT-X. Then **Submode**, **F Tol** and **Sync** stand under **More**:

- Put the Rx marker where you expect the station. **F Tol** is how far to either side JT65 looks: at
  50, a station 120 Hz away is not found, at 200 it is, and at 1000 the whole passband is searched.
- **Sync** is how strong a signal must be for JT65 to try to read it. A signal below it, or one it
  tried and could not read, is a row with no text. Expect one almost every minute, on an empty band
  too: it does not mean that a station is there.
- **OOO** after a message is the report. **RO**, **RRR** and **73** are the short messages that follow
  it, and they carry no callsigns. Nexus only shows them: it starts nothing, changes no Tx message and
  logs nothing because of one. You go on by hand, with the ordinary messages: after OOO, pick **Tx 3**.
  A double-click on that row starts the contact again, at Tx 1 (Tx 2 with **Skip Tx1** on).
- **Submode** is the one you decode and the one you send, so set what the other station uses.

**Q65** looks within its F Tol with the switch on, and finds a weak station more easily once you have
its call and grid in the contact.

**Decode after EME delay**, the switch below it, is what lets Q65 read a station off the Moon: an echo
arrives about 2.5 s late, and without it Q65 finds a station up to about 1 s late. With it, up to
5.5 s late (4 s at the 15 s period), and stations on the ground are still read. JT65 finds an echo
either way; the switch gives it the last of the signal too. DT shows how late a station was heard, so
about 2.5 off the Moon.

JT65 is then decoded at 51.6 s instead of 50.1 s and Q65-30 at 28.8 s instead of 27.6 s, as in WSJT-X.
The other Q65 periods keep their moment. If a slow computer is still decoding when your period starts,
the over you had ready goes out on time, and the answer to what was just decoded follows in your next
one. An over you change while that decode runs waits for it to end and starts late. Q65-15 and Q65-30
leave the decoder 1.2 s, about what a fast computer needs at **Decode depth** Deep. If yours is slower,
set it to Normal or Fast, or use Q65-60, which leaves 3.5 s.

For JT65 on HF, turn **VHF and submode features** off again, so that every station in the passband is
decoded. Turn **Decode after EME delay** off too: there is no echo to wait for, and while it is on,
Nexus does not use JT65 and Q65 signals to check your computer's clock.

**Boards.** **Boards ▾** lists this screen's factory boards — **Classic**, **Roster**,
**EME** and **Simple** (Band Activity and Rx Frequency only) — and any of your own, with a tick on the one
in use. Under the list it can duplicate a board, make a blank one, rename, tag, delete, export
and import, and start editing. **Arrange**, beside it, moves, resizes and swaps the panels of
the board on screen; on a narrower window the row has no room for the button and the same
thing is **Edit this board…** in Boards ▾. **⊞ Panels** shows or hides panels: untick one and
its neighbors expand into the space it leaves. The [Boards](boards.md) chapter covers all of
it, including the panels of [Conditions](connect.md) that a board can hold.

![The Boards menu open on the FT screen: Classic, Roster (ticked) and Simple, each marked Factory board, then Duplicate this board, New blank board, Rename, Tags, Delete this board, Export, Import a board, Edit this board, Lock layout and Restore factory board.](../img/manual/operate-boards-menu.webp)
*Boards ▾ on the FT screen in Nexus 1.26.0-beta.7. Rename, Tags and Delete are grayed because
the board in use is a factory board.*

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
   73" in [Settings ▸ FT8 and FT4](settings-reference.md#ft8-and-ft4)).
   The QSO logs automatically if Auto-log is on.

![The transmit strip during a contact: TX On lit, and the state line reading RX and the call K1ABC.](../img/manual/operate-qso-sequence.webp)

*The transmit strip part-way through a contact, in Nexus 1.26.0-beta.7. The dock shows which
message goes on the next slot. The contact is logged to the [Logbook](logbook-qsl.md) with the
dB reports the mode exchanged, not 59.*

### Run CQ (call and work the pileup)

1. Set your band and audio frequency, then click **Call CQ**. Directed CQ (CQ DX,
   CQ NA, CQ POTA, CQ 040…) persists across the run exactly like stock Tx6.
2. When a station answers, the sequencer works them, then **auto-returns to CQ**
   for the next caller.
3. Optional guards in
   [Settings ▸ FT8 and FT4](settings-reference.md#ft8-and-ft4): "Stop CQ
   after N calls" ends an unanswered run; "Auto-CQ: drop a silent caller after N
   overs" abandons a station that answered then went quiet.

A call nobody answers goes on until the TX watchdog
([Settings ▸ Power and safety](settings-reference.md#what-stops-a-transmission) ▸ **Tx Watchdog (min)**) turns
transmit off. The transmit strip then shows **TX watchdog stopped the call** in red in place of the
sequencer state, and the window's taskbar button flashes once (the dock icon bounces on macOS),
as WSJT-X does. **TX On** calls again.

Remember to pick your **transmit period** (Tx 1st / even, or Tx 2nd / odd) —
the two stations in a QSO must be on opposite periods. The choice is the period
button in the transmit strip, and in [Settings ▸ FT8 and FT4](settings-reference.md#ft8-and-ft4).

### Work a needed station

The [Needed board](needed-dx.md) ranks everything on the air by what it's worth
to your log. One click on a row QSYs band + mode + exact frequency atomically and
opens this screen with the DX ready to work — the same atomic path as
double-clicking a spot on the [Conditions map](connect.md).

### Hound a DXpedition (Fox/Hound)

1. Turn on **DXpedition mode ▸ Hound** in
   [Settings ▸ FT8 and FT4](settings-reference.md#ft8-and-ft4), or with **Hound** in the
   **Radio** menu in the row under the top bar (or start
   it from a [DXpedition board](dxpeditions.md) row).
2. Nexus spreads your initial calls above 1000 Hz (session-salted so callers
   don't stack) and **auto-moves your TX to the Fox's frequency** the moment
   you're answered.
3. Multi-payload Fox frames are split and attributed safely — a bystander's "73"
   can never fabricate a confirmation in your log.

Nexus implements the **Hound** side. The **Fox** role (running the DXpedition
end) is not implemented.

### Split, decode depth, and re-decode

- **Split Operation** offers the stock trio in
  [Settings ▸ Radio ▸ More radio settings](settings-reference.md#more-radio-settings): **None**, **Rig**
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
  decode starts 14.4 s into the period on the standard decoder, as in WSJT-X.
  On the JTDX-style decoder it starts at 13.8 s with Easy, Keen or Custom, as in
  JTDX, and still at 14.4 s with Ludicrous, or with Custom when SWL mode is on.
  FT4's starts at 6.05 s. So a weak R-report or RR73 that only the full decode
  finds can arrive after your over has started.
  The rest of that over becomes the new message; the over keeps its start and
  end, and ALL.TXT gets a second Tx line. Once an over carries your RR73 or 73,
  no reply changes it. A Tx button clicked during an over switches it too.
- **FT2 on Deep can run late.** FT2's decode starts 2.6 s into its 3.75 s
  period, and on **Deep** a slower computer can need more than the 1.15 s left. The
  stations it finds then show late, and your answer can go out one turn later.
  When 4 of the last 8 decodes found a station and ran past the end of the
  period, the transmit strip says **Deep runs late**, and the note goes when 8 in
  a row were in time or found nobody. An empty band brings no note. **Norm** is
  less work for the computer: it hears stations down to about -12 dB about as well
  as Deep, weaker ones less often. Nexus never changes the depth by itself. It is
  one setting for all your modes, so what you pick for FT2 stays for the others
  until you change it back.
- **JT65, Q65 and FST4 decode shortly before the period ends**, at the same
  moment as WSJT-X (JT65 at 50.1 s, Q65-60 at 56.4 s, FST4-60 at 53.9 s), so your
  next over already answers what you heard. On a slow computer the decode can run
  into your period: your over then starts on time with the old message, and the
  answer goes out one turn later. If you change your over while such a decode
  runs, it starts when the decode is done and leaves out the part that has gone
  by, as a late start does in WSJT-X, so the other station can still read it if
  enough of it is left. From three quarters of the period on (10.6 s in FST4-15)
  it waits for your next turn. In these modes a message already on the air is not
  changed.
- **Decode depth** (Fast / Normal / Deep) and the **decoder passband**
  (default 200–2900 Hz) are in
  [Settings ▸ FT8 and FT4](settings-reference.md#ft8-and-ft4).
- **`F6`** re-decodes the retained last period and adds only what the first pass
  missed. **`Esc`** halts TX, **`F4`** clears the DX call, **`Alt+1`–`Alt+6`**
  fire the Tx slots.
- **WSJT-X's keyboard.** `Alt+N` turns TX on or off, `Alt+H` stops TX, `Alt+T` tunes,
  `Alt+D` decodes again, `Alt+E` erases, `Alt+G` generates the messages, `Alt+Q` logs,
  `Alt+R` and `Ctrl+R` make Tx4 RR73 or RRR, `Ctrl+L` opens the QRZ page, `Ctrl+E` and
  `Shift+E` pick the 1st or 2nd period, `Ctrl+F` goes to the free-text box, `F11` and `F12`
  move the Rx offset by 1 Hz (with `Ctrl`, Tx too when it sits on Rx), `Shift+F11` and
  `Shift+F12` move the Tx offset by 60 Hz (90 Hz in FT4; the `Shift` and `Ctrl` forms do nothing on WSPR or FST4W), and `Ctrl+1` to `Ctrl+6` send the Tx messages. A favorite
  memory is recalled with `Ctrl+Shift+1` to `Ctrl+Shift+9`. A key does what clicking its
  control does, so a grayed-out control is a key that does nothing.

## Working with the rest of the shack

Nexus speaks WSJT-X's UDP protocol byte-for-byte, so **GridTracker, JTAlert, and your logger see Nexus as WSJT-X**
once you turn on **WSJT-X UDP API** in
[Settings ▸ Other programs ▸ WSJT-X and programs that speak its UDP](settings-reference.md#wsjt-x-and-programs-that-speak-its-udp).
It is off by default; its address already matches WSJT-X's default, so nothing
else needs setting. Outbound Heartbeat / Status / Decode /
QsoLogged and inbound HaltTx / Clear / Replay / Location / HighlightCallsign all
use the canonical type numbers.

With the **PSK Reporter** switch on, Nexus spots what WSJT-X spots. A decode is
spotted when it is a CQ or carries the sender's grid, which goes with it; a report,
a roger, a 73, free text, a low-confidence (`?`) decode and your own signal heard
on another radio are not. A Q65 decode is spotted with its `?` too: WSJT-X
puts no `?` on those, and spots them. A decode that another program sent to Nexus
already marked as uncertain is not spotted in any mode. Below 49 MHz a station is spotted once every five minutes
however often you hear it; on 6 m and up, every decode is. WSPR is not sent to PSK
Reporter (WSJT-X sends it to WSPRnet), and an FST4W beacon is spotted under its call
with its grid. The spots go every five minutes, in packets of at most 952 bytes, the
size WSJT-X sends. JS8 spots by JS8Call's own rules ([JS8](js8.md)).

With the **Open Spotting Network** on, Nexus takes part in an open research and data project
that studies propagation, spotting activity and the chance that a call ends in a contact. The
welcome screen offers it once (on a new install, a step after the setup wizard) with its box unticked; tick it there to take part, and left
unticked nothing is sent, except a callsign when you press for a [report card](report-card.md). About once a minute
Nexus sends your callsign, four-character locator, band and mode and the callsigns you are
decoding, and after each station you call at least twice it sends one record of how the call
ended; your station power and antenna go from your settings, never asked again. With
**Share what my radio decodes** on, it also sends, about once a minute, the FT8 and FT4 messages Nexus itself decoded, with your callsign as the receiver, and the periods you transmitted in with
the message you sent. The welcome screen's tick turns this on with the rest; if you already took part
before this version, Nexus asks you once, on a page of its own, and sends none of it until you tick
that box and continue. With **Show scores** on, a small percentage beside a station in Band Activity, the station
list and the Needed board is the server's estimate that a call to it on that band ends in a
contact. Right now the server shows no scores to anyone: they are still being learned and will
appear when they are ready. From then on, the server withholds the scores of a fifth of stations
so the score can keep being checked, so a station with no chip may simply have one hidden.
A chip never sorts, filters, alerts or picks: you choose whom to call. Nothing is asked or sent
during a contest. The switches, the full list of what is sent and the records waiting to go are
in [Settings ▸ Spots and alerts ▸ Open Spotting Network](settings-reference.md#open-spotting-network).

If another app owns the rig, **Companion mode** rides an upstream WSJT-X/JTDX
decode stream over UDP (default :2237) instead of decoding itself — point it at
the source in
[Settings ▸ Other programs](settings-reference.md#wsjt-x-and-programs-that-speak-its-udp).

## Honest limits

- **Fox role is not implemented** — you can hound a DXpedition, not run one.
- **No RTTY Roundup or WW Digi contest messages.** FT8 and FT4 send WSJT-X's
  contest messages in ARRL Field Day and in the ARRL VHF contests (its NA VHF
  Contest mode): see
  [FT8 and FT4 in each contest](contesting-pota.md#ft8-and-ft4-in-each-contest).

### What each tier can do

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

---

## The Tempo chat layer (TempoFast/TempoDeep)

Click **Tempo** in Operate's row and the operating screen becomes a
chat-first, per-station conversation surface. This is the original Tempo product,
and still the novel part of Nexus: two experimental weak-signal protocols that
carry the same WSJT-X 77-bit message set as FT8, so structured exchanges stay
bit-compatible with the FT8 ecosystem.

Two tiers share the screen:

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
  [Settings ▸ FT8 and FT4](settings-reference.md#ft8-and-ft4).
- **Coordinated QSY (Roam)** — an announced, plain-text, in-the-clear frequency
  move for keeping an off-grid net together, with deterministic timing and
  automatic return-home on lost sync. It is a net convenience, **not** privacy
  and **not** encryption; it is off by default.

### Honest status of TempoFast/TempoDeep

Two questions live here and they have different answers. **Do the tiers work on the air? Yes**
— the first over-the-air TempoFast decode was on 2026-07-21 and the
first two-station Tempo QSO (KD9TAW and N9UM, 6 m) completed on 2026-07-26, which
retires the question every new waveform faces. **Did the threshold numbers come from the air? No.**
Every TempoFast and TempoDeep performance figure above is a
**bench number** from AWGN and fading sweeps, and it is labeled that way for that
reason. **TempoFast does not beat FT8 on raw sensitivity — it trades roughly 6 dB of raw single-shot sensitivity for a nearly 4× faster cycle plus HARQ.**
What is
still owed is decode rate against signal level on real paths, and an on-air report
is the single most useful thing you can send. The FT8/FT4 tier carries the
daily-driver load meanwhile.

## Related guides

- [Needed — DX that's on the air now](needed-dx.md)
- [RTTY](rtty.md) — the sibling digital cockpit, free-running instead of slotted
- [SSTV](sstv.md) — the same waterfall instrument, carrying pictures
- [Boards](boards.md) — arrange this screen your way
- [Coming from 1.25](whats-moved.md) — where the controls you knew went
- [Memories](memories.md) — the bank behind this cockpit's MEM strip
- [Conditions — map + propagation](connect.md)
- [Logbook & QSL](logbook-qsl.md)
- [Settings reference](settings-reference.md)
