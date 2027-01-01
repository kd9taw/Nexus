# Logbook & QSL

The logbook is Nexus's system of record: a persistent ADIF 3.1.8 store with full
round-trip fidelity. It holds callsign, grid, entity, state, band, frequency,
mode, the string RSTs each mode actually uses (FT8's "−12" and CW's "599" are
both first-class), name/QTH, notes, POTA/SOTA references, and a per-QSO upload
state for every online service — so "what has actually been uploaded where"
survives restarts.

## The tour

Open it with **Log** in the top bar, then **Logbook** in the row under it (the other two
sections of Log are [Awards](awards-journey.md) and [Stats](stats.md)).

![The Logbook: its toolbar, the summary line with the QSL key, the table of contacts and the contact card.](../img/manual/logbook.webp)
*The Logbook in Nexus 1.26.0-beta.7 (Dark theme), newest contact first, with one contact selected. From the top: the toolbar, the summary line with the QSL key, and the table; the contact card is at the right. The callsigns are made up, and this computer's graphics cannot draw the globe, so the table starts at the top.*

From top to bottom:

- **The toolbar.** At the left, the **search** box, the **Unconfirmed only** chip,
  **Filters** and **Columns**. At the right, four groups, **Import**, **Export**, **Sync**
  and **Tools**, with two buttons that stay out on their own: **Upload to LoTW** and
  **Log QSO**.
- **The summary line.** How many contacts the log holds, how many the list is showing when a
  search or filter narrows it, how many wait to go to LoTW, how many you have picked, and the
  **QSL key**.
- **The globe.** Above the table, a 3-D globe puts a dot on every grid square in the log. Drag
  the divider under it to change its height, and
  **Settings ▸ Maps and waterfall ▸ Map & globe ▸ Logbook globe** turns it off. A computer without a
  real graphics processor never shows it; one whose graphics have no WebGL2 gets a line
  saying so in its place, and if the globe stops working the band says that. Either way the
  table, its search, editing and import work as always.
- **The table**, one contact to a row, with a line for each new UTC day.
- **The contact card**, at the right of the table on a window wide enough for it.

