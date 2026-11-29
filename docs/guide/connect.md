# Conditions — map + propagation

Conditions is Nexus's situational-awareness surface: one screen that fuses live
spots (PSK Reporter and RBN/DX-cluster) with NOAA space weather, draws them on a
map, and reasons about them with an honest opening detector and a native ITU-R
P.533 propagation engine. It answers three questions all the time — *is the band
open, am I getting out, what do I need* — and lets you double-click anything on
the map to work it.

A design rule runs through the whole section: **evidence or it didn't happen.** A
band is "open" when stations near *you* are demonstrably heard both ways, not
when one big station far away has a good morning. Modelled data is always
labelled "modelled"; the UI never dresses an estimate as a measurement.

Conditions has no radio controls. The bar across the top of the other screens (the
frequency, the band list, TX Off, Tune and Stop TX) is not shown here, so the map
and its panes get the whole height. To stop a transmission while Conditions is on
screen, press **Esc**, or go to any other screen and press **Stop TX** there.
The bar's UTC clock stays: it sits at the end of Conditions' own header in every
layout, with your local time beside it if you turned that on in **Settings ▸
Workspace**. In the dashboard window and on the TV page the bar across the top
carries the big clock instead.

<!-- TODO: capture screenshot — Conditions — the shaded 3-D globe with panes wrapped around it -->

## The tour

### The map

One **map picker** at the top of the map chooses the view:

- **Globe** — a 2-D globe you can spin and zoom (where a new view starts),
- **3D** — the shaded WebGL globe (greyed out on a PC whose graphics can't run
  it, or have no WebGL2; if the globe stops working while it is shown, the map
  says so, and the picker and the rest of Conditions carry on),
- **Flat** — the world map with shaded relief,
- **Beam** — an azimuthal-equidistant beam map with true great-circle headings
  from your QTH.

Each intent preset remembers its own pick. **Layers** sits in the top-left
corner of every view and folds away to a pill, the same way the Propagation card does.

The **Layers** menu toggles what's drawn on top:

- **Greyline** with graded civil / nautical / astronomical twilight,
- **Sun and moon** — the sun where it is overhead, at the centre of the day side, and the moon
  where it is overhead, lit as much as the real one and on the side you see lit from your
  hemisphere (on by default; during an M-class flare the flare layer's animated sun takes the
  sun's place),
- **shaded relief** (bundled offline),
- **band-heat auras**,
- **live spot dots** — grid-placed, age-faded, and colored by what they're worth
  to your log,
- **DXpedition markers** and **range rings**,
- **modelled MUF** and the **NOAA aurora oval**,
- **Satellites (amateur)** — mini icons that *move* in real time (interpolated
  every second), each with a fading trail behind and a dashed projected path
  ahead (~25 min); a chased bird renders larger with its footprint ring,
- **Proton polar cap (PCA)** — violet polar shading that appears **only during a
  real S1+ proton event** (on a quiet sun it honestly draws nothing),
- **CQ zones** — boundary lines and zone numbers (off by default),
- **Grid labels** — field letters that densify to 4-character squares as you zoom
  (off by default).

Everything is interactive: hover for a call / entity / band / age / bearing
tooltip (bearings read like `312°T (316°M)`, magnetic from WMM2025), click for a
detail rail, and **double-click to work** — the same atomic QSY path as the rest
of the app.

Four **intent presets** — Chase DX, POTA/SOTA, Ragchew, 6m/VHF — configure the
whole surface in one tap.

![The Layers menu open beside the 3-D globe: tick boxes for Spots, My decodes, Heard-me arcs, DXpeditions, Band heat, Opening sectors, Flare blackout, Aurora, MUF, Polar cap (PCA), Greyline, Satellites, Tracked pass, Range rings, CQ zones, My coverage, US states, Graticule and City lights — about half of them ticked. The globe behind shows North America under a dense cluster of green and blue spot dots with the greyline drawn across it.](../img/manual/connect-map-layers.webp)

*The Layers menu in Nexus 1.10.3. Which boxes are ticked is one operator's
preference, not a recommendation.*

### The street map

**Street** is an optional fifth choice in the map picker: a street-level map of your area,
downloaded once and kept on your computer, with your Conditions layers drawn on it. Until you
download an area it carries a download badge, and pressing it opens the download sheet:

- **Where** — around your station (from your grid square) or around the map's centre,
- **How big** — a square 50, 100, **200** or 400 km across,
- **Detail** — **All streets** or Main roads.

The sheet shows the exact size before anything downloads, your free disk space (a download needs
twice its size free) and the map data's licence. A download carries on while you use Nexus, shows
its percent on the Street choice, and resumes after a restart or a dropped connection.

On the street map, drag and the mouse wheel move the map, a double-click on a spot or park works
it as anywhere else, and a double-click elsewhere zooms in. From about city zoom, a station or spot
known only by its grid square is drawn as that square's outline, not a pin (parks and APRS stations
with their own coordinates stay pins), and grid labels run down to 6- and 8-character squares. The
world-scale layers (MUF, aurora, flare, PCA, band heat) are greyed in **Layers** there: they show no
street-level detail. Street needs WebGL2; where a Street pick cannot draw (no area downloaded, or
graphics without WebGL2) the map shows Flat and says why.

