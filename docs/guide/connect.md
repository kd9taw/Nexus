# Conditions — map + propagation

Conditions is where you look before you pick a band: one screen that puts live spots (PSK
Reporter and RBN/DX-cluster) and NOAA space weather on a map, and reasons about them with an
opening detector and a native ITU-R P.533 propagation engine. It answers three questions all the
time (is the band open, am I getting out, what do I need) and lets you double-click anything on the
map to work it.

Conditions is a set of **boards**. Each board is for one job (chasing DX, hunting parks, running
a contest, waiting for a satellite pass) and shows the map and the boxes that job needs.

One rule runs through the whole section: **evidence or it didn't happen.** A band is "open" when
stations near *you* are demonstrably heard both ways, not when one big station far away has a good
morning. A box that gives an answer says beside it whether the answer was **measured** or
**modeled**.

Nothing on Conditions transmits, and it has no transmit controls: no transmit strip and no Stop TX
button. A double-click on the map, a box's **▶ Work** and **HUNT** move the radio and open an
operating screen; they key nothing.
**To stop a transmission while Conditions is on screen, press Esc.**

![The Conditions screen on its DX chase board: the board bar, the beam map in the middle, and boxes for activity, paths, space weather, reach, who hears you and best times around it.](../img/manual/connect-screen.webp)
*Conditions on the DX chase board in Nexus 1.26.0-beta.7, in a 1920 × 1080 window. Everything on it
is a documentation fixture: the callsigns are placeholders and the day was made up.*

## Before you start

- Set your grid square in [Settings ▸ You](settings-reference.md#you). The beam map, the
  reach of the bands and every distance are measured from it; without it the map asks for it.
- Conditions needs the internet for spots and space weather. Without it the boxes say that they
  have no live data. They never show made-up numbers.

## The tour

### The board bar

The bar at the top of Conditions holds, from the left:

- **The boards.** On a wide bar the words **I'm here to** stand in front of them: **DX chase**,
  **POTA/SOTA**, **Contest**, **Satellites**, **Band watch**, **Propagation**, and
  **More boards**, which holds **6m/VHF** and **Rove/portable**. If you had arranged Conditions yourself
  before it had boards, your arrangement is kept as one more board, **Your layout**.
- **The map's controls**: the view (**Globe**, **3D**, **Flat**, **Beam**, and **Street** on the
  desktop), the map style (**Auto**, **Atlas**, **Dusk**, **Night**), **Layers** with a count of
  the layers that are on, and the board's pinned layers as chips. See [The map](#the-map).
- **Boards ▾**, **⊞ Panels** and **⧉ Pop out**.

A line under the bar asks the board's question and answers it in a sentence, for example
**Which band, which way, right now?** *Best band now: 15m, open to Europe.*

