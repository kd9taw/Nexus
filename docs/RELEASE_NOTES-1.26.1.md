# Nexus 1.26.1

A new look for the whole station. Every screen has been redrawn, you can build boards of your own, and the
operating screens now share one layout from FT8 to SSTV. Everything 1.25.1 did is still here; some of it has moved,
and a welcome screen on first launch shows you where. This release also carries a long list of fixes made during
the 1.26 betas.

## What changed at the operating position

- **One bar across the top, no left rail.** The bar holds your callsign, the eight areas (Operate, Conditions, Hunt,
  Log, Events, Station, Networks, Settings), the TX lamp, the dial and mode, CAT and UTC. A second row lists the
  sections of the area you are in, with that screen's own tools at its right end. Rest the pointer on an area to see
  its sections.
- **Every operating screen is laid out the same way.** The radio line and the waterfall or scope at the top, the
  transmit strip under them, your panes in the middle, and the TX dock at the foot: PTT, Stop TX, Tx1 to Tx6 and the
  macros. Stop TX and PTT are never panes, so rearranging a screen never moves them.
- **Boards.** Each screen opens on a board made for its window size, and **Boards ▾** lets you duplicate one and
  make it yours: drag a panel by its title bar to move it, drag an edge to resize it, or use **Arrange**. Every drag
  also has a menu and keyboard twin with numbers. Boards can be exported and shared as files, and tagged so Nexus
  offers one when a contest, an activation or a pass starts.
- **Conditions is a set of boards that each answer one question:** DX chase, POTA/SOTA, Contest, Satellites, Band
  watch and Propagation, with 6m/VHF and Rove/portable under More. Each says its answer in a sentence first.
- **Laptops stay at 100 %.** A window 1280 px wide or more is no longer shrunk; it gets a layout drawn for its size.
  A **Simple** layout for small screens (the button at the right end of the top bar) shows less at full size.
- **Settings is one list of tabs down the left,** with its sections as cards.
- **FT8 and FT4 have WSJT-X's keyboard.** Ctrl+1 to Ctrl+6 now send the Tx messages, as in WSJT-X, so a favourite
  memory is now **Ctrl+Shift+1** to **Ctrl+Shift+9** (Cmd+Shift on a Mac). Alt+N, Alt+H, Alt+T and the other WSJT-X
  keys work on the FT screen.
- **Every predicted or scheduled time shows UTC and your local time side by side.** Log times stay in UTC.
- **The analog meter needles swing like a real meter's,** quick up and slow down.

## Notable fixes and changes

- **Split Operation None and Fake It no longer stop TX with "PTT REFUSED" on a slow CAT link.** Since 1.25.1 Nexus
  sent the radio a split-off command before each over and refused the over when it was not answered in time. It now
  treats the radio's SPLIT as WSJT-X does. With None, make sure the radio's SPLIT is off. Tested in software only.
- **Nexus's beeps no longer go out on the air.** No Nexus beep plays while the radio is transmitting, and none plays
  through a sound card a radio transmits from. Alert sounds now have a volume, a choice of tone and their own beep
  switches.
- **FT8 band changes leave a Yaesu in DATA,** and going back to FT8 goes to the FT8 frequency.
- **An Icom's Po and ALC meters keep up with your voice on SSB,** and COMP shows the radio's own 0 to 10 step.
- **No more stale decodes sent to PSK Reporter** when the radio's sound card stops, and spots carry the period's start
  time as WSJT-X's do.
- **MSK144 decodes again,** and an FT2 over keys on time on a slower computer.
- **FT8 and FT4 contests log the signal reports and the frequency of each contact,** and a double-click in a contest's
  run works the station in the contest.
- **The waterfall and scopes keep their pace** on a busy band and on a large screen.
- **CAT follows your radio when Windows gives its USB port a new COM number,** and no longer jumps onto a PTT or CW
  key cable when the radio's port drops out.
- **The Linux .deb packages install the sound library Nexus needs,** and the release page says which .deb is yours.
- **The diagnostic log no longer shows your computer account name** and masks more kinds of password and key.

## New, and off until you turn it on

- **The Open Spotting Network**, an open amateur radio research project on propagation and on the chance that a call
  ends in a contact. Nothing is sent until you turn it on, on its page in the welcome or in Settings ▸ App ▸ Open
  Spotting Network, and that page says exactly what taking part sends.
- **One station log for several computers** (Settings ▸ App ▸ Shared station log), for Field Day, a club station or
  a multi-op contest.
- **Mail: Winlink email over the internet** (Settings ▸ App ▸ Features), not yet tested against a live Winlink
  server.

## On first launch

- **Welcome to the new Nexus** opens once. **Where things went** lists every move, screen by screen; it stays under
  **Help ▸ Welcome**. It never opens while you transmit or while a contest runs.
- **UI scale is put back to the defaults once** if you had changed it for the old layout, because the new one fits at
  100 %. The welcome lists what changed, with **Keep my old settings** to undo it.
- **On Windows, an install that never chose a theme now opens Dark.** Pick Light or System in Settings ▸ Appearance ▸
  Theme to change it.
- **Nexus Remote: a new computer, phone or browser now needs one Approve at the station.** Devices you already
  approved keep working. An invitation to listen only is no longer offered; invite the person again to operate.
- **The user guide is updated for the new screens,** with new pictures.

**The full list of changes is in the CHANGELOG.**
