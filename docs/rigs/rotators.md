# Antenna Rotator Setup

> **Field status:** Rotator control is **dummy-verified** — the full path
> (config, compass, satellite auto-track) is exercised against Hamlib's dummy
> rotator. Control of **real azimuth/elevation hardware is pending** field
> testing. Set it up now with the dummy, and send a report when you point real
> iron.

Nexus drives rotators through Hamlib's `rotctld` — bundled in the Windows
installer and launched for you, the same way CAT is. You never run `rotctld` by
hand.

> **Every platform now bundles it,** macOS and Linux included, since 1.9.0 — so
> there is nothing to install. If Nexus ever reports it could not start its own
> `rotctld`, a system Hamlib is the fallback (`brew install hamlib` /
> `sudo apt install libhamlib-utils`). Note that WSJT-X working proves only the
> Hamlib *library* is there — Nexus needs the `rotctld` *program*.

---

## Setup

Everything lives in **Settings ▸ Antenna and rotator ▸ Rotator**:

1. Pick your **rotator model** from the dropdown.
2. Set its **serial port** (COM7 on Windows, `/dev/cu.usbserial-…` on macOS,
   `/dev/ttyUSB1` on Linux). **The baud fills itself in from the model** —
   see below.
3. **Save.** Nexus launches the control daemon automatically.

That's it — no separate daemon, no hand-run commands.

<!-- TODO: capture screenshot — Rotator model, port, and baud in the Radio tab’s Rotator section -->

### The baud belongs to the model

This is the single most common way a rotator "doesn't work": the line rate is
wrong, so the controller never answers, and that looks exactly like broken
hardware or a dead port.

There is no universal rotator baud. Each Hamlib backend declares its own, and
Nexus reads them out of the very Hamlib that ships in the installer:

| Rate | Models |
|---|---|
| **600** | SPID Rot2Prog |
| **1200** | SPID Rot1Prog · SARtek-1 |
| **4800** | Idiom Press Rotor-EZ · Hy-Gain DCU-1/DCU-1X · Hy-Gain DCU2/DCU3/YRC-1 · Green Heron RT-21 · DF9GR ERC |
| **9600** | M2 RC2800 · Prosistel (all) · Celestron NexStar · Meade LX200 |
| a range, so **yours to set** | GS-232 family (150–9600) · EasyComm II/III (9600–19200) · SPID MD-01/02 (600–460800) |

Picking your model fills the box in for you where there is one right answer, and
leaves it alone where there isn't. If you are upgrading and your rotator has
never worked, **re-pick your model** — the hint under the baud box will tell you
in words if the saved number cannot work.

### No hardware? Test with the dummy

You can wire up and exercise the whole rotator UI with no rotator attached, two
ways:

- **In-app:** choose **Dummy (testing — no hardware)** as the model and press **Apply** —
  Nexus runs the dummy daemon for you.
- **External:** run `rotctld -m 1` in a terminal, then put `127.0.0.1:4533` in
  the **External rotctld (advanced)** field (it overrides the model/port above).

Either way the compass needle starts tracking within about 2 seconds; click the
rose to slew it and watch the readout follow.

---

## Curated rotator models

Selectable in the dropdown; `rotctl -l` lists every model your Hamlib knows, and
**Other Hamlib model #…** lets you type any number directly. **(az)** and
**(az/el)** are what the Hamlib backend itself declares, not a guess.

| Model | Hamlib # |
|---|---|
| Yaesu G-5500 / G-5500DC — GS-232B interface (az/el); also any GS-232B, and ERC V4 in its recommended mode (9600) | 603 |
| Yaesu G-5500 / G-5500DC — GS-232A interface (az/el); also any GS-232A | 601 |
| GS-232 (generic, az/el) — GS-232 clone boards; also EA4TX ARS-USB, LVB, ST2 | 602 |
| Yaesu/Kenpro GS-23 (az/el) | 605 |
| Yaesu/Kenpro GS-232 (az/el) | 606 |
| AMSAT LVB Tracker (az/el) | 607 |
| SPID Rot2Prog (az/el) | 901 |
| SPID Rot1Prog (az) | 902 |
| SPID MD-01/02, ROT2 mode (az/el) | 903 |
| EasyComm II | 202 |
| EasyComm III | 204 |
| Idiom Press Rotor-EZ (az) | 401 |
| Hy-Gain DCU-1/DCU-1X (az) | 403 |
| Hy-Gain DCU2/DCU3/YRC-1 (az) | 406 |
| DF9GR ERC, DCU-1 mode (az) | 404 |
| Green Heron RT-21 | 405 |
| M2 RC2800 (az/el) | 1001 |
| Prosistel D (az) | 1701 |
| Prosistel Combi-Track (az/el) | 1703 |
| PstRotatorAz / PstRotator (UDP) | 3 |
| Dummy (testing — no hardware) | 1 |

