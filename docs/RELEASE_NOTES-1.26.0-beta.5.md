Nexus 1.26.0 beta 5

This beta fixes what testers found in beta 4, puts the three dialogs that greeted an update into one welcome screen,
and adds a way to send a bug report without digging for files. It is still a beta: please run it alongside your usual
setup, not in place of it, for anything that matters, such as a contest or a DXpedition pile-up. If something goes
wrong, **Help ▸ Report a problem** (new in this beta, below) makes the file to attach.

## What testers asked for

- **Split operation None and Fake It work the way WSJT-X does, so "PTT REFUSED" no longer stops TX on a slow CAT link.**
  Since 1.25.1, Nexus told the radio to turn SPLIT off before every over with None or Fake It, and refused the over
  when a slow or remote-rig link did not answer in time. It no longer sends that command. With **None**, Nexus says
  nothing to the radio about split, as WSJT-X: if the radio's SPLIT is on, it transmits from VFO B, so check it is off.
  With **Fake It**, Nexus asks the radio whether SPLIT is on as it polls while receiving, and if it is, the over is not
  sent and the message tells you to turn SPLIT off on the radio (or set Split operation to Rig). A SPLIT Nexus last saw
  on is remembered until the radio says it is off, so nothing keys on VFO B by accident. Rig is unchanged. Tested in
  software only so far: please tell us how it behaves on your radio.
- **A band change on the FT8 / FT4 screen leaves the radio in DATA (#620).** On a Yaesu such as the FTdx10, the radio's
  band memory could put it back in USB after Nexus set the mode. Nexus now sets the mode again after each band change,
  then the frequency, as WSJT-X does. And a frequency you tuned with the knob while FT8 was up (a CW frequency, say) no
  longer comes back the next time you open FT8: the FT screens only reuse a frequency near the band's FT channel. Not
  yet confirmed on a real FTdx10.
- **An Icom's Po and ALC meters keep up with your voice (#616).** On an IC-7300 the Po and ALC bars moved about every
  0.6 s, too slow to set mic gain against ALC. On an Icom connected by USB or serial at 38,400 baud or faster they now
  update about every 0.2 s, through Hamlib or Nexus's own Icom connection. Checked on an IC-7300 before release.
- **JS8: when the TX watchdog stops a message part-way, the rest is dropped, not sent later (#615).** Turning TX back
  on no longer sends an APRS-IS message from the middle. Send it again when you are ready.
- **The Phone and CW TX meters stay on screen (#613).** With the needle meters on a window up to about 1920 px wide, the
  meters and the COMP row could run off the right edge of the TX strip. They now fit, and the TX off / Receiving /
  TRANSMITTING word keeps one width, so nothing beside it jumps when you key.
- **A Settings card that runs into the next column keeps its title with its first setting (#612).** The DXKeeper card
  on Settings ▸ Services could show its description alone, with its settings at the top of the next column.
- **The popped-out waterfall gives its room back on the FT8 screen (#604).** The decode windows take the space, and
  **⧉ Re-dock waterfall** beside Boards ▾ brings it back. While TX is on, the screen waits until TX is off to change.
- **The slot countdown is back in the top bar on the FT8 / FT4 screen (#603)**, in 1.25's large digits, and **the
  waterfall's hover help mentions right-click for TX (#602).**
- **The RF scope's span buttons no longer draw over its other controls (#607)**, on a 4K screen or any other.
- **macOS: no more "NO RECEIVE AUDIO" banner from an unused sound card while your audio comes over TCI or DAX (#609).**
- **The DXpeditions screen names the mode that is new for you (#610)**, for example "A new mode for you: FT4."
- **The FT8 / FT4 screen's More modes ▾ menu drops straight down under its button again.** While it is open it may
  cover Stop TX; Esc or a click outside closes it, and any part of Stop TX still in sight stops on the first click.
  Every other menu keeps clear of Stop TX as before.

## New in this beta

- **One welcome screen after the update.** Coming from 1.25 or earlier, you now see **Welcome to the new Nexus** once,
  in place of three dialogs in a row: what changed on this computer (with **Keep my old settings** for your UI scale),
  where everything moved, grouped by screen, and the themes and layouts to make it yours. It never opens while you are
  transmitting or in a contest. Read it again any time under **Help ▸ Welcome**, which replaces What moved.
- **Help ▸ Report a problem.** It gathers the version, your system and radio, any crash details and the diagnostic log
  into one plain text file, and shows you every line before anything is saved. Callsigns, folder paths, passwords,
  addresses and exact positions are taken out first. **Save the file** puts it in Downloads, and **Open the bug form on
  GitHub** opens the form with the basics filled in. Nexus sends nothing itself.
- **Times in UTC and your local time.** Every predicted or scheduled time (best times, band outlook, greyline, satellite
  passes, DXpedition windows, contest start and end) now reads like "14:00 UTC · 08:00 local", and every box where you
  type a UTC time shows the same moment on your own clock beside it. Log times stay in UTC.
- **Your windows come back where you left them, on every set of monitors.** Every pop-out remembers its place, the ones
  open when you closed Nexus reopen at the next start, and the laptop-alone layout no longer overwrites your shack
  layout. Turn the reopening off in Settings ▸ Appearance ▸ Windows.

## Remote and the network

- **A new device needs one Approve at the station.** Signing in to Nexus Remote with your account is no longer enough:
  the station asks, and nothing works from the new device until you check its key and press **Approve**. Devices you
  already set up keep working. The listen-only invitation is gone; invite the person again to operate.
- **Club sync, the spectator scoreboard and Conditions on a TV now say plainly who can reach them**: anyone who can
  reach this computer, on any network it is on, public Wi-Fi included. Turn them off away from a club site or home.

## Safer behind the scenes

- **The mouse wheel no longer tunes the radio while it is keyed from its own microphone**, on the scopes, the band
  display, the band strip and map, as the big dial already refused.
- **An Icom on a noisy CI-V cable no longer makes Nexus hold on to garbage**; the next good reply is read as normal.
- **The diagnostic log no longer shows your computer account name**, and masks more kinds of password and key.