**Settings ▸ Appearance ▸ Map & globe ▸ Street maps** lists each area you have (size, detail and the
date of its map data), checks for newer map data only when you press **Check for updates**, and
removes an area, saying how much space that frees.

Street maps live outside your data folder, and uninstalling Nexus leaves them. To remove them by
hand, close Nexus and delete:

- Windows: `%LOCALAPPDATA%\Nexus\maps`
- macOS: `~/Library/Application Support/Nexus/maps`. Nexus's other local files on a Mac (its
  diagnostics log, `ALL.TXT` and the SSTV gallery) are in a second folder, `~/.local/share/Nexus`;
  delete that too to remove everything Nexus keeps on the computer.
- Linux: `~/.local/share/Nexus/maps`

Map data © OpenStreetMap contributors, under the Open Database Licence (ODbL).

### The pane grid

Around the globe is an **assignable pane grid** — seven slots
(left ×2, right ×2, bottom ×3). Each pane frame has a picker in its corner: click
it and choose what that slot shows. Every pane renders in full; the one-line
plain-language version of a pane is what you see while it is waiting on data,
offline, or has nothing to report, not a density setting. (There was a
**Basic / Expert** switch that chose between the two by hand; it was removed on
2026-07-26 and there is no such control now.)

You don't have to keep all seven. Each pane has a **✕** on its header to close it,
and the **Panels** menu in the Conditions header lists what's closed so you can bring
it back, with **Undo** and **Reset layout**. When a pane closes, its neighbour
takes the space; close both panes on a side and the map takes the width. Drag the
edge of a side column to make it wider or narrower (200–720 px; the map never goes
below 280 px), or drag between its two panes. Both handles also work from the
keyboard, and a double-click puts the default back. What you close and how wide
you make things is remembered per window, and a saved width is trimmed to fit a
smaller screen. **Reset layout** puts every pane back open at the usual widths, the
**Standard** layout, including which pane sits in each slot.

**A pane's own menu.** Each pane's header has a **⋯** button beside the ✕ (the
picker next to it is a little narrower to make room, and in the narrowest columns a
long pane title can end in "…"). Its
**A+ Larger text** and **A− Smaller text** make that pane's words bigger or smaller,
from 80% to 160% of your Text size (Settings ▸ Appearance ▸ Workspace), 10% a
press; the menu stays open and shows the size, so you can press again. Only the
words change: the pane keeps its place and size, its header stays as it was, and a
pane whose text no longer fits scrolls. Each pane keeps its own size in each
window. A layout from the Panels menu keeps the sizes; **Reset layout** puts every
pane back at 100%. The same menu has **? … in the manual**, which opens this
manual in your browser at the part about that pane; a pane this manual does not
describe yet has no link.

**Tabs.** A slot can hold more than one pane. **⋯ ▸ Add a tab** lists the panes it
can take; pick one and it joins the slot, shown, and the slot's title becomes a row
of tabs (in a narrow column, a row of its own under the picker, ⋯ and ✕). Click a
tab to switch, or use ← →, Home and End on it. The picker changes
the pane on the tab that is showing, and **⋯ ▸ Remove … from this slot** takes it
out. A pane is only ever in one slot: adding one from another slot moves it, and a
slot's only pane is not offered, since that slot would be empty. Each slot reopens
on the tab it was showing. A layout from the Panels menu, or **Reset layout**, puts
one pane back in each slot; **Undo** brings the tabs back.

In the dashboard window and on the TV page, a slot with tabs can also show them in
turn: **⋯ ▸ Rotate the tabs** and pick 10 s, 15 s, 30 s, 1 min or 2 min. It is off
until you pick one. It waits while the mouse is over the slot, while you are in it
with the keyboard and while its menu is open, and starts the interval again after.
The main window's Conditions never rotates, so what you are looking at while you
operate never changes by itself.

**Layouts.** The **Layout** button in the Conditions header, beside **⊞ Panels**, opens
five ready-made arrangements of the same panes (the Panels menu shows the same
choices at its top), and names the layout on screen: **Standard** (every pane open, as
Conditions opened before Frame + bar became the default), one of the five, **Your earlier
layout** (below), or **Custom** once you have moved or resized anything yourself.
**Standard** is the first choice in the list, so going back to it is one tap, and **Undo**
takes that tap back like any other. Unlike **Reset layout**, it keeps your panes' text sizes.

