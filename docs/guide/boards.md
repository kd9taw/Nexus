# Boards — arrange a screen your way

A **board** is the arrangement of panels on a screen: which panels are on it, where each stands
and how much room it gets. Every operating screen (FT8/FT4, Tempo, Phone, CW, RTTY, PSK, JTTY,
SSTV, APRS, JS8) and Satellites has a board, and Conditions and the side panel show **free boards**.
Nexus ships a factory board for each screen. You can copy one and make it yours, or
start from a blank one.

**Transmit controls are never on a board.** PTT, Send, Stop TX, Tune, the Tx1 to Tx6 messages
and every other control that keys or stops the transmitter belong to the screen's frame: the
transmit strip and the dock. They cannot be moved, hidden, exported or imported, and no board
you make or load can change where they are.

## Where the board tools are

On an operating screen the board tools are at the right of the screen's second row, the row
under the top bar:

![The right end of the row under the top bar on the FT screen: Classic and Roster, a board of the operator's own called My Roster, the Arrange button, Boards, Panels, Map, the pop-out button and the RX level.](../img/manual/boards-tools.webp)
*The board tools on the FT screen in Nexus 1.26.0-beta.7, on a window 1920 wide. **My Roster**
is a board of the operator's own.*

| Control | What it does |
|---|---|
| **Classic**, **Roster** (FT) | the screen's factory boards, one click each. Phone and CW show **Auto**, **Console** and **Strip** here: the arrangements of their factory board |
| the name of a board of yours | the board of your own you last used on this screen |
| **⠿ Arrange** | starts arranging the board on screen (see [Arrange](#arrange-move-resize-add-and-remove)) |
| **Boards ▾** | the list of boards and everything done to a board |
| **⊞ Panels** | shows and hides the panels of the board (see [Showing and hiding panels](#showing-and-hiding-panels)) |

The row never wraps, because the transmit strip stands right under it. On a laptop-sized
window (narrower than about 1600 px at the UI's own scale) it shows less: **Arrange** and the
button for your own board are not drawn, and **Boards ▾** is its arrow alone. Everything is
still in the **Boards ▾** menu: your board is in its list, and **Edit this board…** is the same
thing as **Arrange**.

Satellites has **Arrange** and **Boards ▾** too. Conditions has **Boards ▾** in its own bar.

## The Boards menu

**Boards ▾** lists the screen's factory boards and your own, with a tick on the one in use. A
board of yours says where it came from (**From Roster**) and shows its tags.

![The Boards menu on the FT screen with a board of the operator's own in use: the factory boards Classic, Roster and Simple, My Roster ticked and marked From Roster, then Duplicate this board, New blank board, Rename, Tags, Delete this board, Export, Import a board, Edit this board, Lock layout and Restore factory board.](../img/manual/boards-menu-own.webp)
*The Boards menu in Nexus 1.26.0-beta.7 with a board of the operator's own on screen.*

Under the list:

| Entry | What it does |
|---|---|
| **Duplicate this board** | makes a copy of the board on screen as a board of your own, and switches to it. A copy of Roster is named **My Roster** |
| **New blank board** | makes an empty board. A screen keeps what it must have: an FT or digital board always has its radio line, and a Satellites board always has the Satellites table |
| **Rename…** | renames a board of your own |
| **Tags…** | says what a board of your own is for (see [Tags and the offer](#tags-and-the-offer)) |
| **Delete this board** | deletes a board of your own. A line offers **Undo** for ten seconds |
| **Export “name”…** | saves the board on screen as a file (see [Export and import](#export-and-import)) |
| **Import a board…** | adds a board from a file |
| **Edit this board…** | starts arranging; the same as the **Arrange** button |
| **Lock layout** | on a board of your own: panels then move and resize only in Arrange (see [Moving panels without Arrange](#moving-panels-without-arrange)) |
| **Open in a window** | a free board of your own in a window of its own |
| **Restore factory board** | switches back to the factory board. Your boards are kept |

Factory boards cannot be renamed, tagged or deleted, and the menu says so beside each of those
entries while a factory board is on screen. Arranging a factory board makes a copy of it that
is yours; the factory board is unchanged. A screen keeps up to 24 boards of your own.

**The Simple board.** FT, Phone and CW each have a factory board called **Simple**. It is the
board those screens show in the Simple layout (the **Full / Simple** button at the right end
of the top bar) until you pick another, and it is in the Boards list in both layouts, so you
can pick it in Full too.
It is in the list only; it has no button in the row.

Boards do not change while the radio is transmitting. A switch, an edit or an import waits until
the transmission ends. While a contest is running an operating screen's boards are locked until you
unlock them (**Unlock boards for this contest**, at the top of the menu).

## Arrange: move, resize, add and remove

There are three ways in, and they do the same thing:

- the **⠿ Arrange** button beside **Boards ▾**;
- **Boards ▾ ▸ Edit this board…**;
- a double-click on the empty part of any panel's title bar (not on a button in it).

The screen's second row then shows the edit bar where the section names were, and every panel
gets a title bar of its own with its name, whether it is a **strip** (as tall as what it holds)
or a **feed** (a list that shares the height), and its buttons. The transmit strip and the dock
get none: they are not part of the board. Changes are saved as you make them; **Done** leaves.

![The FT screen in Arrange: the edit bar in the second row with Editing board, the board's name, Use at every size, Add panel, undo, redo, Revert and Done; a title bar on the Radio line, the Waterfall, Call Roster, Callsign card, Band Activity and Rx Frequency; Band Activity selected, with a handle on its left edge, its bottom edge and its corners; the transmit strip and the dock unchanged.](../img/manual/boards-arrange.webp)
*Arrange on the FT screen in Nexus 1.26.0-beta.7, with made-up callsigns. Band Activity is
selected: its title bar reads 11 of 24, its width in the board's 24 units.*

Arranging a factory board changes nothing until your first change. That change makes a board of
your own from it (**My Roster** from Roster), switches to it and says so in a line with
**Undo**; the factory board stays as it was.

### The edit bar

| Control | What it does |
|---|---|
| **＋ Add panel** | opens the list of panels this board can hold |
| **↶** and **↷** | Undo and Redo, through the changes of this visit |
| **Revert** | puts the board back as it was when you began |
| **Use at every size** | copies the arrangement on screen to every window size (see [Window sizes](#window-sizes)) |
| **Done** | leaves Arrange. Nothing is asked; the changes are already saved |

### Move a panel

Press on a panel's title bar and carry it. A box follows the pointer and says in words what
letting go will do:

| Drop it on | What happens |
|---|---|
| the left or right of another panel | it stands beside that panel |
| the top or bottom of another panel | it stacks above or below it |
| the **middle** of another panel | the two swap places |
| another panel's title bar | the two share one place as tabs |
| an edge of the board | it gets a column or a row of its own there |

![A panel being carried in Arrange: the Call Roster is covered by a box that reads Swap with Call Roster.](../img/manual/boards-drag-swap.webp)
*Rx Frequency carried over the middle of the Call Roster. Letting go here swaps the two.*

A drop that would leave a panel narrower than it can be is refused, and a line says why. Esc
while you carry puts the panel back.

### Resize a panel

Click a panel to select it. It then shows a handle on each edge and each corner that can move.
Drag one:

- An edge moves only that panel and the panels it touches. They give way in turn, down to the
  narrowest each can usefully be. Hold **Shift** to move the whole line instead.
- A corner moves two edges at once.
- Edges snap to lines that are already on the board. Widths are counted in 24 units across the
  board, and heights in twelfths of the room a list shares with its neighbor.
- While you drag, a badge on the handle reads both sides of the edge, by name.
- A strip is as tall as what is in it, so its top and bottom handles are hollow and say
  **Fixed height**. The **Callsign card** on the FT screen is the exception: drag the handle on its
  lower edge (its upper one where the card is the last panel of its column) and it stays that tall
  for every station, so the list under it never moves when you pick another. It goes from 60 % to
  200 % of its usual height, and it is never more than half the window. At its usual height the
  date, band and mode of your last contact with the station, straight under the name and call, are
  in view; set much lower, you may have to scroll to them. The one-line card over the Call Roster
  on a laptop-sized window keeps its one line.

![The left edge of Band Activity being dragged in Arrange: a badge on the handle reads Band Activity 13 · Call Roster 11.](../img/manual/boards-resize.webp)
*Dragging the edge between Call Roster and Band Activity. The badge says what letting go would
leave: 13 units for Band Activity and 11 for the Call Roster, of 24.*

On a screen with a transmit strip, the divider under the waterfall or scope sets how tall the
area above the strip is.

### A panel's buttons: ⚙, ⋯ and ✕

- **⚙**, where a panel has one, holds that panel's own options. Band Activity offers **Form: full**
  and **Form: compact**, the **Text size** of its decodes and **Bold**, for example. On the FT
  screen the **Callsign card** offers **Close up when nobody is picked**, off as it comes (below).
- **⋯** lists everything a drag can do, for the keyboard, a high zoom or an unsteady hand:
  **Move…** (pick the panel up and choose a place with the arrow keys), **Swap with ▸** (the
  other panels, by name), **Size…** and **Remove**.
- **✕** removes the panel. A line offers **Undo**.

![The ⋯ menu of Band Activity in Arrange: Move with the hint Enter, Swap with opened to a list of Call Roster, Callsign card and Rx Frequency, Size, and Remove with the hint Del.](../img/manual/boards-panel-menu.webp)
*A panel's ⋯ menu, with **Swap with** open.*

**The Callsign card can make room.** With **Close up when nobody is picked** on, the FT screen's
Callsign card goes when no station is picked and no contact is running, and the lists beside or
under it get its room. It comes back, as tall as you set it, when you pick a station or a contact
starts. It never comes or goes under your mouse, because a double-click calls the station it lands
on: it waits until the mouse has been still for half a second and your last click is a second old,
and while the mouse is on a list that the card would move, it waits until you move the mouse away.
So after one click in the list under or over the card, move the mouse off that list to see the card. As a
tab it always stays. To have it stay put again, open **Edit this board…**, where the card is always
drawn, and turn the switch off.

**Size…** opens a small dialog with **−** and **+** for the width and the height, a box to type
the width in, the size in units and percent, and the narrowest and widest the panel can be on
this window.

![The Size of Band Activity dialog: Width with minus and plus buttons and a box reading 11, 11 of 24 (46 %), Narrowest here 5, widest 18 of 24; Height 10 of 12 (83 %) with minus and plus; and Done.](../img/manual/boards-size.webp)
*The Size dialog in Nexus 1.26.0-beta.7.*

### Add a panel

**＋ Add panel** opens the list of panels this board can hold, in groups, with a **Find a panel**
box. Each line says what the panel shows, whether it is a strip or a feed, and the least width
it needs. A panel already on the board is marked **✓ on board**. Click a panel to add it, or
drag it onto the board.

![The Add a panel list open at the right of the FT board in Arrange: a Find a panel box, then Radio and scope with Band Scope, Radio, RF scope, TX Meters large and Waterfall, and This mode's panels with Band Activity, Call Roster and Needed on this band; panels already placed are marked on board.](../img/manual/boards-add-panel.webp)
*The Add a panel list on the FT screen in Nexus 1.26.0-beta.7.*

### Window sizes

Moving and resizing apply to the window size you are looking at, so a board can be arranged
differently on a small window and a large one. Adding and removing a panel apply at every size.
**Use at every size** copies the arrangement on screen to all sizes.

When the window is too narrow for a board's columns (at a high zoom, say), Nexus draws the board
with its columns merged. The edit bar then says **This window is showing a narrower arrangement**
and offers **Arrange for this size**: what is on screen becomes this window size's
own arrangement, and every handle then works on what you see. Your wider arrangement is kept
for wider windows.

### With the keyboard

Tab reaches a panel's title bar and the arrow keys go from panel to panel. Enter picks the panel
up, the arrow keys then choose among the places it can go (a swap is one of them), Enter drops it
and Esc puts it back. Shift with the arrow keys resizes, Delete removes, Ctrl+Z undoes and
Ctrl+Shift+Z redoes. The editor uses no key that operates the radio:
**Esc still stops the transmitter** while you are arranging, exactly as it does at any other time.

### What stays put

- **The radio line** on FT and the digital screens can be moved and resized, never removed: it
  has no ✕. A board that arrives without it (from a file, say) gets it back at the top.
- **The Satellites table** stays at the top left of the Satellites board, alone in its place.
  Nothing can be put above it, to its left or in a tab with it, so its controls, the **■** that
  stops a running track among them, are always where you expect them. While you arrange that
  board the table stays live, and the Add a panel list opens beside the board, not over the table.

### When Arrange waits

Nothing on a board moves while you are transmitting, or while TX is on and waiting to send (FT8
with TX enabled, waiting for its slot, say). Arrange does not open then; if it is already open,
its handles pause and the edit bar says why, and an **Undo** pressed then waits until TX is
off. **Done** always leaves.

## Moving panels without Arrange

On a **board of your own**, panels also move and resize without entering Arrange:

- Carry a panel by its title bar. The same box follows the pointer and says what the drop will
  do. Only the empty part of a title bar carries a panel, never a button in it, and only once the
  pointer has traveled a few pixels.
- Point at a panel and thin handles appear in the gaps beside it. Drag one to resize.

Each change shows one line with **Undo**.

![A board of the operator's own outside Arrange: Rx Frequency carried by its title bar over the lower part of the Call Roster, where a box reads Below Call Roster.](../img/manual/boards-carry.webp)
*Carrying Rx Frequency on a board of the operator's own, outside Arrange.*

This is off in three cases:

- **On a factory board.** A factory board changes only in Arrange, where your first change makes
  your own copy.
- **Above the transmit strip.** The radio line, the waterfall and the scope are arranged only in
  Arrange, so that Stop TX never moves under your hand.
- **While transmitting, while TX is on, or while a contest holds the boards.** A drag under way
  ends the moment any of them begins. With TX on, a line says **TX is on: panels move when you turn TX off**.

**Boards ▾ ▸ Lock layout** turns it off for that screen in this window, for a board you do not
want to nudge by accident. The entry shows a tick while it is on. Arrange still works.

## Showing and hiding panels

**⊞ Panels** lists the panels the screen's board can show, each with a tick box. Untick one and
it leaves the screen, and its neighbors take the room; tick it to bring it back. The **✕** in a
panel's own title bar does the same as unticking it.

![The Panels menu open on the FT screen's Roster board: tick boxes for Dashboard rail, Waterfall, RF scope, Call Roster, Band Activity, Rx Frequency, Needed on this band, Stations, Callsign card, Stats, Recent contacts, TX Meters with the note readings appear on transmit, and TX Meters large; then Undo last change and Reset layout.](../img/manual/boards-panels-menu.webp)
*⊞ Panels on the FT screen's Roster board in Nexus 1.26.0-beta.7.*

- A line under an entry says why a ticked panel may have nothing on screen right now (**TX Meters**:
  readings appear on transmit).
- **Undo last change** puts the layout back as it was before the last tick. **Reset layout**
  shows the stock set of panels again.
- When you have hidden panels, the button counts them: **⊞ Panels · 2 hidden**.
- Click anywhere outside the menu to close it.

No transmit control is in this list, on any screen: Stop TX, Tune, PTT and the rest belong to
the frame and cannot be unticked.

⊞ Panels chooses among the panels a screen already knows. To put a panel in a different place,
give it a different size, or add one that is not in the list, use Arrange. On Conditions, a
board of your own has no ⊞ Panels: its panels are added and removed in Arrange.

## Free boards

A free board has no transmit strip and no dock, and cannot hold a panel that transmits.
Conditions and the side panel show free boards, and **Boards ▾ ▸ Open in a window** gives a free
board of your own a window to itself, for a second monitor. The window remembers where you put
it and how big it was; if that monitor is not connected next time, it opens on one that is.
**Esc in a board's window stops the transmitter**, as it does in the main window.

## Tags and the offer

**Boards ▾ ▸ Tags…** lets you say what a board of your own is for: **Contest**, **POTA/SOTA activation**,
**Satellite pass**, **DX chase**, **Field Day**. Up to four. The tags are shown
beside the board in the Boards list.

When a tagged activity starts, and a board of the screen you are on carries its tag, the second
row shows one line: for example **Contest started · Use “Contest run”? [Switch] [Not now]**.
Nothing switches by itself. The line appears once per start, takes no keyboard focus, and never
appears while you are transmitting. It goes when you answer it or when the activity ends.

What counts as a start: a contest begins running; Field Day mode is switched on; a POTA/SOTA
activation begins; a satellite track is armed. **DX chase** is a label only and is never offered.
An activity that is already under way when you open Nexus has not started, so nothing is offered
for it; the next one that starts is.

At the start of a contest, **Switch** on the contest's own offer is the one board switch allowed
while the contest's lock is on.

## Export and import

**Boards ▾ ▸ Export “name”…** saves the board on screen as `name.nexus-board.json`, where you
choose. The file holds the board: its panels, where they stand, their sizes, and the options a
panel marks as worth sharing. It holds no callsign, no password or key, no log data and no
window position.

**Boards ▾ ▸ Import a board…** opens a file and shows what it is before anything is added: which
Nexus saved it, which screen it is for, the panels on it, **every panel left out and why**,
anything that was moved or adjusted, and its tags, which you can change. Then **Add to my boards**
or **Add and switch to it**.

- A board made for another screen is added to that screen's boards and is not shown on the
  screen you opened it from.
- A panel that could transmit is left out of a free board, and named.
- A Satellites board must have the Satellites table at its top left. A file without it can only
  be added to your free boards.
- A file is refused whole, with nothing imported, if it is not a Nexus board file, if it was
  made by a newer Nexus, or if it asks for a transmit control as a panel.
