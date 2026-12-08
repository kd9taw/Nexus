# Conditions — World Map and Propagation Intelligence

Conditions is Nexus's unified situational-awareness surface: a live Canvas2D world map fused with a propagation nowcast built from PSK Reporter MQTT, RBN/DX-cluster telnet, and NOAA SWPC space-weather feeds. It answers three questions — "Is the band open?", "Am I getting out?", and "What do I need?" — from observed signal-path evidence, not static ionospheric charts.

---

## Map Projections

Three projections are available via the toolbar toggle:

- **Orthographic globe** — drag to spin, scroll wheel to zoom; rendered with Canvas2D 3-D shading (170-point star field, atmospheric rim glow, ocean gradient and limb vignette). No WebGL required — the globe runs on any PC, including integrated graphics. (A high-fidelity WebGL 3-D mode for higher-end machines is planned as an opt-in option.)
- **Azimuthal-equidistant beam map** — true great-circle headings and range rings from your QTH. Bearing and distance to any selected station are read directly off the rings.
- **Equirectangular world view** — flat projection with Natural Earth's shaded relief laid under the coastlines and borders (public domain, bundled offline).

Every projection draws Natural Earth's land, lakes, major rivers, country borders and US state lines, at 1:110m, 1:50m or 1:10m depending on how far you are zoomed in, so the lines stay sharp at any zoom. The shaded relief shows on the flat world view; the azimuthal-equidistant and globe projections do not support inverse-projection raster blitting. The 3D globe shows NASA's Blue Marble on the day side and its Black Marble city lights on the night side, meeting at the live greyline.

### Range rings

Four rings at 1000, 3000, 5000, and 10 000 km are drawn as dashed great-circle arcs on the globe and beam-map projections. They are suppressed on the flat world view.

### Day/night greyline