| Layout | Left column | Right column | Bottom row | Column width |
|---|---|---|---|---|
| Map first | Best band, Band Advisor | Chase, Space Wx | closed | the narrowest, 200 px |
| List first | Chase, Chase Feed | Getting Out, Openings | closed | wide, 560 px |
| Dashboard | Space Wx, Band Advisor | Chase, Getting Out | Openings, Band Outlook, Greyline | 400 px |
| Frame | Band Advisor, Space Wx | Getting Out, Chase | closed, so the map runs the full height (and Satellites turns on) | 400 px |
| Frame + bar (default) | Bands for you, Openings | Chase, Getting Out | closed, so the map runs the full height | 400 px |

A layout applies only when you pick it, and nothing snaps back afterwards: change a
pane or a width and the menu reads Custom. Over an arrangement of your own the menu
says that a pick replaces it, and **Undo** puts it back, widths included. The panes a
layout closes stay in their slots, so ticking one in the menu brings back what the
layout parked there. On a smaller window the columns narrow to fit (the map keeps
its 280 px minimum). With a large zoom on a smaller screen every pane keeps its title
bar, with its picker and ✕, in view, and when even that does not fit, Conditions scrolls.
A layout never changes the map's own settings: the Globe, 3D,
Flat or Beam pick, the layers and the colouring stay as you left them for each intent.
The one exception is **Frame**, which also turns on **Satellites** on the map and the 3-D
globe. It never turns a layer off, if you untick Satellites afterwards it stays off, and
**Undo** turns it back off with the rest of the layout.

**Frame + bar (default)** is how Conditions opens. It puts the dashboard window's bar
across the top of Conditions: your
callsign and grid, a big UTC clock beside your local time, and the day's SFI, Kp,
sunspot number, A, X-ray and solar-wind speed. Its four boxes keep the others one
click away as tabs: Band Advisor, Bands by region, Activity Matrix and Best band
behind Bands for you; Sporadic-E, Openings Log, Insights, 24h Band×Hour and Paths to
the regions behind Openings; Chase Feed, Selection, Path over the day, Contests and
Satellite Passes behind Chase; Space Wx,
Kp outlook, Measured MUF, NCDXF Beacons and Greyline behind Getting Out. The closed
bottom row keeps Band Outlook and the Clock, Rotor and Amplifier, and Band Scope.
Clicking a tab is not a change of layout. The bar stays while you change things
yourself; another layout, **Undo** or **Reset layout** takes it away. The map is left
as you had it, its Propagation card included.

**The switch to Frame + bar, once.** After the update Conditions opens in Frame + bar
once, in the main window, the dashboard window and on the TV page, whatever layout it
had. If you had arranged it yourself, your arrangement is kept: **Layout ▸ Your earlier
layout** brings it back exactly, with its boxes, tabs, widths and splits, in one tap, and
it stays in the list. If you were on Standard or one of the five layouts, pick it again.
The switch happens once and never again, even after a reinstall or a restore from a
backup. A dashboard window you never arranged follows the main window, as it always
has. The TV page opens in its own Frame + bar, without the boxes it can never fill
there: Space Wx and the Kp outlook take Chase's place, and the closed row keeps Band
Outlook, Satellite Passes and the Clock.

**Conditions in its own window.** **⧉ Pop out** in the Conditions header opens Conditions as a
dashboard window for a second monitor or a screen of its own. It opens at 1600 × 1000,
or your whole screen if that is smaller, with the full layout, and a bar across the top
shows your callsign and grid, a big UTC clock beside your local time, and the day's SFI,
Kp, sunspot number, A, X-ray and solar-wind speed (a dash for each when there is no live
data, and a note when the numbers are old). In a storm Kp, X-ray and the solar wind turn
amber when the Space Wx box's gauges reach their warning level (in the light theme the
number stays dark, underlined in amber). The sunspot number is NOAA's daily count,
shown with the day it is from, as in the Space Wx box. Close it and it comes back on the
same monitor, in the same place and at the same size; if that monitor is gone it opens
in the middle of your main screen, sized to fit. The window keeps its own layout, so a
layout picked there leaves the main window's Conditions as it was. On Windows the bar also
has a **Stay behind** button: pressed, the window stays behind your other windows even
when you click on it, so it can fill a screen behind Nexus without covering the cockpit.
A click on it still moves the keyboard to it: until you click back into Nexus the keyboard
is the dashboard's, so Esc stops nothing then. The Stop TX button always works (with
Conditions in the main window there is none: click back into Nexus and press Esc).

