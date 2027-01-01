Nexus 1.27.0 beta 3

Talk in digital voice with **RADEV2**, see a new globe, and keep a separate logbook for a club or event call. A lot of
the rest is repairs to CW, split, RTTY and FT2.

**Make your first transmissions into a dummy load.** RADEV2 has been sent and received on the air with a test version.
Most other changes to how Nexus keys, tunes and stops your radio have only been tried with simulated radios. If something
goes wrong, **Help ▸ Report a problem** makes the file to attach.

## RADEV2: digital voice on the Phone screen

Press **RADEV2**, the sixth mode button. Nexus receives and sends the digital voice of FreeDV 3.0, with no other program.

- **It works with FreeDV 3.0 stations only,** not with 2.4 or older, and it uses **USB on every band**, also on 160, 80
  and 40 m. Nexus sets that for you. The band menu lists FreeDV's channels.
- **To talk,** choose your microphone in **Settings ▸ Radio ▸ Computer microphone (Phone)**, then hold PTT or the Space
  bar. The radio must take its transmit audio from the computer, as for FT8.
- **Your callsign** goes out with your voice once you have talked for about 4.5 seconds.
- **Microphone level:** Nexus raises a quiet voice and holds back a loud one. The panel says **good**, **too quiet** or
  **too loud**.
- **● REC** records the decoded voice. Press **Band** in the panel to record the signal instead.
- **Tuning hint:** if no callsign comes for 15 seconds, the panel tells you to try 100 Hz up or down.
- **FreeDV stations in Spots:** the first time you press RADEV2, Nexus asks once whether to show them. They then stand in
  Spots and on the maps, and RADEV2 stations in Needed too. Nexus only reads the list: it sends neither your call nor
  your location.

**What was tried:** voice went out and came in on the air with a test version. The microphone level, REC, the tuning hint
and the live station list have only been tested in software.

## What you will notice

- **3D globe on Conditions:** soft light instead of dots, so a busy evening no longer turns it white. The aurora stands
  as moving curtains, and each space-weather alert has its own color. You also see how old a station is, rare grids, a
  path line you can read, and your beam heading (tick **Beam heading (rotator)** in **Layers**).
