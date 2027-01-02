# FreeDV beside Nexus

[FreeDV](https://freedv.org) is free digital voice for HF. For its current mode, RADE V2, Nexus needs
nothing else: **RADEV2** on the Phone screen receives it and sends it ([below](#radev2-in-nexus)).
You can also run FreeDV's own app (freedv-gui) beside Nexus, for its older modes for example. Nexus
owns the radio and shares it with FreeDV; FreeDV does the digital voice. When you log a contact in
FreeDV, it lands in the Nexus log by itself, and the Phone screen can list the calls FreeDV hears.

This page says what to set in FreeDV, and what Nexus does with what FreeDV sends it. It covers
FreeDV 3.0 and FreeDV 2.4; where they differ, both are given.

**FreeDV 3.0 and 2.4 cannot hear each other.** FreeDV 3.0 has one digital mode, RADE V2. RADE V1
and the older FreeDV modes are gone from it, and 2.4 has no RADE V2. Agree on the version with the
station you want to work.

## RADEV2 in Nexus

On the Phone screen press **RADEV2**, the sixth mode button. Nexus sets the radio to USB, on every
band, and you hear the decoded voice where you hear the radio's receive audio (**Settings ▸ Radio ▸
Receive audio on this computer ▸ Play receive audio here**; the panel says so when that is off, with
a button). RADEV2 is FreeDV 3.0's mode; FreeDV 2.4 and older cannot be heard with it. A gray
RADEV2 button means that your build of Nexus came without it.

The **RADEV2** panel shows whether a station is received, its signal, how far off tune it is
(**Center** moves the dial), the squelch, and the calls heard. **Voice** and **Band** switch between
the decoded voice and the band as it is. A call that is dimmed and says **heard once** may be wrong:
wait for it again, or listen for it by voice. A click on a call puts it in the log line. Contacts are
logged as **FreeDV** while RADEV2 is on: that is this mode's name in ADIF, the format logs are kept
in. Nexus logs nothing by itself.

**No callsign yet. Garbled? Tune ±100 Hz** stands in place of **Receiving** when RADEV2 has been in sync
for 15 seconds without a break and no callsign has come. A radio tuned about 100 to 150 Hz off can do
that: the panel shows sync, a good signal and at most about 30 Hz of tuning error, which **Center** does not cure, but the voice is garbled and no
callsign ever comes. Tune about 100 Hz up or down until the voice is clear. Nexus does not move the dial
by itself. If the voice is clear already, there is nothing to do: the station may send no callsign. The
line goes when a callsign comes, when the signal goes, and when you tune.

The first time you pick RADEV2, a message in the corner asks **Show FreeDV stations in Spots?**
**Show** turns on **Show stations from the FreeDV list**, and the stations that send FreeDV now stand
[among your spots](spots.md#freedv-stations). **Not now**, **✕** or **Esc** leaves it off, and Nexus
connects to nothing for it. Either way it does not ask again; the switch stays in
[Settings ▸ Spots and alerts](settings-reference.md#where-spots-come-from-and-who-hears-you). The
message goes away while you transmit and comes back the next time you pick RADEV2, until you answer
it. It does not appear in a contest, in an unassisted entry or while somebody watches the screen over
Nexus Remote.

**To talk,** you need a microphone at the station's computer and a radio that takes its transmit audio
from the computer, as it does for FT8:

1. Choose the microphone in **Settings ▸ Radio ▸ Computer microphone (Phone)**. Without one the panel
   says so, with a button that takes you there. **Use this computer's microphone** may stay off:
   it is for USB, LSB, FM and AM.
2. Hold **PTT** or the **Space bar** and talk. The radio goes on the air with your first sound, not
   with the press. The other station misses your first ¼ second.
3. Let go. The radio goes off the air about 0.3 seconds later, after the signal that ends the over.

Your callsign goes out with your voice, once you have talked for about 4.5 seconds. If you stop
sooner, the other station does not get it: say it by voice. **Stop TX** and **Esc** stop an over at
once, and one over lasts ten minutes at most.

- **Nexus sets the level of your voice.** It raises a quiet voice by up to 24 dB and holds back a loud
  one, so that the other station hears every microphone about equally loud. In a pause it does not turn
  itself up, but with a quiet voice the room gets louder too. A new microphone takes a few seconds of
  talking to settle; the next over begins where the last one ended. To switch it off: **Settings ▸ Phone
  ▸ RADEV2: automatic microphone level**. Short peaks are held back either way.
- **Microphone** in the panel shows your microphone as it comes, with one word. **good** is all you
  need. **too quiet** means that Nexus hears no clear voice: come closer or turn the microphone up.
  **too loud** means that your voice is cut off at the microphone, which nothing can repair afterwards:
  turn the microphone down in the computer's sound settings. Nexus opens the microphone only while you
  hold PTT, so on receive the panel has the word for your last over.
- **The radio is in its data mode (DATA-U, USB-D) while RADEV2 is on,** so that it takes the computer's
  audio and not its own microphone. If the radio transmits but no power comes out, look at which input
  the radio uses in that mode: it must be USB, or the rear connector your interface is on.
  With **Data modes use plain SSB** ticked for that radio it stays in plain USB, as it does for FT8.
- **Power** follows the lower of your limits for Phone and Digital in
  [Settings](settings-reference.md#power-and-safety).
- **A press that cannot go out says why:** TX is off, the frequency is outside your license for voice,
  no callsign or no microphone is set, or RADEV2 is not running. A Novice or Technician may not send
  it from 28.300 to 28.500 MHz, where the license covers single-sideband voice only.
- **Only PTT at the station sends RADEV2.** The voice keyer, a logger, a program on TCI and Nexus Remote
  are refused while it is on: choose USB or LSB for those. **Tune** still sends its plain carrier, and
  Stop TX stops it.
- **If RADEV2 or the microphone stops during an over,** the radio goes off the air within about 0.3
  seconds. A radio that answers very slowly can end an over too: press again.
- **The radio's own microphone key, a foot switch at the radio and the radio's VOX are not Nexus's.**
  They key the radio in RADEV2 too, and what goes out is not RADEV2: nothing, or plain voice, as the
  radio is set up. Nexus cannot stop them. While one of them is on, the panel says **Your radio is
  keyed, not by Nexus: this is not RADEV2.** It can say so only where the radio reports its PTT to
  Nexus over CAT; with one that does not, nothing on the screen shows it.
- **No split goes with you into RADEV2,** because the radio's transmit side would still be in plain
  USB. A split put on in Nexus goes off. Turn off one you set at the radio yourself. If you want a split
  in RADEV2, put it on after you have pressed RADEV2.
- **RADEV2 stays on** when you press a band button, change to your other radio, or go to CW or FT8 and
  come back to Phone. It ends when you press another mode button, click a phone spot, or tune to a
  repeater, an FM channel or an SSTV channel.
- **The band menu lists the channels** while RADEV2 is the mode: FreeDV's own list
  ([below](#7-where-freedv-is-the-channels)), each under its band. A press tunes there and stays in
  RADEV2; the panel has the same channels of the band you are on as buttons. A channel with a lock
  cannot be picked, and the row says why: your license does not cover it, or it is outside the band
  where your call sign is from. **only where allowed** means that some countries do not allow it and
  Nexus does not know whether yours does. The menu shows the bands it always shows: a band your
  license has no phone on is listed too, with its channels locked.
- **A band button takes you to the band's first channel** that you may use for certain, until you
  have tuned the band yourself in RADEV2; from then on it brings you back to where you were. On a
  band with no such channel it goes where it goes in USB and LSB. With a US call and no US license class
  set, it starts where a General may talk: 7.194 on 40 m, not 7.174, and just above 3.800 on 80 m.
  Nexus remembers RADEV2's frequencies apart from those of USB and LSB, until it is closed.
- **If RADEV2 stops,** Nexus starts it again, three times at most. It is a program of its own that
  comes with Nexus, **nexus-radev2** in Task Manager. If it does not come back, the panel says so and you hear the radio's plain sound again. PTT is refused then: choose USB
  or LSB, or press **Start again** in the panel.
- **RADEV2 needs no RX Level of its own.** The 30 dB that is right for FT8 is right here too: Nexus
  raises quiet audio for RADEV2, and for RADEV2 only, so a steady signal gives an unbroken voice
  anywhere from 24 to 75 dB. When stations of very different strength take turns, a weak one can break up
  for a moment if the level is around 30 dB or lower. This was tested with simulated signals.
- **A voice that breaks up all the same** can be a signal that fades: watch the signal in the
  panel. If this computer was the cause, the
  [diagnostic log](troubleshooting.md#the-diagnostic-log--what-to-send-us-when-it-wont-start) shows it:
  while a station is received, Nexus writes one `radev2` line a minute there with the receive level, the audio
  that was lost and how often the speaker ran empty.
- **● REC records what you hear:** the decoded voice, with silence where no station is decoded, so the
  recording is as long as it took. It does so with **Play receive audio here** off too. With **Band** pressed it
  records the band as it is. While you transmit it records what the radio sends to the computer at that
  time, as in the other modes: on many radios nothing. RADEV2 can be switched on or off in the
  middle of a recording.
- **Save a WAV per logged QSO** saves the same as REC: with RADEV2 on, the last minute before you log
  has the decoded voice, and silence where no station is decoded.
- **Listen in Nexus Remote** carries the band as the radio hears it, not the decoded voice.

The rest of this page is about FreeDV's own app beside Nexus.

## 1. Rig control: FreeDV talks to the radio through Nexus

Only one program can hold the radio's CAT port, so FreeDV does not open it. It talks to Nexus's
CAT broker instead, which is **on by default**.

In FreeDV 3.0, open **Settings ▸ Edit Settings…** and its **Radio** tab. In FreeDV 2.4, open
**Tools ▸ CAT and PTT Config…**. There:

- **Enable CAT control via Hamlib**, model **Hamlib NET rigctl**.
- **Serial Device (or hostname:port):** type the address shown in Nexus under
  **Settings ▸ Other programs ▸ Programs that use this radio (rigctld)**
  (`127.0.0.1:4532` unless you changed the sharing port).
- **PTT uses:** pick **CAT**. Then FreeDV's key goes through Nexus, and every Nexus transmit guard
  still applies: Enable TX, your license class and Stop. Nexus's **Other programs may key transmit**
  switch (same section, on by default) must stay on.

**Do not use VOX or a serial PTT line (RTS/DTR) for FreeDV.** Both key the radio behind Nexus's
back, so none of Nexus's guards can stop them, and a serial PTT line fights Nexus for the COM port.

**Keep FreeDV's own Time-Out Timer on** (it is on at 180 seconds in both versions: **Rig Control** tab, under
**Settings ▸ Edit Settings…** in 3.0 and **Tools ▸ Options…** in 2.4). Nexus does not
yet put a time limit on a key held by a sharing program.

## 2. Which section, and which sideband

Run FreeDV with Nexus in the **Phone** section, not Digital:

- FreeDV is digital *voice*, so it is phone under the rules. In Digital, Nexus's license gate
  judges a data emission, and with a US license class set it refuses 14.236 MHz, which is
  outside the 20 m data segment.
- In Phone, Nexus keeps the radio in plain USB or LSB, and it refuses a sharing program's request
  to switch the radio to its data mode (DIGU/DIGL, PKTUSB/PKTLSB). FreeDV asks for the data mode
  by default, so tick the box that stops it, on FreeDV's **Rig Control** tab: **Use USB instead of
  DIGU** in 3.0 (**Settings ▸ Edit Settings…**), **Use USB/LSB instead of DIGU/DIGL** in 2.4
  (**Tools ▸ Options…**).
- With the radio in plain USB/LSB, set the radio's **SSB transmit audio source to USB (or rear)**
  while you run FreeDV, and back to the microphone for SSB. The menu for this is the radio's own.

The two versions use different sidebands below 10 MHz:

| | 160, 80 and 40 m | 60 m | 30 m and up |
|---|---|---|---|
| **FreeDV 3.0** | **USB** | USB | USB |
| **FreeDV 2.4** | LSB | USB | USB |
| Nexus's Phone section on **AUTO** | LSB | USB | USB |

**With FreeDV 3.0 on 160, 80 or 40 m, set Nexus to USB yourself.** On AUTO the Phone section holds
the radio in LSB there and refuses FreeDV's request for USB. In this order:

1. Go to the band in Nexus.
2. On the Phone screen, pick **USB** in the mode buttons instead of **AUTO**.
3. Press **Start** in FreeDV. FreeDV then moves the radio to the frequency it last used: if that is
   on another band, go back to your band and pick **USB** again.

The pick lasts until you change bands, and also ends if you switch radios or click a spot. Pick USB
again each time you come to one of these bands, also when you picked the band in FreeDV. **Check
that the radio shows USB before you transmit:** in LSB FreeDV still transmits, but no FreeDV station
can decode you, and you decode none. If FreeDV says "Could not set mode", or shows the radio's mode
in red, this is why. Go back to **AUTO** for SSB voice.

FreeDV 2.4 needs none of this: its sidebands are the ones Phone uses on AUTO.

## 3. Hearing only FreeDV

Turn off Nexus's own receive audio while you run FreeDV (**Settings ▸ Radio ▸ Receive audio on this computer ▸ Play receive audio here**),
so you hear FreeDV's decoded speech and not the modem
signal underneath it.

## 4. Sound devices, by computer

FreeDV needs two sound devices: the radio's (input and output) and yours (microphone and
speakers or a headset).

- **Windows and macOS** let Nexus and FreeDV use the radio's sound card at the same time.
- **Linux and the Raspberry Pi:** FreeDV needs PipeWire or PulseAudio. When Nexus's audio device
  is a card picked by name (an entry beginning `plughw:`), Nexus opens the card directly and FreeDV
  may not be able to open it too. The `default`, `pulse` and `pipewire` entries go through the
  desktop's sound server and can be shared. Nexus and FreeDV on one sound card on Linux have not
  yet been tested together.
- **Raspberry Pi:** FreeDV's own aarch64 build is for a Raspberry Pi 5 or later.
- **FlexRadio:** use FreeDV's own Flex waveform (the FDVU/FDVL modes). Nexus leaves those modes
  alone.

## 5. FreeDV's contacts land in the Nexus log

FreeDV 2.2 and later can hand each contact you log to a logging program ("QSO Logging", in
WSJT-X's network format). Nexus listens for them on **`127.0.0.1:2239`**, on by default.

On FreeDV's **Reporting** tab (**Settings ▸ Edit Settings…** in 3.0, **Tools ▸ Options…** in 2.4),
tick **Enable QSO Logging** and set the address to **`127.0.0.1`** and the port to **`2239`**.
FreeDV's default port is 2237, but on most stations 2237 already belongs to
GridTracker or JTAlert, and it is where Nexus sends its own WSJT-X messages.

What happens when you press **Log QSO** in FreeDV:

- The contact goes into the Nexus log as mode **FreeDV**, with the call, grid, frequency and band,
  the reports, the name and the comment FreeDV sent. It is written to ADIF, LoTW and the other
  services as `MODE=DIGITALVOICE SUBMODE=FREEDV`, the form LoTW counts as phone.
- The same contact sent twice is one contact. FreeDV 3.0 sends every contact twice, in two message
  formats, as WSJT-X does; Nexus logs it once and uploads it once.
- **Only under your own call.** FreeDV sends the station call it is set to. If that is not your
  station call in Nexus (Settings ▸ You), the contact is **refused**, never written under the
  wrong call. The reason shows under the switch in Settings, in the Phone screen's FreeDV pane and
  in the connection log. Fix the call in FreeDV and log the contact again.
- **The start time is the end time.** FreeDV sends one time, the moment you pressed Log QSO, and
  Nexus records exactly that for both. Nexus does not invent a start time.
- Contacts from FreeDV count for the Needed board's **New mode** as FreeDV, a mode of its own: a
  FreeDV station is a new mode for a country until you log a FreeDV contact with it. (With
  **Settings ▸ Spots and alerts ▸ Count new modes by class** on, it counts as phone.)

The switch, the port and the listener's state are under **Settings ▸ Other programs ▸ Contacts other programs log ▸ Accept contacts other programs log**.
The port is bound to this computer only, unless
you turn on **Accept from devices on my network** there. If another program already holds the
port, the address there is replaced by the reason; pick another port in Nexus and the same one in
FreeDV.

FreeDV's contacts go to QRZ, Club Log, eQSL and your other services like the contacts you log in
Nexus (held while contest mode is on), and one you also logged in Nexus within five minutes is
not written twice.

### Contacts from other programs

The same port takes the contacts other programs log, so Nexus can stay your log while another
program runs the radio:

- **WSJT-X, JTDX, MSHV:** add `127.0.0.1:2239` as a second UDP server (or forward to it from
  JTAlert or GridTracker). Nexus reads their QSO Logged and Logged ADIF messages; a program that
  sends both for one contact is logged once.
- **N1MM:** add `127.0.0.1:2239` to its contact broadcast. Edits and deletes in N1MM are not read
  yet: a contact changed there stays as it was first logged in Nexus.
- **Anything that sends ADIF over UDP**, Ham Radio Deluxe or Log4OM style.
- **The S.A.T. satellite tracker** (it sits on your network, not on this computer): on the S.A.T.,
  set **QSO LOG TYPE** to **Log4OM** or **HRD**, **QSO LOG IP** to this computer's address, and the
  port to **2239**; in Nexus, turn on **Accept from devices on my network**. *(The fields the
  S.A.T. sends have not yet been checked against a real capture.)* Anything on your network that can send to the port can log contacts, and they go on to your logging services under your call: the allowed address narrows who may send, but it is not a password, so turn this on only on a network you trust.

The same rules apply to every program: only under your own station call, a toast and a line in
the connection log for each contact, **Logged via** the program on the contact's card, and nothing
sent back to WSJT-X UDP, HRD, N1MM or DXKeeper.

Nothing FreeDV sends to this port can key, tune or change the radio.

You can also log a FreeDV contact by hand: in the Phone screen's log strip, open the
other-radio entry and pick **FREEDV** as the mode.

## 6. The calls FreeDV hears: the Phone FreeDV pane

FreeDV 2.4 and later can broadcast each callsign they decode. This is off until you tick **Enable
UDP Broadcast** on FreeDV's **Reporting** tab; leave its address and port as they are. Nexus can list them in a **FreeDV pane**
on the Phone screen: add it from **⊞ Panels**. The pane shows whether FreeDV is talking to Nexus
(its logging messages arrive), the last contact it put in the log, any refusal, and the calls it
heard. A click on a heard call puts it in the log strip's call field. Nothing in the pane logs,
keys or tunes by itself.

Listening for heard calls is **off by default** in Nexus too. Turn it on with the pane's **Listen for them**,
or under **Settings ▸ Other programs ▸ Contacts other programs log ▸ Calls FreeDV hears**. Nexus then listens
on FreeDV's default broadcast (`224.0.0.1`, port `7177`) and takes calls only from the FreeDV on
this computer. Windows may ask once whether Nexus may use the network. If you set FreeDV's
broadcast address to `127.0.0.1` with port `7177`, Nexus hears it there too.

The list is this session's only; Nexus does not keep it.

## 7. Where FreeDV is: the channels

These are the HF frequencies FreeDV's own app lists as where FreeDV stations are, as the dial reads.
Below 10 MHz the two versions show different dials for the same place: 3.0 uses USB, so its dial is
3 kHz lower than the LSB dial of 2.4. The signal is centered 1.5 kHz from either.

| Band | FreeDV 3.0, USB | FreeDV 2.4 | Note |
|---|---|---|---|
| 160 m | 1.867 | 1.870 LSB | Europe, Africa and the rest of Region 1: only if your country allows 160 m above 1.850 |
| 80 m | 3.622, 3.640, 3.690, 3.694 | 3.625, 3.643, 3.693, 3.697 LSB | US: Extra class only |
| 80 m | 3.800 | 3.803 LSB | **Not in Europe, Africa and the rest of Region 1: 80 m ends at 3.800 there, and this signal is above it, with 3.0 and with 2.4.** US: Advanced and Extra; General with 2.4, and with RADEV2 in Nexus |
| 60 m | 5.4035 | 5.4035 USB | the US channel centered on 5405.0 kHz; above the worldwide 60 m band |
| 60 m | 5.3685 | 5.3685 USB | not a US channel; above the worldwide 60 m band |
| 40 m | 7.174 | 7.177 LSB | US: Advanced and Extra; Nexus refuses a General here |
| 40 m | 7.194 | 7.197 LSB | US: General, Advanced and Extra |
| 20 m | **14.236**, 14.240 | the same, USB | 14.236 is FreeDV's 20 m center |
| 17 m | 18.118 | the same, USB | |
| 15 m | 21.313 | the same, USB | |
| 12 m | 24.933 | the same, USB | |
| 10 m | 28.330, 28.720 | the same, USB | US: Nexus refuses a Novice or Technician here |

**Outside the US, check the band edge yourself.** FreeDV's list is the same all over the world, and
the bands are not. With **Outside the US** as your license, Nexus does not stop you from transmitting
outside your band. The table names the channels that are outside the band in a whole region:

- **Region 1** is Europe, Africa, the Middle East and northern Asia. There 80 m is 3.500 to 3.800,
  and the international 160 m band is 1.810 to 1.850. Some countries allow 160 m up to 2.000.
- **60 m** is 5.3515 to 5.3665 in most of the world. Both FreeDV channels are above that, so use one
  only if your country allows that frequency.

The other channels are inside the band in all three regions, but your own country's rules can be
narrower.

**With a US General class set in Nexus,** FreeDV 3.0 can transmit on 40 m at 7.194, not at 7.174, and
on none of the 80 m channels. Phone for a General begins at 7.175 and at 3.800. Nexus cannot hear
where in the sideband a program puts its audio, so it counts from the dial, and 7.174 is below the
edge. On 3.800 it also counts the LSB side, which Phone normally uses there, and that reaches below
the edge. On 80 m, tune a little higher, to 3.803 or above, with a station you have agreed it with.

**RADEV2 in Nexus is checked on USB alone,** the side it is always sent on, so a General may use it from
3.800 and from 7.175 up, 3.800 itself included. An Advanced gains the 3 kHz above 3.700 and 7.125, an
Extra those above 3.600 and 7.125, and all three those above 1.800. For this your radio has to tell Nexus
over CAT that it is on USB. Until it has, for up to about 3 seconds after each change of frequency in Nexus, and
all the time with a radio that does not report its mode, Nexus checks LSB as well, as it does in USB.
With OmniRig that depends on the rig file: some do not read the mode, and Nexus's own last command does
not count as the radio's answer. Nexus also checks both sides in a split, while the second receiver of a
radio is selected, and when the radio leaves the question for its mode unanswered, until it answers again.
Before PTT and before Tune, Nexus sets the radio to USB once more; if the radio says that it refuses,
both sides are checked before it transmits. Hamlib does not pass a refusal on: after turning the radio
to LSB by hand, wait a few seconds before you transmit. If the radio stands on
LSB, Nexus checks that side, on every band: PTT is refused near the lower edge of your segment, and
everywhere on 60 m, where the US allows only USB.

**If you came from 2.4:** the first start of FreeDV 3.0 moves the frequencies you had saved in it
below 10 MHz (except 60 m) down 3 kHz, once. A FreeDV frequency you starred in Nexus as LSB stays as
it was: save it again 3 kHz lower, as USB.

14.236 MHz is also the second SSTV overflow channel in Nexus's SSTV list, whose note now says it is
FreeDV's 20 m center. Check before sending an image there.

## 8. Who is on the air: the FreeDV list as spots

FreeDV's programs report to the FreeDV project's server, qso.freedv.org, who is connected, on which
frequency, who is sending and who decoded whom. With **Show stations from the FreeDV list** on, in
[Settings ▸ Spots and alerts](settings-reference.md#where-spots-come-from-and-who-hears-you) (off as
Nexus ships), Nexus reads that list and shows its active stations with your other spots:
[Spots ▸ FreeDV stations](spots.md#freedv-stations) says which, and what their rows mean.

Nexus only reads. It sends neither your callsign nor your location, so this does not put you on the
list: FreeDV's own program does that, if you turn its reporting on.

## Related

- [Interop](../interop.md#the-cat-broker--sharing-one-radio): the CAT broker and the other programs that share the radio.
- [Programs that share the radio](share-the-radio.md): the other programs, one recipe each, and what does not work yet.
- [Phone (SSB)](phone.md): the Phone screen.