**Beside a cockpit: the dashboard rail.** The same boxes can stand in a column at the right of
an operating cockpit (Operate, Phone, CW, RTTY, PSK, SSTV, APRS and JS8), so the time, the bands
and who hears you stay in view while you operate. It is off until you turn it on: tick
**Dashboard rail** in the cockpit's **⊞ Panels** menu, or press **Dashboard** at the right end
of the Now-Bar. Each cockpit remembers its own choice, and its own boxes: the rail beside FT can
show different boxes from the rail beside Phone. The rail opens with the **Clock**, **Bands for
you**, **Space Wx** and **Getting Out** (after an update, each cockpit's rail starts as the rail you
had); each box has the same picker as a Conditions slot, so any pane can take its place, its **✕**
closes it, and the **⊞ Panels** menu in the rail's head brings a closed box back or resets that
cockpit's rail. A box's **⋯** sets its own text size
there as on Conditions (tabs stay Conditions'), and the rail's Reset puts every box back at 100%.
Drag the rail's left edge to make it wider or narrower (200–720 px), or the line between two
boxes to share the height between them; both also work from the keyboard, and a double-click
puts the default back. The rail shows only
on a large window, about 1600 px wide at your zoom (a 1366×768 laptop at its usual 85 %
qualifies), and the cockpit beside it is never narrower than it is on a 1024×768 screen, so a
saved width is trimmed to fit. On a smaller window, beside FT, Phone, CW and JS8, the rail's boxes
stand at the foot of the cockpit's columns instead (FT's side rail, the first column in the others),
where their picker still changes them, and they go back into the rail when the window is wide
enough; beside RTTY, PSK, SSTV and APRS the rail stays hidden there. The ⊞ Panels entry keeps your
choice and says which. The rail has no transmit control, and clicking a station in it
selects that station in the rail only, never the station your cockpit is working. A **Spots**,
**Needed** or **POTA / SOTA** box works a station there as it does on Conditions: a click on a spot
or a need, or on **HUNT**, moves the radio to the station and opens its screen. Nothing transmits. The rail reads the
same live data Conditions does, and within a window the two share each request, so nothing is
fetched twice.

