# DXpeditions

The DXpeditions section is your expedition planner: active operations on the air
now, the forward calendar of what's coming, your **needed status** for each one,
and — the part that earns its keep — a per-day forecast of *your* best shot at
each entity plus a wake-me alarm that only fires when the expedition is actually
on the air.

DXpeditions ships enabled — the wizard turns everything on — and the DX/awards
and 6m/VHF goal profiles both keep it. If you have trimmed sections, switch it
back on in
[Settings ▸ Nexus itself ▸ Features](settings-reference.md#features). It never
touches the rig on its own: nothing here retunes until you press **▶ Work**, and the
QSO itself still happens in a cockpit. It tears off to a second monitor with **⧉ Pop out**.

## The tour

The section is three panes: **On the air now** at the top, for what you could work today;
**Coming up** under it, a time line of the weeks ahead; and, down the right side, the
**detail panel** of whichever operation you last selected in either.

![The top of the DXpeditions section. A line reads "5 DXpeditions on the air now · 6 announced" beside a green LIVE badge. Under it the On the air now table, "sorted by your next window", with the columns Call, Where, For you, Ends, Your next window (modelled) and Today (UTC). Five rows: VP8XYZ, South Georgia Island, Never worked, until Dec 6, "OPEN NOW · 20m until 19:00 UTC"; ZD7ABC, St. Helena, Not confirmed, "15m · opens in 1 h"; 5W0ABC, Samoa, Worked, "20m · opens 03:00 UTC"; FO5XYZ, Austral Islands, New band, "40m · opens 04:00 UTC"; T32XYZ, East Kiribati, Never worked, "30m · opens 07:00 UTC". Each row has a star, an alarm clock and, on four of them, a Work button naming the band, and ends in a strip of 24 small bars with the present hour outlined.](../img/manual/dxpeditions-work-now.webp)

*On the air now in Nexus 1.26, on made-up operations. The operations, needs and windows on your
screen are whatever the feeds and the propagation model say at that moment.*

**The top line** counts what is on the air now against what is announced, and the badge beside
it is the data's own provenance: **LIVE**, **PARTIAL**, **CACHED *n*m** or **NO LIVE DATA**. A
cached badge means you are reading the last good fetch, not the present.

**On the air now** has one row for every operation on the air, whether or not you still need
it, in the order of your next chance: open now first, then by how soon the window opens, then
the ones with no opening today. Each row carries:

- the **call** — click it to show that operation in the detail panel;
- the **☆ chase toggle**, which alerts you when your modelled window opens *and* live spots
  confirm them, and the **⏰ wake-me alarm** beside it;
- **▶ Work *band*** — jump the rig to that band and open the right cockpit. It works the same
  band the row's window names. An operation that is open now can always be worked; one that
  opens later is offered ahead of time only on a band you still need;
- **Where** — the entity;
- **For you** — **Never worked**, **New band**, **New mode**, **Not confirmed** or **Worked**
  (what counts as a new mode is **Count new modes by class** in Settings ▸ Spots and alerts);
- **Ends** — the last announced day;
- **Your next window** — **OPEN NOW · *band* until *time***, ***band* · opens in *n* h** or
  ***band* · opens *time***, in UTC and your local time, or **no opening today**. It is
  modelled, by the propagation engine you picked, and it names only a band the operation
  announced;
- **Today (UTC)** — 24 bars, one per UTC hour, each as bright as the best band is likely that
  hour, with the present hour outlined.

When nothing is on the air the pane says so plainly rather than sitting empty: *"No announced
DXpedition is on the air right now."*

**The detail panel** opens with the answer in a sentence — what the operation is for you and
when your next window is — then its dates, the short-path and long-path bearings and the
distance, the announced bands and modes, how to call (`Standard FT8 — call at your offset`,
Fox/Hound, or a SuperFox warning), the week's best days, and **Today, band by hour (UTC)**: a
24-hour row per band, which is where a "Fair" turns back into numbers you can argue with. Its
buttons are **▶ Work *band*** for each band you still need, **☆ Chase**, **⏰ Wake me before
the window**, **◎ show on map** (open Conditions with that expedition selected) and
**Website** (the expedition's own page, or their QRZ page when no site was announced).

## Core workflows

### Plan your shot

![The Coming up pane: "the next 8 weeks, one bar per operation", with the sources NG3K · DX-World named at the right. A row of filters reads All, Only what I need, Starting within 7 days and On the air too, beside a legend of five colours: Never worked, New band, New mode, Not confirmed, Worked. Under a scale of weeks from Nov 28 to Jan 16, six rows each name a call, its entity and how soon it starts — 3Y0XYZ Bouvet Island in 3 d, KH8XYZ American Samoa in 5 d, S79ABC Seychelles in 8 d, JD1XYZ Ogasawara in 12 d, VK9XYZ Lord Howe Island in 17 d, H40ABC Temotu Province in 26 d — with a coloured bar across the days it is announced for and a vertical line at now.](../img/manual/dxpeditions-calendar.webp)

*Coming up in Nexus 1.26, on made-up operations.*

**Coming up** is a time line of the next eight weeks: one row and one bar per announced
operation, and a line at now. A bar's colour is what the operation is for you, as the legend
names it; on this screen **Never worked** is red. An operation that starts after the last week
shown keeps its row and says in how many days it starts.

The filters above the track narrow the rows: **All**, **Only what I need**, **Starting within
7 days**, and **On the air too**. **On the air too** is on at first, so the operations already
on the air are on the track as well, with the week before today; turn it off and the track
starts today, its first row the next operation to start. Nexus remembers your choice. A filter
that matches nothing says so.

A row's name is the button that selects it: click it and the detail panel shows that
operation, with the planning controls — **Best days this week**, the band-by-hour chart, the
chase star, the alarm and the link to the expedition's page.

Under the band-by-hour chart, **Recent spots** lists the newest spots of the selected
operation's call, up to five, with its portable forms (such as `/P`, `/MM` or a prefix before a
slash): the band, frequency, mode, spotter and how long ago. The chart is a forecast; the
spots show whether anyone is hearing the operation now. With none in the last 20 minutes it
says so. It is left out while Nexus has no spot feed: **Connect to spot networks** off,
Unassisted mode on, or no callsign set yet.

**Best days this week** is a strip of seven chips, one per day from today, coloured by *your*
modelled best shot that day. Dimmed chips are days the operation is not on the air. Hover a
chip for that day's best band, or "no modelled path" when there isn't one. This is your own
station's forecast, not a generic one: it uses the propagation engine you picked in
[Settings ▸ Spots and alerts](settings-reference.md#propagation), and the chart under it says
which engine produced its numbers.

To plan a chase:

1. Select the operation in **Coming up** and read **Best days this week** in the detail panel.
2. Hover the best-coloured day for the band Nexus models as your strongest opportunity.
3. When the window comes, work them with **▶ Work *band*** on their row in **On the air now**,
   or through the [Operate cockpit](operate-digital.md) — turn on **Hound** mode for the pileup
   ([Settings ▸ FT8 and FT4](settings-reference.md#ft8-and-ft4), or the
   DXpedition chip selector in the Operate cockpit). Active expeditions also
   surface on the [Needed board](needed-dx.md) and the
   [Conditions map](connect.md) when heard.

### Set a wake-me alarm

![The detail panel for T32XYZ, East Kiribati, number 52 most wanted. It opens "Never worked. Your next window is 30m, opening at 07:00 UTC", lists its dates, bearing, announced bands and modes and how to call, then Best days this week and a band-by-hour chart for 30m and 40m. At the foot are a Work 30m button, a "Chasing" button, a button reading "Waking you 30 min before the window", a lead selector reading 30 min, "show on map" and "Website".](../img/manual/dxpeditions-alarm.webp)

*An armed wake-me alarm in Nexus 1.26, on a made-up operation. **★ Chasing** is the chase
toggle and the ⏰ button under it is the alarm; the lead selector beside **◎ show on map**
reads **30 min**. The time basis is the chart above them — a band × hour grid running 00Z to
23Z — so the lead counts back from the window's UTC start, never from local time.*

1. Select the operation and click **⏰ Wake me before the window** in the detail panel, or the
   **⏰** beside the **☆** on its row in **On the air now**. (The star is the *chase* toggle —
   it alerts you when your window opens and live spots confirm them. The ⏰ is the loud one.)
2. Pick a lead time in the selector that appears — 5, 15, 30, or 60 minutes before the window
   opens. The button then reads **⏰ Waking you *n* min before the window**.
3. At window-start minus your lead, you get a loud repeating beep (~60 s, with a
   Stop button) plus a banner that stays until you dismiss it.

The alarm is honest about *when* it fires: it only goes off while the expedition
is **actually on the air**, it survives an app restart, and it never re-fires the
same window twice. To test it cheaply, arm one whose strip shows an opening
within the hour and set a 5-minute lead.

## Honest limits

- Best-shot colors and windows are **modelled**, using your prediction engine and
  station details — treat them as a forecast, not a guarantee. The **live spots** mark beside a
  band in the detail panel is the exception: that band is confirmed by real PSK Reporter reception toward the DX
  region. Live spots on the [Needed board](needed-dx.md) are the ground truth.
- **The board sets you up; it does not work anybody.** **▶ Work *band*** jumps the rig to that
  band and opens the right cockpit — the QSO happens there, in the digital, CW or Phone
  cockpit, as it does everywhere else. Nothing on this screen keys a transmitter.
- **Nothing here retunes on its own.** Opening the section, an alarm firing, a chase alert — none
  of them move the radio. Only **▶ Work** does.
- **The counts are as fresh as the badge says.** **LIVE** means the feeds answered; **CACHED *n*m**
  means you are reading a fetch that old; **NO LIVE DATA** means the board is showing
  nothing current at all. Read the badge before you trust a "on the air now".
- **A SuperFox operation cannot be worked here.** Nexus has no SuperFox decoder in this
  version, so those transmissions never reach the decode list and Hound mode cannot help. The
  detail panel says so. Work it in WSJT-X and log it back in Nexus.

## Related guides

- [Needed — DX that's on the air now](needed-dx.md)
- [Operate — FT8/FT4 digital](operate-digital.md) (Hound mode)
- [Conditions — map + propagation](connect.md)
- [Awards & Journey](awards-journey.md)