> **Yaesu G-5500 / G-5500DC owners:** the rotator has no computer port of its
> own, and Hamlib has no model for it: it is driven through a Yaesu **GS-232B**
> (or the older **GS-232A**) interface, so it is named on those two entries.
> Pick the one for your interface, put in the interface's serial port, and set
> the baud to the rate the interface itself is set to (the GS-232 family takes a
> range, so Nexus leaves it to you). A GS-232 clone board goes on **GS-232
> (generic)**. The Rotor pane then shows the elevation too (0–180° on a G-5500).

> **EA4TX ARS owners:** there is no EA4TX entry, deliberately. Hamlib's ARS
> backend (1101/1102) drives a **parallel port**, which Nexus does not offer —
> it could never have worked with the serial port and baud the picker asks for.
> An **ARS-USB** speaks GS-232, so use **GS-232 (generic)** with the ARS's own
> COM port.

> **PstRotatorAz users:** pick **PstRotatorAz / PstRotator (UDP)** (model 3).
> Nexus talks to PstRotatorAz itself, over the UDP control its manual documents;
> it no longer goes through Hamlib's PstRotator backend, which garbled the bearing
> and could not stop the rotor. The port is PstRotatorAz's address, not a serial
> port: `127.0.0.1:12000` when it runs on the same PC, or that PC's address on
> your network. The baud does not matter. In PstRotatorAz, tick **Setup ▸ UDP
> Control**; its **Communication ▸ UDP Control Port…** must match the port you
> enter. PstRotatorAz sends its replies to that port + 1 (12001 by default), and
> Nexus listens there, so no other program may hold it. If one does, the
> Connections log says so: close that program, or move PstRotatorAz to another
> UDP Control Port (say 12002) and enter the same number here; its replies then
> come on 12003. Pointing, STOP and the compass all work; STOP is sent twice,
> because UDP has no acknowledgement. Every command is checked with PstRotatorAz's
> position query, so when it does not answer the compass shows "—" and the
> command reports that nothing confirmed it. Leave **External rotctld
> (advanced)** empty: that box is for a `rotctld`, which PstRotatorAz is not.
> Nobody has tried this against a real PstRotatorAz yet: please report how it
> goes.

> **PstRotator (az/el) users:** the same entry, the same port and the same
> **Setup ▸ UDP Control**. Nexus asks the program for its elevation (PstRotator's
> documented `EL?`). PstRotator answers, so Nexus drives the elevation too: the
> Rotor pane shows it, a satellite or Moon track moves both axes, and turning the
> beam keeps the elevation where it is. PstRotatorAz has no elevation, does not
> answer, and stays azimuth only. Nexus decides this once, when it first asks,
> and keeps the answer until the rotator link restarts (change a rotator setting
> or restart Nexus after switching programs). Nexus sends 0–90° and refuses
> anything higher, even with PstRotator's 180° elevation turned on, because its
> UDP control does not report that setting. While the antenna is above 90° the
> compass shows "—" and turning the beam moves nothing, so it is never lowered
> to 90° by a beam turn. Allow flip needs elevation past 90°, so leave it off
> with PstRotator.

There's also an **External rotctld (advanced)** field: enter a `host:port` to
point Nexus at a `rotctld` you run yourself (or one on another machine). It
overrides the model/port picker above and stops the integrated daemon. The port
is required — `192.168.1.50` on its own is not an address.

---

## Where the rotator shows up

Once it's configured and answering, rotator control appears throughout the app:

- **Rotor pane in Conditions** — a full rose you can click to slew, with a STOP
  control. The heading reads in true degrees with magnetic beside it, e.g.
  `312°T (316°M)` (WMM2025 declination). A rotator that **cannot report its
  position** (the Hy-Gain DCU-1 is one — its Hamlib backend has no read-back at
  all) keeps the pane, the slew and the STOP, and shows `—°T` instead of a
  needle. On a rotator with an **elevation axis** (a G-5500 on its GS-232B, a
  SPID Rot2Prog, EasyComm) the pane also shows the elevation, `EL 45°`, and an
  `el°` box: type an elevation and press Enter. It takes only what the rotator
  reaches (0–180° on a G-5500) and keeps the bearing where it is, and turning
  the beam keeps the elevation where it is. The one STOP stops both motors.
  Nexus asks the rotator's own control program (Hamlib's rotctld) whether there
  is an elevation axis, so an azimuth-only rotator's pane is exactly as before.
  Beside a cockpit (in the dashboard rail, or in a cockpit's own columns) the
  pane has a second line: the call in that cockpit's log entry (in FT8/FT4, the
  QSO in progress), the short-path bearing and distance to it, e.g.
  `→ EC1DD 227° (1531 km)`, and **Point**, which turns the antenna there. The
  bearing shown is the one Point turns to. So are the Chase box's heading beside
  its ↗ and the distance and bearing on the recall card under a log entry, and a
  browser on Nexus Remote turns its → CALL to the same bearing. The rose draws
  the bearing to the call as well, as a dotted line with a marker on the rim
  under the antenna's own needle, and the second line says how far off it the
  antenna is, e.g. `20° off`, so you can see at a glance whether to press Point
  (no number when the rotator does not report its position). In the dashboard
  rail the pane is laid out tighter, with a smaller rose beside the bearing and
  the boxes, so the bearing, STOP and the second line show without scrolling in
  the stock rail. In a rail narrowed toward its minimum on a 1366×768 or 1600×900
  screen the second line can still be a short scroll down inside the box: drag
  the divider under the Rotor box to give it room. A taller or wider box draws
  the rose, the bearing and the elevation as big as it holds, in the middle of
  the box; in one about as tall as it is wide, the bearing and elevation boxes
  and STOP stand on their own line under the rose.
- **RotorStrip in the Phone, CW, Operate, RTTY, PSK, SSTV and JS8 cockpits** — a compact heading strip.
  It **hides when there's nothing to show**, and displays **"ROTOR —"** when a
  rotator is configured but not answering, so you can tell "no rotator" from
  "rotator not responding" at a glance. Click it to land on the model and port.
- **↗ on Needed-board rows** — point the antenna at a spotted station.

<!-- TODO: capture screenshot — Conditions compass pane showing 312°T (316°M) with the slew rose -->

---

## Satellite pass auto-track

Pair a rotator with the **Satellites** section and Nexus tracks a pass for you:
it **arms** ahead of the pass, **prepositions** the antenna toward the
acquisition point, then **tracks** the bird across the sky. On an **azimuth-only**
rotator it falls back to azimuth tracking (no elevation), which is the right
behavior for a typical az rotator working low-orbit birds. Combined with an
IC-9700 (see [icom.md](icom.md)), this is a complete hands-off satellite station.

**Allow flip** (Settings ▸ Antenna and rotator ▸ Rotator) is for a mount that can drive past
90° elevation. On a pass above 85° it keeps the antenna on the bearing the bird
rose on and runs elevation up through 90° and out the far side, instead of
swinging the mast 180° at the top of the pass. Many rotators cannot mechanically
do this — check your controller before turning it on.

<!-- TODO: capture screenshot — satellite pass with the rotor auto-tracking az/el -->

---

## Following the Moon (EME)

Once your grid square is set in Settings ▸ You, the Rotor pane shows a ☾ line
with where the Moon is from your station: azimuth from true north and elevation,
computed for your own spot on the Earth's surface and without atmospheric
refraction.

- **Follow the Moon** turns the rotator to the Moon and keeps it there. Nexus
  looks again every few seconds but sends a new position only once the Moon has
  moved past the rotator's **Tolerance** (Settings ▸ Antenna and rotator ▸ Rotator), so with
  the default 2° the rotator moves every several minutes, not continuously. On a
  rotator with an elevation axis the elevation follows too; on an azimuth-only
  rotator only the azimuth does, and the line says so.
- While the Moon is **below the horizon** the antenna stays where it was, nothing
  is sent, and the line says so; it follows again when the Moon rises.
- If the rotator stops answering, Nexus stops commanding it, says so, keeps
  asking it, and follows again when it answers.
- **Stop following**, ■ STOP, turning the rotator yourself, or starting a
  satellite pass all end it: one tracker owns the rotator at a time, so following
  the Moon also ends a satellite pass that was running.
- Beside a cockpit whose station's grid square Nexus knows, the line also gives
  the **EME window** with that station: when the Moon is next above the horizon
  at both ends (within 48 hours), or that it is open now and until when.

Following the Moon moves the rotator only. It never keys the radio, tunes it, or
corrects Doppler. It is started at the shack, not from Nexus Remote.

---

*Compass reads "ROTOR —" and won't move, or the daemon won't start? See
[Troubleshooting ▸ Rotator](../guide/troubleshooting.md#rotator).*