When the bar is too narrow for all of it, the words go first (**I'm here to**, **Map**), then the
pinned layer chips, then the map style. Each of those is still one click away: the layers in
**Layers**, the style at the top of the map's own Layers panel. Past that the bar wraps onto a
second line. It is never cut.

![The left part of the board bar: the boards and the map views, with the board's question and its answer on the line below.](../img/manual/connect-board-bar.webp)
*The boards, the map views and the answer line on the DX chase board, Nexus 1.26.0-beta.7. At
this width the words "I'm here to" have given up their room. 3D is grayed because the computer
that took the picture cannot draw the 3-D globe.*

### The boards

Picking a board sets two things at once: which boxes are on screen and where they stand, and the
map's view, layers and coloring. Each board remembers its own map, so changing the view on
**Contest** leaves **DX chase** as you had it.

| Board | Its question | Map it opens on | Boxes on a 1920-wide window |
|---|---|---|---|
| **DX chase** | Which band, which way, right now? | Beam | Activity Matrix, Paths to the regions, Space Wx, Reach by band, Getting Out, Best times |
| **POTA/SOTA** | Which activators can I actually hear? | Beam, zoomed to the region around your grid | Clock, Reach by band, Getting Out, POTA / SOTA, Activation |
| **Contest** | Where are my rate and my multipliers this hour? | Beam | Available now, Activity Matrix, Grayline, Spots, 24h Band×Hour, Rate, Space Wx, Operators, Contests |
| **Satellites** | What is the next pass I can work? | 3D (Globe where the 3-D globe cannot draw) | Pass time line, Next pass, Clock, Rotor, Satellite Passes |
| **Band watch** | Where is it open, and who is on? | Flat | Bands by region, Coming up, Insights, Activity Matrix, Openings Log, NCDXF Beacons |
| **Propagation** | What is the ionosphere doing? | Flat, with the MUF at your location on a card | Space Wx, Bands for you, Openings, Best times, Getting Out, Grayline |
| **6m/VHF** | Is the magic band open, and how? | Beam, zoomed to the region | Sporadic-E, Band ladder, Getting Out, Heard near you, Kp outlook, Openings Log |
| **Rove/portable** | How far am I getting out from here? | Beam, zoomed to the region | Clock, Bands for you, Space Wx, Activation, Getting Out, Amplifier |

More boxes wait as tabs behind the ones listed: on DX chase, for example, **Heard near you**,
**Bands for you**, **Band Advisor** and **Bands by region** are tabs of the Activity Matrix box,
and **Selection** is a tab of Best times. A board is arranged separately for a laptop-size
window, a desktop-size window and an ultra-wide one, so a smaller window stands the same boxes
differently and an ultra-wide one may add a box. A box keeps its tabs and its text size when the
window changes size.

On the **6m/VHF** board, Getting Out and Heard near you count 6 m and up only. On every other
board Getting Out lists everyone who hears you, whichever band.

The factory boards are never changed. What you change on one (a box swapped, a tab added, a box
closed) is kept beside it for that window, and **⊞ Panels ▸ Reset layout** gives the factory board
back.

![The Propagation board: a flat map with the MUF at the station on a card, Space Wx, Bands for you and Openings beside it, and Best times, Getting Out and Grayline along the bottom.](../img/manual/connect-propagation-board.webp)
*The Propagation board in Nexus 1.26.0-beta.7. Fixture data.*

### The map

The map is one panel of the board. Its controls are in two places: the board bar holds the view,
the style and the layers, and the map's own head holds the zoom and the coloring.

**The view** (board bar):

- **Globe**: a 2-D globe you can spin and zoom.
- **3D**: the shaded WebGL globe. It is grayed out on a computer whose graphics cannot run it or
  have no WebGL2, and says why. If the globe stops working while it is shown, the map says so and
  shows Globe; your 3D pick is kept.
- **Flat**: the world map with shaded relief.
- **Beam**: an azimuthal-equidistant map with true great-circle headings from your grid.
- **Street**: see [The street map](#the-street-map).

**The style** (board bar, and the first row of the map's Layers panel) sets how the Globe, Flat and
Beam maps paint land and sea. **Auto** follows the theme: Atlas on a light theme, Dusk on a dark
one. **Atlas**, **Dusk** and **Night** keep one whatever the theme. The daylight side is always the
lighter one. The 3-D globe keeps its photo of the Earth.

![The map style buttons Auto, Atlas, Dusk and Night in the board bar, with the Layers button reading Layers 17/28 beside them.](../img/manual/connect-map-bar.webp)
*The map style and the Layers button in the board bar, Nexus 1.26.0-beta.7. The pinned layer
chips have folded into Layers at this width.*

**The layers.** **Layers** in the board bar shows how many are on ("Layers 17/29") and opens
every layer in four groups, each with a tick box and, on the 2-D maps, an opacity slider:

| Group | Layers |
|---|---|
| **Sun & sky** | Day / night (grayline), Sun and moon, Aurora oval, Flare blackout (D-RAP), Proton polar cap (PCA) |
| **Propagation** | Ionosonde MUF, MUF bands (rings), Reach from here (modeled), Band heat (openings), Opening sectors (mode) |
| **Stations** | Live spots (cluster/RBN), My decodes, Heard-you paths (TX), Heard-by-you paths (RX), Line to the station you work, Only the station you work, DXpeditions, Parks on the air, Satellites (amateur), Tracked pass, APRS stations |
| **Reference** | Coastlines, US states, Grid (20°×10°), Grid labels (AA…RR), CQ zones, ITU zones, Beam heading (rotator), Range rings, My coverage (worked), Relief (World view), City lights |

A layer the map on screen cannot draw stays in the list, dashed, and says why: **Tracked pass** and
**City lights** are drawn only in the 3D view, some layers only on the 2-D maps, and
**ITU zones** has no outlines in this version. The chips after the Layers button are the board's pinned
layers, the ones that board is about: click a chip to turn its layer on or off.

![The Layers menu open under the board bar: tick boxes and opacity sliders in four groups, Sun & sky, Propagation, Stations and Reference.](../img/manual/connect-map-layers.webp)
*The Layers menu on the DX chase board, on the beam map, in Nexus 1.26.0-beta.7. Which boxes are
ticked is that board's starting set, not a recommendation.*

Rest the mouse on a layer's name, here or in the map's own Layers panel, to read what it draws. A
layer that is on but has nothing to draw says why under its name, such as "no spots right now". "No
data yet" means that Nexus does not know: the first answer has not come, or there is no network.

**The station you work.** **Line to the station you work** draws the short and the long path from
you to one station and marks it with a ring and its call; the bearing and distance stand in the
map's top right corner. The station is the one you turned to last: the station in your contact, the
station you selected, or the contact you are reading in the Logbook. When that ends, the one before
it comes back. A station you pick on a board's own map is a turn like the others: a contact you start
later takes that map too. The Logbook's contact counts while the Logbook is open, so have the map in
its own window to see it. If only the country is known, the ring is dashed at the country's center and
the corner says **approximate**; if nothing is known, it says **position not known**. In 3D, which has
no such corner, **approximate** stands beside the call, and a position that is not known is said under
the layer's name.

The contact is the one of the screen on the air:

- **FT8, FT4 and Tempo:** the station the sequence is working, in a contest or Field Day too. After
  the 73 it stays on the map until the next contact, or until you turn to another station.
- **JS8, CW, Phone, RTTY, PSK and JTTY:** the call in that screen's log strip. The CW and Phone strips
  close with their screen, so there have the map on the board or in its own window.
- **The Contest screen, the contest logger window and Satellites:** the call typed there, while it
  stands.
- **SSTV and APRS** have no contact. A call left behind in another screen's strip is never shown for
  them.

**Only the station you work** leaves out every other station: spots, decodes, paths, DXpeditions,
parks, APRS stations and band heat. The other layers' ticks stay as they are, and unticking it brings everything
back. Both layers work on the 2-D maps and in 3D.

What some of the layers draw:

- **Day / night (grayline)** has graded civil, nautical and astronomical twilight. On a dark map
  the coasts and borders stay visible on the night side.
- **Sun and moon** puts each where it is overhead, the moon lit as much as the real one. During
  an M-class flare the flare layer's animated sun takes the sun's place.
- **Reach from here (modeled)** draws where each band's first hop comes down from your grid,
  with the skip zone as the hole in the middle. Each solid ring is lettered with its band, and the
  dashed ring inside it is the edge of the skip zone. The Reach by band box gives the same reach as
  bars.
- **Ionosonde MUF** shows the measured MUF at each ionosonde and between them. The
  **Propagation** board adds a card with the MUF at your location and the highest band open.
  The readings come from prop.kc2g.com by KC2G, with data from ionosonde operators distributed
  through GIRO and INGV.
- **Opening sectors (mode)** draws a wedge from your grid toward each live opening, in the color
  of its kind. It ends at the distance within which 8 of 10 of the opening's stations lie, and
  never past 5,000 km; a very short opening is drawn to 800 km, so that you can see it. A small
  arrow at its far edge means a path goes farther. Point at the wedge or its name for the band,
  the kind, the direction, both distances and the number of stations; where the wedge is drawn
  longer than its stations reach, it says so. Its name stands on a solid tag just past the far
  edge, at one size however far you zoom; it follows your text size. Your callsign's tag keeps
  off the wedges, a little further out where spots take every side of your station. Where two
  kinds overlap you see both colors. **20m open**, with no kind, means Nexus cannot tell which
  kind of opening it is.
- **Stations you decode** stand in the middle of their grid square. Colored by **Need**, the needed
  ones are larger, in the color of the need, with a ring; the others are pale for **heard** (on a
  light map near white, with a dark edge) and dim for **worked**. A new state, a new grid, a new park
  and the calls you watch have no color of their own on the map, so such a station is drawn as heard or worked too. One that only needs a **confirm**ation is an open ring with a dark middle. By
  **Signal**, every dot has the color of its signal. Either way a larger dot is a stronger signal.
  Where there are many, the dots and the calls make room for each other: the dots shrink toward the
  size of a grid square, and a needed station's call is written only where it covers no other, the
  strongest need first. Zoom in and they all come back. Of stations in one square the strongest need
  is on top, and it is the one you click; once there is room, a number says how many are there, from
  three up.
- **Live spots** are placed by grid, fade with age, and are colored by what they are worth to
  your log, or by signal strength.
- **Satellites (amateur)** move in real time, each with a fading trail behind and a dashed path
  ahead (about 25 minutes). A chased bird is drawn larger, with its footprint ring.
- **Proton polar cap (PCA)** shades the polar caps only during a real S1 or stronger proton
  event, stronger where more is absorbed. On a quiet sun it draws nothing.
- **Beam heading (rotator)** shows where your rotator points, as a near-white line from your station out
  to 12,000 km, with the beam's two sides dashed. It is off until you tick it, on the 2-D maps and in
  3D, and it is drawn only while the rotator reports a heading; without one the layer's row says
  **no heading from a rotator**.

**Your own station** is an open ring with a dot in it, on your grid, with a line to a filled tag that
carries your callsign (your grid, until a call is set). It is on every map: these, the 3D globe, the
satellites' globe and the APRS map. The tag stands beside the ring where there is room; on a crowded
map it moves further out along a longer line, and it never covers a spot or gets in the way of a
click. With no grid set there is no mark. Zoomed in to **Street**, the map outlines your grid square
instead: Nexus knows your grid, not your address.

**The map's own head** has **+** and **−** to zoom, **Need** or **Signal** (color the stations
you decode by what you still need, or by signal strength), **From** your call and grid (or **No grid set**), a chip saying whether the data is live,
**Reset** (the view and the layers) and **Full screen**. Full screen fills the window with the
map and hides the boxes and the board bar; **Exit full screen**, or Esc, brings them back. On the
**Flat** and **Beam** maps the mouse wheel, or a touchpad, zooms at the pointer: what is under it
stays under it. Zooming out stops at the whole Earth, in the middle of the map.

**The space-weather cards**, at the top left of the map, show while there is something to say: a
flare of class M1 or stronger, a proton event, the aurora, and NOAA's geomagnetic storm watch with its
countdown. The **✕** on a card closes it, on every map and in every Nexus window, and it stays closed
over a restart. The closed cards become one small button with a sun and their number; press it to
bring them all back. A card comes back by itself when there is something new:

- the **flare** card for a flare at least twice as strong as the one you closed (you closed it at X1: it
  comes back at X2, not at X1.5; ten M1 make one X1), or for any flare a day or more after you closed it;
- the **proton** card for a stronger event (a higher S level), or for one that comes after a day
  without any;
- the **aurora** card for a stronger storm (a higher G level), or when a day has gone by without the
  storm you closed it in;
- the **storm watch** card for a new watch from NOAA, a higher G level, or an arrival just measured in
  the solar wind on its way to Earth.

The countdown running on, or a newer reading of about the same strength, does not bring a card back.
If no map is open for a day during a long event, its proton or aurora card shows once more when you
open one.

Each alert has its own color, the same on every map: a flare's blackout runs from yellow to red, a proton
event's polar cap is violet, and the aurora is green in a quiet field and a G1 storm, rose in G2, crimson in
G3 and deep crimson from G4. On the 2-D maps the aurora is a band of light, stronger where NOAA gives a higher
chance: the edge line and its name have the storm's color, and from G3 the band is crimson with a green rim. The aurora goes by the storm measured now, so under a storm watch it stays green
until the storm is here.

**On the 3D globe the layers are light.** The aurora stands on its oval as curtains, where NOAA gives a
chance of aurora and nowhere else: green with violet tops in a quiet field and a G1 storm, rose tops in
G2, crimson over a green foot from G3, taller the stronger the storm. Each grid square you hear
stations in is a soft pool of light, brighter where more are heard and dimmer where you have worked
them all; a square with a station you need has a second pool in the need's color. Spots are small
pools in their band's color, and the MUF, a flare and the polar cap are light in their own colors.
A single spot shows as a fine spark as you zoom in; point at it or click it as on the other maps.
An old station is a fainter light, in the same steps as on the 2-D maps: a decode when it goes idle
and again when it is stale, a spot after 10 and after 30 minutes. A rare or water-only grid square has
the 2-D maps' dashed ring, amber or violet, one for each square however many stations are in it. The
line to the station you work is 2 pixels wide on every screen, and its long path 1.5 and dashed.
The lines to the stations that hear you (green) and to those you hear (pale blue) are fine arcs just
off the ground, each with one slow, soft light along it: it runs outward on the green lines and toward
you on the blue.
However many stations are heard, the light never turns white, and the coast, the borders and the
names read through it. It moves slowly and slightly, stands still when your system asks for reduced
motion, and on a slow computer it moves less or not at all.

**To turn the aurora off in a storm**, untick **Aurora oval** in the map's Layers panel (**Aurora
(forecast)** on the 3D globe). In a geomagnetic storm, or with a NOAA storm watch in force, Nexus turns
that layer on by itself (on the other maps the panel says **on for the storm** beside it). Your untick
holds on every map in that window until the storm is over or you restart Nexus. Closing the aurora card leaves the aurora on the map.

Two panels fold away to a pill at the map's edges. **Layers**, top left, is the same list of
layers with the map style at its top; under **Flare blackout** it has **☀ preview** (an X2 flare
drawn for 60 seconds, a picture only, with no alerts) and **⟲ replay 6 h** (the last six hours of
the sun, the night side and the flare; every other layer stays live). **Propagation**, on the
right, has the MUF with its trend, **Band conditions** (each band Open, Marginal or Closed),
**Outlook** (what is changing, in plain words) and **Modeled band × hour**. On the 3D globe both
start folded in a window narrower than 1600 pixels; once you open or fold one, it stays as you left
it. The key in the strip under the map (over the foot of the 3D globe) explains the dots and lines
that are on; on the 3D globe its samples are small glows, in the same colors.

![The beam map on the DX chase board, centered on the station: spots as dots, dashed lines to the stations that heard it, the reach rings of the bands, the sun, and the Propagation card open on the right.](../img/manual/connect-map.webp)
*The beam map with its Propagation card open, Nexus 1.26.0-beta.7. The rings around the station are
the bands' skip zones and first hops; since then each is lettered with its band alone and the key
stands under the map. Fixture data: the spots, the paths and the MUF
were made up for the picture.*

Everything on the map is interactive. Hover for a tooltip with the call, entity, band, age and
bearing (bearings read like `312°T (316°M)`, magnetic from WMM2025). Click to select a station:
the **Selection** box and the path boxes then show that station. **Double-click to work it**: the
radio moves to it and its operating screen opens, exactly as from a spot list.

### The street map

**Street** is an optional fifth choice in the map picker: a street-level map of your area,
downloaded once and kept on your computer, with your Conditions layers drawn on it. Until you
download an area it carries a download badge, and pressing it opens the download sheet:

- **Where** — around your station (from your grid square) or around the map's center,
- **How big** — a square 50, 100, **200** or 400 km across, shown in your own units,
- **Detail** — **All streets** or Main roads.

The sheet shows the exact size before anything downloads, your free disk space (a download needs
twice its size free) and the map data's license. A download carries on while you use Nexus, shows
its percent on the Street choice, and resumes after a restart or a dropped connection.

On the street map, drag and the mouse wheel move the map, a double-click on a spot or park works
it as anywhere else, and a double-click elsewhere zooms in. From about city zoom, a station or spot
known only by its grid square is drawn as that square's outline, not a pin (parks and APRS stations
with their own coordinates stay pins), and grid labels run down to 6- and 8-character squares. The
world-scale layers (MUF, aurora, flare, PCA, band heat) are grayed in **Layers** there: they show no
street-level detail. Street needs WebGL2; where a Street pick cannot draw (no area downloaded, or
graphics without WebGL2) the map shows Flat and says why.

**Settings ▸ Maps and waterfall ▸ Map & globe ▸ Street maps** lists each area you have (size, detail and the
date of its map data), checks for newer map data only when you press **Check for updates**, and
removes an area, saying how much space that frees.

Street maps live outside your data folder, and uninstalling Nexus leaves them. To remove them by
hand, close Nexus and delete:

- Windows: `%LOCALAPPDATA%\Nexus\maps`
- macOS: `~/Library/Application Support/Nexus/maps`. Nexus's other local files on a Mac (its
  diagnostics log, `ALL.TXT` and the SSTV gallery) are in a second folder, `~/.local/share/Nexus`;
  delete that too to remove everything Nexus keeps on the computer.
