# Coming from 1.25 — where things went

Nexus 1.26 redrew every screen. Everything 1.25 did is still here, and some of it moved. This
page lists each move: what the thing is, where it was, and where it is now. Open it when a
control you knew is not where your hand goes.

The app carries the same table. The first time the new layout starts on a computer that ran
1.25 or earlier, **Welcome to the new Nexus** opens once, with the moves for the screen you are
on listed first. Open it again at any time from **Help ▸ Welcome**. Help is in the row under
the top bar.

![The Welcome to the new Nexus dialog, with the Where things went table open on the FT8 and FT4 group.](../img/manual/shell-welcome.webp)
*The welcome screen in Nexus 1.26.0-beta.7, opened from the FT screen. Nothing on it keys the
radio, and transmit is off, as at every start.*

## The tour

### The frame, on every screen

The rail down the left side and the old top bar are gone. One bar runs across the top, and a
second row under it belongs to the area you are in.

![The left end of the top bar and the row under it: the callsign, the eight areas with Operate chosen, and Operate's sections with FT chosen.](../img/manual/shell-areas.webp)
*The areas (top) and the sections of the Operate area (under them), in Nexus 1.26.0-beta.7.*

| What | Where it was | Where it is now |
|---|---|---|
| The sections | The rail down the left side | Eight areas in the top bar: **Operate**, **Conditions**, **Hunt**, **Log**, **Events**, **Station**, **Networks**, **Settings**. Each area lists its sections in the row below and reopens where you left it. |
| The NOW chips (band, getting out, needs, feeds) | Their own line under the top bar | In the top bar. On a full bar they are behind the **NOW** button. |
| The operating-mode badge | The foot of the rail | The top bar, beside the clock |
| Help, Field and the RX level | The top bar | The row under it |
| The slot timing: the countdown, the clock check and DT | The top bar | The row under it |

Which section is in which area:

| Area | Sections |
|---|---|
| **Operate** | Phone, CW, FT, Tempo, RTTY, PSK, JTTY, SSTV, APRS, JS8 |
| **Conditions** | Conditions |
| **Hunt** | Needed, Spots, DXped, Satellites |
| **Log** | Logbook, Awards, Stats |
| **Events** | Contest, POTA/SOTA, Calendar |
| **Station** | Memories, Repeaters, Report card |
| **Networks** | Mail, hidden for now (see the [Mail guide](mail.md)) |
| **Settings** | Settings |

Satellites starts under Hunt. Once you have starred a satellite it gets its own area in the top
bar, after Hunt.

![The right end of the top bar: the RX lamp, the dial and mode, the CAT pill, the Band, Out and Need chips, the NOW button, the Dashboard button, the mode badge, the UTC clock and the layout button.](../img/manual/shell-now.webp)
*The right end of the top bar in Nexus 1.26.0-beta.7.*

![The right end of the row under the top bar on the FT screen: the settings gear, Help, Field, the slot timing, Radio, Classic and Roster, Arrange, Boards, Panels, Map, the pop-out button and the RX level.](../img/manual/shell-tools.webp)
*The tools of the FT screen, at the right end of the row under the top bar.*

### Every operating screen

| What | Where it was | Where it is now |
|---|---|---|
| Stop TX, Tune, ATU and TX On/Off on the operating screens | A different place on each screen | One transmit strip under the waterfall or scope, the same on every operating screen |
| TX Off, Tune, Stop TX and Hold Tx on the screens without a cockpit | The top bar | The right end of the row under it |
| RIT and XIT | Buttons on the radio line | **More ▾**, first on the radio line, on laptop and Full HD windows. A dot on the dial shows one that is on. |

### FT8 and FT4

| What | Where it was | Where it is now |
|---|---|---|
| Recalling a favorite memory by key | Ctrl+1 to Ctrl+9 | Ctrl+Shift+1 to Ctrl+Shift+9. Ctrl+1 to Ctrl+6 now send FT's Tx rows. |
| The FT8, FT4 and FT2 mode buttons | The top bar, on every screen | The radio line at the top of the FT screen. The other modes are in **More modes** beside them. |
| The Tx cycle (even, odd or auto) | The top bar | The period button in the transmit strip |
| Tx1 to Tx6 and the DX call and grid boxes | The Tx messages pane, in the Classic layout only | The dock at the foot of the FT screen, on every board |
| The FT station tools: recording, Hound, the decode source and spotting a call | Buttons on the FT screen | The **Radio** menu in the row under the top bar; buttons on the radio line on a wide window |

**The keyboard change is the one move that sends something.** On the FT screen, Ctrl+1 to
Ctrl+6 now send Tx1 to Tx6. If your fingers know Ctrl+1 as "go to my first memory", learn
Ctrl+Shift+1 before you next operate.

### Phone and CW

| What | Where it was | Where it is now |
|---|---|---|
| The Phone and CW screens | One arrangement at every window size | Two arrangements: **Console** on a wide window, **Strip** on a narrower one. Nexus picks by the window, and either can be picked by hand. |
| Band activity on Phone and CW | A pane of its own | Markers on the band displays of the two VFOs, with the same click |

### Settings and the Dashboard

| What | Where it was | Where it is now |
|---|---|---|
| The tabs of Settings | Across the top, on two lines | One list down the left side, in four groups |
| The settings of the digital modes | One tab, named Digital | Six tabs: FT8 and FT4, RTTY and PSK, JS8, SSTV, APRS and Weak signal |
| Your callsign, grid and license | Station | **You** |
| The receive audio on this computer, and the computer's microphone | Radio | The foot of **Radio**, under **This computer** |
| Tx Watchdog, Tune power, station power, the power caps, the amplifier, and who may key the radio | FT8 / FT4 and Radio | **Power and safety** |
| The rotator | Radio | **Antenna and rotator** |
| LoTW, eQSL, QRZ, ClubLog and the other services; the callbook | Services; Logbook | **Uploads and lookups** |
| WSJT-X UDP, N3FJP, N1MM+, DXKeeper, Ham Radio Deluxe, and sharing the radio with other programs | Services and Radio | **Other programs** |
| PSK Reporter, the DX cluster, the prediction engine, the Open Spotting Network | Services and App | **Spots and alerts** |
| The palettes of the waterfalls, and the Logbook globe | Appearance | **Maps and waterfall** |
| The theme, the colors, the text size | Appearance | **Look** |
| Features, updates, Backup & reset, the logs for fault finding | App and Services | **Nexus itself** |
| Dashboard | Beside the screen only on a window 1600 px wide or more | Beside the operating screen at every window size; a narrow column on a small window |

The Settings tabs, in their groups:

| Group | Tabs |
|---|---|
| **My station** | You, Radio, Power and safety, Antenna and rotator |
| **Modes** | FT8 and FT4, Phone, CW, RTTY and PSK, JS8, SSTV, APRS, Weak signal, Satellites, Contests |
| **Log and network** | Logbook, Uploads and lookups, Spots and alerts, Other programs, Remote |
| **Nexus** | Look, Maps and waterfall, Nexus itself |

No setting was removed, and none changed its value. The search box in Settings
(**Find a setting…**, Ctrl+K) finds a setting by its old tab's name as well as by its own.
Each one is in the [Settings reference](settings-reference.md). The gear in the row
under the top bar opens Settings at the settings of the screen you are on.

### Other screens

| What | Where it was | Where it is now |
|---|---|---|
| Conditions | One screen with a layout menu | A set of boards, each for one question. Pick one in the board bar at the top of the screen. |
| The tools of the Logbook | A row of buttons across its header | Four groups in its toolbar: **Import**, **Export**, **Sync** and **Tools**. **Upload to LoTW** and **Log QSO** stay as buttons. |
| Satellites | The Hunt area | Its own area in the top bar, after Hunt, once you have starred a satellite. Until then it stays under Hunt. |
| Sked with a station | A fold-out under the schedule | A tab of the schedule pane, beside the schedule |
| A DXpedition's details, website, alarm and chase star | Each entry of the list | The panel beside the time line; pick an operation to show it |
| The APRS beacon | A block on the APRS screen | One line in the dock; its notes are behind **Edit ▴** |

## Core workflows

### Find a section you used to reach from the rail

1. Look up the section's area in the table under [The frame](#the-frame-on-every-screen).
2. Click the area in the top bar. The area opens on the section you last used there, and its
   sections are listed in the row below (Conditions has no row: it opens on its one page).
3. Click the section in that row.

Resting the pointer on an area for a moment, or pressing the down arrow on it, opens a list of
its sections, so any screen is one move away.

### Put the screen back the way you had it

1. Open **Boards ▾** in the row under the top bar. The list shows the screen's factory boards
   and any of your own.
2. Pick a board. On the FT screen, **Classic** is the WSJT-X arrangement and **Roster** puts
   the Call Roster first.
3. To change one, choose **Duplicate this board**, then **Arrange**. [Boards](boards.md) covers
   moving, resizing, adding and removing panels.

### Keep the UI scale you had

The new layout fits a window at 100%, so a UI scale tuned for the old layout is put back to the
default at the first start. The welcome screen says so under **Changed on this computer**, with
**Keep my old settings** beside it. Press it there if you want the old values back.

### Choose how much is on screen

1. Press the button at the right end of the top bar. It switches between **Full** and
   **Simple**.
2. Look at the screen. Simple shows less, at full size; what it leaves out is one press away.

The same choice is in [Settings ▸ Look ▸ Workspace](settings-reference.md#workspace).
Each layout keeps its own boards and UI scale.

## Honest limits

- **This page lists moves, not new features.** What 1.26 added is in the release notes, which
  the welcome screen links.
- **The welcome screen opens by itself once per computer**, and never over a running contest or
  a transmission; it waits for the next start. After that it is under Help ▸ Welcome only.
- **Chapters of this guide written before 1.26 still describe the old places** until each is
  revised. Where a chapter and this page disagree about where a control is, this page and the
  app's own welcome table are right.
- **Mail is the Networks area's only screen so far**, and it is hidden for now (see the
  [Mail guide](mail.md)), so Networks is grayed in the bar.

## Related guides

- [Boards](boards.md) — arrange a screen your way
- [Operate — FT8/FT4 digital](operate-digital.md) — the FT screen as it is now
- [Quick start](../quick-start.md) — a new install, from the setup wizard to a first contact
- [Settings reference](settings-reference.md)
