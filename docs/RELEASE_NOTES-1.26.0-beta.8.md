Nexus 1.26.0 beta 8

This beta follows beta 7 on the way to the 1.26.1 stable release. It keeps Nexus's own beeps off the air and gives
them a volume and a choice of tone, keys FT2 on time on a slower computer, holds split on a Flex behind SmartSDR CAT,
fixes rotators whose controller does not answer Hamlib's capability question, says more plainly what the Open Spotting
Network publishes, and puts right a set of screens that did not quite fit. It is still a beta: please run it alongside your usual setup, not in place of it, for anything that
matters, such as a contest or a DXpedition pile-up. If something goes wrong, **Help ▸ Report a problem** makes the
file to attach.

## Alert sounds

- **Nexus's beeps no longer go out on the air (#637).** No Nexus beep plays while the radio is transmitting, whatever
  keyed it (FT8 / FT4, Phone, CW, RTTY, PSK, SSTV, the voice keyer, Tune, or the radio's own PTT where Nexus can read
  it), and a beep already sounding stops at key-up. The TX / RX earcon now plays only its falling tone when you unkey.
  No beep plays either while your default sound output is, or may be, a device a radio transmits from: to hear them
  again, make another output the system default, or set the radio's TX audio to its own device by name rather than
  "System default". On Linux, with a TX audio device set, the beeps stay silent. **Settings ▸ Spots & Alerts ▸ Alert
  sounds** says so at the top whenever the beeps are held for this reason. Pop-ups, spoken announcements and
  transmitting are unchanged.