The astronomical terminator is computed from wall time and drawn as four stacked opacity caps at 90°, 84°, 78°, and 72°, each at opacity 0.2 (stacking to ~0.8 at full-night), with a warm-gold (rgba(255, 200, 110, 0.9) / #ffc86e) greyline stroke. It refreshes every 60 seconds.

---

## Layers

Independently toggleable layers are available. Per-layer opacity sliders are exposed in **Expert mode** only. Default-on layers:

| Layer | Default |
|---|---|
| Day/night greyline | on |
| Coastlines | on |
| US states | on |
| 20×10° graticule | on |
| Range rings | on |
| Band-heat aura | on |
| Live cluster/RBN/PSKR spots | on |
| Decoded stations | on |
| Selected great-circle path | on |
| DXpedition markers | on |
| Shaded-relief basemap | on (flat view only) |
| MUF heatmap | **off** (Expert only) |
| Aurora oval | **off** |

**Band-heat aura** — a kernel-density glow built from live spots at 1/3 canvas resolution with per-band colors (12-band LUT, 160 m violet through 2 m magenta), composited additively. When an opening is detected on a band, its aura pulses with a 1-second sine animation.

**MUF heatmap** — a 10°×15° global grid of MUF(3000 km) values derived from solar flux index and solar elevation, colored with the inferno colormap from 7 to 35 MHz. This is a modelled estimate, not a measured value. Off by default.

**Aurora oval** — fetches NOAA SWPC OVATION aurora probability nowcast (≥8% probability, 2° resolution) with a 10-minute cache; colored green (low) to red (high). Only fetched while the layer is toggled on.

**US states** — US state borders (from the bundled us-atlas 10 m dataset), drawn as thin, quiet lines so you can read which state a spot — or your own QTH — is in, without burying the spot dots. Toggleable like any other layer.

### Your QTH

Your own station is marked with a clear "you are here" locus — a soft glow, two concentric rings, and a crosshair around a center dot in the accent color — so home is unmistakable against the live-spot firehose. Its position comes from your Maidenhead grid (set in Settings); on the beam map every heading and range ring is measured from it.

---

## Intent Presets

Four presets soft-configure projection, color-by mode, and which optional layers start on:

| Preset | Best for |
|---|---|
| **Chase DX** | DXCC chasers; need-coloring on, DXpedition markers prominent |
| **POTA/SOTA** | Park and summit hunters; cluster spots dominant |
| **Ragchew** | SSB/CW casual ops; signal coloring, less clutter |
| **6m/VHF** | Es and tropo chasers; VHF locality gates enforced, heat aura on |

After selecting a preset you can adjust any control without losing the selection. The default intent is **Chase DX**, persisted to localStorage key `nexus.connect.intent`.

---

## Spot Dots and Color Modes

Live spots are placed by Maidenhead grid when available; otherwise by DXCC entity centroid (rendered dimmer to indicate approximate placement). Spots fade by age in three steps: under 10 minutes at full opacity, under 30 minutes at 60%, older at 35%.

**Stations that have heard your signal** (PSK Reporter "getting out" evidence) are rendered in green (#3ddc6a) with a halo ring.

Two color-by modes:

- **Need** — colors each spot by your top award need for that call: ATNO magenta (#f23ec0), new CQ zone violet (#c084fc), new band orange (#f59e0b), new mode cyan (#22d3ee), confirmation grey (#9ca3af), already worked dimmed at 50%. Same palette as the decode roster and logbook.
- **Signal** — colors by SNR tier.

Hit-testing resolves the nearest interactive feature within a pixel tolerance, in priority order: decoded stations (9 px) > DXpedition markers (10 px) > live spots (7 px). Overlapping dots always surface the most actionable feature.

**Hover tooltip** — shows call, entity, grid, SNR/band/mode, age, bearing (true north), and distance in km. Adds "— double-click to work" when a rig is connected.

**Double-click-to-work** — fires `workSpot` with call, band, mode, and exact frequency (where the source carried one), atomically QSYing the rig and opening the correct cockpit.

**Short/long path toggle** — click any station to select it; an SP/LP toggle appears. Short path uses d3-geo geodesic; long path is sampled at 48 steps with antimeridian break detection. Bearing and distance appear in an overlay.

---

## Opening Detector

The opening detector is operator-anchored: it watches for anomalous spot density around *your* QTH, not global activity.

**Anomaly detection:** a 10-minute "now" window is compared against a 2-hour baseline (12 bins) using a robust median + MAD baseline. Entry requires a z-score of at least 4.0 **and** either ≥5 distinct far receivers or ≥3 far transmitters (thresholds loosened to 3/2 on VHF/Es bands). Anti-flap hysteresis requires 2 consecutive positive windows to declare an opening and 3 consecutive negative windows to close it, with a 6-hour hard dwell backstop so a brief lull does not prematurely close a confirmed opening.

**Reciprocity gate:** an opening is only declared when propagation is confirmed in both directions — stations hearing you (PSK Reporter "getting out" path) and stations you are hearing. A single loud beacon or a contest surge cannot trigger a false alert on its own.

**Opening classifier** — a rule-ordered decision tree labels the propagation mode:

| Mode | Key indicators |
|---|---|
| Tropo | 2m, Kp < 4, 800–1600 km corridor |
| Aurora | VHF, Kp ≥ 6, auroral-zone far ends, no skip hole |
| F2/TEP | SFI ≥ 150, Kp < 5, N–S or equatorial geometry, 2500–6800 km |
| Sporadic-E | 10/6/4/2m, skip hole or isotropic geometry, 640–4500 km |

Each classification returns a confidence score combining anomaly z-score, geometry fit, and space-weather fit. Tropo confidence is capped at "Marginal" because SNR data needed to confirm it is not yet available from the MQTT topic-level feed.

**Opening strips** in the Conditions right rail show: band, propagation mode classification, direction octant, max distance (km), participating station count, two-way reciprocal pair count, confidence word, and onset age. Clicking a strip focuses that band's heat layer on the map.

---

## Band Advisor

The band advisor ranks every HF band best-first with:

- A score bar and tier word: **Active / Moderate / Quiet / Closed**
- Compass octant and region name for the dominant signal path
- Bidirectional station counts (N heard me / N I hear)
- A one-clause plain-language reason (e.g., "12 EU stations hear you on 20m")

Clicking a band row focuses that band's heat aura on the map.

The advisor is driven entirely by observed PSK Reporter and cluster/RBN data. There is no model interpolation in the ladder itself.

---

## "Getting Out" Panel

The getting-out panel polls every 30 seconds from the live MQTT spot buffer (1800-second window) and shows:

- Total distinct receiver count
- Furthest reception in km
- Every receiver in that window, most distant first, each with its direction octant and distance, band, the SNR it heard you at, and how long ago; the list scrolls inside the box

Clicking a receiver row selects it on the map. Stations that heard you appear as green halo dots on the map regardless of whether the getting-out panel is open.

---

## Spots and POTA / SOTA Boxes

Two boxes put the hunting lists in the Conditions grid; pick either from any box's menu. Neither is in a default or ready-made layout.

- **Spots** is the Spots screen's list itself: every cluster and RBN spot, with the Spots screen's search and Filter chips (Heard on my continent and Hide worked start on). A click on a row works the station exactly as it does on the Spots screen: the radio goes to the spot's frequency and mode, and the matching cockpit opens.
- **POTA / SOTA** is the POTA/SOTA screen's hunter list itself: the POTA, SOTA and Both tabs, Hide worked today, Refresh and **HUNT**, which tags your next contact with the park or summit and goes to the station, as it does on that screen. Its band, mode and sort choices open on its Filter button.

Neither box transmits. In the Conditions pop-out (the dashboard window) the two boxes work through that window's own Needed and POTA/SOTA boards, the paths its board pop-outs use, and the main window follows the Work to the matching cockpit. Each keeps its own filters, apart from its screen's, so a chip in one never moves the other. The Spots box drops columns as it narrows (call, frequency and mode at its narrowest; the age, country and comment from about 360 px; every column from about 640 px) and scrolls inside itself. The wall display (TV page) is served no spot list, so there each box shows one line saying the list is not available.

---

## Per-Path Outlook

Clicking any station or spot opens a "Path to X" panel with a 24-hour band workability predictor. This honors the **Prediction engine** selected in Settings: the native **ITU-R P.533/P.372 engine** (the default), a full standards-based point-to-point ionospheric prediction, or the internal **HeuristicEngine** — a physics-lite model driven by MUF, D-layer absorption, greyline timing, and current SFI/Kp from the cached SWPC values. The UI badges the result as **"modelled"** — it is a model output, not measured propagation data (the external VOACAP program is not integrated).

---

## Space Weather Gauges

A space weather strip shows four gauges, each with a severity bar and plain-language HF impact summary:

| Gauge | Source |
|---|---|
| **SFI** | NOAA f107_cm_flux.json |
| **Kp** | NOAA planetary_k_index_1m.json |
| **A-index** | Derived from Kp via the standard ap table |
| **X-ray class** | GOES long-band 0.1–0.8 nm |

In Simple mode each acronym carries a tooltip gloss so you do not need to memorize them.

---

## Now-Bar

The Now-Bar is a persistent one-line strip visible across **all** nav sections — you never need to navigate to Conditions to see propagation health.

It shows:

- **Band activity tier** for the current band (open / fair / quiet / closed)
- **Getting-out count** — how many PSK Reporter stations currently hear you
- **Top DXpedition need** — entity, band, and likelihood for your highest-priority active DXpedition

The Band chip (→ Conditions) and the Need chip (→ DXpeditions board) are clickable. The middle getting-out chip is informational only and has no click action.

### Feed-health pills

Two pills — **Cluster** and **PSKR** — distinguish five states:

| State | Meaning |
|---|---|
| **live** | Event received within 900 s |
| **connected** | TCP up, no event yet — normal on a quiet band |
| **connecting** | First connection attempt in progress |
| **reconnecting** | Dropped, retrying |
| **idle** | Last event older than 900 s |

"Connected" and "live" are separate states so a normal lull on a quiet band does not look like a broken feed.

---

## Rotor Box

With a rotator set up in Settings ▸ Radio ▸ Rotator, the Rotor box draws a compass rose with the antenna's
heading. Click the rose or type a bearing to turn it; ■ STOP stops it. A rotator that misses a reading or two
keeps its last bearing on the rose, dimmed and marked "Last reading"; only after three readings in a row go
unanswered (about six seconds) does the box say the controller is not answering. That keeps a rotator
reached over the internet from looking disconnected every time one reply is lost.

### Following the Moon (EME)

Once your grid square is set in Settings ▸ Station, the Rotor box shows a ☾ line with where the Moon is
from your station: azimuth from true north and elevation, computed for your own location on the Earth's
surface (the Moon is close enough that this differs from the Earth-centred position by up to about a
degree) and without atmospheric refraction.

- **Follow the Moon** turns the rotator to the Moon and keeps it there. The rotator is sent a new position
  whenever the Moon has moved past the rotator's deadband (Settings ▸ Radio ▸ Rotator), so it moves every
  few minutes, not continuously. On a rotator with an elevation axis (a Yaesu G-5500 on its GS-232, for
  example) the elevation follows too; on an azimuth-only rotator only the azimuth does, and the line says
  so.
- While the Moon is **below the horizon** the antenna stays where it was, nothing is sent, and the line
  says so; it starts following again when the Moon rises.
- If the rotator stops answering, Nexus stops commanding it, says so, asks it again now and then, and
  follows again when it answers.
- **Stop following**, ■ STOP, turning the rotator yourself, or starting a satellite pass all end it: one
  tracker owns the rotator at a time, so following the Moon also ends a satellite pass that was running.
- Beside a cockpit whose station's grid square Nexus knows, the line also gives the **EME window** with
  that station: when the Moon is next above the horizon at both ends (within two days), or that it is open
  now and until when, in UTC.

Following the Moon moves the rotator only. It never keys the radio, tunes it, or corrects Doppler. It is
started from the shack's own screen, not from a computer driving the station from afar.

## Live Feed Architecture

Four feeds are merged into a single spot window before the advisor and opening detector run:

| Feed | Default endpoint | Purpose |
|---|---|---|
| PSK Reporter MQTT firehose | `mqtt.pskreporter.info:1883` | Real-time own-call who-hears-me / who-I-hear; 20 000-spot ring buffer |
| PSK Reporter HTTP | Rate-limited, 300 s nowcast TTL | Historical reception data |
| DX cluster (human spots) | two nodes chosen from eight built in, or your own list | Exact-frequency human-posted spots including SSB/phone; 200-spot buffer; nodes configurable |
| RBN CW/digital skimmers | `reversebeacon.net:7000` / `:7001` (auto-wired, not configurable) | Skimmer CW and digital spots |

On VHF bands (6 m / 4 m / 2 m), only cluster spots from skimmers within 250 km of your QTH are admitted. A Florida RBN skimmer hearing a 6 m Es opening does not light up the band ladder for a Wisconsin operator.

A near-region MQTT feed (40 m to 12 m, 10 m, 6 m, 4 m and 2 m, 60 000-spot ring buffer) is also enabled by default (`opening_regional: true`). It subscribes only to the grid squares within 800 km of your QTH, never a band's worldwide stream, so PSK Reporter sends it only the spots it keeps, and it enriches the opening detector without polluting your own-call signal path. Both PSK Reporter connections wait a few seconds after a drop, then longer each time up to two minutes, at a random point in each wait.

The boxes built from PSK Reporter's reports, and Settings ▸ Licenses, carry the feed's credit line: "Data from PSK Reporter by Philip Gladstone. Live spots from mqtt.pskreporter.info by Tom Fanning M0LTE."

---

## Key Defaults

| Setting | Default |
|---|---|
| PSK Reporter | Enabled (requires valid callsign 3–10 chars) |
| Cluster/RBN | Enabled; two cluster nodes chosen automatically from eight built in; RBN CW/digital feeds auto-wired |
| Near-region MQTT feed | Enabled |
| Propagation nowcast TTL | 300 s (5 min) |
| Aurora oval cache | 600 s (10 min) |
| VHF cluster locality gate | 250 km from your grid |
| Getting-out poll interval | 30 s |
| PSK Reporter MQTT ring buffer | 20 000 spots (own-call), 60 000 (near-region) |
| Cluster spot buffer | 200 spots |
| Opening entry threshold | z ≥ 4.0, ≥ 5 far receivers (or 3/2 on VHF) |
| Opening anti-flap | 2 windows to enter, 3 to exit, 6-hour hard dwell |
| Map intent default | Chase DX |
| Map Expert mode default | off (Simple) |
| Bearing display | True north (magnetic bearing not yet implemented) |

---

## Limits / Not Yet

- **The external VOACAP program is not integrated.** The per-path outlook runs the engine selected in Settings behind the `PathPredictor` trait: the native ITU-R P.533/P.372 engine (the default) or the physics-lite heuristic (MUF + D-layer model). Results are labeled "modelled" in the UI.
- **PSK Reporter MQTT SNR.** Band-level MQTT topics carry no per-spot SNR field; SNR-derived features in the opening detector (median SNR, SNR variance, aurora decode-quality signature) are noted as Phase 2 and not yet computed.
- **Tropo confidence.** Capped at "Marginal" for geometry-only reasons; Tropo claims should not be treated as confirmed without SNR data.
- **Aurora oval and MUF layers** require an internet connection. The basemap, graticule, range rings, and greyline all work offline.
- **Bearing is true north.** Magnetic bearing (WMM model) is planned but not yet implemented.
- **Callsign required for live feeds.** The cluster and PSK Reporter feeds require a configured callsign (3–10 characters, at least one letter and one digit). A new operator with no callsign sees no live spot data.
- **DXpedition data quality** depends on NG3K/ClubLog upstream feeds; the accuracy of "workable now" markers reflects those external sources.
- **Desktop only.** Tauri v2; no mobile or web deployment path.

---

[Getting Started](Getting-Started.md) | [Operating Guide](Operate-FT8-FT4.md) | [Rig and Audio Setup](Rig-and-Audio-Setup.md) | [Frequency Plan](Frequency-Plan.md)
