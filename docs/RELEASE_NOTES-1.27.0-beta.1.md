Nexus 1.27.0 beta 1

Settings is new from top to bottom, FT8 and FT4 get a third layout that shows stations instead of messages, and Stop TX
is quicker and surer. This is a beta: run it alongside your usual setup, not in place of it, for anything that matters,
such as a contest or a DXpedition pile-up. Much of what touches the radio was tested on simulated radios only, so make
your first transmissions into a dummy load. If something goes wrong, **Help ▸ Report a problem** makes the file to attach.

## The headlines

- **Settings, rebuilt.** It opens on **My station**: five lights, from you to your antenna, that say what works, what
  needs you and what Nexus has not checked. There are 23 smaller pages, sorted by what you want to do. Most changes
  save as you make them, with **Undo**. The radio, sound, rotator and logins wait for **Apply**; your license class,
  power limits and transmit watchdogs wait for their own **Save**. The search knows every setting by its name, and the
  old page names too. **What I changed** lists what differs from the defaults.
- **Guided, for FT8 and FT4.** Pick it beside **Classic** and **Roster**. It lists the stations you can call now, the
  ones you cannot call yet and why, and who is calling you, and shows your contact in five steps.
- **Stop TX.** It unkeys the radio before anything else, and a slow disk or network folder no longer holds it up. With
  PTT by CAT it also ends a transmission Nexus did not start, such as one from a foot switch (not on a FlexRadio
  through Nexus's own Flex client).
- **Your log is safer.** If the folder with your log is missing at the start, Nexus asks instead of opening an empty
  log. It can also keep a copy of your log in a folder you choose (Settings ▸ Logbook).

## New

- **Phone:** IF shift and, where the radio has it, contour (mostly Yaesu, through Hamlib). Type the filter width on
  Phone and CW.
- **Spots:** when you connect to a DX cluster, up to 50 spots from the last twenty minutes are there at once. Say
  which countries you want by name, prefix or DXCC number.
- **POTA / SOTA:** **Stay on this board** lets you listen to one spot after another. An FT8 or FT4 contact with a spotted
  activator is logged with the park, even when they answered your CQ.
- **Contests:** the ARRL 10-Meter Contest, and signed rules updates that arrive by themselves.
- **DXCC by class:** count CW, phone and digital as the three modes, if you want (Settings ▸ Spots and alerts).
- **Logbook:** country flags, and show or export only the contacts made under one of your calls.
- **MSK144:** F Tol, and 50.280 MHz.
- **FlexRadio:** RTTY in the radio's own RTTY mode (Beta, off until you pick it).
- **Maps:** your own call on every map. On the Flat, Globe and Beam maps the keys are under the map instead of over
  it. On the 3D globe, wedges of band openings that overlap no longer show dark hatched patches.
- **Open Spotting Network, only if you say yes:** share what your radio decodes, and see which bands may open in the next
  hour.

## Better

- Predictions count your antenna gain once. If you had filled in both gain boxes, expect lower, more honest figures.
- Spots reach the Spots list and the Needed board within seconds, and the meters answer sooner.
- Band Activity keeps what you heard when you change band, as in WSJT-X.
- On Easy, Keen and Custom, the JTDX-style FT8 decoder starts its full decode 0.6 seconds sooner (not with SWL mode
  on). It leaves the preset you chose only when your PC cannot keep up.
- **Alt+E** erases Band Activity, and what you erased stays gone.
- Tempo Fast and Tempo Deep read more stations on fading paths.
- Nexus warns you when the radio has not confirmed that it stopped transmitting.

## Repaired

- **FT8 and FT4:** a station that keeps repeating its message to you keeps getting an answer, until the TX watchdog turns
  TX off. The transmit strip shows the whole callsign you are working, up to 11 characters.
- **FT8 and FT4:** a station that comes back with an R-report while you call CQ gets its RR73. The callsign card no longer
  moves the lists under your pointer. A contact with W1AW/KL7 no longer gets W1AW's home grid.
- **TX Off and PTT:** TX Off drops a PTT you are holding, and TX On does not bring it back. Let go and press again.
- **Two radios:** a press right after a change of radio never keys the radio you left, and a split you set in Nexus on
  one radio is turned off when you come back to it. If you set a split at a radio's own panel, look at SPLIT before
  you key: changing to that radio can turn it off.
- **IC-7610 and other radios with two receivers:** with SUB selected, Nexus also checks MAIN, where the radio transmits.
- **Repeaters:** the tone is now switched on for Icom and Kenwood radios on Hamlib, except the TS-480 and TS-590.
- **Pile-ups:** Work takes the split of the spot you click, and reads "5 up" as up 5.
- **70 cm and above, on Phone and CW:** the frequency labels under VFO A and VFO B no longer lie on top of each other.
- **OmniRig:** Split Operation **Rig** now works. **FlexRadio:** contacts log your real power, not 0 W.
- **Satellites:** the microphone works on linear birds after FT8, Doppler follows FM birds, and AO-91 gets no tone.
- **6, 4 and 2 meters south of the equator:** the sporadic-E season is now your own summer, not the northern one.
- **Log kept only in `log.adi`, as in a network folder:** a write cut off by a power or network failure no longer spoils
  the next contact.
- **LoTW:** Nexus asks before it signs contacts that record no station call. A county outside the US no longer makes TQSL
  refuse the contact.

## What to know in this beta

**When you transmit**

- **Your radio's own microphone after Stop TX.** For 10 seconds after a Stop TX that ended a transmission of Nexus's, or
  after a key your radio was slow to answer, Nexus unkeys the radio if it goes on the air by itself. Pick up its
  microphone in that time and you are cut off, usually once. Key again.
- **SDR programs over TCI.** A short hiccup no longer ends your transmission. The price: if the program stops taking
  audio, the radio stays keyed for about 1 second instead of 0.3, and longer on an overloaded PC.
- **FT-991, FT-1000MP, Mark-V, Elecraft K3, K3S, KX2 and KX3, and some Ten-Tec radios:** do not pick VFO B in Nexus.
  The radio can stay on VFO A while the license check looks at VFO B, and let you transmit where you may not. On the
  FT-991, also use VFO mode, not a memory channel.
- **FM repeater on SUB, with MAIN on another band:** TX can stay locked. Put the repeater on MAIN.
- **A memory with an unusual repeater offset:** the offset stays when you turn the dial to another band, and TX can be
  locked there. Pick a memory or channel on the new band.
- **PTT does nothing just after a split or a change of radio?** Nexus is still waiting for the radio to confirm its split,
  though the button may blame your license. Let go and press again.
- **Look at SPLIT before you key.** "599 5 up" and "up 5khz" are still read as up 1, and "cq cw 14 up" as up 14.
- **Satellites up and down on the same band, such as ISS voice:** press A and wait 5 seconds before you pick the pass, and
  do not press B during it. After B some radios, Icoms above all, can transmit on the downlink, 145.800 for the ISS, or
  where VFO A was, while Nexus shows the uplink. If you did press B: do not key. Press A, wait 5 seconds, then press
  **Lock on** in Satellites. Before you key, see on the radio itself that it is on VFO A, with split on and the uplink
  on B. This is not new in the beta, and it happens with **Native Icom CI-V** on or off.

**Clubs and several radios**

- **Update the computer that hosts the club first.** Start hosting before you transmit: on a slow disk, starting to
  host can still hold up Stop TX for some seconds.
- **A window for each radio:** close the main window while you use them, or a settings change can be lost. If a radio you
  removed still shows in the picker, do not open it.
- **Before you restore a backup, reset, or give the radio in use another port or model:** turn SPLIT off. Otherwise,
  if that is a different radio, the license check can look at the old split while the radio transmits on its own dial.
  After a restore in a radio's own window, open that window again. If the backup is from another computer, check every
  radio's port first.
- **A new radio's window** starts with the main window's Open Spotting Network answer. Check it if you share on one radio
  and not on another.

**Small things**

- After connecting to a cluster whose clock is more than ten minutes fast, live spots can be missing for the first
  minute.
- The **Why?** button, after Nexus changes radio by itself, shows only with **Tell me, with Undo** chosen in Settings ▸
  Radio.
- With Text size **Larger** on a 1366×768 screen, band labels under VFO B can still touch on 70 cm and some other bands.

## Going back to 1.26.4

Before you install the beta, make a backup in **Settings ▸ App ▸ Backup & reset** and copy your log. To go back, turn
off beta updates, close Nexus and install 1.26.4 over the beta. In our tests your settings came through both ways with
nothing lost. The presence beacon is off after going back, as after every start: turn it on again if you use it.

**The full list of changes is in the CHANGELOG.**
