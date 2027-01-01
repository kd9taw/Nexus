# Spots

Spots is the raw feed: every DX-cluster and Reverse Beacon Network spot of the last
twenty minutes that Nexus has, in one table, unranked. It is the "what's
on the air" list — the [Needed board](needed-dx.md) is the "what should I work"
list. Nothing here is scored against your log, nothing is hidden because you
worked it in 1998, and nothing carries an evidence line; you get the report as it
arrived, a column to sort it by, and the same single-click work-it path the
Needed board has.

Spots is on by default: the first-run Goals step keeps it on under **DX chasing & awards**,
**Contesting** and **Everything (expert)** and leaves it off
under the other three profiles, and
[Settings ▸ Nexus itself ▸ Features](settings-reference.md#features) turns it on
or off any time. It describes itself there as "Every cluster/RBN spot on the air
— the raw firehose, filter by band/mode."

## The tour

**The header** holds the row count and, whenever anything is narrowing the list, a
second count reading "of *N*" — so you always know how much of the firehose you
are looking at. Beside it sit the hint "every spot on the air — single-click to
work it", the search box, and the **Filter** button, which reads **Filtered**
while any chip filter is set. **⧉ Pop out**, at the end, opens the board in a
window of its own for a second monitor.

**What feeds it.** Two RBN skimmer firehoses — CW and digital — plus the human
DX-cluster nodes you are connected to — the two Nexus picks, or every node in your
own list — set in
[Settings ▸ Spots and alerts](settings-reference.md#where-spots-come-from-and-who-hears-you),
unioned into one buffer. RBN carries CW and digital only, so phone rows come
from the human nodes: with no node configured this board is nearly all CW and
FT8. PSK Reporter does **not** feed it — that is the Needed board's evidence
lane and the propagation nowcast's — and neither do your own radio's decodes.
The stations on the FreeDV project's list can join them: see
[FreeDV stations](#freedv-stations) below.
A new spot is on screen within about a second of Nexus receiving it. While your
pointer is on the list, it changes only every 15 seconds, so a row does not move
as you click it. A spot ages out of the buffer at 20
minutes (the Needed board's window is 15, so Spots holds a station about five
minutes longer).

**Catching up when you connect.** You do not start with an empty list. Once a human
DX-cluster node has taken your login, Nexus asks it one time for its last 50 spots, and
those from the last twenty minutes go into Spots, the Needed board, the band maps and the
map, each with the age it really has. Nexus takes the age from the node's own clock wherever
the node gives its date and time; only where it does not can a wrong computer clock make an
age wrong. These spots never set off an alert or a sound and
are not sent to your SDR's panadapter: only a spot that comes in live does that. After a
lost connection Nexus asks again only if the node was away for two minutes or more, and
never the same node twice within ten minutes. The RBN skimmer feeds are not asked, so
their rows still build up as they come in.

**One row per station per frequency.** A second report of the same call within
2 kHz replaces the row and resets its age rather than adding another line, so a
station being spotted every thirty seconds by six skimmers stays one row that
stays fresh instead of filling the screen.

**The columns**, left to right:

- **Age** — compact: seconds under a minute, then minutes, then hours.
- **Call** — a button, not text. Clicking it opens that station's QRZ.com page in
  your browser and does *not* work the spot.
- **Entity** — the DXCC entity resolved from the callsign; `—` when it doesn't
  resolve.
- **St** — the US state resolved for the spot, `—` when it could not be. It is a
  hint from the FCC callsign→state index, refined by a cached grid for a station
  you have heard before; sorting by it puts the unresolved rows last in both
  directions.
- **Band** — the band-plan label, `—` when the frequency is off the plan.
- **Freq** — MHz to three decimals.
- **Mode** — the specific mode when the RBN wire carried one (FT8, FT4, RTTY, PSK,
  CW), otherwise the class Nexus derives from the frequency: CW, Phone or Digital.
  Hovering says which you are looking at ("FT8 spot (Digital)"). A human node's
  free-text mode is never read as a mode.
- **Spotter** — who reported it most recently.
- **Comment** — the spot's comment text, verbatim.

A row from the FreeDV list fills Mode, Spotter and Comment in its own way:
[FreeDV stations](#freedv-stations).

**Sorting.** Seven of the nine headings are buttons — Age, Call, Entity, St, Band,
Freq, Mode. Click to sort, click the same one again to reverse it; an arrow marks
the active column. Band sorts by frequency, because a band column ordered by
frequency reads the way a band map does. Ties break by age in the sort's own
direction — newest first ascending, oldest first once you reverse it. Spotter and
Comment don't sort.

**The filter drawer** opens from the Filter button and holds seven controls plus Clear. Two of
them work in opposite directions, which is the thing to learn:

- **Band chips** — 160 m through 6 m always, plus any other band present in the
  current spots or already selected, each with the number of rows a click on it would show.
  **Selected means *show only these*.** Nothing selected shows every band.
- **Mode chips** — the specific modes actually in the feed right now, plus any you have
  hidden, in operating order (CW, Phone, then the digital submodes). These work the other way
  around: everything is shown by default and clicking a chip *hides* that mode ("Hide FT4
  spots"). Nexus stores what you hid, not what you kept, so a mode that first
  turns up later, even after a restart, shows rather than arriving silently hidden.
- **US state chips** — the states resolved for the spots in hand. **Selected means *show only these***,
  and a spot whose state didn't resolve drops out while any state chip is on.
- **Spotted-from chips** — the continents, then the countries, of the stations that reported
  the spots in hand. **Selected means *show only these***: a spot stays when anyone who
  reported it is on a chosen continent or in a chosen country.
- **My privileges** — "Show only spots you may transmit to under your license
  class ([Settings ▸ You](settings-reference.md#you)). Open class sees
  everything either way." The flag is computed from the same tables as the
  transmit lockout, so what survives this filter is exactly what you can key on.
- **Heard on my continent** — **this one starts ON.** It keeps only the spots somebody on your
  continent actually heard. A station reported solely from another continent says nothing about
  a path from your station, which is the same test the Needed board applies. The chip carries
  the count of what it is holding back — *Heard on my continent · 4 hidden* — so the answer to
  "where are my spots" is on the chip. Turn it off for the worldwide cluster feed.
- **Heard in my CQ zone** and **Heard in my ITU zone** — the same question of a smaller place, off
  until you press them. Each keeps only the spots somebody in your own zone heard, and carries
  the count of what it is holding back. Your zones are the **CQ zone** and **ITU zone** in
  [Settings ▸ Contests](settings-reference.md#contests), or, where those are 0, the ones your
  callsign gives. Nexus places a spotter by its callsign, so a station operating away from home,
  or a US call kept after a move, can land in the wrong zone. A spot nobody is named as hearing
  stays.
- **Hide worked** — **this one starts ON too.** It holds back stations you logged inside the
  window chosen in the list beside it, on any band or mode: **Today (UTC)** (since 0000Z,
  the default; it starts again at 0000Z), 1 h, 4 h, 24 h, 7 days or **Always**, which hides a
  station for good once it is in your log. What still shows, whichever you pick, is a station
  that gives you something new on this band and mode, or one on your watch list. Such a row
  says why beside *worked 3m ago*: *STATE*, *BAND*, *GRID*, or *LoTW* when you worked the
  station on another band and nothing here is confirmed yet. A station you already worked on
  this band never stays only because its confirmation has not come. The chip carries its count
  as well — *Hide worked · 2*. Nexus remembers the period you picked after a restart. If you set
  [**B4 counts from**](settings-reference.md#worked-before-b4--dupes) to this year or a date, a
  station last worked before that shows whatever the period, **Always** included.
  **While Contest mode is on**, it hides only that contest's dupes, by the contest's own rule and
  whatever the period: a station you worked before the contest shows, and so does one that is a
  new contact on this band or mode. A dupe you still need stays too, marked **DUPE** with what it
  gives you: Sweepstakes counts a station once in all, so Hawaii worked on 20 m is a dupe on 40 m,
  where it may still be a new band for you. It goes only on the band and mode you worked it on in
  the contest, or where you need nothing more from it. In a contest where a station counts again
  from another county or grid (the QSO parties, the ARRL VHF contests) it hides nothing, not even
  a station you just worked, because a spot does not say where the station is. With Hide worked
  off, every dupe is marked **DUPE**. When you turn Contest mode off, Hide worked goes by the
  period again, and the stations of the contest count as worked once its log is merged into your
  logbook.
- **Clear** wipes the chips, the privileges toggle, the continent filter and Hide worked. **It does not touch the search box**
  — nor the stations in countries you hide with
  [**Spots too**](operate-digital.md) in Band Activity: a button in the header, such as
  **12 in hidden countries**, counts those, and a press shows them here or hides them again.

While any chip filter is set the drawer stays on screen — you can't end up
looking at a short list with no visible sign of what is shortening it, and the Filter button
itself reads **Filtered**.

**Search** narrows on space-separated terms that AND together, each term matching
any field: call, entity, spotter, mode, band or frequency. So `w1 20m cw` is
W1-callsigns spotted on 20 m CW. A term may carry a wildcard and is then matched as a whole
word — `PA*` finds the PA prefix, the same way it does in the Tempo stations list; a term
without one behaves as it always has. `Esc` or the ✕ clears it. The Comment column is
displayed but not searched.

**Your mode and band choices, and the period you picked for Hide worked, come back after you quit
and restart Nexus.** Everything else (the other chips, search text, sort column and the drawer's open state) survives leaving the
section and coming back, is held for the life of the app run, and goes when you quit.
The popped-out window keeps a set of its own: it starts
on the filters, search and sort your Spots view had when you pressed Pop out, and
nothing set in it moves the main window's board, or the other way around. Its modes and bands
are remembered too: if your Spots view has no mode or band chosen when you press Pop out, the
window comes back on the modes and bands you last chose in it.

## FreeDV stations

FreeDV's programs report who is on the air to the FreeDV project's own server. Turn on
**Show stations from the FreeDV list** in
[Settings ▸ Spots and alerts](settings-reference.md#where-spots-come-from-and-who-hears-you)
(off as Nexus ships) and those stations stand in this table, on the band maps and on the
Conditions map, beside the cluster's. Nexus also asks once, when you pick **RADEV2** on the Phone
screen: [Show FreeDV stations in Spots?](freedv.md#radev2-in-nexus)

- **What makes a row.** A station that is sending now, one that sent within the last ten minutes,
  and one that somebody says they decoded within the last ten minutes. A station that is only on
  the list, or that only listens, makes none. A row goes ten minutes after the last of these, and
  at once when the station leaves the list.
- **Mode** is FreeDV's own name for it: **RADEV2**, **RADEV1**, **700D**. Each has its chip in the
  filter drawer, and the search finds it.
- **Spotter** is who decoded the station: somebody on your continent before anybody elsewhere,
  the newest report first. With nobody, it reads **FreeDV list**.
- **Comment** reads **sending now**, or **sent 4 min ago**, and how well the spotter heard it, such
  as **+12 dB**.

**Sending is not being heard.** "Sending now" is what the station's own program says. Whether anyone
near you can hear it, only a row with a spotter near you tells. **Heard on my continent** goes by the
spotters, and does not hide a row that has none.

**A click** does what a click on any Phone spot does: the band, Phone and the frequency. It does not
choose the sideband FreeDV needs or start FreeDV. On 160, 80 and 40 m it gives LSB, which is right
for **RADEV1** and **700D** (FreeDV 2.4), but **RADEV2** (FreeDV 3.0) uses USB on every band. For it
press **RADEV2** on the Phone screen after the click, which sets USB and receives the station, or pick
**USB** yourself if you use FreeDV's own program. [FreeDV beside Nexus](freedv.md) has the rest.

A station on a band Nexus has no plan for (11 m, the QO-100 satellite) is not shown, and neither is
your own.

## Core workflows

### Work a spot

1. Click the row anywhere except the callsign. Nexus QSYs band, mode and exact
   frequency in one step and opens the cockpit of the mode a skimmer named: CW, RTTY,
   PSK, FT8 or FT4. For any other spot it goes by the class Nexus derives from the
   frequency: CW → CW, Phone → Phone, everything else → the digital cockpit.
2. On an FT8 or FT4 row the tier switches first, then the QSY to the spot's exact
   frequency wins over the tier's default dial — click an FT4 spot and the decoder
   is on FT4, not left on FT8.
3. If the comment of the row you click names a listening offset — `UP 2`,
   `DN 1.5`, or `QSX 14025.5` (an absolute listening frequency in kHz) — rig split
   is pre-set so your transmit lands where the DX is listening. `5 up` reads as up 5
   too, and a range such as `UP 5-10` as its first number. `UP` with no number, or with
   one before it that may be something else (`599 up`, `cq 14 up`), is up 1. If that row names
   none, Nexus takes it from the newest spot of that call within 50 kHz that does.
4. On a CW or Phone row the callsign is prefilled in the log strip; a toast
   confirms "▶ *CALL* — *mode band*, ready to log".
5. If the matching cockpit is switched off (CW, Phone and RTTY are all opt-in),
   the rig still QSYs and you stay where you are rather than being dropped on a
   hidden view.

The row you clicked last stays marked, with a line around it, until you click
another, so you can see where you left off. It shows the row you clicked, not where
the radio is now: if you turn the knob or pick another station somewhere else, the
mark stays where it was. It also stays when the list is renewed and when the station
is spotted again on that band. The main window and the popped-out window each keep a
mark of their own; a click in the main window is marked in the Spots panel of the
cockpit it opens, too.

An RTTY row from a skimmer opens the **RTTY** cockpit and a PSK row the **PSK** one, with
the dial where that cockpit hears the station, so it is not always the spot's own frequency:
with AFSK the dial stands off by your RTTY tones (on the usual 2125/2295 Hz
pair, 2.125 kHz above the spot on LSB and 2.295 kHz below it on USB), with FSK it is the
spot, and for PSK it stands 1 kHz below, or as far as the tone you last clicked in the PSK waterfall. An RTTY spot somebody typed in by hand goes by its
frequency, whatever the comment says. The row's tooltip offers "Work *CALL* …" only when the
spot's band is one your band plan knows; on any other band it just names the spot,
frequency and spotter.

<!-- TODO: capture screenshot — the filter drawer open with "My privileges" active and two band chips selected, the header reading "Filtered", and a row hover showing the "Work K1ABC — CW @ 14.025 MHz (spotted by W7XYZ)" tooltip -->

### Cut the firehose down to what you can work

![The Spots header reading 18 of 24, the filter drawer under it, and the first six rows of the table.](../img/manual/spots-filters.webp)

*Spots in Nexus 1.26 with made-up stations. Nothing has been clicked: the two filters that start
on are lit in the drawer's last row, each with its count — **Heard on my continent · 4 hidden**
and **Hide worked · 2** — and the header reads **18 of 24**. The bands and states are this
example's; nothing here is a setting to copy.*

**Read the header before anything else.** The big number is what you are looking at; the "of
*N*" beside it is what came in. They differ whenever something is narrowing the list, and the
difference is the whole arithmetic: **24 in the buffer − 4 held back by the continent filter − 2 worked today = 18 on screen.**
No filter is silent.

A worked pass, from that starting state:

| Step | What you click | What happens to the count |
|---|---|---|
| **Start** | nothing | `18 of 24`. Filter reads **Filtered**, because "Heard on my continent" and "Hide worked" are on by default. |
| **See everything** | the **Heard on my continent** chip, then **Hide worked**, turning each off | The 4 come back (`22 of 24`), then the 2. The header drops the "of *N*" — nothing is narrowing any more. |
| **Include a band** | **20m** | Only 20 m rows remain. Add **40m** and you get 20 m *and* 40 m — band chips are a show-only-these set, so each one you add *widens* the result. |
| **Exclude a mode** | **FT8** | FT8 rows go. Mode chips run the other way — everything shows until you click, and each click *narrows*. The hover says which way around you are: "Show FT8 spots" or "Hide FT8 spots". |
| **Include a state** | **TX** | Only Texas rows survive — *and* every row whose state never resolved drops too, so this cuts harder than it looks. |
| **Search** | type `cq` in the box | Terms AND together across call, entity, spotter, mode, band and frequency, on top of whatever the chips left. |
| **Reset** | **Clear** | Every chip, **My privileges**, the continent filter and Hide worked go back to nothing selected. **The search box still says `cq`** — Clear does not touch it. Clear that with `Esc` or its own ✕. |

The rule in one line: **band and state chips include, mode chips exclude, search is a separate narrowing on top, and Clear resets everything except the search.**

For the common job — trimming to what you can actually work:

1. Open **Filter** and turn on **My privileges** — everything you may not transmit
   to disappears. (An Open-class, non-US operator has every spot licensed, so the
   toggle changes nothing.)
2. Select the band chips you have an antenna for.
3. Hide the modes you don't operate — one click per mode chip.
4. Leave **Heard on my continent** on unless you are deliberately looking at the worldwide
   feed, and **Hide worked** on unless you want to see the stations already in today's log.

What's left is a working list, and it stays that way while you move around the app.

### Chase a state for WAS

Open **Filter**, pick the state chips you still need, and sort by Age. Only spots
whose state Nexus could resolve remain — a cluster spot of a station it can't place
is not shown as "maybe", it's gone while the filter is on.

### Find one station in a contest weekend

Type into the search box. A call fragment, an entity, a spotter's call or a
frequency all match, and terms stack: `ja 15m` is Japan on 15 meters. When the
board is empty it says which case you're in — "No spots match the current filters
— clear to see all", or "No spots yet — cluster/RBN spots appear here as they
arrive."

## Honest limits

- **No ranking and no log awareness.** No need chips, no ATNO coloring, no
  worked-before marking, no evidence line, and no dedupe against your log — a row
  is a report, not an opportunity. Everything that judges a station's value to
  *your* log lives on the [Needed board](needed-dx.md).
- **Cluster, RBN and, if you turn it on, the FreeDV list only.** PSK Reporter reception reports and your own radio's
  decodes never appear here, however good the path they prove. And since RBN
  skimmers only spot CW and digital, phone coverage is exactly as wide as the
  human cluster nodes you are connected to.
- **The Mode column is a judgment about frequency**, except where an RBN skimmer
  named the mode. A DX SSB station parked below the US phone edge on 40 or 80 m
  (7.085, say) falls in the data window and reads Digital. That is deliberate: the
  free-text mode token in a spot comment is unreliable everywhere else, so the
  number on the dial is trusted instead.
- **Beacons and bulletins are not badged on this board.** Nexus does identify
  NCDXF/IARU beacon slots and W1AW bulletin frequencies, and badges them in the
  Phone and CW cockpits' Band Activity strip — this table shows them as ordinary
  rows, so a click can QSY you to a one-way transmission that will never come back
  to you.
- **One spotter per row.** The other stations that reported the same DX are folded
  into the row behind the scenes and not displayed, and CQ zone isn't shown at all.
- **Two filters are on before you touch anything.** **Heard on my continent** and **Hide worked**
  start on, so a fresh board is already hiding spots nobody on your continent heard and stations
  you logged today. They are not hidden from you — the header count and each chip's own count
  say so — but they are the reason a
  count here can be smaller than a cluster window's.
- **Only modes, bands and the period beside Hide worked are kept across a restart.** The other
  chips, the search and the sort are for this run of the app, and **Heard on my continent** and
  **Hide worked** are back on at the next launch. The Spots panes of the operating screens keep
  the same three, each its own; the Spots box on Connect keeps only the period.
- **A popped-out board forgets its other filters when you close it.** The window's
  search, sort and other chips go with the window; the next one opens on what your Spots
  view shows when you press Pop out.
- **Twenty minutes, and nothing before that.** When you connect, the nodes fill in up to
  the last twenty minutes, as far as their last 50 spots go back; anything older is not
  shown. No history and no export.
- **Not every node can be read.** Nexus reads the answer that DXSpider and CC Cluster nodes
  give. A node that refuses, or answers in another form, costs you nothing but the catching
  up: live spots come in as always, and the connection log says so in one line.
- **Declaring an unassisted entry empties the board.** The switch stops cluster/RBN
  ingestion, drops the FreeDV list's stations as they come in, *and* the read returns nothing, so a spot that arrived a second before
  you flipped it is invisible immediately rather than lingering until the buffer
  drains.

## Related guides

- [Needed — DX that's on the air now](needed-dx.md)
- [Conditions — map + propagation](connect.md)
- [DXpeditions](dxpeditions.md)
- [Settings reference](settings-reference.md)
