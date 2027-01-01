// ⚠️ THIS FILE IS ON THE PARTIAL LIST (i18n/hardcoded-strings.test.ts), for ONE reason and
// no other: the TX On/Off ARM LATCH below keeps its label and its two tooltips. They are a
// transmit-path control's accessible name, and every one of those moves in its own batch
// with the stop-line sweeps re-run. APRS is the sixth cockpit, and that latch is its one stop
// control: turning it off stops a beacon on the air (the radio loop's TX-off cut) and drops
// what is still queued. The file graduates to MIGRATED the moment that batch lands.
//
// Everything else operator-visible comes from the catalog. What does NOT: callsign-SSIDs,
// symbol codes and their table, digipeater paths, the channel list and every dial reading,
// dBFS levels, positions, grids, distances, bearings, speeds, the packet kind, and the
// region names the channel list carries — all data, interpolated as values.
import { MapView } from './MapView'
import { AprsStationCard } from './AprsStationCard'
import { AprsRailSeam } from './AprsRailSeam'
import type { NeedTag, Station } from '../types'
import type { Theme } from '../useTheme'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import {
  aprsArm,
  aprsAutoArm,
  aprsSendBeacon,
  aprsSendMessage,
  getAprsHeard,
  getAprsHealth,
  getAprsIsStatus,
  getAprsStations,
  getAprsTxNotice,
  setSettings,
  getSettings,
  type AprsHealth,
  type AprsIssDoppler,
  type AprsHeard,
  type AprsIsStatus,
  type AprsSource,
  type AprsStation,
  type AprsStationsView,
} from '../api'
import type { Settings } from '../types'
import { ageFade, CATEGORY_VAR, GLYPH_PATHS, resolveSymbol, symbolCategory } from '../aprsSymbols'
import { bearingDeg, gridToLatLon, haversineKm, type LatLon } from '../grid'
import { fmtDistanceKm, useUnits } from '../units'
// The channel list, the grid→channel derivation and the beaconable symbols — shared with the
// Settings panel so the two surfaces cannot offer different channels or derive different ones.
import { APRS_FREQS, BEACON_SYMBOLS, ISS, ISS_PATH, ISS_UHF, isIssChannel, resolveAprsChannel } from '../aprsBeacon'
import { refusalWords } from '../features/txOtherDial'
import { parseOperatorNumber } from '../numInput'
import { t } from '../i18n'
import { T } from '../i18n/T'
import { pollSingleFlight } from '../singleFlight'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { aprsRailValue, parseAprsRail } from '../features/aprsRail'
import {
  APRS_AGE_CHOICES,
  APRS_TYPE_CHOICES,
  aprsMapPrefsValue,
  filterAprsStations,
  parseAprsMapPrefs,
  type AprsAgeMin,
  type AprsMapPick,
  type AprsMapPrefs,
  type AprsTypeFilter,
} from '../features/aprsMap'
import { relayWords } from '../features/aprsMapDraw'
import { relayOf } from '../features/aprsMapView'
import { packFor, useStreetMaps } from '../features/streetMaps'
import { MapPicker, FLAT_MAP_CHOICES } from './MapPicker'
import { StreetDownloadSheet } from './StreetDownloadSheet'
import type { RadioStatus } from '../types'
import { isOnAir } from '../types'
import { BoardFrame, useFrameInfo } from '../features/boards/BoardFrame'
import { tabInBack } from '../features/boards/boardTabs'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { DigitalFrameProvider, type DigitalFramePanes } from '../features/widgets/digital/digitalFrame'
import { APRS_BOARD, APRS_BOARD_MAP_RIGHT, digitalBoardShown, digitalTabLabel, renderDigitalWidget } from '../features/widgets/digital/digitalBoards'
import { DigitalStrip } from './DigitalStrip'
import { DigitalBoardTools, DigitalLine, useDigitalBoardInUse } from './digitalScreen'
import { AprsDock } from './AprsDock'
import { Dialog } from './ui/Dialog'
import { useFocusReturn } from '../focusReturn'
import { CockpitPaneFrame } from './panes/CockpitPaneFrame'

/** The mode's own name — four letters, the same in every language. */
const APRS_MODE = 'APRS'

/** Where the station list column's dragged width is stored (per surface): CSS px (layout L7). */
const APRS_RAIL_KEY = 'nexus.aprs.railWidth'
/** Where the map-side choice is stored (per surface): 'left', or anything else for the stock right. */
const APRS_MAP_SIDE_KEY = 'nexus.aprs.mapSide'
/** Where the map's own choices are stored (per surface): features/aprsMap `AprsMapPrefs`. */
const APRS_MAP_KEY = 'nexus.aprs.map'

/** The kind-of-station filter's names, resolved when the select renders (the locale can change). */
function typeLabel(k: AprsTypeFilter): string {
  switch (k) {
    case 'all':
      return t('aprs.map.type.all')
    case 'mobile':
      return t('aprs.map.type.mobile')
    case 'fixed':
      return t('aprs.map.type.fixed')
    case 'wx':
      return t('aprs.map.type.wx')
    case 'infra':
      return t('aprs.map.type.infra')
    case 'object':
      return t('aprs.map.type.object')
    case 'air':
      return t('aprs.map.type.air')
    case 'marine':
      return t('aprs.map.type.marine')
    case 'other':
      return t('aprs.map.type.other')
  }
}
const ageChoiceLabel = (m: AprsAgeMin): string =>
  m === 0 ? t('aprs.map.age.all') : m < 60 ? t('aprs.map.age.mins', { mins: m }) : t('aprs.map.age.hours', { hours: m / 60 })

/** The North American APRS channel, named in the failed-checksum advice. A frequency is a
 * token: it is interpolated into that sentence, never written inside it. */
const APRS_NA_CHANNEL = '144.390'

/** The unit symbol printed beside a frequency — a unit is a token, and the guard is told so by
 * this constant. A distance carries its unit from `fmtDistanceKm`, in the operator's units. */
const MHZ_UNIT = 'MHz'

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
function compass(deg: number): string {
  return COMPASS[Math.round(deg / 45) % 8]
}

/** Compact age. The unit letter rides inside the message with its number, so a translation
 * can never separate the two. */
function ageLabel(atUnix: number, nowSec: number): string {
  const s = Math.max(0, nowSec - atUnix)
  if (s < 60) return t('aprs.age.secs', { secs: s })
  if (s < 3600) return t('aprs.age.mins', { mins: Math.floor(s / 60) })
  return t('aprs.age.hours', { hours: Math.floor(s / 3600) })
}

// ─── CALIBRATION SEAM ────────────────────────────────────────────────────────────────────────
// These two constants draw the silent-vs-hiss boundary, and they are currently REASONED, not
// MEASURED. A squelched codec that emits exact digital zeros makes any positive threshold work;
// one that emits low-level dither does not, and that is the case we have no numbers for.
//
// To calibrate: capture the peak readout (now shown in dBFS in the chip) on the operator's rig in
// two resting states — (B) squelch closed, no signal, and (C) squelch open on a dead-quiet
// channel. SILENT_PEAK belongs between those two, with margin. If they turn out to overlap, the
// level alone cannot separate them and the discriminator has to change (tracking a noise floor
// while samples flow is the obvious next move) — deliberately NOT built ahead of that data,
// because guessing an adaptation rule now just risks a second wrong heuristic on the operator's
// screen. Nothing outside this block encodes the boundary.

/** Peak below which the input counts as carrying silence rather than signal. -60 dBFS.
 * Digital silence from a squelched codec is exactly 0; open-squelch hiss measures far above. */
const SILENT_PEAK = 0.001

/** Drains the decode thread must have reported before an absent arrival stamp is called a fault.
 * ~1 s at the thread's 100 ms poll — long enough that arming never flashes a capture alarm. */
const MIN_DRAINS_BEFORE_CAPTURE_FAULT = 5
// ─────────────────────────────────────────────────────────────────────────────────────────────

/** The peak level as dBFS, so "what is the decoder hearing" is a NUMBER on screen rather than an
 * inference from which message appeared. Exact zero has no logarithm — say so plainly. */
function levelLabel(peak: number): string {
  // Say WHICH WINDOW the number measures. It is the peak sample of the most recent ~100 ms drain
  // the decoder consumed — an instantaneous reading, not a decaying meter — so a number that
  // looks alarmingly low may just be the gap between two packets.
  if (!(peak > 0)) return t('aprs.health.level.silence')
  return t('aprs.health.level.peak', { db: Math.round(20 * Math.log10(peak)) })
}

/** How long the tap may go without any samples ARRIVING before the capture counts as dead.
 *
 * The decode thread polls every 100 ms but the radio loop that feeds it can take far longer per
 * iteration (blocking CAT, up to 2500 ms on slow serial), so gaps of a second or two are normal.
 * Judging on the instant would cry wolf constantly on a healthy station. */
const AUDIO_STALE_SEC = 5

/** How recently a frame candidate must have arrived for "packets are failing" to be a
 * PRESENT-TENSE claim.
 *
 * 60 s. APRS bursts are sporadic — a station beacons every 1–10 minutes, and even a busy channel
 * goes quiet for stretches — so a shorter window would flicker between "failing" and "quiet" in
 * the ordinary gap between packets. Longer, and a couple of candidates from several minutes ago
 * keep asserting something about right now, which is the bug this fixes. */
const FRAME_RECENT_SEC = 60

// ─── HEALTHY BURST BAND ──────────────────────────────────────────────────────────────────────
// What a packet burst SHOULD measure at the app's input, and what the operator can watch between
// packets. These are headroom targets, NOT decodability thresholds — see the note below.
//
// ⚠️ MEASURED: absolute level does not decide whether a frame decodes. The Bell-202 discriminator
// compares mark ENERGY against space energy, so level cancels — decode holds to -140 dBFS on a
// clean signal, down to ~9 dB SNR over the operator's measured -99 dBFS dither floor, and through
// 30 dB of hard clipping (FSK survives limiting). So a burst outside this band costs MARGIN, and
// is worth fixing for that reason; it is never the explanation for a failed checksum.
const HEALTHY_BURST_MIN = 0.0316 // -30 dBFS
const HEALTHY_BURST_MAX = 0.5 // -6 dBFS
/** At or above this a burst is hitting the rails (-1 dBFS). */
const CLIPPING_PEAK = 0.891
/** What open-squelch hiss should read — the thing the operator can watch between packets. */
const HISS_TARGET = '-30 to -25 dBFS'
// ─────────────────────────────────────────────────────────────────────────────────────────────

/** dBFS for a peak, as a bare number (no label). */
function dbfs(peak: number): string {
  return peak > 0
    ? `${Math.round(20 * Math.log10(peak))} dBFS`
    : t('aprs.health.dbfs.silence')
}

/** Headroom advice for a burst, or '' when it sits in the healthy band.
 *
 * Deliberately framed as headroom. The operator asked why frames fail; the honest answer is that
 * level is not it, so this says what level costs rather than what it prevents. */
function burstLevelAdvice(health: AprsHealth): string {
  const peak = Math.max(health.framePeak, health.maxFramePeak)
  if (peak <= 0) return ''
  // Each is a WHOLE sentence in the catalog; the separator that joins it to the sentence
  // before belongs to the code, not to a translation.
  if (health.frameClippedSamples > 0 || peak >= CLIPPING_PEAK) {
    return ` ${t('aprs.health.advice.clipping', {
      peak: dbfs(peak),
      samples: health.frameClippedSamples,
    })}`
  }
  if (peak < HEALTHY_BURST_MIN) {
    return ` ${t('aprs.health.advice.quiet', {
      peak: dbfs(peak),
      min: dbfs(HEALTHY_BURST_MIN),
      max: dbfs(HEALTHY_BURST_MAX),
    })}`
  }
  return ''
}

