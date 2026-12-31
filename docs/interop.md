# Interop — running Nexus in the shack you already have

Nexus is designed to slot into an existing station, not replace it. It speaks the
same protocols WSJT-X and the loggers already use, so GridTracker, JTAlert, N1MM+,
N3FJP, HRD Logbook, PSK Reporter, and your DX cluster keep working — Nexus just
becomes another well-behaved station on the network.

This page is the wiring guide: what Nexus emits and accepts, and the exact ports and
settings for each companion tool. Everything here is grounded in the shipping code.

> **Two ideas up front.**
> 1. Nexus can **be WSJT-X** to your other apps — it emits the WSJT-X UDP protocol
>    byte-for-byte, so GridTracker/JTAlert/loggers see it as a WSJT-X instance.
> 2. Nexus can **ride WSJT-X** — in *companion mode* it consumes an upstream
>    WSJT-X/JTDX/MSHV decode stream and layers its map, awards, and Needed board on
>    top, without decoding anything itself.

---

## The WSJT-X UDP protocol

WSJT-X broadcasts a stream of UDP datagrams that the whole ham ecosystem listens for
— GridTracker plots them, JTAlert alerts on them, loggers file them. Nexus emits the
**identical** datagrams (magic `0xADBCCBDA`, schema 3), announcing itself with the
sender id **`Nexus`** — or **`Nexus - r1`**, **`Nexus - r2`**, … for each radio window, the way
WSJT-X names an instance started with `--rig-name`.

**Enable it:** Settings → Other programs → turn on **WSJT-X UDP API** (`wsjtx_udp`, **off by default**). The target
address defaults to **`127.0.0.1:2237`** (`wsjtx_udp_addr`) — WSJT-X's own default —
so most consumers need no reconfiguration. To feed several apps on this computer, list
one address per app, with commas: **`127.0.0.1:2237, 127.0.0.1:2238`**. Each app keeps
every request. A **multicast group address** also reaches several apps, but they only
listen: what they answer comes from a network address, so it needs the setting below.

**What Nexus sends:**

| Datagram | When | Consumers use it for |
|---|---|---|
| Heartbeat | periodically | liveness + schema negotiation |
| Status | on any state change | current dial freq, mode, TX/RX state, DX call, the QSO fields |
| Decode | per decoded signal | the decode that feeds spotting, alerts, and the map |
| Clear | when you Erase a window | mirroring your Band Activity / Rx Frequency clears |
| QSOLogged | on each logged contact | filing the QSO in the logger |
| LoggedADIF | right after QSOLogged, on each logged contact | the same contact as a raw ADIF record — GridTracker2 files worked status from it, and some loggers read only this one |
| Close | on shutdown | so consumers drop the connection cleanly |

**What Nexus accepts back** (so a controlling app can drive it): Reply (double-click a
decode to call that station), HaltTx (stop transmitting, optionally auto-only),
FreeText (stage or send a free-text message), Clear, Replay, Location (a GPS feeder
updating your grid), and HighlightCallsign (row coloring sent by a logger such as JTAlert).
Reply, FreeText and Location are taken only from this computer's loopback address unless
**Accept requests from other computers** (`wsjtx_udp_accept_other_computers`, off by default) is on.
With it on, anyone who can reach this computer over the network can turn TX on, because a UDP
sender's address can be faked.

> The message-type numbers follow WSJT-X's canonical `NetworkMessage.hpp` exactly
> (HaltTx = 8, FreeText = 9, …). This matters: an off-by-one here once made a real
> JTAlert FreeText look like a HaltTx and killed transmit. The numbering is pinned
> and regression-tested.

### GridTracker

1. In Nexus, enable the WSJT-X UDP output (target `127.0.0.1:2237`, or that machine's
   address if GridTracker is on another machine).
2. In GridTracker, point its WSJT-X/UDP source at the same address/port.
3. GridTracker will see station **`Nexus`** (each radio window as **`Nexus - r1`**, …) and plot decodes, log QSOs, and — because
   Nexus honors inbound **Reply** — you can double-click a spot in GridTracker to make
   Nexus call it. On another machine, or through a multicast target, that double-click
   is ignored until you turn on **Accept requests from other computers**.

GridTracker reads the schema-3 Status trailer (including `tx_message`), which Nexus
populates, so its transmit-state display works normally.

