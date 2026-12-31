# Needed — DX that's on the air now

The Needed board is the flagship DX-chasing surface: every station on the air
right now, ranked by what it's worth to *your* log. It's the answer to "there are
400 stations on the band — which one should I turn the beam at?" And it's built
so you can trust the answer: every row carries the **evidence** that the path to
that station is real for *you*, not for a superstation two time zones away.

## The tour

![The Needed board with six stations on it: need chips, call, entity with a beam heading, band, frequency, mode, zone, and a WHY column giving the reason and who heard each one.](../img/manual/needed-board.webp)

*The Needed board in Nexus 1.26.1, six opportunities on the air. Read a row left to right: the
**need chip** is what it is worth to your log, the **call** and **entity** are who and where
(with the beam heading from your grid), **band / freq / mode / zone** is where to point the
radio, and **WHY** is the receipts — which receivers heard them, how far away those receivers
are, and how long ago. The header carries the count, a search box, **Filter**, **Pop out** and
the **open at launch** tick. The rows are documentation fixtures, not a target.*

Each row is one opportunity, ranked by value to your log:

- **watch list** (120) — a station on your watch list
  ([Settings ▸ Spots and alerts](settings-reference.md#spots-and-alerts)): by call, prefix, country or
  grid, worked or not. It is on the board whenever it is heard, even when it advances nothing, and
  nothing outranks it,
- **ATNO** (all-time-new-one, 100) — an entity you've never worked,
- **new zone** (70),
- **new state** (60) — a state you still need for WAS,
- **new grid** (55) — a Maidenhead square you have not worked,
- **new band** (50) — an entity you've worked, but never on *this* band,
- **new mode** (30) — an entity you've worked, but never in this **mode** on
  **any** band. Each mode counts on its own: FT8 and FT4 are two modes, while USB
  and LSB both count as SSB. A station heard only as a class (a cluster spot
  placed by its frequency) or in a mode no contact is logged in (a WSPR beacon)
  is judged by its class instead. The row reads "(any band)" because that is the
  whole claim: it is the per-mode DXCC axis, not a band slot. Working the station
  on the band in front of you closes it.
- **confirmation opportunity** (10) — worked on this band, not yet confirmed.

**What your log counts as worked.** Each contact counts as the
[Awards](awards-journey.md) count it: by the DXCC entity and CQ zone its record
carries (from an ADIF import or a LoTW download, LoTW's entity first), else by
its callsign. So a 2015 K1N contact that LoTW confirmed as Navassa Island makes
Navassa worked here too, a contact from Sicily counts for Italy, and a contact
with a deleted entity such as East Germany fills no current entity's slot. A
station on the air has no record, so it is placed by its callsign alone.

**The chips, and what each one says.** The chip is the short form; hover it for the sentence.
The same vocabulary appears on the decode feed in the cockpits, so the two read as one system:

| Chip | Need type | What it means |
|---|---|---|
| **WATCH** | watch list | On your watch list — the same lime tile the Call Roster, the Stations list and Spots put on that station. |
| **NEW ONE** | ATNO | New DXCC entity — an all-time new one. |
| **ZONE** | new zone | New CQ zone on this band (5BWAZ). |
| **STATE** | new state | New US state on this band (5BWAS) — from the station's license address, else a best guess from its grid square, so confirm from the log. |
| **GRID** | new grid | New grid square on this band (VUCC counts per band). |
| **BAND** | new band | A new band-slot for an entity you have worked. |
| **MODE** | new mode | A new mode for an entity you have worked, on any band. |
| **LoTW** | confirmation opportunity | Worked on this band, not yet confirmed. A LoTW match or a paper card closes it; eQSL and QRZ do not count toward awards, so they do not clear it. |

**DXPED**, **POTA** and **SOTA** layer on top as icons and never set the row's color — the
award tier keeps that. A row can carry several, as the **STATE + GRID** row in the picture
does. A separate **💎 ULTRA** pill (or the quieter **RARE** gem) rides in the Need cell for a
grid-square rarity tier: RARE is almost no land, ULTRA is open water — only a rover, a
maritime mobile or a DXpedition can activate it.

Rows dedupe by (call, band, mode-class), so the same DX on 20m CW and 20m FT8 are two
distinct, separately clickable opportunities.

**The phone-source line** under the header is the SSB feed's own health: the node it is
talking to, whether it is live, connected, connecting, idle or down, and how many of its SSB
spots became needs. RBN carries no SSB, so this line is the whole of your phone coverage — if
it says the source is off, phone needs cannot appear at all.

**The evidence line is what makes it trustworthy.** Every row shows *why* it
believes the station is reachable from your QTH:

- *"heard by K9LC (DM79, 26 km) + N9CO (62 km), 4 min ago"* — near receivers on
  PSK Reporter heard them,
- *"decoded by YOUR radio on this band"* — you heard them yourself,
- *"spotted by 2 near skimmers"* — nearby RBN skimmers spotted them.
- *"heard by K9LC (EN52, 26 km)"* on a **RADEV2** row — that station says on the FreeDV list that it
  decoded them. *"on the FreeDV list, sending; nobody reports hearing it"* — their own program says
  that they are sending, and no more than that is known.

Spots age out at 15 minutes, and each row shows its age, so you're never chasing
a station that left twenty minutes ago.

### Every need tag and its priority

Fourteen need tags are recognized. Each carries a fixed numeric priority tier that determines row
sort order and color:

| Need tag | Priority |
|-----------|----------|
| `Wanted` — on your watch list (Settings ▸ Spots and alerts), heard, worked or not | 120 |
| `NewEntity` — ATNO, an all-time new DXCC entity | 100 |
| `NewIota` — new IOTA island group, any band | 80 |
| `NewZone` — new CQ zone (WAZ) | 70 |
| `NewState` — new state (WAS) | 60 |
| `NewGrid` — new Maidenhead square | 55 |
| `NewBand` — new band-slot | 50 |
| `NewMode` — new mode for the entity, any band; each mode counts on its own (FT8 and FT4 apart, USB and LSB both SSB). A station heard in a mode no contact is logged in (a WSPR beacon, VarAC) counts by its class. With **Settings ▸ Spots and alerts ▸ Alerts ▸ Count new modes by class** on, CW, phone and digital are the only three modes, as for DXCC | 30 |
| `NewPark` — a park or summit not yet worked in the activation running now | 20 |
| `Confirm` — confirmation opportunity | 10 |
| `Dxped` — active DXpedition chip | 0 |
| `Pota` — POTA activator chip | 0 |
| `Sota` — SOTA activator chip | 0 |
| `Wwff` — WWFF (World Wide Flora & Fauna) activator chip | 0 |

The chips at 0 do not rank a row on their own; the award tag alongside them does.

`NewIota` fires only when the station's island group is known: a DX-cluster spot whose comment names exactly one reference (`IOTA EU-131`, `OC-146 QSL via …`), or a callbook lookup made this session for exactly that call (never a stroked call such as `W1ABC/P`, whose callbook entry is the licensee's home). A comment naming two different groups names neither. The IOTA award counts each group once, so a group worked on any band clears the need, and one worked but confirmed by neither card nor LoTW raises a Confirm instead. IOTA Ltd's island-group list ships with Nexus by IOTA Ltd's permission, so each group's name shows beside a reference, with IOTA Ltd's credit, from the first launch; while **Settings ▸ Logbook ▸ IOTA island list** is on (the default), Nexus checks iota-world.org for a newer list at most monthly.

DXpedition, POTA, SOTA and WWFF are chips appended to a row that already has an award tier; the chip itself is priority-neutral. The +15 DXpedition bump *can* cross a tier boundary where adjacent tiers sit only 10 points apart — a DXpedition-bumped New band (50 + 15 = 65) outranks a plain New state (60) and a plain New grid (55).

`NewPark` is not one of those chips and is easy to confuse with them. `Pota` and `Sota` say a station is activating; `NewPark` says you have something to gain by working it — the log holds no contact with that reference, from that activator, on today's UTC day. POTA credits a reference once per activator per Zulu day, and the activation export already slices the log on that same boundary, so an activator who returns to a park tomorrow is a fresh opportunity while the one you logged an hour ago is not. A park worked in the activation that is running now keeps only its program chip and drops to priority 0, so it stops competing with real needs without vanishing from the POTA/SOTA filter.

The reference comes from the hunter side of the log (ADIF `SIG_INFO` / `SOTA_REF`), so a contact logged without it is invisible to this and the park keeps reading as needed. Nexus adds it when you pick the activator yourself (HUNT, or Work on the board). It also adds it to an FT8 or FT4 contact however that started, an activator answering your CQ included, when they are spotted at just one park or summit: the spot has to be on the contact's band, in a digital mode, and no more than an hour old when the contact ended. The contact takes the park's state too. Nexus adds none when the spot lists show the station at two references, when a spot says it has gone QRT and none is newer, when the call you worked is the same operator in another country or at sea (KH6/K1ABC or K1ABC/MM for a spot of K1ABC), or with contest mode on. A contact you log some minutes late takes no park from a spot made since. A spot that names other parks only in its comment counts as the one park it is listed under. With **Prompt before logging** on, the popup shows the park and × takes it out before anything is logged or sent; with it off, a message names the park. Where none was added, add it in the Logbook: for a park, under **Park (worked)**. The need then clears. The imported "Hunted Parks.CSV" cannot help here: it carries no dates, so it cannot say which activation a hunt belonged to. It still answers the all-time question behind the hunter panel's NEW PARK badge.

Beyond the chip, every live POTA/SOTA/WWFF activator also generates its own standalone board row when it carries no award tier of its own, floored at priority 20 (above Confirmation, below New mode) while the park is still needed, as long as the activator cache is fresh and the spot is under an hour old.

POTA, SOTA and WWFF chips appear only when the activator-spot cache is no older than 10 minutes (600 seconds). An expired cache suppresses the chip; the underlying award tier row still appears if propagation evidence passes the admission gates.

Secondary tiebreak within the same priority score is alphabetical by callsign.

### The alert that finds you

You do not have to be looking at this board. When a needed station lands in the cluster/RBN
firehose, a banner comes across the top of whatever section you are in, after an earcon has
already played:

![A magenta alert banner: a NEW ONE chip, then VP8XYZ, "South Georgia Island", a bearing of ~145°, "14.074 MHz · Digital · 20m", a Work it button and a ✕.](../img/manual/needed-new-one-alert.webp)

*The alert in Nexus 1.26.1. Chip, call, entity, beam heading from your grid, and where to point
the radio — then **Work it**, which QSYs and sets up the QSO. It fires the moment the spot
lands rather than waiting for the board's own 30-second poll.*

Only a spot that comes in live does this. The spots Nexus asks a cluster node for when it
connects ([Catching up](spots.md#the-tour)) stand on the board as needed, without an alert.

It carries the same need chip vocabulary as the board, and the bearing is there because turning
the antenna is what those seconds get spent on. **It does not time out.** An alert that
vanished while you were turning the rotator would be worse than none, so it stays until you
work it or close it with the ✕.

## Reading an evidence line

The admission rules are deliberately conservative, so a row only appears when the
path is genuinely plausible for you:

- **PSK Reporter evidence must come from receivers near you** — within 1500 km on
  HF, 250 km on VHF (the sporadic-E patch radius).
- **VHF needs require at least two distinct near receivers** *and* a far
  transmitter, so a single superstation can never light up 6 m for you.
- **Cluster spots on VHF need two near spotters.**
- **RADEV2 stations from the FreeDV list follow the cluster spots' rules:** on HF somebody on your
  continent decoded them, or they are on it themselves and sent within the last ten minutes; on VHF
  two near stations decoded them.
- The **"getting out" inference** (your signal is reaching region X) is **disabled on VHF entirely**,
  where Es-patch disjointness makes it invalid.

If a row is on the board, the receipts are on the row. If the evidence looks thin,
it's telling you the truth about a marginal path.

## Core workflows

### Work a spot in one click

1. Click any row. Nexus **QSYs band + mode + exact frequency atomically**, opens
   the matching cockpit, and — for CW/Phone rows — prefills the callsign in the
   log strip. A POTA or SOTA row prefills the park too, without setting a hunt,
   so **Clear** on the log strip leaves nothing behind (see
   [Hunt an activator](contesting-pota.md#hunt-an-activator)).
2. If the DX is running split, Nexus reads it: it **parses pileup split offsets from cluster comments**
   (`UP 2`, `DN 1.5`, `QSX 7.205`) and pre-sets rig split
   so your transmit lands where the DX is listening.

That's the same atomic "work it" path as double-clicking a spot on the
[Conditions map](connect.md) or pressing ▶ Work in a Chase pane.

### Filter the board

![The Needed board header with the Filter button lit and three rows of chips under it: the need types with All lit, the Hide chips, the bands each with a count, Digital, CW and Phone, a VT state chip, My privileges and Heard on my continent.](../img/manual/needed-filters.webp)

*The filter chips in Nexus 1.26.1 with nothing narrowed — **All** lit and the board still at its
full six. The Filter button reads **Filtered** once any chip is set, so a short board always
says what is shortening it.*

Filters persist across restarts. **Filter** opens the chips, in these groups:

- **Need type** — All, Watch list, ATNO, New band, New mode, New zone, New grid, New state,
  New IOTA, New park, Unconfirmed, then the program chips DXped, POTA, SOTA and WWFF. **Watch list** keeps exactly the
  stations on your watch list ([Settings ▸ Spots and alerts](settings-reference.md#spots-and-alerts))
  that are on the air, and follows an edit of the list straight away. **ATNO** and **New grid**
  filter within the bands chosen under [Settings ▸ Spots and alerts ▸ Alerts](settings-reference.md#alerts)
  (New DXCC, New grid, Rare grid 💎): with New grid and Rare grid 💎 at VHF+, the defaults, no HF
  grid is listed however the chips are set. The alert switch beside those menus turns the sound and the pop-up
  on and off and changes nothing on the board.
- **Hide** — Hide POTA, Hide SOTA, Hide WWFF and Hide new parks. The chips before these only
  add rows; a Hide chip takes every row with that tag off the board, whatever else it needs.
- **Band** — 160 m through 2 m, multi-select, each with the number of rows on it now. Selected
  means *show only these*.
- **Mode class** — Digital, CW, Phone. A fourth chip, **RADEV2**, stands beside them while
  [**Show stations from the FreeDV list**](settings-reference.md#where-spots-come-from-and-who-hears-you)
  is on or such a row is on the board. It shows and hides the RADEV2 stations of that list, apart from
  Phone. Older FreeDV modes are in [Spots](spots.md#freedv-stations) only: FreeDV 3.0, the
  current version, has RADEV2 alone. To your awards RADEV2 counts as FreeDV, a phone
  mode, so a country worked with an older FreeDV mode is no new mode here.
- **State** — one chip for each US state present on the board (VT in the picture); click it
  to show only that state's needs. Rhode Island and Delaware come only from the callsign's
  license, because both are smaller than a grid square.
- **My privileges** hides the needs you may not transmit to under your license class.
  **Heard on my continent** is not a switch: it is there to say that the board only lists spots
  heard on your continent, and its tooltip gives the rule.

**Clear** wipes them all. Which chips are offered follows what your station can produce:
CW and Phone rows appear **only when those operating modes are enabled**
([Settings ▸ Nexus itself ▸ Features](settings-reference.md#features)), so a
digital-only operator's board stays clean. This is also why phone/SSB needs can
look sparse: RBN auto-spots only CW and digital, so SSB needs come from the
human DX cluster — see which cluster nodes are working, or list your own, in
[Settings ▸ Spots and alerts](settings-reference.md#where-spots-come-from-and-who-hears-you).

### As a box on Conditions or beside your cockpit

The board can also stand in a [Conditions](connect.md) slot, or in the dashboard rail beside any
operating cockpit: pick **Needed** in a box's picker. It is the same list, with filters of its own,
so a chip in the box leaves this screen's alone, and a click works the station as it does here.
Nothing transmits. Beside a cockpit, a click selects the station in the rail only, never the
station your cockpit is working. On Nexus Remote the box says the list is not available there;
the Needed screen itself is.

### Pop it out to a second monitor

The board tears off into its own OS window. A header checkbox, **"open at launch,"**
controls whether that detached window force-opens on every start —
untick it and it stays where you left it (the setting persists).

![The Needed board in its own window, with its filter row open and its own sort and open-at-launch controls.](../img/manual/needed-detached.webp)

*The detached Needed window in Nexus 1.26.0-beta.7. It carries its own header count, its own
**Filter** drawer and chips, its own column sort and its own **open at launch** tick — none of
them shared with the docked board. The rows are documentation fixtures. The way back is the
window's own close button, which belongs to the operating system and is outside this capture.*

## Honest limits

- **The board only shows what's on the air now** — it's a real-time chase tool,
  not an all-time wanted list. Age-out is 15 minutes.
- **Phone/SSB needs are sparse by design** — RBN carries only CW and digital;
  SSB depends on human cluster spots you configure.
- **VHF is held to a higher evidence bar** (two near receivers, no getting-out
  inference) — this is deliberate, to keep a single superstation from
  fabricating an opening.

## Related guides

- [Spots](spots.md) — the same cluster and RBN traffic as a raw table, with none
  of this scoring applied
- [Conditions — map + propagation](connect.md)
- [DXpeditions](dxpeditions.md)
- [Awards & Journey](awards-journey.md)
- [Operate — FT8/FT4 digital](operate-digital.md)