/** How far the dial may sit from the APRS channel before it counts as a different frequency.
 * 5 kHz — wider than any rounding or CAT read-back jitter, far narrower than a channel step. */
const DIAL_TOLERANCE_MHZ = 0.005
/** …and on the ISS's 70 cm channel, where an operator following a pass's Doppler by hand is up to
 * about 11 kHz off it. The engine's `aprs_on_channel` allows the same two. */
const ISS_UHF_TOLERANCE_MHZ = 0.012

/** The rig state the chip judges against. Only the facts that decide whether APRS can possibly
 * hear anything: where the dial is, whether the rig is in FM, and — above both — whether the
 * radio can reach the APRS channel at all. */
export interface AprsRadio {
  dialMhz: number
  sideband: string
  /** The radio's RECEIVE coverage as `[loMhz, hiMhz]` pairs, from Hamlib's capability table.
   * **EMPTY = unknown, which means ALLOW.** Never treat an empty list as "covers nothing": the
   * probe legitimately comes up empty with no CAT, before the first poll, or on a rigctld whose
   * `\dump_state` we could not parse, and refusing a QSY on a guess is worse than the refused
   * command the check exists to avoid. */
  rxRangesMhz?: [number, number][]
}

/** Whether `mhz` is inside the radio's known receive coverage. `null` = unknown → allow. */
export function radioCoversMhz(
  ranges: [number, number][] | undefined,
  mhz: number,
): boolean | null {
  if (!ranges || ranges.length === 0) return null
  return ranges.some(([lo, hi]) => mhz >= lo && mhz <= hi)
}

export type AprsDecodeState =
  | 'off'
  /** The radio physically cannot receive the APRS channel — an HF-only rig and 2 m. Above every
   * other verdict because it is the only one no amount of tuning, squelch or audio routing can
   * fix, and because offering a [Tune] button here would be offering a control that cannot work. */
  | 'norf'
  /** CAT says the radio is not where APRS lives. Dispositive: no audio-level reading can
   * substitute for the fact that a different frequency is being received. */
  | 'wrongfreq'
  /** Nothing arriving from the capture device at all — a real fault. */
  | 'nocapture'
  /** Arriving, but at zero level — squelch closed. The normal resting state of an FM channel. */
  | 'silent'
  | 'listening'
  | 'unreadable'
  | 'decoding'

/**
 * A station's APRS symbol, drawn from the SAME path data the map canvas uses so the list and the
 * map can never show different icons for the same station.
 *
 * Purely decorative next to the callsign it sits beside, so it is hidden from assistive tech and
 * its meaning is carried by the `title` instead — a screen reader hearing "Car" between the age
 * and the callsign learns nothing the row does not already say.
 */
export function AprsSymbolIcon({ table, code }: { table: string; code: string }) {
  const sym = resolveSymbol(table, code)
  return (
    <span
      className={`aprs-sym${sym.known ? '' : ' aprs-sym-unknown'}`}
      title={sym.label}
      // Same category colour the map paints, from the same variable — one palette, two renderers.
      style={{ color: `var(${CATEGORY_VAR[symbolCategory(sym.glyph)]})` }}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
        <path d={GLYPH_PATHS[sym.glyph]} fill="currentColor" />
      </svg>
      {sym.overlay && <span className="aprs-sym-overlay">{sym.overlay}</span>}
    </span>
  )
}

/** A roster with nothing in it, and the backend's own default thresholds. */
const EMPTY_ROSTER: AprsStationsView = { stations: [], ttlMin: 60, fadeAfterMin: 20 }

/**
 * ⭐ THE RENDER-SIDE HALF OF THE FLASHING BUG. Keep the previous array when a poll brought back the
 * same data, so React sees the same reference and nothing downstream re-runs.
 *
 * The poll fires every two seconds and used to `setHeard(h)` unconditionally. Tauri hands back a
 * FRESH array every time, so the identity changed on every tick even when not a single packet had
 * arrived. That invalidated the memo feeding MapView's `aprs` prop, which re-ran the draw effect,
 * which reassigns `canvas.width` — and assigning canvas width RESETS THE BITMAP. So the entire map,
 * relief and coastlines included, was torn down and repainted every two seconds whether or not
 * anything had changed. That is a visible flash on its own, independent of the store churn, and it
 * is why stations appeared to blink even while continuously present.
 *
 * Compares what actually drives the render rather than deep-equalling everything.
 */
function samePackets(a: AprsHeard[], b: AprsHeard[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i].source !== b[i].source || a[i].atUnix !== b[i].atUnix || a[i].text !== b[i].text) {
      return false
    }
  }
  return true
}

/** As `samePackets`, for the station roster: identity, when it was last heard, and where it is. */
function sameRoster(a: AprsStationsView, b: AprsStationsView): boolean {
  if (a === b) return true
  if (a.ttlMin !== b.ttlMin || a.fadeAfterMin !== b.fadeAfterMin) return false
  if (a.stations.length !== b.stations.length) return false
  for (let i = 0; i < a.stations.length; i++) {
    const x = a.stations[i]
    const y = b.stations[i]
    if (
      x.call !== y.call ||
      x.lastHeardUnix !== y.lastHeardUnix ||
      // Any packet at all: one in the same second can still change the way it came.
      x.packets !== y.packets ||
      x.lat !== y.lat ||
      x.lon !== y.lon ||
      x.sourceKind !== y.sourceKind ||
      x.symbolCode !== y.symbolCode ||
      x.symbolTable !== y.symbolTable ||
      // The trail: the store trims its old points as they age out, with no new packet to say so.
      (x.track?.length ?? 0) !== (y.track?.length ?? 0)
    ) {
      return false
    }
  }
  return true
}

/** Short tag shown in the station list's Via column.
 *
 * The WORDS resolve lazily, through getters: these are module constants the table reads
 * during render, so resolving them at import time would freeze whichever locale loaded
 * first. The stored source kind (`rf`/`inet`/`both`) is the token; these are its labels. */
export const SOURCE_LABEL: Record<AprsSource, string> = {
  get rf() {
    return t('aprs.source.rf.label')
  },
  get inet() {
    return t('aprs.source.inet.label')
  },
  get both() {
    return t('aprs.source.both.label')
  },
}

/** Why the tag matters — an RF sighting is evidence about YOUR station, an internet one is not. */
export const SOURCE_TITLE: Record<AprsSource, string> = {
  get rf() {
    return t('aprs.source.rf.title')
  },
  get inet() {
    return t('aprs.source.inet.title')
  },
  get both() {
    return t('aprs.source.both.title')
  },
}

/** How long the APRS-IS feed may go quiet before we say so. Far longer than the RF equivalent:
 * a tight range filter on a rural grid legitimately delivers a packet every few minutes. */
const INET_QUIET_SEC = 300

export type AprsInetState = 'off' | 'connecting' | 'quiet' | 'live'

/**
 * Turn APRS-IS feed status into what the operator should be told.
 *
 * Exported and pure so the wording is testable without a socket — the same treatment the decode
 * chip gets, and for the same reason: these three states looked identical as an empty list.
 */
export function aprsInetStatus(
  st: AprsIsStatus | null,
  nowSec: number,
): { state: AprsInetState; label: string; detail: string } {
  if (!st || !st.enabled) {
    // The screen's feed is off, but the session may be up for JS8 (its @APRSIS gateway, and its
    // relay when on): say what it is for, not "switched off" while Nexus is logged in. The relay
    // sentence carries the space that joins it, as the iGate's does below.
    if (st?.forJs8) {
      const relay = st.forJs8Relay ? ` ${t('aprs.inet.js8.relay')}` : ''
      return {
        state: 'off',
        label: t('aprs.inet.js8.label'),
        detail: st.connected
          ? t('aprs.inet.js8.detail', { relay })
          : t('aprs.inet.js8.connecting', { relay }),
      }
    }
    return {
      state: 'off',
      label: t('aprs.inet.off.label'),
      detail: t('aprs.inet.off.detail'),
    }
  }
  // The iGate line is a WHOLE sentence of its own — three of them, one per how much it has
  // to say — carrying the space that joins it to the state sentence it follows.
  const gate = !st.uplinkEnabled
    ? ''
    : !st.gateRejected
      ? ` ${t('aprs.inet.gate', { uploaded: st.uploaded })}`
      : st.lastReject
        ? ` ${t('aprs.inet.gate.held.reason', {
            uploaded: st.uploaded,
            held: st.gateRejected,
            reason: st.lastReject,
          })}`
        : ` ${t('aprs.inet.gate.held', { uploaded: st.uploaded, held: st.gateRejected })}`
  if (!st.connected) {
    return {
      state: 'connecting',
      label: t('aprs.inet.connecting.label'),
      detail: t('aprs.inet.connecting.detail', { gate }),
    }
  }
  // Connected but nothing arriving: a real state, and usually a filter that is too tight rather
  // than a fault. Say which, rather than leaving an empty list to be read as broken.
  const quiet = st.lastPacketUnix == null || nowSec - st.lastPacketUnix > INET_QUIET_SEC
  if (quiet) {
    return {
      state: 'quiet',
      label: t('aprs.inet.quiet.label'),
      detail:
        st.packets > 0
          ? t('aprs.inet.quiet.detail.recent', { gate })
          : t('aprs.inet.quiet.detail.never', { gate }),
    }
  }
  return {
    state: 'live',
    label: t('aprs.inet.live.label', { count: st.packets }),
    detail: st.verified
      ? t('aprs.inet.live.detail.verified', { count: st.packets, gate })
      : t('aprs.inet.live.detail.readOnly', { count: st.packets, gate }),
  }
}


/** Which radio the decoder is listening to — but ONLY when more than one radio could be.
 *
 * ⚠️ THE FIFTH INSTANCE of one failure class in a single day of field testing: the section goes
 * silent and nothing on screen says why. Here the cause was a merge changing which of two
 * 2 m-capable radios a band activation resolves to; the APRS tap follows the ACTIVE radio, so it
 * ended up on the rig whose audio was set up for FT8. Wrong-radio silence is indistinguishable from
 * a dead band unless the app names the radio, and that cost a whole field session to find.
 *
 * Returns null when there is nothing to disambiguate — one capable radio, no name, or a decoder
 * that is not running. A calm cockpit does not narrate what it did not have to choose.
 */
export function aprsRadioNote(
  health: AprsHealth | null,
): { label: string; detail: string } | null {
  if (!health || health.arm === 'off') return null
  // Total by construction: this reads fields that arrive over IPC, and a health snapshot missing
  // one of them must not take the whole cockpit down with it. An absent field means "nothing to
  // say", which is also the right answer during a version skew between UI and backend.
  const count = health.bandRadioCount
  if (typeof count !== 'number' || count <= 1) return null
  const name = (health.radioName ?? '').trim()
  if (name === '') return null
  return {
    label: t('aprs.radioNote.label', { name }),
    detail: t('aprs.radioNote.detail', { count, name }),
  }
}

/**
 * Turn decoder health into what the operator should be told.
 *
 * THE BUG THIS EXISTS FOR: an empty APRS screen looked the same whether the app was listening to
 * the wrong sound card, hearing a channel whose every frame failed the checksum, or sitting on a
 * quiet band. Only successfully-decoded frames ever reached the UI, so "nothing here" was the
 * single answer to three completely different questions — and the first two are faults the
 * operator can fix in seconds once told.
 */