- **Flat, Globe and Beam maps:** the line your rotator points along is wider and near white, so you can find it.
- **A logbook of its own for a profile:** for a club or event call that must not mix with your log. Start Nexus with a
  name of your choice, such as `--profile EVENT-2026`, pick **Settings ▸ Logbook ▸ Data & log folder ▸ Its own logbook**,
  then close that window and start it the same way again: until then contacts still go into your station's log. The new
  log starts empty, nothing is moved, and an amber **LOG** tag shows that it is open (#738).
- **APRS map:** it opens fitted to the stations you hear, with distance rings and a scale bar. Pick a station to see its
  distance, its bearing and the way its packet reached you.
- **Best times:** choose **Best**, **Short path** or **Long path**. A large **L** marks the hours when the long path is
  better (#828).
- **JT65, Q65 and FST4:** a report you hear is answered in your next over, as in WSJT-X, not one turn later.
- **Moonbounce:** pick **EME** in **Boards ▾** on the FT screen for a Moon panel with Doppler and echo delay. JT65 and Q65
  can decode the way moonbounce needs it: two switches in **Settings ▸ Weak signal ▸ JT65**, both off at first. Nexus
  does not steer the radio for Doppler.
- **Plug a radio in** and a small message names it, as far as USB tells. **Set it up** opens the setup and never changes
  a radio you already have.
- **Sound card finder:** setup now finds the radio's own sound card by where it is plugged in, also with two radios of
  the same model. Where it cannot tell, it says so and leaves the choice to you.
- **Worked before (B4)** can count from January 1 or from a date you choose: **Settings ▸ Logbook ▸ B4 counts from**. Only
  the marks change (#746).
- **Callsign card on FT8 and FT4:** it says first when you last worked the station. You can set its height (#800), and it
  can close up when nobody is picked (#596).
- **Spots:** a click on a spot a skimmer named CW, RTTY, PSK, FT8 or FT4 opens that screen with the station in the
  decoder (#823). The spot you clicked stays marked (#795).
- **Countries ▾:** **Hide them even when they're new to you** is always there now, and the Call Roster keeps a station
  that is calling you (#822).
- **Satellites:** **Stop TX** is on the screen and in its own window. Meteor weather satellites on 137 MHz are in the
  list, to receive only. Nexus does not decode their pictures (#773).
- **Conditions:** every area in **Next hour by area** names its countries. Stations outside North America get it as a
  region (#813). The Contests box names its source, the WA7BNM Contest Calendar.
- **Switches on the radio,** such as NB, NR, notch and VOX, show in Nexus within about 6 seconds (#768).
- **Help ▸ About Nexus:** the version, the license, the WSJT-X authors' notice and a link to the source code.

## Repaired

**CW**

- **Serial key line (DTR or RTS):** a long text keeps its letters and spaces (#802).
- **The radio's own keyer:** when the radio answers late, the message ends cleanly and Nexus connects again, so your next
  message goes out whole (#802).
- **Apostrophe and quotation mark** are sent where the keyer can send them. Nexus names a character it leaves out. Text
  that was not sent stays in the field (#802).
- **CW decoder:** it keeps the spaces between words and the second E of a fast double E, prints fewer letters twice, and
  hears weak signals better through a wide filter.

**Split, band and mode**

- **A mode you pick with SPLIT on** goes to your transmit side too. Before, you could hear a station in LSB and call it
  in USB.
- **SPLIT turned off while you transmit** waits until you stop, so your over no longer lands on top of the DX.
- **Phone and CW:** the button of the band you are on leaves the frequency, mode and split alone (#793).
- **FT8, FT4, JS8 and the other timed modes** set their own mode again before each over if you changed it at the radio.
  If you use plain USB on purpose, turn on **Data modes use plain SSB**.
- **RIT off at a band edge** no longer lets you transmit outside your privileges.

**Stop and safety**

- **Stop TX** sends its unkey even when the radio does not answer, and no longer waits for a spot that is being posted.
- **Icoms with Native Icom CI-V on, such as the IC-9700:** Stop TX no longer waits for a meter reading that comes late.
  **Stop transmitting when SWR is high** now also works while you talk through the computer's microphone. Both stops
  worked on one IC-9700, into a dummy load. Late answers were only tried with simulated radios.
- **IC-7600, IC-7800 and IC-746PRO:** a key pressed as you turn the knob is now rarely reported as failed.
- **If Nexus crashes while it transmits** with PTT by CAT, it unkeys the radio first. This covers most crashes, not a
  hang or a power cut: keep your radio's time-out timer on.
- **Two programs, two radios:** Nexus no longer keys a radio that belongs to another program's rigctld. The light shows
  **CAT ✗**.
- **SSTV's own RF power** holds for every picture, also after you turned the power up at the radio.
- **A double click on a dialog's button** no longer presses what lies under it.

**FT2, FT8 and the other digital modes**

- **FT2 on Fast and Norm** missed more than half of the stations. It now hears them, and a station you are working is
  heard deeper. When **Deep** is too slow for your computer, Nexus says so (#740). Tested on made signals only.
- **Field Day on FT8 and FT4:** a portable call such as W1AW/P no longer goes out as another call. Many stations still
  cannot answer one, so sign without /P if your license allows it.
- **RTTY:** on USB, a channel you pick is on its frequency. The log and **Spot me** now use your mark frequency, not the
  dial. Contacts already in your log are not changed.
- **JS8:** a message you send shows once (#824).
- **The "?"** for an uncertain decode stands only where it belongs.
- **FT waterfall in its own window:** its room is free at once, and there are never two (#718).
- **Stations list on small screens** can be scrolled again.

**The rest**

- **Computer microphone:** no more short gaps in your voice while Nexus reads the meters. A radio that is very slow to
  answer can still leave some, shorter than before.
- **LoTW:** a big download is no longer cut off after 10 minutes, and your new confirmations come first (#791).
- **Nexus with a second computer over Remote:** it should no longer close by itself after some minutes (#521, #797). This
  was found and tried on Linux, not yet on Windows.
- **Remote:** when you remove a computer on the web page that joined by signing in, Nexus now takes it off your station's
  own network before it does anything else. One you paired with a code is removed at the station, as before.
- **WSJT-X as the source:** Nexus says when it could not open the port, and keeps your choice.
- **FST4 and FST4W:** Nexus no longer closes after many hours of decoding.
- **Open Spotting Network:** it is no longer told "nothing heard" when Nexus was not really listening.
- **Beta updates on the .deb packages:** with **Receive beta (pre-release) updates** on, Nexus now tells you about a
  newer beta (#831).

## Please try

Dummy load first, then the air. Tell us your radio, how it is connected, the UTC time and what you saw.

- **RADEV2:** Is your voice clear at the other end? Does the panel's word for your microphone fit? Does a recording have
  the voice? Does the hint come when you tune 100 Hz off a good signal, and go when you tune back? Do stations come into
  Spots after you press **Show**?
- **Windows with an FTDX10 or IC-9700:** start Nexus, then plug the radio in. Does the message name it? Does
  **Detect my radio** pick the radio's own sound card?
- **JT65, Q65 and FST4:** is a report answered in your very next over? If not, note the mode, what Nexus sent, and the
  second the radio keyed.
- **CW:** a long text with your usual keyer. Note the keyer, the speed, what you typed and what was sent. Press **Stop
  TX** in the middle once.
- **Short looks:** **B4 counts from**, the **EME** board, **Help ▸ About Nexus**, and **Stop TX** on Satellites and in its
  window.
- **Two Windows PCs on Remote:** does Nexus stay up at both ends?

## Known issues

**New in this beta**

- **Icoms through Hamlib,** the usual connection unless you turned on **Native Icom CI-V**: SPLIT can go off by itself
  after an over, in CW and voice, and the next one then goes out on your receive frequency. 1.26.4 and beta 2 do it too.
  Look at SPLIT before every over. If it is off, turn it on again and check your transmit frequency.
- **RADEV2:** the voice keyer, other programs and Nexus Remote cannot send it. Your radio's own microphone key, foot
  switch and VOX still key the radio, but what goes out is not RADEV2, and Nexus cannot stop it: use PTT or the Space bar
  in Nexus.
- **RADEV2 and SPLIT:** a split you set at the radio itself can stay on. Turn it off at the radio first.
- **A FreeDV station clicked in Spots** on 160, 80 or 40 m gives LSB. For RADEV2, press **RADEV2** after the click.
- **SPLIT through OmniRig:** set the mode of VFO B at the radio yourself.
- **Remote with a second computer:** until this is proven on Windows, stay near the station and keep the radio's time-out
  timer on.
- **JT65, Q65 and FST4:** if you press Call CQ, pick another station or change your Tx frequency in the last seconds of
  the other station's period, your over can start late or wait for your next turn.
- **RTTY, PSK and JTTY** do not set the mode again yet. If you changed it at the radio, look at it before you send.
- **Two radios of the same model** look alike when programs share a rigctld.
- **Plug-in message:** with FLRig, OmniRig or NET rigctl, Nexus can ask about the radio you already have. Press **Never
  for this one**.
- **CW with the radio's own keyer:** the apostrophe goes only to the IC-7300, IC-7300MK2, IC-9700, IC-905, TS-590S,
  TS-590SG, TS-890S and TS-990S. Other radios refuse a text with one in it.

**Still there from beta 2**

- **VFO B:** transmit stays locked on radios that cannot confirm it (such as the FT-991A, older Icoms, the Elecraft K3,
  Xiegu and FT-857). Press A in Nexus.
- **Satellites:** leave the radio's own A/B key alone during a pass.
- **Satellites through Hamlib:** if an answer from the radio is lost or very late around the time you pick a bird, your
  key can go out on the downlink. Look at the radio before you key.
- **Split operation set to Rig:** on a FlexRadio through SmartSDR CAT, FT8 can go out in the wrong mode. On an Elecraft
  K4 the receive frequency can move at each over. Set it to **Fake It** or **None** (Settings ▸ Radio ▸ Rig & CAT).
- **The radio's own voice memory** can play to its end if the radio stops answering. Stop it at the radio.
- **XIT:** the FT-991A and FT-891 do not take it from Nexus, and Nexus does not see XIT set at any radio's own knob.
- **IC-746PRO with the sound card on the microphone socket:** turn on **Data modes use plain SSB**, or it sends nothing.
- **Alert sounds** can go out through an open microphone or VOX. Use headphones, or turn VOX off.
- **SSTV on an FT-991 or FT-991A:** the radio can bring back a higher power of its own for the whole picture.
- **Still true from beta 1:** turn SPLIT off before you restore a backup, reset, or change the radio's port or model, and
  look at SPLIT before you key in a pile-up. For the rest see "What to know" in the beta 1 notes. Its advice on VFO B,
  ISS voice, unusual repeater offsets and starting to host no longer applies.

## Installing

- **If you run beta 1 or beta 2 from a .deb,** it cannot tell you about this one. Download it by hand once.
- **If you run a test version,** download and install this beta by hand too.
- If the Windows installer offers to uninstall your old Nexus, leave **Delete the application data** unticked: your
  settings and your log are in there.

## Everything else

The full list of changes is in the CHANGELOG.
