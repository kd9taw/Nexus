# Report card

**Station ▸ Report card** shows how strongly a station is heard and how well it hears, band by band,
against the middle station of its area. The figures are the
[Open Spotting Network](https://openspotting.org)'s, for FT8 and FT4 from 160 m to 6 m, from the last
seven full UTC days. They are made once a day. A station new to the reports gets a provisional card,
renewed every 15 minutes. You need not take part in the network, and neither does the station you
look up.

**Nexus asks only when you press.** Opening the section asks nothing, and Nexus never asks for a card
by itself.

## What a press sends

This stands beside the button at all times:

- The callsign in the box goes to the network's server, `api.openspotting.org`. **Open** sends the card's
  callsign and the band. One callsign at a time.
- The network's server keeps no record of who asked. Cloudflare, which hosts it, keeps the request in
  its logs for up to seven days: the callsign in the box or on the card, the band you open, your
  internet address, the name and version of Nexus, and what Cloudflare works out from the address: the
  name of the network and the rough place, including country, region, city, postal code, approximate
  coordinates and time zone. Whoever runs the server can read that log.
- Nexus saves neither the callsign you look up nor the card. Both are gone when you ask for another or
  close Nexus.

During a contest, Field Day or an Unassisted entry a press sends nothing, and the page says so. Press
again when it is over.

## The tour

**The box** opens on your own callsign, and the button reads **Show my card**. With another callsign in
the box it reads **Show card**, and **Back to my callsign (sends nothing)** puts yours back. The server
uses the callsign without prefix or suffix, and the card says so when it did.

**The card** has one row for each band with something to say, and four columns: sending and hearing on
FT8, sending and hearing on FT4. Each figure is in dB, with its ± and its pair-hours.

- **0 dB is the middle station of the area** (its Maidenhead field) on that band.
- **±** is the range that 8 in 10 stations stayed inside from one week to the next.
- **Pair-hours** are the sender-and-receiver hours a figure rests on.
- **Hearing** exists only for stations that report what they hear.
- **Not shown** comes with the server's reason. It never means 0.

**Open** asks the server again, for that band of the callsign on the card, and shows:

| Part | What it says |
|---|---|
| Balance | Sending less hearing. It is put into words only where the figure is not nearer 0 than its ±. |
| Sending by direction | Eight directions, against the station's own sending. **n/s** is not shown: under 20 pair-hours that way. |
| Pattern | The best and the worst direction, or no clear pattern. |
| Day and night | Hearing by day less hearing by night. The hours of twilight count in neither. |
| Worst hour for hearing | The UTC hour, and how far it is under the best one. |
| Receivers reached | How many, and how many at 3,000 km or more, beside the area's middle station. |
| Middle half of the area | Where the middle half of the area's stations lie. |
| Week by week | Sending and hearing for each week, and whether either changed by 3 dB or more. |

**All bands (asks nothing)** goes back. A band you opened stays until you ask for another card.

## Core workflows

### See your own card

1. Open **Station ▸ Report card**. Your callsign is in the box.
2. Press **Show my card**. The card is there within a few seconds. After 20 seconds without an answer
   Nexus stops waiting and says so.
3. Press **Open** on a band for the rest of its figures.

### When there is no card

- **Provisional**: early figures of a station first heard today. They have no ± yet, and the next daily
  run replaces them.
- **Heard, but not enough**: a figure needs 50 pair-hours on a band.
- **Not seen**: the last daily run did not see the callsign in its seven days.
- **Withheld**: the station asked the network not to show its card.

## Honest limits

- The card shows association, not an experiment. It says nothing about contacts or about hardware, and a
  low figure does not say that an antenna is bad.
- Every reply brings its own list of limits and its credits. Nexus shows them under the figures as they
  were sent, in English.
- The card is about one station at a time. Nexus does not compare two stations or rank them, and nothing
  on the page tunes the radio, transmits or picks whom to call.
- On a computer that drives another station, and in a stream of the station's screen, the page asks
  nothing: the card is asked for on the station's own screen.

## Related guides

- [Settings ▸ Spots and alerts ▸ Open Spotting Network](settings-reference.md#open-spotting-network) —
  taking part in the network, which the card does not need.
- [Conditions](connect.md) — what the bands are doing.
- [FAQ: what the Open Spotting Network is, and what it sends](faq.md#what-is-the-open-spotting-network-and-what-does-it-send)