- Linux: `~/.local/share/Nexus/maps`

Map data © OpenStreetMap contributors, under the Open Database License (ODbL).

### The pane grid

Around the map, a board is a grid of boxes. Every box has the same head:

- **Its tabs**, where the box holds more than one pane. Click a tab to switch, or use ← →, Home
  and End on it. Each box reopens on the tab it was showing.
- **The picker**, a small menu naming the pane on show. Pick another and it takes that place. A
  pane is only ever in one box of a board: picking one that is already elsewhere swaps the two.
  The menu is grouped by what the boxes are for: **Bands**, **Space weather**, **Activity** and
  **Station**. Every pane is offered on every board.
- **⋯**, the box's own menu, described below.
- **✕** closes the box. Its neighbor takes the space.

The **⋯** menu holds:

- **A− Smaller text** and **A+ Larger text**: that box's words, from 80% to 160% of your Text
  size ([Settings ▸ Look ▸ Workspace](settings-reference.md#workspace)), 10% a press. The
  menu stays open and shows the size. Only the words change; a box whose text no longer fits
  scrolls.
- **Add a tab**: the panes the box can take. Adding one that is in another box moves it here.
  Another box's only pane is not offered.
- **Remove … from this slot**: takes the pane on show out of the box. A box's only pane cannot
  be removed this way; close the box instead.
- **? … in the manual**: opens this manual in your browser at the part about that pane.

**⊞ Panels** in the board bar lists the board's boxes with a tick on each one that is open, so a
closed box comes back with one click. Under the list, **Undo last change** takes back your last
change to the board, and **Reset layout** puts back the factory board: every box open, in its
place, with its own tabs and its text at 100%.

Many boxes open with their answer in one plain sentence, and then show the gauge, chart or list
behind it. While a box is waiting on data, is offline or has nothing to report, the sentence is
all it shows.

![A box with its ⋯ menu open: Text size 100%, Smaller text, Larger text, Add a tab, Remove Activity Matrix from this slot, and Activity Matrix in the manual.](../img/manual/connect-box-menu.webp)
*The Activity Matrix box on the DX chase board with its ⋯ menu open, Nexus 1.26.0-beta.7. The
names under the head are the box's tabs; the small menu left of ⋯ is the picker.*

The panes you can assign:

| Pane | Shows |
|---|---|
| Best band | the propagation headline (which band is best now) + any warning banners |
| Band Advisor | every HF band ranked best-first, with plain reasoning |
| Bands for you | each band as a tile saying Open, Marginal or Closed for you now, with a dot when the band is being heard, ★ on the best band and a ring on your radio's band; click a tile to show that band on the map |
| Selection | detail on the station/spot you clicked, with a ▶ Work button |
| Band Outlook | modeled workable bands to DX (or the path to a selected call) |
| Openings | detected band openings around you |
| Openings Log | every band opening Nexus has detected (6 m and 2 m tropo, sporadic-E, aurora), with its band, kind, start, length, longest path and the most stations heard, kept from one session to the next |
| Space Wx | solar/geomagnetic gauges (the solar-wind speed among them), 30-day solar flux and sunspot-number lines from NOAA's daily indices, and the NOAA scales annunciator |
| Kp outlook | NOAA's three-day planetary-K forecast as bars, the measured hours solid and the forecast hollow, with when a storm is expected to start or settle |
| Path over the day | the selected station's path through the 24 UTC hours: per band, how well the model expects the short and long path to work and which way around it favors (an **L** marks an hour for the long path; **Best**, **Short path** and **Long path** above the strip choose what it shows), the MUF ceiling, the gray line and the Kp ribbon; click an hour to move the 2-D map to it |
| Paths to the regions | the same strip for ten DX regions, and for North America too when your grid is outside it, each on its best band (▸ for every band), the regions you need or have worked most first |
| Best times | type a call (or a grid square) and see whether you can work it now and on which band, then the next good windows over the coming day, the days this week a Kp forecast reaches the path, and a band × hour chart. It says what the answer rests on: the station's grid and where Nexus got it, or only its country's center. Its **Meteors** choice gives the best hours and the heading for meteor scatter on 6 m and 2 m |
| Reach by band | where your signal lands on each band right now, and the skip zone it passes over: one bar per band, starting where that band's first hop comes down, with a sentence naming the close-in band. Every bar ends where one hop does, which is the same on every band and is not where the band stops (a second hop goes on). The same rings are the map's **Reach from here** layer. It is modeled from the nearest ionosondes' own readings and covers the first hop only: no second hop, no E layer and no absorption, so a band the band advice calls closed is shown closed |
| Rate | while a contest runs: whether your rate is holding, falling or climbing (your last ten contacts against the last 60 minutes), the contest strip's own score line, the scoreboard's rate figures, and a bar for each ten minutes of the last two hours. It reads the contest log and counts nothing itself |
| Available now | while a contest runs: what the spots would add, band by band (the stations you have not worked and the multipliers they would give you), with the richest band marked and the stations that would add a multiplier listed. Dupes and multipliers are judged by the contest's own rules, exactly as the Spots board's DUPE and MULT tags are; a multiplier only your call history predicts is tagged MULT? and not counted |
| Pass time line | every satellite pass of the next eight hours as a bar on one line of time: where a bar stands is when the bird is up, its length is the pass's length, and it is drawn stronger the higher the bird gets, with what the bird is worked with beside it. The next pass is said first. It shows the same birds as Satellite Passes (your ★ birds while the ★ filter is on); you arm and track a pass in Satellites |
| Next pass | the next satellite pass over your grid, the first row of the pass time line: a countdown to its rise (to its set while it is up), how high it gets and when, where it rises and sets, and its track across the sky on a small plot (north up, the horizon at the rim). Geometry only: it says nothing about whether the bird's transponder is on |
| Coming up | what the band model expects to change over the next 12 hours: each band's next opening or closing with its UTC hour, soonest first, and the next change in a sentence. It is a forecast, read off the same band-by-hour model as the 24h Band×Hour chart (toward the long-haul DX directions); nothing on it was heard on the air |
| Band ladder | 10 m, 6 m, 2 m and 70 cm against the five ways a VHF band opens (sporadic-E, F2/TEP, tropo, aurora, meteor scatter). A cell reading "open" with a direction and a count is an opening heard on the air; the others say what they rest on (the Es season, the band model's word, the measured Kp, a big meteor shower near its peak, the one **Best times** names) or "no data". Nexus has no tropo forecast, so tropo reads "no data" unless an opening is heard |
| Frequencies with Doppler | for the next pass, where to listen and where to transmit at its rise, its closest approach and its set, for each live transmitter the bird lists (a linear transponder at the center of its passband; a simplex channel parked on its published frequency), with how far the downlink moves across the pass said first. The frequencies are the published ones shifted by the pass's range rate. It plans only: the tracker in Satellites corrects the radio through the pass |
| Heard near you | the stations that receivers close to your grid are copying right now, freshest first: the call, its band, mode and frequency, the nearest receiver that has it and how far that receiver is from you, how many near receivers have it, and the best report. Near is a distance from your grid, never a continent: 500 km (311 mi) on HF and 400 km (250 mi) on 6 m and up. It is a measurement, from the skimmers and monitoring stations whose place is known; your own decodes are not listed. A call selects that station |
| Next hour by area | from the [Open Spotting Network](settings-reference.md#open-spotting-network)'s band figures: for each far area, which bands are open now between your area and it, and the chance each is open in the next hour, from FT8 reports; with a band picked, one row per area both ways. An area is named by the one to three countries most of its stations are in, the most first, with states or call areas for the large ones (US: CA AZ CO), beside its two-letter locator field. Its star picks the areas you get opening and closing notices for; until you change one, they are the regions of Paths to the regions. It shows figures only once you use the band figures (Settings ▸ Spots and alerts ▸ Open Spotting Network), and none during a contest |
| Entities heard here | from the same figures: the DXCC entities receivers in your area are hearing, and the chance each is heard there in the next hour, marked New or New band against your log on this computer; nothing about your log is sent |
| Who may hear me | from the same figures, for the band on screen: where receivers may report you in the next hour if you transmit. It is a chance of being reported, not of a contact; Getting Out is what was measured |
| Getting Out | who is hearing you right now: a compass, and every station that heard you in the last half hour, with its direction and distance, band, SNR and how long ago. The same reports put the green **H** on stations in [Band Activity and the Call Roster](operate-digital.md) |
| Bands by region | the best band to reach each region |
| Activity Matrix | a region × band grid of live activity |
| NCDXF Beacons | the NCDXF beacon schedule, with heard badges |
| Insights | notable propagation events, narrated |
| Chase | the "work THIS now" pane — needs fused with band openness |
| Chase Feed | the ranked chase board (need × openness × rarity × ends-soon) |
| Grayline | your next grayline window |
| 24h Band×Hour | a band × hour likelihood heatmap |
| Sporadic-E | live VHF Es openings when present |
| Measured MUF | real ionosonde MUF measurements |
| Satellite Passes | next amateur-satellite passes over your grid |
| Rotor | rotator control + compass, and the elevation on an az/el rotator (appears once a rotctld is configured) |
| Contests | upcoming HF and VHF contests from the WA7BNM calendar, grouped as on now, soon, this week and later; the calendar's name under the list opens its site. Nexus asks the calendar for its list once a day (once an hour while it gets none) and keeps the last one, so it is there without internet too, for up to ten days. [Events ▸ Calendar](contest-calendar.md) is the screen with contest dates Nexus works out itself |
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

![The Reach by band box: one bar per band from 160 m to 10 m, each starting where that band's first hop comes down, under a sentence naming the close-in band.](../img/manual/connect-reach.webp)
*Reach by band in Nexus 1.26.0-beta.7. Its sentence is tagged MODELED: the bars come from
ionosonde readings and a model, not from stations heard. Fixture data.*

![The Paths to the regions box: ten DX regions, each a strip of the 24 UTC hours colored by how well the model expects the path to work, with a band named beside it.](../img/manual/connect-paths-regions.webp)
*Paths to the regions in Nexus 1.26.0-beta.7. The marked column is the current hour; **Best**,
**SP** and **LP** choose the route shown; newer versions write them out as **Short path** and
**Long path**. Fixture data.*

![The Getting Out box: a count of stations hearing you, a compass of their directions, a sort bar and the list with each station's direction, distance, band, SNR and age.](../img/manual/connect-getting-out.webp)
*Getting Out in Nexus 1.26.0-beta.7. **Start fresh** counts only the reception reports that
arrive from then on, for trying an antenna; nothing is deleted. The calls are placeholders;
nobody reported this station.*

### Boards of your own

**Boards ▾** in the board bar makes and manages boards of your own:

- **Duplicate this board** copies the board on screen as a board of yours and switches to it.
- **New blank board** starts an empty one.
- **Export** and **Import** save a board as a file and add one from a file.
- A board of your own can also be renamed, tagged, deleted, edited and opened in a window of its
  own. While you edit, the edit bar takes the board bar's place.

These are **free boards**: they hold only panels that never transmit, such as the Conditions
boxes, the maps, Spots, Needed, the waterfall and the meters. Your free boards are listed on
Conditions and in the side panel beside the operating screens. [Boards](boards.md) describes the
menu, editing, tags and files in full. A board cannot be switched or edited while the radio is
transmitting.

### Conditions in its own window

**⧉ Pop out** in the board bar opens Conditions as a dashboard window for a second monitor or a
screen of its own. It opens at 1600 × 1000, or your whole screen if that is smaller. Close it and
it comes back on the same monitor, in the same place and at the same size; if that monitor is gone
it opens in the middle of your main screen, sized to fit.

The window is laid out differently from the main window's boards:

- **A bar across the top** shows your callsign and grid, a big UTC clock beside your local time,
  and the day's SFI, Kp, sunspot number, A, X-ray and solar-wind speed (a dash for each when there
  is no live data, and a note when the numbers are old). In a storm Kp, X-ray and the solar wind
  turn amber when the Space Wx box's gauges reach their warning level.
- **Four goal chips** (**Chase DX**, **POTA/SOTA**, **Ragchew**, **6m/VHF**) set the map's view,
  layers and coloring.
- **Seven slots** hold the boxes: two down each side of the map and three along the bottom. Each
  has the same head as a box on a board. Drag the edge of a side column to make it wider or
  narrower (200–720 px; the map never goes below 280 px), or drag between its two boxes. Both
  handles also work from the keyboard, and a double-click puts the default back.
- **Layout**, beside **⊞ Panels**, opens the ready-made arrangements below, with **Standard**
  (every slot open) first, and names the one on screen.

| Layout | Left column | Right column | Bottom row | Column width |
|---|---|---|---|---|
| Map first | Best band, Band Advisor | Chase, Space Wx | closed | the narrowest, 200 px |
| List first | Chase, Chase Feed | Getting Out, Openings | closed | wide, 560 px |
| Dashboard | Space Wx, Band Advisor | Chase, Getting Out | Openings, Band Outlook, Grayline | 400 px |
| Frame | Band Advisor, Space Wx | Getting Out, Chase | closed, so the map runs the full height (and Satellites turns on) | 400 px |
| Frame + bar (default) | Bands for you, Openings | Chase, Getting Out | closed, so the map runs the full height | 400 px |

A layout applies only when you pick it. Change a box or a width and the button reads **Custom**;
**Undo** in ⊞ Panels puts a replaced arrangement back, widths included. A layout never changes
the map's own settings, with one exception: **Frame** also turns on **Satellites**.

In this window, and on the TV page, a slot with tabs can also show them in turn:
**⋯ ▸ Rotate the tabs** and pick 10 s, 15 s, 30 s, 1 min or 2 min. It is off until you pick one. It waits while
the mouse is over the slot, while you are in it with the keyboard and while its menu is open. The
main window's Conditions never rotates, so what you are looking at while you operate never changes
by itself.

On Windows the bar also has a **Stay behind** button: pressed, the window stays behind your other
windows even when you click on it, so it can fill a screen behind Nexus.

**Esc in this window stops nothing.** A click on the dashboard window moves the keyboard to it,
and until you click back into Nexus the keyboard is the dashboard's. To stop a transmission, click
the main window and press Esc there.

The **Spots**, **Needed** and **POTA / SOTA** boxes work in this window as they do in the main
one, and the main window follows to the screen the station needs.

[Conditions on a TV](settings-reference.md#conditions-on-a-tv) serves the same picture as a web
page to a browser on your network. The TV page shows no spot or need list.

### The Dashboard beside an operating screen

The same boxes can stand beside the screen you operate from, so the time, the bands and who hears
you stay in view. Press the **Dashboard** button in the top bar, or tick **Dashboard rail** in
the screen's **⊞ Panels** menu. It is offered beside FT8/FT4, Phone, CW, RTTY, PSK, SSTV, APRS and
JS8, and each of them remembers its own choice and its own boxes.

- It opens as a column at the right with the **Clock**, **Bands for you**, **Space Wx** and
  **Getting Out**. Each box has the picker, **⋯** (its text size and its manual page) and **✕**.
- **⊞ Panels** in the column's head brings a closed box back or resets the column. The **✕**
  beside it hides the Dashboard.
- Drag the column's left edge to make it wider or narrower, or the line between two boxes to
  share the height. Both also work from the keyboard, and a double-click puts the default back.
  In a window about 1400 px wide or less the column has one width, so its edge cannot be dragged.
- On an ultra-wide window (from 3200 px) it becomes a full side panel, with a width you can set
  and a choice in its head: **Dashboard** (these boxes, in two columns) or **Conditions** (the
  Conditions boards, with picks of their own that never move the Conditions screen).
- On a window smaller than 1366 × 768 at your zoom the column is not shown. Beside some screens
  its boxes then stand at the foot of the screen's own columns, and the ⊞ Panels entry says so.

The Dashboard has no transmit control. Clicking a station in it selects that station in the
Dashboard only, never the station your operating screen is working. A **Spots**, **Needed** or
**POTA / SOTA** box works a station there as it does on Conditions: a click on a spot or a need,
or on **HUNT**, moves the radio to the station and opens its screen. Nothing transmits.

![The FT8 screen with the Dashboard open as a column on the right: the Clock, Bands for you, Space Wx and Getting Out.](../img/manual/connect-side-panel.webp)
*The Dashboard beside FT8/FT4 in a 1920 × 1080 window, Nexus 1.26.0-beta.7. Fixture data.*

To put a Conditions box among an operating screen's own panels instead, edit that screen's board
and use **＋ Add panel**: see [Boards](boards.md#add-a-panel).

### The Amplifier pane

If you run a linear — an **SPE Expert** (1.3K-FA / 1.5K-FA / 2K-FA) or an **Elecraft KPA500/KPA1500**
— put it on its own serial port, set it under
[Settings ▸ Power and safety ▸ Amplifier](settings-reference.md#amplifier), and put this pane in a
box. It shows power out, SWR at the antenna and before the tuner, supply volts and
current, PA temperature, and the amplifier's own alarms and warnings. Power out and SWR are
its large readings: like the Clock's digits, they grow with the width of the box.

![The Amplifier pane: linked, a large green STANDBY · Not active button, power out and SWR in large digits, and SWR at the tuner, PA temperature, volts and current under them.](../img/manual/connect-amplifier-pane.webp)

*The Amplifier pane in Nexus 1.26.0-beta.7, on the Rove/portable board. Every reading in
it is **telemetry the amplifier reported**. The band ladder rides in the operating screen's own
amplifier strip, where you are transmitting. The temperature prints with a degree sign and no scale
letter because the SPE protocol does not state the unit. No amplifier was connected for this
capture; the readings are a documentation fixture.*

**Operate/Standby, big and colored.** Under the link line the pane has one control: a large
button that is **red, "OPERATE · Active"** with a lamp symbol while the amplifier is in Operate,
and **green, "STANDBY · Not active"** with a pause symbol while it is in Standby, so the words and
the shape say it as well as the color. It shows what the amplifier last reported, never what you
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
keyed, or the amplifier shows output power. **An Elecraft KPA500 or KPA1500 does not report transmitting itself**,
so for an Elecraft Nexus also needs a fresh reading of the radio's PTT over
CAT: without a CAT connection to your radio (or with no PTT reading in the last second), **every**
press is dropped — the button says "Sent — waiting for the amplifier" and frees up five seconds
later having done nothing. The same holds for the strip on the operating screens. A press is also
dropped when the amplifier answering is not the model set in Settings. **Standby is not a stop**: the radio keeps transmitting and its drive passes straight
through, and the button's tooltip says so.

It has to be **its own port**. A serial port can only be opened once, so an amplifier
typed onto the CAT port does not give you a silent amplifier — it gives you a radio
that will not connect. Nexus checks for that and warns, naming the radio and the port.

Two things it deliberately does not do. **Readings clear the moment a poll goes unanswered**,
rather than holding the last value: a stale wattage beside a dead link is
a fabricated number, and an em dash is not. And an **alarm code this build has never seen still shows as a fault**
rather than going quiet — the failure direction in front
of a kilowatt has to be toward telling you.

The SPE temperature carries no °C or °F letter, because the protocol does not say which
it is; the amplifier reports whatever its own front panel is set to. The Elecraft does
carry one, because Elecraft documents it.

**And you can drive it from wherever you are operating.** With an amplifier configured,
every operating screen (FT8/FT4, Phone, CW, RTTY, PSK and SSTV) carries a compact strip:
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
[Settings ▸ Power and safety ▸ Amplifier](settings-reference.md#amplifier) and the amplifier steps to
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

### Pick the board for what you are doing

1. Open **Conditions** in the top bar. The board you used last is shown; on a new install it is
   **DX chase**.
2. Click a board in the board bar, or **More boards** for **6m/VHF** and **Rove/portable**. The
   boxes and the map change together, and the line under the bar asks the new board's question.
3. Read the answer on that line, then the first sentence of each box.

**Expected result:** the board's button is highlighted, and the map shows the view that board
opens on (or the one you last picked for it).

### Change what a box shows

1. Click the picker in the box's head, the small menu naming the pane on show.
2. Choose a pane from the list. The box shows it. If that pane was in another box of this board,
   the two swap places.
3. To keep both, use **⋯ ▸ Add a tab** instead: the new pane joins the box as a tab.

What you change is kept for this board in this window. **⊞ Panels ▸ Undo last change** takes the
last change back, and **⊞ Panels ▸ Reset layout** puts back the factory board.

### Read an opening

The **opening detector** compares the last 10 minutes on a band with what is usual there:
Nexus notes every band's activity each 10 minutes and takes the middle of the notes from the
last two hours, leaving out the latest half hour. A band has opened when it rises clearly above
its usual. On a very busy band, with some 250 stations in ten minutes, that is one and a half times
as much. With fewer it takes more, because they come and go by chance: by your own decodes, from ten
stations to about thirty.
On 6, 4 and 2 m and above only stations beyond 500 km (310 mi) count for that, so neighbors who
are always on neither make an opening nor hide one.

Until there are two hours of notes, less will do:

- **What you decode yourself**: five minutes on the band in which you heard nobody. If you
  heard even one station in them (on 6, 4 and 2 m and above, one beyond 500 km), it takes about
  twenty minutes.
- **What others report** (PSK Reporter, the skimmers, a cluster node): about 40 minutes with that
  feed connected.

A feed that comes or goes is no opening by itself. Nexus compares what a feed reports only with what
the same feed reported before, and once it is gone, neither its last reports nor its earlier ones
count. One case can still go wrong now and then: a feed that stays connected, sends nothing for a
while and then sends again can set off an alert though no band opened.

What you decode yourself is compared only with your own decodes. So an opening you hear is announced
as soon with a feed as without one, also when the others' reports do not change. It is announced
once, whether you or the feed showed it first, and goes on for as long as either shows it. While
that opening goes on there is no second alert, even if the band then rises much further. So a false
alert from a few chance reports can hide the real opening that follows.

A radio that is switched off does not count as hearing nobody. Nexus sees that when the sound from
it stops, or when rig control stops answering. If your sound interface keeps running without the
radio and you use no rig control, Nexus cannot tell. The other way around, if rig control fails and
the radio plays on, Nexus takes the radio for switched off while you decode nobody: after an hour
and a half or so of that with no feed connected, the next opening is listed but not announced.

Until the usual is known, a busy band is listed as open with the words "Active; whether it is
more than usual is not known", and there is no alert. Once the usual is known they become "Active, no more than usual"
or "More active than usual; since when is not known". A band stays listed while stations heard in
the last ten minutes show it, and for ten minutes more with the words "What showed it open is no
longer there; it may have closed" and the stations it last had. When an opening eases back and the
band still has stations enough to be listed, it reads "Active, no more than usual".

Nexus can say that only while it hears the band with all it had when the opening began. If you have
gone to another band or from FT8 to FT4 since, if a feed is gone, or if the radio is off, fewer
stations may only mean that Nexus hears less. The row then reads "Active; whether it is more than
usual is not known", and the band may be as open as before. Ten minutes after everything is back, or
after the PC wakes, Nexus can compare again. If the PC's clock was set back, it takes as long as it was
set back, and ten minutes more.

After the PC has slept, a band that opened
meanwhile is listed but not announced; new openings are announced again once you have heard nobody on
the band for five minutes, or once Nexus has been awake for ten minutes and has seen the band at its
usual.

**What you are not told of:**

- An opening in the first five minutes after you start Nexus, come to a band, or wake the PC. Nobody
  can say whether the band was open already. So on a band you look in on for less than five minutes at a
  time, no opening is announced by your own decodes.
- A second area while the band is open, or within 45 minutes: a band that fades and returns in that
  time is the same opening, wherever it returns to.
- What only others hear, in the first 40 minutes or so after Nexus starts or a feed is switched on.
- A rise that is small for the number of stations: from ten to twenty by your own decodes, or less
  than half as much again on a very busy band.
- An opening that shows only in reports of your own signal: stations far away hear you call, and you
  decode none of them, or hardly any. More power or another antenna on a band that was open all along
  looks the same, so the band is listed and there is no alert.

The detector is anchored to your station.
When a band opens, a rule-ordered
classifier labels the mechanism — **sporadic-E, F2/TEP, aurora** (with skip-hole
disambiguation), or **tropo** — and the **Openings** box shows the band, the direction
to point, the distance, how many stations there were in the last two hours and how long ago it
opened. The **Openings Log** keeps every opening from one session to the next; its length runs to the last
station heard.

The Openings box is on the **Propagation** board, and a tab away on **DX chase**, **Contest**,
**Band watch** and **6m/VHF**.

Your own contacts are not all it reads. With **Near-region opening watch** on in
[Settings ▸ Spots and alerts](settings-reference.md#propagation) (it starts on), Nexus also takes PSK
Reporter's reports with a station within 800 km (497 mi) of your grid on 40 m, 20 m, 17 m, 15 m,
12 m, 10 m, 6 m, 4 m and 2 m, so a band can read open around you before you have worked anyone.
The band advice and **Heard near you** read the same reports. Nexus asks PSK Reporter only for
the grid squares near you, never a band's whole worldwide stream, so it is sent only the reports
it uses. When the connection to PSK Reporter drops, Nexus waits a few seconds before trying
again, and longer each time up to two minutes, at a random point in each wait, so that every copy
of Nexus does not come back in the same second.

The boxes built from PSK Reporter's reports (Band Advisor, Bands for you, Openings, Getting Out,
Sporadic-E and Heard near you) carry the credit line the feed asks for under the box, and so
does the list that Settings' **Licenses** button opens: "Data from PSK Reporter by Philip Gladstone. Live spots from
mqtt.pskreporter.info by Tom Fanning M0LTE."

### Chase what's workable now

The **Chase** and **Chase Feed** panes fuse the [Needed board](needed-dx.md) with
band openness and timing: they surface the stations that are both *needed* and
*heard*, scored by need × openness × rarity × time-remaining. Each row has a
why-line and a ▶ **Work** button that QSYs and opens the right operating screen. Chase
leads with the top few; Chase Feed is the full ranked table.

Neither is on a factory board: those boards are about conditions, and the spots have their own
screens under **Hunt**. To have one on Conditions, pick **Chase** or **Chase Feed** in any box's
picker, or add it as a tab.

### Track propagation to a specific call

1. Click a station on the map, or a call in a box. The station is selected.
2. Open the **Selection** box (on DX chase it is the tab beside **Best times**). It shows detail
   on that station, with a **▶ Work** button.
3. For the bands, put **Band Outlook** in a box with the picker. With a station selected its
   heading becomes **Path to** that call, and it lists the modeled path: its MUF ceiling and how
   workable each band is.

With the P.533 engine, the default, Band Outlook also gives per-mode FT8/FT4/CW/SSB "workable
now" chips, and says whether the model favors the short or the long path and which way to beam.

Everything in those two boxes is *modeled*. The *observed* half is **Getting Out**, which lists
the stations that actually reported hearing you. **Path over the day** shows the same station's
path through the 24 UTC hours.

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
  log form, a grid they sent on the air, the callbook's answer, or your last contact with them
  from the same place (a contact with W1AW says nothing of where W1AW/KL7 is). If Nexus knows only
  their country, it says "center of … Rough." and asks the callbook once, after you asked for the
  answer, never when you just hover. If a station is in your own country and only the country is
  known, it gives no answer, because the center of your own country says nothing about where they
  are. For a ship or aircraft mobile it asks for their grid. You can always type a grid for the
  call. For a portable call (EA8/DL1ABC) the callbook often answers with the home call's record. If
  that address is in another country, Nexus leaves it out and uses the country center, marked
  Rough. If it is in the same country, Nexus uses it, and the answer says it is the home call's
  address and they may be elsewhere.
  Under 300 km there is no answer: that close, the model calls nearly every band open all day.
- **The model and your station.** It follows your prediction engine (P.533 by default), its month,
  the mode you picked (FT8, FT4, CW or SSB, starting from your radio's mode), and the power and
  antenna gain it assumed.

During a flare or a proton event, a band estimated to lose 10 dB or more right now is left out of
"Now", every such band, and the answer names the one it would have been. If every band is hit that
hard, it says "Not now". The chart and the later windows are not changed.

It never gives a percentage, and it never promises that the station is on the air. One line says
when the Spots board last saw them. That line comes from spots Nexus already has and changes no
ranking. Bands your license does not let you transmit on in that mode are left out of the answer
and dimmed in the chart. In these four modes VHF and up are not predicted. For meteor scatter on 6 m
and 2 m, choose **Meteors** (below).

In a wide box the band-by-hour chart sits beside the answer, and in a narrow one it goes below.
Above the chart, **Best**, **Short path** and **Long path** choose which way around it shows:

- **Best** takes the better of the two, hour by hour. An **L** in an hour means the long path is the
  better one: turn the antenna the other way. An hour with no letter is the short path, or either way.
- **Short path** and **Long path** show every hour for that one path, from the same prediction. If
  your prediction engine works out no long path (the fast heuristic does not), **Long path** is gray.

Point at an hour to read its band, time, word and path. The choice changes the chart only. "Now" and
the next good windows always go by the better path, because they answer whether you can work the
station at all; a window by the long path says so. Nexus keeps the choice until you close it.

The card's **See full day** opens Conditions in its own window with this call, so your operating
screen and its Stop TX stay where they are. If you have removed the box from that window's layout,
See full day puts it back.
Nothing in the box or the card transmits.

### Find the best hours for meteor scatter

Beside FT8, FT4, CW and SSB, the **Best times** box has a fifth choice, **Meteors**, with **6m** and
**2m** next to it. Type a call or a grid as before. With your radio in MSK144, the box and the card start
on Meteors. Otherwise they open as they always did. The band starts on 2m if your radio is on 2 m, and
on 6m if it is anywhere else.

The answer covers the 24 hours from now:

- **The distance.** About 500 to 1,600 km is good. A shorter path needs the beam lifted, because the
  trails are high. A longer one is slow and needs a low, clear take-off.
- **The hours.** This hour, the best hours and the poorest, in UTC and in your own time. Each hour is
  compared with the best hour of the same day: one of the best, good, fair or poor.
- **The side and the heading.** A meteor trail only works where it lies like a mirror between the two
  stations, and that is usually to one side of the direct line. The answer names the side with more of
  the trails and the hour it changes. It says "Point straight at them" unless turning both beams would
  add a quarter or more. Then it gives both headings. A turn helps only if the other station turns too.
- **The shower.** Within about a day of a big shower's peak, its name and its own hours on this path.
  Big means that the meteor calendar gives it 10 or more meteors an hour and a firm date for its peak.
  The hours are often not those when the shower stands highest, because meteors from overhead give
  little.

In the box, a bar for each UTC hour shows the whole day, with the side under it. Point at a bar to read
its hour. The card beside a call has the distance, the hours, the side and the heading.

There is no answer under 300 km, where a trail is nearly overhead, nor beyond what one trail can span:
about 2,200 km on 6 m and 2,100 km on 2 m. There is none either if Nexus knows only the station's
country, because a heading from the center of a country would be wrong. Look the station up or type
its grid.

**Honest limits.** This is a forecast from geometry and the meteor calendar. Nothing in it was heard on
the air, and it has not been checked against real contacts, only against published descriptions of when
and where meteor scatter works. It never says how many pings to expect. It takes a small beam 10 m up
at both ends, so it is too gloomy about the longest 6 m paths for a better station. Do not compare two
days or two seasons with it: it does not know how many meteors a day brings. South of the equator it is
less sure, because its figures for the southern sky mirror those measured in the north.

Nexus never turns your rotator for this and sends the heading nowhere: you turn the beam yourself.

The method follows Recommendation ITU-R P.843, with the everyday meteor sources from M. Campbell-Brown
(Icarus 196, 2008) and the showers from the International Meteor Organization's 2027 Meteor Shower
Calendar.

### Choose the prediction engine

In [Settings ▸ Spots and alerts](settings-reference.md#propagation),
**Prediction engine** selects **ITU-R P.533 (full physics, default)** or
**Modeled (fast heuristic)**. P.533 is the real circuit-reliability method (validated
against the ITU reference, ~0.1 s per prediction, and it uses your station power
and antenna gain). **Live spots always win over any model.** If P.533 cannot run,
the pane shows the heuristic's answer and says "modeled: P.533 could not run" where
the engine's name goes. A station on the heuristic moves to P.533 once when it
updates to the version that made it the default; set it back here and it stays.

## The NOW chips

The top bar carries the Conditions answers onto every screen: the **Band**, **Out** and **Need**
chips say whether the band is open, whether you are getting out and what you need, and the
**NOW** button opens the rest, with a pill for each live feed that tells "connected but quiet"
from "down", so a silent band never looks like a dead feed. The **Dashboard** button beside them
shows or hides [the Dashboard](#the-dashboard-beside-an-operating-screen).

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
- **The Band Advisor and the DXpedition cards' "work now" status still use the physics-lite heuristic**
  for a band nobody has been heard on; the Band Advisor
  says so in its caption.
- **Band Outlook's words under P.533 follow the modes a band carries** at its best
  hour: Excellent when SSB is usable on three days in four, Good for CW, Fair when
  FT8 is usable on half the days, Marginal at one day in ten. The outlook to DX
  reads the word a band reaches toward at least half the directions. Both are *models*; live spots
  override both.
- **Reach from here and Reach by band cover the first hop only.** No second hop, no E layer
  and no absorption are modeled, so a bar ends where one hop ends, not where the band stops.
- **Coming up is a forecast.** It is read off the band-by-hour model; nothing on it was heard.
- **There is no tropo forecast.** The Band ladder's tropo column reads "no data" unless an
  opening is heard.
- **VOACAP is not integrated.**
- **PSK Reporter's MQTT band topics carry no SNR**, so SNR-derived features
  degrade gracefully where the data isn't present.
- **The "getting out" inference is disabled on VHF**, where sporadic-E patch
  disjointness makes a region-reach claim invalid.

## Related guides

- [Boards](boards.md) — make, edit, tag, export and import boards
- [Needed — DX that's on the air now](needed-dx.md)
- [Spots](spots.md) — the same cluster/RBN traffic as a table, unranked
- [APRS](aprs.md) — the other map in the app, plotting the packet stations your
  own receiver decodes
- [Satellites](satellites.md)
- [DXpeditions](dxpeditions.md)
- [Settings reference](settings-reference.md)
