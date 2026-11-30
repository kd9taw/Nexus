# Nexus 1.26.0 beta 2

This beta is the redesign. Every screen of Nexus has been redrawn, and you can now build boards of your own. It is
a beta because the change is large: please run it alongside your usual setup, not in place of it, for anything
that matters, such as a contest or a DXpedition pile-up. Everything 1.25.1 does is still here, though some of it
has moved.

## What's new

- **A new frame for every screen.** The left rail is gone. One bar across the top holds the eight areas (Operate,
  Conditions, Hunt, Log, Events, Station, Networks, Settings), and a second row holds the sections of the area
  you are in and that screen's tools. Rest the pointer on an area to get a list of its sections. A gear opens
  Settings at the screen you are on.
- **Every operating screen has the same layout.** The radio line and the waterfall or scope are at the top, your
  panes are in the middle, and the TX dock is at the foot. Stop TX, PTT, Tx1 to Tx6, the macros and the send line
  live in the dock and are never panes, so rearranging the screen never moves them. Phone and CW open on the new
  **Console** layout on a wide window and the **Strip** on a narrower one, and band activity now stands on the VFO
  band displays.
- **Laptops at 100 %.** A window 1280 px wide or wider is no longer shrunk; it gets a layout made for its size.
- **Conditions boards that answer a question.** DX chase, POTA/SOTA, Contest, Satellites, Band watch, Propagation,
  6m/VHF and Rove/portable. Each one says its answer in a sentence first. New boxes include Reach from here, Reach
  by band, Rate, Available now, Coming up, the 6m/VHF band ladder, the pass time line, Next pass, Frequencies with
  Doppler and Heard near you.
- **The board editor.** Use **Boards ▸ Edit this board** to add, move, resize and remove panels, with Undo, Redo
  and Revert. You can also make free boards for the side panel or a window of their own, export and import boards
  as files, tag a board for a contest, an activation, a satellite pass or Field Day, and have Nexus offer it when
  that starts. On FT and the digital screens a board always keeps its radio line.
- **Smaller things.** RIT and XIT are in More ▾ on laptop and 1920 px windows, with a caption in the dial when one
  is on. The voice keyer's Stop is full size, and a message's record, import and clear tools open from a small ⋯
  button, in a box that covers no Play button. The Settings tabs are a list down the side. The Logbook shows a
  contact's full card on a wide window. DXpeditions has a new layout, and there is a new Console theme.

The full list is in the CHANGELOG under 1.26.0.

## What to test

1. **Your usual operating, on your own screen size.** FT8/FT4, Phone, CW or whatever you run. Does every control
   you use fit, and can you reach it? Look hardest at 1366×768, 1920×1080 and 1920×1080 with Windows scaling at
   125 %.
2. **Stop TX and Esc.** Check that Stop TX is always in view and works, and that Esc stops a transmission, with a
   menu, a dialog or the board editor open. Please report it at once if either one ever fails.
3. **Make a board of your own.** On your main screen, choose Boards ▸ Duplicate this board, then Edit this board:
   add a panel, move one, resize a column, Undo, then Done. Restart Nexus and check that the board comes back.
4. **Export and import.** Export a board, import it again, and send the file to another tester if you can.
5. **A free board in its own window**, on a second monitor if you have one. Close the window, unplug that
   monitor and open the window again: it should come back on a screen you still have.
6. **Conditions.** Do the board's answer and its boxes agree with what you hear on the air?
7. **Keyboard.** Tab through your operating screen. Tab should never stop on a control you cannot see.
8. **Phone in a contest.** Click every voice keyer message's Play, open a message's ⋯ tools and close them again,
   and check that the Enter Sends Message switch is in view and can be switched off.

## Known limits in this beta

- **FT8/FT4 between about 1600 and 1780 px wide:** the radio line can cut off its last controls. A cut-off control
  leaves the Tab order until the window is wider, and Stop TX is not affected.
- **FT: text typed into Tx6 during a CQ run** is sent as a CQ using its first word, not as typed (WSJT-X sends the
  text itself). Fixed in the next beta.
- **Very small windows (514×342, 400×457, or 1366 wide at 175 %):** when the app moves focus to a radio-line control
  itself — for example after a menu closes — that control can sit under the transmit strip until you scroll or Tab.
  Stop TX stays visible.
- **Voice keyer labels at 1366×768:** CQ and 73 read in full, and the longer message labels are cut, as in 1.25.1.
  At 1920×1080 every label reads in full.
- **Phone, AGN message during a contest at 1366×768 and 1280 px:** once you open the AGN message's ⋯ tools, their
  box stands over the log line's QRZ and Clear buttons until you close it (click ⋯ again, press Esc or click
  elsewhere).
- **PSK and JTTY in very small windows (514×342 and 731×411):** a tall notice, such as a CAT error, takes the
  tallest room the window has and can stand over ⊞ Panels until you close it with its ×. A warning is never cut
  shorter to keep the button clear.
- **Simple** (the reduced layout for newer operators) is not in this beta. It comes after it.
- **Not tried on the air by the developer.** This build has been tested in software only, with no on-air test
  on a real radio. Please run it beside your usual setup the first time you transmit with it, and report anything
  that keys, stops or sends differently from 1.25.1.
- Board switching and board editing are off while you transmit and while a contest has the boards locked. This is
  on purpose.

## Reporting a problem

Open an issue at https://github.com/kd9taw/Nexus/issues. Say that you are on 1.26.0-beta.2, which computer and
screen size you use (and the Windows display scaling), which radio, and what you did just before the problem. A
screenshot helps a lot with anything about layout.