The Status names the mode of the screen you are operating on: the FT mode, or `SSB`, `FM`,
`AM`, `CW`, `RTTY`, `PSK31`, `JTTY`, `SSTV` or `PKT` (APRS). GridTracker files each decode under
that mode, so Nexus sends decodes only while an FT, Tempo or JS8 screen is the one in use.

### JTAlert

1. Enable the Nexus WSJT-X UDP output on `127.0.0.1:2237`.
2. Run JTAlert in its "WSJT-X" mode against the same port.
3. JTAlert reads Nexus's Decode/Status stream for its alerts, and its
   **HighlightCallsign** messages flow back to color rows in Nexus's band activity.
   **HaltTx** and **FreeText** from JTAlert are honored.

> **One-port rule.** WSJT-X-family telemetry is a single UDP port. If several apps
> need it on one machine, give each its own port and list them with commas
> (`127.0.0.1:2237, 127.0.0.1:2238`) rather than pointing two apps at the same unicast
> port. Each app keeps every request. A **multicast** target also reaches them all, but
> their Reply, FreeText and Location are ignored until you turn on **Accept requests
> from other computers**.

### ALL.TXT decode log

Some loggers and older GridTracker setups read decodes by **tailing WSJT-X's
`ALL.TXT`** file rather than the UDP stream. Nexus can write the same log: enable it in
Settings (`write_all_txt`, **off by default**) and every decode is appended, in
WSJT-X's line format, to an `ALL.TXT` in the app data directory — the running record
those tools tail. It is an alternative to the UDP feed above, useful when a tool only
knows how to watch the file.

---

## Companion mode — riding WSJT-X's decodes

If you would rather keep WSJT-X (or JTDX / MSHV) as your decoder and use Nexus purely
for its map, awards, Needed board, and DX intelligence, switch the **signal source**
from *Native* to *Companion*.

- Nexus **binds** the companion listen address (`companion_addr`, default
  **`127.0.0.1:2237`**) and consumes the upstream app's **Decode** datagrams,
  reprojecting them into the unified decode view.
- It reads the upstream mode field faithfully — WSJT-X's `~` = FT8 and `+` = FT4 (full
  names are accepted too) — so a decode is labeled with the mode that actually
  produced it, not Nexus's own tier.
- In this arrangement WSJT-X is the transmitter/decoder and Nexus is the passive
  companion, so run the upstream app pointed at the port Nexus is listening on, and
  leave Nexus's own WSJT-X *output* off to avoid two apps fighting over one port.

Companion mode is how you get Nexus's chasing and mapping without changing the FT8
setup you already trust.

---

## The CAT broker — sharing one radio

Only one program can own a radio's serial port at a time. Nexus's **CAT broker**
solves the classic conflict: Nexus owns the rig, and other apps talk to the radio
*through* Nexus by speaking the same text protocol Hamlib's `rigctld` does.

- **It is on by default** (`cat_broker`, on since 1.1.0): **Settings → Other programs → Programs that use
  this radio (rigctld) → Share this radio with other programs**. It listens on `cat_broker_port`, default
  **`4532`** — Hamlib's NET rigctl default — on 127.0.0.1 only.
- **Point your other app at it:** in WSJT-X, FreeDV, fldigi, VarAC, or anything
  Hamlib-based, choose the **"Hamlib NET rigctl"** radio and set its address to
  `127.0.0.1:4532` (if that port was taken, Nexus shares on another and shows it there).
  Setting the dial there retunes Nexus (and the real radio) too; a mode request may change
  only the sideband within the section you are in. Reading frequency reads Nexus's live state.
  Programs that know only a COM port or OmniRig, such as N1MM+, cannot use it.
- The broker implements the command subset a NET-rigctl client uses: get/set frequency
  (`f`/`F`), mode (`m`/`M`), PTT (`t`/`T`), plus `\dump_state`, `\chk_vfo`, and
  `\get_powerstat`. It also reads a split Nexus set or has read from the radio (`s`, `i`,
  `x`), RIT/XIT (`j`/`z`), the S-meter, SWR and measured power (`l`), `\get_vfo_info` and
  `\get_rig_info`, and takes Hamlib's extended reply form (a `+` before the command) and several
  commands on one line. `v` is always VFO A, and a change to VFO B is refused. Setting
  split, RIT/XIT or a level is not served.
- **Per program**, what to set and what does not work yet: see
  [Programs that share the radio](guide/share-the-radio.md).
- **FreeDV** shares the radio this way too, and hands its logged contacts back to Nexus on
  `127.0.0.1:2239`: see the [FreeDV guide](guide/freedv.md).

