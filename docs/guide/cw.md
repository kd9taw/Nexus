# CW

The CW screen is a casual, ragchew CW station in software. It is deliberately scoped: you
key every message yourself, and there is no auto-sequencing. What it gives you is a
keyboard keyer with F-key macros, a live CW decoder so you can read the other station,
on-the-fly speed control, a zero-beat scope and light, the band's spotted stations on the
dial, and your license privileges enforced. You can call CQ and hold a conversation
without a paddle, and without copying by ear if you'd rather not.

CW ships enabled — the wizard turns everything on; there is no mode picker to
miss it in. No goal profile enables it, though, so if you pick one in
[Settings ▸ Nexus itself ▸ Features](settings-reference.md#features), switch CW
back on there — or take **Everything (expert)**, which includes it.

CW is in the **Operate** area: click **Operate** in the top bar, then **CW** in the row
under it.

![The CW screen in its Console arrangement on 20 m.](../img/manual/cw-cockpit.webp)

*CW on a 1920×1080 window, in Nexus 1.26.0-beta.7. From the top: the screen's tools, the
radio (bands, mode, filter, speed and pitch, meters, the two VFOs, the tuning row and the
scope), the transmit strip, the panels with Decode first, and the dock with the macro
keys, the send line and the log line. The calls are placeholders.*

## The tour

CW is drawn like every other operating screen: the radio at the top, the
**transmit strip** under it, your **panels** in the middle and the **dock** at the foot. The macro
keys, the send line, Tune and Stop TX belong to the strip and the dock. They are not
panels, so nothing you show, hide or move can put them out of reach. The frame, the
screen's tools, the bands, the two VFOs, the tuning row, the transmit strip and the log
line work exactly as they do on [Phone](phone.md#the-tour), and are described there. This
tour covers what is CW's own.

### Console and Strip

**Auto | Console | Strip** in the row under the top bar picks the arrangement, as on
Phone. In the **Console** the left column holds Bands, Mode, Filter · DSP and, at its
foot, **Levels**, which on CW is your speed and pitch. In the **Strip** band, mode, meters
and the two VFOs stand in one row, the scope takes the window's whole width, and Filter ·
DSP and Levels move down among the panels as two tabs. On **Auto**, Nexus picks the
Console on a window at least 1600 px wide and about 1060 px tall, and the Strip on
anything smaller.

### The radio

**Mode** shows **CW**: the rig is set to CW while you are on this screen (see
[Keying backends](#keying-backends-and-what-each-one-puts-the-rig-into) for the one
keyer that is different).

**Speed and pitch.** **Speed** runs 5–50 WPM. Nudge it on the fly with **PgUp / PgDn**
(±2 WPM, hold Shift for ±4). **Pitch** is your sidetone and zero-beat pitch, the dashed
line on the scope.

**Filter · DSP.** The filter's shape and width (**BW**, with **−** and **+** in 50 Hz
steps), then the receive DSP your radio reports over CAT: NB, NR with its level, Auto
notch, AGC. Only what the radio reports is offered. To type a width, click the number
between **−** and **+**, type it in Hz (50 to 2000) and press Enter. Pressing Tab sends it
too, and so does clicking an empty spot beside the filter controls or another box you type
in. Clicking a tab, a menu, a button, a spot or the scope drops what you typed, and so does
Esc, so going to FT8 with a width half entered does not narrow the FT8 filter. A click
anywhere else may drop it too, so press Enter to be sure. The width here is always in Hz:
1.5 does not mean 1.5 kHz, it gives you the narrowest width.
Nothing is sent while you type. The mouse wheel over the number changes it one step at a
time. Many radios have a fixed list of widths, so a few seconds later the number shows the
width your radio really took. If a press of **−** or **+** comes back to the same width,
press again: each press then reaches further, until your radio moves. That can take up to
five presses, and a press may pass over a width your radio has; type that width to get it.
BW's **−**, **+** and the number between them are
grayed out on the soundcard keyer, and the mouse wheel over the number does nothing: that
keyer runs the radio in a DATA mode, and that filter is the one FT8 uses, so Nexus does not
change it. To set a CW filter width, pick the CAT keyer in the **Keyer** menu. They are
grayed out too while the radio itself reports DATA; turn DATA off on the radio. Hover one
and it says which.

**In split, VFO B is where you transmit**, and its digits step like the main dial's: scroll
one, or click its top half to go up and its bottom half to go down. Nexus refuses a
frequency your license does not allow, and drops a step made while you transmit; key at the
radio itself and Nexus can take up to a second to notice. **−** and **+**
go on from wherever VFO B is. During a satellite pass whose uplink Nexus steers, neither
VFO B's digits nor **−** and **+** move it, and they say why, and **SPLIT** on always means the
[satellite's uplink](satellites.md). With split off VFO B is only a reading.

**The band display under each VFO** is the band's CW segment while that dial is in it, so
the CW stations have the display's whole width. The CW stations the cluster has spotted
stand on it as markers; click one to work that station, exactly as on Phone. Tuned above
the CW segment, the display is the whole band again.

**The scope** is titled **CW audio · zero-beat**. Its span chips are **Filter** (your
radio's filter, centered on your pitch: the view for zero-beating), **Std** (the usual
waterfall view) and **Full** (all the receive audio). **HiDef** analyses the CW passband
on its own, so a steady carrier draws only a few hertz wide and keying keeps its gaps, at
the cost of running about a quarter of a second behind the audio; click it for the fast
view. With a radio that streams its own scope, an **RF / Audio / Both** chip picks the
radio's panadapter, the audio view, or the panadapter with the audio under it.
On a window under 1600 pixels wide, **G**, **Z**, the 3D view, pause and the scroll
direction are behind the scope's **⚙**, which shows a mark for each one you have changed
(**⏸** while the scope is paused).

Where the radio reports its filter width, the scope also shades the CW filter around your
pitch; drag either edge to set the width, in the BW buttons' 50 Hz steps from 50 to
2000 Hz. It is not offered on the soundcard keyer, which puts the rig in a DATA mode, nor
while the radio reports one. On a radio with a second receiver that Nexus can read, a cyan
**SUB** line marks it on the
radio's own scope when it is in view; it is only a mark, and a click on it tunes nothing.
Tab to the scope and ← and → tune (Shift for bigger steps), Enter zero-beats the signal in
the passband, [ and ] narrow and widen the filter, and ↑ and ↓ scroll back while paused.

CW spots on your band are tagged on the scope where they are, faded by age; a spot on
your pitch line is zero-beat. Click a tag to work the station. The scope also tints the
frequencies your license class may not send CW on; the transmit lock still decides.

![The CW scope with the zero-beat light on, a spotted station tagged and the filter shaded.](../img/manual/cw-scope.webp)

*The CW scope in Nexus 1.26.0-beta.7: the span chips at the left, **Zero beat** reading ON
PITCH at the top right, the shaded filter around the pitch line, and a tag on a spotted
station.*

**The zero-beat light**, at the top right of the scope, goes further: Nexus measures the
tone actually coming in and tells you where it sits against your pitch. A light comes on
and the readout says **ON PITCH** when you are there, and beside it a needle and a signed
offset in Hz say which way and how far off you are — being 80 Hz out no longer looks the
same as being 400 Hz out. How close counts as on pitch follows your rig's CW filter:
25 Hz behind the usual 500 Hz one, tighter behind a narrow filter. With several signals
in the passband it follows the one nearest your marker, not the loudest, so it does not
jump to a strong station 300 Hz away while you are closing in.

On a dead band it reads **no signal** and stays quiet. A reading only appears once a tone
has held the same frequency long enough to be a signal you are tuning, not just the
loudest thing the receiver happened to hear — otherwise the needle would twitch at band
noise between overs. That costs about a fifth of a second before a new signal shows, and
the wait is paid when a station starts sending, never between their letters. It is a
display only: it never touches your dial.

### The panels

The factory board opens with these under the transmit strip:

- **Decode** is the running transcript of what the decoder copies. Its title bar carries the **AI** badge, the speeds ("them 22 · you 22 WPM"), the AI switch and **Clear**.
- **Sent** is what you have transmitted this session, with the macros expanded to the real text. It is empty until your first over.
- **Copilot** shows the decoded callsigns as chips. The first is the station you are working, with the report and name the decoder copied; click another to make that station the one you are working.
- **Spots** is the [Spots](spots.md) board as a panel. It opens on the CW spots on the band your radio is on (a spot in the CW part of the band and a skimmer's CW decode, never a skimmer's RTTY or FT8 decode there) and moves with the radio when you change band; its Filter chips widen it to other modes and bands.
- **Contact** shows the station whose call is in the log line.
- **Recent contacts** lists what you have just logged, each call with its country's flag where there is room for one.

![The Decode, Sent and Copilot panels during a contact.](../img/manual/cw-decode-copilot.webp)

*Decode, Sent and Copilot in Nexus 1.26.0-beta.7. The speeds beside the AI badge are the
one read off the air and your own. The Copilot's first chip is the station being worked
and the two after it are the near-misses it also considered.*

**The CW decoder.** The **AI** decoder is the default: a neural net (the DeepCW model by
e04) reads the whole 400–1200 Hz window, not one pitch, which is what makes it copy a
station you have not zero-beat and hold on through QSB. The switch beside the **AI** badge
turns it off and falls back to the classic single-pitch decoder, which reads only the tone
at your marker. Either way the transcript persists as text scrolls by. Until you touch the
Speed slider or press PgUp/PgDn, the keyer follows the speed read off the station. **Clear** wipes the
decoded and sent transcripts together.

**⊞ Panels** ticks the others in: **Needed** (the [Needed](needed-dx.md) board, opening on
the CW needs), **Stats**, **TX Meters, large** and **Dashboard rail**. It also holds a
tick for each part of the head and the dock's readouts: Scope, Scope Controls, DSP
Toggles, RX DSP Levels, TX Meters, **Turn Cue**, Band Activity (the markers on the dials),
S / PO meter, Meters, VFO B and Contact. An entry with nothing on screen behind it right
now says why in a line under it: **Scope Controls** command the radio's own panadapter, so
they appear only while an Icom CI-V or FlexRadio scope is streaming; **DSP Toggles** and
**RX DSP Levels** offer only what your radio reports over CAT; **Sent Echo** is empty
until your first over. **Undo last change** and **Reset layout** are at the foot of the
menu, and a panel's own **✕** hides it. Hiding any of these ends nothing. Each panel keeps
its own filters, apart from the Spots and Needed screens' and the Phone screen's panels.

To move, resize or swap panels, or to add a Conditions panel, use **⠿ Arrange**; see
[Boards](boards.md). Clicking a station in a Conditions panel never changes the call a
macro's **!** sends, and nothing in such a panel transmits.

### The dock

![The left of the CW dock: the eight macro keys and the Keyer menu over the send line.](../img/manual/cw-typed-buffer.webp)

*The macro keys and the send line in Nexus 1.26.0-beta.7. Enter sends what is typed in
the send line. The log line stands to their right.*

The dock has two rows on the left and the log line on the right.

- **The macro keys**, F1 to F8 (see [Macros](#macros)), with the **Keyer** menu at their right end. With more than one macro profile, a **Macros** menu beside it switches profiles.
- **The send line**: the **turn cue**, **His call**, the box you type CW into ("Type CW to send… (Enter)") and **Send**.
- **The log line**: Call, Sent, Rcvd (both pre-filled **599**), Name, QTH and **Log**, with **Form ▴** for the whole form, as on Phone. A contact you press **Start** on is marked until you log it: see [the log line on Phone](phone.md#the-tour).

**His call** is the station you are working, and it is what the **!** in a macro sends. A
decoded call fills it in; type over it to answer someone else, then press Enter or a macro
key.

**What it can send**: letters, digits and `. , ? / = + -`, and with most keyers `( ) : @` too.
An apostrophe and a quotation mark go out on the Serial, WinKeyer and Soundcard keyers. The CAT
keyer sends no quotation mark, and an apostrophe with a radio whose manual lists it (Nexus knows
this of the IC-7300, IC-7300MK2, IC-9700, IC-905, TS-590S, TS-590SG, TS-890S and TS-990S). Curly quotes and long dashes become
the plain ones. Anything else is named on the screen: the CAT keyer sends nothing of a message
the radio would not take whole, and says which character to take out; the other keyers send the
message without it.

**The turn cue** is a lamp at the start of the send line: whose turn it is, read from the
decoder's copy, in a few words such as "K1ABC sending", "Your turn · F3" or "73 · log it".
The key it suggests is marked on the macro row. It is a readout and never sends: you press
the key. [Turn cue](#turn-cue) below has the whole of it.

**TX Off / TX On** in the transmit strip is a lamp here. Sending a macro or the send line
switches transmit on by itself; during a contest, Enter Sends Message does not, and says
so.

On a FlexRadio through Nexus's own Flex connection, if you touch your paddle while Nexus
is sending, Nexus drops the rest of its message and says "Your paddle took over: Nexus
stopped its message." Through the other connections and keyers Nexus cannot see the
paddle and says nothing.

### Turn cue

If you copy CW with the decoder rather than by ear, it is hard to hear when the other station has
finished and it is your turn. The **turn cue** says so. It is a small lamp at the start of the send
line, in front of His call, and it lights the F-key that fits:

| Lamp | What it means |
|---|---|
| `◌ Listening` | Nothing heard lately. |
| `≋ W1ABC sending` | The other station is sending. |
| `≋ W1ABC finishing…` | Their over has just ended on K, KN or a call. The key that fits gets a dashed outline. |
| `▶ Your turn · F3` | Your turn to send. The key that fits glows: F2 to answer a CQ, F3 when a station has come back to you, F5 for your call once. With no key that fits (in a ragchew), it says `Your turn · type`. |
| `▶ Probably you · F5 once` | The other station sent part of a call that matches yours, like `Q0A?`. |
| `⏸ Hold · W2XYZ` | Not your turn: the over was for another station. |
| `⇡ UP · split off` | The DX listens above his frequency and your split is off. |
| `? Not sure · F7` | A long silence, and nothing said whose turn it is. F7 (AGN) gets a dotted outline. |
| `● You're sending` | You are keying. |
| `◔ Listening for a reply` | Your over has ended. After a CQ or a call the ring empties while you wait, then the lamp says `No reply`. |
| `✓ 73 · log it` | They are signing. F4 (73) glows. |

**Your turn needs silence AND an end marker**: K, KN, BK, QRZ, AGN, a `?` after part of a call,
UP, a CQ ending on the caller's call, or TU in a contest. Silence alone only gives `Not sure`. The
lamp waits for what the decoder has actually heard, and it takes the turn back the moment the
classic decoder hears keying again at your pitch. Your own over is never read as theirs: letters
heard while you are keying (a radio that feeds its sidetone back) are ignored.

When a DX station comes back to you in a pileup (`Q0ABC 5NN`), no key glows: F3 would send a whole
ragchew reply. The lamp says `Your turn · send 5NN TU`. In a contest the keys are the contest set's
(F4 your call, F6 your exchange, F3 TU), and with **Enter Sends Message** on, ESM lights its own
keys and the lamp says `Your turn · Enter`.

**It never transmits.** It only lights a key and says what fits. Every send is still your own key
press, and nothing is held back: a key pressed while the lamp says the other station is sending
still sends.

**Pace.** With the turn cue on, the Decode panel's speed readout reads `them 18 · you 25 WPM`, with a `⇣`
and an amber outline when you are 3 WPM or more faster. Click it to send at their speed for this
contact; your saved speed does not change.

**When it shows.** Only with the AI decoder on and the Decode panel shown, and never in an
unassisted contest entry (no CW decoder output shows there). To hide it for good, untick
**Turn Cue** in ⊞ Panels. A screen reader hears "Your turn" and "Hold" once per over through the
announcements in **Settings ▸ Look ▸ Screen reader** ("Not sure" and "No reply"
only at the fullest setting). There is a sound too, off until you turn on **CW turn sound** in
**Settings ▸ Spots and alerts ▸ Alert sounds**: a short rising chirp, which
does not start while Nexus sees the radio transmitting.

**Timing.** The AI decoder's copy lands about a second after a letter is sent, so the cue comes about
a second after the other station stops. That is in time for a ragchew or an answer to a CQ, tight
for a contest's search and pounce, and too slow to win a pileup race. There its value is telling you
when *not* to call.

### The Simple layout

In the Simple layout (the layout switch in the top bar) CW opens on a smaller
board: one line for the radio (the band menu, the mode, the dial, the S meter and your
speed with **−** and **+**) over a short scope, with Decode beside Spots and Contact.
**⋯ Radio** at the end of that line opens the rest of the radio's controls. The macro
keys, the send line and the log line are all still in the dock, and every other panel is
one ⊞ Panels tick away.

## Macros

Eight F-key macros cover a normal ragchew, in the order you'd send them:

| Key | Label | Sends |
|---|---|---|
| `F1` | CQ | `CQ CQ DE {MYCALL} {MYCALL} K` |
| `F2` | Call | answer a CQ with just your call (so they copy it — no report yet) |
| `F3` | Reply | your report + name, once they've come back to you |
| `F4` | 73 | sign off (`TU 73 SK`) |
| `F5` | My Call | `{MYCALL}` |
| `F6` | His Call | the worked station's call |
| `F7` | AGN | `AGN AGN` |
| `F8` | ? | a bare `?` |

Macros expand `{MYCALL}`, `{NAME}`, `{RST}`, and his-call tokens, and
**599 is cut down to `5NN`** automatically. Set your operator name (for `{NAME}`) in
[Settings ▸ You](settings-reference.md#you).

**To change a macro** from the CW screen, hover it (or tab to it) and click **✎**,
right-click it, or press **Ctrl+Shift** with its F-key (**Ctrl+Shift+F3** for F3,
wherever the cursor is on the screen). None of these sends anything. The editor is the
one RTTY and PSK use: **Title**, **Message** (a right-click or the shortcut puts the
cursor at its end), the tokens (click one to insert it; `!` is the worked station's
call), **Save**, **Send once**, **Cancel** and **Reset this button**. The F-keys do
not send while it is open.

![The macro editor open on the F1 key.](../img/manual/cw-macro-editor.webp)

*The macro editor in Nexus 1.26.0-beta.7, opened on F1.*

- **Save** keeps the change on the key, in the active macro profile: the same keys
  [Settings ▸ CW](settings-reference.md#cw) ▸ Macros shows and edits. A profile still on
  the built-in keys becomes your own set the first time you save one: the eight keys the
  dock showed with yours changed, exactly as **Customize** in Settings makes it.
  **Reset to defaults** in Settings puts the built-in keys back. During a contest, a change
  to a profile still on the built-in keys goes instead into a profile of its own named for
  the contest (ILQP, Field Day): the contest's eight keys with yours changed, and Enter Sends
  Message keeps sending the same keys for the same steps. The CW screen shows that profile
  in that contest only, so your everyday keys stay as they were. Saving a key changes
  nothing else: an FT message waiting to go out and a Remote browser's control both stay.
- **Send once** sends the message as it stands, one time, exactly as the key sends its
  own: the tokens are filled in from the same places, a call you typed in His call is
  taken first, and outside your license it is refused as the key is. The key keeps its
  message. The editor closes once the message has reached the station; if it does not
  get there, the editor stays open with your text. A message the station takes and then
  drops (during a clock correction, say) still closes the editor. Until the answer comes,
  a second press sends nothing, and Esc stops as it does with an over going out.
- **Reset this button** puts back the built-in key the dock would show (the contest's
  during a contest).
- **Esc** closes the editor when nothing is on the air and leaves TX on. With an over
  going out, a tune carrier or anything else keying, it stops as it always does, and the
  editor stays open.

### Contest and Field Day keys

Which eight keys the dock shows depends on what you are doing, checked in this order:

1. your own **macro profile**, if one is active (Settings ▸ CW ▸ Macros);
2. otherwise the **Field Day set**, in ARRL Field Day and Winter Field Day;
3. otherwise the **contest set**, in any other contest you have picked whose exchange has a
   signal report, or the **contest set without a report** in one whose exchange has none;
4. otherwise the everyday set in the table above.

The contest sets and the Field Day set use the standard contest F-key layout, one key per
step of a contact, and they are what [Enter Sends Message](contesting-pota.md#enter-sends-message-esm)
sends from: `F1` calls CQ, `F2` sends his call and your exchange, `F3` is TU, `F4` your call,
`F5` his call alone, `F6` your exchange when you answer someone else's CQ, `F7` tells a dupe
QSO B4 and `F8` asks for a repeat. Your exchange goes once, and your call goes out on `F1`, `F3` and
`F4`. In these sets `{EXCH}` is your exchange without the report, and `{RST}` is the log
line's **Sent** report in cut numbers (`5NN` when the box is empty).

#### The Field Day set

Active in ARRL Field Day and Winter Field Day, where `{EXCH}` expands to your class and section:
working K9AAA as 3A WI, `F2` sends `K9AAA 3A WI` and `F6` sends `TU 3A WI`.

| Key | Label | Content |
|---|---|---|
| `F1` | CQ FD | `CQ FD DE {MYCALL} {MYCALL} K` |
| `F2` | Exch | `! {EXCH}` |
| `F3` | TU | `TU {MYCALL}` |
| `F4` | My Call | `{MYCALL}` |
| `F5` | His Call | `! ` |
| `F6` | S&P exch | `TU {EXCH}` |
| `F7` | B4 | `! QSO B4` |
| `F8` | AGN | `AGN AGN` |

#### The contest set

Active in any other contest you pick on the Contests tab whose exchange has a signal report:
the QSO parties, CQ WW and CQ WPX. It calls `CQ TEST`: Field Day's `CQ FD` belongs to Field Day,
and keying it in the Illinois QSO Party or CQ WW CW calls for somebody else's event. `{EXCH}` is
that contest's own exchange without the signal report (your zone in CQ WW CW, your county in a
QSO party), so the keys that send it send `{RST}` before it. In the Illinois QSO Party from Cook
County, working K9AAA: `F2` sends `K9AAA 5NN COOK`, `F3` sends `TU <your call>`, `F6` sends
`TU 5NN COOK` and `F7` sends `K9AAA QSO B4`.

| Key | Label | Content |
|---|---|---|
| `F1` | CQ TEST | `CQ TEST DE {MYCALL} {MYCALL} K` |
| `F2` | Exch | `! {RST} {EXCH}` |
| `F3` | TU | `TU {MYCALL}` |
| `F4` | My Call | `{MYCALL}` |
| `F5` | His Call | `! ` |
| `F6` | S&P exch | `TU {RST} {EXCH}` |
| `F7` | B4 | `! QSO B4` |
| `F8` | AGN | `AGN AGN` |

#### The contest set without a report

Active in a contest whose exchange has no signal report: Sweepstakes, the California QSO Party
and the ARRL VHF contests. A 5NN there would be a wrong exchange, so `F2` and `F6` leave
`{RST}` out.

| Key | Label | Content |
|---|---|---|
| `F1` | CQ TEST | `CQ TEST DE {MYCALL} {MYCALL} K` |
| `F2` | Exch | `! {EXCH}` |
| `F3` | TU | `TU {MYCALL}` |
| `F4` | My Call | `{MYCALL}` |
| `F5` | His Call | `! ` |
| `F6` | S&P exch | `TU {EXCH}` |
| `F7` | B4 | `! QSO B4` |
| `F8` | AGN | `AGN AGN` |

**These sets changed with Enter Sends Message: `F3` is now TU.** Before, `F2` answered with his
call and yours, `F3` sent the exchange twice with `DE <your call> … K`, `F4` the TU, `F5` your
call, `F6` his call and `F8` a question mark. A macro profile you copied from one of these sets
before keeps the texts it had: Nexus never changes a profile of your own.

## Core workflows

### Keying backends, and what each one puts the rig into

Opening the CW screen commands the rig's mode for you, and
**which mode depends on the keyer you picked** in the **Keyer** menu at the right end of the macro keys. Three
of the four leave the rig in CW and let it shape the signal; the Soundcard backend plays
an audio tone, so it needs the rig on the SSB side in a data submode — the same reason
FT8 does. Hovering the menu explains the keyer you are on, and each entry in the list
carries its own explanation, so you can read the others before you switch.

| Keyer | What makes the Morse | Mode Nexus commands | Does Nexus key PTT? | TX audio | Extra setup |
|---|---|---|---|---|---|
| **CAT** | the rig's own keyer (Hamlib `send_morse`, fed one word at a time) | **CW** on every band; the rig's reverse CW with **Reverse CW (CW-R)** on | no — the rig keys itself | not used | none |
| **Serial** | the rig, keyed by DTR or RTS on its KEY jack | same as CAT | no — the rig keys off its KEY line | not used | **Keyline serial port** and **Keying line** in [Settings ▸ CW](settings-reference.md#cw) |
| **WinKeyer** | a K1EL WinKeyer over serial | same as CAT | no — the keyer and the rig handle it | not used | **WinKeyer port** in [Settings ▸ CW](settings-reference.md#cw) |
| **Soundcard** | Nexus, as a keyed audio tone | **DATA-U** at 30 m and up, **DATA-L** below 10 MHz (160/80/60/40 m) — plain USB/LSB only if **plain SSB for data modes** is ticked for that radio | **yes** | yes — the same TX audio path FT8 uses | your PTT method, plus Nexus's audio routed to the rig and drive under ALC |

Nexus asks for the rig's own normal CW on every band, so your radio stays in whichever CW
its menu defines. **Reverse CW (CW-R)** in [Settings ▸ CW](settings-reference.md#cw) asks
for the rig's reverse CW on every band; it changes only the pitch side you hear, never
what goes out. The 10 MHz split applies to the Soundcard keyer alone, because that one is
an audio tone on a sideband: the lower side below 10 MHz, the upper above. That
includes 60 m, where the Soundcard keyer takes DATA-L while the Phone screen talks USB. The top bar shows **CW** (or **CW-R**) beside the frequency,
and a red **rig:** note appears only when the radio really is in a different mode.

**When nothing goes out**, the screen names the backend that failed rather than
leaving you guessing:

- **CAT** — "Your rig didn't accept CAT CW keying (Hamlib `send_morse`)", followed
  by what the radio actually answered. Many Hamlib backends serve frequency, mode
  and PTT but not keying; the quoted answer is how you tell a refusal (`RPRT -11`,
  the backend has no keying command) from a reply that never arrived. Move to
  WinKeyer or Soundcard. "The radio's answers came late" means the link to the radio
  held an answer up for more than a second, as a radio shared over a network can: the
  rest of the message is dropped, Nexus connects CAT again, and you send it again
  after a few seconds. If you work split, look whether **SPLIT** is still on first: it
  can go off when the radio is still transmitting while CAT is connected again, for
  example because you went on with the paddle. If it keeps happening with an Icom, turn on **Native Icom CI-V
  (early access)** (Settings ▸ Radio ▸ More radio settings ▸ Advanced). "The radio is in
  USB, not in CW" means just that: set the radio to CW.
- **Serial** — the operating system's own error on the port, verbatim, with the
  reminder that CAT or another program may be holding it.
- **Soundcard** — "the rig didn't accept PTT". Audio-routing faults cannot be
  detected here: a tone that plays locally while the rig is in plain SSB on a
  data-input interface radiates nothing, and looks identical to a good send.
- On a **Yaesu FT-710 or FTX-1**, CAT keying is flagged **unproven** where you pick it:
  its Hamlib backend may send a keying command the radio doesn't accept and reports
  success either way, so a silent failure cannot be reported. It is a notice, not a
  block. If CW doesn't go out, use the Serial keyline, WinKeyer, or Soundcard keyer.

### Call CQ and work an answer

1. Set your band and frequency. Opening the screen commands the rig's mode for you: CW on
   the CAT, Serial and WinKeyer keyers, a DATA submode on the Soundcard keyer. See the
   table above.
2. Press **`F1`** to send CQ. The transmit strip reads **TRANSMITTING** and your text
   appears in **Sent**.
3. When someone answers, their call appears in the Copilot and in **His call**. Click a
   different chip, or type the call into His call, if the decoder picked the wrong one.
   While the call is still the decoder's guess it can change as more is read. Typing a call,
   sending to it, or pressing **Start** in the log form keeps it: the log line, His call and
   the F-keys then stay on that call until you log it, clear it, enter another or change band.
4. Run **`F3`** (report + name) → **`F4`** (73) as the QSO progresses. You send each
   over — nothing fires automatically.
   A key sends to the call in His call. If the station could not take that call, as when the
   connection drops while you operate from a second computer, nothing is sent and Nexus says so:
   press the key again.
5. **`Esc`** aborts keying: it clears the queue and stops the rig at once. On a Flex through
   SmartSDR CAT the radio may finish the word it is sending; choose the WinKeyer keyer or
   the Flex native client for a stop that cuts mid-word. **Stop TX**
   in the transmit strip does the same.
6. Press **Log** in the log line. The decoder's copy of their call, report and name is
   already in it. If you change band before logging, the contact is set aside; **Restore** puts it
   back in the log line and in His call, over whatever call stands there by then.

To send something no key holds, type it into the send line and press Enter.

### Read the other station

1. Watch the Decode panel fill in, with the speeds in its title bar. Until you set a
   speed yourself, the keyer matches the station's speed for you. With the AI decoder on
   you do not have to zero-beat first — it reads the whole 400–1200 Hz window.
2. If you turn AI off, the classic decoder reads only the tone at your marker, so
   zero-beat the station you want: pick the scope's **Filter** span and tune until the
   **Zero beat** light comes on.
3. **Clear** wipes the decoded and sent transcripts together and re-pins both to
   follow the next copy, even if you had scrolled up.
4. Click a decoded-call chip in the Copilot to make that station the one you are working
   — it fills His call, the call token in your macros, and the log line.

### Work a spotted station

1. Click a marker on VFO A's band display, a tag on the scope, or a row in the Spots panel.
2. The radio moves to the station and its call appears in the log line.

A click tunes and fills the log, and keys nothing.

### Land here from the Needed board

Click a CW row on the [Needed board](needed-dx.md) and Nexus QSYs to the spot and
opens this screen with the **callsign already typed** in the log line, ready
for your first over. The log line pre-fills **599**.

## Honest limits

- **The decoder prints one transcript, not a skimmer's rows.** The AI decoder
  reads the whole 400–1200 Hz window, but everything it copies lands in the same
  running text — it does not split two stations into two columns the way a
  full-band skimmer does. Expect ordinary machine-copy behavior either way: clean
  sending decodes well, heavy QSB and swamped signals less so. The classic
  decoder is narrower still, reading only your marker pitch.
- **The AI model ships as an app resource** (DeepCW, AGPL-3.0, © e04). A build
  without it says so in the panel and the classic decoder carries on — nothing
  else on the screen is affected.
- **Unassisted mode turns CW decoding off entirely**, whatever the AI switch says,
  because CQ WW counts a CW decoder as assistance. Neither the AI nor the classic
  decoder runs: no copy, no call chips, no His Call guess, no report or name for
  the log and no speed, and the Decode and Copilot panels say why. CW speed match
  sends at your own speed. Ending the entry brings the decoder back as you had it.

The license-class gate blocks keying outside your segment — including the
Technician CW-only segments on 80/40/15 m. Set your class in
[Settings ▸ You](settings-reference.md#you).

## Related guides

- [Phone (SSB)](phone.md) — the same frame, described in full
- [Boards](boards.md) — arranging this screen's panels
- [Where things went](whats-moved.md) — for operators coming from 1.25
- [RTTY](rtty.md) — the other type-it-and-send-it mode, with its own F-key macros
  and live decoder
- [Memories](memories.md) — the bank behind this screen's MEM row
- [Operate — FT8/FT4 digital](operate-digital.md)
- [Needed — DX that's on the air now](needed-dx.md)
- [Settings reference](settings-reference.md)
