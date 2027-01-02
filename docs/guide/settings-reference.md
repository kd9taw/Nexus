# Settings reference

Settings is organized into twenty-three tabs. Only the active tab renders, so typing in
one field doesn't lag the whole panel. The tabs are listed down the left side in
four groups: **My station**, **Modes**, **Log and network** and **Nexus**. Beside them is
a list of the open tab's sections; click a name there to go to it. Each section
is a card, and a long section holds named cards of its own.

**Modes** is one line until you are on one of its pages or press it; press it again to
shut it. In a small window the groups you are not in fold to one line too. Point at a
folded line to read the pages in it. The five parts of your station each show the light
of their check on **My station**, and an amber number beside a page counts the settings
there that wait for **Apply** or their own **Save**.

### How Settings saves

There is no Save button for the whole of Settings. Each setting is saved in the
way that suits it, and the bar at the bottom always says what was saved last and
what is still waiting. A few settings say "takes effect on restart".

| What you change | When it is saved |
|---|---|
| A switch, a choice from a list, a tick | At once. **Undo** in the bottom bar puts the last one back. |
| A box you type in | When you press Enter or leave the box, never letter by letter. |
| A slider | When you let it go. |
| The radio's connection and its sound devices, the rotator and the amplifier's port; a service's login; the addresses of other programs; your mailing address; what you share with the Open Spotting Network | When you press **Apply** for that group; a service's login also when you press **Set** beside its password. Until then nothing is sent anywhere, and Nexus keeps using the old values. The Open Spotting Network's switches wait only to be turned **on**: turned off, each stops at once, without **Apply**. |
| License Class, Max power by mode, the SWR limit, the Tune timeout and the two transmit watchdogs | When you press the **Save** that appears under the box you changed, and in no other way. **Undo** in the bottom bar puts the old value back. |

**A connection that is set up is one line**, such as "Icom IC-7300 · Serial · COM7 ·
115200". Press **Change** to open its boxes. When you have changed them all, press
**Apply and test**: Nexus sends them to the radio together and reads its frequency
back. **Discard** puts the old ones back. The radio's sound devices open and are applied
with its connection. The rotator works the same way, with **Apply**.

If you leave Settings while something is still waiting, it is not sent, and Nexus names
what it was. The same for a value Nexus could not take, such as a number outside its
limits, and for a password typed without pressing **Set**: the old value stays, and Nexus
says so. It says so too when another radio, another station profile, a restored backup or
a reset takes the boxes. If Nexus itself closes, restarts for an update or crashes, the
next start names what had not been saved.

**Undo** puts back what stood just before your change, on the radio it belongs to. If the
same setting was changed in another window or over Nexus Remote since, Undo changes
nothing and says so. What you sent with **Apply** has no Undo.

**What Nexus could not do stands above the bottom bar until you press Dismiss**: a radio that
could not be removed or added, and a restore or reset that was refused. With a window for each
radio, so does a change that did not reach the radio picker and the other windows, with how to
make it again: another window changed the same setting later, or the radio you removed was the
last one there.

Your callsign is required: an emptied Callsign box is not saved, and a message says so.

**Help is behind the ? beside each setting.** Press it (or move to it with Tab and
press Space) to open the help for that setting, and again to close it. **Always
show help**, a switch at the foot of the list of pages, shows all of it at once,
and Nexus remembers it. Some text never goes behind a ?: warnings about transmitting,
anything that could harm the radio or lose data, what is sent to whom, where a
password is kept, and why a control is off. For a logbook service or a program on a
line of its own it shows once you open that line. The
search box finds a setting by its name as the page shows it, all or part of it, and
also looks inside the help: a result marked "In the help" opens that
help and takes you to it.

**On a phone, or in a very narrow window,** the page has the whole width and the list of
pages waits behind **All settings**, the button above it that also names the page you are
on. Press it to see the list; pick a page and it goes away again.

**What did I change?** A violet dot by a setting's name means it is not as Nexus starts
out. The last line of the list, **What I changed**, counts them and opens a page with all
of them: the default, yours, and **Put back**, one at a time. The line then says what it
was, and **Undo** in the bar brings it back. One that waits for **Apply** says **Not
applied yet** until you apply it. What limits or starts a transmission, and
what is sent to the internet, has **Go to it** in place of Put back. Your callsign,
logins, the radio's own connection and sound devices, your contest entry and the lists
and texts you wrote are yours by nature: they are not counted. The theme and the other
looks are kept on each computer and are not in the list.

**Looking for something under its old name?** Type the name of a page or section from
before Settings was sorted anew ("Services", "Integrations & Feeds", "Audio"), in any of
Nexus's languages. The first line of the answer says which pages hold it now; press one,
or press Enter for the first. Each page says at its top what it was under, and an open
help text says it for its setting.

The tabs, in the order they appear:

[My station](#my-station) · [You](#you) · [Radio](#radio) ·
[Power and safety](#power-and-safety) ·
[Antenna and rotator](#antenna-and-rotator) · [FT8 and FT4](#ft8-and-ft4) ·
[Phone](#phone) · [CW](#cw) · [RTTY and PSK](#rtty-and-psk) · [JS8](#js8) ·
[SSTV](#sstv) · [APRS](#aprs) · [Weak signal](#weak-signal) ·
[Satellites](#satellites) · [Contests](#contests) · [Logbook](#logbook) ·
[Uploads and lookups](#uploads-and-lookups) ·
[Spots and alerts](#spots-and-alerts) · [Other programs](#other-programs) ·
[Remote](#remote) · [Look](#look) ·
[Maps and waterfall](#maps-and-waterfall) · [Nexus itself](#nexus-itself)

The panel header carries the **build stamp** (confirm a fresh install actually
took), a **Support Nexus…** button (opens the PayPal donation page in your browser), a
**Check for updates** button and a **Licenses** button (Nexus's NOTICE file, the license
texts of the packages built into the interface and of the Rust crates the app
is built from; **About Nexus**, below, has them too, with Nexus's own license), all at the right-hand end of the same row as the search box (**Find a setting…**,
Ctrl+K).

![The left side of Settings on the Station tab: the tab list in its four groups, the tab's section list, and the first Operator & Radio card.](../img/manual/settings-tabs.webp)

*The tabs down the side, the open tab's sections beside them, and the first card, in Nexus 1.26.0-beta.7, when Settings had eighteen tabs and You was called Station. The search box and the build stamp are in the row above, out of this picture.*

---

## My station

The page Settings opens on. It changes nothing by itself: it shows how your station
stands, and a press on anything takes you to the setting behind it. Opening it sends
nothing to your radio, rotator, sound device or any service.

### Your station, from you to the antenna

Five parts in the order a signal passes them: **You**, **Sound**, **Radio**, **Power and
safety**, **Antenna and rotator**. **Sound** opens the Radio page at its sound. Each has a light with its reason in words:

- a green dot: Nexus checked it, and it is good
- an amber diamond: it works, or is starting, and needs a look
- a red square: Nexus checked it, and it is failing
- a hollow gray ring: **not checked**

Gray is not a fault. Nexus cannot see your antenna, and this page does not check whether
your transmit audio reaches the radio, whether Nexus can key it (**Prove TX** on the
Radio page does), or the radios you are not using: each says so. A light whose last
answer is too old turns gray and gives the time of that answer. The rotator is gray
unless another screen has just shown its heading, because asking it means sending it a
question.

### What needs you

Each fault, with its most likely causes in order, and **Take me there**, which lands on
the line to change.

### Transmit safety

Your license class, power ceilings, high-SWR stop, Tune timeout and TX watchdog as they
are saved now. **Change in Power and safety** opens them.

### Also checked

This computer's clock, your uploads, the spot sources, the log copy, whether your
reception reports are switched on, and Remote.

---

## You

Your callsign and grid, your license, and where you start.

### Operator & Radio

- **Callsign** — "Your station callsign (required)." Everything keys off this.
- **Grid** — "Maidenhead locator. All 6 characters — 4 measures every distance
  and bearing from the middle of a ~100-mile square." Drives satellite passes,
  propagation anchoring, and distance math. Every contact you log carries it as
  your grid (ADIF `MY_GRIDSQUARE`) unless the contact arrived with one of its own
  (WSJT-X's, or one typed in the Logbook). Your LoTW uploads leave a grid Nexus
  filled in itself out, so TQSL keeps signing from your Station Location; every
  other service receives it.
- **Operator name** — "Used by the CW `{NAME}` macro and logging."
- **Operator at the key** — for multi-operator only: the callsign of whoever is
  actually running the station, when that is not the station call. It is stamped
  on every contact you log (ADIF `OPERATOR`), so a shared activation can be split
  per operator afterward — POTA and Field Day both want each operator to submit
  their own. Blank means single-op: your station call is logged as the operator.
  Change it when you swap seats. It is the same setting as **Operator at the key** under
  [Who's who at this event](#whos-who-at-this-event); editing either one moves
  both.
- **State** — your US state or province for everyday contacts: the CW `{MYSTATE}`
  macro, the QTH an RTTY ragchew sends, and your state on each contact you log
  (ADIF `MY_STATE`). A park or summit activation logs the park's state instead,
  never this one, and LoTW uploads leave it out as they do the grid. A contest has a box of its own,
  **State or province** under [Your station data](#your-station-data) on the
  Contests tab, because a contest entry can be somewhere else: a portable or mobile
  entry types where it is operating there, and this one stays as it is.
- **License Class** — Technician / General / Amateur Extra (US), the grandfathered
  Novice and Advanced classes, or **Open** for non-US operators. "Sets your transmit privileges + the licensed-segment band
  dropdown. Open = no limits (outside the US)." This is a software transmit guard
  in every Nexus TX path, checked against the Part 97 sub-band table — Nexus
  refuses to key the rig outside your segment.
- **Your experience** — New to the hobby, New to digital or Experienced: the answer to
  the first-run wizard's first question. It picks which screens start on (New to the
  hobby: FT8, the log and the maps; New to digital: the same plus Phone and CW;
  Experienced: everything) and, for the two "new" answers, opens each Settings tab on
  the sections you need first, with the rest folded to their headings until
  **Show all**, a search or a link opens them (Accessibility and Features never
  fold). Changing it replaces the set in [Features](#features), asking first, and
  naming them, whenever the change would turn screens off. It saves
  when you pick it. A station set up before this question existed shows **Not set**,
  and nothing changes until you pick an answer. It changes nothing about transmitting.
- **My bands** — the bands this station uses. 160 m to 6 m and 2 m are ticked to
  start; tick any other band you use (1.25 m, 70 cm, 23 cm…) and it joins the Phone and
  CW band buttons and the band filters on the POTA / SOTA, Spots and Needed boards, in
  band order. Until you tick one of those other bands it is in the band menus only. Untick a
  band you never use (no antenna for it, say) and it leaves the Phone and CW band
  buttons, the band menus, and the band filters on the POTA / SOTA, Spots and Needed
  boards. The stations on it leave those three boards too, and nothing leaves
  silently: the board says how many, for example **6 on hidden bands**. Click that to
  show them on that board, and again to hide them; it lasts until you close Nexus. A
  band you pick in a board's own band filter always shows its stations there, and so
  does a station whose band is not known. It is only what those boards show: alerts,
  the maps, the log and the spots sent to your radio's panadapter are as they were.
  The band the radio is on always shows, so you can never lose the band you
  are standing on, and its chip here cannot be unticked while the radio is there.
  You can do the same from any band button or band chip: right-click it (press and
  hold on a touch screen, or press the Menu key or Shift+F10 on it) and choose
  **Hide**, or **Show all bands** to bring every band back. The last band left in
  a place cannot be hidden, and a place where every band is hidden says
  **All bands hidden** with a **Show all bands** button. From a computer driving
  the station this row is set at the station. It saves when you change it. This is not your license class: a band your license
  does not cover is still shown dimmed, and hiding a band changes nothing about
  transmitting.
- **Units** — Automatic (from your system), Metric (km, °C) or Imperial (mi, °F).
  Covers distances, temperature and wind speed across the whole app. Automatic
  follows your operating system's region, and a change applies everywhere the
  moment you make it. (It used to sit under Digital ▸ Station Housekeeping.)
- **My station profiles** — named setups of your station: home, a portable kit,
  a club call. **Add a profile…** opens one with a Name, Callsign, Grid, POTA
  park, Power (W), Rig, Antenna, Antenna type and TQSL Station Location. Pick a
  profile from the top bar; starting a POTA activation of a profile's park picks
  it by itself, and Stop goes back. New contacts carry the profile's details
  where they are blank, and contacts already in your log never change. A
  profile's callsign is your own call or a portable form of it (/P): another
  licensee's call, such as a club call, does not transmit while a license class
  is set, because Nexus does not guess its privileges. **Antenna type** (Not
  set, Dipole or inverted V, Vertical or ground plane, Yagi or other beam, Loop,
  End-fed wire, Magnetic loop, Other) is optional and is used only for the
  station details sent to the [Open Spotting Network](#open-spotting-network)
  while you take part; it is not logged. Each profile is saved with its own
  **Save profile**.
- **Band & Frequency** — "Pick a band-plan channel, or type a dial frequency in
  MHz."

![The first Operator & Radio card: Callsign, Grid, Operator name and Operator at the key.](../img/manual/settings-operator-at-key.webp)

*The identity fields in Nexus 1.26.0-beta.7. Operator at the key is empty, which is single-op; State, License Class and the rest are on the cards beside this one.*

---

---

## Radio

Pick a radio at the top; everything below it is that radio's: its connection, right under
it its sound, its scope source and the rest. With one radio there is nothing to pick.

### Setup health

A block answering "is the station actually working?", in a column of its own at
the right of the tab on a large window and under the radios on a smaller
one — three
live indicators, so setup stops running on faith:

- **Rig** — responding / not answering / untested (a live **Test CAT** result
  wins over the passive CAT state).
- **RX audio** — the live level in dB, or the audio error.
- **TX** — on / off, and while a tune carrier is keying, the forward power.

**Prove TX** keys a ~2-second tune carrier to verify the CAT → PTT → RF path. It
asks for confirmation first, every time, and reminds you to have an antenna or
dummy load connected. The button sits under the three indicators.

![Setup health: Rig responding, RX audio, TX off and a Prove TX button, with Re-run setup wizard… and the RX level meter under them.](../img/manual/settings-setup-health.webp)

*Setup health in Nexus 1.26.0-beta.7, captured with no audio arriving (RX audio 0 dB). On a large window it stands in a column of its own at the right of the Radio tab.*

### Radios

Run more than one rig. Always shown — with one radio it is just a card and an
**+ Add radio** button.

- **Per-radio cards** — rename in place; **Active** marks your operating radio;
  **Edit** shows that radio's connection and sound below *without* changing
  the radio you're operating on (no swap, no dropped carrier), and its card says
  **Shown below**; **Make active** swaps rigs (dropping any carrier first);
  **Remove** deletes a non-active radio. The card's meta line shows model,
  port/address, audio device, and rigctld port.
- **Disable** / **Enable** — with two or more radios, each card has a **Disable** button. A
  disabled radio keeps its whole setup, but Nexus stops watching it and lets go of its CAT
  port, so another program on the same computer can use that rig. The card shows a
  **Disabled** badge, auto band-routing skips the radio, and its pill leaves the header's radio
  switcher. It can't be made active until you enable it, here or from Nexus Remote: **Make active**
  is grayed out. **Enable** opens its CAT port again and brings the pill back. The
  radio you are operating can't be disabled (its **Disable** is grayed out): make another radio
  active first.
- **+ Add radio** — the discovery affordance. "Run two rigs at once — e.g. an HF
  radio plus a VHF/UHF radio on a different antenna?"

![Two radio cards: HF, outlined and marked ACTIVE, and VHF/UHF with Edit, Make active, Disable and Remove buttons, each with its band chips.](../img/manual/settings-radios.webp)

*The first two radios of a three-radio station in Nexus 1.26.0-beta.7. The outlined card is the **active** radio; the per-radio settings on the tab edit whichever card you last pressed **Edit** on, which need not be the same one.*

- **Run all radios at the same time** (with two or more radios) — launch Nexus and it asks which radio
  this window drives; open a second window for the other. Both share one logbook.
  Leave off if you only ever use one radio at a time — you can still switch
  between them from the top bar.

### Which radio for which band

With two or more radios, a line under the cards opens these:

- **Covers bands** — band chips for the radio shown below, for auto band-routing. None = covers
  all.
- **Routing rules** — band coverage sends a whole band to one radio; a rule adds
  the **mode**, for when two radios share a band (2 m FT8 to the digital rig,
  2 m FM and APRS to the FM rig). Each rule is band chips + a mode class
  (Weak-signal digital, FM & APRS, SSB phone, CW, RTTY) → a radio. Rules are
  checked top to bottom and the **first match wins**; ↑ / ↓ reorder, ✕ removes.
  **Satellite** rides the same dropdown but is a *context*, not a sixth mode: it
  is matched only by transponder picks, at a tier above the mode rules, so a
  terrestrial tune never matches it.
- **Everything else** — the default radio for anything no rule and no band
  coverage matched, or "Stay on the current radio".
- **Test a band + mode** — pick a band and mode, click **Where would this go?**
  and the answer comes from the same resolver the radio loop uses. It does not
  QSY anything.

#### How a QSY picks a radio

Every retune asks the same question — *which radio owns this band and this mode?*
— and answers it in a fixed order. The first tier that answers wins; nothing
below it is consulted.

1. **Satellite-designated rules**, but only for a tune that started from a
   transponder pick. A rule whose mode box reads **Satellite** is invisible to
   every terrestrial retune, and it is checked *above* the mode rules — so it
   beats your FM & APRS rule for a packet bird no matter where the two sit in
   the list. Order inside this tier is still first-match.
2. **Routing rules**, top to bottom, first match wins. An empty band selector
   means *any band*; **Any mode** means any mode class. A rule aimed at a radio
   you have switched **off** is skipped at the moment of the decision — an
   unplugged rig never becomes the handoff target, and the rule comes back when
   you switch the radio on. A rule aimed at a radio you **remove** is deleted
   along with it, so no rule is ever left pointing at nothing.
3. **Band coverage** — the **Covers bands** chips on each card. A radio that
   lists the band explicitly beats one that covers everything, which beats one
   that lists the band nowhere. Nexus only moves you when another radio scores
   *strictly better* than the one you are on, so a tie leaves you where you are
   and a fine-tune inside a shared band never bounces between rigs.
4. **Everything else** — the fallback radio, or "Stay on the current radio".

Two things this order implies, and both surprise people. A rule **outranks band coverage**,
which is the whole reason rules exist: it is how 2 m FT8 leaves an HF
rig that also does 2 m. And a matched rule pointing at the radio you are already
on means *stay put* — it does not fall through to a broader tier that would then
walk you off.

The top bar's **Peg** switch turns the whole thing off: while it is on, band
changes never move the active radio.

![The routing rules: an explanation, a line in words for each radio, then rule 1, Weak-signal digital to VHF/UHF, and rule 2, Satellite to VHF/UHF, each with 2m and 70cm lit.](../img/manual/settings-radio-routing.webp)

*The first two of four routing rules in Nexus 1.26.0-beta.7 — an example, not a recommendation. The lines above the rules say in words what each radio is used for.*

**A worked example.** Take the roster above — an FTDX10 covering 160–6 m and
active, an IC-9700 covering 2 m and 70 cm, an FT-991A covering 6 m and 2 m — with
those four rules and **Everything else** left on *Stay on the current radio*.

| You tune to | Band, mode class | What happens |
|---|---|---|
| 14.074 FT8 | 20 m, weak-signal digital | Rules 1–3 name only 2 m and 70 cm, so none matches. Rule 4 matches on 20 m and names the FTDX10 — which is already active, so nothing moves. |
| 144.174 FT8 | 2 m, weak-signal digital | Rule 1 matches. The IC-9700 becomes the active radio, with its own CAT port and its own sound card. |
| 144.390 APRS | 2 m, FM & APRS | Rule 1 misses on mode class. Rule 2 is a Satellite rule, so a terrestrial tune cannot see it. Rule 3 matches: the FT-991A takes it. |
| a 2 m/70 cm bird | 2 m, FM & APRS | The satellite tier runs first, so rule 2 wins and the IC-9700 takes it — even though rule 3 would also have matched. |
| 50.313 FT8 | 6 m, weak-signal digital | Rules 1–3 miss on band. Rule 4 matches and keeps 6 m on the FTDX10, although the FT-991A also lists 6 m: a rule outranks coverage. |

Delete all four rules and the same station still works, on band coverage alone:
2 m and 70 cm would go to whichever of the two VHF rigs the tie-break picked, and
that is exactly the ambiguity a rule exists to settle.

**Test a band + mode** answers the same question without touching the rig — it
calls the resolver the radio loop calls, so it is the configuration's own answer,
not a second implementation of it.

**Audio follows the active radio, not the routing table.** Each card carries its
own input and output device, and the live RX audio, the waterfall and the
decoders all follow whichever radio is active at that moment. That is why an APRS
decoder armed by hand can report **No 2 m radio** on a station that clearly has
one: arming **Monitor** tunes nothing, so no routing decision has been made and
the decoder is still listening to the HF rig. Use APRS's **Tune to 144.390**
instead — that is a retune, it runs the FM & APRS rule, and the decoder follows
the rig that ends up active.

### Rig & CAT

These boxes are those of the radio you picked under **Radios**, its serial lines, split and scope
source included. What you set for a radio that is not in use counts when you make it active, and
the radio in use is left alone. Two things do happen at once:

- If that radio is on, Nexus is listening to it. A new port, speed, model or PTT method closes its
  port and opens it again; a new serial line setting can do the same. If its cable keys on RTS or
  DTR, watch the radio while you change these.
- Choosing its transmit sound card drops the messages waiting to go out, and an over that was
  about to start, on the radio in use too.

Its split, its scope source and **Receive audio on this computer** reach no radio until then.

**Read the sub receiver**, **Wheel tuning sensitivity** and
**Zero the lower digits** are one setting for all your radios. So is **Sharing port**, on
[Programs that use this radio (rigctld)](#programs-that-use-this-radio-rigctld).

![The top of Rig & CAT: PTT Method set to CAT (via rigctld), Interface keys RTS on the CAT port, Detect my radio, and Rig Model reading Yaesu FTDX10.](../img/manual/settings-rig-cat.webp)

*The first four Rig & CAT controls in Nexus 1.26.0-beta.7. Connection, Serial Port and Baud come after them.*

- **PTT Method** — "How transmit is keyed": CAT (via rigctld), Serial RTS, Serial
  DTR, or VOX (no keying). PTT and CAT are independent axes — VOX PTT with full
  CAT control is a valid setup.
- **PTT Serial Port** — appears on RTS/DTR. The COM port your keying line is on,
  for an SO2R controller (u2R/MK2R) that routes PTT separately from CAT. Blank =
  keying shares the CAT port, which is how a single-cable interface like a
  Digirig Mobile is wired. Per radio.
- **Interface keys RTS on the CAT port** — tick it when your interface keys the
  radio from the CAT port's own RTS line, which is how a Digirig Mobile and most
  other one-cable interfaces are wired. Nexus then holds RTS down instead of
  leaving it up, where on some rigs it starts a transmission the moment the port
  opens. **If your radio transmits as soon as Nexus starts, this is the setting.**
  Leave it off when a plain serial cable runs straight to the rig: that radio may
  be using the line for flow control, and taking it away can cost you CAT.
- **When you plug a radio in** — Nexus says so once, in a small message in the corner of the
  window: "New radio found: Icom IC-7300 on COM3." It names a radio only when USB does. A two-port
  Yaesu reads "It looks like a Yaesu, CAT is COM5", and a plain serial cable is a question: "Is it a
  radio?" Nexus reads only what the computer lists. It opens no port for this, because at some
  stations opening one keys the transmitter. The message has three buttons:
  - **Set it up** opens this page with a new radio and the device filled in, or the Setup wizard
    when you have no radio yet. It never changes a radio you already have. The new, empty radio is
    in your list from the start; the rest is kept when you press **Apply**, or in the
    wizard when you press **Test CAT** or finish.
  - **Not now** (or ✕) asks again the next time you plug it in. A plain cable is asked about once.
  - **Never for this one** stops asking about that device. Such devices are listed under
    **Detect my radio**, each with **Ask again**.

  The message does not appear while you transmit, during a contact, or while Settings or the
  wizard is open. During a contest it does not come at all until the contest mode is off; a dot on
  **Settings** shows that something was plugged in. Once it is there it stays until you answer it.
  A radio that is already set up, and a port you use for a keyer, a rotator or an amplifier,
  brings no message. The exception is a radio you use through FLRig, OmniRig or NET rigctl: Nexus
  does not know its USB port and takes it for a new one. Press **Never for this one**. The message
  is shown at the computer the radio is plugged in to, never on a computer or a browser that
  drives this station from elsewhere. Nexus remembers a device by its USB serial number, in a file
  on this computer (`usb-answers.json`) that is in no backup and no report. A cable without a
  serial number is remembered by its port. On a Mac the message can take a few seconds longer.
- **Zero-config setup ▸ Detect my radio** — "One scan for everything: USB radios
  (fills model, port, sound device) AND FlexRadios on the network (fills the
  SmartSDR CAT config)." Check what it filled, then press **Apply and test**. Each hit gets a **Use this** button.
  The list is honest about what it found: a recognized interface cable says so
  and tells you to pick the rig yourself; a cable that shows only its bridge chip
  is called a USB serial port, because it could be a radio or anything else; a
  missing Windows driver links the driver. A radio with two ports is one row that
  says which is which ("COM5 is CAT, COM6 is keying"). Yaesu's two-port radios
  show no model over USB, so theirs reads "Looks like a Yaesu, model not known":
  pick yours in **Rig Model**, also when it is another make. A radio you have
  already set up has your own name for it. When the model isn't known, **Use this**
  fills in the port, clears the model and speed of a radio you had on another port,
  and opens nothing: pick your model, then press **Apply and test** (**Apply** for
  a radio that is not in use). The keying goes to CAT too, for every radio you
  choose here in place of one on another port, so the old radio's keying port is
  not opened; the page says what it was before. If you key through a cable of its
  own, choose RTS or DTR again in **PTT Method** and check **PTT Serial Port**.
  Until you apply, the radio you had stays as it was, and **Discard** brings it
  back.
- **The radio's own sound card** — each row says which sound card belongs to that
  radio, and **Use this** picks it for receive and transmit. Nexus goes by where the
  card is plugged in: the same USB device or the same USB hub as the radio's port. So
  two radios of the same model each get their own. "The only sound card here that looks
  like a radio's" means that the place does not tell, but there is one radio here and
  one sound card with a radio's name, such as a SignaLink beside a CAT cable. **Use this**
  picks it too, so check that it is the right one. When the row says "No sound card
  found on its USB connection" or "The system does not say which sound card belongs to
  it", Nexus picks none and your sound devices stay as they were: choose them under
  **Audio**. A card that shows up a few seconds after the port is still filled in,
  unless you have picked one yourself by then. No port is opened for this. If
  you have two cards with the same name, check them again after you move a cable to
  another USB socket.
- **Copy USB details** — copies the USB names and numbers of the devices listed,
  and the model an Icom writes in its serial number. Not the serial number, your
  callsign or any port or file path. Nothing is sent anywhere.
- **Rig Model** — "Hamlib rig model." A curated ~50-rig list by default; tick
  **Show all models** for the full Hamlib catalog, or type a model number
  directly ("Hamlib may still support it even without a friendly name here").
- **Connection** — "Serial for a rig on a USB/COM port (most rigs, including
  Xiegu). Network for anything serving CAT over TCP: an SDR program on this PC
  (Thetis, PowerSDR, SmartSDR CAT, piHPSDR), or a remote rigctld." For a Hermes
  Lite 2, see [Hermes Lite 2 and SDR Program Setup](../rigs/sdr-programs.md).
  For the six Icoms with a network port (IC-7610, IC-9700, IC-705, IC-905,
  IC-7760, IC-7300MK2) there is also **Icom network (LAN / Wi-Fi) — Beta**:
  receive and control only, with the **Radio address**, **Network user**,
  **Network password** (stored in the keychain, write-only) and **Control port (UDP)**
  in place of Serial Port and Baud. See the
  [Icom guide](../rigs/icom.md#nexuss-own-network-connection-beta).
  For an SDR program's own TCI server (ExpertSDR3, Thetis, piHPSDR) there is
  **TCI (SDR program) — Beta**, offered for every radio: Nexus sets the dial and
  mode and transmits through the program. It puts the **SDR program address**,
  the **TCI port**, **Find TCI server**, the **Transceiver** and the **SDR program**
  in place of Rig Model, Serial Port and Baud, with three switches:
  **Audio over TCI**, on by default, carries the receive audio and Nexus's
  transmit audio over TCI with no virtual audio cable; **SDR panadapter in the scope**,
  off by default, draws the program's own spectrum in Nexus's scope;
  **Spots on the SDR panadapter**, off by default, marks the stations you still
  need on the program's panadapter; a click on one there only tunes Nexus.
  **Find TCI server** reads what the server at that address says about itself
  and closes, the form's port first and then 50001 and 40001; it never
  transmits. See
  [TCI: connect to an SDR program's TCI server](../rigs/tci.md).
- **Network Address** (Network only) — host:port. For a Flex, the WSJT-X-proven
  path is the SmartSDR CAT app on **this** PC: its default TCP port 5002 is
  directed at slice A, so `127.0.0.1:5002` with the FLEX-6xxx model works out of
  the box and audio rides DAX. Multi-slice ports are B=60001, C=60002, D=60003 —
  Nexus drives one slice. (Direct-to-radio `:4992` needs Hamlib's experimental
  native model and failed on real hardware.) A one-click **⚡ Pair DAX audio**
  button appears when SmartSDR's DAX devices are detected and neither audio side
  is already a DAX device — it bootstraps, it does not override a working
  hand-picked config.
- **Serial Port** (Serial only) — "COM / tty device for rig control — or
  Auto-test to find it." **Refresh** re-scans; **Auto-test** probes each port
  read-only (never transmitting) and selects the one that drives your rig. You
  can type a port that never enumerated. Rig-specific warnings appear inline:
  Xiegu CAT is on the SERIAL-B port; the Icom CI-V port is the CP210x one marked
  *Enhanced*.
- **Baud** (Serial only) — "match your rig's CAT setting (most modern rigs:
  38,400 or 115,200). Native Icom CI-V scope needs 115,200 here *and* on the rig."
**Test CAT** saves, launches the bundled `rigctld` (Hamlib ships with Nexus on
Windows — no separate install), and reads the rig's frequency to confirm the
link.

### Audio

The sound of the radio picked under **Radios**: which sound cards carry it, and how loud.
**Change** in Rig & CAT opens these pickers with the connection's boxes, and one **Apply**
sends both. With two or more radios the heading names the radio and says whether it is in
use. The spectrum and the level are always heard from the radio in use, and a line says so
while another radio is picked.

![The Audio card: Input Device (RX), Output Device (TX), the live input spectrum, the Drive slider, the TX meters and RX Gain.](../img/manual/settings-audio.webp)

*Audio for one radio in Nexus 1.26.0-beta.7. Device names are whatever your computer calls its sound cards. The spectrum is flat because this capture had no audio.*

- **Input Device (RX)** — "Sound card carrying receive audio." **Refresh**
  re-scans.
- **Output Device (TX)** — "Sound card feeding the rig (transmit)."
- On the **TCI** connection with **Audio over TCI** on (as it ships), a note at
  the top of Audio says the audio comes over TCI from your SDR program, with a
  link to that switch in Rig & CAT, and both device pickers are dimmed with "Not
  in use: audio comes over TCI." They stay, so a choice is kept for when the
  switch is off.
- **Live input spectrum** — what the selected input hears, live. "Band noise
  should show as a moving floor. Confirms the RIGHT device before you leave
  Settings." Flat means no audio on that input.
- **Drive** — the audio **drive** into the rig, the same control as the
  cockpit **Drive** slider (they always match). "Trim down until your rig's ALC is
  just zero. This is *not* the rig's RF power — set that on the radio, or with the
  **RF power** slider on the Phone, RTTY, PSK and SSTV screens." On a Yaesu
  that turns its power down with the ALC, such as the FT-991A, the ALC reads above
  zero whenever the power is below full, so set the drive at full power.
- **RX Level** — a live dB meter like WSJT-X. "Aim for around 30 dB. Anything
  from ~15–60 dB decodes fine; red means too hot." An audio error shows here.
  One sentence under the meter says what the level needs: no sound arrives, too quiet, good,
  too loud, or clipping, and what to turn. Where Nexus knows the control from the radio maker's
  manual and hears the radio's own USB sound card, it names it ("Turn up ACC/USB AF Output
  Level (SET > Connectors) on your IC-7300"); on any other radio or interface it says "the receive level
  on your radio or interface". A sentence changes only after the level has held for a second or
  more, and a quiet band is not a fault: the sentence goes by the sound, not by how many stations
  decode. Nothing is judged while you transmit. **RX Gain** takes you to that slider, and
  **Sound settings** opens the sound settings of Windows, macOS or your Linux desktop. Nexus
  changes nothing there or on the radio. After picking another input, press **Apply and test**:
  the level is the applied input's until then. The setup wizard shows the same meter and sentence
  under its sound cards.
- **Level advice while operating** — on as shipped. When the level has been wrong for a whole
  minute of receiving, the same sentence comes up as one line in the pop-up corner of the FT,
  Tempo, CW, RTTY, PSK, JTTY, JS8, SSTV and APRS screens. Its one button, **Open Settings**,
  brings you here. It never shows while you transmit, and the time you transmit does not count;
  one good reading starts the minute again. While you call CQ in FT8 or FT4 it comes up as a receive
  period begins, so there is time to read it and close it. It goes away by itself once the level is right.
  Close it with **×** and it stays away until you start Nexus again. In CW, and where the radio
  reports a filter under 1500 Hz, it never says "Too quiet": less noise comes through, and a level
  that is right for FT8 reads low there. It says nothing of a radio that
  does not answer CAT, of little or no sound on FM (a closed squelch), or where the sentence above
  judges nothing: audio over TCI or from a Flex itself, or no input picked. The switch is this
  computer's, for every radio, and works at once, without **Apply**. A computer driving another
  station, and a browser on Nexus Remote, never show the line.
- **RX Gain** — "Boost a quiet interface until RX Level reads around 30 dB — the
  meter responds as you release the slider. Leave at ×1.0 unless the meter reads
  low (under ~15 dB) — FT8 decodes on a small signal, so you rarely need much.
  The same level is right for RADEV2."
- **Transmit audio source (CAT PTT)** — appears on CAT PTT for a radio whose
  Hamlib driver can key either of its audio inputs (the Kenwood TS-480, TS-590S,
  TS-590SG, TS-890S and TS-990S, the Yaesu FTDX-5000, the ELAD FDM-DUO and a few
  more). **Front/Mic** is how Nexus has always keyed the radio. **Rear/Data** keys
  its data input instead (Hamlib's data transmit: `TX1;` on a Kenwood), for a sound
  card on the rear DATA or ACC jack, such as a SignaLink, or on the radio's own USB
  audio. The symptom it cures: the radio keys but sends no audio from Nexus, while
  VOX works. The Phone cockpit's PTT and an FSK keyline key as they always have.
  Per radio.

While you **Edit** a radio that is not the one in use, Drive and RX Gain are
that radio's own levels: moving them changes nothing on the radio in use,
they are stored on the radio you are editing as you let the slider go, and it uses them once it
becomes the active radio.

Nexus remembers a **Drive** for each band and mode on the FT8 / FT4 screen, for each
radio. When you lower a radio's Drive here and let the slider go, every one of that
radio's remembered levels above the new number comes down to it, the ones you set
yourself included. Levels at or below it stay, and other radios are not touched.
Raising Drive again does not bring the old levels back: bands you had tuned
higher need setting again on the FT screen.

The slider works at once on the radio in use, but the other bands come down only
when you let the slider go. Nexus then compares the number it was left at with the Drive the
radio had before you moved the slider. If the band, mode or screen changed, or
another slider moved the Drive, before you moved this one again, the Drive at that
moment counts too, and the higher one is used. So a Drive turned far down and then
nudged up a little still counts as lowered.

Where Nexus cannot be sure you only raised the Drive (the band, mode or screen
changed or another Drive slider moved before you let go, a second Settings window, or a
slider move that did not reach the radio), it takes the lower power: every level
above the number it was left at comes down. So raise the Drive and let the slider go before you
change band if you want the other bands left as they are.

Only a slider you have let go of lowers the other bands.

### Scope source

Where the RF scope's picture comes from. **The radio** (as it comes) is the radio's own
panadapter — Flex, Icom CI-V, the FT-710's, a TCI program's — or the sound card's audio where the
radio has none. **SDRconnect (SDRplay)** draws an SDRplay RSP receiver instead, through SDRplay's
own SDRconnect program over its WebSocket API: the receiver's whole span, each station at its own
frequency, with the dial, the passband and spots drawn on it as usual.

- SDRconnect is a separate, free, closed-source program from SDRplay. Install it, turn its
  WebSocket API on, and leave it running (with its window, or headless). Nexus ships nothing of
  SDRplay's and loads none of its code. It serves every RSP except the original RSP1.
- **SDRconnect computer** and **WebSocket API port** — 127.0.0.1 and 5454 unless SDRconnect runs
  elsewhere or you moved its port.
- **Follow the dial** — the receiver's center is set from the rig's dial: on every change (*Keep
  the dial in the center*), or only when the dial nears the edge of the span (*Retune only when
  the dial nears the edge*), which moves SDRconnect's own display far less. A retune in
  SDRconnect's window is drawn where it went; Nexus retunes again only when the dial moves.
- Pick the receiver, and an RSPduo's tuner mode, in SDRconnect. Nexus uses the primary tuner.
- Each radio keeps its own scope source, and this shows that of the radio you picked. The
  receiver's center follows whichever radio is active, but the receiver still hears only the rig
  whose RX OUT feeds it.
- Receive only: Nexus never transmits through SDRconnect and sends it no CAT. Clicking a spot on
  the scope tunes the rig through Nexus's normal CAT path.
- When SDRconnect is not running, sends no IQ, or sends IQ at a rate other than the one it
  reports, the scope's status line says which, and Nexus keeps trying.
- **Feed the receiver from the rig's RX OUT, or from a splitter with transmit protection** —
  never a plain T-piece on the transmit line. An RSP takes at most 0 dBm; 100 W is +50 dBm.

### More radio settings

- **Split operation** — None / Rig / Fake It. "Keeps your transmitted audio
  between 1500–2000 Hz by shifting the TX dial in 500 Hz steps, so audio
  harmonics fall outside the transmit filter — cleaner signal. Rig = uses VFO B
  split. Fake It = retunes the VFO around each over (works on any CAT rig). None
  = stock WSJT-X default."
- **Follow the radio's split** — off by default. Turn it on and Nexus reads the
  radio's own split, so a split you set at the radio is the one it checks your
  license privileges against; if the radio says it is split but not where it
  transmits, Nexus will not transmit. Nexus first asks each radio whether its
  split can be read without moving it, and never asks one that cannot. On a memory
  channel some radios, such as the FT-991A, do not say where they transmit: transmit then
  stays locked until you press **V/M** on the radio to go back to a VFO, or turn this off.
  While this is off, a split you switch on at the radio is not seen: the radio then transmits on its
  other VFO or on SUB, and Nexus checks only the frequency on the screen, so check
  the transmit frequency yourself. Each radio has its own, like Split operation.
- **Read the sub receiver** — for a radio with a second receiver: **On request only**
  (the default), **Slowly** or **Off**. An IC-9700 has no way to read its
  sub receiver without switching to it, so each read briefly selects the sub band
  and hands it back; you see the front panel flick to Sub and back. On request
  only reads it when you press **Read** on the SUB row and at no other time.
  Slowly also reads it every few seconds while the dial is still (and flicks the
  panel each time). Off never reads it, not even on Read; the SUB row says so and
  how to turn it back on. A radio that reads its sub receiver without switching to
  it, such as the IC-7610, is read continuously unless this is Off. The same choice
  sits on the SUB row itself. It never changes how Nexus transmits.
- **Wheel tuning sensitivity** — how far the dial moves per mouse-wheel notch.
  Lower it if a free-spin mouse tunes too far per flick. Applies to the frequency
  readout and the Phone/CW scope wheel.
- **Zero the lower digits** — off by default. On, tuning by a digit of the frequency
  readout (scroll, click or the arrow keys) also sets every digit to its right to zero:
  scroll the 1 kHz digit at 14.07432 and you land on 14.07500. Off, a click or an arrow
  key leaves those digits as they are, and so does the wheel, with one exception that is
  not new: on the digit of the tuning step (100 Hz, or the step you picked on Phone and
  CW) the wheel goes to whole steps, so 14.07432 goes up to 14.07440. The tuning
  buttons, a typed frequency and the wheel on the scope do not change.

**Advanced** (a collapsed group) holds the rest:

- **Data modes use plain SSB** — **leave this off unless you know you need it.**
  Turn it on if a digital mode such as FT8 puts the radio in RTTY or FSK.
  Nexus normally puts the radio in its DATA submode (DATA-U / USB-D / PKTUSB) for
  FT8, FT4, RTTY-AFSK and SSTV, because on most rigs that is the only mode where
  the USB codec reaches the transmitter. With this on, Nexus uses plain USB or LSB
  for those modes instead, and stays there through band changes and when you call a
  station. It is also right when your transmit audio goes in the microphone path
  (some RIGblaster models, or a sound card on the MIC jack of an Icom IC-746PRO,
  which does not listen to that jack in USB-D), or when you simply prefer plain USB and your rig is set
  to send its USB-codec audio in SSB, which is one menu item on many modern rigs.
  Either way the rig has to transmit that audio in plain SSB. On a rig whose codec
  feeds only the data port, plain SSB takes audio from the mic and the radio
  transmits **no RF at all**. Per radio. True FSK RTTY is unaffected: it keeps the
  rig's own RTTY mode.
- **CI-V address** — appears for an Icom model on a Serial or Network
  connection. Only fill it in if you changed the CI-V Address in the radio's
  menu (SET ▸ Connectors ▸ CI-V ▸ CI-V Address): type the same address, in hex as
  the radio shows it, such as 94 or 0x94. It takes one or two hex digits from 01
  to DF. Blank is the model's default, which is right for almost every radio.
  Native CI-V and Hamlib both use it. Press **Apply and test** to use it.
- **Native Icom CI-V (early access)** — appears on a serial IC-7300/7610/9700/
  705/905. Nexus drives CI-V directly instead of launching rigctld, unlocking the
  rig's real spectrum scope ("CI-V RF") and instant dial tracking. Needs 115200
  baud set on **both** the radio and Nexus, plus "CI-V USB Port = Unlink from
  [REMOTE]" on the rig; below that the rig refuses to stream the scope (CAT still
  works, the panadapter just stays off).
- **Flex native panadapter (Beta)** and **Flex native DAX audio (Beta)** —
  appear on a network Flex. Stream the real SmartSDR panadapter
  (VITA-49 FFT) into the cockpit scope, and carry the radio's audio over the
  network instead of the "DAX Audio RX" / "DAX TX" sound devices, **which are invisible under Remote Desktop**.
  Native DAX audio works only through the
  **Flex native client (Beta)**: with SmartSDR CAT it does nothing, and the
  setting is kept for the client. On the client the digital modes transmit over
  DAX, while Phone at the shack keeps the radio's own mic, and the voice keyer
  switches the radio to DAX for each message. Both are Beta and **unverified on hardware**, so both are opt-in; if
  the scope stays blank or decodes stop, turn them back off.
- **Let Nexus send CW, Tune and ATU through the native Flex client (not yet bench-tested)**
  — appears once the **Flex native client (Beta)** serves the
  radio (switched on, with the radio's IP set). Off by default, per radio. On
  the client Nexus does not send CW through the radio's keyer, tune with the
  radio's own carrier or run its ATU until a tester has checked each on a real
  radio; this switch lets it do all three on that radio before then. Every
  other check still applies, the TX-enable latch, your license privileges and
  the TX watchdog among them. **Not yet checked on a real Flex**: try them into
  a dummy load first. Press **Apply and test**; Nexus reconnects to the radio. It changes
  only at the shack, never through the Remote stream.
- **Spots on the radio's panadapter (Beta)** — with the Flex native client:
  marks the stations you still need on the radio's own panadapter (SmartSDR,
  Maestro), at most 100. Clicking one there does nothing: it never tunes and
  never transmits. The switch's own hint says it is not yet checked on a real
  Flex. Off by default.
- **Flex radio IP (native panadapter)** — the FlexRadio's own LAN IP (SmartSDR
  API, port 4992). "This is the *radio's* address, not the SmartSDR-CAT port."
- **Serial handshake** — **Auto** (the default), **None**,
  **Hardware (RTS/CTS)** or **XON/XOFF**. It tells Nexus what your cable actually
  does, instead of letting it guess. On Auto, Nexus goes by what your rig's
  Hamlib driver declares, as it always has; any other choice is passed to rigctld
  as your cable's handshake and replaces that guess. Leave it on Auto unless your
  rig keys at launch. If CAT stops working after a change, put it back on Auto:
  on some rigs Hamlib quietly refuses the setting and then answers without ever
  having opened the radio, so you get a CAT light and a rig that ignores you.
  Each radio has its own.
- **Keying line at startup** — **Auto** (the default), **Never touch it**,
  **Hold it low** or **Hold it high**: what the serial line that keys your
  transmitter (RTS or DTR) is held at while you are not transmitting. It exists
  for one fault, a rig that keys at launch before you have touched anything, so
  leave it on Auto unless that is happening to you. Auto changes nothing about
  how your station works today. If CAT stops working after a change, put it back
  on Auto. Only you can see whether the rig unkeys, so try it on a rig you are
  watching. Each radio has its own.

With two or more radios, Nexus also keeps a listening CAT connection to each radio you
are not using. It opens that port with that radio's own settings, except that a line
which keys a radio is held low: by **PTT Method**, the **Interface keys RTS** box or a CW
key line, that radio's own or another radio's on the same port. If Nexus cannot be sure of
holding it low, it leaves the port closed and the radio's button at the top says why. Every
time a serial port is opened, RTS and DTR both go up for a moment (about a twentieth of a
second, and about a seventh for the PTT line of the radio you are using); that comes from
the computer and Hamlib, and no setting prevents it.

### Profiles

- **Saved profiles** — **Load** applies a profile merged onto your current
  settings; **Delete** removes it. "Switch a whole rig / antenna / CAT / band
  setup in one move." Your callsign, license class, radio roster and sync history
  never come from a profile, and anything the profile predates keeps its current
  value.
- **Save current as** — snapshots the current settings under a name.

No profile is "in use" and none loads at start: Nexus runs on your saved settings.
**Save current as** stores your saved settings under a name (not a change that is
still waiting for **Apply** or its own **Save**); **Load** puts one back at once (it never changes your
call, license or radio list).

### This computer: microphone and headphones

At the foot of the page: the microphone you talk into and the headphones you listen on, at this
computer. They are not the radio's own sound, which is under [Audio](#audio).

#### Computer microphone (Phone)

The microphone Nexus sends on Phone when you talk through this computer instead of the
radio's own microphone. Chosen for each radio.

RADEV2 always sends this microphone. USB, LSB, FM and AM send it only while **Use this
computer's microphone** is on. You can choose the microphone and set its gain with that switch
off, and choosing one does not turn it on.

#### Receive audio on this computer

This plays the audio your radio is RECEIVING out of a device on this computer — headphones
or speakers — so you can hear the band, or check levels and RFI, without listening on the
rig itself.

![Receive audio on this computer: an unticked Play receive audio here box, Headphones or speakers set to System default, and Listening level at 50%.](../img/manual/settings-receive-audio.webp)

*Receive audio in Nexus 1.26.0-beta.7, off by default.*

**It is not a transmit monitor.** In amateur usage "monitor" usually means hearing your own
transmitted audio, which is what MONI on the radio does. This never plays your voice back;
these controls used to be called "monitor" and the word was doing real harm, so it is gone
from the labels. (The search still knows it — look for "monitor" and you will land here.)

- **Play receive audio here** — off by default, and UNVERIFIED on-air until the attended
  session. It guards against the rig's TX device by name; if your devices go by multiple
  names, pick your headphones explicitly rather than System default.
- **Headphones or speakers** — and "must NOT be the rig's TX output
  device": playing the received band into the transmitter would put it back on the air.
- **Listening level** — playback volume, with no effect on transmit.

---

## Power and safety

How much power goes out, what stops a transmission, and who else may key this radio. **What stops
a transmission**, **Who else may transmit** and **Power** never fold, whatever your experience
setting.

### What stops a transmission

What the rig is allowed to do, and what ends a transmission for you. These used to be in
**Transmit limits & sharing** on the Radio tab, with **Tx Watchdog** among the FT8 and FT4
settings.

![The top of the transmit limits: Band-edge tones on, three empty Max power by mode boxes, Stop transmitting when SWR is high off, and Tune timeout 12.](../img/manual/settings-transmit-limits.webp)

*Transmit limits in Nexus 1.26.0-beta.7, at their defaults — the power boxes blank means full power on every mode.*

- **Band-edge tones** — "A short audio cue when the dial crosses your license
  privileges — a rising 'ding' back in band, a falling 'dong' past an edge."
  Applies on every mode, not just digital. On by default.
- **Max power by mode (safety)** — a percentage ceiling on RF output for Phone,
  CW and Digital; blank = full power. FT8/FT4/RTTY run ~100% duty cycle, so
  capping Digital (e.g. 30%) protects your finals and any amplifier. The rig is
  brought down to the cap the moment you enter a capped mode, not only when you
  touch the power slider. A radio you turned down below the cap at its own knob stays
  there; one that cannot say its power is set to the cap, or to your slider where that is
  lower. When you change to another radio in Nexus, that radio is brought
  down once Nexus has read its power; one that cannot say its power (a TS-590S, a TS-2000 or
  a K2, for example) is sent nothing until you move the slider, or choose a mode more than a
  few seconds after the change. So set its power before you transmit.
- **Stop transmitting when SWR is high** — off by default. When it is on, two
  readings in a row above the threshold (2.5:1 unless you change it) stop the
  transmission exactly as **Stop TX** does, and Nexus tells you why. It never
  starts a transmission and never turns TX back on — you do that once the
  antenna is sorted out. A single high reading is ignored, so a tuner stepping
  or a keyup transient will not cut you off.

  It works the same whether you talk into the radio's microphone, the computer's or the one on
  the Remote page, or a program connected to Nexus is transmitting. If no SWR reading comes from
  the radio for two seconds of a transmission, it cannot act: Nexus then says **The high-SWR stop
  is on, but cannot act** at the bottom of the screen and in Settings, until the next reading.

  The switch is **grayed out on most radios**, and that is deliberate. Nexus
  only trusts an SWR figure where it knows the radio's own scale: Icom over
  native CI-V, and FlexRadio. Everywhere else the number comes straight from
  Hamlib with no scale Nexus can vouch for, and it can be far out — one popular
  radio reads 1.2:1 on its own meter and reports 6:1 to Nexus. A cut-off driven
  by that would take you off the air for nothing.
- **Tx Watchdog (min)** — "Auto-halt TX after this many minutes (0 = off)." When it ends an
  FT8/FT4 call, the QSO strip shows **TX watchdog stopped the call** in red.
- **Tune timeout (s)** — "Auto-release the tune carrier after this many seconds, on
  every screen: never leave a key-down unattended." Empty means the default, 12 s.
  It applies to Tune on FT8, CW, Phone and every other screen. Settings search
  also finds it under "tuner".
- **Stop latched transmissions if my Parsec session drops** — off by default,
  and on Windows only. It is for running the shack remotely over Parsec. Nexus
  watches Parsec's own log on the shack PC (`log.txt` in `%APPDATA%\Parsec` for
  a per-user install, `%ProgramData%\Parsec` for a per-computer one). When the
  Parsec session that was connected drops, or that log can no longer be read,
  it stops a latched PTT, continuous RTTY or PSK, and Tune, exactly as their
  own Stop does, and the Now-Bar says why until you transmit again. It never
  starts a transmission or turns TX back on, and it leaves FT8/FT4 alone: an
  over ends by itself and the TX watchdog still applies. Sitting at the shack
  with no Parsec session, nothing happens. How fast it acts is up to Parsec,
  which allows about a minute for a pulled network cable before it gives up on
  the session, so this backs up the watchdog; it does not replace it. With it
  on, the line under the switch shows what Nexus last read from Parsec's log.

### Who else may transmit

The two switches that let another program key this radio, side by side. Each is shown while
its own sharing is on ([Programs that use this radio (rigctld)](#programs-that-use-this-radio-rigctld),
[Share by TCI](#share-by-tci)); with neither on, a line says so. Two other roads to transmit have
no switch here, so a line names each while it is there: a program on the WSJT-X UDP link can answer
a station or send free text, which turns TX on (from another computer too, with **Accept requests
from other computers** on), and a program on a radio's
[direct address](share-the-radio.md#4-roads-around-nexus-no-nexus-transmit-guards) goes around Nexus.

- **Other programs may key transmit** — "Let the connected app key transmit
  when Nexus is idle. Off = other apps control the rig but never key it (Nexus
  owns TX)." Default on. Asking the radio to play a voice memory counts as keying.
- **Programs on TCI may transmit**: off by default, shown and set at the
  station only. On, a program can Tune, key the radio's microphone or send
  its own audio on the Phone screen, and send CW macros on the CW screen,
  behind every Nexus transmit safeguard, and no program can turn TX on. A
  program's own audio goes out only once it has asked for a voice mode (USB,
  LSB, AM or FM). FT8, FT4 and the other slot-timed modes may not transmit
  through TCI yet.

### Power

What a transmission is sent with, whatever the mode.

- **Rated power (W)** — what this radio puts out at full drive. It sets the top
  of the transmit power meter's scale, so a QRP set reads across the whole bar
  instead of sitting on the first mark. It is the radio's rating, not your power
  limit.
- **Tune power (%)** — the power a tune-up keys at. Leave it empty and Nexus never touches your
  power setting, which is the default behavior. Where Nexus knows the power you are running, it
  can only turn the rig **down**, never up: it keys at whichever is lower, this figure or the
  power you are already running, so 50 % here while you run 25 % still tunes at 25 %. On a 100 W
  rig, 10 % is about 10 W — enough for an antenna tuner, kind to a loop. After the tune the
  radio gets back the power it was on. **Where Nexus can set the radio's power, the tune keys
  only once the radio is on the Tune power or below.** (A Flex on Nexus's own connection tunes
  at the tune power set in SmartSDR instead.) Some radios cannot say what power they are on, and
  Nexus may not know it yet: right after a start, after a change of radio, band or mode, or when
  the radio does not answer in time. Tune then goes out at the Tune power itself (or at your
  power limit for the mode where that is lower), also if the radio was on less. There is nothing
  to give back afterward, so the radio stays at the Tune power, and a line beside Tune says so
  until you set your RF power. A power read on one band or in one mode is never given back on
  another, and neither is the one you set there, if the radio normally says its power but has not
  since the change, and does not answer as you press Tune (with **Keep my RF power** on, yours is
  given back). If you change the band during a tune and never set a power in Nexus, a radio with one
  power for all bands stays at the Tune power too. A radio that refuses the power or does not
  answer, or whose CAT connection is down, is not tuned, and Nexus says why. **A radio whose
  power Nexus cannot set at all is tuned at the power set on the radio**, whatever Tune power
  says, and a line beside Tune says so: one you use without CAT, any radio through OmniRig, or
  one with no power setting over CAT, such as an FT-857. Turn the power down on the radio itself
  before you press Tune. The same happens if you chose such a model for another radio, so check
  that the model in Nexus is the radio you have. The **ATU** button is not affected: the tuner
  in the radio makes its own carrier at its own level.
- **Keep my RF power when the band or mode changes** — only for a Yaesu FT-991 or
  FT-991A, and off by default. This radio can bring back the power it last had on
  a band or in a mode. With this on, Nexus sends the power you set with the slider in
  Nexus again, or your power limit for the mode where that is lower, about a second
  after the change and never while you transmit. It never holds more than you set for
  this radio; SSTV's own power, if you set one, still goes out with a picture. A Tune at the Tune power gives the radio back what it was on just
  before, or your power where that is lower; another program can lower your power, and
  it then stays lower, but cannot raise it. Turning the switch on sends nothing: if the
  radio is on another power at that moment, set the power once in Nexus, and it holds
  from then on. Do the same after Nexus starts, after you change radio in Nexus and
  after the connection to the radio was lost: until then the radio's own power stands,
  and a power limit brings it down to that limit. If you move the slider to another value
  while the radio does not answer, that power is sent once when it answers again, and is
  not held. **This does not protect an amplifier.**
  For about a second after a change, and in an FT8 or FT4 period that starts right
  after it, the radio transmits with its own power, which can be higher than yours.
  And where the radio kept a lower power for a band, Nexus replaces it with yours, and
  that can overdrive the amplifier: leave the switch off unless the amplifier can take
  that power on every band. With it off, the radio's own power stands and Nexus shows
  it, except that when you enter a mode that has a power limit, Nexus brings the
  radio down to that limit, or to the power you set where that is lower.
  Each radio has its own switch; a new radio, or one given another model, starts with it
  off, and a restored backup never turns it on.

### Amplifier

Reads a linear's own status — power out, SWR, temperature, supply volts and amps,
and any alarm it is raising — and shows it in the **Amplifier** pane in Conditions.
Nothing on this settings page changes how the radio transmits.

**Reading is most of it, but Nexus does command the amplifier — three things, and only these three.**
Standby ↔ Operate, one band up, one band down. Nothing
else is representable: there is no tune, no reset, and **no way to switch the amplifier off**.
That last one is not merely unused — SPE's `SWITCH OFF`
keycode sits immediately next to `TUNE` in the vendor's keystroke table, so the
command set is written as a closed three-value list with no arithmetic path to
either byte, and Hamlib's own SPE backend maps its "standby" onto the off code
and powers amplifiers down when asked for standby. That is the failure Nexus is
built not to have.

**Where the three controls are.** Not here. They are a compact strip in every
cockpit header once an amplifier is configured — Standby/Operate, band ◀ ▶ and
power out — and a big Operate/Standby button in the Amplifier box, both described under
[Conditions ▸ The Amplifier pane](connect.md#the-amplifier-pane). The only control
on *this* page that moves the amplifier is **Follow the radio's band** below,
and it is the only one that acts without being asked.

**Both write paths are refused while you are transmitting**, in the poll thread
that holds the readings rather than in the button — changing band on a keyed
amplifier can take a PA out. And **standby is not a stop**: dropping the
amplifier out mid-over ends nothing, because the exciter keeps keying and the
drive passes straight through. No amplifier control counts as a way to stop a
transmission.

**Which family does what on the wire**, because it decides how the controls
behave:

| | SPE Expert 1.3K-FA / 1.5K-FA / 2K-FA | Elecraft KPA500 / KPA1500 |
|---|---|---|
| Readings | power out, SWR (at the antenna and before the tuner), temperature, volts, amps, alarms | the same set |
| Operate ↔ Standby | a front-panel **keystroke** that *toggles* — there is no "go to operate". The button reads the amplifier's own status, never what was last sent, so a lost frame corrects itself on the next poll | names the state it wants (`^OS`), so a resent command is harmless |
| Band | steps **one band at a time**; the protocol has no "set band" | names the band (`^BN`), clamped to the published ladder |
| Temperature units | shown as a bare number — the protocol does not say whether the amplifier is reporting °C or °F, and it reports whatever its own display is set to | labeled, because Elecraft documents it as Celsius |

- **Amplifier** — the family: SPE Expert 1.3K-FA / 1.5K-FA / 2K-FA, or Elecraft
  KPA500 / KPA1500. None is the default and the state of most stations; with None
  picked nothing is opened, nothing is polled and no amplifier surface appears
  anywhere. All three SPE models share one protocol; the 1.5K-FA reports itself as
  `15K` and is confirmed working, even though SPE's programming guide for this
  protocol names only the other two.
- **Amplifier port** — the serial port the amplifier is on, and it must be **its own**.
  A serial port can only be open once, so an amplifier pointed at the CAT
  port takes the port away from the radio and the *radio* is what stops working —
  Nexus warns in the status lane if you do it.
  There is no baud setting, deliberately. The SPE adapts itself to whatever speed
  it is spoken to, and the KPA remembers its own rate, so Nexus finds it by asking
  at each of the rates Elecraft documents: the KPA500's four (4800 to 38400), then
  the KPA1500's three faster ones (57600, 115200 and 230400).
- **Connection** (KPA only) — **USB or serial port**, or **Network (KPA1500)**.
  A KPA1500 on your network is reached at its **Amplifier IP address** (shown on
  its NET IP ADDRESS menu) and **Port**, 1500 unless you changed the amplifier's
  command port. Nexus uses the KPA1500's UDP command server, which any number of
  programs can share, so Elecraft's KPA1500 Remote keeps working alongside; the
  single TCP connection the amplifier allows is left for it. The readings and the
  three controls are the same as over USB, and so is every refusal: nothing is
  sent to the amplifier while you transmit. A reading that does not come back is
  asked for once more, then the pane says **Not answering**. The KPA500 has no
  network port.

- **Follow the radio's band** — step the amplifier to whatever band you tune to,
  without being asked. **Off unless you turn it on**, and appears only once a model
  and port are set. It never moves the amplifier while you are transmitting, and it
  steps one band at a time, reading where the amplifier actually is after each step
  rather than assuming it arrived — so a step the amplifier ignored, or one you undid
  at its front panel, is simply seen and re-issued. On a band your amplifier does not
  have it does nothing at all rather than picking the nearest.
  ⚠️ **If your amplifier already follows the radio through its own band-data cable — which is how most SPE installations are wired — leave this off.**
  The hardware is
  doing the same job, and two things steering one band is worse than either alone.

Per radio, like the rotator: an SO2R station with an amplifier on each radio
configures each one on its own radio, and the pane follows the radio you are on.

![The Amplifier card: Amplifier set to None, and the Amplifier TX delay slider at 0 ms.](../img/manual/settings-amplifier.webp)

*The Amplifier card in Nexus 1.26.0-beta.7, with no amplifier chosen.*

> ⚠️ **The SPE side is confirmed on hardware; the Elecraft side is not.** An
> EXPERT 1.5K-FA was linked on 2026-08-29 — it identifies itself as `15K`, and its
> readings and controls were checked against the amplifier's own front panel. The
> KPA500/KPA1500 path is written from Elecraft's published references and has never
> had an amplifier on the other end of the port, reading half included. One thing is
> still deliberately left off the screen rather than guessed: any °C/°F letter
> on an SPE temperature, because the SPE protocol does not say which scale the
> number is in — the amplifier reports whatever its own display is set to, so the
> pane shows `41°` with no letter. The Elecraft temperature *is* documented as
> Celsius and is labeled.

**What your log records**

- **Station power (W)** — "Your transmit power in watts — logged on every
  contact as its power (ADIF TX_PWR), and unlocks the Journey miles-per-watt &
  QRP feats." It also feeds the P.533 link budget. Leave blank if unknown, and
  contacts are logged with no power. This is what you actually run, for the
  record — it commands nothing; the rig's power lives on the radio, or on the **RF power**
  slider of the Phone, RTTY, PSK and SSTV screens.
- **Power logged with each contact** — **Measured**, the default, logs the highest power your
  radio (or an amplifier Nexus reads) showed on your last over, and the Station power above
  where nothing was measured. **My Station power** logs the Station power every time. Pick it
  on SSB, where the measured figure goes up and down with your voice, and behind an amplifier
  Nexus can't read, where the radio measures only its drive. While Station power is blank, the
  measured power is logged either way; with **My Station power** picked, a line under the list
  says so. It is kept for each radio and changes only the log.

---

## Antenna and rotator

The rotator that turns the antenna, and the antenna gain the propagation prediction uses.

### Antenna

The setup wizard's **Your station** step asks for the same things. All of it may stay blank.

- **Antenna type** — "For the predictions. It fills in the usual gain of the type,
  where there is one. The type you pick here is not sent to anyone." A dipole gets
  2.15 dBi and a loop one wavelength around 3.3, both free-space figures. The other
  types stay blank, because one figure would be a guess: a vertical depends on its
  radials and the soil, a beam on its size (about 6 with 2 elements, 7 with 3, 10
  with 5), an end-fed on its length, and a magnetic loop on its size and the band. A
  gain you typed yourself, a 0 too, or a box you cleared is never filled in again.
- **Antenna gain (dBi)** — "Used by the P.533 predictions as a plain dB
  shift: no pattern, no take-off angle, and the fast heuristic ignores it. A
  prediction works out how well others hear you, so it counts this gain once. 0 =
  isotropic; a dipole is about 2, a 3-element Yagi about 7." Earlier versions had a
  TX and an RX box. A gain you typed only in the RX box shows here, with a line that
  says so, and the predictions use it; the stored RX value itself stays as it was. Under the
  box, always in view: "If you share how your calls end (Open Spotting Network), a gain
  you type here is sent with your station details. A gain Nexus filled in is not."
- **Station power (W)** — the same setting as on Power and safety.

### Rotator

The rotator itself, and its pointing manners. The manners apply to satellite
auto-track.

![The top of the Rotator card: Rotator model set to None, External rotctld (advanced), Park position and Ready position.](../img/manual/settings-rotator.webp)

*The first four Rotator controls in Nexus 1.26.0-beta.7, with no rotator set. After a pass, Tolerance, Calibration trim and Allow flip come after them.*

- **Rotator model** — pick yours and "Nexus runs the control daemon (rotctld)
  for you, the same way it does CAT." Then use the Rotor pane in
  [Conditions](connect.md), the ↗ on [Needed](needed-dx.md) rows, or the compass
  anywhere. **Dummy (testing — no hardware)** lets you try the whole path with no
  rotator attached; **Other Hamlib model #…** takes any model number `rotctl -l`
  knows. Entries say **(az)** or **(az/el)** where the backend declares it, so
  you can tell an azimuth-only model from a full az/el one before you buy into it.
  The **Yaesu G-5500 / G-5500DC** has no computer port and no Hamlib model of its
  own: it runs through its GS-232B or GS-232A interface, so it is named on those
  two entries. Pick the one for your interface.
  One board worth naming: **DF9GR's Easy-Rotor-Control V4** speaks three protocols,
  chosen in its own Service Tool. Configured the way its manual recommends
  (GS-232B, 9600) it belongs on the **GS-232B interface** entry; only in DCU-1 mode
  does it belong on the **DF9GR ERC** entry, which runs at 4800.
  **PstRotatorAz / PstRotator (UDP)** is Hamlib model 3, for YO3DMU's PstRotatorAz
  (azimuth) and PstRotator (azimuth and elevation, 0–90°: Nexus finds out which by
  asking the program for its elevation). It is the one entry that talks over the network rather than a serial port (see
  the next item).
- **Rotator port & baud** — the serial port the controller is on, and its line
  rate. **The baud is per MODEL**, and picking your model fills in the right one:
  SPID Rot2Prog runs at 600, Rot1Prog at 1200, and the Idiom Press Rotor-EZ,
  Hy-Gain DCU-1 and Green Heron RT-21 at 4800 — only the GS-232 family, the M2
  RC2800 and the Prosistels are the 9600 that used to be handed to everyone. At
  the wrong rate a rotator never answers and reads exactly like broken hardware,
  so the hint under the field names your model's rate and says plainly when the
  saved value cannot work. For **PstRotatorAz** the port is its UDP address,
  `127.0.0.1:12000` on the same PC, and the baud does not matter. Turn on UDP
  Control in PstRotatorAz's Setup. Nexus talks to PstRotatorAz itself and listens
  for its replies on that port + 1 (12001), so no other program may use that port.
- **External rotctld (advanced)** — a `host:port` for a rotctld you run yourself,
  or one on another machine. It OVERRIDES the model and port above and stops the
  integrated daemon. It needs the port: a bare host name is not an address.
- **Park position (° az / el)** — "The stow position — wind-safe, or wherever
  your mast rests. Used only when After a pass is set to Park."
- **Ready position (° az / el)** — "Where the antenna waits for the next pass."
- **After a pass** — Stop / Park / Ready. "Stop is the default and moves nothing:
  the antenna stays pointed where the bird set." Park and Ready drive the rotator
  on their own at LOS, so set those positions first.
- **Tolerance (° az / el)** — a new target closer than this isn't commanded.
  "Without a deadband the rotator hunts and the relays chatter for the whole
  pass. 2° is about a G-5500's own resolution."
- **Calibration trim (° az / el)** — added to every command. "Use it when the
  controller reads one heading and the boom points at another."
- **Allow flip** — takes a high pass by turning azimuth 180° and running
  elevation past 90°. Off by default: **many rotators cannot mechanically go past 90° elevation.**
  Check your controller first.

---

## FT8 and FT4

FT8 and FT4: how the two send and sequence, how they decode and log, the quick
replies, and the working frequencies they call on. Anything that changes the
on-air signal or the decode frame lives here, not with the radio.

### FT8 and FT4

**Transmit & Sequencing**

- **Transmit period — Tx 1st (even)** — "On = transmit in the even/1st T/R slots;
  off = odd/2nd. The two stations in a QSO must pick **opposite** periods." Also
  on the top bar.
- **Disable TX after sending 73** — "After your final 73 goes out, Enable TX
  drops — working the next station is a deliberate arm (WSJT-X default). A CQ run
  is unaffected: it returns to CQ."
- **Double-click arms TX** — "Double-clicking a station enables TX so the answer
  goes straight out." Off = you arm TX yourself each time.
![The Transmit & Sequencing card: Transmit period on Tx 1st, Tx Watchdog 6 minutes (now on Power and safety), Disable TX after sending 73 on, Double-click arms TX on, and an empty Tune power box (now on Power and safety).](../img/manual/settings-digital.webp)

*Transmit & Sequencing, the first of the FT8 and FT4 section's five cards, in Nexus 1.26.0-beta.7 at its defaults.*

**Auto-CQ & Caller Selection**

- **Stop CQ after N calls** — "Blank = WSJT-X behavior: CQ repeats until you stop
  it (the TX watchdog is the backstop). Set a number to auto-stop an unanswered
  CQ run." The Tempo chat CQ run always stops (default 10 unanswered); this
  number overrides that budget too.
- **Wait before calling CQ again** — seconds off the air after an unanswered run,
  before the next one starts. Default 180 (three minutes). 0 = do not resume: the
  run simply stops. You are still **listening** through the pause — a station
  that calls you is worked as normal, and answering anyone resets the count, so a
  busy run never pauses at all.
- **Blocked callsigns** — stations your auto-responder must never answer when
  they reply to your CQ. They are passed over for the next caller and shown
  dimmed (or hidden) in the roster and Band Activity. The base call is matched,
  so `PD2BS` also blocks `PD2BS/P`. Alt-double-click any decode or roster row to
  add one without coming here. Saved as you leave the field.
- **Tempo chat: send cycles per message** — "A chat message transmits at most
  this many cycles, then shows 'no ack' (tap the bubble to re-send). Blank = 3
  (TempoDeep uses 5). Never affects FT8/FT4."
- **Tempo chat: a reply counts as received** — when the station you messaged
  sends a complete message back, stop re-sending and mark yours "confirmed"
  (works even when the other side isn't Nexus). A real ACK still upgrades it to
  "Delivered ✓".
- **Auto-CQ: drop a silent caller after N overs** — abandon a station that
  answered then went quiet and return to CQ. "Blank = 3; 0 = never abandon (wait
  for you, like stock WSJT-X)."
- **Best caller (auto-CQ pick)** — when several stations answer, which to work
  first: First to answer (default), Strongest signal, Farthest away, or Prefer CQ
  callers, with an optional minimum SNR.

**Logging Behavior**

- **Auto-log QSOs** — "Log each completed contact to the ADIF logbook by
  itself. A contact you opened by clicking their RR73 or RRR exchanges no
  reports and is never logged by itself: it waits for your confirm in the
  popup."
- **Prompt before logging** — a WSJT-X-style confirm-and-edit popup. It opens
  by itself with Auto-log on or off and holds each contact until you log or
  discard it; if 64 are left waiting, the oldest is logged, never one you
  opened by clicking their RR73 or RRR. With both off, nothing is logged until
  you press Log.
  Drag the popup by its heading to move it, or by the bar on its right edge to
  widen it; Nexus remembers both. A popup you moved never stands over Stop TX,
  PTT, the transmit strip or the transmit dock: it goes to the nearest free place
  and, where that is short, gets shorter and scrolls. Double-click the heading to
  put it back where Nexus places it by itself: clear of Stop TX, but on many
  screens over part of the transmit strip.
- **Roger with RRR (not RR73)** — "Acknowledge the final report with a bare RRR
  (partner still owes a 73) instead of the combined RR73. Off = RR73 (modern FT8
  practice)." As in WSJT-X, FT4 always sends RR73, and a compound call that is not
  on WSJT-X's short list of prefixes and suffixes (`Q0ABC/MM`, for example; `/P`
  and `/1`–`/9` are on it) always sends RRR, whatever this switch says. The switch
  shows that: with such a call it reads on and cannot be changed. A change to this
  switch (or Alt+R / Ctrl+R, or a switch between FT8 and FT4) in the middle of a
  contact applies at once, as in WSJT-X: the next RR73 or RRR you send follows it,
  a repeat included (an RRR on the air is followed by RR73), unless you queued it
  yourself by clicking its Tx row. An over already on the air finishes as it is. One deliberate difference from WSJT-X: Nexus keeps your own choice. WSJT-X
  rewrites and saves its RR73 choice when it forces it (on entering FT4, and on
  start-up for such a call), so it stays forced after you leave FT4 or change your
  call; Nexus applies the rule each time it sends, and your choice comes back.
- **Clear DX call after logging** — wipe the DX Call / DX Grid fields once a
  contact is logged. Off by default.

**Decoder**

All Decoder settings drive the *native* decoder. On a WSJT-X UDP source
(Companion mode) decodes arrive already made and **none of them apply**.

- **Decode depth** — Fast / Normal / Deep. "Deep finds the most signals (WSJT-X
  default); Fast saves CPU on old hardware."
- **Decoder passband (Hz)** — F low / F high, default 200–2900 Hz. "Raise F high
  toward 4000 Hz to decode stations calling above ~2.9 kHz (common on crowded FT8
  bands); lower the range to focus on a narrow filter or dodge strong close-in
  QRM."
- **A-priori (AP) decoding — FT8** — retry marginal signals against hypotheses
  built from your call, the DX call and the QSO state, including the cross-cycle
  replay of last cycle's QSOs. On by default. FT8 only: FT4's AP is part of its
  Normal/Deep depth and has no separate switch.
- **AP: CQ hypothesis only** — limit AP to the "CQ" guess, no MyCall/DxCall
  hypotheses (FT8 and FT4). "WSJT-X switches to this by itself after 5 minutes
  without transmitting, as a guard against stale-context false decodes; here it
  is your explicit choice."
- **Single decode** — decode only within ±25 Hz of your green RX marker instead
  of the whole passband. Isolates one weak station and saves CPU. FT8 and FT4
  only: 50 Hz is narrower than a single JT65, Q65 or MSK144 signal, so those
  modes keep the full passband.
- **Alternate Erase button behavior** — WSJT-X 3.0.2's switch, under its own
  name. It sets what `Alt+E`, WSJT-X's Erase button, does. On by default, as
  3.0.2 ships, and for a station set up before it came: `Alt+E` erases Band
  Activity. Off, the classic way: `Alt+E` erases Rx Frequency (in WSPR and
  FST4W both windows, as in WSJT-X). Either way a second `Alt+E` within half a
  second erases both windows (a third quick one both again). Each window's own
  **Erase** empties that window alone, every time and whatever this is set to,
  as the **Erase** on a WSJT-X decode window's right-click menu does; it is
  never half of a double press. Your logging programs are told (a UDP Clear)
  only when Band Activity is erased, as WSJT-X does.
- **DXpedition mode** — Off or **Hound**. "Hound = DXpedition pile-up discipline
  (calls above 1000 Hz; your report auto-moves to the Fox's frequency)."

**Station Housekeeping**

- **Journey — track a weekly streak** — off by default. "A gentle 'weeks on the
  air' counter on the Journey board — never a daily streak, never a penalty for a
  break."
- **Beacon — announce presence (CQ)** — "Off = passive (hunt & pounce): Nexus
  listens and only transmits when you act. On = periodically calls CQ to announce
  you're on frequency."
- **IR-HARQ — combine retransmissions** — on by default. "A weak frame that fails
  is recovered by joint-combining its retransmissions (RV0+RV1+RV2), and
  unacknowledged QSO overs escalate redundancy. Off = RV0-only." (TempoFast/
  TempoDeep — see
  [the Tempo chat layer](operate-digital.md#the-tempo-chat-layer-tempofasttempodeep).)
- **Clock check (NTP)** — measure the PC clock against public NTP servers and
  **correct for it**. TempoFast/TempoDeep are slot-timed to UTC, and Nexus shifts
  its own transmit and decode windows by the measured offset so they land on the
  true UTC grid even when the clock is off — so a clock a few tenths of a second
  out is not something you need to go and fix. The top bar shows what is being
  applied, how old the measurement is, and who is keeping the clock right (if you
  run NetTime or Meinberg, Nexus leaves the clock entirely alone and says so).
  A clock more than a minute out is *not* corrected: that is too far to fly, and
  your logged QSO times would be wrong by the same amount, so the bar asks you to
  set the machine's clock instead. Turn the check off for fully-offline operation
  (no network calls) — the last measurement then keeps steering until it ages
  out, and the bar says when it has.
![Station Housekeeping: Journey off, Beacon off, IR-HARQ on and Clock check (NTP) on.](../img/manual/settings-station-housekeeping.webp)

*The top of Station Housekeeping in Nexus 1.26.0-beta.7.*

### Quick-reply macros

Comma-separated chip lists for the quick text you fire from each surface:

- **Chat** — chips for Chat.
- **QSO** — chips for sequenced QSOs.
- **Band / CQ** — open broadcasts: the Call CQ launchpad and band feed.

### Working Frequencies

The dial frequency used when a band/mode is selected. These are **overrides** of
the stock WSJT-X working-frequency table — "leave the list empty to use stock
everywhere. An override replaces the stock row for its band + mode."

![The foot of Working Frequencies: the last rows of the read-only table, then Your overrides reading None — the stock table is in effect, with Add override and a grayed Reset to standard.](../img/manual/settings-working-frequencies.webp)

*Working Frequencies in Nexus 1.26.0-beta.7 with no overrides set, which is how it ships.*

- **Standard table (read-only)** — the stock WSJT-X dial frequencies. A row with
  an active override shows your value, highlighted.
- **Your overrides** — rows of band + mode + dial MHz. **Add override** adds a
  row, **Reset to standard** clears them all, **✕** removes one. "MHz is the dial
  (suppressed-carrier) frequency." A duplicate band+mode is flagged inline and
  the last row wins. Each is saved as you leave its box; band switches then use your value.

---

## Phone

Voice operating: the phone mode itself, repeater shift and tone, and the
microphone used to record voice-keyer messages. Anything that changes the on-air
signal lives here, not with the radio.

### Phone (SSB / FM)

**Mode**

- **Phone mode** — SSB (USB/LSB by band) or FM. "FM drives the rig to FM + the
  shift/tone below."
- **Repeater shift** (FM only) — simplex / plus / minus. "Offset is the band
  standard (2 m 600 k, 70 cm 5 M…)."
- **CTCSS (PL) tone** (FM only) — the repeater access tone, off or a standard EIA
  tone. Off also switches off a tone you set by hand at the radio, when Nexus next
  puts it on an FM channel; see [Work FM and repeaters](phone.md#work-fm-and-repeaters).

**Microphone**

- **Voice mic (recording)** — "Mic used when RECORDING a voice-keyer message.
  Default records from the audio input device — but on a digital setup that's the
  rig's RX audio, so you'd record the band, not your voice. Pick your actual mic
  here." If it can't open, recording falls back to the input device — never
  silent.

- **RADEV2: automatic microphone level** — on by default. Nexus raises a quiet voice and holds back a
  loud one before RADEV2 sends it. Off, your voice is sent as loud as the microphone brings it. Short
  peaks are held back either way. It changes nothing in SSB, FM, AM or the voice keyer. See
  [FreeDV](freedv.md).

Mic gain and voice-keyer message recording are in the Phone cockpit, not here.

![Phone settings: a Mode card with Phone mode set to SSB (USB/LSB by band), and a Microphone card with Voice mic (recording) set to Same as audio input (default).](../img/manual/settings-phone.webp)

*Phone settings in Nexus 1.26.0-beta.7. On SSB the repeater shift and CTCSS controls are hidden — they appear when Phone mode is set to FM.*

---

## CW

How CW is sent: the keyer backend and its ports, sidetone pitch, and the F-key
macro profiles. Anything that changes what goes out on the key lives here, not
with the radio.

### CW

**Keyer**

- **Keyer backend** — four ways to send, also switchable live from the CW
  cockpit. **CAT** uses the rig's internal keyer (Hamlib `send_morse`), but older
  rigs (e.g. IC-756PRO III) don't support it. **Serial keyline** toggles DTR/RTS
  into the rig's KEY jack — a clean method that needs only a keying
  cable. **WinKeyer** drives a K1EL. **Soundcard** keys an audio tone through SSB
  — a workaround; set drive so ALC reads zero.
- **Sidetone pitch (Hz)** — 300–1200 Hz. Sets the soundcard keyer tone and the CW
  scope zero-beat marker.
- **Answer at the station's speed** — CW speed match, off by default. A message
  answering a station is sent at the speed the decoder measured for that
  station, held between **Speed match: slowest (WPM)** and **Speed match: fastest (WPM)**
  below it. A CQ, and everything after the answer, goes at your
  own speed. The contest strip has the same switch.
- **Reverse CW (CW-R)** (not shown for the Soundcard keyer) — off by default, and
  while it is off Nexus asks for plain CW on every band, so your radio stays in
  whichever CW its own menu defines. Turn it on and Nexus commands the rig's
  reverse CW (CW-R / CW-L) on every band instead. It changes only the pitch you
  hear on a signal — CW and CW-R transmit identically and the station you work
  cannot tell — so treat it as a personal preference, not a band convention.
  Which sideband it actually selects is up to the radio: on a Yaesu it is CW-L,
  while an Icom follows its own **CW Normal Side** menu item (which ships set to
  LSB), so the same setting lands on opposite sidebands on the two brands. That
  is exactly why Nexus no longer picks for you by band. The Soundcard keyer
  ignores it, because that keyer never puts the rig in CW at all.
- **WinKeyer port** — "For the WinKeyer CW keyer (select it above). 1200 baud."
- **Keyline serial port** (serial keyline only) — the USB-to-serial into your
  keying interface (Buxcomm, US Navigator, a homebrew DTR cable) that plugs into
  the rig's KEY jack. "Must be a SEPARATE port from CAT. Set the rig to CW and
  its key-jack to straight-key / bug."
- **Keying line** (serial keyline only) — DTR (the CW convention) or RTS. "DTR is
  standard (RTS = PTT); flip to RTS if your interface is wired the other way."
- **CW ID after 73** — keys your callsign in CW once the final 73 has fully left
  the air, in Q65, FST4 and MSK144 (stock WSJT-X option, default off). As in
  WSJT-X, FT8 and FT4 send no CW ID, and neither do FT2, TempoFast or TempoDeep.
  It uses the normal CW keying path — PTT + tone — after the over, never on top
  of it.

**Macros (F-key profiles)**

- **CW cockpit F-keys** — named macro profiles (**New** / **Rename** /
  **Delete**, at least one always kept), switchable here or in one click from the
  CW cockpit bar. The grid edits the active profile: a label and a template per
  key. **Customize** starts from the built-in F1–F8 set; **Reset to defaults**
  returns to it.
  Tokens: `{MYCALL}` `{NAME}` `{MYGRID}` `{MYSTATE}` `{RST}`, `!` = the worked
  call, and `{HISNAME}` `{HISSTATE}` = the worked station's QRZ name and state.
  Each key **keeps its role** (F1 CQ, F2 answer, F3 report, F4 sign off, F5 my
  call, F6 his call, F7 ask repeat, F8 query), so the Guided copilot's next-step
  highlight still rolls F1→F2→F3→F4 through customized text.

![The CW tab: the Keyer card with Keyer backend, Sidetone pitch, the speed-match controls, Reverse CW and CW ID after 73, and the Macros (F-key profiles) card.](../img/manual/settings-cw.webp)

*The CW tab in Nexus 1.26.0-beta.7, on the CAT keyer. Which backend and which ports are yours to pick — the four backends are described above.*

---

## RTTY and PSK

The keyboard-to-keyboard modes: RTTY, and PSK with JTTY. What you type is what
goes out.

### RTTY

**Receiving**

- **Start receiving when RTTY opens** — on by default: entering the screen arms
  the decoder, so a signal on the tuned tone pair prints without touching
  anything. Turn it off to arm by hand (the Arm RX button in the decoded-text
  pane) — for instance on a shared rig you monitor from. Either way this arms the
  **receiver** only; transmitting is never armed for you. Stopping the receiver
  yourself is remembered for the rest of the session, so re-entering the section
  does not restart it behind you.

**Sending**

- **Start and end each RTTY over on a new line** — on by default: every over goes
  out with a carriage return and line feed (CR LF) in front of it and after it —
  typed and sent with Enter, from an F-key, or by Auto call — so it arrives on a
  line of its own on the other station's screen, where contest software picks the
  call out more easily. A message that already starts or ends with `{NL}` gets one
  new line there, not two. Turn it off and Nexus adds no new lines of its own:
  a typed line goes out as typed, and an F-key message still ends in its one space. Continuous
  TX is one long transmission rather than a series of overs, so this does not
  touch what you type into it; an F-key pressed while it is up still starts a new
  line.

**Keying**

- **Keying backend** — **AFSK** plays the two-tone waveform through the same TX
  audio path as FT8 (soundcard-clocked, jitter-free; set drive so ALC reads just
  zero). **True FSK** bit-bangs the rig's FSK input over a serial control line
  with the rig in RTTY mode, unlocking its narrow RTTY filters. "Software FSK
  timing is casual/Field-Day grade; AFSK is the timing-cleanest path."
- **AFSK sideband** (AFSK only) — LSB (standard, the default) or USB. On USB,
  Nexus puts the rig in its upper data mode (DATA-U / USB-D / DIGU) and swaps
  the tones itself, so mark stays high on the air and the decoder still copies.
  Leave Reverse off for this. On a FlexRadio run by the
  **Flex native client (Beta)** with PTT by CAT there is a third choice, **The
  radio's RTTY mode (Flex, Beta)**: see
  [RTTY on a FlexRadio](rtty.md#rtty-on-a-flexradio-in-the-radios-own-rtty-mode).
- **FSK serial port** (True FSK only) — the port whose control line feeds the
  rig's FSK input. Empty = the CAT serial port.
- **FSK data line** (True FSK only) — DTR (the common wiring, leaving RTS free
  for PTT) or RTS. "PTT must ride its OWN path — CAT PTT or the separate PTT
  line, never this one; Nexus refuses a send if they collide."

**Signal**

- **Baud rate** — 45.45 (the HF standard), 50 (used in parts of Europe) or 75.
  Drives the TX bit clock and the RX demodulator — true 45.45, never rounded to 45.
- **Shift (Hz)** — 170 (the HF standard), 425 or 850. The TX tone pair and the RX
  demodulator both.
- **Low tone (Hz)** — where the decoder and the AFSK transmitter sit until you
  click the waterfall: this tone and this plus the shift. 2125 gives the standard
  2125/2295; 1275 gives 1275/1445. A waterfall click still moves both for the
  session; changing this setting moves them back onto it. It is the *low* tone
  rather than "mark" because which of the two is mark depends on the sideband and
  Reverse. True FSK keys the rig's own tones, but the decoder still listens here,
  so set it to the tones your rig's RTTY mode puts out.
  It takes 300 to 2700 Hz, which keeps both tones inside the passband at any
  shift; a cleared or out-of-range entry is not taken, and the box keeps the last
  tone you gave it.- **Reverse (swap mark/space)** — swaps mark and space on TX and in the RX
  decoder, to work a station sending upside down. Not for running USB: pick the
  AFSK sideband instead, which keeps the sense right on its own.

**Auto call**

The RTTY cockpit's **Auto call** button sends CQ, listens, and sends CQ again if
nobody comes back, repeating until you stop it. These two set its rhythm, and
both ship carrying what Auto call already did — change them only if you want a
different cycle.

- **Listen before repeating** — seconds of silence before it calls CQ again, and
  the same wait before it asks a station for a repeat. The clock starts when your
  over has finished going out, not when it was queued. 5 to 120 seconds; below 5
  you would key over the answer you just asked for.
- **Repeats before giving up** — how many times it asks again *inside a contact*
  before letting that station go, 1 to 10. It does not limit CQ: an unanswered CQ
  repeats until you stop it, which is what the Stop button and the TX switch are
  for.

![The first column of the RTTY section: Start receiving when RTTY opens on, Macro keys set to 8 keys, the new-line switch on, and the Keying card on the AFSK backend with LSB.](../img/manual/settings-rtty.webp)

*RTTY in Nexus 1.26.0-beta.7, on the AFSK default. The Signal card (baud, shift, tones) and the Auto call card stand beside this column; baud and shift drive both the transmitter and the decoder, so they have to match the station you are copying.*

### PSK

PSK31 receive needs no setup: open the PSK screen, tune a watering hole
(14.070 is the classic), click a warble trace on the waterfall and the text
prints. The click nets the *decoder* — it never moves the rig — and a
slew-limited AFC (never more than ±25 Hz) rides small drift for you.

PSK31, QPSK31 and PSK63 all **transmit as well as receive** in this build. Nothing about
sending lives on this tab, which is why there is only one control here: you type and send
from the [PSK cockpit](psk.md), and its dock carries the macros, the continuous-TX latch
and its own Stop. An over is capped at 500 characters — about two to three
minutes of air time, so a single message can never key past the default TX
watchdog on its own — and every send is refused up front, with a reason, if TX is
not armed, the dial is outside your license privileges, another section owns the
rig, or a tune carrier is up.

- **Start receiving when PSK opens** — on by default: entering the screen arms
  the decoder, so a signal on the band prints without touching anything. Turn
  it off to arm by hand (the Arm RX button in the decoded-text pane) — for
  instance on a shared rig you monitor from. Stopping the receiver yourself is
  remembered for the rest of the session either way. **This arms the receiver only**
  — transmit is never armed for you.

**JTTY**, the WSJT-X keyboard mode, is the Keyboard section's other modem, so its one
setting is here too.

- **Start receiving when JTTY opens** — on by default, as for PSK: entering the JTTY
  screen arms its decoder. Turn it off to arm by hand (the Arm RX button in the All
  decodes pane). Stopping the receiver yourself is remembered for the rest of the
  session. **This arms the receiver only**; JTTY transmits too, and you send from the
  [JTTY screen](jtty.md).

JTTY's F Tol is set on the JTTY screen and kept between sessions, as WSJT-X keeps it.
Its Rx frequency goes back to 1500 Hz each time JTTY is opened from another mode, as
in WSJT-X.

![The PSK section: Start receiving when PSK opens on, Macro keys set to 8 keys, and the JTTY card with Start receiving when JTTY opens on.](../img/manual/settings-psk.webp)

*PSK and JTTY in Nexus 1.26.0-beta.7. Transmitting is done from the PSK and JTTY screens, not from here.*

---

## JS8

Everything JS8 keeps: the speeds it sends and decodes, its frequencies, the
heartbeat and the automatic replies, your station text, the lists, the sounds,
the colors and the JS8Call API.

### JS8

JS8 is the JS8Call-compatible keyboard mode; the [JS8 chapter](js8.md) is the tour. What
lives here is what JS8Call keeps in its own settings and Nexus cannot infer.

**Speed & receiving**

- **Transmit speed** — Slow (30 s periods), Normal (15 s), Fast (10 s), JS8 40 (6 s) or
  JS8 60 (4 s), the names JS8Call 3.0 uses: JS8 40 was called Turbo before 3.0, and JS8 60
  is 3.0's experimental fifth speed. The period the TX clock follows; Normal is what most of
  the band runs. The speed chips in the JS8 header change this same setting.
- **Decode these speeds** — all five on by default, exactly as JS8Call 3.0's multi-decode:
  a Slow station and a JS8 60 station on the same band both print, each activity row
  marked with its speed letter (E/A/B/C/I). Untick a speed to save CPU on a small machine.
  Settings saved before JS8 60 arrived keep the four speeds they had; tick JS8 60 to add it.
- **Callsign aging (minutes)** — off (0) by default, as in JS8Call. Otherwise a station
  not heard for this many minutes drops off the cockpit's Stations list (the one you have
  selected, or one with an unread message for you, stays) and is left out of your
  `HEARING?` replies. Up to 1440, a day.
- **Band activity aging (minutes)** — 2 by default, as in JS8Call. A row of the cockpit's
  Band activity pane whose newest decode is this many minutes old leaves the pane, unless RX
  is on its offset. 0 keeps every row. Up to 1440, a day.

**Frequencies**

- **Return to the last used frequency** — off by default, as in JS8Call. On, opening JS8
  tunes the rig back to the frequency you last used in JS8, instead of the band's JS8
  frequency.
- **JS8 frequencies** — JS8Call 3.0.3's suggested frequencies until you change, add or remove
  one; then the list is your own, each row a dial in MHz and an optional description. The JS8
  band picker shows it, and opening JS8 tunes the first one on the band. **Reset** puts
  JS8Call's list back (asked first); **Export…** saves yours to Downloads as a file and
  **Import…** reads one back (it asks before replacing a list of your own).
- **Change frequency by schedule** — off by default, as in JS8Call. On, Nexus changes the
  rig's frequency **by itself**, with nobody at the radio, at the times in the schedule: a
  notice in the JS8 screen first, then the change 30 seconds later unless you cancel it. Never
  while transmitting or while a message is going out. Each row of the **Schedule (UTC)** is a
  frequency and a window (both ends count; one that ends before it starts runs over midnight;
  where rows overlap, the one starting later wins). Nothing changes back when a row ends: add
  a row for that. Move off a scheduled frequency yourself and that row leaves you there.

**Automatic transmissions**

Every one of these is the *second* of two acts. The first is the session TX latch in the
JS8 header, which is never remembered across launches — so a switch left on here keys
nothing until you enable TX in the cockpit, every session.

- **Heartbeat interval (minutes)** — 0 sends a heartbeat only when you press **HB**.
  Otherwise, while the HB chip is on, one goes out every this-many minutes on a random
  free slot between 500 and 1000 Hz. The HB chip itself is session-only.
- **Answer heartbeats** — off by default, as in JS8Call. On, a heard heartbeat gets your
  signal report (`HEARTBEAT SNR`), one frame per station, and a message you hold for
  that station is offered to it. **Never acknowledge heartbeats from these callsigns**,
  comma-separated and empty by default, leaves those stations unanswered.
- **Heartbeat networking** — off by default, as in JS8Call (its *Enable Heartbeat
  Networking*). On, the cockpit shows the **HB** button and **Answer heartbeats** can answer;
  off, no heartbeat and no acknowledgment goes out. It is the cockpit's **HB NET** switch.
  Updating from a version without it turns it on if **Answer heartbeats** was on or a
  heartbeat interval was set, so the **HB** button stays.
  Heartbeats and acknowledgments go out at Slow, Normal and Fast only, never at Turbo.
- **Allow heartbeats outside 500–1000 Hz** — off by default, as in JS8Call. On, heartbeats
  and acknowledgments go out on your own TX offset instead of a free spot in 500–1000 Hz.
- **Pause heartbeats while a call is in the To box** — on by default, as in JS8Call's
  pause while in a QSO. While the To box holds a call the heartbeat repeat pauses (it starts
  again one interval after you clear the box), no heartbeat is acknowledged, and a repeating
  CQ stops. Switching **HB** on clears the To box.
- **Don't acknowledge stations that heartbeat more often than every 55 minutes** — off by
  default, as in JS8Call 3.0. On, a station heard heartbeating again within 55 minutes of its
  last acknowledged heartbeat is added to **Never acknowledge heartbeats from these callsigns**,
  as JS8Call adds it to its list, and is not acknowledged then or later; the **HB ACK** chip
  names it. Take it off that list to acknowledge it again; turning this off leaves the list as
  it is. A station added while this screen is open is kept when you save it.
- **Do not take part in @ALLCALL** — off by default, as in JS8Call. On, nothing addressed to
  `@ALLCALL` is answered (`QUERY MSGS` included) or marked as addressed to you, and
  `@ALLCALL` leaves the To box's list. Heartbeats and CQs are handled as before.
- **Auto-reply to queries** — on by default, as in JS8Call: `SNR?`, `GRID?`, `INFO?`,
  `STATUS?`, `HEARING?` and `QUERY MSGS` addressed to you are answered, and a `MSG` to you
  or a group you joined, or a `MSG TO:` you hold for another station, gets an `ACK`. On
  `@ALLCALL` only `QUERY MSGS` is answered, when a message waits for that station, at most
  once every 15 minutes. Off, a reply is put in the cockpit's message box for you to send,
  as JS8Call does, and `QUERY MSGS` is not answered.
- **Ask for confirmation before sending automatic replies** — on by default, as in
  JS8Call. Every automatic reply (to a query, an `ACK`, a relay, a heartbeat
  acknowledgment) waits in the cockpit for your **Yes**; **No**, or no answer within 89
  seconds, sends nothing. Off, each goes by itself in the next period.
- **Only auto-reply to these callsigns** / **Never auto-reply to these callsigns** —
  JS8Call's allow and deny lists, comma-separated, empty by default. A station is matched by
  its call as heard or its base call (`K1ABC` covers `K1ABC/P`). Empty, the allow list lets
  everyone in; set, anyone not on it, like anyone on the deny list, is not acted on at all: no
  reply, no relay, its message not filed, nothing held for it.
- **Relay for other stations** — on by default, as in JS8Call: a message routed through
  your callsign is passed along (with Auto-reply off it is put in the message box for you
  to send), and `MSG TO:` messages are held in your inbox until the
  addressee asks for them. This is third-party traffic; whether it is permitted where
  you operate is your call.
- **Idle watchdog (minutes)** — after this long with nothing typed, heartbeats,
  auto-replies and relaying all switch off and the cockpit says so (the JS8Call rule, so
  an unattended station goes quiet). 60 by default; 0 turns it off; anything below 5
  counts as 5. TX enable is left as it was — this is separate from the six-minute
  transmit watchdog in [FT8 and FT4](#ft8-and-ft4), which JS8 also obeys for
  everything but heartbeats.

**Station text**

- **INFO** — what an `INFO?` query gets back: rig, antenna, power, a QTH. Upper-case
  letters, digits and basic punctuation pack tightest.
- **STATUS** — what a `STATUS?` query gets back. Blank sends the JS8Call form: `IDLE`,
  the idle minutes, and the app name.
- **Groups** — the `@GROUP` names you belong to, comma-separated; a message to one of
  them counts as addressed to you. `@ALLCALL` is everyone and is always on. `@APRSIS` and
  `@JS8NET` cannot be joined, as in JS8Call: Settings will not save while either is in
  this field, and says so. The call list's **Add new station or group…** and **Remove this group**
  change this same list.

**Lists and marks**

- **Reset Band activity, the call list and the RX pane at startup** — JS8Call's "Reset the Band
  Activity, Call Activity, and RX history at startup", off by default. On, each time Nexus starts
  the three lists start empty, as **Clear all lists…** leaves them; what is heard after fills them
  again. Your Inbox and the station's own record of who it heard are kept. It takes effect at the
  next start.
- **Hide these callsigns in the RX pane** — JS8Call 3.0's RX block list, comma-separated and
  empty by default. Nothing a listed station sends prints in the RX pane (by its call as heard
  or its base call), and the call list marks it ✕; it is still heard, answered and filed as
  before, and it still shows in Band activity. The call list's **Block this station** adds to
  it.
- **Highlight these words or callsigns** — two lists, primary and secondary color, empty by
  default as in JS8Call. A Band activity row holding one of the words, and the call list row of
  one of the calls, is tinted; a row both lists name takes the primary.
- **End of transmission mark** — ♢ by default, as in JS8Call; up to two characters. It follows
  the last frame of a message in the RX pane and Band activity.
- **Missing frame mark** — …… by default, as in JS8Call. It stands where the next frame of a
  message did not come within one and a half periods.

**Sounds**

A sound for each of: a CQ, a heartbeat, an ACK for you, a message directed to you or your
group, a message filed in your Inbox, a new callsign, a callsign you have worked. All off by
default, as JS8Call's notifications are. Each plays a short tone of its own, or a WAV file you
pick with **Choose…**, as JS8Call plays the file you pick for each; **Reset to built-in** goes
back to the tone, and **Test** plays it. A file that cannot be played (moved, not a WAV file,
larger than 10 MB) plays the tone instead, and Nexus says so once. They sound whichever screen
is showing while JS8 is the mode, as JS8Call's do. The files are this computer's and travel in a
profile; only a file chosen here is ever read. **Play the sounds on** picks the output (the system
default unless you pick one). It is never a device your radio transmits from: a sound there could
key a rig on VOX, so the radio's TX audio devices are shown but cannot be picked, and every sound
is checked as it plays, so one is refused even if a TX audio device is changed to it later.

**Colors and fonts**

- JS8Call's colors and fonts for the **RX pane** (background, received text, transmitted text, and a
  font for each kind of text), **Band activity and the call list** (one set for both, as in JS8Call:
  background, text, selected row, traffic to you, CQ messages, the primary and secondary highlights,
  and a font) and the **compose box** (background, text and a font). Each color starts as the
  theme's and opens a color picker. What you pick is kept for the theme in use (Light or Dark); the
  other theme keeps its own, so a color chosen to read well on one never paints the other. A font
  (a family name, and a size in points) serves both themes; a family this computer lacks falls back
  to the theme's. A sample of each pane shows the result, a line under it says when a text would be
  hard to read on its background (under 4.5:1), and **Reset** gives that pane back to the theme.

**Sending**

- **Hold PTT between frames** — off by default, as in JS8Call: PTT drops after each frame
  of a message and keys again for the next (at Normal the radio is unkeyed for about 1.4
  seconds between two frames). On, the radio stays keyed from the end of one frame to the
  start of the next. It still drops after the message's last frame, never holds from one
  message into the next, and drops at once on Stop TX or TX Off.
- **Allow TX offset changes while sending** — off by default, as in JS8Call: while a
  message is waiting to go or going out, the TX offset stays where it is, and the cockpit
  says why when you try to move it (a list row's **Jump to … Hz** is grayed out). On, the move
  or the jump is taken at once: the frame on the air
  moves too, from where it has got to (a heartbeat on its own spot stays there), and the
  frames still to go are sent at the new offset.
- **TX delay** — 0.2 seconds by default, as in JS8Call (0.1 to 0.5): how long before each
  period a frame keys the radio. The frame's first tone still goes out at the period's start
  delay, so a radio slow to switch to transmit no longer sends it late. Lengthen it for an
  amplifier or a radio whose relay is slow.

**Composing**

The JS8 compose box as JS8Call 3.0.3 keeps it; the [JS8 chapter](js8.md#composing) shows it
at work.

- **CQ message** — what the **CQ** button and the repeating CQ send. JS8Call's default,
  `CQ CQ CQ <MYGRID4>`, is one CQ frame, and so is any of the eight CQ forms the field offers
  (`CQ DX <MYGRID4>` and the rest). Longer text takes more frames. It must start with `CQ` or
  hold your callsign, as in JS8Call: Settings will not save otherwise, and says so. Empty
  sends `CQ CQ CQ` and your square.
- **Reply message** — what **REPLY** sends to the call in the To box; `HW CPY?` by default,
  as in JS8Call.
- **Saved messages** — the dock's **Saved** menu, in this order: add, edit, move up or down,
  delete. `TNX 73 GL` to start with, as in JS8Call; a list you empty stays empty. The
  macros a message may carry are listed under it, and work in the CQ and reply messages,
  INFO and STATUS too: `<MYCALL>`, `<MYGRID4>`, `<MYGRID12>`, `<MYINFO>`, `<MYCQ>`, `<MYHB>`,
  `<MYREPLY>`, `<MYSTATUS>`, `<MYVERSION>`, `<MYIDLE>`, and for the call in the To box once
  it has been heard, `<CALL>`, `<SNR>` and `<TDELTA>`.
- **Send CQ, REPLY, SNR, INFO, STATUS, saved messages and a station's asks at once** — on by
  default, as JS8Call's *Immediately transmit…*. Off, those buttons and a station row's quick
  asks put their message in the compose box, and **Send** sends it. The repeating CQ always
  sends.
- **Show calls and commands as pills in the compose box** — on by default, as in JS8Call 3.0.
- **Suggest cheaper words in the compose box** — on by default, as in JS8Call. A word the JS8
  dictionary sends in pieces is underlined; right-click it for words that take less airtime.

**Spotting and APRS-IS**

Spotting itself follows the **PSK Reporter** switch in
[Spots and alerts](#where-spots-come-from-and-who-hears-you), as JS8Call's SPOT button carries PSK Reporter
and JS8NET together: while it is on, the stations you hear on JS8 go to PSK Reporter and to
JS8NET, and commands sent to a `@group` go to JS8NET. The [JS8 chapter](js8.md) has the details.

- **Spot @APRSIS messages to APRS-IS** — off by default (JS8Call ships it on). A station heard
  sending `@APRSIS GRID` is put on the APRS map at that locator, and the text after
  `@APRSIS CMD` goes to APRS-IS as a raw packet, under your callsign; Nexus logs in to APRS-IS
  with the passcode worked out from it, as the iGate does.
- **Relay APRS-IS messages to heard stations** — off by default. **It transmits with nobody at the radio:**
  an APRS message for a station heard on JS8 is keyed to it as `@APRSIS MSG TO:`,
  only while TX is on and through every transmit guard, and never to a station on the
  never-spot list. Needs the switch above.
- **Never spot these callsigns** — comma-separated, empty by default, as in JS8Call. A station
  on it, as heard or by its base call, is spotted to no network.

**JS8Call API**

For programs written for JS8Call (loggers, maps, message tools) on this computer; the
[JS8 chapter](js8.md#programs-written-for-js8call) says what they get. Read-only: they cannot
send, tune or change a setting. Both listen on 127.0.0.1 only, and none of these settings can be
seen or changed from the Remote page.

- **TCP API** — off by default, as in JS8Call. Programs connect to 127.0.0.1 on **TCP port**
  (JS8Call's 2442), one at a time.
- **UDP API** — off by default, as in JS8Call. Nexus sends to a program listening on 127.0.0.1
  at **UDP port** (JS8Call's 2242) and answers it there.
- **Accept TCP requests** / **Accept UDP requests** — off by default, as in JS8Call. Off, a
  program on that side gets what Nexus hears and sends, and its requests get no answer. On, Nexus
  answers its requests to read; a request to send, tune or change a setting is never answered.

---

## SSTV

Slow-scan TV: what it receives and decodes automatically, and how it sends a
picture, including the callsign ID after it.

### SSTV

![SSTV: a Receiving card with three switches, and a Transmitting card with Transmit mode on Automatic, an empty RF power box and Send my callsign after each picture off.](../img/manual/settings-sstv.webp)

*SSTV in Nexus 1.26.0-beta.7. A blank RF power means Nexus leaves your power alone — an SSTV over is up to 290 seconds of continuous key-down, so most operators run it well below their SSB drive.*

**Receiving**

- **Start receiving when SSTV opens** — on by default. The SSTV screen starts the
  decoder as soon as you open it, so a picture on the band decodes without your
  arming anything. Turn it off to arm by hand (the Arm button in the SSTV header)
  — worth doing if you keep SSTV open as a monitor on a shared rig. Stopping the
  receiver yourself is already remembered for the rest of the session.
- **Tune to the band's SSTV frequency when SSTV opens** — off by default. On,
  opening the SSTV screen tunes the radio to the SSTV calling frequency of the
  band you are on, or to 14.230 on 20m from an HF band that has none. The dial
  stays where it is when it is already on an SSTV frequency, while you transmit,
  and on a VHF or UHF band that has none. Off, the screen leaves the dial alone,
  and the band picker in its header tunes to any SSTV frequency.
- **ISS SSTV auto-arm** — off by default. Tunes 145.800 FM and arms the decoder
  when the ISS is overhead while the SSTV or Satellites screen is open, and
  restores your dial at LOS. On any other screen it only tells you the ISS is up,
  and leaves your radio alone. If your radio cannot receive 145.800 MHz, it tells
  you once per session and does nothing else. A pass arm is an explicit act, so
  this works whether or not the switch above is on.

**Transmitting**

- **Transmit mode** — the mode the SSTV screen starts on; you can still change it
  there for one picture. **Automatic** follows the band: HF gets Scottie 1 (the
  NA calling-frequency convention — Martin 1 is the EU one), 2 m gets PD-120,
  which is what ARISS transmits. Pick one of the 15 modes to always start there.
- **RF power** — the RF power the SSTV screen starts on, and the power an
  image is sent at. Leave it blank and Nexus never touches your power. SSTV is up
  to 290 seconds of continuous key-down at full duty, so most operators run it
  well below their SSB power. Your Phone power cap still applies on top of this.
- **Send my callsign after each picture** — off by default. Adds the FSK
  callsign burst that other SSTV software reads and shows under the received
  picture, the same one Nexus shows you under a picture you receive. It adds
  about 1.2 seconds of key-down to every transmission (the hint's figure, for a
  six-character callsign).

Your callsign is burned into the top-left of every picture you transmit and there
is no switch for it: an SSTV over is one long carrier of picture-only audio, so
the picture is the identification (§97.119(b)(4)). Send is refused until you have
set a callsign in [You](#you). If a picture already shows your call — a
pre-made QSO card — tick "My picture already shows my callsign" in the SSTV
screen; that one is per-picture on purpose and resets with every new image.

---

## APRS

APRS over the air through your radio, and the APRS-IS internet feed.

### APRS

**Over the air**

These are the RF side, and none of them needs the internet feed below — most
stations run APRS on the radio alone.

![APRS Over the air: Channel (RF) on Automatic — 144.390 from your grid, Beacon symbol Car, Beacon comment Nexus APRS and Digipeater path WIDE1-1, WIDE2-1.](../img/manual/settings-aprs-rf.webp)

*The RF side of APRS in Nexus 1.26.0-beta.7. Beacon SSID comes after these. The channel is regional — Automatic picks it from your grid.*

- **Channel (RF)** — the 2 m FM channel APRS runs on, which is regional.
  **Automatic** follows your grid square, so moving to another region lands you
  on the right channel with nothing to configure, and the number it picked is
  shown in the menu itself. The boundaries between regions are approximate; pick
  a channel to pin it for good. Picking one from the APRS screen's header pins it
  too — the two surfaces write the same setting.
- **Beacon symbol** — the icon other stations see on the map for your beacon.
  Car, House, Person, Bicycle, Jeep, Motorcycle, Truck and Dot come from the
  primary symbol table; **Digipeater** and **iGate** come from the alternate one
  and are what a fixed station running as infrastructure should show.
- **Beacon comment** — free text carried with your position: a name, a net, a
  URL. This goes on the air, and APRS caps it at 43 characters.
- **Digipeater path** — which digipeaters may repeat your beacon.
  `WIDE1-1, WIDE2-1` is the near-universal default: one hop through a local
  fill-in digi, then one wide hop. Leave it empty to transmit direct, with no
  digipeaters at all.
- **Beacon SSID** — the suffix on your callsign in every APRS frame you send,
  which is how other operators tell your mobile from your home station (-9
  mobile, -10 iGate, -7 handheld, -13 weather). **From my callsign** uses
  whatever your callsign already spells out, so if you have set it to
  `Q0ABC-9` on the You tab, that is what goes out.

**APRS-IS (internet feed)**

![APRS-IS (internet feed): the APRS-IS feed switch off, Server rotate.aprs2.net, Port 14580 and Radius 150 km.](../img/manual/settings-aprs-internet.webp)

*The internet feed in Nexus 1.26.0-beta.7, switched off. Watched calls, Weather stations, Objects & items, Messages and the iGate come after these. This side uses no radio and never transmits — the iGate is the one control that puts RF you heard onto the internet.*

- **APRS-IS feed** — "Plot stations the internet reports alongside the ones your
  own antenna hears — each one tagged so you can always tell which is which. Runs
  whether or not the APRS decoder is armed: it uses no radio and never
  transmits." If internet stations appear while your receiver stays silent, the
  fault is in the RF chain.
- **Server** — "Your regional Tier 2 rotate is best — noam / soam / euro / asia /
  aunz .aprs2.net. `rotate.aprs2.net` works anywhere."
- **Port** — "14580 is the filtered port clients and iGates should use. The
  full-feed ports would send you the entire planet."
- **Radius (km)** — how far around your grid to subscribe. "APRS is a local mode;
  150 km is a generous 2 m-plus-digipeater horizon. 0 = no distance limit
  (busy)."
- **Watched calls** — comma separated. "These come through from anywhere on
  earth, however far outside your radius they are — the club tracker on a road
  trip, a friend chasing a summit."
- **Weather stations** — include weather reports in the feed.
- **Objects & items** — repeaters, NWS alerts and event markers other stations
  have placed on the map.
- **Messages** — show APRS text messages from the feed. **Display only — replying to an internet message is not wired up.**
- **Keep stations for (min)** — how long a station stays on the map after its
  last packet; they start to fade at a third of this. An hour by default, because
  fixed stations often beacon only every ten to thirty minutes and a shorter
  window makes the slow ones blink off between their own beacons. 0 keeps every
  station forever (the 2000-station ceiling still applies).
- **Receive-only iGate** — contribute packets **your own antenna hears** to
  APRS-IS, so stations in your area reach the global map through you. It
  publishes under your callsign, so it is a separate choice from watching the
  feed, and it needs the APRS decoder running to have anything to send. **Nexus never sends the other way**:
  gating the internet back onto the air means
  transmitting unattended.

---

## Weak signal

The modes for weak and unusual paths, and the beacons: JT65, MSK144, WSPR and
FST4W, FST4 and Q65, each in its own box under one heading.

### Weak-signal and beacons

The modes most stations never need, under one heading: JT65, MSK144, the WSPR and
FST4W beacons, FST4 and Q65. Each keeps its own box inside it. For a station new
to the hobby or new to digital this heading starts folded, like the other sections
a first contact does not need; **Show all**, a search, or a link to one of the five
opens it.

#### JT65 — classic EME

- **Submode (tone spacing)** — A (HF standard, narrowest), B (2× spacing), or C
  (4× spacing, most Doppler-tolerant). "JT65 always uses a 60 s T/R period, so
  spacing is the only choice. A is what you want on HF; EME operators move up to
  B or C as Doppler spread on the higher bands smears the tones. Both stations
  must use the same submode."
- **VHF and submode features (JT65 and Q65)** — off by default. For moonbounce, as in WSJT-X. On,
  JT65 looks for one weak station within **F Tol** of your Rx marker, shows **OOO** after a message
  sent with the report and reads the short messages **RO**, **RRR** and **73**; Q65 looks within its
  F Tol; and **Submode**, **F Tol** and **Sync** appear under **More** on the FT screen. Off, JT65
  decodes every station in the passband, which is what you want on HF. It changes what you receive;
  the short messages are answered with ordinary ones.
- **Decode after EME delay (JT65 and Q65)** — off by default. For moonbounce, as in WSJT-X, where an echo
  comes about 2.5 s late. On, Q65 finds a station up to 5.5 s late (4 s at the 15 s period) instead of
  about 1 s, which is too little for an echo. JT65 is decoded 1.4 s and Q65-30 1.2 s later,
  once the echo is in, which leaves a slow computer less time before your next over. An over that is
  ready still goes out on time; one you change while a decode runs waits for it to end.

For the Moon's place and Doppler shift, see the EME board in [Operate — FT8/FT4 digital](operate-digital.md).

JT65 transmits and receives. Its messages are the older 22-character format, not
the 37-character one FT8 and friends use — nothing downstream cares, decodes are
just shorter.

#### MSK144 — meteor scatter

- **T/R period** — 5 s (fast turnaround, big showers), 10 s, 15 s (the 6 m
  standard), or 30 s (sparse pings, more to stack). Both stations must match.

MSK144 transmits for nearly the whole period, sending the same 72 ms frame
hundreds of times — that is how meteor scatter works, and a contact can take many
minutes of apparent silence. The audio frequency is fixed at a 1500 Hz center and
the signal is 1 kHz wide, so **there is nowhere to tune it**. Shorthand (MSK40)
messages are off, matching WSJT-X's default.

#### Beacons — WSPR & FST4W

A separate surface from the QSO modes: there is no exchange, only a schedule. Off
by default — beaconing keys the radio unattended, so it is always an explicit
choice.

- **Transmit %** — "Fraction of intervals to transmit on. 0 = listen only. A
  beacon that transmits every interval hears nothing, so a minority is the
  convention — 20–30% is typical." Below 40% Nexus also avoids back-to-back
  transmissions while still hitting the rate you asked for.
- **Transmit power (dBm)** — **required, and it has to be real.** "WSPR reports
  are published to a public propagation database that other operators draw
  conclusions from, so a wrong figure corrupts their data as well as yours. The
  beacon stays silent until this is set. 23 = 200 mW, 30 = 1 W, 37 = 5 W,
  43 = 20 W."
- **FST4W Round Robin slot** — "0 = use the transmit-% schedule. Otherwise your
  slot in a coordinated rotation: stations agreeing on the same slot count and
  each taking a different slot never transmit at the same time, because the
  assignment is fixed by UTC."
- **Round Robin slots** — how many stations are in the rotation. Ignored when the
  slot is 0.

Beacons transmit your callsign, grid and power, so Call CQ and S&P are inactive
on these tiers. Transmit still has to be armed as usual: **the schedule never keys a radio whose transmit you have not enabled.**

![Beacons — WSPR & FST4W: Transmit % 0, Transmit power (dBm) 0, FST4W Round Robin slot 0 and Round Robin slots 0.](../img/manual/settings-beacons.webp)

*Beacons in Nexus 1.26.0-beta.7, at their defaults — Transmit % 0 is listen-only, and Transmit power 0 keeps the beacon silent until you enter your real power.*

#### FST4 (QSO) / FST4W (beacon)

- **T/R period** — 15 / 30 / 60 / 120 / 300 / 900 / 1800 s, shared by both tiers.
  "Longer periods hear weaker signals at fewer exchanges per hour. FST4W beacons
  run at 120/300/900/1800 s; FST4 QSO work is usually 15–60 s."

**FST4** is the QSO mode, **FST4W** the WSPR-like beacon mode — pick which on the
tier selector. Both transmit; the difference is that only FST4 has an exchange to
sequence, so FST4W keys on the schedule set under **Beacons** above. FST4W hashed
callsigns show as `<...>`: the lookup table upstream fills from a file this build
does not carry.

#### Q65 — EME / VHF+ scatter

- **T/R period** — 15 s (troposcatter), 30 s (6 m meteor / ionoscatter), 60 s
  (EME, most common), 120 s (deep EME), 300 s (deepest, microwave EME). Changing
  it changes the decode frame length, so it takes effect on the next slot.
- **Submode (tone spacing)** — A through E. "Wider spacing survives more Doppler
  spread and frequency drift but costs sensitivity. Move up the letters as the
  path degrades — EME on the higher bands usually needs B or C."

Q65 transmits and receives, and **both stations must match**: a correspondent on
a different period or submode will not decode you.

![Q65 — EME / VHF+ scatter: T/R period set to 60 s — EME (most common) and Submode set to A — narrowest, most sensitive.](../img/manual/settings-q65.webp)

*Q65 in Nexus 1.26.0-beta.7. Both boxes have to match the station you are working.*

---

## Satellites

Working satellites: how Nexus corrects the downlink and uplink for Doppler during a
pass, and where the orbital elements it tracks with come from. These were on the
Radio tab before.

### Satellite Doppler

Corrects both legs of a pass — the downlink you listen on and the uplink you
transmit on. Nexus tunes only while auto-track is following a pass and you have
picked a transponder in the Satellites section.

![Satellite Doppler: Doppler correction ticked, VFO mapping reading Not set — downlink only, Minimum shift 20 Hz, Update interval 1000 ms and Pass alert sounds ticked.](../img/manual/settings-satellite-doppler.webp)

*Satellite Doppler in Nexus 1.26.0-beta.7, before a VFO mapping is chosen. The mapping has to match your own wiring — a wrong one transmits on your own downlink.*

- **Doppler correction** — on by default. "Retunes the radio through a pass so
  you stay on the station you are working." Clearing it stops both legs.
- **VFO mapping** — which VFO carries your uplink; match it to how your radio is
  wired. **A wrong mapping transmits on your own downlink** — into the
  satellite's output passband, on top of everyone else working the bird. Picking
  one applies immediately and confirms it for the radio you are *operating*; a
  second radio gets its own confirmation on the pass rail. The control is
  disabled while you are editing a non-active radio, and says why.
- **Minimum shift (Hz)** — corrections smaller than this aren't sent. "20 Hz is
  inaudible on SSB and keeps the CAT link quiet. 0 sends every update."
- **Update interval (ms)** — shortest gap between corrections. "1000 ms is what a
  low-orbit pass needs. Shorter fights your own tuning knob and saturates a
  serial CAT link."
- **Pass alert sounds** — a rising tone at AOS and a falling one at LOS,
  alongside the popup. On by default; clearing it silences only the tones, never
  the popups.

### Orbital elements

Keplerian elements (TLEs) for the amateur satellites — pass times, pointing and
Doppler all come from them. Refreshed every 6 h from hamradiotools.io: the bird
list from the SatNOGS database (CC BY-SA 4.0), the elements from CelesTrak and
SatNOGS.

- **Update now** — fetch immediately.
- **Import from file** — a Celestrak TLE, AMSAT keps, or a new launch's SupGP
  set; the offline-shack escape hatch. Imports persist across refreshes and the
  newest epoch per satellite wins.

The status line always shows the bird count, the band coverage, the fetch date
and the source. A failed refresh adds a plain-language "Last refresh" line.

![Orbital elements: Update now and Import from file buttons beside a status line giving the number of birds, how many are aging, the fetch date and the source.](../img/manual/settings-orbital-elements.webp)

*Orbital elements in Nexus 1.26.0-beta.7; the figures are an example. The status line is the thing to read — it says how fresh the elements actually are.*

---

## Contests

The contest you are in, what you send and claim, and the log a club shares.

### Event

The first thing on this tab, because the contest decides everything under it: the
exchange you pass, what counts as a duplicate, how the log is scored, and what goes in
the Cabrillo headers. The switch that starts it is here with it. This section was
headed **Contest**; the rules data every contest reads has its own section,
[Contest list and rules updates](#contest-list-and-rules-updates), at the foot of the tab.

- **Event** — a switch with three choices: **Contest**, **ARRL Field Day** and
  **Winter Field Day**. The two Field Days have their own setup, so each is one press here
  and its dates stand under the switch. **Contest** is every other contest, chosen from
  the list under it. Pressing **Contest** while a Field Day is the event opens that list
  and changes nothing until you pick a contest from it: until then the Field Day stays the
  event, and the card says so.
- **Contest** — shown while the Event is **Contest**. The box shows the picked contest
  and its dates; press it for the list, with a search box on top (it searches names:
  "rtty", "qso party", "cq ww"). Contests running now or this week come first, then the
  rest, then the ones you built yourself, and **Build or import your own…** is at the
  foot. A pick closes the list; so does Esc, a click outside it, or scrolling the tab.
  On the list are ARRL November Sweepstakes (CW or
  Phone), the ARRL January, June and September VHF contests, CQ World-Wide DX (CW or
  SSB), the CQ World-Wide RTTY DX Contest, CQ WPX (CW or SSB), and the California,
  Illinois, New York, Ohio, Tennessee and Texas QSO Parties, among others. **Contest mode**,
  beside it, starts and stops the event picked here.
- **While a contest is running, the Event and the Contest box are locked**, and a line says
  which contest runs. Nothing you change here switches a running contest. To change it, **Stop
  contest…** first, or use **Switch contest…**, which opens the contest setup; there you
  pick the new contest and tick that the running one ends when the new one starts. The
  running contest ends, the new one starts in Search-and-Pounce without calling CQ, each
  keeps its own contacts, and the Contest screen says "Now running …". (Before this, saving
  a different pick switched contests at once.)
- The cards under this one follow the Event: [Field Day](#field-day) for the two Field
  Days, [Your station data](#your-station-data) for a contest. The one not shown keeps
  its values, and a search or a link to it still draws it, with a line saying which event
  uses it.
- **Your role** — read-only, and derived rather than chosen. A role is decided by where
  you are: in a QSO party the in-state and out-of-state stations send different things,
  and crossing the line changes which one you are. It reads in words: in-state,
  out-of-state, W/VE or DX, and the same word sits beside **Sending** on the contest log
  strip. Both Field Day events work the same way for everyone, so there is no role to
  show yet.
- **Contest mode** — says Off, or On and the contest the station is running now (even one
  started on the Contest screen after Settings opened), with one button beside it.
  **Start contest…** opens the contest setup: pick the contest (this week's first, in UTC),
  fill in what it sends (filled in from these fields, with the reason it cannot start yet
  shown as you type), declare the entry lines its Cabrillo log writes, check the radio and
  mode (a mode the contest does not allow is a warning with a way to CW or Phone, never a
  refusal), then **Start**: one save with the mode on, after which the setup checks that the
  station really entered the contest and shows "Illinois QSO Party is on · S&P". It saves only
  the answers the setup showed for that contest; other unsaved edits on these tabs stay
  unsaved. If the station did not enter, it says why and puts back everything it saved (the
  answers, the mode, and a contest it ended, which runs again), so Contest mode can no longer
  be on with nothing running. Start never calls CQ. For ARRL Field Day the setup asks
  your power once (QRP, LOW or HIGH, with ×5, ×2 or ×1 beside it, and whether you run on
  battery or other natural power for ×5) and sets both Power category and the power
  multiplier from it. With a call that ends in `/P`, `/R`, `/M` or `/QRP`, the setup says to
  sign without it in Field Day and RTTY Roundup messages on FT8 and FT4 if your license allows
  it, because many stations cannot answer such a call there. **Stop contest…** opens the
  end-of-contest checklist. Both take effect
  at once. The mode stays on across restarts until you stop it. It
  was called Field Day mode; the setting is the same one. The same switch is at the top of
  the **Contest** screen (the tent in the left bar), beside **Set up a contest…** (or
  **Change setup…** while one runs; there a new county, state, class or section goes out
  through I moved where the contest allows it, and the other fields you send are shown as
  read when the contest starts). It is not among the [Features](#features).

### Field Day

Shown while the [Event](#event) is ARRL Field Day or Winter Field Day, right under
it: their own exchange, and ARRL Field Day's power multiplier. With a contest as
the Event it is not shown; a search or a link to it still draws it, with a line
saying it is used for the two Field Days.

- **FD Class** / **WFD Category** (the label follows the contest) — "Number of
  transmitters + class letter: A=club/group portable, B=1–2 person portable,
  C=mobile, D=home (mains power), E=home (emergency power), F=EOC. E.g. 3A."
  For WFD the box is **WFD Class and Category**: "The number of transmitters (your
  class), then your category letter: H=Home, I=Indoor, O=Outdoor, M=Mobile."
- **ARRL Section** — "Your ARRL / RAC section (e.g. WI, ENY, ONN). Start typing
  the code or a state name and pick from the list." Every entry is validated
  against the full ARRL/RAC list and an unknown one is flagged inline, so it
  never silently reaches the Cabrillo log.
  *If ARRL has retired the section you had saved, the flag says so and names what
  replaced it. Two of them are renames and Nexus applies them for you on upgrade:
  `GTA` becomes `GH` (Golden Horseshoe) and `NT` becomes `TER` (Territories).
  The third cannot be: the Maritime section (`MAR`) was split into New Brunswick
  (`NB`), Nova Scotia (`NS`) and Prince Edward Island (`PE`), and only you know
  which one you operate from — so Nexus keeps your old value, asks, and won't
  start Field Day until you've picked, rather than sending a section you never
  chose for a whole contest.*
- **Power multiplier**, shown for ARRL Field Day only — ×5 (QRP/battery, ≤5 W on
  natural power), ×2 (≤100 W), ×1 (>100 W). "Multiplies your QSO points. Choose
  before the event." No other contest's score has one; Winter Field Day scores by
  its objectives. It is a score, not a declaration: the power your log declares is
  **Power category**, under [Your entry](#your-entry).

Class and Section **start empty on purpose** and the station won't enter Field
Day until both are set — a banner says so while the mode is on and they're blank.
See [Contesting & POTA/SOTA](contesting-pota.md).

### Your station data

What your station sends when a contest asks for it. Fill in the ones your contest
uses and leave the rest alone — nothing here is guessed, because an exchange that
goes on the air has to be one you typed.

Shown while the [Event](#event) is **Contest**, right under it. The boxes the picked
contest uses come first, under **Used in** and its name, and the rest follow under
**Not used in**; nothing is hidden, and every box keeps its value. On a Field Day the
card is not shown (Field Day sends your class and section); a search or a link to it
still draws it, with a line saying it is for contests.

- **County** — your county, abbreviated the way the QSO party abbreviates it
  (Franklin is `FRAN`, Bee is `BEE`). Only in-state entries send this. Use the
  sponsor's own list: the abbreviations are irregular, and a code you worked out
  from the county name will often be the wrong one.
- **State or province** — your state, province or territory, two letters. This is
  **not** your ARRL section. Western New York is `WNY` as a section and `NY` as a
  state, and a QSO party wants the state; [Field Day](#field-day) is where the
  section lives, for the two Field Day events. Nor is it the You tab's
  [State](#operator--radio), the QTH your everyday CW and RTTY macros send: put here
  where your station is for this contest, which for a portable or mobile entry is
  not home. CQ WW RTTY uses its sponsor's own Canadian codes, and some differ
  from the usual ones: `NF` (VO1) and `LB` (VO2) rather than `NL`, `NWT` rather
  than `NT`, and `PEI` rather than `PE`. Typing `NT` or `PE` is read as `NWT` or
  `PEI`; `NL` is not, because it is two call areas, so pick `NF` or `LB`. With a
  code the contest does not list, or none, you enter as a DX station and send no
  QTH. If your callsign is in the US or Canada, Nexus warns you about that here,
  on the contest log strip and when the contest starts, and suggests the code a
  section means (`EMA` is `MA`). It never stops you: operating from outside the US
  and Canada really is DX.
- **Check** — the last two digits of the year you were first licensed. Sweepstakes
  asks for it, and you send the same two digits all contest.
- **CQ zone** — 1 to 40, for CQ WW. Leave it at 0 if you do not know it yet.
- **ITU zone** — 1 to 90, for IARU. Leave it at 0 if you do not know it yet.
- **ARRL Section** — shown here only for a contest that is not a Field Day and uses
  your section: Sweepstakes sends it, and the ARRL RTTY Roundup and the ARRL VHF
  contests head their log with it. It is the same box, with the same check against
  the section list, as the one under [Field Day](#field-day); a section typed in
  either place is the one both use.
- **Power sent** — the power you send *as part of the exchange*, in the sponsor's
  own words (`KW`, `500`, `5`), on the air exactly as you type it. Shown only for a
  contest whose exchange carries your power, and none of the contests on the list
  does, so you will not see it today; a value saved before is kept. The power your
  log declares is **Power category**, under [Your entry](#your-entry).
- **Show the RST sent box** — the last row of this card (it was in the first card).
  The setting and what it does are unchanged.

If a contest needs something your station has not filled in, Nexus refuses the
contest's rules rather than sending a blank — you find out while setting up, not at
1400 on contest Saturday.

### Your entry

What your Cabrillo log declares about the entry, and the switch that keeps the
"unassisted" in it true.

- **Entry category** — what your Cabrillo log declares about the station:
  `SINGLE-OP`, `MULTI-OP` or `CHECKLOG`. It is a claim, so you make it rather than
  Nexus guessing: pick `CHECKLOG` when you are sending the log to help the sponsor
  check other people's rather than to be scored yourself. New sessions read this;
  a session already running keeps the declaration it started with.
- **Power category**, **Spotting assistance** and **Station type** — the rest of
  what your Cabrillo log declares about the entry. Sweepstakes sends these on the
  air as its precedence letter, and every CQ log (CQ WW, CQ WPX, CQ WW RTTY)
  carries the power category and the assistance as its CATEGORY-POWER and
  CATEGORY-ASSISTED lines. A contest reads them when Contest mode turns on, so set
  them before it starts. Winter Field Day takes only `QRP` or `LOW` (its limit is
  100 W PEP), and says so beside the picker: HIGH writes no CATEGORY-POWER line there.
  This is the one power your log declares: **Power sent** is what an exchange carries,
  and Field Day's power multiplier is its score.
- **Unassisted entry** — "Turns off the CW decoder (AI and classic), DX cluster / RBN spots, the
  PSK Reporter needs feed, Super Check Partial and call history together, and records the change with a timestamp.
  **Takes effect at once**", because an operator
  flips it as an event starts. "Your own settings for each of those are left
  alone and come back when you switch this off." Picking `NON-ASSISTED` under
  **Spotting assistance** does not turn it on: while the switch is off, a line
  beside that picker says so, with a button that does.
- **Assistance record** — the timestamped journal: a row per flip and a row each
  time Nexus starts, with which sources were active. Kept in `assistance_journal.json` beside your settings, so
  it survives restarts. Newest first.
- **Email for contest logs** — goes on the EMAIL line of the Cabrillo log you
  export for a contest whose log has one (the CQ contests), so the sponsor can reach you
  about your entry. The NAME line is your operator name from
  [Settings ▸ You](#you). Leave this blank and the EMAIL line is left out. It is
  not your ClubLog account email, and Remote never sees it.
- **Entry class.** Shown only for a contest whose rules list the sponsor's own
  entry classes: the Illinois QSO Party's eight, from its 2026 rules. It goes on
  the ENTRY-CLASS line of the Cabrillo log. A club running more than one
  transmitter at once in the Illinois QSO Party enters `UNLIMITED`. For a QRP
  entry, set **Power category** to QRP too, which writes `QRP-COMPETITION: YES`.
- **Club.** Your contest club, for the CLUB line of the Cabrillo log when the
  contest's rules have one (the CQ contests, the Illinois QSO Party). Spell out the
  club's full name, as CQ asks. Leave it blank to leave the line out.
- **Other operators.** The OPERATORS line lists everyone who was set as
  **Operator at the key** when they logged a contact. Type anyone else here, as
  callsigns separated by spaces or commas. All three are read when you export the
  log, so you can fill them in after the contest.
- **Band category.** Shown for a contest whose sponsor lists the bands an entry is
  entered on: `ALL` or one of `160M`, `80M`, `40M`, `20M`, `15M` and `10M` in CQ WW
  and CQ WPX, and the same without `160M` in CQ WW RTTY. It goes on the
  CATEGORY-BAND line. Pick the one band of a single-band entry: you still log every
  contact, other bands included, and the sponsor scores only that band. A
  multi-operator entry in the CQ contests is `ALL`. Unset, CQ WW and CQ WPX write no
  CATEGORY-BAND line, and CQ WW RTTY writes the band its log holds (`ALL` for more
  than one), as it always did.
- **Multi-operator class.** Shown for a `MULTI-OP` entry in a contest whose
  sponsor scores multi-operator classes, with that sponsor's own: `ONE`, `TWO` or
  `UNLIMITED` in the CQ contests (Multi-One or Multi-Single, Multi-Two,
  Multi-Multi), `ONE` in Sweepstakes, `ONE`, `LIMITED` or `UNLIMITED` in the ARRL
  VHF contests, `ONE` or `UNLIMITED` in the New York QSO Party. It goes on the
  CATEGORY-TRANSMITTER line, with the OPERATORS line these sponsors require of a
  multi-operator entry. Nexus marks every contact as transmitter 0, so add the
  second transmitter's contacts to a Multi-Two log before you send it.
- **Overlay.** Shown for a contest that scores overlay categories, with its own:
  CQ WW's Classic, Rookie and Youth (CQ WPX adds TB-WIRES, CQ WW RTTY has Classic
  and Rookie) and the New York QSO Party's Rookie, Youth12, Youth17 and YL. It goes
  on the CATEGORY-OVERLAY line.
- **Mailing address**, then its city, state or province, postal code and country.
  Shown for a contest whose Cabrillo template has ADDRESS lines (the CQ contests,
  Sweepstakes, the ARRL VHF contests and the New York, Illinois and Tennessee QSO
  Parties), so the sponsor can mail a certificate or plaque. A part the template has
  no line for goes on one more ADDRESS line, the way its own template writes it.
  Remote never sees it.
- **Soapbox.** Your comments, for the SOAPBOX lines of a contest whose template has
  them (the CQ contests, the ARRL VHF contests and the Illinois and California QSO
  Parties); a long line is wrapped to fit. The California QSO Party asks for its
  award lines here (YL, YOUTH, MOBILE, NEW CONTESTER…).

  All five are read when you export the log, and none is written until you set
  it: a log you declare none of them for exports the file it always did.

  When a CQ contest's Cabrillo file would leave out a line its sponsor requires
  (the power, the assistance, the band, and for a multi-operator entry its class and
  operators), the Contest screen names each one before you export, with a button to
  this section. Nothing is ever filled in for you.

![Unassisted entry, switched off, and under it an ASSISTED badge naming the sources that are supplying callsigns.](../img/manual/settings-contest-category.webp)

*The Unassisted entry switch in Nexus 1.26.0-beta.7, inside Your entry. The badge states what you are entitled to claim right now.*

### Super Check Partial and call history

- **Super Check Partial** — on by default. As you type a call in the contest strip,
  the line under the boxes lists the calls in the list that contain what you have
  typed, from the third character. Calls already in this contest's log come first;
  from the fourth character, calls one character different follow, underlined. A
  click puts a call in the Call box. Nothing is put there on its own, and a call
  that is not in the list is not an error: new calls exist, and the list covers
  two years.
- **What is downloaded, from where and when** — the list is `MASTER.SCP`, about
  360 KB of callsigns, from supercheckpartial.com, which W9KKN maintains. Nexus
  downloads it the first time a contest starts with this switch on, finds it
  through the site's own file listing, and keeps it in a `contest-lists` folder
  beside your logbook. It is never shipped with Nexus. Nothing is downloaded while
  the switch is off or while Unassisted mode is on.
- **Check for a newer list once a day** — on by default. While a contest runs,
  Nexus asks the site at most once a day whether the list has changed (it sends
  back the version it holds, so an unchanged list is not downloaded again) and
  downloads it only if it has. Turn it off to keep the list you have; **Update now**
  checks straight away either way. A download that is not a whole list
  never replaces the one you have. The line under the switch shows the call count
  and when the list was downloaded, and why the last check failed if it did. At a
  field site without internet, the last list keeps working.
- **Fill the exchange from call history** — on. With a file imported, typing a call
  that is in it fills the exchange boxes Nexus can check: a county, state, section
  or zone the contest accepts. A filled box says **history** in its caption, and
  typing over it makes it yours. What you have typed is never replaced, and a value
  the contest would refuse is never filled, so a report, a serial number, a Field
  Day class or a Sweepstakes check never comes from the file. A mobile or rover
  (a call ending /M or /R) is never filled.
- **Call history** — **Import a file…** reads an N1MM-format call-history file (a
  `!!Order!!` line names its columns; comma or semicolon; `#` lines are comments)
  for the contest picked at the top of this tab. It is used for that contest only
  and stays on this computer: it never goes to the club network or to Remote.
  **Clear** forgets it.

Unassisted mode turns both off, as it does the cluster and the CW decoder, and
the assistance record lists them.

### Enter Sends Message

ESM for short. "With ESM on, Enter in the contest log strip sends
the contact’s next message from your F-keys, and the
contact logs at its last step. ESM is off until you turn it on, in each cockpit
separately. Enter never turns TX on, and nothing is sent by a timer." How a
contact runs, step by step, and the rules ESM keeps are in the
[Contesting chapter](contesting-pota.md#enter-sends-message-esm).

- **ESM in the CW cockpit**, **in the RTTY cockpit**, **in the Phone cockpit** —
  one switch per cockpit, so you can run CW with it and leave Phone without it.
  All three are off on a new install. In Phone, "Enter plays the voice keyer’s
  recordings. When you are running, you say his call and your exchange
  yourself: a recording cannot say a callsign."
- **Call once (S&P)** — "In search and pounce, your call goes once per station.
  The next Enter asks for a repeat instead of sending your call again." Off by
  default.
- **CW steps** — which keys of the active CW profile send each step: CQ, his
  call and your exchange, TU, your call, your S&P exchange, AGN and QSO B4 (to a
  dupe that calls you while you run). A step can
  send two keys as one message, such as F5 then F2. The mapping is saved with
  the profile, and **Reset to defaults** under [CW](#cw) clears it with the
  profile's keys. A profile still on the built-in sets shows their steps and has
  nothing to map until you **Customize** it under [CW](#cw).
- **RTTY steps** — the same for each RTTY set, Everyday and Contest, each with
  its own mapping. The Contest set's built-in key for each step is shown beside
  your choice, and a step left on *Built in* sends it. A key you changed in the
  cockpit keeps its place, so its step sends your text.
- **Voice keyer steps** — which recording each step plays, one slot per step.
  The built-in slots are F1 CQ, F2 your exchange, F3 TU, F4 your call and F8
  AGN, the key AGN is on in the CW and RTTY contest sets; F5 and F6 are yours.
  No slot holds QSO B4 until you map one you recorded. An empty slot plays nothing.

Every step row shows what Enter would send there, or why it would send nothing:
no key mapped, or a key with nothing on it. A set with no step mapped makes ESM
step aside, and Enter logs as it does with ESM off. On the hosted Remote page
this section only says that ESM is set at the station.

### Who's who at this event

A club site answers "who are you?" three different ways, and they are not the
same answer. This section puts all three in one place, in the order broad to
narrow.

- **Callsign on the air** — the call that goes out and onto every contact you
  log. At a club event that's the *club's* call, the same one at every position
  on site. It is the same setting as **Callsign** on the You tab.
- **Position name** ("CW tent") — which tent, trailer or table this station is.
  It names you on the club band board so everyone can see which position is on
  which band, and it never goes on the air. Nexus refuses a save that turns on
  hosting or sets a join address while this is blank, and falls back to your
  callsign rather than an internal id if it somehow reaches the board empty.
- **Operator at the key** — whoever is running this position right now. Change
  it every time someone takes the seat; their contacts are stamped with it
  (ADIF `OPERATOR`) so the club can split the log by operator afterward. Blank
  means the callsign above. It is the same setting as **Operator at the key** on
  the You tab and the OPERATOR box on the Contest screen.

Nothing here is a second copy: change one of them anywhere and it changes
everywhere.

![Who's who at this event: Callsign on the air reading Q0ABC, an empty Position name, and Operator at the key showing blank = the callsign above.](../img/manual/settings-whos-who.webp)

*Who's who in Nexus 1.26.0-beta.7 — three fields answering three different questions.*

### Club Sync

This section was headed **Field Day Club Sync**. Run the whole club on Nexus: one PC **hosts a club event** (this opens a TCP
port, and only while the toggle is on); every other position joins it with **Find club events**,
where clicking a found event joins it at once (that saves the
join address and nothing else), or by typing the
host's address into **Join event at** and saving: the host shows it after
**Positions join at**, and an address typed without a port joins port 42073. A
laptop that hosts cannot join another event, and the list says so. For a contest
club sync cannot run, a click still saves the address, and the sentence at the
top of the section saying why also shows under the list. Under **Join event at**,
right under what Find club events found, each laptop says where its
join stands, and the host says where it is hosting and how many other
positions are connected (the Contest screen says the same, with Contest mode on or off). In a Field
Day club, a laptop set to another class or section than the host says so there too, with a button
that takes the club's. On Windows,
**Allow Nexus through Windows Firewall** adds Nexus's three rules for club sync
(the Host port, Find club events' UDP 42074 and the scoreboard's port) on
Private and Public networks through one administrator prompt; the line beside
it says whether they are in place, and **Remove Nexus's firewall rules** takes
them out. Each
position's contacts stream to the host as they're logged, and the host pushes
back the club score, a live band board, and the club-wide dupe list that
powers the while-typing dupe warning. **Event name** is what joining positions
see; left blank, it is the host's callsign and the contest, such as "W9ABC Winter
Field Day"; the name this station shows under on the band board is **Position name**,
one section up. Contacts logged while the network is down are re-sent
automatically on reconnect, and if the host PC dies you can enable hosting on
any other position — everyone re-joins and nothing is lost. The host's Field
Day view gains **Club Cabrillo / Club ADIF** exports of the merged,
deduplicated log. Club sync runs the contest picked above, under its own rules,
and every position must pick the same one. It does not run a contest with a
serial number in the exchange (Sweepstakes, CQ WPX, the California QSO Party)
or CQ World-Wide: with one of those selected, this section says why and the
station neither hosts nor joins.

⚠️ **Who can reach it.** While **Host a club event** or **Spectator scoreboard**
is on, anyone who can reach this computer can connect to it, on any network it
is on, not only the club's: a hotel or campground Wi-Fi, a café, a phone
hotspot. The club host has no join password, so anyone who reaches it can join
the event and add contacts to the club log. The Windows Firewall rules let any
computer in, on Private and Public networks, and they stay until you press
**Remove Nexus's firewall rules**. Turn hosting and the scoreboard off when you
are not at a club site.

![Field Day Club Sync: Host a club event off, an empty Event name, Host port 42073, an empty Join event at box, a Find club events button and Spectator scoreboard off.](../img/manual/settings-field-day-club-sync.webp)

*Field Day Club Sync in Nexus 1.26.0-beta.7, with hosting off. One position at the site turns Host on; every other position joins it.*

Full walkthrough: [Contesting & POTA/SOTA](contesting-pota.md).

### Contest list and rules updates

The rules data behind every contest on the list, in one file: dates, exchanges,
scoring and multipliers. It is the last section on the tab, whichever contest is
picked.

- The first line says which year's rules and which data date are in use. It names
  two years, such as "2026–2027 rules", while some sponsors have published next
  year's rules and others have not. A contest is run and scored by the rules of
  the year it starts in, from 30 days before its start; with none for that year,
  by the newest older ones. Under it, when
  they apply: what the last check found (the rules were current, a newer file was
  put in use, a newer file waits for the contest you are running, or a file was
  refused and why, or a newer file that could not be saved on this computer),
  that a downloaded update is waiting for the next start, that the rules for the
  contest that comes next are from an earlier year and no check has reached the
  server in the last seven days, or why the last press of the button failed.
- **Check for updates by itself** — on by default. A newer rules file is put in
  use at once, with no restart, so a contest it adds is on the list straight
  away. A contest you are running keeps the rules it started with: a file that
  would change it waits until you stop that contest. Every file is signed, and one
  that is not signed with Nexus's key, or was changed after it was signed, is
  refused and the rules you have stay in use. A check can land while a new file is
  being published, between the file and its signature, so a file and signature
  that don't match are mentioned only when the next check finds the same. On a
  computer driving the station the switch is the station's, shown read-only.

  **What it fetches:** a minute or two after Nexus starts and then once a day,
  Nexus downloads the public rules file and its signature from Nexus's releases
  on GitHub; turn this switch off and it checks only when you press
  **Check for rules updates**. Nothing about you or your station is sent (no
  callsign, grid, account, setting or program name): GitHub sees what any
  download shows, your internet address, the time, the file asked for and which
  copy of it you already have.

  **With no internet connection, or when GitHub does not send the file**, the
  check shows nothing at all: no message, no warning line. It tries again when
  Nexus next starts or at the next daily check, whichever comes first. Only a
  press of **Check for rules updates** tells you it could not fetch the update.
- **Last checked** — when this computer last reached the server, by itself or
  from the button; "never (no connection)" when it has tried but never reached
  it; or that it has never checked.
- **Check for rules updates** — asks now, whether the switch is on or off.

A build of Nexus made without the rules-signing key (a developer's own build)
has no switch: it checks only when you press the button, and a downloaded
update applies the next time Nexus starts. Every published release has the key.

---

## Logbook

The logbook's own settings: how the Logbook shows your contacts, how long a deleted
contact can be put back, the log folder and its copies, and the
lists a logged contact is checked against. The services you upload to, and the callbook that
fills in a station's name and grid, are on [Uploads and lookups](#uploads-and-lookups).

### Logbook display

- **Logbook columns** — the columns and widths you chose in the Logbook (its
  **Columns** button) are kept with your settings. **Reset** puts back the default
  table; it is grayed out while nothing has been changed.
- **Station card on hover** — off by default. A click on a call, or Enter on it,
  always opens its station card; turn this on and resting the pointer on a call for
  half a second opens it too. Remembered per computer, in every window.
- **Log space weather on each contact** — on for a new installation; a station that
  already had Nexus keeps the choice it had (off unless you turned it on). On, every contact you
  log carries the planetary K index, A index and solar flux (ADIF `K_INDEX`,
  `A_INDEX`, `SFI`) from the latest reading Nexus fetched from NOAA SWPC, and
  nothing when that reading is more than 3 hours old.

### Log line

**Wipe an unlogged call when I QSY** — off by default. On the Phone, CW, RTTY, PSK,
JTTY and JS8 screens, a band change always sets an unlogged contact in the log line
aside, with **Restore** to put it back. Turn this on and moving the dial off the
contact's frequency does the same: more than 3 kHz on phone, more than 1 kHz on CW
and the digital modes, once the dial has stayed there for 2 seconds (so a quick
spin out and back does nothing). Restore puts the line back to log on the frequency
it was made on; a contest contact logs on the frequency the radio is on, as every
contest contact does. It never acts while you transmit, and a dial reading taken
during an over is ignored: a radio in split reads back its transmit frequency while
keyed. If you transmit on the new frequency, the contact belongs there. The same
applies to the Contest screen's log line and the contest logger window (a band
change leaves their line as it is, as before, and neither touches it while a
satellite pass is up: from AOS to LOS, and in the minute before AOS when Doppler
is set to correct the radio; a pass armed for later does not count). With the logger window open the two windows show one line,
and only the logger window sets it aside, emptying every box in both. A new call
typed in the other window, or that contact logged from either, ends a waiting
Restore; in the window showing it, Restore puts the line back over what is there,
as after a band change. A contact being logged or edited, or typed for
another radio, is left alone, and the Satellites and FT screens are never touched (a
satellite's dial follows Doppler; an FT contact is sequenced). N1MM Logger+ has the
same idea as "QSYing wipes the call & spots QSO in bandmap". To wipe the
line by hand, press **Alt+W** or **Ctrl+W** on any screen with a log line; a second
Alt+W right after puts the line back, while Ctrl+W, as in N1MM, cannot be undone. Remembered per computer, in every window.

### Worked-before (B4) & dupes

What "worked before" means, everywhere it appears. The B4 chip on the roster and decode feed
comes in two strengths: hollow — you have worked this callsign somewhere, on any band — and
solid — you have worked them **on the band you are on now**. Rest the pointer on a chip for your
last contact with them, its UTC date, band and mode: the last one on this band for a solid chip,
the last one on any band for a hollow one. The log strip's **Dupe** badge uses the on-band scope.

**Match mode too** (off by default, matching WSJT-X): when off, working a station on 40m marks
them B4-on-band for 40m in every mode, and a 40m contact in any mode reads as a dupe on 40m.
Turn it on and 40m FT8 and 40m phone become separate contacts — the solid chip and the Dupe
badge then require the mode to match as well. The hollow any-band chip is unaffected either
way. Most awards count band slots, not band-and-mode slots, which is why off is the default.

**B4 counts from** says how far back the marks look:

- **All time** (the default): one contact, however old, marks a station B4.
- **This year (UTC)**: only contacts since January 1, 00:00 UTC. It turns over by itself at New
  Year, also while Nexus is running, so a yearly challenge starts with a clean slate.
- **From a date (UTC)**: only contacts from 00:00 UTC on the day you type. It starts at January 1
  of this year.

A station you last worked before that shows as not worked: no B4 chip, no worked color, and
neither **−B4** nor **Hide worked** holds it back. That goes for Band Activity, the Call Roster,
Guided, the maps, the Spots board and the band map windows, at the shack and in Remote. Band and
mode matching go on as set.

It changes the marks and nothing else. Your log, the earlier contacts on a station's card, awards,
what you still need, uploads and the **Dupe** badge go by every contact you have, and so does
everything Nexus sends: no caller is chosen or passed over because of it. While a contest is open
the setting rests, and the contest decides what a dupe is.

### Automatic log copy

**Keep a copy of the log in a folder** — off by default. Nexus keeps your whole log as one
ADIF file in the folder you choose. Pick a folder that Google Drive, OneDrive, Dropbox or a
NAS already syncs and the copy is there too; Nexus itself signs in to nothing. How it works,
and how to load a copy back, is in [Logbook](logbook-qsl.md#keep-a-copy-in-a-synced-folder).

- **Choose folder…** — picks the folder and makes the first copy. Only at the station's own
  computer, never through Remote. Nexus's own data folder is refused.
- **Copy now** — makes a copy at once.
- The line under the buttons says when the last good copy was made, how many contacts it
  holds and its file name. If the newest copy failed, a second line says why. More lines
  appear if the logbook refused contacts that are therefore not in the copy, or if the
  earlier copy was missing from the folder.

### Shared station log

Log from several computers into one station log: Field Day, a club station, a
contest with more than one operator. One computer holds the log; the others log
into it and each keeps a full copy, so worked-before, needed marks, dupes, awards
and the Logbook read the same on every computer. A contact logged on any of them
reaches the others within about a second. This is the safe way to share a log
between computers, where a synced folder is not (see **One Nexus at a time**
above).

- **Share this log with my other computers** — on the computer that will hold the
  log. It holds the station log and makes every upload from then on. Nothing
  changes until you pair a computer for logging: at this computer, Remote over this
  network ▸ **Pair a computer for logging** shows a code.
- **The station's address** and **Code** — on each other computer, type the
  station's address on this network as Remote over this network shows it there, and
  the code it shows, then press **Log to that computer's log**. This computer's own
  log is kept aside exactly as it was, then merged into the station log once.
- **Stop sharing this log** — at the station. Its log stays exactly as it is; the
  other computers keep their copies and stop receiving changes.
- **Stop logging to the station log** — on another computer. It keeps every
  contact, and says first if any change has not been sent yet.

If the station log can't be reached, the other computers keep logging, and their
contacts go to it in order when it is back, with nothing lost or doubled. The top
bar shows where this computer stands (**Shared** at the station, **Station log** on
the others, with how many changes are waiting), and so does a line in the Logbook.
A change the station log didn't take, because it was edited or deleted on another
computer first, is listed here, with the station's version kept.

Only the computer holding the log uploads to QRZ, Club Log, eQSL and the other
services; in contest mode it holds a computer's uploads until that computer leaves
contest mode. DXKeeper and N3FJP stay with the computer that made the contact.
Sharing works with Remote over this network off, and a computer paired only to log
can never operate the station or transmit. A log whose data folder is on a network
drive can't be shared; move it to a drive inside the computer in **Data & log folder**
first.

### Deleted contacts

**Keep deleted contacts for (days)** — the logbook keeps a full copy of every
contact you delete or purge, so **Recently deleted** and the **Undo** on the
delete, import and purge messages can put it back exactly as it was. This sets
how long, 90 days by default. After that the copy is removed, a little at a time
in the background, when Nexus starts. The old and new values of every edit are
kept for good whatever this says; `0` keeps deleted contacts for good too.

### LoTW users list

- **Fetch now** — downloads ARRL's weekly activity list; the status line shows
  the call count and date. This powers the teal **L** marks on decode and roster
  rows.
- **Count as a LoTW user if uploaded within (days)** — the recency window
  (default 365).

"ARRL's activity list updates weekly — refetching more often just returns
'unchanged'. Manual fetch by design (WSJT-X convention)."

### Callsign → state database

- **Update now** — "A callsign→state index (from the FCC license file) so a New
  State lights up on cluster / CW / SSB spots that carry no grid." Downloads on
  first launch, then auto-refreshes weekly from hamradiotools.io; a live decode
  grid refines it for rovers.

### Country file (DXCC)

- **Update country file** — "The AD1C cty.dat country file maps callsigns to
  DXCC entities — the country on decode rows, the Needed board and the log."
  A copy ships built in, so entity resolution always works offline; Nexus
  checks weekly for a newer AD1C release and downloads it automatically. The
  resolver is fixed for a running session, so a downloaded update **applies at the next launch**
  — the status line shows the active release date and notes
  when a newer download is waiting.

### IOTA island list

- **Show IOTA island names** — on by default. IOTA Ltd's island-group list
  (© RSGB and © Islands On The Air (IOTA) Ltd) ships with Nexus by IOTA Ltd's
  permission, and while this is on Nexus checks iota-world.org for a newer copy at
  most monthly; a newer download replaces the shipped one, and a failed check keeps
  the copy in use. The Logbook and the contact card show each group's name beside a
  reference, with IOTA Ltd's credit and a link, and flag a reference that is not an
  island group. The line below says how many groups are in use and whether that is
  the copy shipped with Nexus or a newer one. Turning it off shows no names, stops
  the check and deletes any downloaded copy: a reference is then checked by its
  shape (`EU-131`) only.
  IOTA's islands list ships and is refreshed with it, under the written permission
  of IOTA Ltd and the RSGB: with a group in the IOTA box, the log strip, the
  confirm-before-log popup, the Logbook's Add form and the contact card offer that
  group's islands to pick from (**Island**). Nothing is picked for you; the island
  is logged (ADIF `IOTA_ISLAND_ID`) only when you pick one. Off offers none.

### Data & log folder

Your logbook (`log.adi`), the data tables Nexus refreshes (country file, FCC
state data, Field Day rules, satellite elements) and the Winlink mailbox all
live in one folder. By default that is `%APPDATA%\tempo` on Windows and
`~/.config/tempo` elsewhere.

- **Folder in use** — where this run is reading and writing, and where that came
  from: the default, your choice here, or the `NEXUS_DATA_DIR` environment
  variable (which wins for this launch).
- **New folder** — the folder you want to use next. **Browse…** opens your
  computer's own folder chooser and fills the box in, so you never have to type a
  path; you can still type or paste one instead, for a folder a chooser will not
  always show. Browse only fills the box — nothing changes until you press one of
  the two buttons below.
- **Use this folder** — point Nexus at a folder that *already* holds a log. This
  is the second computer in a shack picking up the log the first one keeps in a
  shared folder. Nexus refuses a folder with no log with contacts in it when your
  current one has contacts, rather than opening an empty logbook.
- **Copy my log and data there** — copy the logbook, the data tables and the
  Winlink mailbox across, check every copied file against the original, and use
  the new folder from then on. **Nothing is moved or deleted**: your old folder is
  left exactly as it was, so a bad copy costs you nothing. A folder that already has a log
  with contacts is refused, and nothing is written in it, because the copy would replace that
  log. The same goes for a log Nexus cannot read, one another Nexus has open, and an empty
  log whose deleted contacts or backup copies are still there. A log with nothing in it at
  all is simply replaced. If the copy is cut off, by a power cut for one, the file
  `copy-not-finished.txt` stays in the new folder, and Nexus will not use or replace the log
  there, which may be only a part of yours. Your own log is still in the old folder: copy
  again, to an empty folder.
- **Use the default folder** — forget the choice and go back to the default.

The folder belongs to the station, not to one window: the main window and the windows of your
other radios can all change it. A window you started with a profile of its own (`--profile` or
`NEXUS_PROFILE`) uses the same folder unless you give it a logbook of its own (below), but
cannot change it. It says so and shows no buttons; change the folder in the main Nexus window.
While `NEXUS_DATA_DIR` is set there are no buttons either.

A change takes effect the next time Nexus starts, and never half-way through a
session — the logbook is opened once at launch.

Contacts you log between **Copy my log and data there** and the restart are added to the log in
the new folder at the next start, each once.

**To bring two logs together** — say you started a new log while the drive with your old one
was away — do not copy one over the other. Pick the old folder and press **Use the log that is
there** (or **Use this folder**), start Nexus again, then in the Logbook press **Import ▸ Import
ADIF** and pick `log.adi` from the other folder. Contacts that are in both are skipped.

**If you copied over an older log with Nexus 1.26.3 or earlier**, that version replaced it without
a word. The old contacts are most likely still in the folder you copied to, in its `backups`
folder: look for `log-<date>-<time>-shrink.adi`, dated about when you next closed Nexus. Nexus
keeps a limited number of backups, so save a copy of that file somewhere else first, then bring
it in with **Import ADIF**.

**If the folder is not there when Nexus starts** — a drive that is not connected, a network
folder that comes late, a folder that was renamed — or your log is no longer in it, Nexus opens
no log and asks. It asks as well when the log there is another one, with none of the contacts
Nexus last saw in that folder, and when it is an older copy of your log or a part of it, without
contacts or changes Nexus knows it had. The title says which it is. A log you shorten, empty or
restore in Nexus itself is never asked about.

- **Try again** — after you connect the drive or the network folder. It only looks again: Nexus
  starts if all of your log is there, and never opens one that is not known to be complete.
- **Open this log** — when there is a log in the folder and it is another one, is not complete, or
  may lack your last contacts: use it as it is from now on. Contacts may be missing from it. Nexus
  does not ask about it again.
- **Choose another folder…** — the folder your log is in now.
- **Start a new log…** — an empty log, in the folder the question names. It asks once more first.

**If a network folder drops while Nexus runs**, Nexus writes nothing in its place and names the
folder it cannot reach. **LOG FOLDER AWAY** then stays on every screen until every change is in
your log: in the top bar, beside **Stop TX** on the operating screens, and at the top of the
Logbook. In the Logbook, or when you hover over it, it says how many new contacts wait. They are kept on this computer, in the
folder `log-waiting` beside your settings, and go into your log, each once, when the folder is back
or at the next start with your log open. (**LOG NOT SAVED** in the same place means that a change
could not be saved for another reason, which it names.) An edit or a deletion you make to an older contact meanwhile is only
in memory: leave Nexus open until the folder is back. If you close Nexus before that, it waits a
minute and then asks: **Keep trying**, or quit without those changes.

Those contacts go into the log they were made for and into no other. If you choose another folder
or start a new log meanwhile, even in the same folder, they stay on this computer, and **CONTACTS
WAIT FOR ANOTHER LOG** in the top bar and in the Logbook says how many there are and for which
folder. They go in when Nexus opens that log again. A contact that reached the log another way
meanwhile, such as from another computer, is not added a second time: Nexus keeps its copy in
`log-waiting`, in a file ending in `.in-the-log`, and says on the screen where it is.

**If nobody is there**, Nexus looks at that folder again every few seconds. As soon as your own log
is back in it with its contacts, Nexus opens it and starts by itself, with transmit off as after
any start. While it runs, Nexus notes on this computer how far your log goes, a few seconds after
each change (up to five minutes for a big log in a network folder). It starts by itself only when
the files have stopped changing and the log goes at least that far, so a drive that comes and
goes, a folder still being synced or an older copy of your log does not start it. It never starts
by itself with another folder, another log or a new one.

Where Nexus cannot be sure, it waits for you: when it was cut off (a crash, a power cut) after a
change it had not noted yet, or when it has not opened a log in that folder before, as on the
first start after an update. The question then does not say that Nexus starts by itself. Once
your log is back it says that your last contacts may be missing; **Open this log** opens it as it is.

Until you answer or your log is back, nothing is opened or changed, and Nexus does not transmit
while the question is open. Contacts other programs send it meanwhile are kept, and go into your log once it is open. Any it
cannot log are kept in `contacts-not-logged.jsonl` beside your settings, and a notice names the
file. A first install is never asked. In a window started with a profile of its own you can only try
again, or open your own log as it is; choose another folder or another log in the main Nexus window. While `NEXUS_DATA_DIR` names the folder, change that
variable to use another one.

⚠️ **Keep the folder on a drive inside the computer.** Nexus keeps your logbook in
a database, and a database on a network drive can be damaged by the way file
locking works across a network — the worst case is a logbook that will not open at
all. Choosing a network drive here is refused, and one that is already in use
(through `NEXUS_DATA_DIR`, or a `data-dir.json` copied in from another machine) is
reported in **Folder in use** rather than moved for you: your log is in there, and
Nexus will not quietly open a different folder instead.

⚠️ **One Nexus at a time.** Putting the folder on Dropbox, OneDrive or Google
Drive lets another computer reach your log, but two copies of Nexus writing the
same logbook produce a *conflicted copy*, not a merged log. Nexus warns when the
folder looks synced — it is a guess from the folder's name, so it can miss a
renamed one. Run one, or keep one machine's Nexus closed.

#### A logbook of its own for a profile

A special-event call or a club call can have a logbook that never mixes with the station's.
Start Nexus with a profile you name, for example `--profile EVENT-2026` (or set
`NEXUS_PROFILE`), and that window shows one more choice here, **This profile's logbook**:

- **The station's logbook** — the default, shared with every Nexus window on this computer.
- **Its own logbook** — kept in the profile's own folder, which is shown under the choice. It
  starts empty.

The choice is saved as you make it and applies the next time you start that profile; until
then the window goes on with the logbook it opened, and says so. **Nothing is moved, copied or
merged**, in either direction, and going back to the station's logbook leaves the profile's own
where it is. To bring contacts across, use **Export** in the Logbook of one window and
**Import** in the other. The choice is refused while a contact is waiting to be logged. One you
leave waiting after it stays with the logbook it was made for: it is never offered in the other
one, and Nexus says at the start where it is.

A window on its own logbook says so on every screen: an amber **LOG** tag with the profile's
name beside your callsign, the same in the Logbook's first line, and the name in the window's
title. No tag means the station's logbook. If the profile's folder or its logbook can't be found
or opened, for example because the drive it is on is not connected, Nexus says why and does not
start, rather than logging into the other one. Starting a profile whose window is already open
brings that window forward.

**Contacts from WSJT-X and other programs.** The port they come to (2239, **Accept contacts other
programs log**) belongs to the station's logbook. A window on its own logbook never takes it,
whichever window you started first, so while no window of the station is open, those contacts are
not logged in Nexus. The window then says so in a strip across the top, on every screen, until a
window of the station is open or this window has a port of its own. **Hide until the next start**
puts the strip away: it stays hidden until you start Nexus again, even if a window of the station
opens and closes in the meantime. The strip is there whether or not a program is sending, and the
sending program is not told: these programs send a contact without waiting for an answer, so it can
look logged there. To log a program's contacts in the profile's logbook, turn the switch on in that
window with another port, and set the same port in the program. Following another program's decodes
works by the same rule.

⚠️ **Automatic uploads and sending start switched off after a change.** Your logins (QRZ,
LoTW, Club Log, eQSL and the rest) are the computer's, so a contact made for the event would
otherwise go to your own accounts. The first time the profile starts on the other logbook,
Nexus switches off its automatic uploads and downloads, its sending to other programs (N1MM,
N3FJP, DXKeeper, WSJT-X UDP and the others) and its sharing with the Open Spotting Network. In
**Services**, turn on the ones that belong to this logbook, after checking the login each one
uses. An address you had typed for N3FJP, N1MM, DXKeeper, a TCP logger or a club log host is
cleared too, and has to be typed again.

The upload buttons you press yourself still work, with the computer's logins, and each one asks
first: the question names the logbook, how many contacts would go and the service, and nothing is
sent unless you answer **Upload**. That holds for **Upload to LoTW** and the satellite band
correction, for the uploads and the QRZ correction of a single contact in the Logbook, and for the
buttons in Awards. Saving a login for QRZ Logbook, Club Log or eQSL here asks the same before it
sends contacts you already have, while that service's upload switch is off. With the switch already
on, the switch is the yes, and saving the login sends them without asking. A window on the station's
logbook does not ask.

⚠️ **Sync QRZ** in the Logbook, and **Sync from QRZ now** in Settings, go the other way: they add
every contact in the QRZ logbook that its key opens. With the station's key those are the station's
contacts. So here they ask first, and the question names both logbooks: your QRZ logbook and this
profile's. Nothing is fetched or added unless you answer **Copy**. **Pull confirmations
automatically** adds the same contacts by itself, so turning it on here asks the same question, and
it stays off unless you answer **Copy**. Once on, it does not ask again.

Two things are not offered in such a window, because they give access to the station: Remote
and the shared station log. Use the main Nexus window for both. A copy made by **Automatic log
copy** in this window is a copy of the profile's own logbook.

### Recordings of contacts

- **Save a WAV per logged QSO** — "Auto-records the last ~60 s of RX audio to the
  recordings folder on log."

---

## Uploads and lookups

The logbook services your contacts go to and the confirmations that come back, and the callbook
that looks stations up. It used to be called **Services**, and before that **Logging &
Connectors**.
Credentials live in the **OS keychain**, never on disk; a saved password or key isn't shown again after you click **Set**,
and **Forget** removes it. **Set** also saves the user name, email or address waiting beside it
(QRZ, HamQTH, LoTW, eQSL, ClubLog, Cloudlog / Wavelog), so the two are kept together. If
that box is empty, if Nexus cannot take what is in it, or if it changed after you pressed **Set**, Nexus says so and
does not say the password is saved.

Each logbook service is **one line**: its
name, a light and its state in words. Press the line to open its settings. Green
means the last upload, lookup or connection worked, red that it failed, amber that
it needs a look, and gray that it is off or has not been checked. The words also say
when Cloudlog's address is plain http, where its API key travels unencrypted. A link or a search
that leads to a service opens its line for you. With **Always show help** on, every
line starts open.

### Connections

A status grid of every connector, and a **Test** button on QRZ Logbook that
round-trips the API without logging anything. Below it, a session **Connection log**:
"every save, sync, push, and failure lands here."

![Connections: ten services, each with a dot, the account in use and a state, above the Connection log.](../img/manual/settings-connections.webp)

*Connector health in Nexus 1.26.0-beta.7, with made-up states: read the shape, not the values. Green is a service that answered; gray is one with no credential, or with its upload switched off. At this window size the column cuts the state words short.*

The dot reports the **last time Nexus actually talked to the service**, not
whether a password is on file. That distinction is the point: a revoked ClubLog
app-password or a rotated QRZ Logbook key leaves the secret sitting in your
keychain, so a "credential stored" dot stays green while nothing is getting out.
What you see instead:

- **working** (green) — an upload got through; the row says when.
- **failing** (red) — the last attempt bounced, with the service's own reason.
- **paused** (red) — ClubLog's auth kill-switch has tripped and every upload is
  being skipped until you fix the credentials.
- **stored — not verified yet** (amber) — a credential is saved but nothing has
  been sent through it yet. Not a fault, and deliberately not green.
- **auto-upload off** / **no credential** / **lookup only** (gray) — nothing is
  expected of this row.

LoTW, eQSL, QRZ Logbook and ClubLog read their history from the per-QSO stamps in
your log file, so it **survives a restart** — right after upgrading you will see
real history rather than a blank panel. HRDLog.net and Cloudlog leave no per-QSO
stamp, so they read "not verified yet" after each restart until the next contact
goes out. The QRZ callbook and RepeaterBook only ever look things up, so they
carry no upload history at all.

### Confirmations

One group per service, in the order the panel shows them. Every password, key and
token here goes into the operating system's keychain, never to disk in the clear,
and none of them is ever shown back to you — the boxes read their placeholder
whether or not something is stored. **Set** saves one, **Forget** removes it.

**LoTW**

- **LoTW username** — "Often your callsign, but not always — use your LoTW
  account login."
- **LoTW password** — your LoTW **website** password, not your TQSL certificate
  password.
- **LoTW confirmations** — **Download confirmations** "pulls new confirmations
  into your log and marks which of your uploads LoTW now holds on file (so they
  read 'waiting on the other op,' not 'never uploaded')." This only goes **one way, down**;
  to send your contacts *to* LoTW use **Upload to LoTW (N)** in the
  Logbook. The first pull covers your whole history and can be slow; later ones
  are incremental.
- **Download everything again** — for confirmations an earlier download missed.
  It asks first, then downloads your whole LoTW history once, straight away:
  one large download. If that download cannot run or fails, your next
  **Download confirmations** still asks for all of it. Your logged contacts and
  the confirmations on them are not changed.
- **LoTW Station Location** — for **uploading**. Signing is done by your
  installed **TQSL** against this named Station Location — set it up in TQSL
  first; the name must match exactly. **No certificate or password is stored by Nexus.**
- **Sign from ADIF location (travelers)** — turn on if you set TQSL to *"use the
  location in the ADIF file"* rather than creating named Station Locations. Nexus
  then stamps your call and grid into the upload and omits `-l`. **The whole batch is signed from your current grid**,
  so if you operate from more than one
  location, upload *before* you move. A contact that records no station call (an old import, say) is not sent under
  the call in Settings until you say so: Nexus tells you how many there are and
  [asks first](logbook-qsl.md#upload-to-lotw).
- **TQSL path (optional)** — "Only if TQSL is installed somewhere non-standard;
  otherwise leave blank to auto-detect."
- **Upload to LoTW automatically** — every few hours, hand your un-uploaded
  contacts to TQSL in one batch: the same thing the Logbook's **Upload to LoTW**
  button does, on a timer. Not a per-QSO push like the auto-upload switches on
  the other services — one batch, one TQSL run, one result for all of it. Needs
  TQSL installed and a **Station Location** set. If a batch is refused it
  **stops and waits for you** rather than retrying; saving any LoTW setting
  starts it again. **Unavailable while "Sign from ADIF location" is on** — that
  mode signs the whole batch from wherever you are *now*, which is only ever
  right when you pick the moment yourself.

**eQSL**

- **eQSL username** / **eQSL password** — your eQSL.cc login, often your
  callsign.
- **QTH Nickname** — only for a callsign with more than one QTH profile at
  eQSL. Enter it exactly as eQSL's My Profile page spells it, capitals
  included. Each nickname is an eQSL account of its own, so changing it (or the
  username) makes the next **Sync eQSL now** read that account's whole InBox.
- **eQSL confirmations** — **Sync eQSL now** downloads confirmations into your
  log. "These count as confirmations but **not** for DXCC/WAS (ARRL doesn't
  accept eQSL) — a separate tier."
- **Auto-upload QSOs to eQSL** — upload each logged QSO as you log it.

![The top of the LoTW card: LoTW username, LoTW password with Set and Forget, two grayed download buttons under LoTW confirmations, and LoTW Station Location.](../img/manual/settings-confirmations-lotw.webp)

*The top of the LoTW card in Nexus 1.26.0-beta.7, with nothing filled in. eQSL has a card of its own under it.*

**QRZ**

- **QRZ Logbook API key** — a **separate** key from your QRZ logbook's settings
  page, used to upload logged QSOs. The QRZ login that powers callbook lookups is
  on [Logbook ▸ Callbook lookups](#callbook-lookups).
- **Auto-upload QSOs to QRZ** — push each logged QSO to your QRZ logbook.
- **Pull confirmations automatically** — "As people confirm on QRZ, the
  confirmations flow in on their own — no need to press Sync. After the first run
  only what CHANGED is fetched. It also adds QSOs you logged elsewhere." The last
  pull time is shown. QRZ confirmations **never count toward DXCC or WAS**, which
  need LoTW or a card.
- **Two-way sync** — **Sync from QRZ now** pulls your QRZ logbook **down**,
  adding QSOs you logged elsewhere (e.g. a phone app in the field) and marking
  QRZ-confirmed contacts. Safe to run repeatedly (deduped).

**ClubLog**

- **ClubLog email** — your ClubLog login email, not a callsign.
- **ClubLog callsign** — "The ClubLog logbook to upload into (empty = your
  callsign)."
- **ClubLog app-password** — "Use a ClubLog **Application Password** (Settings →
  Nexus itself Passwords), not your main password."
- **ClubLog API key (application-level)** — "This is the **application**
  credential, not yours — official installer builds bundle one, and you only need
  email + app-password above. Building from source? Request a free key at
  clublog.org/requestapikey.php and paste it here (open-source can't ship one —
  ClubLog auto-revokes published keys)."
- **Auto-upload QSOs to ClubLog** — push each logged QSO in real time.

![The QRZ card: QRZ Logbook API key with Set and Forget, Auto-upload QSOs to QRZ off, Pull confirmations automatically off, and a Sync from QRZ now button.](../img/manual/settings-confirmations-qrz.webp)

*The QRZ card in Nexus 1.26.0-beta.7. This key uploads and syncs your QRZ logbook. The QRZ login that powers callbook lookups, and HamQTH, are under [Logbook ▸ Callbook lookups](#callbook-lookups).*

**HRDLog**

- **HRDLog.net upload code** — from your HRDLog.net account (Options → your
  code). Uploads log under your station callsign. "This is the online HRDLog.net
  service — separate from the HRD Logbook UDP push in Settings ▸ Other programs."
- **Auto-upload QSOs to HRDLog.net** — "HRDLog.net is a live-logging and awards
  site — it is **not** an ARRL confirmation source, so an upload here never earns
  DXCC/WAS credit."

**World Radio League**

WRL is a live-logging site. Nexus pushes contacts **up** to your WRL logbook as
you make them, one contact per QSO. Nothing comes back down — there is no
confirmation sync and no download — and like HRDLog it is **not** an ARRL
confirmation source, so an upload here never earns DXCC or WAS credit.

You need a WRL account and a logbook on it. The only thing to fill in here is
the key.

- **API key** — from **worldradioleague.com ▸ Integrations ▸ Developer API**. Paste
  it and press **Set**. Nexus checks it against the live service before saving,
  so a mistyped key fails here, with a plain message, rather than silently on
  your first contact. The same check resolves where your contacts will land: your
  account's default logbook if you have one, otherwise its only logbook. An
  account with several logbooks and no default is a real ambiguity and Nexus
  refuses to guess — set a default on the WRL site, then press **Set** again. The
  key is stored write-only in the OS keychain and is never shown again.
  **Forget** removes it.
- **Auto-upload each QSO** — pushes every logged contact as it lands. Saving a
  valid key switches this **on** for you; **Forget** switches it off, because
  there is nothing to push with.
- **Already have a log? ▸ Export ADIF for WRL** — writes your whole log to an
  ADIF file in your Downloads folder, for WRL's own ADIF import on their site.
  Use it once, when you start: auto-upload only covers contacts made from now on,
  and WRL's API caps uploads at 5,000 a day, so for a log of any size the file is
  much the faster path.

**When an upload fails.** The **World Radio League** row under
[Connections](#connections) carries the state and the time of the last successful
push, and every attempt — good or bad — lands in the Connection log underneath
it. What Nexus does next depends on what WRL said:

- **accepted** or **duplicate** — done. WRL saying it already has the contact
  counts as success: Nexus stops and marks the upload done rather than retrying
  something that has already landed.
- **key invalid** — the credential is wrong or has been revoked. This is **not**
  retried, because retrying cannot fix it. Set the key again.
- **busy** — a rate limit, or trouble at their end. The contact is fine, the
  moment was not, so it goes back on the queue and retries with widening gaps
  (4 s, 8 s, 16 s… up to five minutes) until it gets through or twenty attempts
  are up.
- **rejected** — WRL refused the contact itself. Not retried; the log line
  carries their reason.

Contacts waiting to go out survive with the switch off, up to the most recent
256, so turning auto-upload on later still sends this session's recent work.

![The World Radio League card: an API key box showing wrl_live_… with Set and Forget, Auto-upload each QSO off, and an Export ADIF for WRL button under Already have a log?](../img/manual/settings-confirmations-wrl.webp)

*The World Radio League card in Nexus 1.26.0-beta.7. The key box shows its placeholder — a stored key is never displayed back.*

**RepeaterBook**

- **RepeaterBook API token** — optional. "Without a token the **Repeaters** section
  uses the open hearham.com directory. A personal token from your RepeaterBook
  account's **API Apps** page, once RepeaterBook lists Nexus there, also brings in
  repeaters from RepeaterBook.com under your own account." Nexus's request to
  RepeaterBook to be listed is still open. If RepeaterBook is unreachable, Repeaters
  falls back to hearham.com.

**Cloudlog / Wavelog**

Auto-forward each logged QSO to your self-hosted Cloudlog or Wavelog logbook over
HTTP.

- **Base URL** — your site root. "Leave blank to disable." It must be `https://`, except
  for an instance on your own network: a 192.168.x.x, 10.x.x.x, 172.16–31.x.x or
  127.x.x.x address (or a local IPv6 one), or a name whose every address is one of those,
  may use plain `http://`. The API key then travels unencrypted, so a note under the field
  says so, and the Connections log says where it went, once a session for each address.
- **Station profile id** — "Your station location number — in Wavelog or Cloudlog
  ▸ Station Locations, it is the number at the end of that location's Edit link
  (…/station/edit/3 means 3). Not your callsign." A value that isn't a number is
  flagged under the field and never sent: Wavelog answers a callsign here with
  HTTP 401, "station id does not belong to the API key owner".
- **API key** — "Cloudlog ▸ Account ▸ API Keys — a key with read/write." A
  per-instance token for your own server.
- **Auto-forward QSOs** — push every logged QSO to the instance above as it's
  logged.

![The RepeaterBook card with an empty API token box, above the Cloudlog / Wavelog card: Base URL, Station profile id with Find my station locations, API key and Auto-forward QSOs off.](../img/manual/settings-confirmations-cloudlog.webp)

*RepeaterBook and Cloudlog / Wavelog in Nexus 1.26.0-beta.7, both unconfigured. A blank Cloudlog base URL is off.*

### Callbook lookups

What fills in a station's name, QTH, grid and state when you look a call up or
log it. QRZ is asked first, then HamQTH, then callook.info.

**QRZ**

- **QRZ username** / **QRZ password** — "this is what powers callbook lookups"
  (name, QTH, grid). Separate from the QRZ Logbook API key on
  [Confirmations](#confirmations), which only uploads QSOs.
  "Grid & state need a QRZ XML subscription; free accounts return only
  name/address/country."

**HamQTH**

- **HamQTH username** / **HamQTH password** — "A **free** callbook used as a
  fallback when QRZ isn't configured or has no match — a HamQTH account returns
  name, grid & US state at no charge."

**Callbook cache**

- **Also ask callook.info** — free, no account: US licenses only, asked after QRZ
  and HamQTH. Only the callsign is sent. On by default.
- **Keep answers for (days)** — a call looked up within this many days is answered
  from this computer without asking the callbook again (30 by default). Offline, a
  kept answer is used at any age.
- **Update from callbook: seconds between lookups** — the Logbook's **Update from callbook**
  waits at least this long before each call it looks up (2 by default, 1 to
  60). HamQTH and callook.info, asked only when QRZ has no record, go in the same turn.
- **Update from callbook: lookups per day** — the most lookups it makes in 24 hours,
  across runs (250 by default). QRZ publishes no daily number, so the default is a
  cautious one. Answers from the cache do not count; a sign-in to QRZ or HamQTH does, and
  so does the count QRZ itself last reported for your account in the past day.
- **Refresh this call** — type a callsign and **Refresh** to look it up again now.
- **Clear cache** — forgets every kept callbook answer. Your log is not touched, and
  passwords are never kept here.

---

## Spots and alerts

Where spots come from and who hears you, what Nexus tells you about, and how loudly. Kept quiet by default so the app
doesn't cry wolf.

### Where spots come from, and who hears you

![Spot Sources: PSK Reporter on, DX Cluster / RBN spots on, Phone/SSB cluster nodes on Pick working nodes automatically (recommended), and an empty Cluster login SSID.](../img/manual/settings-spot-sources.webp)

*Spot sources in Nexus 1.26.0-beta.7, with the cluster nodes picked automatically. On **Use my list**, which nodes you list is a matter of coverage, not correctness.*

- **PSK Reporter** — "On by default. Sends the stations you hear to PSK Reporter’s
  public map, with your callsign and grid." Anyone can see that map, so turn this off
  if you would rather not share them; the first-run setup says the same where you type
  your callsign and grid. While a contest whose rules
  allow spotting only over amateur RF is running (Winter Field Day 2027), no reports
  are sent whatever this switch says, and a note beside it says so; they resume when
  the event ends.
- **DX Cluster / RBN spots** — "Surface 'new ones' from the Reverse Beacon
  Network on the Needed board + Conditions." Takes effect on restart.
- **Show stations from the FreeDV list** — off by default. "Nexus connects to
  qso.freedv.org, the FreeDV project’s server, and only reads its list of stations. The
  server sees your internet address, as any server does, and your version of Nexus. Your
  callsign and location are not sent." You are not on the list yourself, and other stations do
  not see that you are reading it. While it is on, a line under it says how many stations are
  connected and how many of them are sending, or when Nexus tries again if the server cannot be
  reached. Two Nexus windows on one computer share one connection. What you see of it is under
  [Spots ▸ FreeDV stations](spots.md#freedv-stations).
- **Phone/SSB cluster nodes** — human DX-cluster nodes for SSB/phone spots, since
  RBN only carries CW and digital. Two choices:
  - **Pick working nodes automatically (recommended)**, the default. "Nexus keeps
    two of these nodes connected for SSB/phone spots and spreads operators across
    them. A node that stops answering for five minutes, while your other spot
    feeds are working, is skipped for a day and another takes its place." The
    nine nodes built into the release are listed read-only, each **In use**,
    **Connecting…**, **Standby** or **Not answering** with the reason — and, while
    it is skipped, until when.
  - **Use my list**. "We connect to ALL listed nodes and union their human
    SSB/phone spots"; "Nexus never changes this list for you." Add from the
    **+ Add a known node…** presets — the built-in nodes — or **+ Custom**, and
    each row shows how its node is doing. An added node connects, and a removed
    one disconnects, as soon as the change is saved.

  An install still on a node list Nexus shipped starts on automatic; a list you
  edited yourself stays yours.
- **Cluster login SSID** — added to your callsign at login (`2` → `W9XYZ-2`).
  A node allows one session per callsign and drops the older one, so a second
  Nexus, or another cluster program on the same call, knocks this one off unless
  each uses a different SSID. `1`–`99`, or leave it empty to log in with your
  bare call (the default). Your spots still reach the network under your plain
  callsign — relaying nodes strip the suffix. On a node that requires
  registration, register the suffixed call there too, or it will not let you post
  spots. Takes effect when you press Enter or leave the box.

### Pounce — new-one alert

Interrupts you the **instant** a needed station appears on the cluster or RBN,
rather than waiting for the spot board to refresh. A loud tone plays whether or
not Nexus is the window you are looking at, and a banner offers one-click Work.
Each station alerts once per band and mode.

![Pounce — new-one alert: a paragraph of explanation above Alert me for, set to Off (default).](../img/manual/settings-pounce.webp)

*Pounce in Nexus 1.26.0-beta.7. How rare "rare" should be depends on your own totals — start narrow.*

- **Alert me for** — Off (default) / New DXCC entity only / New entity or CQ zone
  / New entity, zone, or US state.

How rare "rare" is depends on your own totals: if you are chasing your first
hundred entities then almost every DX spot is a new one and this would never stop
talking. Start with *New DXCC entity only* once your log is far enough along that
a new one is genuinely an event.

### Alerts

![The top of Alerts: Pop-up notifications on, Keep pop-ups up for at least, Pop-up corner, My call on and Confirmation opportunities on.](../img/manual/settings-alerts.webp)

*The first Alerts controls in Nexus 1.26.0-beta.7. The need chips, CQ calls, the DXCC and grid alerts, the continents and the watch list come after them.*

- **Pop-up notifications** — the messages in the corner of the window, on unless you turn them
  off. Off, the confirmations (Logged QSO, Saved, a QSY) and the alerts (a new DXCC, a station
  calling you, a band opening, space weather, a DXpedition you chase coming on) stop popping up.
  Their sounds are unchanged. Errors, notices about transmitting, the radio or the log, and any
  message with a button (an alarm's Stop, an Undo, an update's Download) still pop up.
- **Keep pop-ups up for at least** — **Each pop-up's own time** (the default), or 10, 20, 30 or
  60 seconds. Most pop-ups go after 4 seconds and errors after 12. The choice only makes a pop-up
  stay longer, so pick a longer time if you look away and miss them. A pop-up that stays until
  you close it still does.
- **Pop-up corner** — Bottom right (where they have always been), Bottom left,
  Top right or Top left. The pop-ups keep clear of the transmit controls, and
  use the room higher up when the bottom has none.
- **My call** — "Beep + flash when someone directs a call at you."
- **CQ calls** — "Alert on any decoded CQ. Off by default — CQs are constant."
- **New POTA activation** — off by default. Beeps and shows a pop-up naming the
  park when a park is freshly spotted on the air (the map's Parks on the air
  layer). The pop-up follows **Pop-up notifications**.
- **Count new modes by class** — what a "new mode" is, everywhere Nexus shows one. Off (the
  default), every mode counts on its own: a country worked on FT8 is still a new mode on RTTY.
  On, CW, phone and digital are the three modes, as DXCC counts them, so any digital contact
  covers FT8, FT4, RTTY, PSK31 and the rest, and FM, AM and FreeDV count as phone. The Needed
  board, the MODE marks on the lists, the DXpeditions screen, the callsign card and the Stats
  pane follow it straight away, except that DXpeditions can take up to five minutes. Award totals
  count by class either way and do not change.
- **Show WPX prefix needs** — adds a WPX chip to a Needed-board station that would be a new
  CQ WPX prefix on that band and mode (CW, phone or digital). Off by default: almost every
  station is a new prefix, so with it on most rows carry the chip. A chip only: no sound, no
  pop-up, and the row's headline and order stay as they were.
- **Show WAE country needs** — the same for a new Worked All Europe country. Off by default.
- **Show US county needs** — adds a USA-CA chip to a Needed-board station in a US county you
  have not worked (any band or mode, as the US Counties award counts). The county comes from a
  callbook lookup you already made for that call; the board never looks a call up. A mobile
  or portable call (W9ABC/M, /P, KL7/W9ABC) gets no chip, because the callbook gives the
  license address, not where the station is now. Off by default. A chip only, like the two
  above.
- **New DXCC and grid alerts** — the sound and the pop-up when you decode a new
  DXCC, a new grid or a rare grid 💎 on a band its menu allows. On by default. Off
  silences those alerts and changes nothing else: the three menus keep their
  choices, and the Needed boards and the NEW ONE and GRID icons keep following them.
- **New DXCC** — Off / HF only / VHF+ (6 m and up) / All bands. The bands where a
  new DXCC entity — a "new one" — counts: the Needed boards, the NEW ONE icon and
  its loud alert all follow this choice. **Off takes NEW ONE off every board.**
- **New grid** — same band choices. The bands where a grid you haven't worked
  counts: the Needed boards, the GRID icon on the roster and the decode rows, and
  its quiet toast. Default VHF+ only — grid awards (VUCC/FFMA) start at 6 m; on HF
  nearly every decode is an unworked grid.
- **Rare grid 💎** — same band choices. The bands where a rare or water-only grid
  (rovers, maritime, DXpeditions) counts: the Needed boards, its GRID icon and the
  loud 💎 alert. Separate from plain grids, so silencing HF chatter keeps the gems.

Each menu always shows the band choice the boards follow, whatever the alert
switch says, and picking one changes only that one. Set **New grid** to VHF+ and
an HF FT8 roster stops showing GRID chips and the Needed boards stop listing HF
grids. The board's own **New grid** chip filters within that; it never brings
HF grids back.
- **Alert only about these continents** — leave every box clear to be alerted
  about the whole world, which is the default. Tick one or more and the new-one,
  new-grid and CQ alerts are kept to those continents. **Add a country** adds
  single countries on top, so you can follow all of Europe plus Japan; the names
  are the DXCC list's own, so Germany appears as Fed. Rep. of Germany. Someone
  calling you, and anything on your watch list, always alerts wherever they are.
- **Watch list** — the calls you want flagged wherever they turn up. Each entry can
  carry a note of your own, such as why it is there and when it can come off
  (`Samoa DXp 9/27-10/3`): type it when you add the entry, or later in the field
  on its row, which saves when you leave it. A note changes nothing about what
  alerts.

### Alert sounds

How the alert sounds and the cues play. A text at the top of the section, always shown, says that a
sound can go out on the air; once a sound is set to a file or the voice, a second one, under the first
such sound, says for how long and how often. More of it is below. Whether an alert is on at all
stays with its own switch, under Alerts above; the TX / RX earcon, the decode tick, the CW turn
sound and the log prompt sound have their switches here. Nothing here
changes until you change it.

While this computer's default sound output is, or may be, a device a radio transmits from,
every alert sound and cue stays silent so that no beep goes out on the air, and a line at the
top of the section says so and how to hear them again: make a different sound card the
computer's default output, or, when a radio's TX audio is set to the system default, pick that
radio's own sound card as its **Output Device (TX)**, in Radio ▸ Audio for the radio in use and
with **Edit** in Radio ▸ Radios for another. Every radio counts, one you are not using included.
On Linux the sound server's default output cannot be told apart from a radio's sound card, so
the sounds stay off while any radio sends its transmit audio through the computer's sound cards
or has an Output Device (TX) set, whatever output is chosen, and the line says so. Until Nexus
has first checked the output the line says only that the sounds are off until it has. The line
is not there while the sounds can play.

- **Volume** — 0% to 200%, for every alert sound and cue Nexus plays, the band-edge tones and
  the band-opening, space-weather, DXpedition and satellite sounds included. 100%, the default, is the level
  they always had; 0% silences them all. JS8's sounds have their own settings and do not
  follow it.
- **My call: beep**, **New DXCC and grid alerts: beep**, **CQ calls: beep** and **New POTA
  activation: beep** — on by default. Off, that alert still pops up and no longer beeps. To
  stop the pop-up as well, turn the alert itself off under Alerts. A watch-list hit always
  beeps.
- **Tone**, one menu per sound — **Standard** (the default, the sound as it always was),
  **Lower**, **Higher**, **Bright** or **Buzzer**. A tone changes a sound's pitch or its
  character and keeps its pattern (one note or two, rising or falling), so the sounds stay
  tellable apart. A watch-list hit shares the tone of New DXCC and grid alerts.
- **My own sound file**, in the same menu — plays a WAV file of yours for that sound. **Choose…**
  picks it and **Test** plays it once. Up to 10 MB, of which the first 10 seconds play. A file that is missing,
  too large, damaged or on another computer is named in a message, and the standard tone
  plays instead. Nexus reads the file as it starts and whenever settings are saved, so one you
  move while Nexus runs still plays until then. The file belongs to this computer: a backup
  restored elsewhere plays the standard tone.
- **Spoken**, in the same menu — your computer's own voice says what happened, in the language
  Nexus is set to: "Calling you", "New one", "Rare grid", "On your watch list", "CQ", "New park",
  "Your turn", "Logged", "Log this contact" or "Receiving". It works offline and needs no screen
  reader. Where one runs, it reads the pop-up, with the callsign, once the voice is over. The
  decode tick has no voice. A voice that takes longer than 10 seconds over a phrase is given up:
  a message says so and the standard tone plays. The same goes for a computer with no voice for
  the language: Windows and macOS can add one in their speech settings, and on Linux install
  `espeak-ng`.
- Your files and the voice follow **Volume** and play at about the level of the standard beep: one
  that is louder is turned down, and a quiet one stays as it is. A file with nothing to hear in its
  first 10 seconds counts as one that cannot be played.
- **When a sound can go out on the air.** Just before a file or the voice starts, Nexus checks two
  things: that it does not see the radio transmitting, and that the computer's default output is not,
  and cannot be, a radio's transmit audio. While one plays it goes on checking, about five times a
  second. An open microphone can still pick up a sound that is playing when the radio is keyed. How
  long it goes on then depends on what keys the radio:
    - **Nexus keys it**, or the computer's default output becomes a radio's: at most about 0.4
      seconds. A single standard beep lasts about a quarter of a second.
    - **You key at the radio** (microphone, foot switch, VOX, the radio's own tuner) or another
      program keys it: about 1.4 seconds, because Nexus asks the radio whether it is keyed only
      about once a second. It is longer if the radio answers slowly. Until Nexus has the answer, a
      sound can also start.
    - **The radio does not tell Nexus that it is keyed**, for example one without a CAT connection,
      or a second radio you are not using in Nexus: the sound plays to its end, up to 10 seconds,
      sounds that wait their turn play one after another, and a sound can start at any moment of your
      over.

  A Bluetooth headset or speaker adds its own delay to each of these. Nexus knows a radio's sound
  output from the **Output Device (TX)** set for it. If the computer's default output is a radio's
  sound card that is not set in Nexus, no sound is held back, and all of it goes to that radio. An
  alert that sounds while you record a voice-keyer message through a microphone can be recorded with
  it, and then goes out with every sending of that message.
- **On VOX, a sound can key the radio by itself.** If your radio is on VOX and its microphone hears
  the computer's speakers, any alert sound can key it and go out on the air with nobody there. A
  standard beep does that too, as it always could. How long it is on the air, with the radio's own
  VOX delay on top of each:

    | | Standard beep | Your own file, or the voice |
    |---|---|---|
    | The radio reports its key to Nexus | a quarter to half a second | about 1.4 seconds, longer if the radio answers slowly |
    | The radio does not report it | a quarter to half a second | to its end, up to 10 seconds, and several alerts one after another |

  After that over the TX / RX earcon stays silent, so most sounds key the radio only once. **Two things
  can still key it over and over, without end, with nobody there:**
    - **A radio that is slow to report its key.** If it takes about 2 seconds or more to tell Nexus
      that it is keyed, Nexus can learn of the over too late to leave the earcon out. The earcon then
      keys the radio again, and so on, for as long as the TX / RX earcon is on.
    - **A screen reader that speaks through the speakers.** Nexus has it say "Transmitting" and
      "Receiving" each time the radio changes over, also with every alert sound switched off. On a
      radio that reports its key, those words can key it again each time.

  These can key the radio more than once, and then end:
    - **A file with pauses in it** can key the radio again after each pause that is longer than the VOX
      delay, until the file ends: in a simulation, up to 20 times for one file of 10 seconds. This
      happens whether or not the radio reports its key, because overs that short can end before Nexus
      asks the radio.
    - **An alarm that repeats**, for a satellite pass or a DXpedition, plays its tone about every 1.6
      seconds for up to a minute, and each one can key the radio.
    - **A JS8 sound** (Settings ▸ JS8 ▸ Sounds) is not an alert sound, so the earcon still plays after
      an over it keyed, and can key the radio once more.

  To avoid all of this, use headphones, or turn VOX off when you do not need it.
- If the checks are answered too slowly, as they can be on a busy computer, the sound is cut
  short, or the standard tone or nothing plays in its place. The first time this happens after
  Nexus is started, a message says so.
- On a computer driving a station, both play the standard tone instead, and each menu says so. That
  computer only has the last news the station sent, so it cannot ask again in time.
- **TX / RX earcon** — "A falling tone when you unkey: know by ear that an over has
  ended. Nexus starts no sound while it sees the radio transmitting. A file or the voice plays
  only after an over that Nexus keyed; after one you key at the radio itself you hear the standard
  tone, or nothing if you keyed it within about 3 seconds of any alert sound, this one included."
  That way a sound that keyed the radio through VOX does not start the next one, unless the radio is
  slow to report its key, as above. Nexus cannot tell
  such an over from one you key yourself, so in quick exchanges with a foot switch or a paddle at
  the radio some of your overs end without the tone, also when VOX is off. An over that Nexus keyed
  still ends with it, and no other alert is left out. A file or the voice, though, is not heard when
  the radio is keyed again within about 0.6 seconds of such an over, because Nexus first checks that
  the radio is off the air.
- **Decode-batch tick** — "A soft tick each cycle new signals are decoded — the
  band's rhythm, eyes-free."
- **CW turn sound** — "A short rising chirp when the CW turn cue says it is your
  turn to send. It does not start while Nexus sees the radio transmitting." Off as it comes. The cue itself is on
  the CW screen ([Turn cue](cw.md#turn-cue)).
- **Log prompt sound** — "A short falling two-tone when a finished contact asks to
  be logged, or when Auto-log logs one for you." Off as it comes. It sounds once
  when the log prompt comes up (not again for the next contact waiting behind it)
  and once for each contact Auto-log writes with the prompt off; never for a
  contact you log yourself.

### Propagation

- **Near-region opening watch** — "Watch VHF/10 m activity near your QTH (not
  just your own contacts) so openings flag 'open around you' before you've worked
  anyone." Takes effect on restart.
- **Prediction engine** — ITU-R P.533 (full physics, the default) or Modeled
  (fast heuristic). "P.533 is the real circuit-reliability method (validated against the
  ITU reference; ~0.1 s per prediction, uses your station power). **Live spots always win over any model.**"
  See [Conditions](connect.md). A station on the
  fast heuristic moves to P.533 once when it updates to the version that made it
  the default, and a dismissible notice in the pop-up corner says so. Set it back here and it stays.
  With Station power blank, P.533 assumes the power your radio measured on your
  last transmission, or 100 W, and says which under each answer.

### Open Spotting Network

The [Open Spotting Network](https://openspotting.org) is an open amateur radio research and
data project. It studies propagation, spotting activity and the chance that a
call to a station ends in a contact, from what operators share. Nexus takes part only with your
say-so: both switches below are off as Nexus ships, and the one box on the welcome screen (shown
once, unticked) turns both on only if you tick it and continue. The same tick also starts the band
figures in Conditions, with their opening and closing notices. If you said yes in 1.26.0-beta.6,
where the box started ticked, that yes still counts: both stay on until you turn them off here. Nothing is asked
or sent while a contest is running. Until Nexus has your callsign and a four-character locator nothing
is asked or sent either, except a callsign when you press for a report card. Only FT8 and FT4 calls are
recorded. The [report card](report-card.md) under Station is not one of
these switches: it asks the server only when you press its button, whatever is set here.

Turning any of these switches off, or pressing **Stop using the band figures**, takes effect at once. Turning one on
waits for **Apply**.

- **Share how my calls end** — about once a minute Nexus asks the server for scores, sending your
  callsign, four-character locator, band and mode and the callsigns you are decoding with how
  strongly each is heard, and the server keeps its own copy of each reply for eight days, then only
  the part for a station you called, for as long as that call's record. Each time you call a station at least twice, Nexus
  writes one record and sends it later: whom you called and when, the band and mode, your
  four-character locator, how strongly you last decoded them, how many times you transmitted, who
  started the contact, the score you had for them and whether you could see it, whether a contact
  was made within ten minutes and whether it was logged, and the version of Nexus. Records carry
  your callsign. It also sends your station details from your settings (station power, and
  the antenna of the active station profile with its gain and whether it turns). No audio, no logbook and no finer locator ever leave your computer.
- **Show scores** — the score, the estimated chance as a percentage that a call ends in a contact,
  beside FT8 and FT4 stations on the Needed board, the station list and Band Activity, for the band
  each one is on, with the data's credit line under the list. Right now the server shows no scores
  to anyone: they are still being learned and will appear when they are ready. From then on, the
  server withholds the scores of a fifth of stations so that calls with and without a
  score can keep being compared, and a withheld score looks exactly like no score. A chip never sorts, filters, alerts or picks a station. If only this switch is on, the
  server keeps no copy of its replies, only a scrambled marker of your address for up to an hour, to
  limit how often one address can ask, and Cloudflare's request logs.
- **Share what my radio decodes** — needs **Share how my calls end**, and goes on with it when you
  first say yes, on the welcome screen or by turning a switch on here while both were off; if you
  already shared how your calls end before this version, Nexus asks you once, on a page of its own,
  and sends none of it until you tick that box and continue; if you turn this off here, that
  is your answer, and the page is not shown. While this and **Share how my calls
  end** are on, about once a minute Nexus sends the FT8 and FT4 messages it decoded itself, period
  by period, with your callsign without prefix or suffix, your four-character locator, the band and
  dial frequency, and the name and version of Nexus. Each message goes as decoded, with its signal
  report, time offset, audio offset and the decoder's marks for a-priori and low-confidence decodes.
  A period in which nothing was decoded is sent as such, but only if sound came in for nearly all of
  it. If you have set up CAT, it is also left out while the radio does not answer: when it has stopped
  answering, and when it has not answered since you started Nexus, switched to it or changed its
  connection. The same goes when the audio of a Flex or of an SDR program over TCI has stopped and
  Nexus went back to the sound card. And an empty period is left out when Nexus was not really
  listening for FT8 or FT4 on the band: while another screen has the radio (Phone, CW, RTTY, PSK,
  JTTY, a frequency set from SSTV or APRS, a repeater or another FM channel, a satellite worked from
  the Satellites screen), with **Single decode** on, when your radio says over CAT that it was
  transmitting without Nexus, as with its microphone or from another program, and when you chose
  WSJT-X as the source but its port was taken, so Nexus decodes by itself. A period with something decoded in it still
  goes. Nexus knows only that sound came in, not where it came from. So
  two cases are still sent as a quiet band: a radio without CAT that is off while its sound card makes
  noise of its own, and the wrong sound device picked in Settings, such as an open microphone. A period you
  transmitted in carries the message you sent, any locator in it cut to four characters, its audio
  offset and, only if you
  entered your radio's **Rated power** in Settings ▸ Power and safety, its power: the level your radio reports,
  at that rated power, never your **Station power** setting. A period Nexus did not
  finish decoding, in which the dial moved, or that was already under way when you turned this on
  or when a contest ended, is left out, and so are decodes no error check
  accepted and, in a very busy period, all but the strongest 150. What WSJT-X or JTDX passes to
  Nexus is not sent. These are kept with no time limit and may be published with your callsign as
  the receiver, much as PSK Reporter shows who heard whom. Nothing is sent during a contest, Field
  Day or an Unassisted entry.
- **The server** sees your internet address, as any server does. It does not store the address
  itself: with each record, and with what your radio decodes, it stores a scrambled marker of it, the same for one address on one day.
  For about a month, though, whoever runs the server could match a marker to the address it came
  from. Cloudflare, which hosts the server, also keeps the address in its request logs for up to
  seven days.
  What the network keeps, and how to have your records removed, is at
  [openspotting.org/your-data](https://openspotting.org/your-data); questions go to
  hello@openspotting.org. To have your records removed, write there and name your callsign. What
  your radio decoded is not deleted: it is kept, with your callsign as the receiver, the times you were transmitting and that day's scrambled marker of your internet address. Only the messages you sent are taken out of it, with their audio offset
  and power.
- **Published after a test**: after each test of the score, every call made between the start of the tested version and the
  test is published without your callsign: a number in its place (the same for all your calls in
  that test), the hour, band and mode, the score, the signal report, whether a contact was made, and
  the callsign of the station you called. Published calls cannot be taken back. Someone who compares
  these calls with public reception reports, or the station you called, may be able to tell which
  number is you, and so see all your calls in that test. This is more likely while few operators
  take part.
- **Band figures** — The network also publishes band figures, and Nexus can show them in Conditions:
  which bands are likely open from your area in the next hour, the DXCC entities being heard there,
  and where you may be heard. For the band figures in Conditions, Nexus asks the server and sends
  the first two letters of your locator and, for "Who may hear me", the band, with no callsign. It
  asks while one of those boxes is on screen and for up to a minute and a half after, and about
  every 15 minutes while notices are on; sooner after a failed or late answer. Cloudflare, which
  hosts the server, keeps your internet address in its request logs with those two letters and, for
  "Who may hear me", the band, for up to seven days. Your logbook is not sent. The "New" marks
  beside entities are worked out on this computer. Nothing is asked during a contest, Field Day or
  an Unassisted entry.
- **Use the band figures**, **Stop using the band figures** — The band figures are three requests
  that carry no callsign. "Next hour by area" and the notices send the first two letters of your
  locator, about every 15 minutes. "Entities heard here" sends the same two letters, about once an
  hour. "Who may hear me" sends those two letters and the band on screen, about every 15 minutes for
  each band. If an answer fails or is late, Nexus usually asks again sooner, after a minute at first
  and then less often; if the server asks for a longer wait, Nexus waits. Each is asked while its
  box is on screen and for up to a minute and a half after; the notices keep the first one going
  while they are on. The server sees your internet address. Cloudflare, which hosts the server,
  keeps the address in its request logs with the two letters and, for "Who may hear me", the band,
  for up to seven days. Nothing about your logbook is sent. Band figures need one of the two
  switches above to be on.
- **Opening and closing notices** — A short note when a band is likely to open or close within the
  hour to an area on your watch list. While this is on, Nexus asks for band figures about every 15
  minutes while it runs, except during a contest; sooner after a failed or late answer. Opening and
  closing notices start on the first time you say yes to the band figures.
- **Last activity**, **Records sent from this window** — what happened last, its time in UTC and on
  your own clock (for example "Last sent 14:02 UTC · 08:02 local", or "Could not reach the server;
  trying again in 10 minutes"; a lost connection is never a dialog), and how many records the server
  has accepted from this window. Each window counts its own, from 0 when the count became per
  window, except a main window that had always been the only one, which kept its count. From a
  computer driving the station it reads **Records sent from the radio window you drive**.
- **Waiting to be sent** — the outbox file, `osn-calls.jsonl` in the radio window's own settings
  folder (each radio window has its own, up to 500 records; past that the oldest is dropped), shown
  exactly as it is: what you see is what is posted. **Delete unsent records** removes this window's
  file only: another radio window's records stay, and that window sends them while its own
  **Share how my calls end** is on and no contest pauses it. From a computer driving the station,
  the count, the list and the Delete are those of the radio window you are driving. With **Share
  how my calls end** off, nothing new is recorded, and records already waiting stay until you
  delete them; turn it on again and those no more than six days old are sent.
- **What your radio decodes** — how many periods, and decoded messages in them, the server has
  taken, and how many wait to be sent, in a file of their own, `osn-heard.jsonl` in the settings
  folder of that window, as each radio's window keeps its own (at most 2,000 batches, none older than about a week). They are too many to show line by
  line. **Delete unsent decodes** removes that file at once and leaves the records alone. With
  **Share what my radio decodes** off, nothing new is collected, and what waits is sent only once it
  is on again.
- **Station details sent** — what is sent about your station, read-only, exactly as it would be
  sent. It comes from your settings, with a link to **Settings ▸ You**: the network never asks you for
  your callsign, locator or anything else Nexus already knows.

---

## Other programs

The programs that work beside Nexus: those that read its decodes, those that log through it or
hand it their contacts, and those that share the radio. Each program Nexus sends contacts to is
**one line**: its name, a light and its state in words. Press the line to open its settings.

### WSJT-X and programs that speak its UDP

![WSJT-X UDP API off with UDP Address 127.0.0.1:2237, Accept requests from other computers off, and Ham Radio Deluxe logging off with HRD UDP Address 127.0.0.1:2333.](../img/manual/settings-local-apis.webp)

*The loopback feeds in Nexus 1.26.0-beta.7, at their defaults.*

- **WSJT-X UDP API** + **UDP Address** — "for JTAlert / GridTracker / loggers"
  (default `127.0.0.1:2237`).
- **Accept requests from other computers** — off by default. Off, only a program
  sending from this computer's `127.0.0.1` can answer a station (a double-click in
  its decode list), send or fill in free text, or change your grid; any other can
  still stop TX. That includes a program on this computer reached through a multicast
  address. To keep one without this switch, list one `127.0.0.1` address per program,
  with commas (`127.0.0.1:2237, 127.0.0.1:2238`). On, anyone who can reach this
  computer over the network can turn TX on and send under your call, because a UDP
  sender's address can be faked. Stop TX and a tripped watchdog still refuse them, but
  each accepted answer restarts the watchdog's clock, as in WSJT-X, so repeated answers
  can keep it from tripping. Set at the station only: a save from a remote computer, a
  backup or a profile never changes it.
- **Companion UDP address** — "Where Nexus listens for WSJT-X/JTDX in Companion
  source mode." If the port is taken when Nexus starts, usually by a logger, an alert program or a
  second Nexus, a message says so and Nexus decodes the sound from its own audio input by itself.
  Close the other program and pick **Companion** again on the FT screen, or start Nexus again:
  WSJT-X stays your choice until you pick **Native**.

### Ham Radio Deluxe logging

- **Ham Radio Deluxe logging** + **HRD UDP Address** — push each QSO to HRD
  Logbook over its QSO-Forwarding UDP port (default `127.0.0.1:2333`). HRD must
  be running, and don't also run JTAlert/QSO Relay into HRD or you'll double-log.

### DXKeeper (DXLab Suite)

Pushes each logged QSO into DXKeeper over its TCP Network Service. Enable it in
DXKeeper under *Configuration ▸ Defaults ▸ Network Service* first.

![DXKeeper (DXLab Suite): an empty DXKeeper host box showing empty = off, DXLab Base Port 52000, and Let DXKeeper do the uploads off.](../img/manual/settings-dxkeeper.webp)

*DXKeeper in Nexus 1.26.0-beta.7, disabled — a blank host is off.*

- **DXKeeper host** — "Usually 127.0.0.1 — same PC. Leave blank to disable."
- **DXLab Base Port** — the *Base Port* from DXKeeper's Network Service panel
  (default 52000). DXKeeper itself listens on base + 1 and **Nexus adds the 1 for you**,
  so the number you read off DXKeeper is the number that works.
- **Let DXKeeper do the uploads** — "Off by default: Nexus already uploads to
  LoTW / eQSL / ClubLog / QRZ, so turning this on would upload every QSO twice."
  DXKeeper ignores it for Club Log and QRZ if *Auto upload* is ticked on its own
  QSL Configuration tab — untick it there.

### N3FJP Integration (club master log)

"Each contact you log in Contest mode reaches the club's master N3FJP log the
moment you log it." Nexus fills in the form of the **N3FJP Field Day Contest Log**
(call, band, mode, class and section), so at Field Day the whole club's score
updates in real time. CQ WPX, CQ WW RTTY and the ARRL VHF contests carry their
exchange too, in the boxes N3FJP's own programs for them use (both reports and the
serial received, with N3FJP told the serial you sent; both reports, the zone and the
state or province; the grid). A QSO party, Sweepstakes or CQ WW CW/SSB contact
reaches N3FJP without its exchange: N3FJP does not publish which boxes those
programs use. Run N3FJP on the master computer and point Nexus at its IP and port.

![N3FJP Integration: an empty N3FJP host box showing empty = off, N3FJP port 1100, Use ENTER for contest scoring on, and Report my band to N3FJP off.](../img/manual/settings-n3fjp.webp)

*N3FJP in Nexus 1.26.0-beta.7, disabled — a blank host is off. Forward every QSO and Connection test come after these.*

- **N3FJP host** — IP or hostname of the master log computer. Blank = off.
- **N3FJP port** — N3FJP's API TCP port (default 1100).
- **Use ENTER for contest scoring** — on by default. Logs each contest contact with
  N3FJP's ENTER sequence, "which scores the contest — the correct path." Off
  falls back to a plain `ADDDIRECT` insert, which may not score and carries no
  exchange beyond a class and section.
- **Report my band to N3FJP** — "Tell N3FJP which band you're on (no CAT needed),
  so the club's Network Status Display band board shows this position." Off by
  default.
- **Forward every QSO** — also push **every** logged QSO, not just contest contacts,
  to N3FJP ACLog. "N3FJP dedupes, so it's safe to run alongside the contest push."
  When the other station gave a POTA or WWFF park, its number goes into ACLog's **Other1**
  field, where N3FJP's own park setup keeps SIG_INFO, and the park's name goes in front of
  "via Nexus" in **Comments** if your downloaded POTA park list has it. A contact with two
  parks sends the first. If you use Other1 for something else, expect the park number there on
  those contacts. Your own park is not sent.
- **Connection test** — **Test N3FJP** saves, then tests the TCP link. "Run this
  at the club site before the event starts."

### N1MM+ Integration

- **N1MM contact broadcast address** — host:port, UDP. "Name the port — consumers
  stack on one host, and 12060 is often already taken by another logger." Blank
  = off. An address alone sends only the contacts you log in Contest mode.
- **Broadcast every QSO** — send the contact packet for **every** logged QSO, not
  just contest contacts: point a map app such as GridTracker at the address and each
  contact plots as you log it. "One packet per QSO: this never doubles up with
  the contest broadcast." Off by default; turning it on with a blank address
  fills in `127.0.0.1:12060` visibly, rather than as a hidden default.

### TCP ADIF output (JTDX-style)

Sends every contact you log to a logger over TCP, the way JTDX does, for a logger
that listens for JTDX's feed (RadioGes RG40, for example). Enter the logger's host
and port; JTDX's default port, 52001, is filled in. It is off until you enter a host.

Each contact goes as one ADIF record, with the same Log command JTDX sends. Logging
is never held up by the logger: if it is not running, contacts wait (up to 256) and
Nexus tries again every 30 seconds. The section says whether the logger is
answering and how many contacts are waiting; a logger that refuses a contact says
so in the Connections log.

### Programs that use this radio (rigctld)

- **Share this radio with other programs** — the CAT broker: "Run a
  rigctld-compatible server so WSJT-X / N1MM / loggers share this radio THROUGH
  Nexus." Takes effect right away, no restart, and works even when Nexus is
  sharing an external rigctld. When on, it prints the address other programs
  connect to.
- **Sharing port** — appears once sharing is on. Hamlib
  NET rigctl default 4532; change it only if something else on this computer
  already owns the port.
- **rigctld TCP Port** — "Port Nexus launches rigctld on" (default 4534).

Whether a program sharing the radio this way may key it is set under
[Who else may transmit](#who-else-may-transmit); a line here says whether that is on.

### Share by TCI

- **Share by TCI**: off by default. It runs Nexus as a TCI server for programs on
  this computer (WSJT-X, JTDX, MSHV, Log4OM and others), beside the CAT broker
  above; both may be on, though not on the same port. Once saved, it shows the
  address programs connect to, `127.0.0.1:40001` (the next port in a second
  Nexus window), with **Copy**; if the port is taken, the reason takes the
  address's place. Only programs on this computer can connect, never another
  computer or a web page. When it is on:
  - **TCI server port**: 40001 unless something else on this computer already
    has it.
  - **CW macros from programs**: on by default. A logger's CW macros go out on
    Nexus's own CW keyer, at the program's speed, while programs may transmit.
  - **Spots from programs**: on by default. Programs' spots show on the band
    map and in the Phone and CW screens' band activity; a click on one only
    tunes Nexus, and clicks on spots are passed back to the programs.
  - **Programs connected**: each connection by number, with its address,
    whether it is receiving audio or transmitting, the last thing Nexus
    refused it, and **Disconnect**.

  See [Share by TCI](../rigs/tci-server.md).

Whether a program on TCI may transmit is set under
[Who else may transmit](#who-else-may-transmit); a line here says whether that is on.
See [Share by TCI](../rigs/tci-server.md).

### Contacts other programs log

- **Accept contacts other programs log**: on by default. Other programs hand the
  contacts they log to Nexus on the **Contact port** (2239 unless you change it),
  and each lands in your log: FreeDV (its QSO Logging), WSJT-X, JTDX or MSHV (their
  secondary UDP server), JTAlert or GridTracker forwards, N1MM (its contact
  broadcast) and anything that sends ADIF over UDP. Nexus reads WSJT-X's QSO Logged
  and Logged ADIF messages from any program, raw ADIF (one or a few records, with or
  without a header) and N1MM's `<contactinfo>`; N1MM's edits and deletes
  (`<contactreplace>`, `<contactdelete>`) are not read yet, so a contact changed in
  N1MM stays as it was first logged. A contact is taken only under your own station
  call (one under another call is refused, and the reason shows here), is checked
  against the contacts you logged in Nexus in the last five minutes so it is not
  written twice, takes your running POTA or SOTA activation when it names no park
  of its own, and goes to QRZ, Club Log, eQSL and your other services like your own
  contacts (held while contest mode is on). It is not sent on to WSJT-X UDP, HRD,
  N1MM or DXKeeper, so nothing comes back in. The line here says the last contact
  and the program it came from; each one also shows a short "Logged K1ABC from
  WSJT-X" message, and the contact's card says **Logged via** that program. A port
  Nexus itself sends to (its WSJT-X UDP, HRD or N1MM address) is refused, with the
  reason. Receive only: nothing sent here can key or tune the radio.
  - **Accept from devices on my network**: off by default. On, the port also takes
    contacts from private network addresses (a home network's 192.168.x.x, 10.x.x.x
    and the like), never from the internet; Windows may ask once whether Nexus may
    use the network. Anything on your network that can send to the port can log contacts, and they go on to your logging services under your call: the allowed address narrows who may send, but it is not a password, so turn this on only on a network you trust. **S.A.T. satellite tracker:** on the S.A.T., set **QSO LOG TYPE** to **Log4OM** or **HRD**, **QSO LOG IP** to this computer's address, and the port to **2239**; in Nexus, turn on **Accept from devices on my network**.
    *(The fields the S.A.T. sends have not yet been checked against a real capture.)*
  - **Only from this address**: optional, once the network is let in. The one
    network address allowed to send contacts (the S.A.T.'s, say); empty takes any
    device on your network. This computer is always allowed.

---

## Remote

Signing this station in to Nexus Remote, pairing it with a browser or another computer, and
approving the devices that connect; and Conditions on a TV on your own network. Remote access is
one card, with the older pairing and permission options
folded under **Advanced**.

### Remote access

Remote lets you use this station from a web browser. Remote streaming is a beta feature,
and access could be revoked at any time; the card says so beside its switch. The shack PC
keeps the radio and stays in charge: what you click and type in the browser goes to the
station, the browser shows what the station reports back, and your log, settings and radio
never leave this computer. The card holds the streaming switch, where the station stands with
the Remote service, and your browsers with their keys. The per-browser station controls are
folded under **Advanced**.

**Pairing.** Give the station a **Station name** and start **Pair a station**. In the
browser, sign in, enter the code and choose **Attach this station**. Back here,
compare the account ID on both screens and choose **Approve this account pairing** —
that starts the account's 14-day trial, turns Remote on, and approves the browser you
paired from. A browser streaming this station uses Nexus as you would here, transmit
included, with this approval alone. Any other browser asks with the Remote site's **Stream**
button, and Nexus asks you wherever you are in it: **Let Chrome on Windows stream this station?**,
with the browser's key. Approve it only if the key matches the one the browser
shows. **Approve** approves that browser; **Deny** refuses the request, and Escape
closes the question and answers nothing.

**Turn on Remote** opens an outbound encrypted connection. No port
forwarding is required. Pairing stays in the operating system's credential store, and
so does whether Remote is on: if Remote was on when Nexus closed, it turns itself back
on and reconnects the next time Nexus starts, with no click needed. If you turned it
off, or revoked the station's access, it stays off. A locked or unavailable credential
store leaves Remote off.

Remote can only come back after the computer itself restarts if Nexus starts too. The
first time you turn Remote on, Nexus offers to start when you sign in to this computer;
that is the **Start at sign-in** setting under Appearance, and it stays off unless you
say yes.

**What a browser may do** is decided here at the station. Approving a browser gives it
station controls, which is all a stream needs: with streaming on, they let a browser stream
this window and use Nexus as you would here, transmit included. They are kept when Nexus
restarts, until you revoke them, for as long as that browser stays approved: a browser whose
approval was revoked, or given again, starts with nothing kept. The switch under each
approved browser, under **Advanced**, limits it, or gives station controls back. Without station
controls a browser cannot stream this station.

- **Allow station controls** — tuning, band and mode changes, receiver filters and
  DSP, RF power and mic gain, decoder settings, the amplifier, and which radio is
  active. One browser holds control at a time. Revoking them also ends that browser's stream.
  A browser streaming this station logs with Nexus's own log form, as you would here.

**Stream this station from my browser** is off by default, and on Windows only for
now. With it on, a browser approved for station controls, while it holds control, can be
shown this Nexus window and operate it as you would here, transmit included, and hear the
station's receive audio. Only this window is sent: a dialog that opens outside it, such as a file picker, is not, and a
minimized window sends nothing. The browser's clicks and keys reach Nexus only, never
anything else on this computer. While a browser is attached, every transmission at the
station stops within five seconds if its connection drops, and within seven if its picture
freezes. In Phone, the browser can talk on the rig with its own microphone, at a **Mic level**
that browser remembers; see [Talk from Remote](phone.md#talk-from-remote).

**How long a browser stays approved.** Until you remove it. An approval never runs out, whether
the browser is used or not: only **Remove** on its row here, the browser
forgetting itself, or **Revoke station access** ends it. Nexus shows each one as approved until
you remove it, and so does the browser (Nexus 1.17 and 1.18 show such an approval as "Approved
until 9999-12-31 UTC"). Approvals given under the earlier rule (30 days from last use, 90 at most)
last until removed too; one that had already run out stays ended, and you approve that browser
again.

While it holds station control, a browser can press **Listen** to hear the station's receive
audio; **Volume** beside it sets how loud, and that browser remembers it. **Remove** on a
browser's row removes that one browser: every other browser and computer keeps what it has. It is
out from the press, and stays out through a restart, even if the Nexus Remote service cannot be
reached: only **Approve** lets it back in.
**Turn off Remote** only pauses: it disconnects every browser, and turning Remote on again
gives each still-approved browser back what it had, with the TX switch off. **End remote control**
does the same for everyone at once: it turns Remote off (it stays off after a restart),
disconnects every browser and every computer, and turns off Remote over this network; nobody
is approved again afterward, and turning Remote on gives each approved device back what it
had. **Revoke station controls** takes a browser's station controls away and ends its stream.
**Revoke station access**
disconnects the station and removes its Remote pairing; pair again to reconnect.

**This station's key.** Pairing gives this station a signing key of its own, kept in this
computer's password store with the pairing; a station paired by an earlier Nexus gets one the
first time this Nexus starts. The station signs every stream it answers with it, and the
Remote service records it the first time the station connects. A browser takes only a stream
this key signed, so nothing between the two can pass itself off as your station. The card shows
the key as **This station's key**, eight groups of four characters. Each browser keeps the key
the Remote service lists for this station the first time it sees one, and shows it on the
station's card the same way: compare the two, group by group. If the service later lists a
different key for this station, the browser says so, shows both keys, and connects nothing until
you press **Accept the new key** there. Accept it only if the new key matches the one shown here.
If the key is lost (the password store was cleared, say) or you want a new one, use **Revoke station access**
and pair again: a new pairing makes a new key, which each browser keeps the
first time it sees it, so compare it then. Until you do, the card says the Remote service holds a
different key for this station, and browsers refuse its stream.

Each browser has a key too, which you compare when you approve it, in the same eight groups the
browser shows. An older Nexus at the shack shows only four groups: they are the browser's first
four. Taking control, keeping it,
**Listen** and every command from a browser carry that browser's key, and Nexus takes them
only from the key you approved; **Stop TX** never needs it. A browser approved before browser
keys existed is asked for again, here, before it can take control.

**Remote over this network** lets Nexus on another computer on the same network operate this
station with no internet at all: no Remote service and no sign-in. It is off by default, and on
Windows only for now. Turned on, the station listens on one private address of this computer (a
home or club network: 10.x, 172.16–31.x or 192.168.x), and the card says where, or why it is not
listening. Only computers paired here can connect, and only from that network.

Virtual adapters and VPNs are never used: not WSL's or Hyper-V's virtual switch, not VirtualBox's
or VMware's, and not a VPN's tunnel, even one that carries all of this computer's traffic. When
more than one network is left, choose which one under **Network**; **Automatic** takes the one
this computer reaches the internet by. A picked address that goes away for a while (sleep, a new
address from the router, a cable out) is waited for, and the station listens there again when it
is back.

While it listens, other computers on that network can find the station by name ("Nexus" and the
first characters of its key, never this computer's name) through Windows' own name service.
Where Windows will not do that, the card says so: type the address the card shows on the other
computer instead, which always works. The first time it listens, Windows asks whether Nexus may
use networks: allow **Private networks** only. Nexus adds no firewall rule of its own. It reads
what the firewall says of the network it listens on, and the card says what stands in the way: a
network Windows calls Public, a question that was canceled (which leaves Nexus blocked there), a
firewall set to block every incoming connection, or one an administrator's policy sets. What it
cannot see from here is a network that keeps its devices apart, as guest Wi-Fi often does: on
one of those, other computers cannot reach this one at all.

To pair one, choose **Pair a computer**. The card shows a code, which the other computer's Nexus
asks for when you pair it with this station. Choosing **Pair a computer** is the approval:
whoever types the code within ten minutes is paired at once, with no second step here, so keep it
to yourself. A code pairs one computer, three wrong tries end it, and **Cancel pairing** ends it
sooner. Up to eight computers can be paired. Each keeps access until you **Remove** it here,
which disconnects it at once and stops anything it was keeping on the air. A paired computer
holding control uses this station as you would, transmit included, under the same rules as a
streaming browser: one controller at a time, and every transmission stops if its connection drops.

The station's network key and its paired computers are kept in this computer's password store,
apart from the Remote pairing, so **Revoke station access** leaves them alone. **Reset network identity**
(under **Network identity**) makes a new key and removes every paired computer; pair
them again afterward. **End remote control** turns this off too. Turning
it on or off, pairing, removing and resetting work only at the station itself, never through a
stream.

**Connect to my station…** is the other end of the stream and of **Remote over this network**.
On a Windows computer you operate from, it opens a Nexus window of its own that looks for your
station on this network first and, when it is not there, offers to sign in to reach it over the
internet; under **Advanced** are the stations on this computer, an address and a code. **F11** puts
the window in full screen and takes it out again. It is the window's own full screen, not the
page's, so **Esc** over the picture still stops transmitting. The browser's own shortcuts are off
in this window: F5, Ctrl+R, Ctrl+P, Ctrl+F and the like reach the page, and over the picture
they go on to the station like any other key. Links to other sites open in your browser. The
window reopens where you left it, fitted to the screens attached at the time, and a window
closed in full screen reopens at its last size. The page in this window can reach nothing in
Nexus, exactly as in a browser. On Linux and macOS, use Remote in a browser for now.

To add a station there, open **Advanced**, press **Sign in…** and sign in to Nexus Remote in
your web browser with the account
the station is linked to, or one its owner invited to operate it: the window finds the station on
your network by name (or asks for its address), checks that it is the station its owner signed in
for. A sign-in alone gives this computer nothing: the station asks for it to be approved there,
and the window says so. Once its key has been checked and **Approve** pressed at the station, a
sign-in from the station's row puts the station on this computer on its own network, with no
code, and over the internet the computer operates at once, transmit included. The station takes
this computer on its
network for 30 days from that sign-in; in the last week the window offers **Sign in again**. If Nexus Remote cannot be reached, pair such a computer
again with a code (**Pair with a code instead…**, below): the station then keeps it until you
remove it there, with no 30 days to count, and removing it on the Nexus Remote web page no longer
takes it off the station's network. Signing in from somewhere else (a laptop away from home,
a friend you invited at their own house), press **Not on this network** when the window asks
where the station is: the station is then on this computer by its name, over the internet only,
once approved at the station, until you press **Sign in** on its row once while
this computer is on the station's network.
For a station whose owner has not signed in to Nexus
Remote at the station, choose **Pair with a code instead…**: the window looks for stations by
name on your network and offers each one it finds ("Nexus" and the first characters of its key,
as the station's card shows it). Press one to use its address, or type the address the station
shows, then the code it shows under **Pair a computer** (capitals or not, spaces or not). Either
way this computer makes keys of its own for that station and keeps them in this computer's
password store, with the station's keys, the station's address and nothing else. **Stream** connects and opens the station's stream as the Remote page does, with the same
**Stop TX**, **Esc** and **F11**. It tries the address that worked last first; if the station is
not there any more (a new address from the router, say), the window looks for it by name and
connects where it is found. If the station's key ever changes (Nexus reinstalled there, or
its network identity reset), this computer refuses it and says so: pair it again. If the two
copies of Nexus are different versions, the window says which one to update. **Forget** deletes
this computer's key for that station; remove this computer at the station too. If the station
turns its hosted Remote on or off while you stream, control comes back to the station for a
moment, and the window takes it again by itself. The page in this window reaches nothing in
Nexus.

### Conditions on a TV

Serves the [Conditions](connect.md) view — the map with every layer, the panes,
live openings — as a plain web page to any browser on your own network. A shack
TV, a tablet on the bench, a phone in the garage. Nothing is installed on the
TV and nothing can be changed from it: the page is read-only, and the server
answers GET and HEAD only. The page also loads no script, font or image from the
internet, so it renders fully on a shack network with no route out — which is
where a wall display usually lives.

![Conditions on a TV: the Serve Conditions on this network switch, off, above its two notes.](../img/manual/settings-connect-tv.webp)

*Conditions on a TV in Nexus 1.26.0-beta.7, switched off.*

⚠️ **This puts your station on every network this computer is on, so read what it exposes.**
The page
carries your callsign, your grid square and the propagation picture, including
the callsigns of stations you have heard and stations that have been spotted.
It deliberately does **not** carry your log, your needs board, or the frequency
you are on — what the station is doing right now is a different thing from what
the ionosphere is doing, and only the second belongs on a wall. **Off by default.**
Anyone who can reach this computer can read the page, on any
network it is on, public Wi-Fi included; there is no password. Turn it off when
you take this computer away from home.

**Put it on the TV:**

1. Turn on **Serve Conditions on this network**.
2. Leave **Port** alone unless something else on the machine wants 7374. It is
   deliberately not the [Field Day scoreboard's](contesting-pota.md#field-day)
   port, so a club host can serve both at once.
3. Read the address off **Open this on the TV**. It fills in once the server is
   up — it says "Starting…" until then — and looks like
   `http://192.0.2.15:7374`, with your machine's own address on the network in
   place of that one. **Copy** puts it on the clipboard.
4. Type that address into the TV's browser, on the same network. That is the
   whole setup: nothing to install, no account, no pairing.
5. To take it down, turn the switch off. The port closes and the TV's
   page stops answering; refresh it there and you get a browser error rather
   than a stale display.

**If the TV cannot reach it**, work through these in order: the two devices are
on the same network and not on separated guest and main Wi-Fi; the machine's
firewall lets the port through — the first enable on Windows can pop a prompt,
and denying it leaves the page unreachable with no error on the Nexus side;
and the address is the one this row shows, not `localhost`, which on the TV
means the TV. If the row shows an error instead of an address, the port is in
use — change it.

**What the page does when Nexus is busy.** It is a snapshot of the same
propagation data the app has, fetched by the page as it refreshes. It loads no
script, font or image from anywhere outside your machine, because a shack TV is
often on a network with no route to the internet at all.

---

## Look

How Nexus looks and moves: the workspace, the theme and the colors, and what a screen reader
is told. All of it applies at once.

### Workspace

- **Layout** — Full or Simple. **Full** shows everything at once and is made for
  a desk monitor. **Simple** shows less on screen at full size, for a laptop or a
  simple job; what it leaves out is one press or one ⊞ Panels tick away, and
  nothing is removed. Simple never draws the main window below 100%. Each layout
  keeps its own boards, UI scale choice and Logbook columns, so switching back
  shows Full exactly as you left it; your boards themselves, and every other
  setting, are shared by both. The same switch is the button at the right end of
  the top bar. The layout cannot be switched while you are transmitting, or
  while a running contest holds the boards. Remembered per computer.
- **Look** — Shack, Field / POTA, Night, Contest, Big & clear or Touch: one tap
  sets several of the rows below and in **Theme** together, and the row names the
  look that is on screen, or **Custom** when your own mix matches none of them.
  **Shack** is the app as installed. **Field / POTA** turns Field mode on for
  sunlight, **Night** turns Night on; both put text size and density back to
  Normal and Standard. **Contest** (Compact), **Big & clear** (Larger text, High
  contrast, Comfortable) and **Touch** set the text size, density and contrast, and
  leave Field mode and Night as they are, so Contest works outdoors and Big & clear
  after dark. No look changes your theme, UI scale, colors, waterfall palettes or
  motion, and a Night set to **Auto** stays on Auto (a look that turns Night off
  switches off only a Night you turned **On**). Field / POTA also keeps your own
  **High contrast** choice, which is what the screen goes back to when Field mode
  goes off. Hover a look to see exactly what it sets. After a tap, **Undo** puts
  back the settings that look replaced, until you change one of them yourself.
  Nothing happens until you tap: opening Settings never applies a look.
- **Language** — the language Nexus writes in. Frequencies, signal reports,
  callsigns, grid squares, and band and mode names are never translated or
  reformatted: a dial reads the same in every language.
- **Date format** — Automatic, ISO (YYYY-MM-DD), DD-MM-YYYY or MM-DD-YYYY. How
  dates read everywhere in the app: the log, lists, status lines, and how you
  type one in the log forms. Automatic keeps every screen as it is. Your log,
  ADIF files and exports keep their own format.
- **UI scale** — **Auto (fit)** scales the whole interface to the window so
  nothing is cut off, with **Max scale** cap chips so auto never overshoots on a
  big monitor. A cap this window can't reach is disabled and its tooltip says
  why ("a larger window or monitor unlocks it"). **Manual** picks a fixed
  percentage instead. The waterfall stays sharp either way.
- **Text size** — Normal, Large or Larger. Makes every word on the screen bigger
  (Large by 12%, Larger by 25%), the decode lists, the Call Roster and the Logbook
  included, and leaves the rest of the layout at its size. UI scale above zooms
  the whole screen instead; the two combine. The numbers drawn on the waterfall
  and scope follow UI scale, and Scale digits size below. Remembered per computer.
- **Scale digits size** — 80% to 160%, 100% to start. Makes the numbers on the
  frequency scale under every waterfall and scope bigger or smaller, on top of
  UI scale, and the strip they sit in grows with them. Nothing else on the
  screen changes size. Kept with your settings.
- **Density** — Comfortable, Standard, Compact or Touch. How tightly rows and
  controls pack: Compact fits more on screen, Comfortable spaces the rows a little
  further apart than Standard. **Touch** is Comfortable with bigger places to tap
  for a touchscreen: the larger buttons grow to 48 pixels and the small chips get
  a 36-pixel box.
- **Local time beside UTC** — Off or On. On adds a second clock to the top bar
  showing this computer's local time, next to the UTC clock. It is remembered per
  computer. Logs, spots and FT slots always use UTC.
- **TX meters** — Bars or Needle. How the TX meters show power, ALC and SWR, on
  every screen that has them. Needle draws an analog meter with a peak mark that
  holds the highest reading for a second; between overs it shows the last over's
  peak.
- **Pane sizes** — **Reset pane sizes** restores the default pane widths. Pane
  layout itself is set in the cockpits: drag the dividers between panes to resize
  (double-click a divider to reset), and use the ⊞ menu to show or hide panes.

![The top of Workspace: Layout on Full, Look on Shack, Language English and Date format Automatic.](../img/manual/settings-workspace.webp)

*The first Workspace controls in Nexus 1.26.0-beta.7. UI scale, Text size, Scale digits size, Density, Local time beside UTC, TX meters and Pane sizes come after them.*

### Theme

- **Theme** — three cards, each with a line on its character: **Light**
  (pale silver front, white panels, dark scopes and meters), **Dark** (dark panel, lit
  dials and meters) and **System**. Light reads best outdoors in daylight.
  **System** follows your computer's own light or dark setting and changes when it
  does, on every computer. On Windows it is the default: until you pick a theme,
  Nexus looks the way Windows is set. On Linux, the Raspberry Pi and macOS, Nexus
  opens Dark until you pick one. A theme you picked stays picked. Earlier versions
  saved Dark for everyone who never picked one, so a computer that ran one of them
  keeps Dark; pick **System** there to follow your computer. Either way, the top
  bar's **Field** chip boosts contrast and size on top of the theme you picked.
  **Light** has the warmer, softer look that was the Silver chassis theme. If you had
  Silver chassis picked, you now see Light, which looks the same. The brighter Light of
  earlier versions is the **Bright** theme below.
  Below them are ten ready-made themes, each card with a swatch of its colors. **Rig looks**:
  Amber LCD, Green LCD and Blue VFD. **Modern**: Midnight (true black), Slate,
  Lagoon, Ember, Nebula, Paper and Bright. Paper and Bright are light themes and the
  rest are dark. Picking **Light**, **Dark** or **System** again
  goes back to a standard theme. Every theme is checked for contrast like the standard
  two: the scopes and meters stay dark, and the transmit red, the ON AIR sign, alerts,
  and the signal and Needed colors are the same in every theme. **High contrast** keeps
  its own look whatever the theme, **Night** dims each theme in its own colors, and a
  color you pick in **Colors** wins over the theme's. On a dark theme the map's land,
  sea and coastlines take the theme's colors; the light themes keep the standard light map.
- **High contrast** — Off or On. Strengthens text against its background in
  whichever theme you are using, and changes nothing else — the interface stays
  exactly the size you have set it. This is the one to reach for if the screen
  is simply hard to read. If you want bigger as well as stronger, set **UI scale**
  or **Text size** in Workspace to taste; they are independent.
- **Night** — Off, On or Auto. A darker, warmer screen for operating after dark, in
  whichever theme you use: the panels, the text and the accent color dim and warm up, and
  the meters and the frequency readout dim with them. **Auto** turns Night on at dusk and off
  at dawn at your grid square, when the sun is 6° below the horizon there. It needs your grid
  square (Settings ▸ You); until it has one, Night stays off and the row says so. The
  transmit red, the ON AIR sign, alerts, and the signal and Needed colors never change. A
  waterfall on the **Auto** palette turns Amber CRT at night; a palette you picked by name
  stays as it is. In the light theme the change is gentle, because the Needed and signal
  colors were chosen for a white page and the page can only get a little darker before they
  stop reading well; the Dark theme gives the darkest screen. With **High contrast** on, every
  word keeps at least 7:1 against its background at night. Remembered per computer.
- **Field mode** — Off or On. The outdoor switch: maximum contrast *and* larger
  type together, on top of whichever theme you are using, for reading the screen
  in daylight. It is the same switch as the **Field** chip in the top bar —
  flipping either one moves both. While it is on it applies high contrast on its
  own, so the **High contrast** row above keeps showing your own standing
  choice, and that is what the screen goes back to when you turn Field mode off.

### Colors

Pick your own color for five jobs a color does on screen, from a few choices
each. Every choice has been checked for contrast in the light and dark themes,
with High contrast or Field mode on, and on the dark displays (the frequency
readout, the meters, the waterfall's scale). Changes apply at once and are
remembered per computer, like the theme.

- **Accent** — selected chips, focus rings, your own chat bubbles. Cyan (the
  standard), Blue or Violet.
- **Readout** — the frequency digits and other readouts. Cyan (the standard),
  Amber, Green or Violet. The digits still turn red when the dial is outside
  your license privileges, whichever color you pick.
- **OK / green** — good signal, RX, confirmed. Green (the standard), Teal or
  Mint. Teal sits further from the reds, which helps with red-green color
  blindness.
- **Amber** — warnings and marginal signal. Amber (the standard), Gold or
  Yellow. In the light theme these keep the standard amber's weight on the
  page, so the change there is a shift of hue.
- **Cyan** — information chips. Sky (the standard), Cyan or Blue.

**Reset** puts a color back to the standard one; it is grayed while the
color already is. The transmit red (including the ON AIR sign), the alert
orange and the Needed colors stay fixed and have no setting, so a keyed
transmitter and an alert always look the same.

### Decode highlighting

Which meanings color a decode row, in what color, and which one wins when
several apply, the way WSJT-X's own highlighting list works. Start from a
preset: **Nexus standard** (CQ green, a message to your call red, your own
transmission yellow, a new DXCC magenta, a new CQ zone violet, a new grid
orange, a new US state teal), **WSJT-X** and **WSJT-X Default 2** (WSJT-X's two
factory tables, color for color), **GridTracker** (its roster colors) or
**Nexus classic** (the colors Nexus used before). Then switch any meaning on or
off, pick its color, and move it up or down with the arrows: a row takes the
color of the highest meaning that applies to it, and every other one still
shows as its text tag. A paler shade is the same meaning on this band or mode.
A row says so when its color cannot be made readable in the theme you use.
Picking a preset again starts over from it. By default a row shows its color
as a bar at its left edge and a faint wash, with the text in the theme's own
ink; **Classic highlighting** fills the whole row in the color instead, as
WSJT-X does (Needed on this band keeps its bars). The FT screen's Band
Activity, Rx Frequency, Call Roster, Stations and Needed on this band follow
this list. Remembered per computer.

### Screen reader

What a screen reader is told to speak. The keyboard and screen-reader labels
throughout Nexus are **always on**. The sound cues for operating by ear (the TX / RX earcon,
the decode tick, the CW turn sound and the log prompt sound) are in
[Alert sounds](#alert-sounds).

![The Settings tab list with the keyboard focus ring around the CW tab, and the CW tab's first card beside it.](../img/manual/settings-keyboard-focus.webp)

*Keyboard focus in Nexus 1.26.0-beta.7. Tab reaches the tab list and the arrow keys move along it, opening each tab as the ring lands on it. Every interactive control in Nexus carries the same ring.*

- **Announce decodes (screen reader)** — Off / Needed only (calling you / new /
  watched) / All (adds a per-cycle CQ summary). Silent without a reader running.

### Performance

- **Motion** — **Follow the computer** or **Reduce**. Reduce turns off the
  animations and fades, which also helps a slow computer (a Raspberry Pi, an old
  laptop in the field) keep up. Alerts still appear; they just stop pulsing.
  Follow the computer uses your system's own reduce-motion setting. Remembered per
  computer.
- **Use the graphics card to draw the window** (Linux only) — off unless you tick
  it. Nexus normally has the processor draw its window on Linux, because the graphics
  card's way made many laptops crawl. On some computers it is the other way around, and
  typing lags a second or so per letter: tick this there. It takes effect the next time
  Nexus starts, and holds for every Nexus window on this computer. A
  `WEBKIT_DISABLE_DMABUF_RENDERER` you set yourself where Nexus starts wins over it.

---

## Maps and waterfall

The colors of the waterfalls and scopes, and the Logbook globe.

### Waterfall & scopes

The colors of the waterfalls and scopes, the same two settings as the palette
pickers in the cockpits' scope headers — a pick here and a pick there are the
same thing.

- **Phone, CW, RTTY and SSTV** — the palette those four modes' scopes and
  waterfalls share.
- **FT8 and FT4** — the FT waterfall's own palette, separate from the others.

**Turbo** is the default for both, and a palette you picked stays picked.
**Cividis** is the color-blind-safe choice: it looks almost the same to
red-green color-blind eyes as to everyone else. **Auto** follows the theme, and
turns Amber CRT while Night is on. On one of the ready-made themes, Auto is that
theme's own palette: Amber CRT on Amber LCD, SDR Green on Green LCD, Blue on Blue
VFD, Viridis on Slate and Lagoon, Cividis on Paper and Bright, and Inferno on the
rest. A palette you picked by name never changes with the theme. Remembered per
computer.

### Map & globe

- **Logbook globe** — shows the 3-D globe above the Logbook table (on by
  default). Turn it off and the table starts at the top. Computers whose
  graphics cannot draw the globe never show it, whatever this says.

The Conditions map's own choices — the view (Globe, Flat or Beam), its layers and its
colors — are made on the map itself, and Conditions keeps a separate set for each
activity you pick there.

---

## Nexus itself

The app and this computer, rather than the station: which screens are on (Features), updates,
starting at sign-in, the windows, the logs for fault finding, this computer's own audio when it
drives a station over the network, and your whole setup in one file with the way back to a clean
slate. It used to be called **App**.

### Features

Turn sections on and off, and pick a goal profile.

![Features: the Profile chips with Custom selected, above the Core — always on card listing Operate, Logbook, Settings, Now Bar, Conditions and Needed.](../img/manual/settings-features.webp)

*Features in Nexus 1.26.0-beta.7. **Custom** is what the chip row shows once you have changed any individual switch — it is not a seventh profile you pick, it is the panel saying you are no longer on one. The core card has no switches because those sections cannot be turned off.*

- **Profile** — a goal (getting started, DX/awards, contesting, POTA/SOTA,
  6m/VHF, or **Everything (expert)**, which turns the whole console on) sets
  sensible defaults. "Pick a goal to set sensible defaults — every feature stays
  toggleable below." Hand-toggling produces a seventh chip, **Custom**, and
  switching away from Custom asks first because it discards your hand-tuned set.
  A **Re-run setup…** link reopens the first-run wizard.
- **Core — always on** — the spine (Operate, Logbook, Settings, Now Bar,
  Conditions, Needed) shows an "always on" badge instead of a toggle: a locked
  switch beside real ones just reads as broken.
- **Optional features**, grouped by category in this order: Operate, DX & Awards,
  Propagation, POTA/SOTA, Logging, System. Each row is a toggle with
  a one-line "why you'd want it". **Tempo** (under Operate) is the TempoFast/TempoDeep
  chat: off takes Tempo off the left-hand menu. Enabling a feature pulls in anything it depends
  on, and the hint names what else it will turn on.
- **Contest mode** is not here: it is at the top of the **Contest** screen and in
  [Contests ▸ Event](#event).

### App updates

Turn on **Receive beta (pre-release) updates** to have the updater offer pre-release builds — newer features sooner, but less tested; leave it off to stay on stable releases only.

### About Nexus

**About Nexus** opens the legal notices: the version you are running, whose copyright it is, that
Nexus is a modified work built on WSJT-X, with WSJT-X's own copyright notice word for word, that
there is no warranty, and that you may pass Nexus on under the GNU General Public License,
version 3. The link in it goes to the source code of exactly the version you are running. Two
buttons open the whole license and all the notices (Nexus's NOTICE file and the license texts of
the parts it is built from) inside Nexus, with no internet needed.

It is also in the **Help** menu, and on the setup wizard's first page. Over an operating screen it
keeps clear of **Stop TX** and stops nothing.

### Start at sign-in

Turn on **Start Nexus when I sign in to this computer** to have Nexus open by itself when you
sign in: through the startup list on Windows, a login item on macOS, or the desktop's autostart
folder on Linux. It is off unless you turn it on, and it changes nothing else. Nexus starts
listening, with transmit off, exactly as if you had opened it yourself.

This is what lets Remote come back after the computer itself restarts, so the first time you
turn Remote on (Remote ▸ Remote access), Nexus offers to switch this on. The offer is made
once, and your answer is remembered either way. If your computer will not let Nexus start at
sign-in, the switch stays off and says so.

### Windows

In the desktop app only; a browser has no windows of its own to reopen.

- **Reopen my windows when Nexus starts** — the pop-out windows that were open
  when you closed Nexus open again at the next start, each where you left it,
  and the main window stays in front with the keyboard (on by default). A
  window you closed yourself stays closed. The Needed board follows its own
  "open at launch" tick on its header, with this on or off, and the waterfall
  and the contest screen do not reopen by themselves.

Every window remembers its place and size either way, so a window you open by
hand goes back where it was. Nexus keeps one arrangement for each set of
monitors it has seen: a day with the laptop alone does not overwrite the shack's
layout, and plugging those monitors back in brings it back. A window whose
monitor is not connected opens on the main window's screen, and one line says
so. Remembered per computer.

### Backup & reset

![Backup & reset: Back up, Save as… and Restore… links under Back up your setup, and a red Reset all settings… link under Start over.](../img/manual/settings-backup-reset.webp)

*Backup & reset in Nexus 1.26.0-beta.7.*

- **Back up** — writes your radios, operating preferences, memory channels,
  watchlist and chase sets to a single `.json`. For a new computer, or before a
  rebuild. The file also carries how Nexus looks — the theme, colors, text size,
  density, Night, motion, the waterfall palettes and the Logbook globe — and a
  restore puts that back too; a backup made before it existed restores exactly as
  it always did. Field mode and UI scale stay with each computer. **It holds no passwords or API keys**
  — those stay in your operating system's keychain, so a
  restore asks for them again and the file is safe to keep on a USB stick, or to
  attach to a support thread. Your contact log is separate; export that from the
  Logbook.
- **Restore…** — replaces your current setup from a file written by *Back up*. It
  refuses anything that is not one of ours, by name and by schema: a partial
  restore of a mangled file is worse than a refusal, because you would believe
  you were configured when you were not. It never starts anything of the
  [Open Spotting Network](#open-spotting-network): **Share how my calls end**, **Show
  scores** and **Opening and closing notices** stay on only if they are on both here and
  in the backup, and **Share what my radio decodes** and the band figures only if they are
  on here. On a new computer, turn on what you want there yourself.
- **Reset all settings…** — returns everything to factory defaults: radios, audio
  devices, callsign, preferences. **Your logbook is not touched** (it lives
  outside the settings), and **stored passwords stay in your keychain** — clear
  those individually under **Uploads and lookups**. Confirms first, and cannot be
  undone, so back up if you have not. Use this rather than deleting
  `settings.json` by hand: deleting the file while Nexus is running resets
  nothing, because the app holds your old configuration in memory and writes it
  straight back on the next save.

### Logs for fault finding

What Nexus writes down for finding a fault. None of it is needed for operating.

- **Write ALL.TXT decode log** — WSJT-X-format decode log for GridTracker /
  loggers to tail. "Written only while this is on, and it first appears after the
  next decode." The saved path is shown, with **Reveal in folder**.
- **CI-V bus diagnostic log** — appears once native CI-V is on. Records every
  byte to and from the radio to a file in your Downloads, for hardware-only
  issues like the IC-9700 PTT flicker. Turn on, reproduce, turn off, send the
  file. It keeps running while you're on other screens.
- **Save received audio (.wav per period)** — None / periods with decodes / all
  periods. WAVs land in `recordings/periods` (12 kHz mono, ~360 KB each). "'All'
  writes ~2 GB/day of continuous monitoring — use for decoder debugging, not
  always-on."

### This computer

Shown while this computer operates a station over your own network (**Operate from this computer**
in Connect to my station…). What is set here belongs to this computer: it is kept
on this computer and never sent to the station.

**Audio** picks where you hear the station's receiver (**The station's audio**) and the
microphone you talk into when you transmit from here (**Your microphone**). Each starts on the
system's default. A device you picked that is not plugged in stays shown as not connected; Nexus
never swaps another in its place, and says why when a device will not open. **Volume** sets how
loud the station is heard here, from 0 to 42 dB over the level the station keeps for its decoders
(24 dB to begin with, as on the Remote page); it changes nothing at the station. **Microphone level**
shows your microphone while this section is open, and **Play a test tone** plays a short
note in the output you picked. The voice keyer's **Record** records from this microphone too, and
the message goes to the station's slot. Nexus opens the microphone only while something needs it.

---

## Related guides

- [Operate — FT8/FT4 digital](operate-digital.md)
- [Conditions — map + propagation](connect.md)
- [Logbook & QSL](logbook-qsl.md)
- [Contesting & POTA/SOTA](contesting-pota.md)
- Back to the [guide index](index.md)
