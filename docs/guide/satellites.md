# Satellites

The Satellites section answers "which bird can I work, and when?" for *your*
grid. It predicts amateur-satellite passes over your location, schedules your ★
birds 48 h out, plots each pass, lists the working frequencies, and — if you
have a rotator — can auto-track a bird across the sky through a pass.

Satellites ships enabled — the wizard turns everything on — and the
getting-started and 6m/VHF goal profiles both keep it. If you have trimmed
sections, switch it back on in
[Settings ▸ Nexus itself ▸ Features](settings-reference.md#features). It needs
your grid set in [Settings ▸ You](settings-reference.md#you) to compute
passes.

![The pass box for FO-29: the bird's line reading JAS-2 (FO-29), NORAD 24278, ALIVE, then a sky dome with the pass arc drawn from AOS 10° N to LOS 210° SW and a 60° elevation ring, beside a ground-track globe with the bird labeled. Under them a rise/set line, then the pass timeline reading AOS 14:09 UTC, TCA 14:16 UTC max 57°, LOS 14:24 UTC with "next pass in 9 min", and a GRID ×2 badge naming DN70 and DM68.](../img/manual/satellites-pass-column.webp)

*The pass box in Nexus 1.26.1 — FO-29 open, nothing armed yet. Fixture passes: nothing here was
computed from current orbital elements.*

## The tour

The section is laid out as a **pass console**: everything you need to work a pass
is on one screen, and you scroll only for the things you use between passes. From
a 1200×750 window upward that is literal — the dome, its rise/set readout, the
globe, the pass timeline and the log strip down to its **Log** button are all
visible at once. At 1024×768, the smallest window Nexus supports, the last inch
of the log strip sits just under the fold; see
[what fits at which window size](#what-fits-at-which-window-size) below.

![The planning column: NEXT lists JAS-2 (FO-29) and SO-50, BEST 24 H lists the same two birds' best passes, each row with the bird's class (Linear SSB/CW, FM voice) and a "Work this pass" button. Below, two tabs, Schedule — favorites, next 48 h and Sked with a station, an "Other birds overhead" chip, and the schedule: a starred row per pass with the bird, its class, AOS in UTC and local time with a countdown, maximum elevation, duration and sky path; the Status column is cut off at the right edge.](../img/manual/satellites-schedule.webp)

*The Next / Best-24 h passes and the 48-hour favorites schedule, in Nexus 1.26.1. The table is
wider than its column at this window size, so it scrolls sideways: the Needed badges, the alarm
bell and each row's **Work** button are to the right, shown in [Set a pass alarm](#set-a-pass-alarm).*

At the top of the pass box, the **arm bar** says what is armed and what it is
driving — the bird, which rig is bound, the readiness gates (pass, rotor,
transponder, Doppler, elements), the ■ that stops the track and the ✕ that closes
the bird. While a track runs, the head of the planning column names it too, with
its own ■ stop.

**Stop TX** is at the right end of the row under the top bar, and at the top right
of the Satellites window when you pop it out. It ends what your station is
transmitting, at once, as `Esc` does in both. It is not the ■ stop: that one ends
the track, meaning the rotator and the Doppler correction, and does not unkey a
transmission.

**On the left, the planning column.** *Next* and *Best 24 h* lead with the two
soonest workable passes and the two best ones, each with a ▶ Work this pass. Under
them the **48 h schedule** for your ★ birds scrolls inside its own box — the rest
of the page does not move when you scroll it — with the "other birds overhead"
disclosure pinned above it so it never scrolls away.

**In the middle, the pass column** (this is the layout on a full-size window, as
in the pictures here). The **sky dome** draws the pass in az/el with the AOS and
LOS bearings on their marks, and the **ground-track globe** sits beside it
showing where the bird is over the earth and whose grids its footprint crosses.
Under them the pass timeline. Below the pass box sit the **frequencies** (the
live Doppler-corrected dial and where you are inside the passband) and the
**transponder chooser**. Those two stay put: picking a transponder is the most
consequential thing you do here, so it is never behind a scroll.

**On the right** stand the rotator, the **log strip** and your Birds catalog.

### What fits at which window size

The console does not shrink its contents to fit; it tells you where the fold is.
Measured with a full 42-pass schedule, mid-pass, with a track armed:

| Window | Schedule rows | The whole pass set on screen? |
|---|---|---|
| 1024×768 (the supported minimum) | 5 | Almost — the **Log** button is 6 px under the fold, the note under it 36 px |
| 1280×800 | 8 | Yes |
| 1366×768 | 7 | Yes |
| 1600×900 | 7 | Yes |
| 1920×1080 | 16 | Yes |
| 1200×1390 (tall) | 24 | Yes |
| 3440×1440 (ultrawide) | 30 | Yes |

The schedule is the only thing that grows, so every pixel the rest of the console
gives back becomes another row — and the *"first ten lines"* worth of schedule
arrives at about 900 px of window height.

Two more honest notes about the 1024×768 minimum. The pass column scrolls by
about an inch to reach the bottom of the log strip — it already scrolls to reach
the Birds catalog, so this is the same flick of the wheel. And the schedule table
is wider than its column there, so it scrolls sideways inside its own box — about
an inch of it at 1024 wide, a few pixels at 1200–1280, and none at 1366 and up.

Opening the transponder chooser's **show all N** costs schedule rows — the
frequencies panel and the schedule share the column, and that is the trade the
layout is built on. It stops growing at a little over half the column and scrolls
inside itself after that, so it can never take the schedule away.

**Frequencies** for each bird are listed so you know where to listen and where to
transmit.

You can also drop a **Satellite Passes** pane into the [Conditions](connect.md) grid
for an at-a-glance next-passes list beside the map, and turn on the
**Satellites (amateur)** map layer to watch the birds move in real time.

<!-- TODO: capture screenshot — the polar plot of a pass with the AOS/LOS direction and max elevation -->

## Core workflows

### Star your favorites

Click the **⭐** on a bird to favorite it. The 48 h schedule is your ★ birds —
everything else overhead sits behind the **Other birds overhead** disclosure
above it. The ISS is the easiest first target — star it and every ISS pass over
you turns up in the schedule.

### Set a pass alarm

Arm an alarm on a pass and Nexus reminds you before AOS so you don't miss it.
(For the loud, repeating "they're on the air" style of alarm, see the
[DXpedition wake-me alarm](dxpeditions.md#set-a-wake-me-alarm) — the same alarm
machinery.)

![The right-hand columns of the favorites schedule for two passes: maximum elevation, duration, path, an ALIVE status, the needed badge, the alarm bell and a Work button. The first row's bell is lit with a −15m lead selector beside it; the second row's is dim.](../img/manual/satellites-pass-alarm.webp)

*An armed pass alarm in Nexus 1.26.1, with the schedule scrolled to its right-hand columns. The
⏰ column is per bird: the FO-29 row is armed with a **−15m** lead, the SO-50 row under it is
not. Fixture passes — nothing here was computed from current orbital elements.*

### Tune around the passband — and get back on the bird

![The Transponder chooser for FO-29: "None — leave the dial to me" selected, then Mode U CW Beacon (down 435.795 CW), Mode V/U Linear Transponder badged INVERTING (down 435.800–435.900 USB, up 145.900–146.000 LSB) and Mode U Digitalker (down 435.910 FM). A credit line reads "frequencies & status: SatNOGS DB (CC-BY-SA 4.0)".](../img/manual/satellite-transponders.webp)

*The transponder chooser for FO-29 in Nexus 1.26.1, with nothing picked yet.
Picking a row is what hands the dial to the pass.*

Working a linear bird means chasing a station across the transponder, so turn
the VFO and Nexus follows: it takes your new dial as your position in the
passband and moves your uplink to match (mirrored, if the transponder inverts).
Doppler keeps correcting around wherever you put yourself. While Nexus
steers the uplink, VFO B's digits and **SPLIT**'s **−** and **+** do not move it, and say so.

**SPLIT** itself still works. Turn it off and Nexus locks transmit, because your radio would transmit
on the satellite's downlink. Turn it off while you hold PTT and your over normally goes on, on the
uplink, until you let go; transmit locks after it. From Nexus Remote or a second computer such an over
can end at once. Turn it on again and Nexus sets the uplink as it
is now, for where you are tuned in the passband. "No uplink, no transmit" below says what else opens
the lock. Tuning the dial in Nexus rather than at the radio also turns the split off: press **SPLIT**,
or wait a few seconds for the next correction, which sets the uplink again. Tune in Nexus while
you hold PTT and your over ends at once: let go, and press again when the lock is gone.

A radio that cannot receive the bird is never steered. When it is the station's
only radio (an HF rig and a 70 cm bird, say), the pick says the radio doesn't
cover the bird and holds nothing, so FT8 and the rest of the app carry on as if
nothing had been picked. With a second radio enabled the bird is held as before;
Doppler leaves the HF rig alone for the whole pass and works it on the radio that
covers the bird. A radio whose coverage Nexus has not read yet is treated as able
to receive the bird.

**Pick another bird during a pass and you work that one.** Its downlink, mode and uplink replace
the old bird's, by a click on its transponder or by **Work this pass**. Only the transponder you are
already working keeps, to the end of the pass, the frequencies the pass began with.

**No uplink, no transmit.** While a satellite is picked and the radio is on its downlink, or near it,
Nexus transmits only once the radio has taken the uplink. Whatever took the uplink off the radio
(it was refused, you turned SPLIT off, or you tuned by hand), transmit
locks and says so: your next over would go out on the wrong frequency, usually the satellite's own
downlink. You go on hearing the bird, and Doppler follows it. "Near" is about 24 kHz on 2 m and 32 kHz
on 70 cm, on top of the transponder's passband.

To open transmit again:

- **Turn SPLIT on.** With a satellite picked, SPLIT is its uplink, corrected for Doppler as it is now.
  The next Doppler step asks for the uplink too. Doppler only runs while the pass is up.
- **Let the bird go** (**None — leave the dial to me**), or tune away from it.
- **Turn Doppler correction off**, or set **VFO mapping** to "Downlink only": the uplink is yours then.

The end of the pass opens it as well. If the radio **refused** the uplink, **SPLIT** on only tries it
again, and the words on the screen name the other ways out. A radio that takes no split command at all
stays locked after them, until it confirms that its split is off: the CAT status says so. An uplink
outside your license does not lock transmit. Nexus never asks the radio for it, says so, and leaves you
on the dial: your next over goes out there, usually on the satellite's downlink, if your license
covers that frequency.

If you switch split off on the radio itself, Nexus notices within a few seconds on radios that report
it over CAT. It does not look while you transmit: an over or a CW message that is already on the air
goes on to its end, on the downlink. An IC-910 does not report it, and nor do radios worked through OmniRig or TCI. There, turn SPLIT off
in Nexus instead.

**Setting the uplink on the radio yourself?** On an IC-9700 or IC-9100 in its satellite mode Nexus
asks the radio and leaves transmit open. An IC-910, or an IC-905 through Hamlib, cannot be asked,
and an FT-991, TS-2000 or FT-847 cannot carry the VFO mapping "Main = downlink, Sub = uplink": set
**VFO mapping** to "Downlink only". Nexus then drives only the receive side, and transmit stays
open. There is one VFO mapping for the whole station, so this also stops Nexus setting the uplink on
your other radios until you change it back.

**Changing to another radio and back during a pass** sets the bird's uplink again, and transmit
opens once the radio has taken it, normally within a second.

**Pick a bird while you transmit and it waits.** Nexus sends the radio nothing of the new bird
until you stop: your over goes on where it is, and the **Radio** line reads *waits until you stop
transmitting*. When the key goes up, the downlink, the mode and the uplink go out together, ahead of
your next key. After a CW message, and after an over keyed by VOX, that is one second later, because
the radio holds its own transmitter on a little longer; a radio set to a longer hang time that does
not report it over CAT is not waited for. If the radio turns out not to cover the new bird, a notice
says so.

Until then Doppler keeps correcting the bird you are working, unless you press **Work this pass** on
the new one. Nexus follows one pass at a time, so from there the old bird's Doppler stops for the
rest of your over. The last pick wins. A change of mode, or opening the SSTV, JS8 or APRS screen,
does not cancel it. **None — leave the dial to me** does, and it also lets go of the bird you are
working, at once: there is no way to cancel only the one that waits. To stay with the bird you are
working, pick its transponder again. If the radio stops answering while a bird waits, or Nexus
stands still for more than 5 seconds, the waiting bird is dropped and a notice says so. A radio that
always reports it is transmitting keeps the bird waiting for as long as it says so.

Nexus can only wait for a key it can see: its own, and
the radio's microphone or key where the radio reports over CAT that it is transmitting. On a radio
that does not report it (one keyed through an RTS or DTR line that Nexus does not drive, for
example), and for about a second after you press the microphone, a pick still goes out at once, so
pick between overs there.

![The Frequencies and Transponder box during a pass. Frequencies: a Doppler block naming Mode V/U Linear Transponder, INVERTING, with downlink 435.85650 MHz −6.90 kHz and uplink 145.94240 MHz +2.30 kHz, and a Passband block reading "inverting — tune up, transmit down" over two bars on a ±50 kHz scale with the downlink and uplink markers. Transponder: the chooser with the linear transponder picked, and two notes under it.](../img/manual/satellites-doppler-passband.webp)

*The passband readout in Nexus 1.26.1 on a **simulated** FO-29 pass. **DOPPLER** prints each
leg's corrected dial and its shift. **PASSBAND** draws where you are sitting inside the
transponder — downlink marker above, uplink below, on a ±50 kHz scale from the passband center
— and says in words which way an inverting transponder moves. The transponder chooser beside it
is the pick the readout follows. The pass, the shifts and the marker positions are fixture
values: no elements were propagated and no radio was tuned.*

Tune *outside* the passband and that stops — you've left the transponder as far
as Nexus can tell, which is the right call, because the alternative is dragging
somebody's uplink to a passband edge because they QSY'd to 20 m. **Lock on**,
on the **Dial** line in the arm bar at the top of the pass box, puts you back: it re-runs the
transponder pick you already made, so the radio, the band and the mode all come
with it, and you land in the middle of the passband again.

It is there from the moment you pick a transponder — that pick tunes the radio
straight away, so the dial is live long before you arm a pass, and the way back
is live with it. It sits with the line that names the rig, and it is there
whether the pass is armed or not and whether or not the bird is up. The one
state it is absent in is the one where it would have to guess: with no
transponder picked there is nothing to put you back onto, and choosing one for
you would be choosing your uplink.

![The Dial line of the readiness rail: "moved off the transponder? put the radio back on the bird", a Lock on button, and the ✕ that closes the bird at the right edge.](../img/manual/satellites-lock-on.webp)

*The **Dial** line in Nexus 1.26.1 — the way back onto the bird, and the whole of it. Simulated
pass.*

### Log the contact without leaving the pass

Where the log strip sits depends on the window: on a laptop-wide window it is in
the pass column under the pass box; from about 1800 px wide it stands in the
right-hand column with the rotator and the Birds catalog; on a narrow window it
is a box of its own under the schedule. It is the same log strip the Phone and CW cockpits use, with the same callbook lookup,
the same recall card and the same prior-contact history. It is there whether or
not a pass is armed, and it stays there after the bird sets, so you can catch up
on a contact once your hands are free.

![The Log this QSO strip: Call with Lookup and Card, Sent and Rcvd reports, Grid, Name, Clear, QTH, State, Country, Comment and Notes, a "Log a contact from another radio" disclosure, the line "Logs to the shared logbook as SSB · 70cm · 435.856 MHz", the Log button, and a one-line note under the panel.](../img/manual/satellites-log-qso.webp)

*The log strip in Nexus 1.26.1 during a simulated FO-29 pass. It takes the ordinary QSO fields
and logs at the dial named above the **Log** button (`SSB · 70cm · 435.856 MHz`). The note under
the panel is one line by design, at every window size; hover it for the full text, which says when Nexus tags the contact as a satellite
QSO, which the rest of this section covers. No ADIF
was exported and inspected for this capture.*

**Nothing you do in the section can take a half-typed contact away from you.**
Closing the bird with ✕ or Escape, clicking a different bird, arming a pass, AOS
arriving, or Nexus losing its connection to SatNOGS mid-pass all leave the form
exactly as you left it. (Through 0.28.1 they did not: the strip lived inside the
bird's detail card, so any of those wiped what you had typed.)

Type the call and press Enter **twice**. On a call the strip hasn't seen yet the
first Enter runs the callbook lookup and fills the name and QTH; the second one
logs. (Once the name is filled, one Enter logs.) The band, frequency, mode and
time come from where you already are, and the report defaults to the one for
that mode. Working a bird from a rig Nexus isn't connected to? Open **Log a contact from another radio**
in the strip and set the band, frequency, mode and
UTC time by hand.

**The grid goes in the Grid box, beside the two reports.** Satellite work is
grid-for-grid, so type the square he passed you — it sits with the reports because
that is when you hear it. It is the one field the callbook regularly gets wrong for
satellite work — a rover or a portable operator gives you where he *is*, and his
callbook says where he lives — so the box wins: a lookup fills it only while it is
blank and never overwrites what you typed. Clearing it and running the lookup again
gets you the callbook's square back.

Nexus takes a **4-, 6- or 8-character** locator: `DM79`, `DM79XA` or `DM79XA25` —
every length ADIF's grid field carries, so all three upload. Case doesn't matter,
it uppercases as you type. Anything else — a half-typed `EN5`, two squares in one
box — is **refused**: the **Log** button goes dead and the line above it says which
forms it takes, until you fix the square or clear the box. It refuses rather than
quietly dropping what you typed, because a QSO record is permanent and a wrong
square is not a missing grid but a grid credited to a square you never worked. A
blank Grid box is not an error.

A callbook answer that is not a locator never lands in the box at all — nothing you
did not type can put the **Log** button out of reach in the middle of a pass.

The box is in this section only for now. The Phone and CW strips do not have one
yet: it costs each of them a wrapped line, and there was no room to spend on that
here. It is still on the table.

**There is no park row here.** POTA and SOTA are a terrestrial exchange, and the
Phone and CW strips still carry the picker and the park search. This section asks
the same strip for a *satellite* exchange, so that row isn't built here — one
fewer thing between the Doppler readout and the sky dome in this column.

**It tags a satellite contact for you.** This is worth being plain about,
because it decides whether a contact can ever earn satellite credit. LoTW
recognizes a satellite QSO by two ADIF fields:

- `PROP_MODE=SAT` — the propagation mode.
- `SAT_NAME` — the satellite, spelled the way LoTW spells it (`AO-7`, not
  `AO7`).

**Nexus writes both, automatically, when the contact was really through the bird.**
Log a QSO while a transponder is held — or after the bird sets, until you
pick another transponder or restart Nexus — **and the record's frequency sits in that bird's downlink passband**
— half the passband width either side
of center, plus 20 kHz for residual Doppler and FM fine-tuning — and the
record gets `PROP_MODE=SAT` plus the LoTW-spelled designator (`SO-50`, parsed
out of the catalog name `SAUDISAT 1C (SO-50)`). Always as a pair, because TQSL
refuses a half-tag in either direction and one lone field wedges the whole
upload batch. The passband check is what keeps an ordinary HF contact, made
while a bird is still held from an earlier pass, from being mistagged — a 20 m
QSO with a UHF bird still picked is untouched. Records that arrive already
carrying either field — a foreign import, or one you repaired — are kept
verbatim: the stamp writes into blank fields only, and never edits, completes
or strips what is already there.

It is the same stamp wherever the contact is logged from, because every log
path in Nexus runs through one writer. Working a bird on the mic from the
Phone cockpit with the transponder held gets the same pair.

**The ISS is tagged as `ARISS`**, the name LoTW lists it under. Its catalog name
(`ISS (ZARYA)`) carries no designator, so Nexus carries LoTW's spelling for it as a
known fact rather than deriving one. A bird whose name LoTW does not list is still
logged untagged — a `SAT_NAME` LoTW does not recognize gets the whole record
rejected at signing.

The note under the log strip says the same, and the Awards screen's **Sat VUCC**
card notes the tagging too:

![The Sat VUCC award card: 0 of 100, with the notes "100 more to confirm · 1 grids worked · Sat DXCC 0 confirmed" and "Pass contacts are tagged automatically when logged on the bird's downlink (the ISS as ARISS, its name on LoTW)".](../img/manual/awards-sat-vucc.webp)

*The Sat VUCC card on the Awards screen in Nexus 1.26.*

#### Where a pass contact ends up

This heading used to read "one thing this strip does not do yet", and the list
under it is now empty. All three entries closed: satellite tagging and the mode
fold on data tiers on 2026-08-10 — on a digital section the strip records your
tier's own mode, `FT4` on an FT4 pass, never `SSB`, except that once you work a
linear bird from this screen it says SSB (FT8 and FT4 log their own contacts) —
and Field Day below.

**The strip keeps the bird's mode when the pass is over**, and a call you have
typed keeps the mode it was typed on. If Nexus does not tune the radio for the
bird (Doppler correction is off, or you work it on another radio), the strip
starts on SSB after RTTY, PSK, JTTY or CW: use **Log a contact from another
radio** to log another mode.

**A contact you made on the CW, RTTY, PSK or JTTY screen is logged in that mode.**
Pick the bird, open the screen, work the station and come back here: the strip
says the screen's mode with report 599, during the pass and after it, as **Log
QSO** in the Logbook does. Pick the next bird, or tune away in Nexus, and that is
over. It is over too if you open an operating screen after the pass: log the
contact first.

**The next contact by voice is SSB or FM again.** Nexus knows it from the
radio's own PTT: press the microphone here, on the Satellites screen, before you
type the call. **Lock on** after you worked another band in between starts on SSB
or FM too, so log the older contact first. If your radio does not report its PTT
to Nexus, the strip stays on the mode of the CW, RTTY, PSK or JTTY screen you
opened after you picked the bird: open Phone for a voice contact, or set the mode
under **Log a contact from another radio**.

**Your satellite grids land where they belong.** A tagged pass contact counts
toward the **Satellite VUCC** totals on the Awards screen and the satellite
needs board — and never toward the terrestrial per-band grids ARRL excludes
bird QSOs from. An untagged contact (a bird LoTW does not list, or an import without the
fields) still lands in the terrestrial tracker for its band; hand-add both
fields to move it.

**During Field Day, this strip logs to the contest log, on the bird's band.**
It switches to the Field Day entry — call plus class and section, sharing the
same dupe check as every other position — exactly as the Phone and CW strips do
while a session is running.

The band is the one thing it does differently, and it is what the old caveat
here was about. Everywhere else in Nexus the FD log stamps each contact with the
band the radio is on *at the moment you type it*, so a 70 cm pass written up
afterward went into the contest log — and out to N1MM or N3FJP — on whatever
band you had since moved to. Here the band, the frequency and the satellite tag
come from the transponder you were holding. **You can work the pass with both hands on the rotator and log when the bird has set.**
If you had no transponder
held and none from an earlier pass, there is nothing to take a band from and the
contact files on your dial like any other.

Field Day's own exchange replaces the grid box while a session runs: on FD you
are copying a class and a section, not a grid. Outside Field Day the strip is
unchanged.

**A bird counts as its own band, so nothing you work on it is a duplicate of anything you worked on the ground.**
ARRL's rule is that satellite contacts are
listed separately on the summary sheet as a separate band, and Nexus's dupe
check follows it: work a station through RS-44 and again on 70 cm terrestrially
and both count, and the same station through two different birds is two
contacts. Work them twice through the *same* bird on the same mode and the
second is refused, as it always was.

**Through an FM bird you get one contact per station, whatever the mode.** ARRL
limits a single-channel FM satellite to one completed QSO, so the mode drops out
of the dupe check for SO-50, AO-91, the TEVELs and the packet digipeaters. A
*linear* transponder is not limited that way and Nexus does not pretend
otherwise — RS-44 on SSB and again on CW is two contacts. Nexus tells the two
apart from the satellite catalog's own record of each transponder, not from a
guess about its passband.

**The 100-point satellite bonus is on the checklist.** ARRL pays it for
completing at least one satellite QSO during the period. It is a box you tick,
like the other fifteen — Nexus does not tick it for you, because every Field Day
bonus is something you claim on your own summary sheet. One bonus however many
birds you work: ARRL pays nothing extra for contacting different satellites.

**If you ran 0.24.0 through 0.27.x, check your log.** In those versions a
contact logged while a transponder was held picked up `PROP_MODE=SAT` and a
`SAT_NAME` taken from the *catalog* name of the bird — "SAUDISAT 1C (SO-50)",
not "SO-50". LoTW does not recognize those, and the hold is only handed back
when the pass ends (a transponder picked without arming a pass is never handed
back at all), so ordinary contacts made afterward were tagged too. Nexus no
longer writes any of it.

Existing records are left exactly as they are. Nexus will not rewrite contacts
you already logged: some of them really were satellite QSOs that want the name
corrected, and some were terrestrial contacts that want the tag gone, and
nothing in the record tells the two apart — only you know which pass you were
actually on. So the repair is yours to make, one contact at a time — but you
make it in the Logbook now, not in a text editor.

Open the Logbook and find the contact. Its row carries a **SAT▸** menu beside
the QSL one. Pick a satellite to set — or correct — the name, or pick **Not via satellite**
to take the tag off a contact that never earned it. Both ADIF fields
move together either way: `PROP_MODE` and `SAT_NAME` are written as a pair and
removed as a pair, because TQSL rejects a record carrying one without the other
and one rejected record can take a whole signed batch with it.

The menu offers only the satellites LoTW accepts, which is why it is a list and
not a box you type into: TQSL matches `SAT_NAME` against its own designators and
refuses anything else — `AO7` where it wanted `AO-7` — and a logged contact is a
permanent record of whatever you typed. A bird Nexus cannot name still cannot be
named from inside it; that is the same fail-closed rule the automatic tagging
follows.

**Why the tag is not on the edit form.** The row's ✎ form carries neither field,
and it stays that way on purpose: an edit that leaves a field blank *preserves*
what is stored, so fixing a busted callsign cannot silently strip a satellite
tag off a record that earned it. A blank box on that form would have to mean
"leave this alone" and "clear this" at the same time. Removing a tag is a
decision, so it has its own menu entry and cannot happen as a side effect of
saving the form.

### A contact logged on the S.A.T. tracker

If a CSN S.A.T. tracker runs the radio, its logged contacts can land in the Nexus log by
themselves. **S.A.T. satellite tracker:** on the S.A.T., set **QSO LOG TYPE** to **Log4OM** or **HRD**, **QSO LOG IP** to this computer's address, and the port to **2239**; in Nexus, turn on **Accept from devices on my network**. Each contact keeps the satellite, propagation mode and uplink and
downlink frequencies the S.A.T. sends. Anything on your network that can send to the port can log contacts, and they go on to your logging services under your call: the allowed address narrows who may send, but it is not a password, so turn this on only on a network you trust. See [Accept contacts other programs
log](settings-reference.md#contacts-other-programs-log). *(The fields the S.A.T. sends have not yet
been checked against a real capture.)*

### Pin the radio a pass uses

On a multi-radio station the readiness rail names the rig a pick routed to, and
the band and mode class it routed on. If two rigs cover the downlink, the pick
goes wherever your routing says — which is usually what you want, and sometimes
not. **🔓 pin this radio** holds the pass on the radio you are on: it stays 🔒
pinned until you click it again, and no pick hands the bird to another rig
meanwhile. It is the same switch as the 🔒 beside the radio selector in the top
bar, put where you are working the pass. Pinning does not re-tune anything — it
decides where the *next* pick lands.

![The Radio line of the readiness rail: Radio 1 · 70cm · SSB, then a pin this radio button with an open padlock.](../img/manual/satellites-radio-pin.webp)

*The readiness rail's **RADIO** line in Nexus 1.26.1: the rig the pick routed to, the band and
mode class it routed on, then **🔓 pin this radio**, which reads **🔒** once set. Staged
configuration — the radio does not exist, and nothing was tuned.*

### Auto-track with a rotator

1. Configure your rotator in
   [Settings ▸ Radio ▸ Rig & CAT](settings-reference.md#rig--cat) — pick
   your model and its COM port and Nexus runs the control daemon for you. No
   hardware? Pick the **Dummy (testing)** model, or run `rotctld -m 1` and point
   Nexus at `127.0.0.1:4533` to watch it work.
2. **Arm rotor track** on a pass. Nexus slews the rotator to follow the bird
   across the sky through the pass; the compass shows the track, with °T and °M
   side by side, and a STOP control halts it.

The section is read-only until you arm a track — it won't touch your rotator on
its own.

**If the rotator stops answering mid-pass**, Nexus gives up on it rather than
hammering it for the rest of the pass — and gives up on *only* it. The pass
carries on: your transponder stays picked, Doppler keeps correcting the radio,
and the sky dome keeps showing where the bird is so you can turn the antenna
yourself. The track says so plainly (the badge and the readiness rail both read
"rotor stopped answering") and stops showing commanded angles, because it has
stopped commanding anything. The rotor strip in a cockpit header keeps naming
the bird and the ■ that stops the track, beside the dim "ROTOR —" for the mast.

At LOS that pass still sends one stop, in case the controller came back — but it
will **not** park or go to ready, even if you configured one. The pointing was
handed to you, so the antenna stays where you left it.

## Honest limits

- Passes are computed for your grid — **set your Maidenhead locator** first or
  the predictions can't run.
- The bird list is **not everything in orbit** — it is the amateur population:
  satellites with an amateur transmitter on record. It runs to a few hundred
  birds and the number moves with the catalog, so read it off the header
  line rather than from here. That line — "372 birds · 1 past 14 d · 39 sit
  out past 30 d" on the day these screenshots were taken — counts every bird
  with a readable element epoch, then how many of those are drifting and how
  many are held out past the 30-day ceiling. The **Birds** catalog heading
  further down carries a *different* number, and the difference is the
  held-out ones: it counts the birds Nexus can actually place, plus any ★ of
  yours it could not.
- Rotor auto-track drives an **az/el** rotator through Hamlib `rotctld`
  (elevation is followed through the pass; an azimuth-only rotator is detected
  automatically and driven in azimuth alone); test it with the Dummy model
  before you trust it on real hardware.
- **The tone of an FM bird goes to the receive VFO on most radios.** With the
  uplink on VFO B or the Sub, set the bird's CTCSS tone there by hand; the CAT
  line says so and names the tone. On an **FT-991** Nexus copies VFO A, with
  the tone in it, to VFO B at each FM bird you pick, which overwrites what VFO
  B held. That has not been confirmed on a real radio yet, so check the tone
  on VFO B before you transmit. Have the radio on a VFO, not on a memory
  channel: there nothing is copied, and the CAT line tells you to set the tone
  by hand. When the radio leaves Nexus's question unanswered, transmit waits
  about two and a half seconds. If it never answers, you can wait for most of
  ten seconds at every new FM bird. Then the CAT line tells you to set the tone
  by hand. (Right after a voice memory that line may go on saying that the
  radio is keyed by something else.) A PTT you hold meanwhile never goes out
  with the last bird's tone: it is dropped, transmit goes off and the screen
  says why. Set the tone on VFO B, turn TX on and press again; that press goes
  out with the tone VFO B has then. Otherwise a PTT you hold goes out within
  ten seconds of the press, or is dropped in the same way. An FT-991 keyed by
  RTS or DTR on its CAT port is not copied either: set the tone by hand there
  too.
- **An over that a lock cuts needs a new press.** If transmit locks while you
  are on the air (the uplink is lost, for instance), the over ends. When the
  lock opens, a PTT or Tune you still hold does not key again: let go and press
  again.

### Where does the bird list come from, and what does a bird's status mean?

The list is **derived, not copied**. It starts from the
[SatNOGS database](https://db.satnogs.org) — the community record of which
satellites carry which transmitters — and keeps every satellite with an
amateur transmitter: one SatNOGS labels *Amateur*, or one transmitting in an
ITU amateur-satellite allocation (the band test is what keeps SO-50, whose
transmitters are all filed as "Unknown"). Orbital elements for those birds are
then assembled from three sources, freshest epoch winning: CelesTrak's
`amateur` group, CelesTrak's `satnogs` group, and the SatNOGS element service.
That last one matters — it is the only source for a bird still cataloged
under a placeholder number, and for birds CelesTrak has no elements for at all.

The list is rebuilt every six hours by the project's mirror, so **a bird going on or offline reaches you within six hours of SatNOGS recording it**
— no app
update needed.

#### Weather satellites that send pictures (receive only)

The list also has the weather satellites that send pictures on 137 MHz, marked
**receive only**. They come in by a rule, not by a list of names: SatNOGS has a
working picture transmitter (LRPT or APT) for the satellite between 137 and
138 MHz, and CelesTrak lists the satellite as operational. In December 2026 that
is Meteor-M2 3 and Meteor-M2 4. When the data changes, the list follows, so one
that stops leaves the list, also when you had starred it.

- **You get their passes, track and Doppler on receive**, as for any bird: open
  one and pick a downlink under **Transponder**. A radio that cannot tune
  137 MHz is not sent there, and Nexus says so.
- **There is nothing on them to transmit to, so Nexus does not transmit while
  one is picked**: no PTT, Tune or ATU, no message in any mode, and no key from
  another program that shares the radio. That holds wherever you tune, for as
  long as it is picked, and the reason is shown where you press. To transmit
  again, pick another satellite, or let it go with **None — leave the dial to
  me**. It is also let go when the pass you work ends, and when Nexus restarts.
  Picked during an over, it waits until the over ends.
- **Picking one sets no uplink**, no SPLIT and no tone, and takes off the uplink
  of the bird you had before.
- **Nexus does not decode the pictures.** That takes a receiver and a program
  made for them.
- **They stay out of your way.** They are never offered as the next pass, in
  **Other birds overhead** or in the pass lists, and Nexus never stars one for
  you. Star one yourself, and its passes are in your schedule and can carry an
  alarm.

#### Four separate facts, and none of them is "you can work it"

A bird's row can carry up to four different claims, and they answer different
questions. Read them apart:

1. **Orbital status** — what the catalog says about the object itself. The
   chip beside a bird's name is that word.
2. **Elements** — whether Nexus has orbital elements for it, and how old they
   are. No elements means no position, no pass, no Doppler.
3. **A predicted pass** — geometry, computed from those elements. It says the
   object will be above your horizon. It says nothing about what is aboard.
4. **A transponder** — whether the catalog lists a working amateur
   transmitter, and on what frequencies. This is the only one of the four that
   bears on whether there is anything to work.

**A bird in orbit with a predicted pass overhead can still be silent.** That is
not an edge case: SatNOGS marks amateur payloads dead all the time while the
object itself keeps orbiting for years. Open the bird and look at its
**transponder** list before you plan a pass around it — "no transmitters
listed for this bird (SatNOGS DB)" is the answer that matters.

#### What the status chip says

Nexus does not invent a status. It prints what the catalog reported, and it
knows four of SatNOGS's own words:

- **alive** — in orbit. A bird that is alive *and* has a working amateur
  transmitter gets **no chip at all**: nothing to flag.
- **silent** — alive in orbit, but the catalog lists no working amateur
  transmitter any more. The pass geometry would still be real; there is
  nothing to work on it.
- **dead** — reported silent.
- **re-entered** — gone. Kept in the list for six months after re-entry, so a
  favorite that stops working has a row that says why, then dropped.
- **pre-launch** — on record but not yet deployed. Nothing to work yet.

**Anything else the catalog sends is printed as it arrived**, in the amber
"we cannot judge this" style, with the tooltip "SatNOGS reports this bird's
status as …". That is honest rather than tidy, and it is what you will
usually see: in 1.10.3 the mirror is serving `in orbit`, which is not one of
the four words above, so **every** bird in the catalog is chipped `IN ORBIT`.
Read that chip as "the catalog said something Nexus does not recognize" —
**it is not a report that the bird works.** Two more chips are Nexus's own,
about its data rather than the bird: **no elements** and **stale elements**.

Only birds with elements can be placed, so a bird without them shows in the
list with its status and "no elements" rather than a position. **Your ★ stays put either way**
— a bird that dies never vanishes out from under its star,
and search reaches the whole catalog so you can always find it to unstar it.

### How current are the elements?

Every prediction runs on orbital elements (TLEs), and elements decay: a fresh
set predicts a pass to the second, an old one drifts — and pointing and
Doppler drift with it. Nexus keeps the elements current for you and tells you
plainly when it can't:

- **Where they come from.** Elements refresh in the background a few times a
  day from the project's mirror described above (CelesTrak data courtesy of
  Dr. T.S. Kelso; population and status data from SatNOGS / Libre Space
  Foundation, CC BY-SA 4.0); the mirror exists so a fleet of installs never
  hammers the sources. If the mirror itself is unreachable for a day, Nexus
  falls back to fetching CelesTrak's amateur group directly — a shorter list
  of 97, with every other bird keeping its row marked "no elements" until the
  mirror is back. The Satellites section and Settings ▸ Satellites ▸ Orbital elements show
  the age, fetch time and source. **Update now** forces a refresh; **Import from file**
  loads a downloaded TLE/keps file — the path for offline shacks
  and brand-new launches no source carries yet.
- **Past 14 days** the age is badged stale, and arming a pass asks first —
  refresh right there, or arm anyway with your eyes open.
- **Past 30 days** SGP4 accuracy is genuinely gone, so anything that would
  move the radio or rotator refuses — naming the bird and the age — rather
  than drive the antenna off a fiction.
- **A pass runs on the elements it armed with** (a pass is minutes long; a
  mid-pass swap would jump the antenna). The readiness rail shows the age of
  the frozen set.
- **Renames don't orphan your stars.** CelesTrak occasionally renames a bird;
  your ★s, alarms and schedule keep working because Nexus remembers the
  catalog number behind each name.
- A bad or empty download never replaces a good cache, and nothing waits on
  the network — Nexus serves the best elements it has and refreshes behind
  you.

## Related guides

- [Conditions — map + propagation](connect.md) (Satellite Passes pane, live map layer)
- [SSTV](sstv.md) (ISS SSTV auto-arm: at AOS, with SSTV or Satellites open, Nexus
  tunes 145.800 FM and arms the decoder for you)
- [Settings reference](settings-reference.md) (rotator setup)
- [DXpeditions](dxpeditions.md) (the same alarm machinery)