**Inside a cockpit: boxes.** In Phone, CW and JS8 the same panes can also stand among the cockpit's
own, in up to six boxes: ⊞ Panels ▸ **Arrange** ▸ **+ Add a box** at the foot of a column (and of
Phone's left side). A box has the same picker, and a pane shows once on a screen, the dashboard rail
beside the cockpit included: choosing one that is already showing moves it, and the place it left
takes what you had there. While the rail shows a pane, a box that holds it shows another until the
rail lets it go. Like the rail, a box selects a station in the boxes only and has no
transmit control. See [Phone](phone.md) for the details.

The panes you can assign:

| Pane | Shows |
|---|---|
| Best band | the propagation headline (which band is best now) + any warning banners |
| Band Advisor | every HF band ranked best-first, with plain reasoning |
| Bands for you | each band as a tile saying Open, Marginal or Closed for you now, with a dot when the band is being heard, ★ on the best band and a ring on your radio's band; click a tile to show that band on the map |
| Selection | detail on the station/spot you clicked, with a ▶ Work button |
| Band Outlook | modelled workable bands to DX (or the path to a selected call) |
| Openings | detected band openings around you |
| Openings Log | every band opening Nexus has detected (6 m and 2 m tropo, sporadic-E, aurora), with its band, kind, start, length, longest path and the most stations heard, kept from one session to the next |
| Space Wx | solar/geomagnetic gauges (the solar-wind speed among them), 30-day solar flux and sunspot-number lines from NOAA's daily indices, and the NOAA scales annunciator |
| Kp outlook | NOAA's three-day planetary-K forecast as bars, the measured hours solid and the forecast hollow, with when a storm is expected to start or settle |
| Path over the day | the selected station's path through the 24 UTC hours: per band, how well the model expects the short and long path to work and which way round it favours, the MUF ceiling, the grey line and the Kp ribbon; click an hour to move the 2-D map to it |
| Paths to the regions | the same strip for ten DX regions, each on its best band (▸ for every band), the regions you need or have worked most first |
| Best times | type a call (or a grid square) and see whether you can work it now and on which band, then the next good windows over the coming day, the days this week a Kp forecast reaches the path, and a band × hour chart. It says what the answer rests on: the station's grid and where Nexus got it, or only its country's centre |
| Reach by band | where your signal lands on each band right now, and the skip zone it passes over: one bar per band, starting where that band's first hop comes down, with a sentence naming the close-in band. Every bar ends where one hop does, which is the same on every band and is not where the band stops (a second hop goes on). The same rings are the map's **Reach from here** layer. It is modelled from the nearest ionosondes' own readings and covers the first hop only: no second hop, no E layer and no absorption, so a band the band advice calls closed is shown closed |
| Rate | while a contest runs: whether your rate is holding, falling or climbing (your last ten contacts against the last 60 minutes), the contest strip's own score line, the scoreboard's rate figures, and a bar for each ten minutes of the last two hours. It reads the contest log and counts nothing itself |
| Available now | while a contest runs: what the spots would add, band by band (the stations you have not worked and the multipliers they would give you), with the richest band marked and the stations that would add a multiplier listed. Dupes and multipliers are judged by the contest's own rules, exactly as the Spots board's DUPE and MULT tags are; a multiplier only your call history predicts is tagged MULT? and not counted |
| Pass time line | every satellite pass of the next eight hours as a bar on one line of time: where a bar stands is when the bird is up, its length is the pass's length, and it is drawn stronger the higher the bird gets, with what the bird is worked with beside it. The next pass is said first. It shows the same birds as Satellite Passes (your ★ birds while the ★ filter is on); you arm and track a pass in Satellites |
| Next pass | the next satellite pass over your grid, the first row of the pass time line: a countdown to its rise (to its set while it is up), how high it gets and when, where it rises and sets, and its track across the sky on a small plot (north up, the horizon at the rim). Geometry only: it says nothing about whether the bird's transponder is on |
| Coming up | what the band model expects to change over the next 12 hours: each band's next opening or closing with its UTC hour, soonest first, and the next change in a sentence. It is a forecast, read off the same band-by-hour model as the 24h Band×Hour chart (toward the long-haul DX directions); nothing on it was heard on the air |
| Band ladder | 10 m, 6 m, 2 m and 70 cm against the five ways a VHF band opens (sporadic-E, F2/TEP, tropo, aurora, meteor scatter). A cell reading "open" with a direction and a count is an opening heard on the air; the others say what they rest on (the Es season, the band model's word, the measured Kp, a meteor shower at its yearly peak) or "no data". Nexus has no tropo forecast, so tropo reads "no data" unless an opening is heard |
| Frequencies with Doppler | for the next pass, where to listen and where to transmit at its rise, its closest approach and its set, for each live transmitter the bird lists (a linear transponder at the centre of its passband; a simplex channel parked on its published frequency), with how far the downlink moves across the pass said first. The frequencies are the published ones shifted by the pass's range rate. It plans only: the tracker in Satellites corrects the radio through the pass |
| Heard near you | the stations that receivers close to your grid are copying right now, freshest first: the call, its band, mode and frequency, the nearest receiver that has it and how far that receiver is from you, how many near receivers have it, and the best report. Near is a distance from your grid, never a continent: 500 km (311 mi) on HF and 400 km (250 mi) on 6 m and up. It is a measurement, from the skimmers and monitoring stations whose place is known; your own decodes are not listed. A call selects that station |
| Getting Out | who is hearing you right now: a compass, and every station that heard you in the last half hour, with its direction and distance, band, SNR and how long ago |
| Bands by region | the best band to reach each region |
| Activity Matrix | a region × band grid of live activity |
| NCDXF Beacons | the NCDXF beacon schedule, with heard badges |
| Insights | notable propagation events, narrated |
| Chase | the "work THIS now" pane — needs fused with band openness |
| Chase Feed | the ranked chase board (need × openness × rarity × ends-soon) |
| Greyline | your next greyline window |
| 24h Band×Hour | a band × hour likelihood heatmap |
| Sporadic-E | live VHF Es openings when present |
| Measured MUF | real ionosonde MUF measurements |
| Satellite Passes | next amateur-satellite passes over your grid |
| Rotor | rotator control + compass, and the elevation on an az/el rotator (appears once a rotctld is configured) |
| Contests | upcoming HF and VHF contests from the WA7BNM calendar, grouped as on now, soon, this week and later |
| Band Scope | a live spectrum of your radio's passband, band noise and signals at a glance; flat while the radio's audio is not reaching Nexus |
| Amplifier | your linear's own readings (appears once an amplifier is configured) |
| Clock | UTC and local time in large digits, the date, and today's sunrise and sunset at your grid |
| Award progress | your standing toward DXCC, the DXCC Challenge, 5-Band DXCC, WAZ and WAS: confirmed out of each award's goal, with what you have worked; the [Awards](awards-journey.md) screen has the lists |
| Spots | the [Spots](spots.md) screen's list of every spot on the air, with its search and filters; a click works the station exactly as it does there |
| POTA / SOTA | the [POTA/SOTA](contesting-pota.md) hunter's list, with its tabs, Hide worked today, Refresh and **HUNT**; its band, mode and sort choices open on its Filter button |
| Needed | the [Needed](needed-dx.md) board's list of the stations you still need that are on the air now, with its filters; a click works the station exactly as it does there |
| Operators | while a contest runs, who is at the key and each operator's contacts, points and last-hour rate ([Statistics per operator](contesting-pota.md#statistics-per-operator)); with none, it says so |
| Activation | while you activate a park or summit, each park's count today, park to park, the time on the park and to 0000Z, the rate and the activation's contacts ([The Activation pane](contesting-pota.md#the-activation-pane)); with none, it says so |

The **Spots**, **Needed** and **POTA / SOTA** boxes are those screens' own lists, so a click on a
spot, a need or **HUNT** does what it does there, and nothing transmits. In Conditions' own window
(**⧉ Pop out**) they work the same way, through that window's own Needed and POTA/SOTA boards, and
the main window follows to the screen the station needs. Each box keeps its own filters, apart from
the screen's. In a narrow box the Spots list shows the call, the frequency and the mode, adds the
age, the country and the comment as the box widens, and shows every column from about 640 px;
the list scrolls inside the box. The Needed list keeps all its columns and, in a box narrower than
they are (about 315 px), scrolls sideways inside the box. The wall display (the TV page) shows no
spot or need list, and each box says so there; so does the Needed box on Nexus Remote. However
many POTA / SOTA lists a window shows, it fetches them once a minute between them.

The default layout puts the conditions reference on the left, the flagship
**Chase** pane and Band Outlook on the right, and a live "now" ticker (Openings,
Space Wx, Getting Out) across the bottom.

### The Amplifier pane

If you run a linear — an **SPE Expert** (1.3K-FA / 1.5K-FA / 2K-FA) or an **Elecraft
KPA500/KPA1500** — put it on its own serial port, set it under
[Settings ▸ Radio ▸ Amplifier](settings-reference.md#radio), and assign this pane to a
slot. It shows power out, SWR at the antenna and before the tuner, supply volts and
current, PA temperature, and the amplifier's own alarms and warnings. Power out and SWR are
its large readings: like the Clock's digits, they grow with the width of the box.

![The Amplifier pane showing link state, power out, SWR before and after the tuner, PA temperature, volts and current.](../img/manual/connect-amplifier-pane.webp)

*The Amplifier pane in Nexus 1.10.3, before it had its Operate/Standby button. Every reading in
it is **telemetry the amplifier reported**. The band ladder rides in the cockpit's own amplifier
strip, where you are transmitting. The temperature prints with a degree sign and no scale letter
because the SPE protocol does not state the unit. No amplifier was connected for this capture;
the readings are a documentation fixture.*

**Operate/Standby, big and coloured.** Under the link line the pane has one control: a large
button that is **red, "OPERATE · Active"** with a lamp symbol while the amplifier is in Operate,
and **green, "STANDBY · Not active"** with a pause symbol while it is in Standby, so the words and
the shape say it as well as the colour. It shows what the amplifier last reported, never what you
just clicked: a click sends one Operate/Standby press (the protocol has only a toggle), and the
button changes when the amplifier reports the new state, usually within a second or two. From the
click until then the button is held and says **Sent — waiting for the amplifier**, so a second
click cannot switch it straight back; if no change is reported within five seconds it frees up
again. It is
locked, with a dashed edge, while you are transmitting (whichever of the radio or the amplifier
says so) and while the amplifier is not answering or has not said which state it is in, when it
shows **—**. **Not sent** under the button means Nexus could not send the press at all (for
example, a Remote screen that does not hold the station).

**A press Nexus cannot make safely is dropped without a message**, and the button simply stays as
it was. Nexus drops one whenever it cannot be sure the radio is not transmitting: something is
keyed, or the amplifier shows output power. **An Elecraft KPA500 or KPA1500 does not report
transmitting itself**, so for an Elecraft Nexus also needs a fresh reading of the radio's PTT over
CAT: without a CAT connection to your radio (or with no PTT reading in the last second), **every**
press is dropped — the button says "Sent — waiting for the amplifier" and frees up five seconds
later having done nothing. The same holds for the strip in the cockpit header. A press is also
dropped when the amplifier answering is not the model set in Settings. **Standby is not a stop**: the radio keeps transmitting and its drive passes straight
through, and the button's tooltip says so.

It has to be **its own port**. A serial port can only be opened once, so an amplifier
typed onto the CAT port does not give you a silent amplifier — it gives you a radio
that will not connect. Nexus checks for that and warns, naming the radio and the port.

Two things it deliberately does not do. **Readings clear the moment a poll goes
unanswered**, rather than holding the last value: a stale wattage beside a dead link is
a fabricated number, and an em dash is not. And an **alarm code this build has never
seen still shows as a fault** rather than going quiet — the failure direction in front
of a kilowatt has to be toward telling you.

The SPE temperature carries no °C or °F letter, because the protocol does not say which
it is; the amplifier reports whatever its own front panel is set to. The Elecraft does
carry one, because Elecraft documents it.

**And you can drive it from wherever you are operating.** With an amplifier configured,
every cockpit header — Phone, CW, Operate, RTTY, PSK and SSTV — carries a compact strip:
**Standby/Operate**, band **◀ ▶**, and power out. Nothing is added for the stations that
have no amplifier; the strip simply is not there.

Operate reads from the amplifier itself rather than from your click, so the button shows
where the amplifier actually is even when you press its front-panel key instead. Both
controls are **refused while you are transmitting**: changing band on a keyed amplifier
can damage it, and dropping to standby mid-over does not stop anything — the exciter
keeps keying and the drive passes straight through. For the same reason, standby is not
a way to stop a transmission and the strip is not a stop control.

**Nexus will never switch your amplifier off.** That command is not merely unused; it
does not exist in the code, so no future change can reach it by accident.

**Following the radio's band is optional and off by default.** Turn it on under
[Settings ▸ Radio ▸ Amplifier](settings-reference.md#radio) and the amplifier steps to
whatever band you tune to. It steps one band at a time and reads where the amplifier
actually is after each step, so a step it ignored — or one you undid at the front panel
— is seen and re-issued rather than assumed. On a band your amplifier does not have it
does nothing rather than picking the nearest, and it never moves anything while you are
transmitting.

⚠️ **Most SPE stations should leave it off.** An SPE is normally wired to follow the
radio through its own band-data cable, in hardware. Where that cable is fitted this
setting is a second thing steering one band — redundant at best, and at worst two
controllers disagreeing about where the amplifier should be.

## Core workflows

### Assign a pane to a slot

![A pane picker open: the closed control reads "24h Band×Hour", and the list below is grouped — Panels (Conditions, Band Advisor, Selection, Band Outlook, Openings, Openings Log, Space Wx, Getting Out), B2 (Kp outlook, Best Band → Region, Activity Matrix, NCDXF Beacons, Insights, Chase) and B3 (Greyline, 24h Band×Hour highlighted as the current choice, Sporadic-E).](../img/manual/connect-pane-picker.webp)

*A pane picker open in Nexus 1.10.3, when its headings were Panels, B2 and B3.
They now say what the boxes under them are for: **Bands**, **Space weather**,
**Activity** and **Station**, in the picker and in **⋯ ▸ Add a tab** alike. Any
pane in any group can go in any slot.*

1. Click the picker in any pane frame's corner.
2. Choose a pane from the list. If that pane already lives in another slot, the
   two **swap** — nothing ever vanishes from the grid.
3. Your layout persists across sessions — the grid comes back as you left it.

### Read an opening

The **opening detector** compares a 10-minute window against a 2-hour robust
baseline (median + MAD z-scores), anchored to your station, and requires
**reciprocal paths (heard both ways)** before it declares — with anti-flap
hysteresis and mode-specific dwell times. When it fires, a rule-ordered
classifier labels the mechanism — **sporadic-E, F2/TEP, aurora** (with skip-hole
disambiguation), or **tropo** — and the right rail shows the band, direction
octant, distance, and the participating stations.

### Chase what's workable now

The **Chase** and **Chase Feed** panes fuse the [Needed board](needed-dx.md) with
band openness and timing: they surface the stations that are both *needed* and
*heard*, scored by need × openness × rarity × time-remaining. Each row has a
why-line and a ▶ **Work** button that QSYs and opens the right cockpit. Chase
leads with the top few; Chase Feed is the full ranked table.

### Track propagation to a specific call

Click a station on the map (or in a pane) and the **Selection** and **Band
Outlook** panes switch to *that call*: the modelled path, its MUF ceiling, and
per-band workability. With the P.533 engine, the default, you also get per-mode
FT8/FT4/CW/SSB "workable now" chips.

![The Band Outlook pane retitled Path to G4XYZ, listing per-band workability, windows and per-mode chips.](../img/manual/connect-path-prediction.webp)

*Band Outlook in Nexus 1.10.3 with a call selected. The heading becomes **Path to G4XYZ** and
the engine names itself on the right (**P.533**) — everything in this pane is *modelled*,
including the FT8/CW/SSB chips. The *observed* half is a different pane: **Getting Out** lists
the stations that actually reported hearing you. Both are documentation fixtures here — no path
was solved for a real contact, and nobody reported this station.*

### Find the best times to work a call

The **Best times** box answers one question: when, and on which band, can I work this station?
Type a call (or a grid square) and press **Best times**. You can also right-click a call (or press
the Menu key, or Shift+F10, on it) and choose **Best times** at the top of the menu. The same menu
opens everywhere a call is listed: the Call Roster, Band Activity, Spots, Needed, Chase and the
chase feed, POTA/SOTA, DXpeditions, the Logbook (also in a row's ⋯ menu), a band map's spot labels,
the map's selected station, a roster card and a JS8 station row. On the band map, a right-click on
the track between labels still marks a frequency. The station card has a **Best times** button too.
The item opens a small card beside the call and does nothing else: it does not select, tune or call
the station. JS8's Band Activity rows (an offset and its text, with no call of their own) and the
heartbeat button (a transmit control) have no such menu.

The answer starts with now: "Now: try 20m", how good the band is and until about which hour (UTC,
on the hour, because the model works in hours), and a second band if one is also open. If nothing
is open you get "a long shot" or "Not now". Under that come the next good windows over the coming
day, with the time in UTC and in your own time, then the week. The model is a monthly median, so
every day this week has the same hours. The only thing that changes from day to day is the Kp
forecast, so you get a warning only for a day whose forecast Kp reaches this path's auroral zone.
Past the end of the forecast, Nexus says nothing about the weather.

Every answer says what it rests on:

- **Where the station is.** It uses the same place the rotator would point at: the grid on your
  log form, a grid they sent on the air, the callbook's answer, or your last contact with them. If
  Nexus knows only their country, it says "centre of … Rough." and asks the callbook once, after
  you asked for the answer, never when you just hover. If a station is in your own country and
  only the country is known, it gives no answer, because the centre of your own country says
  nothing about where they are. For a ship or aircraft mobile it asks for their grid. You can
  always type a grid for the call. For a portable call (EA8/DL1ABC) the callbook often answers
  with the home call's record. If that address is in another country, Nexus leaves it out and
  uses the country centre, marked Rough. If it is in the same country, Nexus uses it, and the
  answer says it is the home call's address and they may be elsewhere.
  Under 300 km there is no answer: that close, the model calls nearly every band open all day.
- **The model and your station.** It follows your prediction engine (P.533 by default), its month,
  the mode you picked (FT8, FT4, CW or SSB, starting from your radio's mode), and the power and
  antenna gain it assumed.

During a flare or a proton event, a band estimated to lose 10 dB or more right now is left out of
"Now", every such band, and the answer names the one it would have been. If every band is hit that
hard, it says "Not now". The chart and the later windows are not changed.

It never gives a percentage, and it never promises that the station is on the air. One line says
when the Spots board last saw them. That line comes from spots Nexus already has and changes no
ranking. Bands your licence does not let you transmit on in that mode are left out of the answer
and dimmed in the chart. VHF and up are not predicted.

In a wide box the band-by-hour chart sits beside the answer, and in a narrow one it goes below.
The card's **See full day** opens Conditions in its own window with this call, so your operating
screen and its Stop TX stay where they are. If you have removed the box from that window's layout,
See full day puts it back. Existing layouts get the box once, as the last tab of the right
column's top slot, and still read as the layout they were. If you remove it, it stays removed.
Nothing in the box or the card transmits.

### Choose the prediction engine

In [Settings ▸ Services](settings-reference.md#integrations--feeds),
**Prediction engine** selects **ITU-R P.533 (full physics, default)** or
**Modelled (fast heuristic)**. P.533 is the real circuit-reliability method (validated
against the ITU reference, ~0.1 s per prediction, and it uses your station power
and antenna gain). **Live spots always win over any model.** If P.533 cannot run,
the pane shows the heuristic's answer and says "modelled: P.533 could not run" where
the engine's name goes. A station on the heuristic moves to P.533 once when it
updates to the version that made it the default; set it back here and it stays.

## The Now-Bar

The persistent **Now-Bar** carries the Conditions intelligence into every section of
the app: is the band open, am I getting out, what do I need — with feed-health
pills that distinguish "connected but quiet" from "down," so a silent band never
looks like a dead feed.
Beside an operating cockpit on a large window, its last button, **Dashboard**, shows or
hides the dashboard rail (above).

## Honest limits

- **The per-path 24-hour outlook is a model.** P.533, the default, is a monthly
  median. In a geomagnetic storm Nexus lowers its hours with the heuristic's own
  storm penalty: the current hour from today's Kp, later hours from SWPC's Kp
  forecast, and an hour with no forecast is left as P.533 gave it. The pane says
  "Adjusted for a geomagnetic storm" when it has done so from Kp 5, and "Adjusted
  for unsettled geomagnetic conditions" at Kp 3 or 4.
- **The power P.533 assumes is shown under the answer:** your Station power
  setting; else the power your radio measured on your last transmission (with an
  amplifier set up, the amplifier's output); else 100 W, said as such.
- **The Band Advisor and the DXpedition cards' "work now" status still use the
  physics-lite heuristic** for a band nobody has been heard on; the Band Advisor
  says so in its caption.
- **Band Outlook's words under P.533 follow the modes a band carries** at its best
  hour: Excellent when SSB is usable on three days in four, Good for CW, Fair when
  FT8 is usable on half the days, Marginal at one day in ten. The outlook to DX
  reads the word a band reaches toward at least half the directions. Both are *models*; live spots
  override both.
- **VOACAP is not integrated.**
- **PSK Reporter's MQTT band topics carry no SNR**, so SNR-derived features
  degrade gracefully where the data isn't present.
- **The "getting out" inference is disabled on VHF**, where sporadic-E patch
  disjointness makes a region-reach claim invalid.

## Related guides

- [Needed — DX that's on the air now](needed-dx.md)
- [Spots](spots.md) — the same cluster/RBN traffic as a table, unranked
- [APRS](aprs.md) — the other map in the app, plotting the packet stations your
  own receiver decodes
- [Satellites](satellites.md)
- [DXpeditions](dxpeditions.md)
- [Settings reference](settings-reference.md)
