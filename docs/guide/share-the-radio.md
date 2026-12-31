# Programs that share the radio

Only one program can hold a radio's CAT port. When Nexus runs the radio, other programs on
this computer use it **through Nexus**: they read and set the dial, and they key the radio
by asking Nexus for PTT, which Nexus checks first (section 3). This page says what to set in
each program, what works today and what does not yet.

Nexus has two ways in for other programs, both under **Settings ▸ Other programs**:

- **Share this radio with other programs** speaks Hamlib's network rig protocol (Hamlib NET
  rigctl), which nearly every ham program that uses Hamlib can talk to. It is **on by
  default**. This page is about it.
- **Share by TCI** is for programs that speak TCI. It is **off by default** and has its own
  page: [Share by TCI](../rigs/tci-server.md).

**How these recipes were checked.** Nexus was driven with the same Hamlib library these
programs use (Hamlib 4.6.5), command by command, and each open-source program's own rig
control code was read to see what it sends. The programs themselves were not run against
Nexus, and nothing was tried on a radio. VarAC and Log4OM are closed source, so their recipes
come from their documentation and a VarAC session log. Where your program's menus differ, go
by what your program shows.

## 1. Set up Nexus once

- **Share this radio with other programs** is on. Under it is the address to give other
  programs, with a **Copy** button: `127.0.0.1:4532` unless something else already had port
  4532, in which case Nexus shares on another port and says so. Use the address shown.
- **Other programs may key transmit** (same section, on by default) lets a program key the
  radio. Off, programs tune and read, and Nexus refuses their PTT.
- The address is for this computer only. A program on another computer cannot reach it.

Then, in every program below, the same three choices:

- Rig: **Hamlib NET rigctl** (Hamlib's model 2). Some programs call it a network or rigctld
  connection.
- Address: the one from Settings. Leave the program's serial port blank.
- PTT: **CAT**, so the key goes through Nexus. **Never VOX or a serial PTT line (RTS/DTR)**:
  both key the radio behind Nexus's back, so none of Nexus's guards can stop them, and a
  serial line fights Nexus for the COM port.

## 2. What a program can do through Nexus

- **Read** the dial, the mode and whether the radio is transmitting.
- **Set the dial.** A program's dial change is the same as you tuning in Nexus: the band
  follows, and it ends an FM channel, an APRS park, a satellite pass's hold and any split, even
  when the program sends the frequency the radio is already on. Nexus does not check the
  number: a script that sends `14.074` where Hamlib expects hertz puts the dial on 14 Hz.
- **Change the mode only within the section you are in.** In Phone that is the plain
  sideband Phone is already on (LSB below 10 MHz, USB above and on 60 m), and a request for the
  other sideband or for the radio's data mode (DIGU/DIGL, PKTUSB/PKTLSB) is refused (even refused,
  a request for the other sideband ends a split). In Digital
  it is the data mode, and a program **may** switch it to the lower sideband: if a program is set
  to use LSB below 10 MHz, Nexus's own FT8 on 40 m would then go out on the wrong sideband, so set
  your programs to upper sideband for data. A request for another kind of mode (CW while you
  are in Phone, say) is refused; pick the section in Nexus instead.
- **Key the radio** by PTT, behind every guard in section 3.
- **Read the split, RIT and XIT.** A split Nexus set or has read from the radio, where the radio
  transmits, and the RIT and XIT offsets Nexus set. Nexus reads a split you set at the radio only
  with **Follow the radio's split** on (Settings ▸ Radio, off by default), and not from every
  radio; a split it has not read is answered "not split". One it cannot confirm is answered "not
  available". VFO A is always the one you receive on and VFO B the one you transmit on. A program
  that switches to VFO B is refused.
- **Read the meters:** the S-meter while you receive, and the SWR and the power the radio
  measures while you transmit.
- **Not served:** setting split, RIT and XIT, the power setting, and CW text. A program asking
  for them gets "not implemented".

## 3. What Nexus refuses, and why

When a program asks for PTT, Nexus checks these guards first. It refuses the key:

- while **Other programs may key transmit** is off;
- while **Enable TX** is off in Nexus: turn TX on in Nexus first;
- outside your **license privileges**. Nexus cannot hear where in the sideband the program puts
  its audio, so everything from the dial to 3 kHz above it (below it on LSB) must be inside your
  privileges for the mode. On 28.3–28.5 MHz a Novice or Technician may send only CW and
  single-sideband voice, so there Nexus does not let other programs key at all;
- while **something else is transmitting**: Nexus's own over, Tune, your microphone, the voice
  keyer, CW, RTTY or a picture. One transmitter, one owner;
