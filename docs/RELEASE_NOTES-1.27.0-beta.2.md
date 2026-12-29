Nexus 1.27.0 beta 2

See who has heard you, let alerts speak, and keep the Logbook in its own window. Most of the other work went into
transmitting where the screen says. That part has **only been tried with simulated radios so far**: make your first
transmissions into a dummy load. If something goes wrong, **Help ▸ Report a problem** makes the file to attach.

## What you will notice

- **FT8 and FT4:** a green **H** marks stations that reported hearing you in the last 30 minutes. The frequency is larger, and
  Band Activity and Rx Frequency have their own text size and bold.
- **Logbook:** **Tools ▸ ⧉ Pop out** gives it its own window. **Log QSO** has lists for band and mode, and dates in your format.
- **Any screen's button:** right-click it to open that screen in its own window, where it has one.
- **Frequency:** a 10 Hz digit everywhere. In split, tune VFO B by its digits on Phone and CW.
- **Alert sounds:** your own WAV file, or a voice that says "Calling you" or "New one".
- **Maps:** **Only the station you work** hides all others, and an empty layer says why it is empty.
- **Openings:** "Just opened" now means the band rose clearly above its usual.
- **Station ▸ Report card:** how well a station is heard and hears, from the Open Spotting Network, only when you press.
- **Spots:** **Hide worked** can hide a station for good. In a contest it hides only that contest's dupes.
- **Phone:** a manual notch slider for Icoms that report one, such as the IC-7300.
- **No power out:** the transmit strip says so when a digital mode keys the radio without power, if the radio reports
  its power. On many Icoms with a USB cable it names the menu item to change.

## Repaired

- **Stop TX** is quick even when the radio has stopped answering, or when Nexus's link to an SDR program (TCI) is stuck.
- **VFO B and split:** after you press B, transmit waits until the radio confirms it. ISS voice and other satellites no
  longer go out on the downlink after B.
- **Satellites:** another bird picked during a pass brings its own frequencies, and transmit locks when the uplink
  is not set. On an FT-991 the tone goes to the VFO that transmits.
- **Repeaters:** offset and tone end when you change band, and return with the repeater's frequency.
- **Power:** a power limit only turns down a radio that reports its power, never up. Your power no longer goes along
  to another radio. An SSTV picture starts at your limit.
- **PTT and Tune** go out within ten seconds of your press, or not at all.
- **XIT** reaches the radio before the next over, and each radio keeps its own.
- **IC-746PRO (IC-7400):** goes to USB-D for the digital modes.
- **Rotator:** STOP ends every move asked for before it. A negative calibration trim keeps its minus: **if you typed one
  before, look at it once.**
- **VOX:** the beep after an over no longer keys the radio over and over, unless the radio is slow to report its key.
- **Logging:** **Restore** on CW brings the contact back, a power like 4.8 W can be saved, and a correction no longer rounds
  the frequency.
- **Clubs:** starting to host no longer holds up Stop TX.
- **SSTV:** ✎ and ⧉ on a received picture open the picture editor every time, also after you closed the Transmit pane.
  **Send** is gray while that pane is closed or behind another tab, so only a picture you can see goes out.
- **APRS and JS8:** a click on a station brings its card to the front, and **Show message inbox** brings the inbox.
- **FT8 and FT4:** on the Roster board the Callsign card closes when you untick it or press its ✕.
- **Linux on older computers:** the window no longer freezes and then turns white a while after FT8 comes up. Tried on
  an imitated old processor only: if yours did this, please tell us.
- **Contests:** each contest goes by the rules of the year it starts in.
- **Repeaters:** a route in the US links to RepeaterBook's own route search.

## Known limits

- **VFO B:** transmit stays locked on radios that cannot confirm it (FT-991A, older Icoms, Xiegu, FT-857). Press A in Nexus.
- **Satellites:** leave the radio's own A/B key alone during a pass.
- **Satellites and split through Hamlib:** if one answer from the radio gets lost just as you pick a bird, your key can go out
  on the last bird's uplink or on the downlink. Look at the radio before you key. To be repaired.
- **SPLIT off while you talk on the radio's own microphone** may not reach the radio, and your next over goes out on the old
  split. Let go first, then turn SPLIT off.
- **If the radio stays on the air** and answers Nexus very late, Stop TX may not end it. Press PTT in Nexus and let go, or
  unkey at the radio.
- **Split operation set to Rig** on a FlexRadio through SmartSDR CAT, and perhaps on an Elecraft K4: FT8 can go out in the wrong
  mode or beside its frequency, in 1.26.4 too. Set it to **Fake It** or **None** (Settings ▸ Radio ▸ Rig & CAT). To be repaired.
- **The radio's own voice memory** can play to its end if the radio stops answering. Stop it at the radio.
- **XIT:** the FT-991A and FT-891 do not take it from Nexus, and Nexus does not see XIT set at any radio's own knob.
- **IC-746PRO with the sound card on the microphone socket:** turn on **Data modes use plain SSB**, or it sends nothing.
- **Alert sounds** can go out through an open microphone or VOX. Use headphones, or turn VOX off.
- **SSTV on an FT-991 or FT-991A:** the radio can bring back a higher power of its own for the whole picture.
- **Still true from beta 1:** turn SPLIT off before you restore a backup, reset, or change the radio's port or model, and look
  at SPLIT before you key in a pile-up. For the rest see "What to know" in the beta 1 notes. Its advice on VFO B, ISS voice
  and starting to host no longer applies.

**The full list of changes is in the CHANGELOG.**
