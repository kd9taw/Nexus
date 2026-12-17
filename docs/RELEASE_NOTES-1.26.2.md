# Nexus 1.26.2

A fix release for 1.26.1. Most of it is about transmitting safely: a radio left in split by a refused split command no
longer sends your next over on VFO B, and Stop TX, TX Off, Esc and letting go of PTT now always win, even when they
arrive while Nexus is busy getting an over ready. There are also logging fixes (your state and county, satellite
bands, the report you sent), a corner notice when the radio or a service stops answering, and a locked keyring that no
longer looks like lost keys. One thing goes away for now: Mail, because Winlink's server refuses Nexus.

## Transmit and Stop TX

- **Stop TX pressed while Nexus is getting an over ready now stops it before it goes out.** Before, a Stop TX pressed
  while Nexus was preparing an over (during a decode, in Q65, FST4, MSK144 or JT65, for some FT8/FT4 free text, or
  while it set the radio's mode and frequency first) was taken as an old press, and a short burst went out. Now
  nothing keys, and with Split Operation set to Rig or Fake It the radio's split and TX frequency are left alone.
  Needs a check on the air.
- **FT8/FT4: Call CQ and the Tx buttons no longer wait for a running decode.** Pressing Call CQ or Tx 1 to Tx 4 or Tx
  6 during a decode held Stop TX for a second or more and could start your over late with its start cut off. Nexus now
  picks the message at once, as WSJT-X does. What is sent is unchanged; a message with a hashed call in angle
  brackets, or to or from a compound call other than a CQ, can still wait as before.
- **A quick tap of push-to-talk can no longer leave the radio keyed.** On Phone, a release that reached the radio side
  before its own press left the radio keyed while the button read PUSH TO TALK. A release now always wins over the
  press before it, for the computer's microphone too.
- **CW sent just before Esc or Stop TX no longer goes out anyway.** A macro or typed text sent a moment before
  **Esc**, **Stop TX** or **TX Off** could key the whole message after the stop. The stop now wins, and an **Enter**
  in the contest strip stopped that way logs nothing.
- **A voice-keyer message stopped right after you play it no longer plays.** The stop now wins and the keyer says the
  message did not play. With Enter Sends Message, a contact stopped that way is not logged.
- **A quick Tune on and off can no longer leave the tune carrier up** until the one-minute tune limit. The off now
  always wins.
- **TX Off pressed right after TX On now stays off,** instead of leaving transmit armed.
- **Phone: switching windows while you hold Space no longer leaves the rig transmitting.** Nexus now stops
  transmitting when its window loses focus, or when a dropdown, right-click menu, file dialog or drag hides the
  key-up; press Space again to talk. Lock, the voice keyer, Tune and PTT held with the mouse carry on as before, and
  with Lock ticked, holding Space or Enter on the PTT button now switches transmit once.
- **On Phone, the Space bar is push-to-talk and nothing else.** Holding Space with a row picked in a list (Needed,
  say) also worked that row over and over, so the radio could be retuned as you keyed. Now **Enter** works the row,
  and on every screen holding Enter or Space on a row works it once.
- **Stop TX no longer jumps up and down on the Logbook, Needed, Contest and other screens without a cockpit.** At some
  window widths (1366×768 among them) the bar's second row kept switching between one and two lines, moving Stop TX
  about 30 px so clicks were lost. It now settles and stays put.
- **With PTT Method set to VOX, pressing PTT on the Phone screen now says Nexus will not key the radio** ("PTT method
  is VOX: Nexus won't key the radio (Settings ▸ Radio)"), once per press, instead of looking like a dead line. Nothing
  else changes: any audio Nexus plays still goes out for your radio's VOX.

## Split, radio and CAT

- **A refused split no longer leaves the radio in split on Phone and CW.** When the radio turned split on but would
  not take the transmit frequency (every split through OmniRig, and any radio that refuses the frequency), Nexus
  showed one frequency while the radio stayed in split, and your next PTT went out on VFO B. Nexus now turns split off
  at the radio first and does not transmit until the radio confirms it, saying so on screen; the same goes for a split
  the radio never confirmed turning on. One limit remains with OmniRig: Nexus waits about 5 seconds after split goes
  on for OmniRig to read the radio again, and if OmniRig has not read it by then (the radio dropping out and coming
  back just as split goes on), Nexus cannot tell that its split OFF was skipped, and your next PTT could still go out
  on VFO B. If the radio still shows split on, turn split off on the radio before you transmit. Split itself still
  does not work through OmniRig.
- **Split Operation Fake It no longer transmits on VFO B in the first seconds after OmniRig starts.** With the radio left in split, Tune or an FT8/FT4 over could key before
  OmniRig had read the radio's split, because Nexus took an unread split as off. Now, until OmniRig has read it, Nexus
  treats split as on and does not key (a refused Tune says OmniRig has not read the radio's split yet), and keys as
  usual once OmniRig reads it off, normally within a second or two. A radio whose OmniRig rig file cannot read split,
  or reads only one of split on and split off, works as before. This is stricter than WSJT-X, which keys in this case.
- **Changing band on the radio no longer changes its mode (#632).** A band change made at the radio's knob, a band key
  or a memory now sends no mode, so the radio keeps C4FM or whatever its band stack recalled; on Phone the **rig:**
  badge shows the radio's mode when it differs. A band or mode you pick in Nexus still sets the mode, and before its
  next own transmission Nexus sets the mode that over needs.
- **An FTX-1 on 2 m or 70 cm now gets the repeater offset you set (#642),** not five times or half of it, so you
  transmit on the repeater's input, also when tuned from the Remote page. The 10 m and 6 m offsets and every other
  radio are unchanged.
- **An Icom's scope screen stays the one you picked at the radio (#644).** Nexus no longer switches the radio's scope
  back on after each transmission. If the scope is off at the radio, the RF scope pane says so and starts by itself a
  few seconds after you turn it on; meanwhile the Phone and CW scopes draw from your sound card. Needs checking on a
  real IC-7300 and IC-9700.
- **The transmit meter no longer shows hundreds of watts on a radio making a few (#646).** An IC-7300 at about 15 W
  could show **PO≈ 910 W** after one missed power reading, and through wfview's rigctld all the time. Needs checking
  on a real radio through wfview.
- **Mode changes from FreeDV, WSJT-X, JS8Call and fldigi through Nexus's radio sharing no longer freeze for 20
  seconds.** Nexus now answers their "is the mode locked?" question the way Hamlib's rigctld does, so the change goes
  through at once.
- **Linux: your radio's serial port no longer changes after a reboot or a power cycle.** Settings now offers each USB
  serial port by its permanent name, with the product and, on a two-port radio such as the FTDX101, which port it is,
  and saves a typed `ttyUSB` or `ttyACM` port that way too. A port saved before this version keeps its old name until
  you pick it once from the list with the device plugged in; two identical cables with no serial number, and names you
  chose yourself, keep theirs. On every system, the CAT status now also says on screen when a chosen port is still
  there but is now another device.
- **A corner notice when the radio is not answering CAT, a spot service will not connect, or a callbook will not let
  you sign in (#666).** Nexus now says so once, naming the radio or service, with a button to the right page of
  Settings: when the radio has not answered 20 seconds after launch or drops mid-session, when a DX cluster, RBN or
  APRS-IS feed you switched on has not connected for three minutes, and when QRZ or HamQTH turns down your sign-in. A
  reconnect that comes back by itself raises nothing, and a station on VOX or a service that is switched off never
  sees one.

## Logging and uploads

- **Your state and county go on your contacts only as a proper code (#651).** In the US and Canada a contact carries
  your state only when Settings ▸ Station ▸ State holds a two-letter state or province code (typed "ok" logs "OK"),
  and your county only behind that code ("OK,Tulsa"), so the stations you work can count you for Worked All States.
  Anything else there, a US county with no State, or a county typed with a wrong state in front, logs nothing rather
  than something wrong. Elsewhere your region is logged as typed, the CW {MYSTATE} macro still sends what you typed,
  and contacts already logged are not changed.
- **FT8/FT4: the report you sent is logged when you finish the contact from a new click or after the CQ run moved on
  (#663).** These contacts were logged with RST sent empty; Nexus now logs the report you sent that station. What it
  transmits, and when, is unchanged.
- **A satellite contact now shows both its bands (#660),** for example **13cm ↑ / 3cm ↓**, in the Logbook and the
  contact card. Nothing stored or exported changes, and **Log Check** offers to put a contact you moved to its uplink
  band back on the receive band.
- **Contacts waiting for DXKeeper no longer keep it from answering (#612).** Nexus's check for DXKeeper could leave
  its network port stuck. If DXKeeper is stuck when you update, restart it once and the waiting contacts go by
  themselves.
- **A suffix on a callsign is no longer taken for a country.** A rover (/R) no longer counts as Russia, a lighthouse
  (/LH, /LGT) as Norway, /FD and /FF as France, and G3ABC/EA8/P counts as the Canary Islands, in the Country column,
  needed marks, awards, contest multipliers and the Logbook's DXCC check. A station at sea or in the air (/MM, /AM) no
  longer counts for its home country, zone or state, as in WSJT-X. Contacts already logged are not rewritten.
- **A locked keyring no longer reads as a missing key.** When the system keyring is locked or not running (common on
  Linux right after login), Settings ▸ Connections, the Test buttons, callbook lookups and upload messages now say
  "keyring locked or not running" instead of "no key stored", and nothing stored is changed. Uploads wait in the queue
  instead of failing and go out, one every 15 seconds, once the keyring is unlocked; opening Settings ▸ Connections is
  enough to set them off. If the keyring refuses one key (a Mac's **Deny**), only that service waits, and Nexus asks
  again less and less often. The waiting queue lives only while Nexus runs: quit while the keyring is locked and push
  those contacts again from the Logbook. A locked KeePassXC database still reads as no key stored.
- **The Sat VUCC card no longer says ISS contacts are left untagged.** It now says Nexus tags them `ARISS`, as LoTW
  lists them, in every language.
- **The PARK tag now says why it is still there after you worked the station (#648).** Only a contact logged with the
  park clears it; the tooltip, also on PARK in the Call Roster, now says so and points to the Logbook's **Park
  (worked)** box.

## Open Spotting Network

- **Scores no longer stop updating when the server answers very slowly.** Each request now ends at 20 seconds however
  slowly the reply trickles in, and Nexus tries again. What is sent has not changed.
- **The text now says correctly what the server keeps, and for how long.** The scrambled marker kept in place of your
  internet address can be matched to it by whoever runs the server for about a month, and Cloudflare, which hosts the
  server, keeps the address in its request logs for up to seven days. The text also says what the server keeps while
  **Share how my calls end** or only **Show scores** is on. Corrected in every language, in the welcome, in Settings ▸
  App ▸ Open Spotting Network and in the user guide.
- **The step that asks whether to take part names the Settings tab in your language** (French, Japanese, Russian and
  both Chinese translations).
- **Settings ▸ Licenses states the network's terms correctly:** its program code is Apache-2.0 and its live figures
  are used under its own terms (openspotting.org/terms), not CC BY 4.0.
- **The credit under the scores can now be read in full,** on as many lines as it needs. On the FT screen one credit
  stands for all the lists, so Rx Frequency and Band Activity get back the line it took from their decodes.

## Other changes

- **Mail is hidden for now, because Winlink's server refuses Nexus.** Winlink only accepts client software it has
  registered, so the Mail screen could not get or send mail for anyone. It is gone from Settings ▸ App ▸ Features and
  from **Networks** until that is resolved. Your saved mail and your Winlink password are kept.
- **Starting Nexus again while it is open brings the open window forward,** instead of opening a second copy whose
  settings could overwrite yours. Radios opened in their own windows still run side by side.
- **Enter works the station your keyboard is on, even as the list moves.** On the Needed board, Band Activity, Rx
  Frequency, the Call Roster and Needed on this band, Enter or Shift+Enter could act on a different station than the
  highlighted one after the list re-sorted. Enter on a column heading now sorts by it.
- **Double-clicking a station in FT's Needed on this band list calls that station,** not the one above it.
- **APRS: the Internet chip's settings can be seen again.** Its panel now opens as a dialog over the screen. The same
  settings are in Settings ▸ APRS.
- **Recent contacts stays inside its own box on the Phone and CW screens,** and scrolls its lines instead of running
  under the transmit controls at 1366×768 or under the next panel on a board you arranged.
- **The POTA/SOTA and Settings headers no longer run their title into the words beside it.**
- **The diagnostic log says what draws the window on Linux, and when the screen is running slow.** On Linux, each
  start logs the WebKitGTK version, the DMABUF setting and X11 or Wayland; on every system, a window falling behind
  around FT8, FT4 or FT2 decodes is noted, at most once every five minutes.

## A correction

- The 1.26.1 CHANGELOG counted a split fix for a FlexRadio on SmartSDR CAT as the answer to a report of split not
  holding and of the radio's own hand and foot PTT not working. It is not the whole answer: the radio's own PTT is
  still being looked into, and that report stays open.

**The full list of changes is in the CHANGELOG.**
