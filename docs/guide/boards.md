# Boards — arrange a screen your way

A **board** is the arrangement of panels on a screen: which panels are on it, where each stands
and how much room it gets. Every operating screen (FT8/FT4, Tempo, Phone, CW, RTTY, PSK, JTTY,
SSTV, APRS, JS8) and Satellites has a board, and Conditions and the side panel show **free
boards**. Nexus ships a factory board for each screen. You can copy one and make it yours, or
start from a blank one.

**Transmit controls are never on a board.** PTT, Send, Stop TX, Tune, the Tx1 to Tx6 messages
and every other control that keys or stops the transmitter belong to the screen's frame: the
transmit strip and the dock. They cannot be moved, hidden, exported or imported, and no board
you make or load can change where they are.

## The Boards menu

**Boards ▾** is in the screen's second row (on Conditions, in its own bar). It lists the
screen's factory boards and your own, with a tick on the one in use. Under the list:

| Entry | What it does |
|---|---|
| **Duplicate this board** | makes a copy of the board on screen as a board of your own, and switches to it |
| **New blank board** | makes an empty board. A screen keeps what it must have: an FT or digital board always has its radio line, and a Satellites board always has the Satellites table |
| **Rename…** | renames a board of your own |
| **Tags…** | says what a board of your own is for (see [Tags and the offer](#tags-and-the-offer)) |
| **Delete this board** | deletes a board of your own. A line offers **Undo** for a few seconds |
| **Export “name”…** | saves the board on screen as a file (see [Export and import](#export-and-import)) |
| **Import a board…** | adds a board from a file |
| **Edit this board…** | starts editing (see below) |
| **Open in a window** | a free board of your own in a window of its own |
| **Restore factory board** | switches back to the factory board. Your boards are kept |

Factory boards cannot be renamed, tagged or deleted. Editing a factory board makes a copy of it
that is yours; the factory board is unchanged.

Boards do not change while the radio is transmitting. A switch, an edit or an import waits until
the transmission ends. While a contest is running the FT screen's boards are locked until you
unlock them.

## Editing a board

**Boards ▾ ▸ Edit this board…** puts an edit bar in the second row and a handle on every panel.
Changes are saved as you make them; **Done** leaves editing.

- **＋ Add panel** opens the list of panels this board can hold, in groups, with a search box.
  Click a panel to add it, or drag it onto the board.
- **Move** a panel by dragging its handle. As you drag, the place it would go lights up: above
  or below another panel, as a tab beside it, in half of its column, or along an edge of the
  board. A drop that would leave a panel narrower than it can be is refused, and the bar says
  why.
- **Resize** by dragging the divider between two columns, two rows or two panels in a stack.
  Columns snap to a 24-unit guide. The divider under the head (on a screen with a transmit
  strip) sets how tall the area above the strip is.
- **Remove** a panel with the ✕ on its handle. A line offers **Undo**.
- **⚙** on a panel's handle, where it has one, holds that panel's own options (its text size,
  for example).
- **Undo** and **Redo** step through your changes. **Revert** puts the board back as it was when
  editing began.
- **Use at every size.** Moving and resizing apply to the window size you are looking at, so a
  board can be arranged differently on a small window and a large one. Adding and removing a
  panel apply at every size. **Use at every size** copies the arrangement on screen to all sizes.

With the keyboard: Tab reaches a panel's handle and the arrow keys go from panel to panel.
Enter picks the panel up, the arrow keys then choose among the places it can go, Enter drops it
and Esc puts it back. Shift with the arrow keys resizes, Delete removes, Ctrl+Z undoes and
Ctrl+Shift+Z redoes. The editor uses no key that operates the radio:
**Esc still stops the transmitter** while you are editing, exactly as it does at any other time.

What stays put:

- **The radio line** on FT and the digital screens can be moved and resized, never removed. A
  board that arrives without it (from a file, say) gets it back at the top.
- **The Satellites table** stays at the top left of the Satellites board, alone in its place.
  Nothing can be put above it, to its left or in a tab with it, so its controls, the **■** that
  stops a running track among them, are always where you expect them. While you edit that board
  the table stays live, and the Add panel list opens beside the board, not over the table.

## Free boards

A free board has no transmit strip and no dock, and cannot hold a panel that transmits.
Conditions and the side panel show free boards, and **Boards ▸ Open in a window** gives a free
board of your own a window to itself, for a second monitor. The window remembers where you put
it and how big it was; if that monitor is not connected next time, it opens on one that is.
**Esc in a board's window stops the transmitter**, as it does in the main window.

## Tags and the offer

**Boards ▸ Tags…** lets you say what a board of your own is for: **Contest**, **POTA/SOTA
activation**, **Satellite pass**, **DX chase**, **Field Day**. Up to four. The tags are shown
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

**Boards ▸ Export “name”…** saves the board on screen as `name.nexus-board.json`, where you
choose. The file holds the board: its panels, where they stand, their sizes, and the options a
panel marks as worth sharing. It holds no callsign, no password or key, no log data and no
window position.

**Boards ▸ Import a board…** opens a file and shows what it is before anything is added: which
Nexus saved it, which screen it is for, the panels on it, **every panel left out and why**,
anything that was moved or adjusted, and its tags, which you can change. Then **Add to my
boards** or **Add and switch to it**.

- A board made for another screen is added to that screen's boards and is not shown on the
  screen you opened it from.
- A panel that could transmit is left out of a free board, and named.
- A Satellites board must have the Satellites table at its top left. A file without it can only
  be added to your free boards.
- A file is refused whole, with nothing imported, if it is not a Nexus board file, if it was
  made by a newer Nexus, or if it asks for a transmit control as a panel.