- **Alert sounds have a volume, a choice of tone, and a beep switch of their own (#637).** The new **Alert sounds**
  section has a **Volume** from 0% to 200% for every Nexus alert sound and cue, the band-edge tones included (100% is
  the level they always had; JS8 keeps its own settings). Each sound has a **tone** menu (Standard, Lower, Higher,
  Bright or Buzzer), and My call, New DXCC and grid, CQ calls and New POTA activation each have a **beep** switch, so
  the pop-up can stay while the beep goes. Nothing changes until you change it.

## Radios and rotators

- **Split holds on a FlexRadio connected through SmartSDR CAT (#608).** On a FLEX-6000 or 8000 with the SmartSDR CAT
  rig model, pressing Split used to move VFO A to the transmit frequency and turn split off again. VFO A now stays on
  your receive frequency and the split holds. Turning the knob, or picking a new frequency in Nexus, still ends the
  split, as on every radio; on this rig model the split now goes off before the new frequency is sent, so the receive
  frequency moves. Other radios are unchanged. Not yet tried on a real Flex.
- **A rotator whose controller does not answer Hamlib's capability question now works properly (#639).** Some network
  controllers that speak rotctld answer the position and the move commands but not the question about what the rotator
  can do. Nexus kept asking, so half the position reads looked missed, the Rotor pane showed no elevation, and a turn
  could send an az/el antenna to the horizon. Nexus now asks once and remembers; when the controller reports an
  elevation, the rotator is treated as az/el, the Rotor pane shows and sets the elevation, and a turn keeps it.
- **The diagnostic log now says why the CAT link was lost, and what reconnecting found (#632).** One line when the link
  goes down, naming what went wrong and the command that failed, and one when the port has been reopened, saying
  whether the radio answers again. Nothing about how Nexus talks to the radio or reconnects has changed.

## FT8, FT4 and FT2

- **An FT2 transmission no longer waits for the FT2 decoder, so it keys on time on a slower computer (#621).** Where
  the decoder took about as long as FT2's 3.75 second period, a CQ or reply could go out almost a whole period late and
  be cut off, or not go out. FT2 is now built the way FT8 and FT4 are, and a test checks every tone against FT2's own
  encoder. If Nexus decides to send something and then does not key it, the diagnostic log now says why in one line.
- **The first slow FT8 decode after you start, change band or mode, or pick a preset no longer steps the decoder
  preset down (#583).** The next slow one still does, and a preset that stepped down now comes back as soon as decodes
  are well on time again. Nothing that goes on the air, or when, changes.
- **The FT8 waterfall and the Phone and CW scopes keep their pace on a large screen (#611).** On a wide window with a
  hundred or more stations heard, the station lists and the transmit strip's countdown redrew far more than they
  needed to, and the waterfall stuttered; on Phone and CW every S-meter move redrew the whole screen. They now redraw
  only what changed. What they show is unchanged. While you transmit on Phone, the hidden FT8 screen behind it no
  longer redraws for every power, SWR, ALC and compression reading; it catches up when you look at it, and its TX
  meters then show the last readings of the over, marking as not reported only the meters your radio does not report.

## Screens that fit

- **The Phone screen fits the window again at 1920×1080 and 1366×768**: the bottom row of panels shows whole above the
  dock and nothing scrolls. The waterfall is that much shorter; PTT, Stop TX, Tune, TX On/Off and the dock keep their
  sizes, and a scope height you set yourself is kept.
- **The CW screen's Copilot is whole at 1920×1080**, no longer partly under the dock.
- **The Phone transmit strip no longer cuts a word in half** ("SPLI") with the needle TX meters on.
- **A three-digit report fits the log line's SENT and RCVD boxes** on CW, RTTY and PSK.
- **With no rotator set up, the digital screens' transmit strip no longer keeps an empty place for one**, which on
  RTTY at 1600×900 added an empty second line.
- **Settings ▸ Services ▸ Connections no longer cuts its status words or its log lines short.**
- **Full screen in the Map pop-out now fills the screen (#638)**, and the same button or Esc brings it back.

## Phone

- **PUSH TO TALK no longer tells you to release it when Lock is on.** With Lock ticked, the keyed button reads "ON AIR —
  press again to stop". Unticking Lock while on the air unkeys as before and now also returns the button to PUSH TO
  TALK, and nothing keys until you press PTT again. PTT, Lock, the Space bar, Stop TX and Esc otherwise do exactly
  what they did.

## Logbook, spots and the rest

- **A contact you confirm while the Logbook shows only unconfirmed contacts now says where it went** (discussion #623),
  with **Show all** to find it in the whole log. The button is now called **Unconfirmed only**.
- **The Filter button on the Spots and Needed screens opens and closes the filter row again (#628).** While it is
  closed with a filter on, it reads **Filtered**.
- **A watched station wears its colour in more places (#634)**: the station card, the Chase and Chase feed boxes and the
  selected station in Connect, as well as the boards named in beta 7.
- **The contact card's recent contacts use the Logbook's QSL letters**: L LoTW, Q QRZ, E eQSL, P paper card.
- **The Logbook's keyboard hint says Enter opens the contact card**, which is what it does.
- **The error screen no longer sends you to a side rail that is gone.**
- **PSK Reporter: Nexus now asks only for the spots near you, and credits the feed.** The near-region feed behind
  "open around you", Heard near you and the band advice now asks only for reports within 800 km of you on every band,
  and counts a report PSK Reporter sends twice only once, so a busy local band can show somewhat less activity than
  before and now matches what was heard. It reconnects gently when the feed drops, and the boxes built from it, and
  Settings ▸ Licenses, carry the feed's credit line. What Nexus sends to PSK Reporter does not change.

## The Open Spotting Network

- **What the network's screens say about published calls is now complete.** On the welcome's Open Spotting Network
  step and in **Settings ▸ App ▸ Open Spotting Network**, the line on what each test of the score publishes now says
  that it covers every call made since the tested version started, that the number in place of your callsign is the
  same for all your calls in that test, and that published calls cannot be taken back. A new line says that someone
  who compares these calls with public reception reports, or the station you called, may be able to tell which number
  is you, more likely while few operators take part. The line on score requests now also says what the server keeps
  after the eight days: only the part for a station you called, for as long as that call's record. What Nexus sends
  does not change, and the box still starts unticked. The new wording in languages other than English has not yet
  been reviewed by a native speaker.
- **Nexus sends the network nothing under a callsign it would refuse, and says why.** The network takes only an
  amateur radio callsign (W9ABC/P and VE3/W9ABC are fine). With any other callsign in Settings ▸ Station nothing at
  all is sent, and the Last activity line in Settings ▸ App ▸ Open Spotting Network says why. If the server refuses
  your callsign anyway, Nexus stops at once and says the same, where before it asked again every ten minutes. Sending
  starts again when you change your callsign, or the next time Nexus starts.
- **A score is held for its band and its mode.** A score asked for in FT8 no longer stands beside the same station's
  FT4 row, and a call in FT4 no longer carries it; on the Needed board a score shows only beside a need heard in that
  same mode. Leaving FT8 and FT4 for any other mode drops the scores Nexus holds at once, rather than up to two minutes
  later.
- **A station signing with a visiting prefix longer than its own callsign now counts as that station.** VE3/K1A and
  VK9X/W1AW used to go under VE3 and VK9X; they now count as K1A and W1AW, for their calls and their score alike.
- **The list of records waiting to be sent no longer shows a score you were not shown**: it shows ••• in its place,
  with a line saying so. The record is still sent exactly as before.
- **The signal report Nexus sends with a score request** now also goes for a station you decoded on this band and mode
  in the last five minutes when you changed band or mode in between and came back.
- **A call now makes a record only when a score request in the three minutes before it**, on the same band and mode,
  included the station called. The at-once score request for a station you select, which never goes sooner than 20
  seconds after the one before it, now waits for those 20 seconds instead of being skipped, and goes then if that
  station is still the one you are working. A score request now counts from the moment it was made, so a slow answer
  no longer costs a call its record. The wait the server asks for also holds when you turn the network off or a
  contest starts.

## Linux

- **The .deb packages now install the sound library Nexus needs** (`libasound2`), so Nexus starts on a minimal install.
- **The release page and the install guide say which .deb is yours.** Run `dpkg --print-architecture`: `amd64` takes
  the `_pc_amd64.deb`, `arm64` a `_pi_arm64_` file. Every .deb is now installed on each distribution it is for before
  a release can publish it.

## The user guide

- **Every chapter of the user guide is updated for the 1.26 screens**, with new pictures.

## Known limits

- **Winlink mail:** Winlink's main server refuses Nexus until Nexus is registered with the Winlink team.