export function aprsDecodeStatus(
  health: AprsHealth | null,
  nowSec: number,
  radio?: AprsRadio | null,
  wantDialMhz?: number,
): { state: AprsDecodeState; label: string; detail: string } {
  // ⭐⭐ ABOVE EVERYTHING, including the decoder's own state: can this radio even receive the APRS
  // channel? The FTdx10 report — an HF/6 m radio, and opening APRS commanded it to 144.390, which
  // it refused. This is a fact about the hardware, so it outranks "Monitor off": arming the decoder
  // cannot help, and neither can tuning, squelch, or audio routing. Saying so is also the only way
  // the view stops looking broken on a station that simply has no VHF radio.
  //
  // Coverage unknown (no CAT, not yet probed, unparseable caps) deliberately falls through — the
  // rest of the ladder still applies and nothing is claimed that we cannot back up.
  if (radio && wantDialMhz != null && radioCoversMhz(radio.rxRangesMhz, wantDialMhz) === false) {
    const uhf = wantDialMhz === ISS_UHF
    return {
      state: 'norf',
      label: uhf ? t('aprs.health.norf.label.uhf') : t('aprs.health.norf.label'),
      detail: uhf
        ? t('aprs.health.norf.detail.uhf', { freq: wantDialMhz.toFixed(3) })
        : t('aprs.health.norf.detail', { freq: wantDialMhz.toFixed(3) }),
    }
  }
  if (!health || health.arm === 'off') {
    return {
      state: 'off',
      label: t('aprs.health.off.label'),
      detail: t('aprs.health.off.detail'),
    }
  }
  // ⭐ TOP OF THE LADDER: what the radio is actually receiving.
  //
  // A second on-air report had FT8 decoding perfectly on 2 m while this chip insisted there was
  // no audio. The capture path was fine; the dial was simply parked on the FT8 frequency in USB.
  // One receiver, one dial — APRS's channel was never being received. No amount of reasoning
  // about audio levels can reach that conclusion, and every message below it was therefore
  // advice about the wrong problem. CAT knows, so CAT speaks first.
  //
  // Judged against the frequency the operator SELECTED, never a hardcoded 144.390: the APRS
  // channel is regional (144.800 in Europe, 145.175 in Australia…), and telling a correctly
  // tuned European operator they are on the wrong frequency would be its own bug.
  if (radio && wantDialMhz != null) {
    const modeKnown = radio.sideband.trim() !== ''
    const notFm = modeKnown && !/fm/i.test(radio.sideband)
    const tolerance = wantDialMhz === ISS_UHF ? ISS_UHF_TOLERANCE_MHZ : DIAL_TOLERANCE_MHZ
    const offChannel = Math.abs(radio.dialMhz - wantDialMhz) > tolerance
    if (offChannel || notFm) {
      const want = wantDialMhz.toFixed(3)
      const mode = radio.sideband.toUpperCase()
      // Name the thing that is actually wrong. Restating a frequency the operator is already on
      // reads as noise; "you are in USB and this needs FM" is the answer to the question they
      // are really asking.
      // Three WHOLE messages — each names a different thing as wrong, and the closing
      // "tune to the channel" sentence belongs to all three rather than being glued on.
      const dial = radio.dialMhz.toFixed(3)
      const detail = !offChannel
        ? t('aprs.health.wrongMode.detail', { want, mode })
        : notFm
          ? t('aprs.health.wrongFreqMode.detail', { dial, mode, want })
          : t('aprs.health.wrongFreq.detail', { dial, want })
      return {
        state: 'wrongfreq',
        label: offChannel
          ? t('aprs.health.wrongFreq.label')
          : t('aprs.health.wrongMode.label'),
        detail,
      }
    }
  }
  const level = levelLabel(health.audioPeak)
  // NOTHING ARRIVING — the only genuine capture fault. Held apart from a zero LEVEL (below),
  // because the two have opposite fixes. Waits for a few drains so arming cannot flash an alarm
  // before the decode thread has reported anything.
  const noArrivals =
    health.lastAudioUnix == null || nowSec - health.lastAudioUnix > AUDIO_STALE_SEC
  if (noArrivals && health.drains >= MIN_DRAINS_BEFORE_CAPTURE_FAULT) {
    return {
      state: 'nocapture',
      label: t('aprs.health.noCapture.label'),
      detail: t('aprs.health.noCapture.detail'),
    }
  }
  // Decodes outrank everything below: once packets are landing, a squelched gap between them is
  // not news, and flicking back to a fault message between bursts is what made the readout
  // untrustworthy on air.
  // A successful decode LATCHES this state, unlike the failure count below, and the difference
  // is principled: a checksummed frame is a durable fact about the setup — it proves the whole
  // chain works — whereas "candidates are failing" is a claim about current conditions. So the
  // fact stays, and the WORDING carries its age rather than an eternal count masquerading as now.
  if (health.framesDecoded > 0) {
    return {
      state: 'decoding',
      label: t('aprs.health.decoding.label', { count: health.framesDecoded }),
      detail:
        health.lastDecodeUnix == null
          ? t('aprs.health.decoding.detail', { count: health.framesDecoded, level })
          : t('aprs.health.decoding.detail.aged', {
              count: health.framesDecoded,
              age: ageLabel(health.lastDecodeUnix, nowSec),
              level,
            }),
    }
  }
  // ⚠️ PRESENT TENSE ONLY. This claim is about what the channel is doing NOW, so it needs a
  // recent candidate to stand on. The counter is cumulative since arming; left ungated it latched
  // forever, and the chip ended up saying "2 packets were heard" beside a live level of -99 dBFS
  // — two facts of completely different ages rendered as one sentence about the present.
  const framesFresh =
    health.lastFrameSeenUnix != null && nowSec - health.lastFrameSeenUnix <= FRAME_RECENT_SEC
  if (health.framesSeen > 0 && framesFresh) {
    return {
      state: 'unreadable',
      label: t('aprs.health.unreadable.label', { count: health.framesSeen }),
      detail: t('aprs.health.unreadable.detail', {
        count: health.framesSeen,
        age: ageLabel(health.lastFrameSeenUnix as number, nowSec),
        channel: APRS_NA_CHANNEL,
        // A whole optional sentence, carrying the space that joins it — empty when the
        // burst sits in the healthy band.
        advice: burstLevelAdvice(health),
        burst: dbfs(Math.max(health.framePeak, health.maxFramePeak)),
        level,
      }),
    }
  }
  // ARRIVING BUT SILENT. Overwhelmingly this is just a closed squelch, which is what an idle FM
  // channel looks like — so it names the squelch first and does not read as a fault.
  if (health.audioPeak < SILENT_PEAK) {
    return {
      state: 'silent',
      label: t('aprs.health.silent.label'),
      detail: t('aprs.health.silent.detail', { level }),
    }
  }
  return {
    state: 'listening',
    label: t('aprs.health.listening.label'),
    detail: t('aprs.health.listening.detail', {
      level,
      hiss: HISS_TARGET,
      min: dbfs(HEALTHY_BURST_MIN),
      max: dbfs(HEALTHY_BURST_MAX),
    }),
  }
}

/** The ISS channel's Doppler correction in plain words: where the radio listens and sends while it
 *  steers, or why the radio stays on the channel. Empty when there is nothing to say (no state). */
export function issDopplerLine(d: AprsIssDoppler | null | undefined): string {
  if (!d) return ''
  if (d.on && d.rxHz != null && d.txHz != null) {
    return t('aprs.iss.doppler.on', {
      rx: (d.rxHz / 1e6).toFixed(4),
      tx: (d.txHz / 1e6).toFixed(4),
    })
  }
  const freq = ISS.toFixed(3)
  switch (d.whyOff) {
    case 'switchedOff':
      return t('aprs.iss.doppler.off.switchedOff', { freq })
    case 'belowHorizon':
      return t('aprs.iss.doppler.off.belowHorizon', { freq })
    case 'noElements':
      return t('aprs.iss.doppler.off.noElements', { freq })
    case 'staleElements':
      return t('aprs.iss.doppler.off.staleElements', { freq })
    case 'noGrid':
      return t('aprs.iss.doppler.off.noGrid', { freq })
    case 'noCat':
      return t('aprs.iss.doppler.off.noCat', { freq })
    case 'satTracker':
      return t('aprs.iss.doppler.off.satTracker')
    case 'starting':
      return t('aprs.iss.doppler.off.starting')
    case 'tunedAway':
      return t('aprs.iss.doppler.off.tunedAway')
    case 'radioRounds':
      return t('aprs.iss.doppler.off.radioRounds', { freq })
    case 'stopped':
      return t('aprs.iss.doppler.off.stopped', { freq })
    default:
      return ''
  }
}

/** The Path box's text as the hops it saves: comma-separated, trimmed, upper-cased, blanks dropped. */
const pathHops = (text: string) =>
  text
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)

/** The beacon path quick-picks after Direct. A pick only fills the Path box, which stays the
 *  source of truth and saves exactly as typed text does. */
const PATH_PICKS = ['WIDE1-1', 'WIDE2-1', 'WIDE1-1,WIDE2-1', ISS_PATH]

/**
 * APRS cockpit — monitor decoded packets and send a position beacon. RX-first: arming starts the
 * AFSK-1200 decoder; a beacon is an explicit, gated one-shot send (never automatic).
 */
/** Its children, unless the board frame it stands in holds `widget` (then the board draws that widget; outside a frame
 *  no board holds anything). */
function UnlessOnBoard({ widget, children }: { widget: string; children: ReactNode }) {
  const { widgets } = useFrameInfo()
  return widgets.has(widget) ? null : <>{children}</>
}

