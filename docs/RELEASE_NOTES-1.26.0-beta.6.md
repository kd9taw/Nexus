Nexus 1.26.0 beta 6

This beta fixes what testers found in beta 5, puts right how FT8 and FT4 contacts are logged in a contest, and asks
whether you would like to take part in the Open Spotting Network. It is still a beta: please run it alongside your usual
setup, not in place of it, for anything that matters, such as a contest or a DXpedition pile-up. If something goes
wrong, **Help ▸ Report a problem** makes the file to attach.

## The Open Spotting Network

- **Nexus can take part in the Open Spotting Network.** The Open Spotting Network is an open amateur radio research
  project that studies propagation, spotting activity and the chance that a call ends in a contact, built from what
  operators decode and call on FT8 and FT4. Nexus is the first program to build it in. After this update a short step
  of the welcome screen (or a screen of its own, once, on a new install or if you already saw the welcome in an
  earlier beta) explains it, with one box, **Take part in the Open Spotting Network**, already ticked. Untick it to say
  no. Nothing is turned on or sent until you press Continue with the box ticked.
- **What is sent.** While it is on, about once a minute Nexus sends the network your callsign, your four-character
  locator, your band and mode and the callsigns you are decoding. Each time you call a station at least twice it sends
  one record of how the call ended: whom you called and when, how strongly you were decoding them, how many times you
  transmitted, and whether a contact was made and logged, with your station power and antenna as your Station
  settings describe them. No audio, no logbook, no exact location. Only FT8 and FT4, and it pauses in every contest:
  nothing is sent while a contest is running.
- **What you get.** With **Show scores** on, a small percentage beside stations on FT8 and FT4 (in Band Activity, the
  station list and the Needed board) is the estimated chance that a call to them on that band ends in a contact. The
  scores are still being learned, so most stations show none for now.
- **Change your mind any time** in **Settings ▸ App ▸ Open Spotting Network**: two switches (**Share how my calls end**
  and **Show scores**), everything that is sent, and the records waiting to go, exactly as they will be sent, with
  **Delete unsent records**. Learn more about the network at openspotting.org.
- **A station profile can say what kind of antenna it uses.** Settings ▸ Station ▸ My station profiles has a new
  **Antenna type** list (dipole, vertical, beam, loop and so on). It is optional, starts as Not set, and is used only
  for the station details sent to the network; nothing is logged with it and your ADIF is unchanged.

## FT8 and FT4 in a contest (#625)

- **Signal reports are logged.** In a contest you build with an RST and a grid (as FT Challenge's), with an RST
  alone, or a shipped contest's RST worked in the standard messages, each contact keeps the report you sent and the
  one you received as they went on the air, for example -12, the way WSJT-X logs them: in the log, the ADIF and the
  Cabrillo file. The contest builder now says which parts of your exchange the standard messages carry.
- **Each contact keeps the frequency it was worked on.** A contact logged before you had changed band or saved
  Settings could have no frequency, so its Cabrillo line gave the band edge. Now the Logbook gets the dial plus the
  audio offset, and the Cabrillo line gives that frequency in whole kHz as WSJT-X writes it: on 14.074 with your TX
  offset at 1500 Hz it reads `QSO: 14075 DG …`. This holds in every contest, ARRL and Winter Field Day included. Each
  contact also records the operator, the call on the air, the radio, the power and the grid as they were when it was
  made.
- **Double-clicking a station that answered your CQ works it in the contest**, as WSJT-X does. It used to leave the
  contest and work the station as an ordinary QSO, so the contact never reached the contest log. Now the run answers
  the station you double-clicked with the message it would have sent it, the contact goes to the contest log with its
  exchange, and you stay in the run. A Reply from a logging program (GridTracker, JTAlert) on a caller does the same.
  Double-clicking a line from the station you are working moves the contact on, as in WSJT-X: its report gets R and
  yours, its R and report gets RR73, its RR73 gets 73, and its 73 does nothing. The contact is logged once, when the
  exchange is complete.
- **A logging program's Reply on a line Nexus ignores leaves TX as it was**, on or off, as in WSJT-X. It used to turn
  TX on even when the Reply changed nothing (your partner's 73, say, or a line your partner sent to someone else).
- **The callsign card follows the station your run is working**, as it already did outside a contest.

## A deliberate change: Stop TX and open menus

- **Stop TX is no longer drawn on top of menus and dialogs.** Until now Stop TX (and the Esc Stop, Stop and Abort
  keys on the RTTY, PSK, JTTY and SSTV screens, and the Satellites track's ■) showed through any menu or dialog that
  covered it. Now a menu or dialog open over Stop TX covers it like anything else. **To reach Stop TX, close the menu
  or dialog first: press Esc, or click outside a menu.** Esc still stops a transmission on the screens where it always
  did, even with a dialog open, and with nothing open Stop TX is always in sight and works on the first click.
- **The FT8 / FT4 band list drops straight down under its button**, as More modes ▾ does, instead of off to the side.
  While it is open it may cover Stop TX; Esc or a click outside closes it. On a small window the list scrolls. The band
  pickers on the other screens, and every other menu, still keep clear of Stop TX.

## What testers asked for

- **Hide or show only the stations calling CQ DX from your own country or continent (#618).** Right-click a row in FT
  Band Activity and choose **CQ DX from**, for example **CQ DX from United States** or **CQ DX from North America**,
  then **Hide them**, **Show only them** or **Show them**. A station calling CQ DX from your own area is not calling
  you, so hiding them leaves fewer rows for a double-click to land on by mistake. It is a display filter only: what
  Nexus transmits and what a double-click answers do not change.
- **− and + beside the Drive and RF power sliders, for one-percent steps (#626).** On the FT8 / FT4 and JS8 screens
  beside Drive, and on RTTY and PSK beside RF power. They stay greyed out until the radio has reported its level, and,
  like the slider, they never key the radio.
- **The RTTY screen's TX meters are no longer cut off** at the right of the transmit strip. The strip stays one line
  from 1366×768 up, in every language; on a smaller window the power slider and meters move to a second line instead
  of off the edge.
- **The waterfall and the scope no longer slow down after a few minutes on a busy band (#611).** The Spots panel and
  the band display under the Phone and CW dials redrew every spot several times a second, so the FT8 waterfall drew
  fewer lines, the Phone scope stuttered and clicks lagged until a restart. They now redo their work only when
  something changes. Every spot is still in the list.
- **Tempo Chat: when the TX watchdog stops a broadcast part-way, the rest is dropped, not sent later (#619)**, as JS8
  already does. Send the message again when you are ready.
- **The top bar's tab descriptions open under the tab and close as the pointer leaves (#627)**, so they no longer sit
  on top of the next tab.

## Also

- **The bundled satellite orbit data is refreshed** to 5 December 2026.
