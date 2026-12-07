Nexus 1.26.0 beta 7

This is the last beta before the 1.26.1 stable release. It turns the Open Spotting Network off until you turn it on,
puts right more of how FT8 and FT4 contest contacts move on when you double-click, and brings in what testers asked
for after beta 6. It is still a beta: please run it alongside your usual setup, not in place of it, for anything that
matters, such as a contest or a DXpedition pile-up. If something goes wrong, **Help ▸ Report a problem** makes the
file to attach.

## The Open Spotting Network

- **The Open Spotting Network is now off until you turn it on.** The welcome's box, **Take part in the Open Spotting
  Network**, now starts unticked: tick it to take part. Left unticked, Continue turns nothing on and nothing is sent.
  Nothing is sent until you turn it on from the welcome's Open Spotting Network screen or from **Settings ▸ App ▸ Open
  Spotting Network**, whatever a settings file, an imported backup or a saved profile says. **If you already said yes
  in an earlier 1.26 beta, that still counts**: it keeps sending as before, with nothing new to answer, and the same
  goes for a settings backup saved then and restored now.
- **You see what taking part sends before you decide.** Both of those screens now list it before the switches: what
  each record says, what goes once a minute, that the server sees your internet address, what is never sent, how to
  stop, the full account at openspotting.org/your-data, and that you can have your records removed by writing to
  hello@openspotting.org. Both also say: "After each test of the score, the calls it was tested on are published
  without your callsign: a number in its place, the hour, band and mode, the score, the signal report, whether a
  contact was made, and the callsign of the station you called."
- **Nexus now also sends how strongly you hear each station, to improve the score.** While you take part or show
  scores, the once-a-minute score request carries, beside each station's callsign, the dB of your latest decode of
  that station on the same band and mode, if it is at most five minutes old. Nothing else in what Nexus sends
  changes, and it still sends nothing while a contest runs.
- **Calling a station the network has not scored yet asks for its score at once**, instead of waiting for the next
  minute, so that call can still make a record. It does this at most once for each station. Nothing about how or
  when Nexus transmits changes.
- **The network can be turned on or off only at the station's own computer.** From another computer driving the
  station, the two switches show as they are at the station, marked Set at the station, and a save from there leaves
  them as they are.
- **The network's screen at the end of setup now waits until you close Settings**, if you asked the setup wizard to
  open Settings ▸ Confirmations when you finish. It used to open on top of Settings.
- **Steadier with the network's server.** Nexus keeps scores for an hour at most, backs off when the server says it is
  busy (and keeps waiting even if you turn the network off and on again), asks about at most 100 stations at a time,
  with the station you are calling first, and a beta now names itself to the network as a beta.

## FT8 and FT4

- **In a contest, double-clicking moves the contact on as WSJT-X does (#625).** Double-clicking the bare signal report
  of the station you are working in the RTTY Roundup's or EU VHF messages now answers with the report you heard them
  at, and that is the report logged as sent. Double-clicking the rogered exchange of a station you have just logged
  sends RR73 again without logging the contact a second time, in a run and in search and pounce. In search and pounce
  the contact now stays in the contest instead of becoming an ordinary QSO. Two places Nexus differs from WSJT-X on
  purpose: after a contact is logged, a line that station sent to someone else is not answered, because that would
  call a station you have already logged; and after you change band, that station repeating its rogered exchange on
  the new band is not answered with the old band's RR73, because the old band's contact is over. Tested in software
  only; not yet tried on the air.
- **The ×N repeat count is back on FT8's transmit strip** on a laptop-sized window and in the Simple layout (#630). It
  shows whenever your message has gone out more than once, beside the call and report.
- **PSK Reporter spots carry the time the period started**, as WSJT-X's do (#591), on FT8, FT4 and the other modes
  that spot from the decoder. JS8 and JTTY spots are unchanged.
- **A radio's SPLIT that Nexus last saw on is no longer forgotten** when the CAT broker starts or stops on the radio's
  port, or Nexus's TCI server starts or stops, with Split operation set to Fake It. Turn SPLIT off on the radio to
  transmit again.

## What testers asked for

- **Hide POTA, SOTA, WWFF and new-park spots on the Needed board (#628).** Four new chips, **Hide POTA**, **Hide
  SOTA**, **Hide WWFF** and **Hide new parks**, take every row with that tag off the board, whatever else the station
  needs. They are saved with the board's other filters, and Clear takes them off with the rest.
- **The Needed board's confirmation chip and filter chip now say the same word (#628):** **UNCONFIRMED** in English.
  The filter chip that said **Needs confirm** now says **Unconfirmed**. Elsewhere (the FT Call Roster, the Stations
  list, the station card) the chip still says **LoTW**.
- **A watched station wears the colour you gave it** on the Needed board, the Needed on this band list, the band map,
  the band activity strip under the VFO and the Phone and CW scope tags too (#634). An entry with no colour stays
  green.
- **A park newly on the air shows a pop-up as well as the double beep (#631)**, naming the park, so it is no longer
  easy to mistake for the watch-list or new-DXCC beep. With pop-ups off you get the beep alone, as before.
- **WAS counts the state LoTW confirmed, when it differs from the state in your log** (discussion #623). Your log's
  State stays as you entered it; Worked All States, the Needed board, the award lists and the Logbook's state
  statistics count LoTW's state, and Awards lists every such contact under **LoTW counts as another state**.
- **The squares on the Journey's Worked All States and CQ Zones boards say which state or zone they are**
  (discussion #623), so you no longer have to count along to find Arizona.

## Radios

- **COMP on an Icom shows the radio's own step (#633)**: 0% at 0, 50% at 5, 100% at 10, on the desktop and on Remote,
  where an IC-7300 used to read 4% at 0 and 96% at 10. Setting the level from Nexus works as before. Not yet checked
  on the air on the IC-7000, the IC-9100 or Icoms from before 2010. A Xiegu X6100 is read the Icom way, but its scale
  is not yet confirmed.
- **Spots on a Flex radio's own panadapter (discussion #624), not yet tested on a real Flex.** With Nexus's own Flex
  client running the radio, **Settings ▸ Radio ▸ Rig & CAT ▸ Advanced** has a Beta switch, **Spots on the radio's
  panadapter (Beta)**, off to start. Turned on, the Needed board's stations appear on the panadapter in SmartSDR or on
  a Maestro, in the colour of their need, at most 100 at once. Clicking one there does nothing, and spots from other
  programs are left alone. On firmware that does not report spot status back, Nexus adds one spot only, until it
  reconnects.

## Transmit strips on a laptop screen

- **RTTY's TX meter bars are readable on a 1600×900 window in every language.** Where the strip has no room, the
  power slider and meters move to a second line instead of being squeezed to a few pixels.
- **JS8's transmit strip fits a 1366×768 laptop in German and Russian**, and **Tempo's in every language.** The meters
  get their room first, and below about 1600 px wide the power or drive slider drops its word (the tooltip still
  names it).
- On all three, TX On/Off, Tune, ATU and Stop TX do not move.

## Also

- **A computer the station no longer lets log to its shared log now says why**, instead of showing a bare disconnect.

## Known limits

- **Winlink mail:** Winlink's main server refuses Nexus until Nexus is registered with the Winlink team.