export function AprsCockpit({
  active,
  onTune,
  radio,
  lockWords,
  txStrip,
  theme,
  myGrid = '',
  myCall,
  onOpenSettings,
  frame,
}: {
  active: boolean
  /** Palette for the embedded APRS map. */
  theme: Theme
  /** Operator's grid — centers the map on the station. */
  myGrid?: string
  /** Operator's callsign — the tag that marks the station on the map. */
  myCall: string
  /** QSY to an APRS dial (MHz): FM simplex, auto-routing to the radio for that band. `onOpen`: the
   * screen opened and the operator picked nothing, so a satellite pass they hold keeps the dial. */
  onTune?: (dialMhz: number, onOpen?: boolean) => void
  /** Live rig readout (dial/band/mode + TX-enable) — the TopBar's is hidden on this view. */
  radio?: {
    dialMhz: number
    band: string
    sideband: string
    txEnabled: boolean
    transmitting?: boolean
    /** Receive coverage from Hamlib's caps; EMPTY = unknown = allow (see `radioCoversMhz`). */
    rxRangesMhz?: [number, number][]
    /** The radio has the mic while Nexus's native Flex audio is on (FM is a voice mode to the
     * radio), so a packet would not go out: a beacon or a message is refused and says why. */
    flexRadioHasMic?: boolean
  }
  /** Why transmit is locked, where there is a reason to name (`txOtherDialWords`). */
  lockWords?: string
  /** THE TX STRIP (CockpitTxStrip, FT's cluster: TX On/Off · Tune · ATU · Stop TX), drawn by App
   *  and placed here as a SHELL CHILD right under the header line — APRS has no scope there. It
   *  carries this screen's stop controls: the TX-enable latch (the TopBar's Enable-Tx is hidden
   *  here, and without it a beacon or message is gated off with no way to turn TX on; its TX-off
   *  cut stops a beacon on the air) and Stop TX (halt_tx). No ⊞ vocabulary exists here, so
   *  nothing can hide it. */
  txStrip?: ReactNode
  /** Open Settings at a section id (see settings/registry.ts). Absent ⇒ the note below names
   * where the rest of the APRS settings live without offering to open them. */
  onOpenSettings?: (target: string) => void
  /** THE BOARD FRAME (the main window's APRS screen): the frame's strip handlers and the full radio state it reads. Absent:
   *  the cockpit as it stood (the tests that hold it). `hide`: board widgets left off (APRS has no ⊞ Panels list; the
   *  stop-line sweep hides each). */
  frame?: {
    radio: RadioStatus
    onSetTxEnabled: (on: boolean) => void
    onTune?: (on: boolean) => void
    onAtuTune: () => void
    onAtuBypass?: () => void
    onStopTx: () => void
    alarm: ReactNode
    hide?: readonly string[]
    /** A contest is running (the window's snapshot): the boards are locked until unlocked on purpose. */
    contestRunning?: boolean
  }
}) {
  // NO local `armed` state. Arming lives on the ENGINE and is session state that outlives this
  // component, so a local copy drifts: a remount came back up saying "Monitor" while the decoder
  // was still running, and its first click then sent arm(true) at an already-armed engine. The
  // health poll below already carries the flag — one source of truth for the button AND the
  // decode chip, which can therefore never disagree.
  // One selection shared by the list and the map — clicking either highlights both.
  const [selected, setSelected] = useState<string | null>(null)
  // The operator's click on a station, in the list or on the map, opens its card: where the card stands behind another
  // tab of the board, the click turns to it. Only the click does: no packet and no fresh list moves a tab.
  const cardRef = useRef<HTMLDivElement>(null)
  const pickStation = (call: string) => {
    setSelected(call)
    tabInBack(cardRef.current)?.click()
  }
  // ⚠️ NULL UNTIL SETTINGS ARRIVE, and this is not stylistic. The auto-tune effect below latches
  // on its first render with `active`, so a `freq` that starts at a number commands the rig to
  // THAT channel a tick before the operator's real one is known — and the latch then blocks the
  // correction. Null means "we do not know yet"; the effect waits.
  const [freq, setFreq] = useState<number | null>(null)
  const [nativeHeard, setHeard] = useState<AprsHeard[]>([])
  // The STATION roster — what the list and map draw. The packet log above still feeds the packet
  // pane and the message list, which are about events rather than stations.
  const [nativeRoster, setRoster] = useState<AprsStationsView>(EMPTY_ROSTER)
  // The operator's settings, held whole so a board write can ride along without clobbering the
  // ~170 fields it does not touch. THE SAME state the Settings panel edits — see `writeSettings`.
  const [nativeSettings, setSettingsState] = useState<Settings | null>(null)
  const [inetOpen, setInetOpen] = useState(false)
  const [savingInet, setSavingInet] = useState(false)
  const returnInetFocus = useFocusReturn(inetOpen)
  const [nativeHealth, setHealth] = useState<AprsHealth | null>(null)
  const [nativeIsStatus, setIsStatus] = useState<AprsIsStatus | null>(null)
  // Show stations the internet reported. On by default when the feed is running (there is no
  // point subscribing to a feed you then hide), but one click hides every station our own antenna
  // has not heard — which is the honest view of what this radio can actually reach.
  const [showInet, setShowInet] = useState(true)
  // THE BODY'S LAYOUT (layout L7), both per window: the rail's width, which the layout clamps
  // (features/aprsRail) and the divider sets, and which side the map stands on.
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const railRef = useRef<HTMLDivElement | null>(null)
  const [railPx, setRailPx] = useState(() => parseAprsRail(surfaceGet(APRS_RAIL_KEY)))
  const commitRail = (px: number | null) => {
    setRailPx(px)
    // '' reads back as "never set" (parseAprsRail): the stock width.
    surfaceSet(APRS_RAIL_KEY, px == null ? '' : String(Math.round(px)))
  }
  // THE MAP'S OWN CHOICES (features/aprsMap): which map, the age and kind filters, trails and
  // labels — per window, each change stored as it is made.
  const [mapPrefs, setMapPrefs] = useState<AprsMapPrefs>(() => parseAprsMapPrefs(surfaceGet(APRS_MAP_KEY)))
  const setMapPref = (patch: Partial<AprsMapPrefs>) =>
    setMapPrefs((p) => {
      const next = { ...p, ...patch }
      surfaceSet(APRS_MAP_KEY, aprsMapPrefsValue(next))
      return next
    })
  // The station the map keeps in its middle (the card's Follow), for this visit only.
  const [follow, setFollow] = useState<string | null>(null)
  // THE STREET MAP, exactly as Connect offers it (ConnectView): the installed pack that holds the
  // station, else the newest; without a pack a Street press opens the download sheet, and nothing
  // is fetched until the operator downloads there. A stored Street pick that cannot draw here shows
  // Flat and says why, without discarding the pick.
  const streetMaps = useStreetMaps()
  const streetOffered = streetMaps.offered === true
  const [sheetOpen, setSheetOpen] = useState(false)
  const mapCentreRef = useRef<LatLon | null>(null)
  const [mapLeft, setMapLeft] = useState(() => surfaceGet(APRS_MAP_SIDE_KEY) === 'left')
  // THE BOARD IN USE (features/widgets/boardHost), where APRS stands in its board frame: its place shows a board of the
  // operator's own once one is picked in the board control; until then the factory board, the map on its stored side.
  // APRS has no ⊞ Panels list, so nothing here ticks a pane.
  const digitalBoard = useDigitalBoardInUse<string>({ screen: 'aprs', framed: frame != null, onAir: frame != null && isOnAir(frame.radio), contestRunning: frame?.contestRunning === true, widgetOf: {} })
  const toggleMapSide = () => {
    const next = !mapLeft
    surfaceSet(APRS_MAP_SIDE_KEY, next ? 'left' : 'right')
    setMapLeft(next)
  }
  const [lat, setLat] = useState('')
  const [lon, setLon] = useState('')
  // Edit BUFFERS for the two blur-committed text fields, seeded from settings when they arrive.
  // The stored value is the truth (see `writeSettings`); these exist only so typing does not
  // round-trip the whole struct to disk on every keystroke. The symbol needs no buffer — a
  // `<select>` commits in one act.
  const [comment, setComment] = useState('')
  // Stable empty inputs for the embedded map (it plots APRS only — no decode
  // stations, spots or needs), so MapView's per-tick projections don't rebuild.
  const noStations = useMemo(() => [] as Station[], [])
  const noNeeds = useMemo(() => new Map<string, NeedTag>(), [])
  const noSelectCall = useMemo(() => () => {}, [])
  const [path, setPath] = useState('')
  const [msgTo, setMsgTo] = useState('')
  const [msgText, setMsgText] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  // The engine's last drop notice this board has shown (see the poll below), so each is shown once.
  const shownTxNotice = useRef<string | null>(null)
  const [nativeNow, setNow] = useState(() => Math.floor(Date.now() / 1000))
  const [me, setMe] = useState<LatLon | null>(null)
  const prefilled = useRef(false)
  const autoTuned = useRef(false)
  const autoArmed = useRef(false)

  const heard = nativeHeard
  const roster = nativeRoster
  const settings = nativeSettings
  const health = nativeHealth
  const isStatus = nativeIsStatus
  const now = nativeNow

  // Can the radio reach the selected APRS channel? `null` = unknown, which must read as "yes,
  // try it" — the backend's refusal handling is the backstop for a radio whose caps we can't read.
  const canReachAprs = freq == null ? true : radioCoversMhz(radio?.rxRangesMhz, freq) !== false

  // Default to the APRS radio on ENTERING the view: hand off to the 2 m-capable rig, land on the
  // selected APRS frequency in FM. This is the operator's "hitting APRS should default to the 9700"
  // — done once per entry (rising edge of `active`), never on every render, and never keys TX.
  // It says it is an opening and not a pick: a held satellite pass keeps the dial.
  //
  // ⚠️ GATED ON COVERAGE. On an HF-only radio this auto-tune was the whole bug: entering the view
  // commanded 144.390 at a radio that cannot go there, and the fallout (a refused command reported
  // as success, a dial stuck on a frequency the radio was never on, a wedged CAT link) all followed
  // from it. Never command a radio somewhere it provably cannot go.
  useEffect(() => {
    if (!active) {
      autoTuned.current = false
      return
    }
    // Not yet — the operator's channel is still being read. Latching here would tune the rig to
    // a guess and then refuse to correct it, which is the exact bug the persisted channel exists
    // to end.
    if (freq == null) return
    if (!autoTuned.current && onTune && canReachAprs) {
      autoTuned.current = true
      onTune(freq, true)
    }
  }, [active, onTune, freq, canReachAprs])

  // Arm the decoder on ENTERING the view, so APRS does not open on a dead screen the operator has
  // to notice and fix. Rising edge of `active`, not mount — the cockpit is kept alive across
  // navigation (App.tsx renders it hidden), so it mounts once per session.
  //
  // ⚠️ RECEIVE-ONLY, and the engine is what guarantees that: `aprs_auto_arm` never confers the
  // auto-ack, only upgrades from off, and refuses once the operator has explicitly stopped the
  // decoder this session. The policy lives there rather than in a ref here so it cannot be lost
  // to a remount — which is exactly how the armed-state desync happened.
  useEffect(() => {
    if (!active) {
      autoArmed.current = false
      return
    }
    if (autoArmed.current) return
    autoArmed.current = true
    void aprsAutoArm()
      .then(() => getAprsHealth())
      .then(setHealth)
      .catch(() => {})
  }, [active])

  // Prefill the beacon lat/lon from the operator's grid (and remember it for distance/bearing), once.
  useEffect(() => {
    if (prefilled.current) return
    prefilled.current = true
    void getSettings()
      .then((s) => {
        setSettingsState(s)
        // The operator's pinned channel, or the one their grid implies — this is what releases
        // the auto-tune effect above.
        setFreq(resolveAprsChannel(s.aprsChannelMhz, myGrid || s.mygrid || ''))
        setComment(s.aprsComment ?? '')
        setPath((s.aprsPath ?? []).join(', '))
        const ll = gridToLatLon(s.mygrid || '')
        if (ll) {
          setLat(ll.lat.toFixed(4))
          setLon(ll.lon.toFixed(4))
          setMe(ll)
        }
      })
      .catch(() => {})
  }, [myGrid])

  // Follow the grid when it CHANGES, not only at startup. The prefill above is once-per-session,
  // so an operator who fixed a wrong grid on the Station tab kept the old derived channel until
  // they restarted — which is the opposite of what "Automatic — from your grid" promises. Only
  // while the channel is unpinned: an explicit pick outranks the grid, always.
  // The LIVE grid first: `myGrid` comes from the app snapshot and updates within a poll of the
  // operator saving one, while `settings` here is the copy fetched when this view mounted and
  // goes stale the moment they fix it on the Station tab — which is exactly the case this
  // re-derive exists to serve.
  const derivedGrid = (myGrid || settings?.mygrid) || ''
  const pinnedChannel = settings?.aprsChannelMhz
  useEffect(() => {
    // Gated on `settings` having ARRIVED, not on the prefill having been kicked off: the ref is
    // set synchronously while `getSettings` is still in flight, so keying off it would re-derive
    // from the grid alone and let the auto-tune latch fire on a guess.
    if (!settings || pinnedChannel != null) return
    setFreq(resolveAprsChannel(null, derivedGrid))
  }, [settings, derivedGrid, pinnedChannel])

  // Poll the heard list + decoder health (and tick the age clock) while the cockpit is visible.
  useEffect(() => {
    if (!active) return
    // The age clock ticks on its own; the five reads are ONE single-flight poll (#335): each
    // takes the engine mutex, so a tick skips while any of the last set is still out.
    const clock = () => setNow(Math.floor(Date.now() / 1000))
    clock()
    const clockId = window.setInterval(clock, 2000)
    const stop = pollSingleFlight('aprs', 2000, (owns) =>
      Promise.allSettled([
        getAprsHeard().then((h) => owns() && setHeard((prev) => (samePackets(prev, h) ? prev : h))),
        getAprsStations().then((v) => owns() && setRoster((prev) => (sameRoster(prev, v) ? prev : v))),
        getAprsHealth().then((h) => owns() && setHealth(h)),
        getAprsIsStatus().then((s) => owns() && setIsStatus(s)),
        // What was queued and DROPPED (TX went off, or the dial left the licence privileges) says
        // so in the status line, once per notice: the engine's own sentence, as a refused send's.
        getAprsTxNotice().then((n) => {
          if (!owns() || n === shownTxNotice.current) return
          shownTxNotice.current = n
          if (n) setStatus(n)
        }),
      ]),
    )
    return () => {
      window.clearInterval(clockId)
      stop()
    }
  }, [active])

  // The chip judges against the rig's ACTUAL dial/mode and the APRS channel the operator has
  // selected — so it can say "you are on the FT8 frequency" instead of guessing from audio.
  /**
   * Write an APRS setting from the board — the internet feed's switches AND, since the RF side
   * became persistent, the channel, symbol, comment and path.
   *
   * ⭐ ONE SOURCE OF TRUTH. The board keeps no copy of anything — it writes the same `Settings`
   * fields the Settings panel reads and writes, through the same `set_settings` command, so the two
   * surfaces cannot disagree. Sends the WHOLE settings object with the change merged in:
   * `set_settings` replaces the struct wholesale, so posting a partial would blank every one of the
   * ~170 fields the board does not know about.
   *
   * The backend reconnects the feed only when the server, filter or callsign actually changed.
   *
   * ⚠️ A NO-OP UNTIL `settings` ARRIVES. Every caller must therefore keep whatever local effect it
   * wanted (a tune, a field update) OUTSIDE this call — a write that silently did not happen must
   * not take the operator's action with it.
   */
  const writeSettings = (patch: Partial<Settings>) => {
    if (!nativeSettings) return
    const next = { ...nativeSettings, ...patch }
    setSettingsState(next) // optimistic, so the control does not lag a round-trip
    setSavingInet(true)
    // ⚠️ **THE PATCH GOES ONTO A FRESHLY-READ STRUCT, NEVER ONTO THIS BOARD'S COPY.**
    //
    // `set_settings` replaces the struct WHOLESALE, and this board is PERMANENTLY MOUNTED
    // (App renders it under a `hidden` host whenever the APRS view is enabled) while its
    // own read is behind a once-only guard. So its copy is as old as the session: every
    // field the operator has changed in Settings since — on any tab — is stale in it, and
    // posting that copy silently reverts all of them. That is not hypothetical; it is how
    // the beta-updates opt-in came back off after the operator turned it on, and it would
    // do the same to the contest station-data block and to ~170 other fields.
    //
    // Reading first costs one round trip on a control nobody spams, and it is the shape
    // `OperateCockpit`'s specialOp write and `SatellitesView`'s Doppler write already use.
    // The board's own optimistic state is untouched by this: it is a display copy, and the
    // re-read below is what makes it authoritative again.
    void getSettings()
      .then((fresh) => setSettings({ ...fresh, ...patch }))
      .then(() => getSettings())
      .then((fresh) => {
        // Re-read rather than trust the optimistic copy: the engine merges live radio state into
        // what it persists, so its version is authoritative.
        setSettingsState(fresh)
        setStatus(null)
      })
      .catch((e) => setStatus(String(e)))
      .finally(() => setSavingInet(false))
  }


  // The selected station's record. One selection, three views of it: the list row, the map marker,
  // and this card — all reading the same store entry, so they cannot disagree.
  const selectedStation = useMemo(
    () => roster.stations.find((st) => st.call === selected) ?? null,
    [roster, selected],
  )

  const decode = useMemo(
    // `wantDialMhz` is optional — undefined while the channel is still being read means "no
    // opinion about the dial yet", which is the honest thing to say before we know it.
    () => aprsDecodeStatus(health, now, radio ?? null, freq ?? undefined),
    [health, now, radio, freq],
  )

  /** Tune to the selected APRS channel, and SAY what happened. A tune the radio cannot take
   * right now (an over in flight) must never look like a button that did nothing — the operator
   * pressed a control whose whole meaning is "move the radio". */
  const tuneToAprs = (mhz: number) => {
    if (!onTune) return
    onTune(mhz)
    setStatus(
      radio?.transmitting
        ? t('aprs.status.tune.deferred', { freq: mhz.toFixed(3) })
        : t('aprs.status.tune.now', { freq: mhz.toFixed(3) }),
    )
  }
  const {
    state: inetState,
    label: inetLabel,
    detail: inetDetail,
  } = useMemo(() => aprsInetStatus(isStatus, now), [isStatus, now])
  // The engine's arm state, as of the last poll. Null health (before the first poll) reads as
  // disarmed, which matches how the engine starts.
  const radioNote = useMemo(() => aprsRadioNote(health), [health])
  const arm = health?.arm ?? 'off'
  const armed = arm !== 'off'

  const toggleArm = () => {
    // A plain start/stop toggle. Clicking it while armed ALWAYS stops — including when the
    // decoder was auto-armed on view entry. It deliberately does NOT "upgrade" an auto-arm to an
    // explicit one: the button reads "● Monitoring", so a click is the operator reaching for
    // stop, and turning that same click into "grant unattended-transmit capability" would be the
    // most dangerous surprise available here. Explicit arm is reached from OFF, which is what the
    // auto-arm tooltip tells the operator.
    //
    // Re-read health after the round trip rather than assuming it worked: an arm the engine
    // refuses must not leave the button claiming to be monitoring.
    void aprsArm(!armed)
      .then((h) => {
        setHeard(h)
        return getAprsHealth()
      })
      .then(setHealth)
      .catch((e) => setStatus(String(e)))
  }

  /** Fill the Path box from a quick-pick (or Use ARISS) and save it as a typed path is saved. */
  const setPathText = (text: string) => {
    setPath(text)
    writeSettings({ aprsPath: pathHops(text) })
  }
  const hops = pathHops(path)
  const pathPick = hops.length === 0 ? 'direct' : PATH_PICKS.includes(hops.join(',')) ? hops.join(',') : ''
  const issWantsAriss = isIssChannel(freq) && !hops.includes(ISS_PATH)

  const sendBeacon = () => {
    // THE RADIO HAS THE MIC (operator ruling, 2026-10-04, "Refuse like the voice keyer"). With
    // Nexus's own Flex client and native audio on, FM takes the radio's own mic while a packet
    // goes out over DAX, so the radio would ignore the packet and the mic would carry the over.
    // Nothing is sent, so nothing keys; the engine refuses the same send, and skips an automatic
    // ack.
    if (radio?.flexRadioHasMic) {
      setStatus(t('aprs.status.radioHasMic'))
      return
    }
    // ⚠️ THIS GOES ON THE AIR, so the parse is the one that matters most in the app.
    // `parseFloat('37,98')` is 37 — it stops at the comma and reports success. On a Greek,
    // German or French Windows (Greek-Windows report, 2026-08) that beaconed a position a
    // hundred kilometres from the operator, with nothing on screen but "Beacon queued".
    // `parseOperatorNumber` takes either separator and refuses anything it cannot read whole,
    // so a typo is a refusal here rather than bad data radiated to everyone listening.
    const la = parseOperatorNumber(lat)
    const lo = parseOperatorNumber(lon)
    if (!Number.isFinite(la) || !Number.isFinite(lo)) {
      setStatus(t('aprs.status.badPosition'))
      return
    }
    setStatus(t('aprs.status.beacon.sending'))
    // Read the persisted identity, not a local copy — the same fields the Settings panel edits.
    // An empty path is a real choice (direct, no digipeaters), so it is never defaulted here.
    void aprsSendBeacon(
      la,
      lo,
      settings?.aprsSymbolTable ?? '/',
      settings?.aprsSymbolCode ?? '>',
      settings?.aprsComment ?? '',
      settings?.aprsPath ?? [],
    )
      .then(() => setStatus(t('aprs.status.beacon.queued')))
      .catch((e) => setStatus(refusalWords(e, lockWords)))
  }

  const sendMessage = () => {
    // The radio has the mic: refused, as a beacon is (above), and what was typed stays.
    if (radio?.flexRadioHasMic) {
      setStatus(t('aprs.status.radioHasMic'))
      return
    }
    const to = msgTo.trim()
    const text = msgText.trim()
    if (!to || !text) {
      setStatus(t('aprs.status.msg.missing'))
      return
    }
    setStatus(t('aprs.status.msg.sending'))
    void aprsSendMessage(to, text)
      .then(() => {
        setStatus(t('aprs.status.msg.queued', { call: to.toUpperCase() }))
        setMsgText('')
      })
      .catch((e) => setStatus(refusalWords(e, lockWords)))
  }

  // The station roster, filtered by the "show internet stations" toggle. Applied ONCE here so the
  // list, the counts and the map can never disagree about which stations exist.
  //
  // No per-station source accumulation any more: the backend store derives each station's source
  // from when each channel last carried it, which is one source of truth instead of two that could
  // drift.
  // The map's age and kind filters join it here for the same reason (features/aprsMap). The clock
  // is a dependency only while an age filter is on, so an unfiltered roster keeps its identity
  // between polls.
  const ageClock = mapPrefs.ageMin > 0 ? now : 0
  // With an age filter on, a tick of the clock that drops nobody hands on the same array, so the map is not painted
  // again for it.
  const lastVisible = useRef<AprsStation[]>([])
  const visibleStations = useMemo(() => {
    const next = filterAprsStations(roster.stations, { showInet, ageMin: mapPrefs.ageMin, type: mapPrefs.type }, ageClock)
    const last = lastVisible.current
    if (next.length !== last.length || next.some((st, i) => st !== last[i])) lastVisible.current = next
    return lastVisible.current
  }, [roster, showInet, mapPrefs.ageMin, mapPrefs.type, ageClock])
  // The map's pick, and whether Street can draw it (ConnectView's rule; see `streetMaps` above).
  const streetPack = streetOffered ? packFor(streetMaps.packs, gridToLatLon(derivedGrid)) : null
  const streetCanDraw = streetOffered && streetMaps.webgl2 && streetPack != null
  const streetKnown = streetMaps.offered === false || (streetOffered && streetMaps.packs !== null)
  const streetWhy =
    mapPrefs.pick !== 'street' || streetCanDraw || !streetKnown
      ? null
      : !streetOffered
        ? t('map.street.standIn.hidden')
        : !streetMaps.webgl2
          ? t('map.street.standIn.noWebgl2')
          : t('map.street.standIn.noPack')
  const shownPick: AprsMapPick = mapPrefs.pick === 'street' && !streetCanDraw ? 'world' : mapPrefs.pick
  // The map offers Street once, zoomed in (MapView), where this computer can draw it, holds no area and is not
  // already downloading one. Asking what is installed reads this computer only.
  const mayOfferStreet =
    streetOffered && streetMaps.webgl2 && streetMaps.packs !== null && !streetPack && streetMaps.download.state !== 'running'
  const openStreetSheet = () => setSheetOpen(true)
  const chooseMap = (choice: AprsMapPick | '3d') => {
    if (choice === '3d') return
    if (choice === 'street') {
      if (!streetOffered || !streetMaps.webgl2) return
      if (!streetPack) {
        setSheetOpen(true)
        return
      }
    }
    setMapPref({ pick: choice })
  }
  const followed = follow != null && visibleStations.some((st) => st.call === follow) ? follow : null

  // How many VISIBLE stations actually carry a position — a station heard only via a message or
  // status packet has none, so "nothing on the map" is a normal state worth naming.
  const positioned = useMemo(
    () => visibleStations.filter((st) => st.lat != null && st.lon != null).length,
    [visibleStations],
  )

  // Messages keep their OWN chronological list from the PACKET log (newest first) — they are
  // events, not stations, and a conversation of several lines from one station must all show.
  const messages = useMemo(
    () => heard.filter((h) => h.kind === 'message').slice().reverse(),
    [heard],
  )

  // The station rows: the backend already collapsed packets into stations and ordered them
  // newest-heard first, so this only decorates them with distance + bearing from the operator.
  // The distance is shown in Settings ▸ Units, as the station card beside the list shows it.
  const units = useUnits()
  const rows = useMemo(
    () =>
      visibleStations.map((st) => {
        const there = st.lat != null && st.lon != null ? { lat: st.lat, lon: st.lon } : null
        return {
          st,
          dist: me && there ? haversineKm(me, there) : null,
          brg: me && there ? bearingDeg(me, there) : null,
        }
      }),
    [visibleStations, me],
  )

  // How many stations the internet contributed that our own receiver has NOT heard — the number
  // the toggle hides, and worth naming so its effect is never a surprise.
  const inetOnly = useMemo(
    () => roster.stations.filter((st) => st.sourceKind === 'inet').length,
    [roster],
  )

  const cardEl = selectedStation ? (
    <AprsStationCard
      station={selectedStation}
      nowSec={now}
      me={me}
      onClose={() => setSelected(null)}
      following={follow === selectedStation.call}
      onFollow={(on) => setFollow(on ? selectedStation.call : null)}
    />
  ) : null
  // THE SCREEN'S PARTS, each built once: the cockpit below stands them where they always stood, and the board frame
  // (`frame`) stands them in its radio line, strip, board and dock. Every handler is the one they always had.
  const npHeadEl = (
    <>
        <h2>{APRS_MODE}</h2>
        <span className="np-count">{rows.length}</span>
        {heard.length !== rows.length && (
          <span className="np-count np-count-filtered">
            {t('aprs.head.packets', { count: heard.length })}
          </span>
        )}
        <span className="np-hint">{t('aprs.head.hint')}</span>
    </>
  )
  const channelEl = (
    <>
        {onTune && (
          <>
            <select
              className="np-chip aprs-freq"
              value={freq ?? ''}
              disabled={freq == null}
              onChange={(e) => {
                // Selecting a frequency retunes the rig immediately (band-picker behavior) — no
                // separate Tune click needed. Switches to the 2 m radio + FM simplex via onTune.
                // The SELECTION always sticks (it drives the health chip's "which channel do you
                // mean", and every APRS channel is 2 m — so on an HF-only radio a pick must still
                // register); only the RETUNE is gated on the radio being able to get there.
                const f = Number(e.target.value)
                setFreq(f)
                if (radioCoversMhz(radio?.rxRangesMhz, f) !== false) tuneToAprs(f)
                // …and PIN it, so the pick survives a restart instead of being re-derived. A
                // no-op while `settings` is still loading — hence the tune above staying outside
                // it, so the pick still moves the radio even on the round trip that cannot save.
                writeSettings({ aprsChannelMhz: f })
              }}
              title={freq === ISS ? t('aprs.channel.title.iss') : freq === ISS_UHF ? t('aprs.channel.title.issUhf') : t('aprs.channel.title')}
            >
              {APRS_FREQS.map(([f, region]) => (
                <option key={f} value={f}>
                  {f.toFixed(3)} · {isIssChannel(f) ? t('aprs.channel.iss') : region}
                </option>
              ))}
            </select>
            {/* No "move the radio" control at a frequency the radio cannot reach — a button whose
                only possible outcome is a refusal is worse than no button. The health chip beside
                it carries the explanation. */}
            <button
              type="button"
              className="np-chip"
              // Also dead while the channel is still being read — there is nothing to re-tune TO.
              disabled={!canReachAprs || freq == null}
              onClick={() => freq != null && tuneToAprs(freq)}
              title={
                freq == null
                  ? t('aprs.retune.title.loading')
                  : canReachAprs
                    ? t('aprs.retune.title')
                    : freq === ISS_UHF ? t('aprs.retune.title.noCoverage.uhf', { freq: freq.toFixed(3) }) : t('aprs.retune.title.noCoverage', { freq: freq.toFixed(3) })
              }
            >
              {t('aprs.retune.label')}
            </button>
          </>
        )}
    </>
  )
  const dialEl = (
    <>
        {radio && (
          <span
            className="aprs-dial"
            title={t('aprs.dial.title')}
          >
            {radio.dialMhz.toFixed(3)} {MHZ_UNIT} · {radio.band} · {radio.sideband || '—'}
          </span>
        )}
    </>
  )
  const monitorEl = (
    <>
        {/* Three states, because "decoding" and "may transmit an ack by itself" are different
            things and the operator has to be able to tell them apart. Auto-armed must never look
            ack-capable — see aprs_auto_ack's gate. */}
        <button
          type="button"
          className={`np-chip${armed ? ' active' : ''}`}
          aria-pressed={armed}
          onClick={toggleArm}
          title={
            arm === 'explicit'
              ? t('aprs.monitor.title.explicit')
              : arm === 'auto'
                ? t('aprs.monitor.title.auto')
                : t('aprs.monitor.title.off')
          }
        >
          {arm === 'auto'
            ? t('aprs.monitor.label.auto')
            : arm === 'explicit'
              ? t('aprs.monitor.label.explicit')
              : t('aprs.monitor.label.off')}
        </button>
    </>
  )
  const healthEl = (
    <>
        {/* Decode health, carrying the live input level. An empty APRS screen used to be one
            answer to several different questions — dead capture, squelched channel, unreadable
            signal, quiet band. Only ONE of those is a fault, and the first cut of this chip
            called the most common of them (a closed squelch) a broken audio device. */}
        <span
          className={`aprs-health aprs-health-${decode.state}`}
          role="status"
          title={decode.detail}
        >
          {decode.label}
        </span>
    </>
  )
  const radioNoteEl = (
    <>
        {/* One-click resolution for the one state that has one. The chip names who owns the
            dial; this button takes it back. */}
        {radioNote && (
          <span className="aprs-radio" role="status" title={radioNote.detail}>
            {radioNote.label}
          </span>
        )}
    </>
  )
  const tuneFixEl = (
    <>
        {/* `wrongfreq` cannot arise while `freq` is null — the status takes no view of the dial
            without a channel to compare it to — but say so structurally rather than by inference. */}
        {decode.state === 'wrongfreq' && onTune && freq != null && (
          <button
            type="button"
            className="np-chip aprs-health-fix"
            onClick={() => tuneToAprs(freq)}
            title={t('aprs.tuneFix.title', { freq: freq.toFixed(3) })}
          >
            {t('aprs.tuneFix.label', { freq: freq.toFixed(3) })}
          </button>
        )}
    </>
  )
  const inetEl = (
    <>
        {/* The OTHER inlet's health. Deliberately a second chip, not a merged one: the RF chain
            and the internet feed fail independently, and seeing a green internet chip beside a
            silent RF chip is the whole diagnostic — it proves the fault is in the radio path. */}
        {/* ⭐ The internet chip is also the internet CONTROL. The chip's own guidance says "widen
            the radius or add watched calls" when the feed is quiet, so the controls that act on
            that advice have to be reachable from where the advice is given — one click, not a trip
            to Settings. Grouped in a panel rather than inline because this cockpit already carries
            a frequency picker, Re-tune, TX, Monitor, a decode chip and this one; three more inline
            controls would be clutter. The panel is the app's dialog (ui/Dialog), portaled out of the
            page: the chip stands in the radio line, whose row clips what runs past it, so a panel
            drawn under the chip inside the row was cut away to nothing. Esc halts (useEscStop, on the
            window, first) and closes it; a press outside closes it. */}
        <button
          type="button"
          className={`aprs-inet aprs-inet-${inetState}${inetOpen ? ' open' : ''}`}
          aria-expanded={inetOpen}
          aria-haspopup="dialog"
          onClick={() => setInetOpen(!inetOpen)}
          title={t('aprs.inet.chip.title', { detail: inetDetail })}
        >
          {inetLabel}
        </button>
        <Dialog
          open={inetOpen}
          onOpenChange={setInetOpen}
          title={t('aprs.inet.panel.aria')}
          className="aprs-inet-panel"
          onCloseAutoFocus={returnInetFocus}
        >
          <p className="aprs-inet-detail">{inetDetail}</p>

          <label className="aprs-inet-row">
            <span>{t('aprs.inet.enabled.label')}</span>
            <button
              type="button"
              role="switch"
              aria-checked={!!settings?.aprsIsEnabled}
              className={`toggle${settings?.aprsIsEnabled ? ' on' : ''}`}
              disabled={!settings || savingInet}
              onClick={() => writeSettings({ aprsIsEnabled: !settings?.aprsIsEnabled })}
            >
              <span className="toggle-knob" />
            </button>
          </label>

          <label className="aprs-inet-row">
            <span>{t('aprs.inet.radius.label')}</span>
            <input
              type="number"
              min={0}
              max={5000}
              className="settings-input"
              value={settings?.aprsIsRadiusKm ?? 150}
              disabled={!settings || savingInet}
              onChange={(e) => writeSettings({ aprsIsRadiusKm: Number(e.target.value) })}
            />
          </label>

          <label className="aprs-inet-row aprs-inet-row-wide">
            <span>{t('aprs.inet.watch.label')}</span>
            <input
              type="text"
              className="settings-input"
              spellCheck={false}
              defaultValue={(settings?.aprsIsWatchCalls ?? []).join(', ')}
              disabled={!settings || savingInet}
              // On blur, not per keystroke: each write reconnects the feed, so committing
              // mid-callsign would drop the session on every character typed.
              onBlur={(e) =>
                writeSettings({
                  aprsIsWatchCalls: e.target.value
                    .split(',')
                    .map((c) => c.trim().toUpperCase())
                    .filter(Boolean),
                })
              }
            />
          </label>

          <p className="aprs-inet-note">
            {t('aprs.inet.note')}{' '}
            {onOpenSettings && (
              <button
                type="button"
                className="settings-linkbtn"
                // Closed first: the dialog is portaled out of this screen, so it would stay over Settings.
                onClick={() => {
                  setInetOpen(false)
                  onOpenSettings('aprs')
                }}
              >
                {t('aprs.inet.note.open')}
              </button>
            )}
          </p>
        </Dialog>
    </>
  )
  const showInetEl = (
    <>
        {/* Hide everything our own antenna has not heard. The count is named so the effect of
            the click is never a surprise. */}
        {inetOnly > 0 && (
          <button
            type="button"
            className={`np-chip${showInet ? ' on' : ''}`}
            aria-pressed={showInet}
            onClick={() => setShowInet(!showInet)}
            title={
              showInet
                ? t('aprs.showInet.title.hide', { count: inetOnly })
                : t('aprs.showInet.title.show', { count: inetOnly })
            }
          >
            {showInet
              ? t('aprs.showInet.label.shown', { count: inetOnly })
              : t('aprs.showInet.label.hidden', { count: inetOnly })}
          </button>
        )}
    </>
  )
  const beaconTitleEl = (
    <>
        <span className="aprs-beacon-title">{t('aprs.beacon.title')}</span>
    </>
  )
  const latLonEl = (
    <>
        <label>
          {t('aprs.beacon.lat.label')}
          <input value={lat} onChange={(e) => setLat(e.target.value)} inputMode="decimal" size={9} />
        </label>
        <label>
          {t('aprs.beacon.lon.label')}
          <input value={lon} onChange={(e) => setLon(e.target.value)} inputMode="decimal" size={9} />
        </label>
    </>
  )
  const gridNoteEl = (
    <>
        {/* #330: Lat and Lon look as if they move the map, and they do not; the map centres on the
            station grid, which lives in Settings. Say so, and link there when Settings can open. */}
        <p className="aprs-beacon-note">
          <T
            k="aprs.beacon.gridNote"
            tags={{
              link: onOpenSettings ? (
                <button type="button" className="settings-linkbtn" onClick={() => onOpenSettings('operator-radio')} />
              ) : (
                <strong />
              ),
            }}
          />
        </p>
    </>
  )
  const identityEl = (
    <>
        {/* Symbol / Comment / Path are the operator's PERSISTED beacon identity (Settings ▸
            Digital ▸ APRS ▸ Over the air) rather than session state, so they survive a restart.
            The symbol writes on change; the two text fields write on BLUR — every write is a
            whole-settings round trip plus a disk save, so per-keystroke would thrash. */}
        <label>
          {t('aprs.beacon.symbol.label')}
          <select
            value={`${settings?.aprsSymbolTable ?? '/'}${settings?.aprsSymbolCode ?? '>'}`}
            onChange={(e) =>
              writeSettings({
                aprsSymbolTable: e.target.value[0],
                aprsSymbolCode: e.target.value[1],
              })
            }
          >
            {BEACON_SYMBOLS.map(([table, code, name]) => (
              <option key={`${table}${code}`} value={`${table}${code}`}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="aprs-beacon-comment">
          {t('aprs.beacon.comment.label')}
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onBlur={() => writeSettings({ aprsComment: comment })}
            maxLength={43}
          />
        </label>
        <label>
          {t('aprs.beacon.path.label')}
          <input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            onBlur={() => writeSettings({ aprsPath: pathHops(path) })}
            size={14}
          />
        </label>
        <select
          aria-label={t('aprs.beacon.path.pick.label')}
          title={t('aprs.beacon.path.pick.label')}
          value={pathPick}
          onChange={(e) => setPathText(e.target.value === 'direct' ? '' : e.target.value.split(',').join(', '))}
        >
          <option value="" disabled>
            {t('aprs.beacon.path.pick.own')}
          </option>
          <option value="direct">{t('aprs.beacon.path.pick.direct')}</option>
          {PATH_PICKS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
    </>
  )
  const issHintEl = (
    <>
        {/* The ISS digipeater answers to the ARISS path. Offered, never applied by itself: the
            path is the operator's. */}
        {issWantsAriss && (
          <p className="aprs-beacon-note">
            {t('aprs.iss.hint', { path: ISS_PATH })}{' '}
            <button type="button" className="settings-linkbtn" onClick={() => setPathText(ISS_PATH)}>
              {t('aprs.iss.useAriss', { path: ISS_PATH })}
            </button>
          </p>
        )}
    </>
  )
  const dopplerEl = (
    <>
        {/* The ISS channel's Doppler correction: its switch (on by default) and what it is doing.
            The engine owns the behaviour; this only saves the switch and says the state. */}
        {freq === ISS && (
          <>
            <label title={t('aprs.iss.doppler.title', { freq: ISS.toFixed(3) })}>
              <input
                type="checkbox"
                checked={settings?.aprsIssDoppler ?? true}
                disabled={!settings}
                onChange={(e) => writeSettings({ aprsIssDoppler: e.target.checked })}
              />
              {t('aprs.iss.doppler.label')}
            </label>
            {issDopplerLine(health?.issDoppler) && (
              <p className="aprs-beacon-note aprs-iss-doppler">
                {issDopplerLine(health?.issDoppler)}
              </p>
            )}
          </>
        )}
    </>
  )
  const beaconSendEl = (
    <>
        <button type="button" className="np-chip aprs-beacon-send" onClick={sendBeacon}>
          {t('aprs.beacon.send')}
        </button>
    </>
  )
  const statusEl = (
    <>
        {status && <span className="aprs-status">{status}</span>}
    </>
  )
  const msgTitleEl = (
    <>
        <span className="aprs-beacon-title">{t('aprs.msg.title')}</span>
    </>
  )
  const msgToEl = (
    <>
        <label>
          {t('aprs.msg.to.label')}
          <input
            value={msgTo}
            onChange={(e) => setMsgTo(e.target.value)}
            placeholder={t('aprs.msg.to.placeholder')}
            size={9}
          />
        </label>
    </>
  )
  const msgTextEl = (
    <>
        <label className="aprs-beacon-comment">
          {t('aprs.msg.text.label')}
          <input
            value={msgText}
            onChange={(e) => setMsgText(e.target.value)}
            maxLength={67}
            placeholder={t('aprs.msg.text.placeholder')}
            onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
          />
        </label>
    </>
  )
  const msgCountEl = (
    <>
        <span className="aprs-msg-count">{msgText.length}/67</span>
    </>
  )
  const msgSendEl = (
    <>
        <button type="button" className="np-chip aprs-beacon-send" onClick={sendMessage}>
          {t('aprs.msg.send')}
        </button>
    </>
  )
  const beaconEl = (
    <>
      <div className="aprs-beacon">
        {beaconTitleEl}
        {latLonEl}
        {gridNoteEl}
        {identityEl}
        {issHintEl}
        {dopplerEl}
        {beaconSendEl}
        {statusEl}
      </div>
    </>
  )
  const messageEl = (
    <>
      <div className="aprs-beacon aprs-message-compose">
        {msgTitleEl}
        {msgToEl}
        {msgTextEl}
        {msgCountEl}
        {msgSendEl}
      </div>
    </>
  )
  const messagesEl = (
    <>
      {messages.length > 0 && (
        <div className="aprs-messages">
          <span className="aprs-beacon-title">{t('aprs.messages.title')}</span>
          <ul className="aprs-msg-list">
            {messages.map((m, i) => (
              <li key={`${m.source}-${m.msgId ?? i}-${m.atUnix}`} className="aprs-msg-row">
                <span className="aprs-age">{ageLabel(m.atUnix, now)}</span>
                <span className="aprs-from">{m.source}</span>
                <span className="aprs-msg-arrow">→</span>
                <span className="aprs-msg-to">{m.addressee ?? '?'}</span>
                {m.msgId && <span className="aprs-msg-id">#{m.msgId}</span>}
                <span className="aprs-msg-text">
                  {m.text.replace(/^→[^:]*:\s*/, '')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
  const stationsEl = (
    <>
      {rows.length === 0 ? (
        <div className="np-empty">{decode.detail}</div>
      ) : (
        <table className="aprs-table">
          <thead>
            <tr>
              <th>{t('aprs.table.age')}</th>
              <th aria-label={t('aprs.table.symbol')} />
              <th>{t('aprs.table.from')}</th>
              <th>{t('aprs.table.via')}</th>
              <th>{t('aprs.table.type')}</th>
              <th>{t('aprs.table.position')}</th>
              <th>{t('aprs.table.dist')}</th>
              <th>{t('aprs.table.info')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ st, dist, brg }) => (
              // Selecting here selects on the map and vice versa — one selection,
              // two views of it. Clicking the same row again clears it, or brings its card back from behind a tab.
              <tr
                key={st.call}
                className={selected === st.call ? 'sel' : undefined}
                // A station going quiet fades in the list exactly as it does on the map, from the
                // same thresholds the backend sent, so the two readings cannot disagree.
                style={{
                  opacity: ageFade(st.lastHeardUnix, now, roster.fadeAfterMin, roster.ttlMin),
                }}
                onClick={() => (selected === st.call && !tabInBack(cardRef.current) ? setSelected(null) : pickStation(st.call))}
                title={
                  st.lat != null && st.lon != null
                    ? t('aprs.row.title.highlight', { call: st.call })
                    : t('aprs.row.title.noPosition', { call: st.call })
                }
              >
                <td className="aprs-age">{ageLabel(st.lastHeardUnix, now)}</td>
                <td className="aprs-sym-cell">
                  <AprsSymbolIcon table={st.symbolTable} code={st.symbolCode} />
                </td>
                <td className="aprs-from">{st.call}</td>
                <td
                  className={`aprs-src aprs-src-${st.sourceKind}`}
                  title={relayOf(st.rfLast) ? relayWords(relayOf(st.rfLast)!) : SOURCE_TITLE[st.sourceKind]}
                >
                  {SOURCE_LABEL[st.sourceKind]}
                </td>
                <td className={`aprs-kind aprs-kind-${st.kind}`}>{st.kind}</td>
                <td className="aprs-pos">
                  {st.lat != null && st.lon != null
                    ? `${st.lat.toFixed(4)}, ${st.lon.toFixed(4)}${
                        st.speedKnots ? ` · ${st.speedKnots}kt ${st.courseDeg}°` : ''
                      }`
                    : '—'}
                </td>
                <td className="aprs-dist">
                  {dist != null
                    ? `${fmtDistanceKm(dist, units)} ${brg != null ? compass(brg) : ''}`
                    : ''}
                </td>
                <td className="aprs-info">{st.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
  const mapViewEl = (
    <>
          <MapView
            embedded={{ aprs: true }}
            aprs={visibleStations}
            aprsRoster={roster.stations}
            aprsFadeAfterMin={roster.fadeAfterMin}
            aprsTtlMin={roster.ttlMin}
            selectedAprs={selected}
            onSelectAprs={pickStation}
            aprsTracks={mapPrefs.tracks}
            aprsTrailMin={mapPrefs.ageMin}
            aprsLabels={mapPrefs.labels}
            aprsFollow={followed}
            onAprsCentre={() => setFollow(null)}
            aprsStreetOffer={mayOfferStreet ? openStreetSheet : null}
            projection={shownPick}
            streetPack={shownPick === 'street' ? (streetPack ?? undefined) : undefined}
            centreRef={mapCentreRef}
            myGrid={derivedGrid}
            myCall={myCall}
            theme={theme}
            stations={noStations}
            prop={null}
            selectedCall={null}
            onSelectCall={noSelectCall}
            needByCall={noNeeds}
            aprsToolbar={
              <>
                {/* The same picker as Connect's, without 3D (the WebGL globe has no APRS layer). */}
                <MapPicker
                  choices={streetOffered ? [...FLAT_MAP_CHOICES, 'street'] : FLAT_MAP_CHOICES}
                  value={shownPick}
                  onPick={chooseMap}
                  street={
                    streetOffered
                      ? {
                          installed: streetPack != null,
                          percent: streetMaps.download.state === 'running' ? streetMaps.download.percent : null,
                          unavailable: streetMaps.webgl2 ? null : t('map.street.noWebgl2'),
                        }
                      : undefined
                  }
                />
                {streetWhy && (
                  <span className="connect-map-note" role="status">
                    {streetWhy}
                  </span>
                )}
                <select
                  className="np-chip aprs-map-age"
                  value={mapPrefs.ageMin}
                  onChange={(e) => setMapPref({ ageMin: Number(e.target.value) as AprsAgeMin })}
                  title={t('aprs.map.age.title')}
                  aria-label={t('aprs.map.age.title')}
                >
                  {APRS_AGE_CHOICES.map((m) => (
                    <option key={m} value={m}>
                      {ageChoiceLabel(m)}
                    </option>
                  ))}
                </select>
                <select
                  className="np-chip aprs-map-type"
                  value={mapPrefs.type}
                  onChange={(e) => setMapPref({ type: e.target.value as AprsTypeFilter })}
                  title={t('aprs.map.type.title')}
                  aria-label={t('aprs.map.type.title')}
                >
                  {APRS_TYPE_CHOICES.map((k) => (
                    <option key={k} value={k}>
                      {typeLabel(k)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={`np-chip${mapPrefs.tracks ? ' active' : ''}`}
                  aria-pressed={mapPrefs.tracks}
                  onClick={() => setMapPref({ tracks: !mapPrefs.tracks })}
                  title={t('aprs.map.tracks.title')}
                >
                  {t('aprs.map.tracks.label')}
                </button>
                <button
                  type="button"
                  className={`np-chip${mapPrefs.labels ? ' active' : ''}`}
                  aria-pressed={mapPrefs.labels}
                  onClick={() => setMapPref({ labels: !mapPrefs.labels })}
                  title={t('aprs.map.labels.title')}
                >
                  {t('aprs.map.labels.label')}
                </button>
                {followed && (
                  <button
                    type="button"
                    className="np-chip active aprs-map-follow"
                    aria-pressed={true}
                    onClick={() => setFollow(null)}
                    title={t('aprs.map.follow.title')}
                  >
                    {t('aprs.map.follow.label', { call: followed })}
                  </button>
                )}
                {/* Which side the map stands on (layout L7): in the map's own toolbar, which wraps,
                    rather than the header, where one more chip takes a line from the body. */}
                <button
                  type="button"
                  className={`np-chip aprs-map-side${mapLeft ? ' active' : ''}`}
                  aria-pressed={mapLeft}
                  onClick={toggleMapSide}
                  title={t('aprs.mapLeft.title')}
                >
                  {t('aprs.mapLeft.label')}
                </button>
              </>
            }
            aprsOverlay={
              <>
                {positioned === 0 && (
                  <div className="aprs-map-empty">
                    {decode.state === 'decoding' ? t('aprs.map.noPositions') : decode.detail}
                  </div>
                )}
                {/* Selecting a station — from the map OR the list — opens its detail card over the map.
                    Both routes set the same `selected`, so the card serves both without a second path. */}
                {/* In the board frame the card is a widget of its own (`aprsStationCard`), so the map draws it only where
                    the board holds no card (UnlessOnBoard; outside a frame no board holds one). */}
                {cardEl && <UnlessOnBoard widget="aprsStationCard">{cardEl}</UnlessOnBoard>}
              </>
            }
          />
    </>
  )
  const streetSheetEl = (
    <>
          {streetOffered && (
            <StreetDownloadSheet
              open={sheetOpen}
              onClose={() => setSheetOpen(false)}
              myGrid={derivedGrid}
              mapCentre={sheetOpen ? mapCentreRef.current : null}
              onInstalled={() => {
                // A download asked for from the picker shows the map it brought, as Connect's does.
                setSheetOpen(false)
                setMapPref({ pick: 'street' })
              }}
            />
          )}
    </>
  )

  // ── APRS IN ITS BOARD FRAME (`frame`: the main window's APRS screen) ─────────────────────────────────────────────
  // What moved, and only moved: the header's chips to the radio line (the channel and Re-tune; the dial; Monitor, the
  // decode health and whose dial it is; the internet chip with its panel and the show-internet switch at its right
  // end); "Wrong frequency"'s Tune-to button to the strip's NOTE; the beacon and the message to the dock's two lines
  // (AprsDock); the messages, the stations, the map and the station card to the board. The strip is the frame's
  // (DigitalStrip): TX On/Off, Tune and ATU (drawn disabled where the radio has no tuner, so Stop TX stands where it
  // does on every screen), Stop TX. The rail's width divider is gone with the rail, as the operator ruled, until the
  // board editor; the map's side switch picks which side of the board the map stands on. Every handler is unchanged.
  if (frame) {
    const symbolName = BEACON_SYMBOLS.find(([table, code]) => table === (settings?.aprsSymbolTable ?? '/') && code === (settings?.aprsSymbolCode ?? '>'))?.[2] ?? ''
    const panes: DigitalFramePanes = {
      radioLine: (
        <DigitalLine
          screen="aprs"
          band={onTune ? <div className="aprs-line-channel">{channelEl}</div> : undefined}
          mode={<span className="cw-mode-badge">{APRS_MODE}</span>}
          dial={dialEl}
          fields={
            <div className="aprs-line-fields">
              {monitorEl}
              {healthEl}
              {radioNoteEl}
            </div>
          }
          tools={
            <div className="aprs-line-tools">
              {inetEl}
              {showInetEl}
            </div>
          }
        />
      ),
      aprsMap: (
        <CockpitPaneFrame title={t('aprs.pane.map.title')} paneId="aprsMap">
          <div className="aprs-map aprs-map-pane">
            {mapViewEl}
            {streetSheetEl}
          </div>
        </CockpitPaneFrame>
      ),
      aprsStations: (
        <CockpitPaneFrame title={t('aprs.pane.stations.title')} paneId="aprsStations">
          <div className="aprs-stations-pane">{stationsEl}</div>
        </CockpitPaneFrame>
      ),
      aprsMessages: (
        <CockpitPaneFrame title={t('aprs.messages.title')} paneId="aprsMessages">
          <div className="aprs-messages-pane">{messages.length > 0 ? messagesEl : <div className="np-empty">{t('aprs.pane.messages.empty')}</div>}</div>
        </CockpitPaneFrame>
      ),
      aprsStationCard: (
        <CockpitPaneFrame title={t('aprs.pane.card.title')} paneId="aprsStationCard">
          <div className="aprs-card-pane" ref={cardRef}>{cardEl ?? <div className="np-empty">{t('aprs.pane.card.empty')}</div>}</div>
        </CockpitPaneFrame>
      ),
    }
    const hidden = new Set(frame.hide ?? [])
    const board = digitalBoard.own ?? digitalBoardShown(mapLeft ? APRS_BOARD : APRS_BOARD_MAP_RIGHT, (w) => !hidden.has(w))
    return (
      <DigitalFrameProvider panes={panes}>
        {/* The board control, in the shell's tools row while APRS is the screen on screen. It switches boards; it holds
            no transmit control. */}
        <DigitalBoardTools active={active} control={digitalBoard.control(board)} />
        <BoardFrame
          frame="aprs"
          board={board}
          factory={digitalBoard.own == null}
          catalog={WIDGET_CATALOG}
          renderWidget={(ctx) => renderDigitalWidget(ctx, 'aprs')}
          tabLabel={digitalTabLabel}
          strip={
            <DigitalStrip
              screen="aprs"
              active={active}
              radio={frame.radio}
              onSetTxEnabled={frame.onSetTxEnabled}
              onTune={frame.onTune}
              onAtuTune={frame.onAtuTune}
              onAtuBypass={frame.onAtuBypass}
              onStopTx={frame.onStopTx}
              alarm={frame.alarm}
              // The strip's note says what would send a packet wrong: the wrong frequency, with its Tune-to; or, on the
              // ISS channel with a path the ISS ignores, the ARISS hint and its button (the hint's paragraph stands
              // behind Edit ▴, where a beacon could go out on a WIDE path with no warning in sight).
              note={
                decode.state === 'wrongfreq' && onTune && freq != null ? (
                  tuneFixEl
                ) : issWantsAriss ? (
                  <span className="aprs-iss-note" role="status" title={t('aprs.iss.hint', { path: ISS_PATH })}>
                    <button type="button" className="np-chip" onClick={() => setPathText(ISS_PATH)}>
                      {t('aprs.iss.useAriss', { path: ISS_PATH })}
                    </button>{' '}
                    {t('aprs.iss.hint', { path: ISS_PATH })}
                  </span>
                ) : undefined
              }
            />
          }
          dock={
            <AprsDock
              message={
                <>
                  {msgTitleEl}
                  {msgToEl}
                  {msgTextEl}
                  {msgCountEl}
                </>
              }
              messageSend={msgSendEl}
              beaconTitle={beaconTitleEl}
              beaconFields={
                <>
                  {latLonEl}
                  {identityEl}
                  {dopplerEl}
                </>
              }
              // What goes on the air, where the fields are folded: the position, the symbol, the comment and the path
              // (the path as typed; what is sent is the saved one, settings' aprsPath, written on the field's blur).
              beaconSummary={[`${lat || '—'}, ${lon || '—'}`, symbolName, comment.trim(), path.trim() || '—'].filter(Boolean).join(' · ')}
              beaconNotes={
                <>
                  {gridNoteEl}
                  {issHintEl}
                </>
              }
              beaconSend={
                <>
                  {beaconSendEl}
                  {statusEl}
                </>
              }
            />
          }
        />
      </DigitalFrameProvider>
    )
  }

  return (
    <main className="layout single needed-panel aprs-cockpit">
      <div className="np-head">
        {npHeadEl}
        {channelEl}
        {dialEl}
        {monitorEl}
        {healthEl}
        {radioNoteEl}
        {tuneFixEl}
        {inetEl}
        {showInetEl}
      </div>

      {txStrip}

      {/* ⭐ APRS IS A GEOGRAPHIC MODE AND HAD NO MAP. Everything lived in one
          vertical stack, so on any real window the controls bunched into the
          top-left and the rest of the section was empty — operator, 2026-07-29:
          "all information is in a small area in the top left, and you still have
          three-quarters of a black box of items."
          The controls and lists become a left rail; the map takes the space they
          were not using. Positions were already in the packets (AprsHeard carries
          lat/lon, course and speed) — nothing new is decoded for this. */}
      <div
        className="aprs-body"
        ref={bodyRef}
        data-map={mapLeft ? 'left' : undefined}
        style={railPx == null ? undefined : ({ '--aprs-rail-w': aprsRailValue(railPx) } as React.CSSProperties)}
      >
        <div className="aprs-rail" ref={railRef}>
      {beaconEl}

      {messageEl}

      {messagesEl}

      {stationsEl}
        </div>
        <div className="aprs-map">
          {mapViewEl}
          {streetSheetEl}
        </div>
        <AprsRailSeam
          body={bodyRef}
          rail={railRef}
          stored={railPx}
          mapLeft={mapLeft}
          onCommit={commitRail}
          label={t('aprs.rail.width.label')}
        />
      </div>
    </main>
  )
}
