# Contesting & POTA/SOTA

Two portable/event workflows live here: **Field Day** (ARRL or Winter Field Day),
which reshapes the app for the weekend and pushes to the club's master log in
real time, and the **POTA/SOTA hunter**, which finds activators and tags your
contact for upload. The hunter ships enabled — the wizard turns everything on.
**Contest mode is the exception**: it stays off until you switch it on at the
top of the **Contest** screen (the tent in the left bar) or in
[Contests ▸ Event](settings-reference.md#event), beside the event, because it
reshapes the app for a weekend most operators are not having. It is one switch for
whichever contest is picked in [Settings ▸ Contests ▸ Event](settings-reference.md#event),
Field Day or any other, and it names that contest wherever it is shown: with the
mode on, the badge with the blue dot at the foot of the left rail reads its short
name (**ILQP**, **NYQP**, **WFD**, **CQ WW CW**, **JAN VHF**, and **FIELD DAY** for
ARRL Field Day).

---

## Field Day

**Contest mode** turns the event on and the app reshapes for it: the exchange
grammar, a live countdown that knows the real date rules, per-(call, band,
mode-class) dupe checking, and a scoreboard.

<!-- TODO: capture screenshot — Contest mode on Field Day — exchange entry, countdown, live scoreboard -->

### Set it up first

![The Field Day section of Settings: FD Class 4A, ARRL Section CO, and a Power multiplier row with ×2 ≤100W selected.](../img/manual/settings-field-day.webp)

*Field Day in Settings ▸ Contests, Nexus 1.26.1, with ARRL Field Day picked.
The class, section and multiplier shown are the example station's — set yours
from the rules for the event you are in.*

In [Settings ▸ Contests ▸ Field Day](settings-reference.md#field-day), shown while one of
the two Field Days is picked:

1. **Contest** — ARRL Field Day or Winter Field Day, picked in
   [Settings ▸ Contests ▸ Event](settings-reference.md#event) at the top of the tab.
   This changes scoring labels and export headers.
2. **Class / Category** and **ARRL Section** — these start **empty on purpose**,
   and Field Day refuses to start until you set yours. (An old default of "WI"
   sent the wrong exchange for everyone outside Wisconsin — now it's a one-time
   deliberate step.) ARRL FD wants a class like `1D` (letters A to F); WFD
   wants its class number and category letter, like `2O` (two transmitters, outdoor; letters
   H, I, O and M). A class the picked event does not have, such as 3A left over from June, is
   not taken: the setup names the letters it has and waits for one. Your section may also be
   `DX`, and `MX` in Winter Field Day; from the Yukon, set `TER`.
3. **Power multiplier**, ARRL Field Day only — ×5 (QRP/battery ≤ 5 W), ×2 (≤ 100 W),
   or ×1 (> 100 W). It multiplies your QSO points; the engine clamps it to the legal
   values. Winter Field Day scores by its objectives instead.

### Operate the event

Field Day is **all-mode**: once you initiate a contact, the digital sequencer
runs the FD exchange autonomously, and the [CW](cw.md) and [Phone](phone.md)
cockpits' log strips become FD entries with class/section and **shared dupe checking**
— one laptop covers the whole operation.

The **Section** you log is the one the other station sends. Beside the 85 ARRL/RAC sections the
log line takes `DX` in ARRL Field Day, and `DX`, `MX` (Mexico) and `YT` (Yukon) in Winter Field
Day; any other is refused. If their class has a letter the event does not know, the line says so
under the boxes and still logs it.

A visit to Tempo leaves the contest, because Tempo is a mode of its own. With Contest mode on, the
contest comes back in S&P when you open CW, Phone, RTTY, PSK, JTTY, JS8, SSTV, Satellites or the
Contest screen with its button at the side. SSTV and Satellites cut nothing off. While a CQ still
runs in FT8, FT4 or Tempo, or Tempo still has something to send (the rest of a message, one held
for a station not heard yet, a confirmation, or its beacon with TX on), the contest stays off there.
Wait until it is out, or press Stop TX, and open the screen again. A message to one station stays
until it is delivered, given up, or you delete its conversation. Once the contest is back Tempo
sends nothing, not even the confirmation of a message that comes in.

An SSTV contact you log on the Contest screen is a digital contact. Contacts on 12, 17, 30 and
60 m do not count for Winter Field Day: Nexus does not warn you, and its points include them.

![The Contest screen at Field Day: the Field Day line with class 4A and section CO, the Scoreboard tab's counters and score line, and the sections board with nine sections ticked.](../img/manual/fieldday-scoreboard.webp)

*A Field Day **test event** in Nexus 1.26.1 — a fixture, not a submitted entry. The top line
carries your class and section, **Running / S&P**, the two **Work this contest** buttons and the
exports. Under the **Scoreboard** tab the counters give contacts, sections, your rate and your
on and off time, the line beside them shows the whole sum (**QSO pts 903 × power ×2 = 1806 +
bonuses 400 = 2206**), and the sections board marks what has been worked out of the 85 ARRL/RAC
sections. The per-contact exchange — class and section — is typed in the **Log a contact** line
at the top of the screen or in a cockpit's log strip, and lists under **Last contacts**.*

**The score at a glance**, in every contest. While a contest runs, the CW, Phone, RTTY and PSK
cockpits show it in the title bar of their Log pane: `ILQP · 212 pts · 48 Q · 19 mults · 41/hr`, that
is the score, the contacts, the multipliers (the worked sections at Field Day) and your rate over
your last ten contacts, the same numbers the Contest screen shows, and the rate falls while you log
nothing. The Satellites log strip and the contest logger window carry it in the strip's top line
instead, in whatever room that line has left: it is cut short rather than move anything, and
hovering it shows the whole reading.

**Super Check Partial and call history**, in every contest. As you type a call in a log
strip, a line under the boxes lists the calls active in recent contests that contain what
you have typed; click one to use it. The list is `MASTER.SCP` from supercheckpartial.com
(maintained by W9KKN): Nexus downloads it the first time a contest starts and checks for a
newer one at most once a day, and it is never shipped with Nexus. If you imported a
call-history file for this contest, the boxes it can check (a county, state, section or zone
the contest accepts) fill from it as you type, marked **history**, and whatever you type
wins. Unassisted mode turns both off. Both are set up in
[Settings › Contests](settings-reference.md#super-check-partial-and-call-history).

The log strip in the [Satellites](satellites.md) section switches too, and it is
the one strip that does **not** take the band off your dial. It files each
contact on the band of the transponder you were holding, so you can work the
pass, turn the rotator by hand, and write the contact up once your hands are
free — the band, the frequency and the satellite tag all come from the bird, not
from whatever the radio moved to afterward.

Everywhere else, **log as you work**: the FD log stamps each contact with the
band the radio is on at the moment you type it, so a contact entered after you
have QSY'd away files on the wrong band, both in the Cabrillo and on the
N1MM / N3FJP wire.

Logged the wrong contact? **Press Ctrl+D twice**, or click **Remove last** beside Clear
twice: the first press names your newest contest contact on the strip, the second removes
it. It is kept under **Removed** on the contest screen, out of the score and every export,
and **Restore** puts it back exactly. [Take back the last contact](#take-back-the-last-contact)
has the details, including where a contact may already have gone.

Logged it with a busted call or exchange, or on the wrong band? **Press Ctrl+Y** to fix your
newest contact in place, or click **Edit** on any row of the contest screen's log. It keeps its
time and serial, and the score, dupes and exports follow the edit. Not at a club yet: there, take
it back and log it again. [Edit a contact](#edit-a-contact) has the details.

The spots are marked for the contest too. In the CW and Phone cockpits, the Band activity strip,
the pop-out band map and the Spots list strike through and dim a station you already worked on that
band and mode (the same dupe check as the log strip's DUPE badge), and put a **MULT** tag on a
station that would be a new multiplier; its tooltip names it, for example "new mult: county COOK".
A country or a WPX prefix is read from the call. A county, section or zone comes from the exchange,
so it is known only for a station you worked before, from what it sent you then. If you imported a
call-history file for the contest, a station you have never worked also gets an outlined **MULT?**
when the county, state, section or zone the file gives it would be new ("predicted from call history:
county LAKE"); a county-line station is marked for every county that would count.

The scoreboard shows its work: QSO points (phone 1, CW/digital 2) × the legal
power multiplier + a 16-item ARRL bonus checklist = total. **Winter Field Day scores by its objectives instead**:
QSO points × (the objective multipliers + 1),
from the sponsor's thirteen 2027 objectives, which you tick on the contest screen
in place of the bonuses ([Winter Field Day scoring](#winter-field-day-scoring)
lists them). While Winter Field Day runs, Nexus posts no spot over the internet,
as its rules ask.

Opening **Bonuses** does not cost you the sections board. The board is the only
part of the Field Day column that can give height, so it used to give it for
everything else and collapse to a blank strip when the fifteen-row checklist
opened. It carries a floor now and the column scrolls past that floor, so the
board a club watches all weekend stays a board. The checklist keeps its own cap
and scrolls inside itself: all fifteen rows are there, in a list of their own,
rather than 290 px of checkboxes between you and the log.

### Stats

**Stats**, the tab beside **Scoreboard** above the score, shows how the contest is going while you
operate; the log stays below it. It reads your contest log and nothing else:

- **Totals**: contacts, on time and breaks, the overall rate over your on time, your best 60
  minutes, the current rate (over your last ten contacts), the time since your last contact, and
  today's contacts (UTC). A break between two contacts is off time when it reaches the contest's
  own minimum: 60 minutes in CQ WW and CQ WPX, 30 in Sweepstakes. A contest with no minimum on
  record uses 30 minutes, and the tab says it is a default. The scoreboard's On time and Off time
  and the Score Summary count the same way.
- **Contacts per hour**: a bar for each UTC hour of the contest window. Contacts logged outside the
  window (test contacts before the start) are counted under the chart, not drawn.
- **Distance**: your longest contact, with its call and country, and the average. Each is measured
  from your grid (Settings) to the grid the station sent, where the exchange carries one, otherwise
  to the center of its country.
- **Bands**, **Modes** and **Countries**, busiest first, with **Show all** past ten countries, the
  number of DX contacts, and the grids worked where the contest exchanges a grid.
- **Score** and **Multipliers**: the score's arithmetic, and the contest's own multiplier board,
  worked and still needed.

Dupes and contacts in a banned mode are left out, as the score leaves them out. **Share stats** saves
a picture of the stats to your Downloads folder for you to share where you like; nothing is posted.
The checklist that opens when you turn Contest mode off offers **See the contest stats**, which opens
the tab and leaves Contest mode on.

### FT8 and FT4 in each contest

On FT8 and FT4, **Running** on the Contest screen calls CQ and works whoever
answers. After each contact, once it is logged and your last over has gone out,
TX goes off and Running stops calling CQ, as WSJT-X does. While TX is off it
takes no caller: a station that answers your earlier CQ is not answered or
logged. Press **Call CQ**, **Running** or **TX On** to call CQ again; each
sends the CQ. **S&P** listens and never calls a station by itself, with TX on or off:
you start each contact with a double-click on a CQ, or a reply to one from a
logging program, as in WSJT-X. Your answer goes out in the period opposite
the CQ's, and the contact then runs itself to RR73 and the log. After it, S&P
listens again until you pick the next CQ. On the FT cockpit, **Call CQ** is the
contest's Running and **S&P** the contest's S&P; with **Disable TX after sending 73**
on, TX goes off after each S&P contact. What they
send depends on the contest, and is what WSJT-X sends in it (here K1ABC in FN42
works W9XYZ in EN37). The last column is the special operation the WSJT-X UDP
Status message reports, as WSJT-X reports it in that contest:

| Contest | Running sends | S&P sends | The contest log keeps | UDP special operation |
|---|---|---|---|---|
| ARRL Field Day | `CQ FD K1ABC FN42`, `W9XYZ K1ABC R 2B EMA`, `W9XYZ K1ABC 73` | `W9XYZ K1ABC 2B EMA`, `W9XYZ K1ABC RR73` | class and section | 3, Field Day |
| ARRL January, June and September VHF (WSJT-X's NA VHF Contest mode) | `CQ TEST K1ABC FN42`, `W9XYZ K1ABC R FN42`, `W9XYZ K1ABC 73` | `W9XYZ K1ABC FN42`, `W9XYZ K1ABC RR73` | the grid each way | 1, NA VHF |
| Sweepstakes, CQ WW, CQ WPX, and the California, Ohio, Tennessee and Texas QSO parties (no WSJT-X contest mode) | `CQ K1ABC FN42`, `W9XYZ K1ABC -12`, `W9XYZ K1ABC RR73` | `W9XYZ K1ABC FN42`, `W9XYZ K1ABC R-12`, `W9XYZ K1ABC 73` | the call only | 0, none |

Outside Field Day, Running and S&P need your grid in Settings before they
transmit. Winter Field Day and the Illinois and New York QSO parties ban FT8 and
FT4, and FT1 has no WSJT-X contest messages: in those the two buttons send Field
Day's messages, as they always have, and Field Day's runner closes without the
73. There too S&P calls nobody by itself. In ARRL Field Day and Winter Field
Day on FT8, FT4, FT2, FT1 and DX1, a double-click on a CQ while you are in the
contest's S&P, or a reply to one from a logging program, answers it in the
contest with your class and section. On FST4, Q65, MSK144 and JT65, in the
Illinois and New York QSO parties, and in other contests on FT2, FT1 and DX1, a
double-click works the station as a normal QSO outside the contest, as before.
Outside the contest's S&P, the FT cockpit's Call CQ and double-click work
outside the contest, as before, and the UDP special operation is 0.

### An operator and a logger on one radio

Many clubs put two people on one station: the operator on the radio, and a logger on a second
keyboard and mouse at a second monitor (MouseMux gives each of them their own). Click
**⧉ Logger window** on the Contest screen, or in the torn-off scoreboard beside the operator box,
and drag the window to the logger's monitor. It opens on that monitor again next time.

- **The log line comes first, in large type.** The call and exchange boxes are across the top of
  the window, with the dupe warning right under them, and the **Operator** box is on the log line's
  title line, beside Sending and I moved: Ctrl+O puts the cursor there, and Enter saves it. Under
  that are the last five contacts, newest first, and the whole Contest screen (club board, score,
  sections, log) is below, scrolling on its own.
- **A− and A+** at the top right make the log line and the last contacts smaller or larger, from
  80 to 160 %, on top of your Text size setting. That computer remembers the size for the logger
  window; until you size it there, it opens at the size of the Contest screen's own log line.
- **The same log line tops the Contest screen** in the main window while a contest runs, with its
  own A− and A+ and the Operator box on its title line, so the operator can type contacts there
  too; the rest of the screen below it uses the whole width of the window. Nothing on it transmits
  either, but in the main window Esc stops TX, as the top bar's Stop TX does, and leaves the boxes
  as they are.

- **One contact, two windows.** The logger's line and your own contest log strip (a cockpit's LOG
  pane, or the log line at the top of the Contest screen) are the same contact: whatever either of you types shows in both as it is typed, with the same dupe warning,
  Super Check Partial line, call-history fill and Ctrl+D take-back line. Enter in either window
  logs it, once: if you both press it at the same moment, the second window is told it was
  already logged.
- **Nothing in the logger window transmits.** It has no PTT, no F-key messages and no Tune, and
  the F-keys and Space do nothing there but type. Its Esc clears the log line and never touches
  your over. Stop TX and every transmit control stay on your screen; the contest switch,
  Running / S&P and scoring are read-only in the logger window.
- It logs as this computer's own position, under the mode you are operating (phone, CW, RTTY or
  digital), so club sync, N3FJP and your exports see one station. A Remote viewer sees only the
  main window.
- **A satellite pass's contacts go on the Satellites screen.** The logger window logs every contact
  on the band the radio is on, with no satellite, so at ARRL Field Day a pass contact logged there
  would count as an ordinary 2 m or 70 cm contact. While a satellite's transponder is picked on the
  Satellites screen, one line under the logger window's title names the bird and says to log its
  pass contacts there: that screen's log strip takes the band and the satellite from the pass.
  Nothing is blocked, and a contact logged in the logger window is logged as before.

### Statistics per operator

When more than one operator logs, each contact carries the call in the **Operator** box at the
moment it was logged, and the Contest screen's score area gains an **Operators** section under the
multiplier boards: one row per operator, best first.

- **QSOs, Points and New mults**, each with that operator's share of the whole. Points are QSO
  points before multipliers, power and bonuses. A multiplier counts for the operator who worked it
  first. Dupes, contacts in a mode the contest does not allow and contacts you removed count for
  nobody, exactly as they count nothing in the score.
- **Last 10 min /h and Last 60 min /h**: each operator's rate, in contacts per hour.
- **Best hour**: the UTC clock hour in which that operator logged the most contacts, and how many.
- **A band × mode table** for each operator.

Contacts logged with no operator named are a row of their own, shown as **—**. They are never
counted under the station's call. With a single operator the section is not drawn, since its one
row would repeat the score above it. The **Summary** export carries the same section, without the
rates, which describe a moment rather than the contest.

The **Operators** box, picked in any box's picker on Conditions, in the dashboard window or in the
dashboard rail beside a cockpit, shows who is at the key now and the leaderboard: QSOs, points and
the last hour's rate. A single operator is one row there. With no contest running, it says so.

### The Contest screen on another monitor

**⧉ Pop out**, at the right end of the Contest screen's top line (the one with the Contest mode
switch), opens everything below the log line in a window of its own: the Contest mode switch,
Running / S&P, the exports and the merge, the club board, the score, the county or sections board,
the bonuses and the log. Each works there as it does on the main screen. Drag the window to another
monitor; it opens there again next time, fitted to the monitors you have then.

- **The main window keeps the log line.** While the window is open, the Contest screen in the main
  window shows the log line, with the Operator box on its title line (Ctrl+O still puts the cursor
  there), and the last contacts. Where the rest was, one line says it is in its own window, with
  **Bring it back**, which closes the window.
- **Closing the window brings it back.** Its close button, Alt+F4 or Bring it back all put the
  screen back under the log line, and so does restarting Nexus: the window does not reopen with it.
- **The window's keys.** Its F-keys do nothing, so F5 cannot reload it in the middle of a contest.
  Its Esc is not a stop: stop a transmission with Esc or Stop TX in the main window.
- Turning Contest mode on or off in the window is the same save as on the main screen, and the main
  window follows it.

### Export and club interop

Exports are submittable: **Cabrillo 3.0** with real per-QSO UTC timestamps and
per-row mode tokens, plus **ADIF** with `CONTEST_ID`.

Winter Field Day's sponsor wants the log file named for the call used in the event, so there
**Export Cabrillo** writes `K4SCO.log`, and on a club's host **Club Cabrillo** writes the same under
the club's call. A stroke becomes a dash: K4SCO/4 is `K4SCO-4.log`. Nexus never writes over a file
already in Downloads. If the name is taken, the new file is `K4SCO (2).log`, and the message on
the screen names it. Rename the one you send in to the call alone. Every other contest's file keeps
the contest's name and the date.

The club story is native:

- Every FD contact pushes in real time to **N3FJP** over its official TCP API
  (default port 1100). Configure the master log's host/port and use the **Test N3FJP**
  button at the site before the event.
- Nexus also broadcasts the native **N1MM+** `<contactinfo>` UDP datagram for
  N1MM-networked dashboards.

Both are fire-and-forget on background threads, so a hung logging PC can never
stall your TX slot. During ARRL Field Day the WSJT-X UDP Status message reports
`special_op = Field Day`, as WSJT-X does, so JTAlert/GridTracker auto-activate
their FD behavior too. Winter Field Day reports none, since WSJT-X has no mode
for it.

Configure [N3FJP](settings-reference.md#n3fjp-integration-club-master-log) and
[N1MM+](settings-reference.md#n1mm-integration) in Settings ▸ Other programs.

### When the contest is over

Turn Contest mode off, on the Contest screen or with **Stop contest…** in Settings › Contests, and Nexus first
asks **Contest over?** with a short checklist. Nothing on it is ticked to begin with, and nothing is
done that you have not ticked:

- **Merge N contacts into my logbook**: the Contest screen's own merge. A contact already in the
  logbook is skipped, never added twice.
- **Export the Cabrillo log to Downloads**: the same file the Contest screen's Export Cabrillo
  writes.
- **Put back what the contest changed**: each of Callsign on the air, Operator at the key, Position
  name, Entry category, Entry class, Power category, Band category and Unassisted entry that the contest changed,
  shown as it is now and as it was before. Tick the ones you want back.

At a club it also says how many of this laptop's contacts the club's log does not have yet. They
still go to the host once this laptop is back with it, with the mode on or off, as long as Nexus
stays open with club sync on. So at the end of a club contest, wait until every laptop's chip reads
**Synced** before anyone turns the mode off, and on the host export the **Club Cabrillo** before
**Contest over?**: its button is on the Contest screen only while the mode is on. On the host,
putting your own call and entry class back changes nothing in the club's files: Club Cabrillo and
Club ADIF keep the call and class the club was hosted under, even with the mode turned back on to
reach them. A contact you then log on your own call stays in that laptop's own log and is not sent:
the club's log takes a contact only on the club's call, and the club block says how many it kept out.

**Turn off** does what you ticked and then turns the mode off. **Not now** changes nothing, and the
mode stays on. The merge and the export are done before the mode goes off, because they need the
contest's session; if one of them fails, nothing after it is done, the reason is shown, and the mode
stays on. With no contacts and nothing changed, the mode goes off at once, as it always did.

"Before" is how each of those settings was the first time one of them changed for this contest, or
when you turned Contest mode on, whichever came first. A change counts for the contest picked in
Settings › Contests from a week before it starts until it ends; with none picked, that is ARRL
Field Day's week, the contest Contest mode runs then. So the club call you typed into Settings on
the Friday is offered back as your own call on the Sunday night. Nexus keeps those values until you
have put them all back, or until the contest is over and the mode is off: turn the mode off after a
rehearsal with a row left unticked, and **Contest over?** offers it again when you turn the mode off
at the end. A press made through Remote cannot merge or export, as on the Contest screen.

### Take back the last contact

Logged a contact you should not have, or stopped your TU after the contact was already in the log? Press **Ctrl+D** from anywhere in a cockpit that shows the contest log strip, or click **Remove last** beside Clear. The first press names your newest contest contact on the strip's message line, for example `Remove K9AAA · 20m CW · 17:32 · 599 COOK? Press Ctrl+D again.` A second press within 5 seconds removes it. Any other key, the 5 seconds running out, or a new contact cancels it, and if the newest contact changed between the two presses nothing is removed and the strip says so. A held-down Ctrl+D counts as one press. The caret stays where it was, and Ctrl+D never keys or stops the transmitter: Esc still stops TX. A contact on a county line goes with all its counties. On the contest screen the newest row of the log has its own **Remove**, which asks the same way: click it twice.

Nothing is deleted. The contact leaves the QSO count, the score, the multipliers, the rate, the dupe check, the Cabrillo, the contest ADIF, the summary and a later merge into your logbook, and the contest screen keeps it under **Removed**. **Restore** there puts it back exactly as it was, with the same time, serial number and club-sync number, unless you have worked that station again on that band and mode since; then it stays removed and the screen says why. A removed contact's serial number and club-sync number are never handed to another contact, not even after a restart, because the journal keeps the removed contact, marked as removed.

The contact may already have gone elsewhere, and Nexus cannot take it back from there. The strip says where: N3FJP, the N1MM broadcast and WSJT-X listeners, once a slot boundary had sent it on to them, and your logbook if you had merged the contest, with the services that copy was uploaded to. Delete it in those places yourself if you need to. Removing it from the contest log never touches your logbook. The other way around does work: deleting a contact in the Logbook that you merged from the contest still running also removes it from the contest log (it appears under Removed, and Restore brings it back), the way an edit of its call or band in the Logbook already corrects the contest log.

**At a club the club takes it back too**, at a position or at the host: the host keeps the contact marked taken back, never deleted, every laptop's club dupe check and the club board drop it, and the club Cabrillo and the club's counts leave it out. **Restore** brings it back everywhere the same way. The strip says when: as soon as the host has it while this laptop is with the host, or once the link is back, and the club chip counts the take-back until then. Each laptop takes back only contacts it logged itself, the host's own included: a contact another position logged is taken back on that laptop, or, if that laptop is gone, in the club's Cabrillo file before you send it in. Every laptop in the club must run the same Nexus release, because an older one cannot take a contact back: the host turns it away when it joins and says to update it. Removal is not offered on the hosted Remote page or in the Remote client.

**Clear test contacts**, beside the exports on the Contest screen, takes every contact of this running out of the contest log at once, for the contacts you logged as a test before the start. The first click names how many, and a second click within 5 seconds clears them; a contact logged in between cancels it, and nothing is cleared. Each goes as Remove takes one: it waits under **Removed**, where **Restore** puts it back, it leaves the score, the dupe check and every export, and its club-sync number is never handed to another contact. Unlike Remove, Clear test contacts starts the serial numbers again: in a contest that sends a serial, the next contact is 001, after a restart too, and only in such a contest do the button's question, its tooltip and the notice after it say so. A contact you restore afterward keeps the number it was sent and does not move the numbers on, so a later contact can send that number again. At a club only this laptop's contacts go, and the club drops them on every laptop as it drops a removed one. Clear test contacts is not offered on the hosted Remote page or in the Remote client.

Remember that most sponsors check logs against each other: if the other station logged you, a contact you remove becomes a not-in-log for them. When in doubt, keep it.

### Edit a contact

A busted call, a mistyped exchange, or a contact logged on the wrong band or in the wrong mode is fixed where it stands, without taking it back. Press **Ctrl+Y** from anywhere in a cockpit that shows the contest log strip: your newest contact opens for edit in place of the strip's boxes, with the caret in its call. On the contest screen every row of the log has **Edit**, which opens that contact in its row. Change the call, the exchange they sent, the band or the mode, then press **Enter** or click **Save**; **Esc** or **Cancel** leaves it as it was. A contact on a county line is edited as one contact: its counties are in one box, joined by `/`, and an edit keeps the same number of counties.

The contact keeps its time, its serial number and its club-sync number, so an edit never uses up a number and the next contact is numbered as it would have been. The edit is in the journal before the screen answers, so a restart keeps it. The dupe marks, the QSO count, the multipliers and the score follow at once, for the edited contact and for every contact after it: a busted call corrected to a station you had already worked becomes the dupe it was, and a dupe corrected to the station it really was counts again. The Cabrillo, the contest ADIF and a merge into your logbook made after the edit carry the contact as edited. A new band clears the frequency the contact was logged on, which belonged to the old band, so the files give the band. Each box is checked as the strip checks it, so an edit cannot save an exchange the strip would not log.

The contact may already have gone elsewhere, and keeps what it said there: the screen names N3FJP, the N1MM broadcast and WSJT-X listeners if a slot boundary had already sent it on, and your logbook if you had merged it before the edit. Fix it in those places yourself; in the Logbook, an edit of its call or band also corrects the contest log. Enter in the edit only saves the edit, and sends nothing even with Enter Sends Message on. Ctrl+Y never keys or stops the transmitter: Esc still stops TX.

**At a club an edit is not offered yet**, at the host or at a position: club sync cannot carry an edit to the other laptops, and an edit made on one laptop only would leave the club's Cabrillo with the busted call. Take your newest contact back instead (Ctrl+D twice, or **Remove** on the contest screen) and log it again: the club drops it on every laptop. An older contact logged at a club is fixed in the club's Cabrillo file before you send it in. Editing is not offered on the hosted Remote page or in the Remote client.

### Wipe the line, and the operator box

**Alt+W** (or **Ctrl+W**, N1MM's other wipe key) clears the whole log line, the call and every exchange box (a signal report goes back to 59 or 599), from anywhere in a cockpit that shows the contest log strip; Ctrl+W typed in a text box that is not the log line's is left to that box. It releases the serial number in flight, and Enter Sends Message starts a new contact. Press Alt+W again right after, with no other key between, and it puts back what it cleared (Ctrl+W, as in N1MM, cannot be undone), call-history marks included, and the station gets its serial number back. On a Mac it is Option+W. **Clear** keeps Field Day's class and section in their boxes; Alt+W clears those too.

**Ctrl+O** takes you to the operator box from the contest log strip of any cockpit: the Contest screen opens with the cursor in its **Operator** box, where whoever takes the seat types their call and presses Enter. In the logger window the cursor goes to that window's own operator box. Only the screen changes: Contest mode, the FT8/FT4 role and the radio stay as they are. In Phone, leaving the screen stops a message the voice keyer is playing and discards a recording in progress, as any change of screen does, and says so.

Neither key transmits or stops a transmission, and neither takes Esc or Space.

### Winter Field Day scoring

Winter Field Day scores by **objectives**: the sponsor's thirteen for 2027, each worth an objective multiplier (OM).

```
total score = QSO points × (OM + 1)
```

"The +1 is for participating", so a log with no objective completed still scores its QSO points. QSO points are counted as at ARRL Field Day (phone 1, CW and digital 2, each station once per band and mode); there is no power multiplier and no bonus list.

| Objective | OM |
|---|---|
| Operate station equipment on alternative power | 1 |
| Operate 100% on alternative Power | 2 |
| Operate away from home | 3 |
| Deploy multiple antennas | 1 |
| Send and receive the WFD SSTV image | 2 |
| Make at least three contacts on a cross-band repeater | 3 |
| Send and receive at least one Winlink email | 1 |
| Copy the Winter Field Day Special Bulletin | 1 |
| Make at least 3 contacts on at least 6 different bands | 6 |
| Make at least 3 contacts on at least 12 different bands | 6 |
| Use multiple modes | 2 |
| Operate the event QRP | 4 |
| Operate six continuous hours during the event | 2 |

The contest screen lists them where ARRL Field Day lists its bonuses, under **Objectives**. Tick each one as you complete it, or mark it **Plan**: only a ticked objective counts. Ticking 100% alternative power counts station equipment on alternative power with it, as the sponsor says it qualifies you for that one, and twelve bands counts six. For six bands, twelve bands and multiple modes the row shows what your log has (bands with three or more contacts, and modes worked); you tick them yourself. When you submit, the sponsor's form asks you to select your completed objectives again. If your Power category and the QRP objective disagree, the list says so.

The claimed total is the same number on the contest screen and its pop-out, the club line, the club TV scoreboard, the score summary and the Cabrillo `CLAIMED-SCORE`.

**A satellite contact counts for nothing**: the sponsor's rules say "Cross-band, repeated, relayed, meshed, and/or internet-linked contacts do not count." Nexus logs it and keeps it (it reaches your logbook and LoTW when you merge the contest log), scores it zero, leaves it out of the Winter Field Day Cabrillo and ADIF files, and does not count it as a dupe of the same station worked without the satellite.

### Winter Field Day mode rules

The WFD rules ban the entire WSJT-X mode suite (FT2, FST4, FT4, FT8, JT4, JT9, JT65, Q65, MSK144, WSPR, FST4W and Echo, the sponsor's own 2027 list) while explicitly keeping RTTY and SSTV legal as Digital. JTTY is not on that list. Nexus carries this list as rules data. It does **not** block or disable any mode: a contact in one of them is logged and exported like any other, and counts for nothing in the score Nexus shows and claims. A later legal contact with the same station on the same band and mode group is not a dupe of it and counts. Staying inside the rules is your call; what Nexus does guarantee is that a digital contact is exported and pushed under the mode actually used (an RTTY contact says RTTY, never FT8), so a legal contact can never be misreported as a banned one.

### Winter Field Day spotting

The sponsor's 2027 rules say "You may spot yourself and others only via amateur RF." So while the event runs, a station with Winter Field Day switched on posts nothing over the internet: no PSK Reporter reports, no DX cluster spot from the Spot dialog, and no POTA self-spot, from the desktop or from Nexus Remote. The contest screen says so while the event lasts, the Spot and Spot me buttons say why if you press them, and Settings says so beside PSK Reporter. Receiving cluster and skimmer spots carries on, your PSK Reporter setting is not changed, and everything posts again once the event ends. The rules also allow asking for contacts only over amateur RF; Nexus cannot police that, so it is up to you.

### Enter Sends Message (ESM)

With **Enter Sends Message** on, each press of Enter in the contest log strip sends the contact's next message from your F-keys, and the press for the contact's last step logs it. It works in the CW, RTTY and Phone cockpits while a contest runs. It is **off** until you turn it on, separately for each cockpit, in [Settings → Contests ▸ Enter Sends Message](settings-reference.md#enter-sends-message) or with the ESM switch in the cockpit's TX dock.

#### How a contact runs

ESM starts in search and pounce (S&P). Pressing the key that holds your CQ switches to running, and clicking a spot switches back to S&P.

| You are | The strip holds | Enter sends |
|---|---|---|
| Running | no call | your CQ |
| Running | a call, and your exchange has not gone to it | his call and your exchange; if his exchange is not complete yet, the cursor moves to his first exchange box |
| Running | your exchange has gone, his is not complete | AGN |
| Running | your exchange has gone, his is complete | TU, and the contact logs |
| Running | a dupe of your own log, and your exchange has not gone to it | QSO B4, once; the cursor stays |
| Running | a dupe QSO B4 has gone to, and his exchange is complete | nothing; the contact logs, marked a dupe, for 0 points |
| S&P | no call, or a call whose exchange is not complete | your call |
| S&P | a complete exchange | your exchange, and the contact logs |
| S&P | a dupe of your own log | nothing, and nothing logs |

**A dupe calls you while you run.** Enter sends QSO B4 once (**F7** in the CW and RTTY contest sets), and the next Enter logs the contact, marked a dupe and worth 0 points, without sending anything. If his exchange is not copied yet, that Enter sends nothing and logs nothing and the strip says so: copy it, or press Alt+W to clear the line. If your exchange had already gone to him, the contact goes on as any other, AGN or TU and the log; in a QSO party a dupe shows only once his county is in the box, by which time you have usually sent your exchange. In S&P Enter sends nothing to a dupe: you do not call a station you have already worked. The **Log** button and Alt+Enter log a dupe at any time, sending nothing.

In S&P, when call history completes his exchange as you type his call, the first Enter still sends your call, and the next sends your exchange and logs the contact.

With **Call once (S&P)** on, your call goes once per station: the next Enter sends AGN instead. If you correct a busted call after your exchange went out, the corrected call gets your exchange again. In Phone, when you are running, Enter plays nothing for his call and your exchange: you say them yourself, because a recording cannot say a callsign, and Enter moves the cursor to his exchange.

His exchange counts as complete only with what you gave for this contact: what you typed or picked, the 5NN or 59 nobody changed, or a box filled from call history (marked **history**). A box filled from call history counts as copied: Enter sends and logs it as it stands, so type over it when the station sends something different. In Field Day, the class and section the strip keeps from your last contact count only once you type them for this one.

**In the TX dock**, beside the ESM switch, the plate shows **Run** or **S&P** (click it to switch) and what the next Enter does: the key or keys it sends, which glow on the dock, or why it sends nothing, or why ESM steps aside. Its tooltip reminds you that Alt+Enter logs without sending anything.

#### The rules

1. ESM is off until you turn it on, separately in the CW, RTTY and Phone cockpits. Nothing turns it on for you, and it remembers your choice.
2. It works only in the contest log strip of those three cockpits while a contest runs. It does nothing in FT8, FT4 or any FT mode, nor in Digital, Tempo, PSK, SSTV or APRS, nor on the hosted Remote page.
3. Enter sends the message of the next step: CQ, his call and your exchange, TU, your call, your S&P exchange, AGN, or QSO B4. The message comes from your own keys where you mapped them to that step, and otherwise from the built-in set's layout, and it goes out by the same path, with the same checks, as that F-key would send it.
   - If your set has no message for the step, Enter sends nothing and logs nothing, and the strip names the step.
   - If your set has no step mapped at all, ESM steps aside: Enter logs as it does with ESM off.
4. Enter sends only when TX is already on, the dial is inside your license privileges, and no clock repair is running. In Phone it also needs you not to be holding PTT, the keyer not to be recording, and the radio not to have the mic. Otherwise Enter sends nothing and logs nothing, and the strip says why.
   - While the RTTY auto sequence runs or Continuous TX is latched, or while the Phone voice keyer is hidden, ESM steps aside: Enter logs as it does with ESM off, and says why.
5. Enter never turns TX on. After Stop TX, Esc or the watchdog, Enter is refused until you turn TX back on yourself: in CW by sending with an F-key, in RTTY with the TX button, in Phone with PTT. Going to another screen and back does not turn it on either.
6. One press, one message. Holding Enter sends once. Alt+Enter logs without sending anything.
7. The call it sends is the call in the strip.
8. The contact logs the moment you press Enter for its last step: TU when you are running, your exchange in S&P, and for a dupe that called your run, the press after its QSO B4. It logs only a complete exchange, and only once that last message has started. An Enter that is refused logs nothing.
   - If you then stop that message, with Esc, Stop TX or the watchdog, the contact stays logged and the strip has already cleared for the next one. The strip says so. To take the contact back, press Ctrl+D twice: it leaves your contest log, score and exports, and you can restore it from the contest screen. At a club the club log drops it too.
   - If you stop an earlier message of the contact (his call and your exchange, or your call), it counts as not sent, and the next Enter sends it again rather than logging.
9. On a dupe of your own log, Enter sends QSO B4 once when you are running and your exchange has not gone to him, and the next Enter logs the dupe; in S&P it sends nothing and logs nothing. A club dupe (another position worked them) stays a warning, and Enter goes on as it would for a new call.
10. An SCP (Super Check Partial) match is never sent and never logged until you accept it. A box filled from call history counts as copied: Enter sends and logs it as it stands, so type over it when the station sends something different.
11. Esc and Stop TX stop it at any step, from anywhere in the cockpit.
12. Nothing is sent by a timer. Every message is one press of yours.

#### Which key sends each step

The built-in sets use the standard contest F-key layout: **F1** CQ · **F2** his call and your exchange · **F3** TU · **F4** your call · **F6** your S&P exchange · **F7** QSO B4, to a dupe that calls you while you run · **F8** AGN. **F5** (his call alone) stays a key you press yourself. RTTY's Contest set uses this layout, and so do CW's contest sets and its Field Day set; the [CW chapter](cw.md#contest-and-field-day-keys) lists their texts. RTTY's Everyday set and CW's everyday set have no steps.

The voice keyer's slots follow the same layout: **F1** CQ · **F2** your exchange · **F3** TU · **F4** your call · **F8** AGN. No slot holds his call and your exchange, because you say those yourself when you run. **F5**, his call alone on CW, and **F6** stay yours, because a recording cannot say a callsign. A slot with no recording plays nothing, and the strip names the slot to record. AGN used to be on **F5**: if you ran ESM in Phone with AGN there, **F5** keeps whatever you recorded and the update gives **F8** a copy of it, so every slot plays what it played before. The keyer has no F7, and no slot holds QSO B4: until you record one in a slot of your own (**F5** or **F6**) and map QSO B4 to it in Settings → Contests ▸ Enter Sends Message, Enter plays nothing for a dupe and the strip names the step.

**Your own keys.** Settings → Contests ▸ Enter Sends Message lists the steps for each cockpit: the active CW profile, each RTTY set, and the voice keyer. For each step, pick the key that sends it, or two keys that go out as one message (F5 then F2, for a set that sends his call and then the exchange). Phone takes one slot per step. A step you leave on *Built in* uses the built-in key, and each row shows what Enter would send there, or why it would send nothing. The mapping is saved with its set: a CW profile carries its own, and so does each RTTY set. A CW profile still on the built-in sets shows their steps and has nothing to map until you customize it in Settings → CW.

### Run the whole club on Nexus (club sync)

![Field Day Club Sync in Settings: Host a club event switched off, Event name "W0XYZ Field Day", Host port 42073, an empty Join event at box and a Find club events button.](../img/manual/settings-club-sync.webp)

*The hosting and joining half of Club Sync (then headed Field Day Club Sync) in Settings ▸ Contests,
Nexus 1.26.1. Hosting is off here — nothing is listening on the network until
you turn it on.*

If every position runs Nexus, you don't need a third-party master log at all.
One PC at the site turns on **Settings ▸ Contests ▸ Club Sync ▸ Host a club event**;
every other position presses **Find club events** and
clicks the event it finds, which joins it at once and saves only the join
address (or types the host's address into **Join event at** and saves).

- **The host says where to join it.** Its Contest screen, and the club section
  of Settings, say that it is hosting, on which port, and at which of its
  network addresses, after **Positions join at**, each with the name of the
  adapter it is on (Wi-Fi, Ethernet). That address is what the other laptops
  type into **Join event at**; typed without a port, an address joins port
  42073. The same line counts the other positions connected. When the host
  cannot host, the line says why: another program using the port, a port that
  would not open, or a contest club sync does not run.
- **Every other laptop says where its join stands**, under **Join event at**
  and on the Contest screen, with Contest mode on or off: looking for the host
  at that address; joined, with the event, the host's call, this laptop's
  position and its club code; turned away, in the host's own words; cannot
  reach the host, because nothing listens there or nothing answers, with what
  to check; or the host lost, and Nexus trying again.
- **In a Field Day club, a laptop on another class or section is told.** When
  its class or section is not the host's, in ARRL Field Day or Winter Field
  Day, the same two places say **The club is 3O WI, this computer is set to
  1H WI.** with a button, **Use 3O WI**, that sets this laptop to the club's.
  Nothing changes until you press it, logging and syncing go on either way, and
  the line goes away once the two agree. Contacts already logged stay as they
  were sent; the line under it says how many were sent with another class or
  section. The host's Contest screen names the laptop too. If it is the host
  that is wrong, correct it there; a class this event does not have, such as
  June's 3A in winter, is never offered to a laptop. **RTTY Auto** sends the
  new class from its next contact; one under way at the press ends with the
  class it began with and is logged with that one. A laptop or host on an
  earlier release says nothing of it.
- **Find club events** listens for 5 seconds. The host announces itself once a
  second on every network it is on, so a laptop with Wi-Fi and a cable, or with
  the virtual adapters WSL, Hyper-V or a VPN add, is found on each of them.
  When it hears nothing it says what to check; typing the host's address always
  works where a Wi-Fi network keeps laptops apart.

From then on:

![The club section of the Contest screen: a synced chip, the event and host callsign, club totals and Pop out board, a band-by-mode grid placing each position, and one row per operating position with band, mode, operator, QSO count and rate.](../img/manual/fieldday-club-board.webp)

*The club section on a joined position's Contest screen, Nexus 1.26.0-beta.7, with made-up
calls. The chip beside **Club** is the sync state, the event and host are named next to it, and
the club totals sit on the right beside **⧉ Pop out board**. The grid places each position on
its band and mode; each row below it is one operating position, and the grayed **GOTA** row carries a ⚠ because the host has not heard from
it inside the stale line. **This is fixture state, not two instances that actually synced** —
no second Nexus was running, so the picture shows what the board looks like, not evidence that
a club sync worked.*

- Each logged contact streams to the host the moment it lands; the host merges
  everything into one club log and pushes the club totals back.
- Every laptop shows the **club log**: the club's contacts, newest first, with
  the position that logged each and another position's repeat marked as a dupe,
  the same list the host shows, updated as contacts reach the host. A laptop
  back from a dropout catches up as it rejoins. It is view only: each laptop
  takes back only its own contacts.
- Every position gets a **club dupe warning while typing** — if another tent
  already worked that call on this band and mode (and, at a QSO party, from
  the county you have typed), you're told before you call. It's a warning, not
  a lock. A repeat of a contact in your own log is no lock either: if you log
  it, it stays in the log marked **DUPE** and scores 0 points.
- Every laptop's **county or sections board** shows what the whole club has
  worked, so everyone sees what the club still needs: a county, state or
  section another position logs turns green with a ✓ on the host's board and
  on every other laptop's within a second, and this laptop's own are marked ⌂
  in the color its name has in the grid below, with a legend over the board
  and both counts ("34/102 worked · 12 on this laptop"). A laptop or host on an
  earlier release shows only its own, as before.
- A live **band board** shows where every position is (band, mode, operator,
  rate), stale-marked the moment one goes quiet; a position the host removes
  reads **Removed** after its name on every laptop's board within a heartbeat
  (5 seconds). Above it a grid puts each
  position's name in the cell of its band and mode, colored on the host by its
  link (green Connected, amber Reconnecting, red Lost), so a band and mode
  nobody is on is an empty cell. It has its own **Club Board**
  button in the left rail under Contest, and its own window — one click, on a
  second monitor or a corner of the big one, in bigger type than the dashboard
  copy because it is watched from across the tent. **Pop out board** in the club
  header opens the same window. The rail button is there whenever Field Day is
  on, before you have switched sync on: with sync off the window names the route
  that starts it rather than showing an empty board. The web scoreboard below
  carries the same band and mode per position, so the screen facing the room
  answers "who's on 20?" too.
- The sync chip tells the truth: **Synced**, **Behind n**, or **Offline** —
  contacts logged offline are journaled and re-sent automatically on
  reconnect, Contest mode on or off. If the host PC dies, enable hosting on
  any other position; everyone re-joins and sends their contacts again. The
  dead host's own contacts, and a laptop's that never synced, go in with
  **Import a laptop's file…** on the new host: choose that laptop's contest
  journal (`fieldday_backup_` and 8 characters, `.adi`, in its Nexus settings
  folder). It merges them as sync would, says what it added and what it kept
  out, and adds nothing the second time.
- The host exports the merged **club Cabrillo / ADIF**, deduplicated the way
  the rules score it (earliest contact wins). A contest that wants repeats
  reported, such as the New York QSO Party, keeps them in the file, scoring
  zero.
- **Ctrl+D works at a club.** Pressed twice (or **Remove last**), it takes your
  newest contact back from the club too: the host keeps it, marked taken back
  and never deleted, every position's club dupe check and the board drop it,
  and the club Cabrillo and the club's counts leave it out. **Restore** under
  **Removed** puts it back everywhere. A laptop away from the host when it
  takes one back catches the club up when the link is back; its chip counts
  the take-back until then. Each laptop takes back only contacts it logged
  itself, the host included: a contact another position logged is taken back
  on that laptop, or, if that laptop is gone for good, in the club Cabrillo
  before you send it in. Every laptop in the club must run the same Nexus
  release: an older one is turned away when it joins, and told to update.

Hosting listens only while the toggle is on, but then anyone who can reach
this computer can connect to it, on any network it is on, not only the club's:
a hotel or campground Wi-Fi included. There is no join password, so anyone who
reaches it can join and add contacts to the club log; the connection can only
carry log rows, never key a transmitter or change a setting. Turn hosting off
when you are not at a club site. The N3FJP/N1MM pushes above keep working alongside if you
want both.

**Any contest on the picker, with two exceptions.** The club log runs the
contest the host has picked, under that contest's own rules: its exchange (a
QSO party keeps every county, and a mobile in a new county is a new contact),
what counts as a dupe (the Illinois QSO Party counts CW and digital as one
mode), its scoring and multipliers, and its own Cabrillo file and header lines.
The two exceptions are contests whose merged log would be wrong: one with a
serial number in the exchange (Sweepstakes, CQ WPX, the California QSO Party),
because the whole entry's numbers must run in one sequence and every position
gives out its own, and CQ World-Wide, whose log must say which transmitter
made each contact. For those a station neither hosts nor joins, and the contest
screen and the Club Sync settings say why. Every position must pick the
**same contest** as the host: a position logging another one is refused when it
joins, and the club chip names both contests. The [spectator
scoreboard](#the-spectator-scoreboard) shows the club's own contest too. The
manual's Field Day page has the steps for the Illinois QSO Party.

Before any club event:

- **Windows Firewall.** On each Windows laptop, press **Allow Nexus through Windows Firewall**
  in the club section of Settings ▸ Contests. Windows asks
  for administrator rights once, as it does for **Repair clock**, and Nexus adds
  three inbound rules for itself on **Private and Public** networks, so a site
  network Windows calls Public works too: TCP on the **Host port** (42073 unless
  you change it), UDP 42074, which the host announces itself on and **Find club events**
  listens for, and TCP on the spectator scoreboard's port (7373 unless
  you change it). They are named "Nexus club sync - …". The line beside the
  button says whether they are in place; a second press, or a changed Host
  port, replaces them, and **Remove Nexus's firewall rules** takes them out.
  The rules let any computer in, on Private and Public networks, and they stay
  until you remove them.
  With Windows Firewall off there is nothing to allow, and club sync works as
  it is. If Windows itself blocks Nexus, which is what a Cancel at its own
  question leaves (and a block wins over any allow), or blocks every incoming
  connection, the line says so and where to change it. On a laptop where you
  have no administrator rights, allow Nexus by hand under Windows Security ▸
  Firewall & network protection ▸ Allow an app through firewall, on Private and
  Public networks. When a laptop cannot reach the host, check the host's
  firewall; when its Find club events hears nothing, check its own.
- **Set every clock first.** Nexus never changes a PC's clock. Each position
  measures its clock against the host's every 5 seconds over the club link, and
  from 2 seconds off its club line says so ("This PC's clock is 3 s behind the
  host's"); past 30 seconds the line is a warning. The host's club board has a
  **Clock** column for every position, with a dash for one running an older
  Nexus. The contact times in the club log and in each Cabrillo file still come
  from each position's own clock, and when two positions log the same contact the
  club log keeps the earlier one, so put a wrong clock right in that PC's own
  date and time settings. Set every laptop from one source, a phone for example,
  before the event starts.

### The spectator scoreboard

Turn on **Spectator scoreboard** (Settings ▸ Contests ▸ Club Sync)
and any browser on the site network can show the club's board: a TV or a
projector with nothing installed. While it is on, anyone who can reach this
computer can open the board, on any network it is on, so turn it off when you
are not at a club site. The Settings row shows the address to open. The
board is made to be read from across a room, at 1080p and at 4K:

- the **claimed score**, made the contest's own way (QSO points times the power
  tier for ARRL Field Day, times the objectives for Winter Field Day, times the
  multipliers for a QSO party, plus the bonuses), and the **rate**: the last hour,
  the last ten minutes, and a bar for each hour;
- a **map of what the contest counts**: the sections globe for the two Field Days,
  and for the Illinois QSO Party the state's 102 counties, each lit when the club
  works it, with the host's own county outlined;
- each position's **band and mode right now**, the contacts by band and mode, the
  multipliers with their counts and caps, the bonus stations, the latest contact,
  the clock and the time left.

**Any station can show it.** The host shows its own club. A position shows the
host's board, fetched from the host it joined, so the TV can sit at any table with
a spare laptop; the host's Spectator scoreboard has to be on too, on the same port.
If the host can't be reached, the TV says so in plain words, keeps the last board
it had and comes back by itself. A station with no club says so, with what to do.
Add `?theme=light` to the address for the light board, or `?theme=auto` to follow
the TV's own setting.

---

### Build your own contest

A club sprint, a local QSO party or a net's contest night that Nexus does not ship can be built in
the contest setup. Open it with **Start contest…** (Settings ▸ Contests) or **Set up a contest…**
on the Contest screen. Under **Your contests**, press **Build your own…** and go through four steps:

1. **Basics.** The contest's name (shown as you type it, never translated), an optional short name
   for the header, and its **Cabrillo contest name**: the `CONTEST:` line of your log and the contest
   in your ADIF log, in capital letters, digits and `-`, as the sponsor spells it. Tick the modes it
   runs on; this is a reminder only, and Nexus logs a contact in any mode. Then say when it runs:
   **every year on a weekend** (a month, the 1st to 4th or the last full weekend, the start in hours
   after 0000Z on its Saturday, and its length) or **one date** (a UTC date and start time, and its
   length). A contest runs for 1 to 72 hours.
2. **Exchange.** Up to five fields both stations send, in order: signal report (RST), serial number,
   state or province, Field Day class, ARRL/RAC section, CQ zone, ITU zone, power, a 4- or 6-character
   grid, your age, your name, or a text field you give a caption (up to two). Each station sends the
   same fields.
3. **Rules.** Whether a station counts once in the contest, once per band, or once per band and mode,
   and the points a CW, phone or digital contact is worth. There are no multipliers: the score is the
   points of every contact added up. When the exchange has a 6-character grid, you can instead **score one point per km between the locators, plus one**,
   the IARU Region 1 VHF rule (the distance between the
   centers of the two locator squares, truncated to whole km, plus one; a contact in your own square
   scores 1; a 4-character locator received counts as its `MM` square). A 4-character grid exchange
   does not offer it: the rule measures between 6-character locators. That is how the EU VHF contests and
   the monthly activity days score. The rule's locator multiplier for the 50 and 70 MHz MGM contests
   is not part of it.
4. **Check.** What you would send, a contact as your Cabrillo log writes it, and, if something stops
   the contest from being saved, what it is. **Save contest** installs it and picks it; the usual
   setup steps follow, then Start.

Next stays grayed while a box the step needs is empty, and the line above the buttons says which.

**Your age, name or text** is typed on the setup's exchange step, or in Settings ▸ Contests ▸ Your
station data while the contest is picked, as one word of letters, digits and `/`. It is kept on this
computer, for that contest only, and an exported contest file never carries it. A contest that sends one will not start while it is blank.

**FT8 and FT4.** When your contest's exchange has exactly the shape of one of WSJT-X's contest
messages, and FT8 or FT4 is one of its modes, Nexus sends that message on FT8 and FT4, as WSJT-X does
in the matching Special operating activity. The stations you work need the same activity set in
WSJT-X (Settings ▸ Advanced ▸ Special operating activity). The builder names the match on the
Exchange and Check steps, with the CQ Nexus calls and the exchange it sends.

| Your exchange, in this order | WSJT-X activity | On the air |
|---|---|---|
| Field Day class, ARRL/RAC section | ARRL Field Day | `CQ FD K1ABC FN42`, then `W9XYZ K1ABC 2B EMA` |
| Grid (4 characters), with "CQ TEST" chosen | NA VHF / ARRL Digi | `CQ TEST K1ABC FN42`, then the grid |
| Grid (4 characters), with "CQ WW" chosen | WW Digi | `CQ WW K1ABC FN42`, then the grid |
| Signal report, serial number — or signal report, state or province — and you said Yes | ARRL RTTY Roundup | `CQ RU K1ABC FN42`, then `W9XYZ K1ABC 579 0013` or `579 MA` |
| Signal report, serial number, grid (6 characters) | EU VHF | `CQ TEST K1ABC FN42`, then `<W9XYZ> <K1ABC> 570013 FN42AB` |

For a Roundup-shaped exchange the builder asks "Use RTTY Roundup messages on FT8 (CQ RU)?"; the answer
is No unless you change it, because most club contests with that exchange are not meant to run as the
Roundup. The report in the Roundup and EU VHF messages comes from how strongly Nexus hears the other
station, as WSJT-X makes it (529 to 599). The Roundup message carries serials 1 to 7999 and a US
state, Canadian province or DC; a higher serial or another QTH (DX included) is refused, at Call CQ
or at the double-click, rather than sent wrong. EU VHF needs your six-character locator, and sends a
serial above 2047 as 2047, exactly as WSJT-X does.

Any other exchange uses the standard FT8 and FT4 messages (grid and signal report) and does not send
its exchange; the builder says so. On any other FT-family mode (FT2, FT1, DX1) a contest you build
sends the standard messages.

**Edit, Export, Delete and Import.** Each of your contests has **Edit…**, **Export…** and **Delete**
in the setup's list, and in Settings ▸ Contests while it is picked. **Export…** saves the contest's
definition to a file you choose, to share with your club; **Import…** in the setup reads one. If you
already have the contest, Nexus asks whether to **Replace it** or **Keep both** (the copy gets a new
Cabrillo name, which you can change). **Delete** asks first, and is refused while the contest is the
picked one; contacts already logged in it stay on your computer. Once contacts are logged in a
contest, its exchange and Cabrillo name can no longer change, because the log's contacts were made
with them: **Save as a new contest instead** makes a new one beside it.

A contest in your contests file that this version of Nexus can't use (one saved by a later version,
say) is listed under Your contests with the reason, and stays in the file until you delete it.

Club sync and RTTY Auto do not run a contest you build. If a
contest you picked has been deleted, or its file could not be read, Nexus says so and asks you to
pick a contest; it never runs ARRL Field Day in its place.

## POTA / SOTA hunter

The hunter is for **finding activators, not running activations**. It polls the
official feeds (pota.app and SOTAwatch) every 60 s.

![The POTA / SOTA hunter: the park list line with Update, Import CSV and Hunted ✓ (312), the POTA, SOTA, WWFF and All toggles with Only new, BAND and MODE chips, a SORT selector set to "Workable now", and four activators, each with its park, badges, frequency and a HUNT button.](../img/manual/pota-hunter.webp)

*The POTA / SOTA hunter in Nexus 1.26.1. The activators, parks and counts are
documentation fixtures.*

### The tour

Live spots with program toggles (**POTA / SOTA / WWFF / All**, and **Only new**), band and
mode filter chips, park names, and two ranking badges:

- **NEW PARK** — the reference has never appeared in your log (computed from your
  own ADIF, not an external tracker),
- **BAND OPEN** — PSK Reporter confirms your signal is reaching that band within
  the last 15 minutes.

### Hunt an activator

![An activation running: a green box reading "Activating POTA US-1234", a "US-1234 27 of 10 · valid" chip, P2P 2, the grid, Spot me, Activation window and Stop; under it the Activation pane with the park's count, the rate, and the contacts newest first.](../img/manual/pota-activation.webp)

*An activation of my own running, in Nexus 1.26.1. The green box stands beside the hunter list
and counts the contacts stamped with the park; the **Activation** pane under it lists them,
with the other park on a park-to-park contact. While it runs, the hunter's rows gain a **P2P**
badge beside **NEW PARK** (references never logged) and **BAND OPEN** (the band is two-way
now), and **HUNT** stays on every row. The tags themselves land in the logbook's **PARK**
column. A fixture activation: nothing was hunted, logged or uploaded to POTA.*

1. Click **HUNT** on a spot. Nexus atomically registers the park as a pending
   hunt target, QSYs to the spot's frequency and mode, and opens the right
   cockpit.
2. Work the activator. The **next QSO you log with that call** — matched by base
   call, so `/P` suffixes don't break it — is automatically tagged with
   `SIG`/`SIG_INFO` (POTA) or `SOTA_REF` in standard ADIF, ready for the POTA
   uploader.

To listen to one spot after another without leaving the list, turn on **Stay on this
board** beside **Only new**. **HUNT** then tunes the radio and marks the row, and the
board stays up. When you hear a station you can work, press **Open Phone**, **Open CW**
or **Open FT8/FT4** in the Hunting line at the top: that screen opens with the call and
the park filled in, and the radio is not tuned again. While you stay on the board,
**HUNT** on a phone or CW spot leaves **TX On/Off** as it was. Opening Phone or CW turns
TX on, as opening them always does, unless you had stopped it (**Stop TX**, **TX Off**
or the transmit watchdog). The button goes once you open an
operating screen, by it or by the menu; **HUNT** brings it back. The choice is off until
you turn it on, is remembered, and is on the POTA / SOTA screen only, not in its pop-out
or in Conditions.

The pending hunt tags **only the first matching QSO** and **expires after 4 hours**,
so a stale park reference can't contaminate an unrelated contact next
week. To end it sooner, click **✕** on the hunt banner at the top of POTA / SOTA,
or on the 🌲 hunt tag above the log line, which also takes the park the hunt
filled in out of the log line. Activators also appear as chips on the [Needed board](needed-dx.md) when
they're heard on the air. Clicking a Phone or CW activator there sets no hunt: it
puts the call and the park in that cockpit's log line, which tags the contact
when you log it, and **Clear** on the log line clears both. An FT8, FT4 or RTTY
activator clicked there still sets a hunt, because the hunt is how its park
reaches the contact.

An FT8 or FT4 contact with no hunt pending for its station is tagged too, when that station is
spotted at just one park or summit on the contact's band: see
[the Needed board](needed-dx.md#every-need-tag-and-its-priority).

### The Activation pane

While you activate (**I'm activating** on POTA / SOTA), the **Activation** box shows:

- each park's contacts today, as the strip counts them: `US-1234 7 of 10`, then **3 to go** or
  **valid**, and the park-to-park count. A two-fer has a line per park;
- how long the activation has run, and how long until 0000Z, when the counts start again at 0;
- the rate over your last ten contacts and the contacts in the last hour, read as the contest rate
  meter reads them;
- the activation's contacts, newest first.

Add it to a cockpit's box, the dashboard rail or Conditions like any other box, or press
**Activation window** on the POTA / SOTA strip to open it in a window of its own beside the
cockpit. It sends nothing and has no buttons.

The Logbook's **This activation** button (shown while one runs) lists the same contacts: your
park, on every UTC day the activation has run — so a run past 0000Z shows both days, and a
contact from the same park earlier that UTC day is in it too, as it is in POTA's file for that
day. **Filters ▸ Save** keeps the view under a name, and **Filters ▸ My park / summit** finds
any activation of yours later: your own reference, matched whole.

**Stop** opens the *Activation over?* checklist. Tick **Export the ADIF files for POTA** to write
one file per park per UTC day (`CALL@US-1234-20261026.adi`, the Logbook's own per-activation
export), and **Post QRT** (once you have spotted) to spot QRT after its usual confirm. Below them
it reminds you of a `K-` reference, contacts that carried no grid, a state line with no state
picked, and that the files are yours to upload at pota.app. Nothing is ticked to begin with;
**Keep activating** changes nothing.

### Sending the file to POTA

**Logbook ▸ Export activation** writes the same file for the park-day you pick. Once it has,
**Open POTA's upload page** appears beside it. One click opens POTA's *My Log Uploads* page in your
browser and shows the file in its folder, on Windows, Mac and Linux, with nothing to set up. Some
Linux desktops open the folder without selecting the file.

The next step is yours: log in to POTA there and drop the file on the page, or choose it. Nexus
holds no POTA login and sends nothing to POTA, so it never hears whether the log arrived. POTA's
page is where you find that out.

You don't need this button at the park. With no internet the browser just can't load the page, and
the file stays in Downloads for when you are back online. The button shows only for the activation
you just exported; if it has gone, pick that activation and export it again. If the file
has been moved, renamed or deleted, Nexus says so, and **Export activation** writes it again. If
Nexus can't open a browser, it gives you the address to type; if it can't open a file manager, it
tells you where the file is.

## Honest limits

- **The POTA/SOTA section is hunter-only** — Nexus helps you *chase* activators;
  it isn't an activation logger for running your own park/summit.
- **Winter Field Day's objectives are ticked by you** — the log-checkable ones show
  a hint from the log, and nothing is ticked for you.
- Field Day **won't start until class and section are set** — that's a guard, not
  a bug.
- **Only a double-click on a CQ, or a reply to one from JTAlert or GridTracker, works the station in the contest.**
  A double-click on a station that is calling
  you, a roster or station card click, and the Tx1 to Tx6 rows still work the
  station outside the contest with the standard FT8 messages, and the contact goes
  to your log, not the contest log.
- **Club sync does not run serial-number contests, CQ World-Wide or a contest you built.**
  A club running Sweepstakes, CQ WPX, the California QSO Party, CQ WW
  or its own contest logs on each position.
- **A contest that is not on the list:** build your own (above), or log it as one with the same exchange. The
  Scandinavian Activity Contest (RS plus a serial number, each station once per
  band) logs as CQ WPX: pick it in Settings ▸ Contests ▸ Event, then switch on
  Contest mode. Before you send the log, change the Cabrillo file's `CONTEST:`
  line to `SAC-SSB` (or `SAC-CW`) and delete its `CLAIMED-SCORE:` line: the score
  Nexus shows is WPX's, and the sponsor works out its own.
- **You can't tell the Field Day log which band a contact was on** — it records
  a band per contact, but always the one the radio is on at the moment you type
  the entry; nothing lets you name a different one. Log as you work, not
  afterward.

## Related guides

- [Operate — FT8/FT4 digital](operate-digital.md)
- [Needed — DX that's on the air now](needed-dx.md)
- [Logbook & QSL](logbook-qsl.md)
- [Settings reference — Event](settings-reference.md#event) and [Field Day](settings-reference.md#field-day)
