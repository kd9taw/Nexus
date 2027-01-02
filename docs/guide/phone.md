# Phone (SSB)

The Phone screen is a rig panel for voice operating: SSB on HF, and FM and AM where you
use them. You talk on the rig's own microphone, or on this computer's
([below](#get-on-the-air-and-make-a-call)). Nexus adds what a shack computer is good
for: the dial and the meters read back from the radio, a fast scope, the band's spotted
stations on the dial, a voice keyer for the calls you make over and over, QSO recording,
and your logbook and license privileges wired in.

Phone ships enabled — the wizard turns everything on; there is no mode picker to
miss it in. No goal profile enables it, though, so if you pick one in
[Settings ▸ Nexus itself ▸ Features](settings-reference.md#features), switch Phone
back on there — or take **Everything (expert)**, which includes it.

Phone is in the **Operate** area: click **Operate** in the top bar, then **Phone** in the
row under it.

![The Phone screen in its Console arrangement on 20 m.](../img/manual/phone-cockpit.webp)

*Phone on a 1920×1080 window, in Nexus 1.26.0-beta.7. From the top: the screen's tools,
the radio (bands, mode, meters, the two VFOs, the tuning row and the scope), the transmit
strip, the panels, and the dock with PTT, the voice keyer and the log line. The calls are
placeholders.*

## The tour

Every operating screen is drawn the same way, and Phone is no exception: the radio at the
top, the **transmit strip** under it, your **panels** in the middle and the **dock** at the
foot. PTT, Lock, the voice keyer, Tune and Stop TX belong to the strip and the dock. They
are not panels, so nothing you show, hide or move can put them out of reach.

### The screen's tools

The row under the top bar holds Operate's sections on the left and this screen's tools on
the right:

- **⚙** opens the Phone settings.
- **Help** and **Field** are the same on every screen.
- **Auto | Console | Strip** picks the arrangement (below).
- **⠿ Arrange** and **Boards ▾** move panels and switch boards; see [Boards](boards.md).
- **⊞ Panels** shows and hides this screen's panels.
- **RX** is the receive audio level.

### Console and Strip

The same panels come in two arrangements.

- **Console** puts the controls in two side columns (Bands, Mode and Filter · DSP on the left, Levels on the right) with the meters, the two VFOs, the tuning row and the scope between them.
- **Strip** puts band, mode, meters and the two VFOs in one row across the top and gives the scope the window's whole width. Filter · DSP and Levels move down among the panels, as two tabs.

On **Auto**, Nexus picks by the window: Console on a window at least 1600 px wide and about
1060 px tall, Strip on anything smaller, counted after the UI scale. Pick **Console** or
**Strip** yourself and it stays. Nothing is lost either way: a pick only changes where the
panels stand. Below about 1100 px wide there is one arrangement: the dial, the mode
buttons, the tuning row and the scope, with the rest in tabs.

![The Phone screen in its Strip arrangement.](../img/manual/phone-strip.webp)

*The Strip arrangement on the same window, in Nexus 1.26.0-beta.7. Filter · DSP and Levels
are the two tabs at the lower left.*

### The radio

**Bands.** One button per band; the band you are on is lit. A band outside your license's
plan for phone is dimmed. The grid shows 160 m to 6 m and 2 m to start; to add another
band (70 cm, say), tick it in [Settings ▸ You](settings-reference.md#you) under
My bands. The grid stays the same height however many bands you add: past twelve it scrolls,
and the band you are on is always scrolled into view. To take a band you never use off the
grid, right-click it and choose **Hide**, or untick it there.

Another band's button takes you to the last frequency you used there in phone since Nexus
started, or to a usual phone frequency if you have not been there yet or your license does not
allow phone on it. The frequency the radio was on when Nexus started counts only once you tune.
The button of the band the radio is already on leaves the radio alone: the frequency, the mode
and a split stay as they are. Three cases differ. On a repeater, an APRS channel or a satellite
that Nexus tuned for you, it brings back your own frequency on that band. If you gave the band
to another of your radios, it switches to that radio. And while the radio does not answer over
CAT, or you have none, it sets the band like any other button. The band menu does the same, and
so do both on CW. While **RADEV2** is the mode, both go to that mode's own channels, and the band
menu lists them under each band ([RADEV2](freedv.md#radev2-in-nexus)).

**Mode.** **AUTO**, **USB**, **LSB**, **FM** and **AM**. On AUTO the sideband follows the
band, LSB below 10 MHz (except 60 m, which is USB) and USB above, and the button shows what it settled on
(`AUTO·USB`), so when you change band in Nexus the rig lands on the right sideband for the
band. The other four force that mode until you change bands. When you change band on the
radio itself (its knob, a band key, a memory), Nexus sends no mode: the radio stays in
whatever mode it is in there, C4FM or a band-stack recall included, until you key. The next
transmission Nexus makes first sets the mode it needs for that over. If the rig's own mode
disagrees with what Nexus asked for, a **rig:** note appears naming what the radio is
actually on, and the log line takes the radio's mode if it is a phone mode. Nexus sends its own mode
when you next tune from the screen, change band there or press a mode button. Until then, with TX
already on, PTT can transmit in the mode the radio is in. To match them at once, press the lit
mode button or turn the rig's mode knob. On 60 m a US
license class may talk only upper sideband, so LSB, AM and FM are grayed out there, and
hovering one says why. If TX is locked on 60 m only because the mode is not USB, the lock
says "60 m allows only USB phone" and does not blame the frequency.

**The meters.** **S / PO meter** is a needle: signal strength on receive, output power on
transmit. **Meters** is the same in bars, with SWR, ALC and COMP under them. Each is a
panel of its own in ⊞ Panels.

**VFO A** is the dial. Nexus keeps reading the radio, so spin the rig's knob and the
frequency follows. To tune from the screen, scroll over a digit, click its top
half to step it up or its bottom half to step it down, or click **MHz** (or press Enter)
and type a frequency. The last digit is 10 Hz. **Zero the lower digits**, in Settings ▸ Radio ▸
More radio settings, also sets the digits to the right of the one you step to zero; it is off
until you turn it on. The band button beside it opens the band menu. **VFO B** shows where
the rig transmits when you work split. In split its digits step the same way, by a scroll, a click
or the arrow keys, and move your transmit frequency: Nexus refuses one your license does not
allow, and drops a step made while you transmit; key with the radio's own microphone and Nexus
can take up to a second to notice. During a satellite pass whose uplink Nexus steers,
neither VFO B's digits nor **SPLIT**'s **−** and **+** move it, and they say why. With split off it shows the frequency VFO B is set to on
an Icom with **Native Icom CI-V (early access)** turned on (Settings ▸ Radio ▸ More radio settings ▸
Advanced; it is off by default) or on the Icom network connection, on an SDR program over TCI, and the Sub receiver on
an FTDX101; on any other radio it shows a dash and a short reason. On an Icom it is the VFO you are
not listening on, so pressing A/B at the radio swaps the names VFO A and VFO B on the two panels;
the frequencies stay right (the IC-7610 is not affected). If an Icom misses a reply, the dash
comes back until CAT reconnects.

**Band activity is on the dials.** Under each VFO's digits is a bar of the band, marked
CW, DATA and PHONE from the band plan, with a caret where you are. The SSB stations the
cluster has spotted on that band stand on it as markers at their frequencies, in the
colors the Spots and Needed boards give them. Click a marker to work that station: Nexus
tunes to it and puts the call in the log line. Stations too close together to tell apart
share one marker with a count; click it for the list. Tab reaches the markers, ← and →
move along them and Enter is the click. The line under the bar names the station under
the pointer, and **Legend** shows the color key. **⧉ Band map** opens the vertical band
map in its own window. The band-plan colors are a guide only and never limit where you
transmit; your license does that. **Band Activity** in ⊞ Panels turns the markers off and
on.

![VFO A with spotted stations marked on its band display.](../img/manual/phone-vfo-markers.webp)

*VFO A in Nexus 1.26.0-beta.7: the band-plan bar, the caret at the dial, and a marker for
each spotted SSB station. The calls are placeholders.*

**The tuning row.** **◄◄ ◄ ► ►►** step the dial, by the step in the menu beside them and
by ten times it. **A**, **B** and **⇄** pick and swap the VFOs. **RIT** and **XIT** have
**−** and **+**; click the name to clear one. With more than one radio, each keeps its own
RIT and XIT, and they are shown again when you come back to it. Nexus shows only what it set
itself since it started: one turned at the radio's own knob is not seen, and Nexus can show an
XIT the radio has lost, for example because it was switched off and on. So after you come back
to a radio you left with XIT on, transmit opens only where you may transmit both with that XIT
and without it. If it is locked, press **−** or **+** beside **XIT** to send it again, or click
**XIT** to turn it off. A press of XIT goes to the radio before your next over. If the radio does
not take it, XIT goes back to what the radio has, and the CAT status says so: an FT-891 or an
FT-991A connected through Hamlib takes no XIT amount. If you change XIT during an over, it is
sent after it. Most radios have one offset for RIT and XIT: with both on, the radio may use the
one you set last for both, so near a band edge transmit can lock. **MEM** recalls your starred
[Memories](memories.md): **＋** saves the frequency you are on and **≡** opens the Memories
screen. **📢** spots a callsign to the DX cluster. **● REC** records the received
audio (see [Record a QSO](#record-a-qso)).

**The scope** is a fast display split into a trace and a scrolling waterfall. With a radio
that streams its own scope (an Icom on CI-V, a FlexRadio) it is the radio's panadapter;
otherwise it is the receiver's audio passband, and its title says which. **Span chips**
above the audio scope (Auto / Full / Voice / 1.5k / 800) zoom the view to the part of
the passband you care about; Auto follows the filter width. To the right are how far the
strongest signal stands above the noise, **G** and **Z** (visual gain and floor), **⚙**
for the display settings, the 3D view, pause, the scroll direction and the color palette.
The numbers along the foot of the audio passband are audio hertz. On LSB they carry a minus
(−3000 to 0), because the audio lies below the dial: they rise to the right like the
frequencies above them.
On a window under 1600 pixels wide the radio's panadapter keeps its buttons to one row:
**G**, **Z**, the 3D view, pause and the scroll direction are then behind **⚙**, which
shows a mark for each one you have changed (**⏸** while the scope is paused).

Where your radio reports its filter width, the scope shades the passband it is listening
through, hung on the dial. Drag the far edge (the one away from the carrier) to set the
width, in the same range and 100 Hz steps as the BW buttons; the radio follows within a
second or two. In the Auto span the far edge sits on the scope's border: grab it there
and drag in to narrow the filter, or out past the border to widen it. A manual notch the
radio reports on shows as a red line. The edge is not offered in FM, in a DATA mode, on
the Remote page or while anything is transmitting. Tab to the scope and the keys work
too: ← and → tune (Shift for bigger steps), Enter tunes onto the signal in the passband,
[ and ] narrow and widen the filter, and ↑ and ↓ scroll back while paused.

The spotted SSB stations on your band are tagged on the scope at their frequencies as
well, fading over half an hour; where too many crowd together the freshest are shown and
the rest counted as "+N". A click on a tag works that station, as a marker on the dial
does. A tag is only a label while you transmit, on the Remote page, and while CAT is
down. The scope also tints the frequencies your license class may not transmit phone on.
The tint only shows the transmit lock: the lock itself judges your whole signal, so a dial
just inside the tint's edge can still be locked. An Open license class has no tint.

**Filter · DSP.** The filter's shape and width (**BW**, with **−** and **+** in 100 Hz
steps), then the receive DSP your radio reports over CAT: NB, NR with its level, Auto
notch, Manual notch, AGC. To type a width, click the number between **−** and **+**, type
it in Hz (300 to 4000) and press Enter. You can also type kHz with a decimal point or a k:
3.0 and 3k are both 3000 Hz. A plain whole number is always Hz, so 3 means 3 Hz and gives
you the narrowest width, 300. Pressing Tab sends what you typed too, and so does clicking an
empty spot beside the filter controls or another box you type in. Clicking a tab, a menu, a
button, a spot or the scope drops what you typed, and so does Esc, so going to FT8 with a
width half entered does not narrow the FT8 filter. A click anywhere else may drop it too, so
press Enter to be sure. Nothing is sent while you type.
The mouse wheel over the number changes it one step at a time. The manual notch's frequency
can be typed the same way, in Hz only, from 300 to 3400. An Icom does not tell Nexus the notch's
frequency, only where its notch stands, so there **NOTCH** is that position, 0 to 100 % from one
end to the other: switch **Manual notch** on and move it until the whistle is quietest.
One click of the mouse wheel is the radio's own smallest step. Many radios have a fixed list of widths and take the nearest one
or the next one up, so a few seconds later the number shows the width your radio really
took. If a press of **−** or **+** comes back to the same width, press again: each press
then reaches further, until your radio moves. That can take up to five presses, and a press
may pass over a width your radio has; type that width to get it. BW's **−**, **+** and the number between them are grayed out
while the radio reports a DATA mode (DATA pressed on the radio), and the mouse wheel over the
number does nothing: that filter is the one FT8 uses, so Nexus does not change it. Turn DATA
off on the radio to set a Phone filter width.

**IF SHIFT**, under **BW**, moves the passband up or down without moving the dial, to slide
an interfering signal out of it. It is there only when your radio says over CAT that it can
be shifted, as most Yaesu radios on Hamlib do; otherwise IF SHIFT is in the line under the
controls, **Not controlled from Nexus on this radio**. That line speaks of Nexus: your radio may
have the control on its own panel. On an Icom with Twin PBT, turning both rings to the same
position shifts the IF. **−** and **+** step by your radio's own step (20 Hz on an FTDX10), and
the number can be typed in Hz the same way as the width, with a minus sign for down: −300
moves the passband 300 Hz down, and 0 centers it again. The filter picture moves with the
shift. The range is your radio's own
(±1200 Hz on an FTDX10). The shift is never sent while the radio is in a data mode (its
**−**, **+** and number are grayed out there, as BW's are), and a
shift you asked for just before changing mode, band or radio is dropped rather than sent
there. The radio keeps the shift until you change it, so put it back to 0 when you are done.
While it is not 0 the FT8 screen says so in its note line ("IF shift +600 Hz"), because a
radio may use the same shift in its data mode. A shift your radio does not take goes back off
the screen at once.

**CONTOUR**, under the notch, is your radio's contour: a gentle cut or lift in one part of
the receive audio, to bring a voice up out of the noise. It is there only when your radio
says over CAT that it has one, as the FTDX10, FTDX101 and FT-710 do on Hamlib; otherwise
CONTOUR is in that same line. Press **CONTOUR** to switch it on or
off. Under it, the frequency (where it acts, 10 to 3200 Hz on an FTDX10) and the level (how
much, −40 to +20 dB on an FTDX10, a minus number for a cut) step with **−** and **+** or can
be typed the same way as the width; **−** and **+** move the frequency 10 Hz at a time and
wait until the radio has reported a number. A typed frequency goes to the nearest step your
radio takes (100 Hz on an FTDX5000). Each number is the one your radio reports, and one your
radio gives no range for is not shown. Nothing is sent while you transmit, nor while the radio
is in a data mode, the same as the IF shift: there the controls are grayed out and say why. The
radio keeps the contour, so while it is on, the FT8 screen says so in its note line ("Contour
on"). The contour's width is set on the radio's own menu.

**Levels** has two groups. **Receive** holds AF, SQL, RF, the
attenuator and the preamp. **Transmit** holds RF power, Mic, COMP with its depth, **TX BW**
(the radio's SSB transmit bandwidth, where it reports one: each click is the radio's next step, and
never while you transmit; the same button as beside COMP in the transmit strip) and the
monitor level. The RF power slider follows the rig: turn the rig's power knob and the
slider tracks it, and your drags win while you are dragging. A Yaesu FT-991 or FT-991A can bring
back an old power and mic gain when the band or the mode changes. Nexus then sends the mic gain you
set in Nexus again in a voice mode, about a second later and never while you transmit. The power
stays the radio's own, and the slider shows it, unless you turn on **Settings ▸ Power and safety ▸
Power ▸ Keep my RF power when the band or mode changes** (off by default). It does not protect an
amplifier: until Nexus has sent yours, the radio transmits with its own power, which can be higher. A
level you turned on the radio itself is left alone until you move the slider in Nexus. Both panels
only ever offer
what your radio reports. What it does not is named in one line at the foot, "Not on this
radio: …", so there is no dead control to press.

**Rig Scope Controls**, a panel ticked on the factory board, command the radio's own panadapter
(span and reference level), so they have something to show only while an Icom CI-V or
FlexRadio scope is streaming. The span chips over the scope are a different thing: they
zoom what is already on screen.

**The SUB row.** On a radio with a second receiver that Nexus can read, a **SUB** row
shows the sub receiver's frequency, band, mode and S reading, and a cyan **SUB** line
marks it on the radio's own scope when it is in view; the line is only a mark, and a click
on it tunes nothing. Which radios, what each reports and how often it is read are in
[Settings ▸ Radio ▸ More radio settings](settings-reference.md#more-radio-settings) under Read the sub receiver.

**Nothing above the transmit strip changes while you transmit.** A panel in the head (the
scope, the meters, VFO B) cannot be shown, hidden or moved on the air, and the screen says
why. Stop TX stands right under them and must not move while you may need it.

### The transmit strip

![The right half of the transmit strip while transmitting.](../img/manual/phone-transmit-strip.webp)

*The right half of the transmit strip on the air, in Nexus 1.26.0-beta.7: SPLIT, VOX, the
TX▸ readout and the meters.*

Left to right:

- **TX Off / TX On** is a lamp here: it says whether transmit is switched on. On this screen PTT is what switches it on.
- **Tune** keys a steady carrier for an antenna tuner or an amplifier, and stops itself on the tune watchdog. Click it again to stop. With a **Tune power** set (**Settings ▸ Power and safety ▸ Power**), a radio that cannot say its own power stays at the Tune power afterward, and a line beside Tune says so. A radio whose power Nexus cannot set (one without CAT, through OmniRig, or with no power setting over CAT) is tuned at the power set on the radio, and a line says that too.
- **ATU** appears where the radio reports a built-in tuner.
- **Stop TX** stops whatever is going out. **Esc** does the same.
- The state word says whether transmit is off, the rig is receiving, or it is **TRANSMITTING**.
- **SPLIT** works split: click it, and **−** and **+** move your transmit frequency down and up, 1 kHz a press, from where it is now. A mode you pick while split is on goes to your transmit side (VFO B) as well; if the radio does not take it, the CAT status says to set VFO B by hand, and through OmniRig you always set it at the radio. Turned off while you transmit, the split goes off when you stop, and in a CW message after its last word. During a satellite pass whose uplink Nexus steers, **−** and **+** change nothing and say why; **SPLIT** still turns the split off, which locks transmit, and on again, which sets the [satellite's uplink](satellites.md). With two radios, a radio you left in a split set in Nexus comes back with split off: Nexus turns it off at the radio and does not transmit until the radio has taken it. With an Icom that Nexus reaches as **Hamlib NET rigctl**, **SPLIT** can go off by itself after you transmit, so look at it before the next over. If the radio reports it is transmitting, Nexus waits for it to stop, and the TX strip says **SPLIT on/off if radio idle**: if the radio is not really transmitting, turn **SPLIT** on and off to end the wait. A split you set at the radio's own panel is left on, with two exceptions. Where split was set in Nexus on that radio and Nexus has not read it off since, Nexus takes the split for its own and turns it off, also when you changed it at the panel. And when you change from a radio that is in a split set in Nexus, Nexus turns split off on the radio you change **to** as well. With "Follow the radio's split" off, Nexus does not know of a split you set at the panel: you transmit on that split while your license privileges are checked on the dial. **VOX** is here too where the radio reports it.
- **TX▸** is what goes out when you key: the frequency, the mode, the split and the XIT offset. A green **✓rig** after a value means the radio confirmed it; an amber **⌁cmd** means it is what Nexus last commanded and the radio does not report it back. With no transmit frequency reported the strip says so and does not print your receive dial in its place. **⊘shift/tone not set** means the radio does not have the FM shift and tone on the screen: the frequency before it is where the radio transmits, with the shift and tone it already had, or a dash where Nexus does not know the shift it has.
- **SWR, ALC, PO, COMP** (and **TEMP**, the finals' temperature, where the radio reports it) read on transmit, and the last over's readings stay after you unkey, dimmed, so you can look at what your drive did without watching a meter while you talk. On an FT-991A, FT-710 or FTDX10 the ALC bar is the radio's own, and its colors follow the radio's ALC zone, which ends at half scale: amber from 40 %, red from 48 %.

Where the line cannot hold all of that (a laptop, a larger **Text size**, a transmitter alarm), what does not fit
leaves it whole, one thing at a time, in this order: the power and last-over reading, XIT, the split offset, the mode,
the length of the little bars, TEMP, PO with COMP and its buttons, the transmit frequency, and last the **VOX** word.
SWR and ALC never leave it, and neither do the buttons, **VOX**, **SPLIT** or an alarm's words. Keying moves nothing on
the line. Who holds the transmitter (your PTT, Tune, the voice keyer, a program on TCI) is written there only where
there is room to spare, on a very wide window. On any other, hover **TX On** at the station's own computer to read it. Widen the window, or open the large meters, to see the rest.

The button at the strip's right end opens **TX Meters, large**, a panel with the same
readings at a size you can read from across the room. To draw the meters as needles with a peak mark, pick **Needle**
under TX meters in [Settings ▸ Look ▸ Workspace](settings-reference.md#workspace).

### The panels

The factory board opens with three panels under the strip. A fourth, **Rig Scope Controls**,
heads the first column only while your radio streams its own scope (CI-V or a FlexRadio):

- **Contact** shows the station whose call is in the log line. Empty, it says "Type a call in the log line to see the station here."
- **Spots** is the [Spots](spots.md) board as a panel. It opens on the voice spots on the band your radio is on and moves with the radio when you change band. Its Filter chips widen it to other modes and bands. A click on a row works the station exactly as it does on the Spots screen. **Spot me** posts one spot of your own call on this frequency, with the comment beside it.
- **Recent contacts** lists what you have just logged, each call with its country's flag where there is room for one.

**⊞ Panels** ticks the others in: **Needed** (the [Needed](needed-dx.md) board, opening on
the phone needs), **Stats**, **FreeDV** (it reads **RADEV2** while that is the mode), **TX Meters,
large** and **Dashboard rail**.
**Rig Scope Controls** is ticked already. The menu also holds a tick for each part of the
head: Scope, TX Meters, Receiver (Filter · DSP and the Receive levels), Transmitter (the
Transmit levels), Band Activity (the markers on the dials), S / PO meter, Meters, VFO B and
Contact. A line under an entry says
what you would want to know before you tick: that your radio is not streaming its own
scope, say, or that the TX meters read only on transmit. **Undo last change** and
**Reset layout** are at the foot of the menu. A panel's own **✕** hides it, and the tick in ⊞
Panels brings it back. While RADEV2 is the mode and its panel is not on your board, the line
**RADEV2 panel is hidden** stands beside ⊞ Panels, and its **Show** button adds the panel. Each
panel keeps its own filters, apart from the Spots and Needed screens'.

![The ⊞ Panels menu on the Phone screen.](../img/manual/phone-panels-menu.webp)

*⊞ Panels in Nexus 1.26.0-beta.7. The note under Voice Keyer warns before you untick it.*

The **FreeDV** panel shows whether the FreeDV program is connected and the calls it has
heard; click a call to put it in the log line. It is switched on in
[Settings ▸ Other programs ▸ Contacts other programs log](settings-reference.md#contacts-other-programs-log).
While **RADEV2** is the mode, the panel is RADEV2's own: Nexus receives and sends this digital voice itself,
without the FreeDV program. You talk with PTT and the computer microphone; see
[RADEV2 in Nexus](freedv.md#radev2-in-nexus).

To move, resize or swap panels, or to add a Conditions panel such as the Clock or Space
weather, use **⠿ Arrange**. The first change makes a board of your own; the factory board
is never altered, and **Boards ▾ ▸ Restore factory board** goes back to it. The whole of
that is in [Boards](boards.md).

### The dock

![The left of the Phone dock: PTT, Lock and the voice keyer.](../img/manual/phone-dock.webp)

*PTT, Lock and the voice keyer in Nexus 1.26.0-beta.7. Transmit is off, so PTT offers to
switch it on. The log line stands to their right.*

**PTT** is the big button at the left, and it says what it will do:

- **■ TX OFF — CLICK TO ENABLE**: transmit is switched off (Stop TX, the TX watchdog or a logging program's halt turns it off). One click switches it back on; then hold to talk.
- **PUSH TO TALK**: hold it to transmit.
- **ON AIR — release to stop**: you are transmitting.
- **🔒 TX LOCKED**: you may not transmit here, and nothing keys. Point at it, or press Space, for
  the reason. With a US license class set it says whether it is the mode, the band or your class,
  and the way out: an Extra on 7.1136 MHz reads "CW and digital only on this frequency. Phone
  starts at 7.125."

**Lock** makes PTT hands-free: click once to key, again to unkey.

**The voice keyer** stands beside PTT: one button per message, a hint line, and **■ Stop**.
See [Use the voice keyer](#use-the-voice-keyer). The **Voice keyer** label at its left
edge folds it down to that one button, and the log line takes the room. Folding stops a
message that is playing and throws away a recording in progress; the button says so
before you press it, and Nexus tells you what it ended.

**The log line** has Call, Sent, Rcvd, Name, QTH and **Log**, with a line under it saying
what the contact will be logged as (mode, band and frequency). **Form ▴** opens the whole
log form above the dock: Lookup, Start, Card, State, Country, a park or summit reference,
a comment, **📢 Spot**, **Clear**, and a way to log a contact made on another radio. A
half-typed contact survives opening and closing it, and a form you leave open is open
again when you come back to the screen or restart Nexus. **Ctrl+W** or **Alt+W** wipes the
line; a second Alt+W right after puts it back.

**Start**, in the form, sets the contact's start time to now, for a long contact whose call
went in early. The button then stays filled and reads **Started 15:42** (UTC) until you log or
clear the contact. With the form folded, the **Form ▴** key shows that time instead. If you go
to another screen, the contact stays in the line, and a dot marks where it waits: on the
**Phone** tab, or on **Operate** from another area. Point at the dot to read whose contact it
is. A change of band sets the contact aside with a **Restore** button on this screen, and the
dot goes. While a contest runs there is no dot: the contest's log line does not keep the
contact. Closing Nexus does not keep the line.

### The Simple layout

In the Simple layout (the layout switch in the top bar) Phone opens on a
smaller board: one line for the radio (the band menu, the mode, the dial and the S meter)
over a short scope, with Spots and Recent contacts beside the Contact panel. **⋯ Radio**
at the end of that line opens the rest of the radio's controls. The transmit strip and the
dock are the same as in Full, and every other panel is one ⊞ Panels tick away.

## Core workflows

### Get on the air and make a call

1. Set the band and frequency: click a band button, type a frequency into the dial, or spin the rig's knob and watch the dial follow.
2. If PTT reads **■ TX OFF — CLICK TO ENABLE**, click it once. It now reads **PUSH TO TALK**.
3. Push to talk one of three ways:
   - hold the on-screen **PTT** button,
   - hold the **Space bar** (with Lock off; it works unless you are typing in a field). Space never works
     a row in a list on this screen; **Enter** does,
   - or let the rig's own method key it (CAT, serial RTS/DTR or VOX), set in [Settings ▸ Radio ▸ Rig & CAT](settings-reference.md#rig--cat).
4. Talk on the rig's microphone, or on this computer's: always in RADEV2, and in the other modes if you
   turned on **Use this computer's microphone** in
   [Settings ▸ Radio ▸ Computer microphone (Phone)](settings-reference.md#computer-microphone-phone).
   The button reads **ON AIR — release to stop**, the strip reads **TRANSMITTING** and the meters move.
5. Let go to listen. For hands-free operating, tick **Lock** first.

**Stop TX** in the transmit strip and **Esc** stop a transmission at any time. Leaving the
Phone screen always drops PTT. So does switching to another window, or opening a dropdown list, a
right-click menu or a file dialog, while you hold the **Space bar** with Lock off; press Space
again to talk.

### Work a spotted station

1. Click a marker on VFO A's band display, a tag on the scope, or a row in the Spots panel.
2. The radio moves to the station and its call appears in the log line and the Contact panel.
3. Make the contact, fill in the report and press **Log**.

Nothing in this transmits: a click tunes and fills the log, and you key.

### Talk from Remote

From a browser on [Remote](settings-reference.md#remote-access), with the stream
of this window on, you talk on your own microphone, not the rig's.

1. **Set the rig to take its transmit audio from USB** before you start. The
   menu is usually called the SSB (or voice) audio source, and most radios come
   set to the front microphone. FM and AM have their own source menu on some
   radios. Until it is set, an over keys the rig but sends whatever the shack's
   microphone picks up. If the rig reports its power output and shows none while
   your voice is arriving, the page tells you to check that menu.
2. Turn on the stream page's microphone button, which reads **Mic off** until you
   do. Your browser asks for the microphone then, and not before.
3. Hold PTT: the page's **Hold PTT**, the Space bar over the picture, or this
   screen's **PTT** clicked through the picture. Each one arms an over, and the
   rig keys when your audio arrives. With the microphone off, nothing keys, and
   the page says so. Pressed through the picture, this screen's PTT reads
   **Armed — talk to transmit** until your voice keys the rig, then
   **ON AIR — release to stop**. Whichever you hold, the transmit strip does not read
   **TRANSMITTING** until your voice keys the rig, and the page's **Hold PTT**, held, shows the
   accent color until then and the transmit color from then on.
4. If you sound quiet, raise **Mic level**, beside **Mic on**. Talk as you would
   on the air and raise it until your loudest words reach the end of its bar.
   The page holds every peak 3 dB under full scale, so your voice never clips on
   the way, and your browser remembers the setting. It starts at your
   microphone's own level: the page keeps the browser's automatic gain off, so a
   laptop's built-in microphone can be much quieter than a headset. The rig's own
   level for USB audio still applies: **USB MOD Level** on Icom radios,
   **RPORT GAIN** in the FTDX10's SSB menu (its DATA menu has its own, for FT8), the USB
   audio input level on Kenwood radios.

The over ends when you let go, when your audio stops arriving for 200 ms, when
the picture or the connection freezes, and at 10 minutes. **Lock** does not work
from Remote: an over lasts only while you hold PTT. The station's receive audio
is muted in your browser while you are on the air. The page reminds you to give
your call sign before each ten minutes of a run of overs is up, and again when
the stream ends. **Stop TX**, beside the picture, stops everything at the
station.

### Work FM and repeaters

1. Click **FM** in the Mode panel, or set **Phone mode ▸ FM** in
   [Settings ▸ Phone](settings-reference.md#phone-ssb--fm). The rig is driven to FM.
2. For a repeater, set the **Repeater shift** (simplex / plus / minus — the
   offset is the band standard, e.g. 600 kHz on 2 m, 5 MHz on 70 cm) and the
   **CTCSS (PL) tone** in the same Settings tab.
3. Tune to the repeater's output frequency and operate — Nexus applies the shift
   and access tone through CAT. The transmit strip's **TX▸** shows the frequency
   you will actually transmit on.

Set the tone in Nexus, not at the radio: when Nexus puts the radio on an FM
channel that has no tone in Nexus (on coming into FM, on another band, or after a
channel with a tone), it switches the radio's repeater tone and tone squelch off, one you
set by hand included. A few radios have no tone switch Nexus can reach through
Hamlib (the TS-480 and TS-590, for example); there you switch the tone at the radio.

The shift and tone of a memory, or of a repeater you tuned on the Repeaters screen, stay while you
tune within its band. They end when you go to another band, and when you change to the other receiver
(Main or Sub, VFO A or B) or to another radio, which transmits on its own dial. Go back to the frequency
you left, and they are there again: Nexus remembers the last few repeaters you used, by their
frequency. Turning the radio's knob slowly past that frequency does not bring them back. A jump of more
than 50 kHz exactly onto it does, because that is how A/B at most radios looks to Nexus. So does a
frequency typed at the radio, one of the radio's own memories, or a tuning step of 100 kHz, and the
shift then stays while you tune on in the band. **TX▸** shows it. A shift or tone you set yourself in
Settings, with no memory in use, stays on every band and every receiver.

Some things Nexus cannot follow. Many radios do not say that you pressed A/B at the radio, and to Nexus
that looks like the tuning knob. Between two VFOs in the same band, the shift on the screen then stays,
unless the VFO you go to stands on a repeater or memory you used in Nexus. So look at **TX▸** before you
transmit, press A/B in Nexus instead, or recall the memory. Nexus also does not
see a repeater shift you set at the radio itself, or one from the radio's own memories.

The shift and tone follow the repeater's frequency. Pick another repeater while you are
transmitting and it reaches the radio when you stop. If the radio does not take the
frequency, it stays on the one it had. Nexus then shows that one, the CAT line says so, and the
radio gets the shift and tone you picked there, or, back on a repeater you left, that one's own. If the radio does not take the shift or the
tone, **TX▸** shows where the radio transmits, marked **⊘shift/tone not set**. Nexus also checks
your license on that frequency, and does not transmit where it is outside your privileges,
also after the CAT connection is lost or switched off. To clear it, pick the channel again, or
another one. If you set the shift at the radio instead, restart Nexus: it cannot read the shift
back. After the CAT connection was lost, Nexus sends the repeater again before it transmits.

If the radio does not confirm that it stopped transmitting, Nexus keeps telling it to
stop, and does not transmit on another repeater until the radio has taken that
repeater's shift and tone. A PTT press, a tune or a voice message waits meanwhile, and
the screen says so. Letting go or **Stop TX** cancels it. After 10 seconds it is dropped
and transmit is turned off. If the radio refuses the shift or the tone, Nexus tries three
times, says so, and transmits, unless the shift the radio still has puts it outside your
privileges: check the radio's duplex and tone first.

### Use the voice keyer

A new station has seven messages, on F1–F6 and F8: **CQ, My Call, Report, QRZ?, 73, Again, AGN**.
**AGN** on F8 is the slot [Enter Sends Message](contesting-pota.md#enter-sends-message-esm)
plays in a contest when you need a repeat, from the same key as AGN on CW and RTTY.

![The voice keyer in the Phone dock, with one message's tools open.](../img/manual/phone-voice-keyer.webp)

*The voice keyer in Nexus 1.26.0-beta.7, with the tools of the first message open above
it: **●** record, **⤓** import and **✕** clear.*

1. **Fill a message.** Click **⋯** at the right end of a message, then **●** to record into it or **⤓** to import any WAV (Nexus resamples and downmixes it). An empty message also starts recording when you click it. While it records, the messages' own keys are off: click **■ Stop & save** to stop and save. **✕** clears a recording. In the dock, an empty message has a dashed edge, a recorded one a solid edge and **▶**, and the one being recorded a thick red edge and **● REC**.
2. **Check the microphone first.** Recording takes the input device, and on a digital setup that is the rig's receive audio, not your voice. Point **Voice mic (recording)** at your actual microphone in [Settings ▸ Phone](settings-reference.md#phone-ssb--fm). Both controls that start a recording carry that warning. Recording the rig's receive audio into a message is how a canned call goes on the air with the wrong voice in it.
3. **Play it.** Click the message or press its F-key. Playback keys PTT for the length of the message. With transmit off, the keyer tells you to click PTT once first.
4. **Stop it.** **■ Stop** in the keyer, **Esc**, or **Stop TX**.

An imported WAV must be 8,000 to 192,000 samples a second, 1 to 8 channels and no longer
than 10 minutes; Nexus names which of those a file is outside of and does not import it.

During a contest the keyer's hint line begins with your exchange ("Exchange “1D WI” ·
record a slot with it for one-key sends"), and the Enter Sends Message switch stands
first in the log line.

**On a FlexRadio through SmartSDR CAT**, turn on DAX for voice in SmartSDR's P/CW
panel first. In SSB the Flex transmits from its own mic unless DAX is on, so a
message keys the radio with no RF. Nexus shows a note saying so the first time a
message plays, until you dismiss it. See
[Phone (SSB) on a Flex](../rigs/flexradio.md#phone-ssb-on-a-flex).

If you never use the keyer, fold it with the **Voice keyer** label at its left edge, or
untick **Voice Keyer** in ⊞ Panels. Either is itself a stop: a message that is playing
is aborted, not left transmitting behind a keyer you just closed, and a recording
running at that moment is thrown away. Nexus says so when it happens, and both controls
say so first. Leaving the Phone screen does the same thing, for the same reason.

### Record a QSO

1. Click **● REC** in the tuning row. It starts streaming the rig's receive audio to a timestamped WAV in the recordings folder.
2. Click it again to stop.

With RADEV2 on, REC records the decoded voice instead ([RADEV2 in Nexus](freedv.md#radev2-in-nexus)).

The file is written with crash-safe headers, and a recording you forget stops itself after
2 hours, so a long ragchew or a dropped session never leaves you with a corrupt file.

To keep a short recording of every contact without pressing anything, turn on
**Save a WAV per logged QSO** in
[Settings ▸ Logbook ▸ Recordings of contacts](settings-reference.md#recordings-of-contacts): on each log, Nexus saves about the last 60 seconds of receive audio, with RADEV2 on the decoded voice.

![The Save a WAV per logged QSO switch in Settings.](../img/manual/phone-qso-recording.webp)

*The switch in Nexus 1.26.0-beta.7. The per-period setting under it in the picture is now on
Settings ▸ Nexus itself: a decoder-debugging tool, not a QSO recorder ("All" writes about 2 GB a
day).*

## Field Day and logging

The log line pre-fills **59**, and the line under it says what the contact will be logged
as, taken from what you are actually running, so it says SSB and the band you are on,
never an accidental "FT8". During [Field Day](contesting-pota.md) the log form becomes an
FD entry with class and section, sharing dupe checking with the other screens, and each
contact goes to the event log; the contest entry stays open while the contest runs.

A band change sets an unlogged contact aside, with **Restore**. To have a large move of
the dial do the same, turn on **Wipe an unlogged call when I QSY** in
[Settings ▸ Logbook](settings-reference.md#log-line), under Log line.

License-class enforcement hard-blocks PTT outside your privileges — see
[Settings ▸ You](settings-reference.md#you).

## Honest limits

- **Your voice goes out through the rig's own microphone until you choose otherwise.**
  Talking through this computer's microphone is off at first and is turned on for each
  radio. For that, as for [Remote](#talk-from-remote), where your browser's microphone
  is the voice, the rig has to take its transmit audio from the computer, not from its
  front microphone.
- **The scope without a radio scope is audio.** It shows what came through the
  receiver's filter on one sideband, so a voice fills the passband and does not slide
  across it as you tune. It is not a band-wide panadapter.
- **The SUB row on an FTDX101 or a TS-990S through Hamlib is not verified on hardware.**
  **Nor is an SDR program's second transceiver over TCI.**

## Related guides

- [Boards](boards.md) — arranging this screen's panels
- [Where things went](whats-moved.md) — for operators coming from 1.25
- [CW](cw.md)
- [RTTY](rtty.md) — the teleprinter screen on the same rig: typed, not spoken
- [SSTV](sstv.md) — pictures in the phone segment, through this same transmitter
- [APRS](aprs.md) — the packet side of the same 2 m radio
- [Memories](memories.md) — the bank behind this screen's MEM row
- [Repeaters](program.md) — building the repeater channels you work here
- [Operate — FT8/FT4 digital](operate-digital.md)
- [Field Day & POTA/SOTA](contesting-pota.md)
- [Settings reference](settings-reference.md)