> **Port note.** Nexus talks to the radio through its own internal `rigctld` on
> `rigctld_port`, default 4534, so it never collides with the broker on 4532. If you
> change either port, keep the two distinct: leave the broker on 4532 for your other
> apps and Nexus's internal port on a number of its own.

### PTT arbitration — who gets to transmit

The broker shares tuning freely, but **a program's PTT is guarded.** A broker client's PTT
request (`T 1`) has to pass the checks below, because two apps keying the same rig is how
you end up transmitting when you didn't mean to.

- `cat_broker_ptt` (**Other programs may key transmit**) is **on by default**. Turn it off
  and broker clients tune and read, and Nexus refuses their PTT.
- A broker client may key PTT **only when Nexus itself is idle**, with Enable TX on, and
  not after a band or radio change until you arm transmit again in Nexus — Nexus never
  lets an external key-down override an in-progress Nexus transmission.
- The other way around holds too: **while a broker client holds PTT, Nexus's own FT8/FT4
  (or other timed-mode) run sends no over.** It stays armed and transmits in its first
  period after the client lets go, so one transmitter never carries two programs'
  signals. Stop TX, Esc and TX Off in Nexus drop the client's key as well, and so does
  the client disconnecting while keyed.
- A client that asks the radio to play a **voice memory** (`\send_voice_mem`) is asking to
  transmit, so it is refused wherever its PTT would be and while it holds PTT itself, and
  Stop TX, Esc and TX Off ask the radio to stop it. If the radio has stopped answering at
  that moment, the message may play to its end: stop it at the radio.
- There is **no time limit** yet on a key a client holds: a program that hangs while
  keyed stays keyed until you press Stop TX or it disconnects.
- The per-radio **direct address** Settings shows when you have more than one radio is the
  radio's own CAT helper, not the broker: **none of these guards apply there**, so use it to
  tune and read, never to key.
- This is on top of the license-class transmit lockout: Nexus refuses a broker client's PTT
  outside your privileges, as it refuses your own, and an over triggered over UDP as well.

---

## Loggers and contest software

### N1MM+ (Field Day club network)

Nexus emits N1MM's native **`<contactinfo>`** UDP datagram for each Field Day contact,
so a club's N1MM aggregation dashboard counts Nexus as a first-class station.

- **Configure:** set the N1MM broadcast address (`n1mm_addr`) to the dashboard host.
  Empty = off. A bare host uses the default port **`12060`**; `host:port` overrides it.
- **Emit-only:** N1MM itself never *accepts* inbound contactinfo (its UDP intake is
  spectrum/frequency data only), so this is a one-way push to the aggregation view.
- Band is sent as the **meter string** N1MM buckets by (`"20"`, `"40"`, `"0.7"` for
  70 cm — not MHz); the contest name is `ARRL-FIELD-DAY` or `WFD`; the app identifies
  as `NEXUS`.

### N3FJP (Field Day contest log)

Nexus pushes each contact into N3FJP's master log in real time over its TCP API — the
native equivalent of the classic WSJT-X → JTAlert → N3FJP bridge.

- **In N3FJP:** enable the API under **Settings ▸ Application Program Interface**
  (N3FJP is the TCP server).
- **In Nexus:** set the N3FJP host (`n3fjp_host`; empty = off) and port
  (`n3fjp_port`, default **`1100`**).
- Nexus drives N3FJP's ENTER sequence, which scores the contact (`ADDDIRECT`, a direct
  insert with server-side dupe exclusion, followed by `CHECKLOG`, when *Use ENTER for
  contest scoring* is off), connecting per push so it survives N3FJP restarts
  mid-event. Band is in **meters**; mode is `FT8`/`FT4`/`CW`/`SSB`.
- The ENTER sequence fills the entry boxes N3FJP's API page documents for the
  contest's program: class + section (Field Day, Winter Field Day), both reports + the
  serial received + `SETSERIALNUMBER` with the serial sent (CQ WPX), both reports +
  zone + state (CQ WW RTTY), grid (VHF Contest Log). The QSO parties, Sweepstakes and
  CQ WW CW/SSB get the call alone: the page does not document those programs' boxes.
- Use the connection test — it handshakes `<CMD><PROGRAM></CMD>` and reports the
  program and version on the other end, so you can confirm the API is enabled before
  the event.

### HRD Logbook (Ham Radio Deluxe)

Each logged QSO can be forwarded to HRD Logbook over its QSO-Forwarding UDP listener.

