# Nexus 1.26.0 beta 3

This beta answers what testers found in beta 2, and adds a shared station log for Field Day and club stations,
readings from your radio's second receiver, and a Simple layout for small screens. It is still a beta: please run it
alongside your usual setup, not in place of it, for anything that matters, such as a contest or a DXpedition
pile-up.

## What testers asked for

- **Everything too big after updating? Fixed.** UI scale settings tuned for the old layout drew the new one the wrong
  size. The first time beta 3 starts, if your UI scale was changed from what a new install has, it is put back to the
  defaults once (Auto, max 100 %) and a notice lists what changed, such as "Manual 110% is now Auto". **Keep my old
  settings** on that notice gives them all back. It never happens while you transmit or in a running contest.
- **Meter needles that move like a real meter.** On Phone and CW the S / power needle and the Power, ALC and SWR
  needles no longer jump from reading to reading: they swing up quickly and fall back slowly and smoothly. The number
  beside the needle, the peak mark and the bars still show each reading at once. With reduced motion on, the needle
  stands on each reading as before.
- **VFO B taken off a board and put back (#587).** It now goes back beside VFO A and can be widened there again, and
  the panel beside a removed one widens into its place, so no empty gap is left. A board you saved with such a gap
  closes it at the next change you make.
- **Bigger numbers on the waterfall and scope scale (#586).** Settings ▸ Appearance ▸ Workspace ▸ **Scale digits
  size**, from 80 % to 160 %, changes only the frequency numbers and the strip they sit in, not the rest of the
  screen. 100 % draws the scale as before.
- **Audio over TCI is now plain to see (#582).** With your radio on an SDR program over TCI, Settings ▸ Radio ▸ Audio
  says at the top that your audio comes over TCI, with a link to the Audio over TCI switch, and the sound card pickers
  are dimmed "Not in use". Audio over TCI is on by default on a TCI connection; nothing about where the audio goes has
  changed.
- **Menus keep clear of Stop TX, and open whole.** On FT8 at 1366×768 the band menu's 15 m row used to sit under Stop
  TX and could not be picked. Every menu now lays itself out round Stop TX and the other stop buttons: it moves
  sideways, opens on the other side of its button, or opens whole a little to the side, with every row in sight. A
  menu stays where it opened while it is open. Stop TX itself has not moved and is still on top of everything.
- **FT8 decoder presets (#583).** One slow decode on the JTDX-style decoder no longer costs you your preset for the
  rest of the session: it steps down one preset and says so, then steps back up by itself once decodes are on time
  again, never past the preset you chose. Easy now uses more than one core, so it is no longer slower than Keen.
  Settings ▸ FT8 / FT4 ▸ Decoder also shows what decoding costs your computer, for example "Keen (manual) · 6 of 16
  cores · 0.9 s · room to spare".
- **Fixed from the beta 2 known limits.** Text typed into Tx6 during a CQ run is sent as you typed it, as in WSJT-X.
  The voice keyer's ⋯ tools on Phone no longer stand over the log line's QRZ and Clear buttons. In very small windows,
  a radio-line control that gets focus is brought clear of the transmit strip.

## What's new

- **Look and feel in the setup wizard.** The wizard has a new second step: every theme is a card with a small picture
  of itself, with Text size beside them. Press a card and the window changes at once. If you set Nexus up before this
  version, a one-time **Make Nexus yours** card offers the theme gallery. An install that never chose a theme now
  opens Dark on every platform; pick **Light** or **System** in Settings ▸ Appearance ▸ Theme to go back.
- **One station log for several computers (off until you turn it on).** For Field Day, a club station or a
  multi-operator contest. On the computer that will hold the log, open Settings ▸ App ▸ Shared station log and press
  **Share this log with my other computers**, then Remote over this network ▸ **Pair a computer for logging** to get
  a code. On each other computer, type that station's address and the code and press **Log to that computer's log**.
  From then on every computer keeps a full copy: worked-before, dupes, needed marks and awards read the same
  everywhere, and a contact logged on one reaches the others in about a second. If the station log can't be reached,
  the others keep logging and catch up when it is back. Only the computer holding the log uploads to QRZ, Club Log,
  eQSL and the others. A computer paired only to log can never operate the station or transmit.
- **Remote over this network: operate, log, or both.** A paired computer can now be paired to operate the station,
  to log to its log, or both, each with its own press at the shack. Computers you have already paired keep exactly
  what they had.
- **Your radio's second receiver on the SUB row.** On Phone and CW the SUB row now shows the sub receiver's
  frequency, band, mode and S reading, on an IC-7610 or IC-9700 (on Nexus's own CI-V), an FTDX101D/MP or TS-990S
  (on Nexus's own Hamlib), or the second transceiver of an SDR program over TCI. The IC-7610 and FTDX101 also show its
  RF and AF gain and squelch. A new choice, **Read the sub receiver**, on the SUB row and in Settings ▸ Radio ▸ Rig &
  CAT, sets how it is read: **On request only** (the default: press **Read** on the SUB row), **Slowly** (every few
  seconds while the main dial is still) or **Off**. The IC-9700 has no command that reads the sub receiver directly,
  so a read briefly selects the sub band and hands it straight back to Main, never while anything is transmitting. If
  a read is ever cut short, Nexus puts the radio back on Main before it keys, and refuses to key if it can't.
- **A Simple layout for small screens.** A new **Full / Simple** button at the right end of the top bar (also in
  Settings ▸ Appearance ▸ Workspace ▸ Layout, and in the setup wizard) shows less at full size and never shrinks the
  window below 100 %. On FT8 Simple opens on Band Activity and Rx Frequency, as WSJT-X does, with everything else one
  ⊞ Panels tick away. Each layout remembers its own boards and scale, so Full comes back as you left it. An install
  you already have is never switched; you are told once that Simple exists.
- **US county chips on the Needed board, off by default.** Settings ▸ Spots & Alerts ▸ Alerts ▸ Show US county
  needs. A station in a county you have not worked gets a chip naming it, for calls you have already looked up in
  your callbook. The board never looks a call up by itself, and /M and /P calls never get a chip.
- **EU VHF distance scoring for contests you build.** With a 6-character locator in the exchange, the contest
  builder offers one point per km between the locators, plus one, as the IARU Region 1 VHF contests and activity
  days score.
- **Smaller things.** SSTV replies can carry the other station's picture inset in a corner (the ⧉ button in the
  gallery), never over your callsign. **Mail** sends and receives Winlink email over the internet; it is off until you
  turn it on in Settings ▸ App ▸ Features.

The full list is in the CHANGELOG under Unreleased.

## What to test

1. **The first start after updating.** If your UI scale was changed, check that the notice says what it put back,
   and that **Keep my old settings** brings it all back.
2. **Menus beside Stop TX.** On your screen size, open the band menu, More ▾ and Boards. Can you see and pick every
   row? Check that Stop TX and Esc still stop a transmission with a menu open.
3. **Your second receiver**, if you have an IC-7610, IC-9700, FTDX101, TS-990S or a two-transceiver SDR program.
   Does the SUB row agree with the radio? On the IC-9700, press **Read** and watch the front panel go to the sub band
   and back to Main.
4. **The shared station log**, with two or more computers on one network. Pair them, log on both, pull a network
   cable for a minute and put it back, and check that every contact ends up on every computer once.
5. **Simple.** Switch to Simple and back on FT8, CW and Phone, and check that Full comes back as you left it.
6. **#587, #586 and #582**, if you reported them: please tell us whether they are fixed for you.

## Known limits in this beta

- **IC-9700 sub receiver reads have not been tried by the developer on a real IC-9700.** They are in testers' hands
  first. With the default, On request only, nothing reads the sub receiver until you press **Read**. If you would
  rather it never touches the sub band, set **Read the sub receiver** to **Off** on the SUB row or in Settings ▸
  Radio ▸ Rig & CAT. The IC-7610, FTDX101, TS-990S and TCI readings also need checking on real radios; Off stops all
  of them.
- **The shared station log is new.** Try it at home before you rely on it at an event, and keep a backup (Settings ▸
  App ▸ Backup & reset). Some phone hotspots keep the devices on them from reaching each other, and Windows may block
  it on a network it calls Public. A computer paired only to log that opens the Remote window while the station has
  Remote off is told "not a Nexus station", which is wrong: Remote is simply off there.
- **Menus moved beside their button.** Where a menu opens to the side of its button to stay whole, nothing joins
  it to the button, and its usual place may show the transmit strip (Tune, ATU, Hold Tx). Look before you click. In a
  few window sizes a long menu can still have a row under Stop TX; Stop TX stays on top and works.
- **VFO A taken off and put back** on the Phone and CW Console comes back beside VFO B but narrow. Drag it wider,
  or use Revert.
- **FT8/FT4 between about 1600 and 1780 px wide:** the radio line can still cut off its last controls. A cut-off
  control leaves the Tab order, and Stop TX is not affected.
- **Voice keyer labels at 1366×768:** CQ and 73 read in full and the longer labels are cut, as in 1.25.1.
- **PSK and JTTY in very small windows:** a tall notice, such as a CAT error, can stand over ⊞ Panels until you close
  it with its ×.
- **Mail has only been tried against a stand-in server**, not a live Winlink one. Use an account you already have.
- **Not tried on the air by the developer.** This build has been tested in software only. Please run it beside your
  usual setup the first time you transmit with it, and report anything that keys, stops or sends differently from
  1.25.1.

## Reporting a problem

Open an issue at https://github.com/kd9taw/Nexus/issues. Say that you are on 1.26.0-beta.3, which computer and
screen size you use (and the Windows display scaling), which radio, and what you did just before the problem. A
screenshot helps a lot with anything about layout.