- while Nexus is **repairing the clock**, or a **newly signed-in Remote device** is waiting for
  your approval;
- **after a band or radio change**, until you arm transmit again in Nexus (section 5).

The other way around holds too: while a program holds the key, Nexus's own FT8/FT4 run sends no
over. It stays armed and goes out in its first period after the program lets go.

**Playing a voice memory counts as keying.** A program can ask the radio to play one of its stored
voice messages (Hamlib's `\send_voice_mem`), and the radio transmits it. Nexus refuses that
wherever it would refuse the program's key, and while the program holds the key itself. Stop TX
and Esc ask the radio to stop a message already playing; TX Off does too when a program played one
since your last Stop TX or TX Off. If the radio has stopped answering Nexus at that moment, the
message may play to its end: stop it at the radio. The program disconnecting or a band change does
not stop one. Nexus's own FT8/FT4 run does not wait for one, because the radio does not say when a
message ends.

**Stop TX, Esc and TX Off end a program's key**, and so does the program dropping its
connection while keyed. Each refusal is written once to the connection log (**Settings ▸
Uploads and lookups ▸ Connections**, the **CAT broker** lane) with its reason.

## 4. Roads around Nexus: no Nexus transmit guards

These reach the radio without going through Nexus, so **none of Nexus's transmit guards apply
to them**: not Enable TX, not your license privileges, and Stop TX in Nexus does not know about
them.

- **The direct address.** With more than one radio, the sharing section also shows each
  radio's direct address, for driving a radio that is not the active one. That address is the
  radio's own CAT helper, not Nexus. Use it to tune and read; do not key through it.
- **An OmniRig hub** (Windows). If Nexus reaches the radio through OmniRig, every other program
  that also uses OmniRig talks to the radio through OmniRig itself, beside Nexus rather than
  through it.
- **VOX and serial PTT lines**, as above.

## 5. What does not work yet

- **Setting split, RIT and power** is not served (section 2).
- **No time limit on a program's key.** A program that hangs while keyed keeps the radio keyed
  until you press Stop TX or it disconnects. Keep each program's own transmit time-out on.
- **A program may retune while you transmit.** Within the band the dial moves under the key; to
  another band it ends your over. Do not click a band in a logger while you are on the air.
- **After a band or radio change a program's key is refused until you arm transmit again in
  Nexus**, even when that program asked for the band. In Phone, CW, RTTY and the other
  keyboard sections, TX stays on through a band change and still refuses the program, so turn
  TX off and on again; the connection log says "the band or radio changed since this client
  last keyed". Elsewhere (Digital among them) TX goes off with the band change, so the log says
  that Enable TX is off; turn it on again.
- **No list of connected programs.** The connection log notes each program connecting and
  disconnecting.
- **Programs that know only a COM port or OmniRig** (N1MM Logger+, Ham Radio Deluxe, DXLab
  Commander, Winlink Express, HDSDR, SDR Console) cannot reach Nexus. Several of them can still
  take Nexus's contacts: see [Interop](../interop.md#loggers-and-contest-software).

## 6. Recipes

### FreeDV

Everything is on its own page: [FreeDV beside Nexus](freedv.md). In short: Hamlib NET rigctl,
the address from Settings, PTT via CAT, Nexus in the Phone section, and FreeDV's **Use USB instead
of DIGU** ticked (in FreeDV 2.4 it is called **Use USB/LSB instead of DIGU/DIGL**).

- **Works:** the dial, the read-back, PTT, and a mode change to the sideband Phone is on.
- **FreeDV 3.0 on 160, 80 and 40 m:** it uses USB there and Phone uses LSB, so pick **USB** in the
  Phone screen's mode buttons first, and again after each band change.
- **Watch for:** a band picked from FreeDV's own list is a band change, so arm transmit
  again in Nexus before FreeDV can key.

### WSJT-X, JTDX and MSHV

In **Settings ▸ Radio**:

- **Rig:** Hamlib NET rigctl. **Network Server:** the address from Settings.
- **PTT Method:** CAT.
- **Mode:** **None**, or **Data/Pkt** while Nexus is in the Digital section. With **USB** in
  Digital, or **Data/Pkt** in Phone, WSJT-X asks for a mode Nexus refuses there, and WSJT-X
  reports a rig error.
- **Split Operation:** **None** or **Fake It**. **Rig** split is not served and WSJT-X reports a
  rig error.
- **Fake It stops while Nexus holds a split** (a split station, a satellite pass). WSJT-X ends
  its transmission. It then either reconnects without a message or shows a rig error, with
  "Emulated split mode requires rig to be in simplex mode" in the details. Reconnecting, by itself
  or when you press **Retry**, moves the dial and can end the split in Nexus, so check the split
  before you call. To avoid it, choose **None**, or close WSJT-X, before you work split or a
  satellite in Nexus.

What works: the dial, the read-back, and PTT behind the guards in section 3. WSJT-X moves the
dial 55 Hz and back each time it connects, to test the radio; to Nexus each move is you tuning
(section 2). Each program uses its own sound card input and
output, as it would without Nexus.

JTDX and MSHV share WSJT-X's rig control code; their menus were not checked separately.

To log their contacts into Nexus, add `127.0.0.1:2239` as a second UDP server:
[Contacts from other programs](freedv.md#contacts-from-other-programs). These programs can also
connect by TCI: [Share by TCI](../rigs/tci-server.md).

### JS8Call

The same as WSJT-X: in **Settings ▸ Radio**, Rig Hamlib NET rigctl, the address from Settings,
PTT Method CAT, Mode **None** (or **Data/Pkt** with Nexus in Digital), Split **None** or
**Fake It**. Its rig control code was not checked separately. Nexus also has a JS8 screen of
its own: [JS8](js8.md).

### fldigi

fldigi can use Hamlib or flrig. Use Hamlib:

- **Configure ▸ Rig Control ▸ Hamlib:** turn on Hamlib, rig **Hamlib NET rigctl**, device: the
  address from Settings.
- Send PTT by Hamlib (the option's wording differs between fldigi versions).

What works: the dial, the read-back and PTT. Pick the kind of mode in Nexus, by its
section: Nexus refuses a mode from fldigi's rig panel that the section does not use. Nexus does
not yet offer the flrig connection fldigi prefers; it is being built.

### VarAC

- Run Nexus in the **Digital** section: VARA is a data mode under the rules, and Nexus's
  license gate judges it as one.
- In VarAC's rig control, choose its **rigctld** connection and give it the address from
  Settings. Do not let VarAC start a rigctld of its own.
- Leave keying to VarAC through that connection. Do not set the VARA modem to VOX or a serial
  PTT line.

VarAC sends the plain text form of each command itself rather than through Hamlib's library.
Its request for the data mode is accepted in Digital and refused in Phone. VarAC has not been run
against Nexus; this comes from a VarAC session log.

### CQRLOG

CQRLOG sends every command in Hamlib's extended form, which Nexus answers. CQRLOG pointed
straight at Nexus has not been tried. The other way is to let CQRLOG run its own rigctld and
point that at Nexus:

- **Preferences ▸ TRX control:** rig model **2 (Hamlib NET rigctl)**, device: the address from
  Settings, and **Run rigctld when program starts** on.
- Give CQRLOG's own rigctld a free port of its own (4540, say), **not 4532** and not the
  port Nexus uses for its own radio link (4534 unless you changed it).

What works this way: the dial, the mode read-back and PTT. A mode change from CQRLOG works only
within the section you are in (section 2). Setting split is not served.

### Log4OM 2

- In Log4OM's CAT settings, choose **Hamlib**, the rig **Hamlib NET rigctl**, and give the
  address from Settings where it asks for a port. Log4OM then runs its own rigctld in front of
  Nexus; if it asks for that rigctld's port, give it a free one, not 4532 or 4534.
- Or connect it by TCI: [Share by TCI](../rigs/tci-server.md#log4om-2).
- Do not use Log4OM's OmniRig choice beside Nexus: that is a road around Nexus (section 4).

What works: the dial, the read-back and PTT. A mode change from Log4OM works only
within the section you are in (section 2).

### gpredict

- **Edit ▸ Preferences ▸ Interfaces ▸ Radios ▸ Add new:** host `127.0.0.1`, port 4532 (or the
  port from Settings), radio type **RX only**.

What works: receive Doppler tuning on one frequency. **Duplex and split radio types do not
work** (setting split is not served). Each Doppler step is a full retune in Nexus, so it ends Nexus's
own satellite hold and split: track a pass in gpredict **or** on Nexus's
[Satellites](satellites.md) screen, not both.

### SDR++

- Enable its **Rigctl Client** module (not the Rigctl Server): host `127.0.0.1`, port 4532 (or
  the port from Settings).

What works: tuning in SDR++ tunes the radio and Nexus. Each change SDR++ sends is a full
retune in Nexus (section 2).

## Related

- [Interop](../interop.md#the-cat-broker--sharing-one-radio): the commands the sharing address
  answers, and the other protocols Nexus speaks.
- [Share by TCI](../rigs/tci-server.md): the other way in, with a 10-minute limit on a program's
  key and no retune while on the air.
- [FreeDV beside Nexus](freedv.md).