- **Enable:** turn on HRD logging (`hrd_logging`, off by default) and set the address
  (`hrd_udp_addr`, HRD's default **`127.0.0.1:2333`**).
- Nexus sends **one raw ADIF record per datagram** — the same format WSJT-X/JTAlert
  use — so HRD Logbook must be running with QSO forwarding enabled to receive them.

---

## Spotting and confirmation

### PSK Reporter

Nexus uploads the stations it hears to PSK Reporter using the same IPFIX-style UDP
datagram WSJT-X sends.

- **On by default** (`pskreporter`); the ingest endpoint is
  **`report.pskreporter.info:4739`**.
- Each report carries the spotted call, frequency, SNR, mode, and reception time,
  bundled behind the receiver record for your own call and grid.

### DX cluster and the Reverse Beacon Network

Nexus connects to DX cluster nodes over Telnet and ingests RBN skimmer spots to power
the Needed board and the "who's on the air" intelligence.

- By default Nexus chooses the human cluster nodes itself (`cluster_nodes_auto`),
  keeping two connected from nine built into the release; your own list
  (`cluster_hosts`) is used instead when you choose it. RBN CW and digital spots are
  wired automatically, so you get skimmer coverage without extra setup.
- Cluster **split** comments ("UP 2") are parsed and can set the rig split for you
  when you jump to work a station.

### LoTW / QRZ / ClubLog / eQSL

Confirmation and upload connectors run from the logbook: a logged QSO is pushed to the
services you have configured (LoTW via TQSL with incremental sync, plus QRZ Logbook,
ClubLog, eQSL, and HRDLog.net).

- **Credentials live in the OS keychain**, never in a plaintext config file.
- Confirmation sources are kept honest — an eQSL confirmation never silently counts
  toward an LoTW-grade award.

---

## Ports and defaults — quick reference

| Function | Direction | Default address / port | Setting | On by default? |
|---|---|---|---|---|
| WSJT-X UDP telemetry | Nexus → apps | `127.0.0.1:2237` (UDP) | `wsjtx_udp` / `wsjtx_udp_addr` | no |
| Companion decode intake | apps → Nexus | `127.0.0.1:2237` (UDP) | `companion_addr` / source = Companion | no |
| CAT broker (rigctld) | apps ↔ Nexus | `127.0.0.1:4532` (TCP) | `cat_broker` / `cat_broker_port` | **yes** |
| PTT via broker | apps → rig | (guarded) | `cat_broker_ptt` | **yes** |
| Contacts other programs log (FreeDV, WSJT-X type 5/12, ADIF, N1MM `<contactinfo>`) | apps → Nexus | `127.0.0.1:2239` (UDP); private network addresses with `log_intake_lan` | `freedv_log` / `freedv_log_port`, `log_intake_lan`, `log_intake_peer` | **yes** (network: no) |
| FreeDV heard calls | FreeDV → Nexus | `224.0.0.1:7177` (UDP, this computer only) | `freedv_heard` / `freedv_heard_port` | no |
| N1MM+ contactinfo | Nexus → dashboard | `:12060` (UDP) | `n1mm_addr` | no |
| N3FJP contact push | Nexus → N3FJP | `:1100` (TCP) | `n3fjp_host` / `n3fjp_port` | no |
| HRD Logbook forwarding | Nexus → HRD | `127.0.0.1:2333` (UDP) | `hrd_logging` / `hrd_udp_addr` | no |
| PSK Reporter | Nexus → PSKR | `report.pskreporter.info:4739` (UDP) | `pskreporter` | **yes** |
| DX cluster / RBN | node → Nexus | two of nine built-in nodes (Telnet) | `cluster_nodes_auto` / `cluster_hosts` | **yes** |
| FreeDV list | server → Nexus | `qso.freedv.org:443` (WebSocket over TLS, as a viewer that sends no callsign) | `freedv_list` | no |

## Logbook format

Nexus reads and writes **ADIF 3.1.8** (the exported header identifies `PROGRAMID`
`Nexus`), so importing your existing log credits your worked/confirmed history
immediately, and exports drop straight into any other ADIF-aware tool.

---

**See also:** the [protocol overview](protocols/index.md) for FT8/FT4/TempoFast/TempoDeep, and the
[FAQ](guide/faq.md) for privacy, source access, and platform questions.

*License: GPL-3.0 · Repository: <https://sourceforge.net/projects/nexus-ham-radio>*