**On another logbook?** In a window you started with a profile that keeps a logbook of its own,
an amber line here names the profile, and an amber **LOG** tag beside your callsign says the
same on every screen. Contacts go into that logbook, never into the station's. See
[Data & log folder](settings-reference.md#data--log-folder).

### The four groups

A click on a group opens its buttons on a line under the toolbar; a second click closes it.

![The right end of the Logbook's toolbar with the Export group open under it.](../img/manual/logbook-tray-export.webp)
*The **Export** group, open, in Nexus 1.26.0-beta.7. The other three open the same way.*

| Group | What is in it |
|---|---|
| **Import** | **Import ADIF** (an ADIF, ADX or Cabrillo file; you see what the file holds before anything is written), **Sync confirmations** (a report you downloaded from the LoTW website) and **Import POTA** (a pota.app export; it adds park references to contacts you already have and never adds a contact) |
| **Export** | The **from** and **to** dates, the **made as** and **ADIF for** pickers, **Export ADIF**, **Export selected** and **Export CSV**. When the log holds a park or summit activation, a picker for it and **Export activation**; when it holds contacts by more than one operator, **Export per operator** |
| **Sync** | **Download confirmations** (LoTW and eQSL, whichever you have set up), **Fetch LoTW**, **Sync QRZ**, **Check confirmations** and **Mark on LoTW**. Two more appear only when there is something for them: **Check eQSL sent marks** and **Fix satellite uploads** |
| **Tools** | **⧉ Pop out** (the Logbook in a window of its own), **Check park states**, **Cards to send**, **Recently deleted**, **Clean up**, **Update from callbook** and **Purge log** |

Every exported file is saved in your Downloads folder.

### The Logbook in a window of its own

**Tools ▸ ⧉ Pop out** opens the Logbook in its own window, on a second monitor if you like. So does a
right-click on **Logbook** in the list that opens under **Log** in the top bar. A right-click on
**Log** itself opens the section you last used there; after Awards or Stats, Nexus says that
screen has no window. The window opens where you last put it, and if it is open when you close Nexus
it comes back at the next start.

- Both windows show the same log, and a contact logged in either appears in both. If you save a
  change to a contact that was changed in the other window meanwhile, Nexus refuses it and says so.
- Columns and saved filters are shared: a change in one window reaches the other. The search, the
  filter in use and the sort are each window's own.
- **Log QSO** can stay open: its band, its frequency and its mode are
  followed until you type a call or change one of the three yourself (see [Add or edit a QSO by hand](#add-or-edit-a-qso-by-hand)).
- Closed with something typed that is not saved (a new contact, a correction, or a contact's card), this
  window asks first: **Keep editing** leaves everything as it is, **Discard and close** drops it. With
  nothing typed it closes at once. Closing the main window closes Nexus, this window with it, and
  asks nothing.
- `Esc` in this window does not stop a transmission. Use **Stop TX** in the main window.

### The table

Each row is one QSO. A click on a header sorts by that column, and a second click turns the
order around; Shift-click a header to add it as the next sort key. **Date (UTC)** and
**Time (UTC)** are two columns that sort on the same moment.

- **Call, band, frequency, mode, date, time, reports** — the contact itself.
- **Country** — the DXCC entity, from the contact's own DXCC number where it has one, else
  from its callsign, with its flag where the column has room for one. Click it to
  [set it by hand](#set-a-contacts-country-by-hand). A few entities show no flag: the disputed
  ones (Western Sahara, Spratly Islands, Scarborough Reef, Pratas Island and the Chagos Islands),
  the Antarctic ones, and those that are no country (the ITU, the Vienna center and the Order of
  Malta). Nor does a contact whose country is not certain: a `/MM` or `/AM` station, one whose callsign
  places it nowhere, and, unless it was logged with a DXCC number, a call whose suffix does not say
  where it is (`/R`, `/4`) or with more than one slash.
- **Park** — the park, summit or WWFF reference worked, or your own activation's.
- **QSL** — five letters, one for each service; see [The QSL column](#the-qsl-column) below.
- **Notes** — the contact's comment, which is shared on the QSL, and your private note.
- **✎** edits the contact and **⋯** opens its menu: everything else you can do with one
  contact is one deliberate choice there.

A click on a row selects it and shows it in the contact card. Double-click it, or press
Enter on it, to open its full card. A click on the callsign itself opens that station's
station card, with what your log and your callbook know about the call. From the keyboard,
↑ and ↓ move between contacts, PgUp and PgDn move a page, Home and End go to the first and
the last, and Delete asks whether to delete the contact. To pick several, Ctrl-click a row (⌘-click on a Mac), Shift-click to pick a run,
or press Space on the row the keyboard is on; Esc clears the pick. The picked rows are what
**Export selected** writes.

**Search** matches the call, grid, band, mode and date. The **Unconfirmed only** chip beside
it shows only the contacts without an award-eligible (LoTW or paper card) confirmation — a QSL
you have *requested* but not received still counts as unconfirmed and stays in that list. A contact you confirm while the chip is on (a paper card marked received, from its QSL menu, the edit form or the
contact card) leaves the list, and a note says so, with **Show all** to turn the chip off and take you to the contact in the
whole log.

### The QSL column

![The QSL key above the table, the QSL column of the first rows, and the contact card of the selected one.](../img/manual/logbook-qsl-column.webp)
*The QSL key and the column it explains, in Nexus 1.26.0-beta.7. The selected contact's card, at the right, says the same five things in words.*

Every contact shows the same five letters in the same order, so the column reads down the page
as a grid:

| Letter | Service |
|---|---|
| **L** | LoTW |
| **Q** | QRZ Logbook |
| **E** | eQSL |
| **C** | Club Log |
| **P** | Paper QSL card |

The color of a letter is its state, and the **QSL key** at the right of the summary line
names each one:

- **Confirmed** (green) — that service confirmed the contact, or for **P**, you marked the
  card received.
- **Uploaded** (bright) — sent and accepted, not confirmed yet. For **P** it means you marked
  a card or request sent.
- **Sent, no answer yet** (dim) — sent, and the service has not answered; for **P**, a card
  waiting in **Cards to send**.
- **Refused** (amber) — the service refused it.
- **Not uploaded** (faint) — nothing sent and nothing received.
- **Corrected, not sent yet** (dim, as Sent, no answer yet) — only on **L**: a satellite contact that
  **Fix satellite uploads** corrected and that has not gone to LoTW again yet. It is owed, not
  refused, and the next upload to LoTW sends it. The QSL key does not list this state.

Rest the pointer on the letters and the tooltip says the state of each in words, with what each
confirmation is worth, the day an eQSL card arrived, and how and when you sent a paper card.
An eQSL that eQSL marks Authenticity Guaranteed carries a small **AG** on its **E**. An older
record that says only "award-confirmed", with no word on which service, shows a green **✓**
after the letters.

**Only L and P earn ARRL award credit.** A LoTW confirmation and a paper card are
award-eligible; an eQSL and a QRZ match are confirmations, but ARRL does not accept them for
DXCC or WAS. This matters — see [Awards & Journey](awards-journey.md). Club Log confirms
nothing back to your log, so its **C** only ever shows the upload.

### The contact card

![The contact card beside the table, showing one contact and its confirmations and uploads.](../img/manual/logbook-dock.webp)
*The short contact card beside the table, on a 1920-pixel-wide window, in Nexus 1.26.0-beta.7.*

On a wide window, one click on a contact fills the right side of the Logbook with it. On the
widest windows that is its full card; on a narrower one it is the short card above, with
**Open card** for the rest; on a window too narrow for either, double-click the row and the
full card opens over the table.

The **✕** at the top right of the card at the side closes it, and the table takes the whole
width again. If you typed something on the full card and have not saved it, Nexus asks first.
Click the row again, or go to another contact, to bring the card back. Esc does not close it:
in the Logbook, Esc closes the edit form and clears the picked rows.

![The full contact card, with every field of the contact in boxes.](../img/manual/logbook-contact-card.webp)
*The top of the full card in Nexus 1.26.0-beta.7. Every box can be corrected; **Save** writes the change.*

The full card holds every field of the contact to correct: call, date and the time on and off
in UTC, band, frequency, mode, reports, power, name, QTH, grid, state, the park, summit and
WWFF references (theirs and yours), IOTA, your grid and rig, **QSL sent** and
**Card received**, the comment and your notes. Under each time box a line reads the same
moment on this computer's clock ("= 14:27 local"), naming the day when it is not the UTC day.
**More fields** lists every other ADIF field the contact carries, to correct, remove or add
one. Below that are the award status, the path the contact took, your other recent contacts
with the call, and the contact's history: every change made to it, each with its Undo.
**Lookup** asks your callbook about the call, and **QRZ ↗** opens its QRZ page in your
browser. For a contact eQSL confirmed, the card says whether eQSL marks it Authenticity
Guaranteed and shows the message its sender wrote to you.

### Filters

![The Filters panel, open under the toolbar.](../img/manual/logbook-filters.webp)
*The **Filters** panel in Nexus 1.26.0-beta.7.*

**Filters** narrows the list by field: call (a prefix such as `K1`, or a pattern with `*`
and `?` such as `*/P`), band, mode, a range of dates, DXCC entity, continent, CQ and ITU zone, their grid,
state, county, IOTA, a park, summit or WWFF reference (theirs or yours), contest, the path a
contact took, and a word in the comment, name or QTH. Each service has its own picker —
**Confirmed**, **Sent** or **Not sent** for LoTW, eQSL, Paper QSL and QRZ; **Sent** or
**Not sent** for Club Log. **Award need** shows the contacts whose band slot is worked but not
yet confirmed for DXCC, WAS, WAZ, VUCC or FFMA: confirming one of those adds credit. Every
field you set must match. Each filter in use shows as a chip beside the search box with an ×
to remove it, the button counts them (**Filters (2)**), and a set you use often can be given a
name and saved.

**My call** is your own side: the call you made the contact under. It lists every call in your
log with its number of contacts, for an old call and a new one, or a club or event call. It goes
by the station call the contact records, or by its operator when it records no station call, as
written: `KD9TAW` and `KD9TAW/P` are two entries. **None recorded** is there when some contacts
name neither, as some imported ones do. Nexus never fills one in from your settings.

### Columns

**Columns** chooses what the table shows, in six groups: Contact, Location, QSL, Uploads,
Contest and My station. Tick a column to add it: the end time, name, satellite and
propagation; QTH, state, their grid, IOTA, county, CQ and ITU zones, continent, distance, the
park's name and the path; the dates a card was sent and received and LoTW and eQSL confirmed;
each service's upload state; a contest contact's exchange; and your own grid, rig, power,
operator and call (**My call**). Untick one to hide it. Drag the right edge of a column's header to change its width
(or press Alt+← / Alt+→ on the header); double-click the edge to put it back. Drag a column's
header left or right to move the column (or press Alt+Shift+← / Alt+Shift+→ on the header); a
click on a header still sorts by it. A header too wide for its column breaks onto a second
line. The table uses the whole width of the window; one with more columns than fit scrolls
sideways inside the table, its header with it. Nexus keeps the choice, the order included, in
your settings, and **Reset to the default columns** in the same menu, or
Settings ▸ Logbook ▸ Logbook display, puts the default table back. Dates are shown the way
**Settings ▸ Look ▸ Workspace ▸ Date format** says.

**Typing a call on a Russian, Greek or other keyboard layout.** The log form's callsign box types
the Latin letter on the key you press, so there is no need to switch layouts for each call: with a
Russian layout on, the keys for R, 1, A, B, C type R1ABC. Names, QTH and comments stay as you type
them. In CW, RTTY and PSK the log form shares its call with the box your macros send, so there, as
in a contest's entry line, the call stays as typed. Input methods that build characters from
several keys (Chinese, Japanese, Korean) still need their Latin setting.

**What each contact records.** Besides the call, band, mode and reports, a contact you log
carries:

- **When it started and ended.** A contact from the Phone, CW, RTTY, PSK or Satellites
  entry strip starts when its call was entered and ends when you press Log, as a JS8
  contact does.
- **Your side of it**: the operator (**Operator at the key**, or your station call when that
  is blank; ADIF OPERATOR), your grid (MY_GRIDSQUARE) and, on everyday contacts, your
  **State** (MY_STATE), all from [Settings ▸ You](settings-reference.md#operator--radio);
  the rig (the active radio); and your power (TX_PWR): the power measured on your last over, or
  your **Station power** where nothing was measured, or always if you pick **My Station power**
  under **Power logged with each contact** in
  [Settings ▸ Power and safety ▸ Amplifier](settings-reference.md#amplifier). With neither, no
  power is logged. A park or summit activation logs the park's state, never your
  home one. Your LoTW uploads leave out a grid or state Nexus filled in itself, so TQSL keeps
  signing from your Station Location.
- **The worked station's continent** (CONT) and **the distance to it** in km (DISTANCE) when
  both grids are known.
- **What your callbook lookup said**, when you looked the station up before logging (the
  callsign card or the log strip): name, QTH, grid, state, county (CNTY), CQ and ITU
  zones, position (LAT/LON), e-mail, web page and QSL manager (QSL_VIA), plus whether they use
  LoTW, eQSL or paper cards and their UTC offset. Every way of logging takes it, the FT
  auto-log too; nothing waits for a lookup. Where the station is comes only from its own
  callbook entry, never a home call's entry for a /P or a station at a park, and a LoTW
  confirmation's grid, county or zones replace a callbook one.
- **An IOTA reference only when you take it.** When a DX-cluster spot comment for the call names
  an island group, or your callbook lookup does, the log strip, the Logbook's Add form and the
  log popup show it as a chip ("IOTA EU-131 · from the spot"). Press **Use** to log it, or ×
  to leave it out; nothing is filled in by itself, and a reference you typed is never replaced.
  Use is for that one contact: the next starts with nothing taken, even with the same station.
  When two spot comments for the call in the last 20 minutes name different groups, none is
  offered. An FT contact logged by itself with no popup logs without one. A reference taken this
  way stays in your log and its exports but goes to no service, and not to DXKeeper or HRD
  Logbook (both can upload it themselves), until you confirm it on the contact card or edit it.
  Confirming it later does not send it on to DXKeeper or HRD Logbook, which keep the contact as
  they first got it; once confirmed, a LoTW confirmation no longer replaces it.
- **Space weather**, when **Log space weather on each contact** is on (it is for a new
  installation) in
  [Settings ▸ Logbook ▸ Logbook display](settings-reference.md#logbook-display): the K index,
  A index and solar flux (K_INDEX, A_INDEX, SFI), and nothing when the latest reading is more
  than 3 hours old.
- **The path it took**, when the Path card had worked out the path to that station within six
  hours of the contact: whether the signal most likely went the short or the long way around,
  how sure, and why. Nexus keeps this in your own log and its exports only; no service is sent
  it. Nexus never fills in the antenna heading or antenna path (ANT_AZ, ANT_PATH) itself; set
  ANT_PATH yourself on the contact card when you know it. A contact that did not go by the
  ionosphere (a satellite, EME or repeater contact) is not graded.

A field the contact already carries (from WSJT-X, an import or what you typed) is kept. A
contact whose start is more than 3 hours before you log it gets no operator, rig, power, grid
or state from your current settings, since they may not be what you used then.

## Core workflows

### Add or edit a QSO by hand

Press **Log QSO** for the manual entry form; the button reads **Close** while the form is
open. It seeds the draft from **what you were actually running**: log a contact from the
[Phone cockpit](phone.md) and the draft says SSB, from [CW](cw.md) it says CW — no more
accidental "FT8" voice contacts. In Phone it is SSB, FM or AM, whichever Nexus has put the radio
in: by the Mode panel, Settings, a memory, a repeater, a satellite or Remote, and SSB again when a
band change ends FM. A mode you turn at the radio itself is not taken up, so change it in the
**Mode** box. A repeater you tune on the Repeaters screen, a satellite you work by voice on the
Satellites screen, and APRS put the radio on FM or SSB without opening Phone, so the form starts on
FM or SSB there too, also when you come straight from FT8, CW or another mode. After CW, a linear
satellite is CW if the radio keys the CW itself; with the sound card keyer the radio is on a
sideband there, and the form says SSB. If you open the CW, RTTY, PSK or JTTY screen after you picked
the satellite and work the station there, the form says that mode, also when you are back on the
Satellites screen. The form stays on the satellite's mode when the pass is over,
so you can log it then. It goes back to the other mode when you open that mode's screen, tune away
in Nexus, switch radios or turn the radio below 29 MHz. While the form is open, the band, frequency
and mode are followed until you type a call or change one of the three yourself. What you type in those three stays for
every contact you log after it, until you leave the Logbook or close its window. If you type a call,
change band on the radio and then type another call over it, the contact is logged on the band the
boxes still show. In the main window's Logbook the section (Phone, CW and so on) is the one you last
opened in that window, and a QPSK31 contact starts as PSK31; the Logbook's own window takes both
from the radio's section now. **QRZ**, beside the call, looks the station up and fills in
its name and grid. **Band** and **Mode** are lists of the usual ones: pick one, or type its first
characters with the keyboard on the list. **Other…**, the last line, takes one that is not listed,
such as 13cm for a satellite. If you pick a band the radio's frequency is not in, the frequency box is
emptied: type the frequency, or leave it empty and the contact is logged with its band alone. A frequency
you typed is never changed by a band, nor the band by a frequency. If the two do not fit, a line under
them says so, and both are logged as they stand. **Log** saves the contact. To change a contact you already have, press its
**✎**: the same form opens on it, with **Save** in place of Log. A box you do not touch keeps what the
contact had, also where the box shows less of it: it shows a frequency to four decimals.

![The manual entry form, open under the toolbar.](../img/manual/logbook-entry-form.webp)
*The manual entry form in Nexus 1.26.0-beta.7. The band, frequency and mode are the radio's; every other box is empty.*

The date and time boxes take UTC, and a blank time stamps the contact now. The date is typed in
the order **Settings ▸ Look ▸ Workspace ▸ Date format** says, which the empty box shows:
DD-MM-YYYY, MM-DD-YYYY, or YYYY-MM-DD with ISO and Automatic. 03-04-2026 is 3 April in the first
and 4 March in the second; a date with the year first is taken in all of them, and one that does not exist in
the chosen order is refused, never turned around. Once a time is
typed, a line under the box reads the same moment on this computer's clock. **End (UTC)** is
when the contact ended (ADIF TIME_OFF).

The form also takes **My grid** and **Rig**, your side of the contact (ADIF
MY_GRIDSQUARE and MY_RIG). Left blank, Rig fills itself from the active radio and
My grid from [Settings ▸ You](settings-reference.md#operator--radio), as on any contact you log as you make it (see
below). A contact whose time is more than 3 hours ago gets neither, so enter them
for contacts made on another radio or away from home. When you edit an existing contact, the form adds **QSL sent** (not sent,
bureau, direct or electronic) and **Card received**, the same marks as the row's
QSL menu, and lists what else the contact carries under **Also on this contact**. LoTW and
eQSL confirmations still come only from those services. Editing keeps a contact's
confirmations and upload state unless you change its callsign: a corrected call goes out
again to every service, and the confirmations matched on the old call are dropped.

When the open form stands taller than the pane holding it, as it can at a large UI scale,
the pane scrolls and the **Log** button that commits the contact is one drag away. It is a
scrollbar rather than more room: nothing moves at any window size where the form already
fits.

### Export the log

Open **Export**. **Export ADIF** writes the whole log, or, with a date in **from** or **to**,
only the contacts in that range of UTC dates. **Export selected** writes the rows you picked,
and **Export CSV** writes a spreadsheet. Each file goes to your Downloads folder.

**made as** narrows **Export ADIF** and **Export CSV** to the contacts you made under one of your
calls, as **Filters ▸ My call** counts them. With dates set as well, the file holds the contacts
that match both. While a call or a date narrows the export, the two buttons show how many contacts
the file will hold, and its name carries the call and the dates. A contact that records no call is
written without one. **Export selected**, **Export activation** and **Export per operator** do not
use it.

**ADIF for** picks the file **Export ADIF** and **Export selected** write. **Nexus (full backup)**,
the default, keeps every field, Nexus's own `APP_` fields included, so it loads back
in with nothing lost. **Another logging program** writes standard ADIF fields only, for a logger that
warns about fields it does not know; it keeps your private notes but leaves out the upload status,
and loaded back into Nexus it adds no duplicates.

### Keep a copy in a synced folder

Nexus can keep a copy of your whole log in a folder you choose, by itself. Turn it on in
**Settings ▸ Logbook ▸ Automatic log copy** and pick a folder. If Google Drive, OneDrive,
Dropbox or a NAS already syncs that folder, your log is kept there too. Nexus only writes
the file: the sync program does the rest, and Nexus needs no account or password for it.

- **When.** About two minutes after your last change, at most every 10 minutes, at least
  every 15 minutes while you keep logging, and when you quit. Nothing is written when
  nothing changed.
- **What.** One ADIF file with every contact and every field, your private notes
  included, so think about who else can open the folder. Passwords and settings are never in
  it. To load it back, use **Import**.
- **The name** is `Nexus log`, your callsign and six characters that belong to this copy of
  Nexus, so two stations can share one folder. If you change your callsign, a new file starts
  and the old one stays.
- **If a copy fails,** because the disk is full, a share is away or another program has the
  file open, the last good copy stays as it was. Settings says why, and Nexus tries again.
- **If the earlier copy is missing from the folder,** Nexus writes a new one and Settings says
  so. On a removable drive or a network share that can mean the drive is not connected, so
  check that it is.
- **Contacts the logbook refused** are not in the copy. Settings says how many there are, as
  **Export** does.
- **If the log is suddenly empty or more than a tenth smaller,** the earlier copy is kept
  beside the new one with `kept` and the date in its name, and Settings says so. Nexus never
  deletes a kept copy, so clear them out yourself when you no longer want them.

A copy is not a second logbook: nothing written to the file comes back into Nexus. Do not put
Nexus's own data folder in a synced folder; use this copy instead.

### Import a log

Open **Import** and press **Import ADIF**. It takes an ADIF file, an ADX file (ADIF in XML)
or a Cabrillo contest log, and shows what the file holds before anything is written: how many
records, their range of dates, how many are new and how many are already in your log, and any
problems it found. **Import** adds the new contacts and brings the confirmations and award
credits the file carries onto the ones you already hold; **Import new only** leaves the
contacts already in your log exactly as they are. Afterward a report accounts for every
field of the file, and the notice offers **Undo**.

### Upload to LoTW

![Two notices: one saying a batch was signed and uploaded, one saying LoTW rejected the certificate or Station Location.](../img/manual/logbook-lotw-upload-results.webp)
*The two answers to **Upload to LoTW** — **from two separate runs**, shown together here so
you can tell them apart. Above, the batch was signed and sent and now waits on the other
operators. Below, LoTW refused it, and the notice names the thing to go and fix rather than
saying "failed". Both replies are mocked for this capture: nothing was signed and nothing
reached LoTW.*

1. Set your **LoTW Station Location** (and optionally the TQSL path) in
   [Settings ▸ Uploads and lookups ▸ Confirmations](settings-reference.md#confirmations).
   Nexus signs through *your installed TQSL* against that named Station Location
   — no certificate or password is stored by Nexus.
2. Click **Upload to LoTW** in the Logbook's toolbar. The button shows the count of
   un-uploaded QSOs, and the summary line says it in words ("1 to upload to LoTW"); it signs
   and uploads the unsent batch. If you would rather
   not remember, turn on **Upload to LoTW automatically** in the same Settings
   group and Nexus runs that batch every few hours. It stops and waits for you if
   a batch is ever refused, and it is unavailable while *Sign from ADIF location*
   is on — that mode signs everything from wherever you are now, so it needs you
   to pick the moment.

   With *Sign from ADIF location* on, some contacts may not record which station call they were
   made under, as old imports often do not. Nexus then asks before it sends anything, for example
   "12 contacts record no station call. Upload them as KD9TAW?" **Sign all as KD9TAW** signs them
   under the call in Settings, and with your grid now where they have none; the call goes into the
   upload only, not into your log. **Upload the rest** sends everything else, and those contacts
   stay marked as not uploaded, so the next upload asks again. **Cancel**, Esc or a click outside
   the question sends nothing at all. If they were made under another call, record it first with
   **Clean up ▸ Bulk edit** (field STATION_CALLSIGN). A contact that names an operator but no
   station call is asked about too, and the question says how many name an operator other than
   you: signed, they go to LoTW under your call, and the operator's name stays in the record.

   To send one contact, open its **⋯** menu and choose **Upload to LoTW**: it signs that one
   contact with TQSL the same way. If you uploaded a log to LoTW with another program before
   you imported it, **Sync ▸ Mark on LoTW** marks the waiting contacts as already there, so the
   count stops offering to send them again; it sends nothing.
3. Pull confirmations back with **Sync ▸ Download confirmations**, which asks LoTW and eQSL,
   whichever you have set up; **Fetch LoTW** beside it asks LoTW alone. (The same download is
   in Settings ▸ Uploads and lookups ▸ Confirmations ▸ LoTW.) These only go one way, *down*; the upload is
   step 2 above. The first pull covers your whole history; later ones are incremental.
   Pulling also
   marks which of *your* uploads LoTW holds on file, so a pending contact reads
   "waiting on the other op," not "never uploaded."

   A first pull of a large log asks LoTW for one year of contacts at a time and can take a
   while. As long as data keeps arriving Nexus goes on, for up to an hour a year, and the **Sync**
   tray and the Connection log (Settings ▸ Uploads and lookups ▸ Connections) say how many MB
   have come in so far. If a year does not come through, press **Fetch LoTW** again later: each
   time it brings your new confirmations first and then goes on from that year. Only one download
   from LoTW runs at a time: pressing **Fetch LoTW** again meanwhile says that one is already
   running. If you have a second radio window open, it does not know of this window's download,
   so fetch in one of them only.

   Purging the logbook resets that incremental position, so the next sync after a
   purge pulls your whole history again rather than only what LoTW has matched
   since you last synced.

   You can also feed Nexus a report you downloaded from the LoTW website by hand —
   either **Import ▸ Sync confirmations** or **Import ▸ Import ADIF** works. Neither adds a
   contact from a LoTW report: each confirmation lands on LoTW for the contact it matches, and
   the import window says how many match no contact in your log.

**Check confirmations**, in **Sync**, is for a log that earlier versions of Nexus may have
confused: they could put one contact's confirmation, or its mark that LoTW holds the upload,
on another contact with the same station, band and mode on the same UTC day. It downloads
your whole history once from LoTW, eQSL and QRZ, each one you have set up, and lists every
contact holding a mark that the service's own records give to another contact or to none,
for you to tick and take off. Nothing changes until you press the button, nothing is
uploaded, and no paper card is touched.

### Send one contact to a service again

Auto-upload (configured per service in
[Settings ▸ Uploads and lookups ▸ Confirmations](settings-reference.md#confirmations)) pushes
each QSO as you log it. When one fails — a service was down, a key was
wrong — the contact's **⋯** menu sends that one contact again after you have fixed the cause.
A "duplicate" result is the benign "already there" answer, not an error.

![A contact's ⋯ menu, open beside its row.](../img/manual/logbook-row-menu.webp)
*A contact's **⋯** menu in Nexus 1.26.0-beta.7. The second line under an upload entry says where the contact stands with that service.*

From the top:

- **Best times** opens the best-times card for the call, and **Update from callbook** fills
  this contact's empty fields (name, QTH, grid and so on) from your callbook. Fields it
  already holds are never changed, and Undo takes it back.
- **Spot to the DX cluster** opens the spot form with the call and frequency filled in.
- **Upload to QRZ Logbook**, **Upload to Club Log**, **Upload to HRDLog**,
  **Upload to World Radio League** and **Upload to LoTW** send the contact to that service.
  Under the QRZ, Club Log and LoTW entries a second line says where the contact stands there:
  not uploaded, sent with no answer yet, uploaded, or refused, with the date.
  **Correct on QRZ Logbook** overwrites the copy QRZ already holds, one contact at a time, and
  shows you what will change first.
- **QSL** opens the paper-card marks (the next two sections).
- **Satellite**, shown when Nexus has LoTW's list of satellite names, tags the contact with
  a satellite or clears the tag.
- **Delete** asks first. A deleted contact can be put back from **Tools ▸ Recently deleted**.

### World Radio League

Paste your WRL API key in
[Settings ▸ Uploads and lookups ▸ Confirmations](settings-reference.md#confirmations) ▸ World Radio League
and it is verified
against your WRL account the moment you save it — your destination logbook is
found automatically. From then on every contact flows to WRL as you log it (the
auto-push switch is beside the key), and each contact's **⋯** menu carries
**Upload to World Radio League** for anything logged earlier. Bringing an existing log across?
**Export ADIF for WRL**, in the same block of Settings,
writes an ADIF shaped for WRL's own bulk importer — the right road for thousands
of historical contacts, which would otherwise trickle through a rate-limited
API one at a time.

### Mark a QSL sent

When you send a card or request, record it on the contact: open its **⋯** menu, then **QSL**,
and choose how it went — **Bureau**, **Direct** or **Electronic**. The contact's **P** turns
bright, and the QSL column's tooltip says "QSL sent" with the date and the way. Marking a
request sent does **not**
confirm the contact — it stays in the **Unconfirmed only** list until the reply
comes back. Once a contact is marked sent, the same menu offers **QSL NOT sent** to take the
mark back.

**Queue a paper card**, in the same menu, puts the contact on a list of cards still to
write (ADIF QSL_SENT=Q) without marking it sent. **Tools ▸ Cards to send** lists the queued
contacts to tick and prints their address labels; Nexus then asks whether the labels printed,
and marks the cards sent only when you say they did.

Earlier versions of Nexus copied the sender's own "QSL sent, electronic" mark
from each eQSL card onto your contact. While any contact still holds such a
mark, **Sync** shows **Check eQSL sent marks** with how many. Untick any you
set yourself in another program, press **Clear**, and the notice afterward
offers **Undo**. A mark you set in Nexus carries a date and is never listed.

### Mark a paper QSL card received

Nothing on the internet can tell Nexus that a card arrived in your mailbox, so you say so:

1. Find the contact in the Logbook.
2. Open its **⋯** menu, at the right-hand end of the row.
3. Open **QSL**.
4. Choose **Card received**.

A notice confirms it ("QSL card recorded for EA4XYZ") and the contact's **P** turns green.

![A contact's ⋯ menu with QSL open, and Card received highlighted.](../img/manual/logbook-qsl-menu.webp)
*Row **⋯** ▸ **QSL** ▸ **Card received**, in Nexus 1.26.0-beta.7.*

![The same row afterward: the P among its QSL letters is green.](../img/manual/logbook-card-received.webp)
*Afterward, in Nexus 1.26.0-beta.7: the contact's **P** is green, and its card says "Paper card received (award-eligible)".*

**A card you mark received counts toward your awards exactly as a LoTW confirmation does**,
straight away. The contact becomes award-confirmed, so its entity counts as confirmed for
DXCC, its zone for WAZ, and, for a contact with a station in the United States, Alaska or
Hawaii, **its state counts as confirmed for Worked All States**. WAS takes the state from the
contact's **State**, so check that box is filled in: a contact with no state can confirm
none. The contact also leaves the **Unconfirmed only** list.

The card is dated with today's UTC date (ADIF QSLRDATE), unless the contact already carries a
card date, for example from an imported log, which is kept; the **Card received** column
shows it. If you ticked the wrong contact, the same menu now offers **Card NOT received**,
which takes the mark and its date off again. The **Card received** box in the edit form and
on the contact card is the same mark.

### Set a contact's country by hand

An old log often carries no DXCC number on its contacts, and then a contact counts
by its callsign. That is wrong for a DXpedition on a 1×1 call: K1N reads as the
United States, though the 2015 operation was Navassa Island. Click the contact's
**Country** in the Logbook and pick the entity from the list, searching by name or
by DXCC number; the deleted entities are in it too. Nexus keeps the entity's
number on the contact as its ADIF `DXCC`, so every export carries it, and the
awards, the Needed board and the statistics count the contact as that entity.
The contact's country goes with the number: its ADIF `COUNTRY` becomes the
entity's name, and every export and upload names a contact that carries a DXCC
number by that number, so the two never disagree. The number is followed
strictly, as ADIF does: a Sicily contact carrying Italy's 248 is shown and
written as Italy, and so are the other WAE areas carrying their DXCC entity's
number. The new-entity, new-band and new-mode badges beside a call you type in
the log form, or pick in Operate, count the same way: a call from a WAE area is
its DXCC entity there (IT9 is Italy), so every contact with Italy counts,
including a Sicily contact logged without a number.
A contact that arrives with a DXCC number and no country, from an import
or another program, is given the number's entity. **Clear the DXCC number** in
the same list puts the contact back to counting by its callsign, and its country
back to the callsign's. Where LoTW confirmed the contact as another entity, LoTW's still
counts, and the Awards view lists the two side by side. This is set on the
station; a Remote browser shows the country but cannot change it.

A US call with its call area and state after the slash, such as W1AW/5AR, is in the
United States and in that state (AK is Alaska, HI is Hawaii). Nexus 1.26.3 and earlier read
that ending as a country, so an older contact may say Libya, or carry the home station's
details. Nexus fills in what was left blank; a country or state already written stays until
you correct it. The list may already show United States while the contact's own COUNTRY,
which exports carry, still says Libya: pick the country all the same.

1. Click its **Country** and pick **United States** (**Alaska** or **Hawaii** for those two).
2. Double-click the contact to open its card, and set the **State** to the one in the call. Clear
   the grid and QTH if they are the home station's.
3. Under **More fields**, remove CNTY, CQZ, ITUZ and CONT if they are there. Without them the
   contact takes its zone from the call. Then **Save**.

Nexus 1.26.4 and earlier could also log an FT8 or FT4 contact with the grid of another
place: W1AW/KL7 with W1AW's FN31, or K1ABC at home with the grid of an earlier KH6/K1ABC.
Double-click such a contact, clear the **Grid** (or type the right one), correct the
**State** if it is the other place's, and **Save**. If DISTANCE is under **More fields**,
remove it there too.

### Understand why a contact isn't confirmed

**Log ▸ Awards** carries a panel headed **Confirmations — why isn't this credited?**. It
explains, contact by contact, why award credit hasn't landed yet — no
upload sent, waiting on the partner, a date mismatch — with one-click fixes where
they exist. Reconciliation tolerates ±1 day of midnight skew and matches by
mode-class, so an FT4-vs-FT8 labeling difference doesn't orphan a confirmation.

In the Logbook itself, the **Unconfirmed only** chip lists the contacts still waiting, and
**Filters ▸ Award need** narrows them to the ones whose confirmation would add credit to an
award.

### Tidy the log

**Tools** holds what changes many contacts at once. None of it uploads or sends a contact
anywhere.

- **Clean up** opens five tools: **Duplicates**, **Bulk edit**, **Check**, **Blank grids**
  and **Update from callbook**. Each change is one entry in the history, undone whole by its
  Undo, and no tool changes the worked call. **Update from callbook** is also a button of
  its own in the group.
- **Check park states** lists the park and summit contacts whose state is not their park's,
  and corrects the ones you tick.
- **Recently deleted** lists the contacts you deleted. **Restore** puts one back exactly as
  it was, upload marks included, so nothing is sent again. How long they are kept is
  **Keep deleted contacts for (days)** in
  [Settings ▸ Logbook ▸ Deleted contacts](settings-reference.md#deleted-contacts).
- **Purge log** deletes every contact in the local logbook. It asks you to type a word
  first, and the notice afterward offers **Undo**.

## How uploads flow

Uploads happen in the **backend log funnel**: when a QSO is logged, the
configured connectors push it. You don't push from the logbook UI for the
auto-upload path — the entries in a contact's **⋯** menu are for *recovery* when an automatic
push failed. Credentials live only in the **OS keychain**; the Connections panel reads
back presence, never the secret itself.

### Which service does what, and which way

Eight services, and they do not all do the same job. Read the **direction**
column first: *out* means Nexus sends your contacts, *in* means Nexus fetches
somebody else's answer, and a service can be one, the other, or both. Only two
of them earn ARRL award credit.

| Service | Direction | What it needs | What starts it | Award-grade? |
|---|---|---|---|---|
| **LoTW** | out | your installed **TQSL** and a Station Location name (Nexus stores no certificate and no signing password) | **Upload to LoTW (N)** in the Logbook, **⋯ ▸ Upload to LoTW** for one contact, or the every-few-hours batch if you turn it on | **yes** |
| **LoTW** | in | your LoTW *website* login and password | **Sync ▸ Download confirmations** or **Fetch LoTW** in the Logbook, the same download in Settings, or an ADIF report you downloaded yourself | **yes** |
| **eQSL** | out | eQSL username + password (and the QTH Nickname if your account has several) | logging a contact, with auto-upload on | no |
| **eQSL** | in | the same | **Sync ▸ Download confirmations** in the Logbook, or **Sync eQSL now** in Settings — it pulls your InBox | no |
| **QRZ lookup** | in | a QRZ.com account username + password | typing a call in a log strip or pressing **QRZ** in the entry form | n/a — it fills name/QTH/grid, it is not a confirmation |
| **QRZ Logbook** | out | a QRZ **Logbook API key** — a *different* credential from the lookup password | logging a contact, with auto-upload on; or **⋯ ▸ Upload to QRZ Logbook** | no |
| **QRZ Logbook** | in | the same API key | **Sync ▸ Sync QRZ** in the Logbook, or the hourly pull, if you turn it on | no — a QRZ match sets *confirmed*, never *award-confirmed* |
| **HamQTH** | in | a HamQTH username + password | the same lookup, when QRZ is not configured or has no match | n/a — the free fallback for grid and state |
| **ClubLog** | out | account email, an **Application Password** (not your main one), the logbook callsign, and an API key | logging a contact, with auto-upload on; or **⋯ ▸ Upload to Club Log** | no |
| **HRDLog.net** | out | your station callsign and the account **upload code** | logging a contact, with auto-upload on; or **⋯ ▸ Upload to HRDLog** | no |
| **World Radio League** | out | a WRL API key — saving it *is* the opt-in | logging a contact; or **⋯ ▸ Upload to World Radio League**. **Export ADIF for WRL** for a historical log | no |

Two of those pairs are the ones that catch people out. **QRZ is two separate connectors**
— the XML callbook lookup and the Logbook API — with two separate
credentials, and configuring one does nothing for the other. And **LoTW's two directions are two different passwords**:
TQSL holds your certificate for the
upload, while the download uses your ordinary LoTW website login.

### How to tell it worked

Nothing here asks you to trust it.
[Settings ▸ Uploads and lookups ▸ Connections](settings-reference.md#connections) carries one row per configured connector, and the dot is painted
from the **last round trip**, never from whether a credential exists — a
revoked ClubLog app-password or a rotated QRZ key used to sit green forever
because the secret had not stopped existing. The row says one of seven things:

- **no credential** (gray) — nothing configured. There is nothing to be
  healthy about.
- **paused — auth failed, fix credentials** (red) — a kill-switch is holding
  every upload back. Fix the credential, then clear it.
- **failing** (red) — the last thing that happened was a failure. A second
  line gives the service's own words and how long ago: "failed 10m ago — …".
- **auto-upload off** (gray) — it can upload; you turned it off.
- **working** (green) — an upload got through and nothing has failed since.
  The second line reads "last upload 3h ago".
- **lookup only** (gray) — it never uploads, so it cannot be behind. This is
  what QRZ lookup and HamQTH read.
- **stored — not verified yet** (amber) — configured, on, and never once
  exercised. **This is not a problem and it is not a pass.** No news is no
  news.

Under the rows is a **connector log** — the last few dozen events with their
times, so "my log is missing a QSO" has a place to start. The QRZ Logbook row
also carries a **Test** button, which does a real round trip and reports what
came back.

Per contact, the QSL column tells you what went out and what came *back* (L, Q, E, C and
P), and the entries in the contact's **⋯** menu are the retry. A **duplicate** answer from any of these
services is the benign "already there", not a failure.

**When a push fails**, the fix is always the same shape: read the second line
on the Connections row for the reason, fix the credential or wait out the
outage, then use the **⋯** menu on the contacts that missed. Turning
auto-upload off and on again does not resend anything.

## Honest limits

- **eQSL and a QRZ-logbook match never count toward LoTW-grade awards** —
  they're a separate confirmation tier, enforced everywhere credit is computed.
- **HRDLog.net and World Radio League are logging/awards sites, not ARRL confirmation sources**
  — an upload there never earns DXCC/WAS credit.
- **A contact's ⋯ menu sends to five services, not six.** QRZ Logbook, Club Log, HRDLog,
  World Radio League and LoTW — there is no entry for eQSL, which goes out as you log,
  with auto-upload on.
- **A paper card is your word.** Nexus cannot check a card you mark received; it counts
  toward awards because you said it arrived.
- **Only LoTW, eQSL, QRZ and ClubLog leave a per-QSO upload stamp.** HRDLog
  and WRL pushes are recorded in the connector log and on the Connections row,
  not on the contact, so "did this one reach WRL" is answered by the log
  rather than by the record.
- **Nexus doesn't store your TQSL certificate or LoTW signing password** — LoTW
  signing is delegated to your installed TQSL.

## Related guides

- [Awards & Journey](awards-journey.md)
- [Stats](stats.md) — these same records counted by band, mode, year and entity
- [Coming from 1.25 — where things went](whats-moved.md)
- [Settings reference — Logbook](settings-reference.md#logbook) and [Confirmations](settings-reference.md#confirmations)
- [Operate — FT8/FT4 digital](operate-digital.md)
- [Contesting & POTA/SOTA](contesting-pota.md)
