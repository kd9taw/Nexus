// THE FT FAMILY, SELF-FED (features/selfFed/sliceStore's pattern): what FT's panes read of App's data,
// one slice per kind of reader, so a pane drawn as a board widget (features/widgets/cockpitWidgets) reads
// its data here instead of taking it as a prop from the FT cockpit. App stages them all in one call,
// where it has built the values (`stageFtSlices(ftSlicesFrom(…))`).
//
// THE SLICES, AND WHO READS EACH
//   · `decodes` — the two decode windows (Band Activity, Rx Frequency) and the waterfall's call labels:
//     this period's decodes and the late period a band change caught, the highlight list, and what the
//     windows stamp and filter them with (slot, Rx offset, band, tier, period, clock offset, the
//     HARQ count, the two Clear ticks, the station's grid).
//   · `roster` — the call roster and the Stations list: the heard stations and what their rows are
//     read against (slot, band, tier, grid, the call being worked).
//   · `qso` — the QSO in progress (the sequencer's status), or null.
//   · `radio` — the radio status: the waterfall's markers and passband, the TX meters, and the radio
//     line to come. Its per-poll meter fields wake no hidden reader (keepAliveProps `LIVE_FIELDS`).
//   · `needs` — the need tags and alerts per call and the operator's alert band scopes (the roster's
//     NEED column, the decode windows' need marks).
//   · `waterfall` — what the waterfall is drawn against beyond the radio: the tier, the marker width,
//     the theme. Its FRAMES are not a slice: the waterfall fetches its own rows (api `getSpectrumRow`)
//     wherever it stands, so nothing of them passes through App.
//   · `line` — what the radio line draws its band and dial against beyond the radio: the band plan, the
//     companion's listen address (the source group's tooltip), the wheel's sensitivity.
//   · `log` — what the callsign card, the stats and the recent contacts read beside the roster and the
//     radio: the log tick, the contest (its log and its switch), worked-before's mode match, the hunt
//     and the activation.
//   · `heardYou` — the calls a receiver reported hearing the operator from, on the dial's band, in the last
//     `HEARD_YOU_SECS` (the propagation poll's spots marked `heardMe`): the Guided board's ● mark. Staged on
//     its own (`stageFtHeardYou`), since App builds it from the propagation snapshot, not the radio's.
// Each slice is a small object built from the snapshot: a new object per App render is not a change
// (the commit compares by value), so a hidden reader wakes only when its own slice changed.
//
// ⛔ NO HANDLER RIDES THESE SLICES. Working a station (a double-click: call_station_ctx, which enables
// TX and keys the period) keys a transmitter, so by the pattern's rule 6 it can never be a slice; the
// handlers FT's widgets need reach them from the operating frame they stand in, never from here.
//
// Nothing reads these yet: the FT cockpit keeps reading its props, unchanged.
import type { NeedBandScopes } from '../needs'
import type { AppSnapshot, BandChannel, PropagationSnapshot, DecodeRow, LateDecodes, NeedAlert, NeedTag, QsoStatus, RadioStatus, Station, Tier } from '../../types'
import { sliceStore } from './sliceStore'

export interface FtDecodeFeed {
  decodes: DecodeRow[]
  /** The period's earlier decode passes, for the calls over the waterfall (`AppSnapshot.earlierDecodes`). */
  earlierDecodes?: DecodeRow[]
  lateDecodes?: LateDecodes
  highlights?: AppSnapshot['highlights']
  slot: number
  rxOffsetHz: number
  band: string
  tier: Tier
  periodSecs: AppSnapshot['link']['periodSecs']
  clockOffsetMs: RadioStatus['clockOffsetMs']
  harqRescues: number
  clearTick: number
  rxFreqClearTick: number
  myGrid: string
  /** The operator's callsign: Band Activity's "CQ DX from my country" (#618) resolves it. */
  myCall: string
}

export interface FtRosterFeed {
  stations: Station[]
  slot: number
  band: string
  tier: Tier
  myGrid: string
  /** The operator's callsign: the Call Roster never hides the country of a station calling it. */
  myCall: string
  /** The call the QSO in progress is with, or null. */
  workingCall: string | null
}

export interface FtNeeds {
  needByCall: Map<string, NeedTag>
  needAlertsByCall?: Map<string, NeedAlert[]>
  needScopes?: NeedBandScopes
}

export interface FtWaterfallFeed {
  tier: Tier
  markerWidthHz?: number | null
  theme: string
}

export interface FtLogFeed {
  /** Moves on every change to the log. */
  logTick?: number
  fieldDay: AppSnapshot['fieldDay']
  /** Is the contest switch on (Settings)? The card's contest dupe is scoped to it. */
  fdActive: boolean
  b4MatchMode?: AppSnapshot['b4MatchMode']
  newModeByClass?: AppSnapshot['newModeByClass']
  hunt?: AppSnapshot['hunt']
  activation?: AppSnapshot['activation']
}

export interface FtLineFeed {
  bandPlan: BandChannel[]
  companionAddr?: string
  wheelSensitivity: number
}

export interface FtSlices {
  decodes: FtDecodeFeed
  roster: FtRosterFeed
  qso: QsoStatus | null
  radio: RadioStatus
  needs: FtNeeds
  waterfall: FtWaterfallFeed
  log: FtLogFeed
  line: FtLineFeed
}

/** The FT slices from what App holds: the snapshot, the tier on the air, the needs it built, and the
 *  waterfall's drawing inputs. Pure: every field is read, none is computed anew. */
export function ftSlicesFrom(
  snap: AppSnapshot,
  tier: Tier,
  needs: FtNeeds,
  waterfall: { markerWidthHz?: number | null; theme: string },
  fdActive: boolean,
  line: FtLineFeed = { bandPlan: [], wheelSensitivity: 1 },
): FtSlices {
  const r = snap.radio
  return {
    decodes: {
      decodes: snap.recentDecodes,
      ...(snap.earlierDecodes ? { earlierDecodes: snap.earlierDecodes } : {}),
      ...(snap.lateDecodes ? { lateDecodes: snap.lateDecodes } : {}),
      ...(snap.highlights ? { highlights: snap.highlights } : {}),
      slot: r.slot,
      rxOffsetHz: r.rxOffsetHz,
      band: r.band,
      tier,
      periodSecs: snap.link.periodSecs,
      clockOffsetMs: r.clockOffsetMs,
      harqRescues: snap.harqRescues,
      clearTick: snap.clearTick ?? 0,
      rxFreqClearTick: snap.rxFreqClearTick ?? 0,
      myGrid: snap.mygrid,
      myCall: snap.mycall,
    },
    roster: {
      stations: snap.stations,
      slot: r.slot,
      band: r.band,
      tier,
      myGrid: snap.mygrid,
      myCall: snap.mycall,
      workingCall: snap.qso?.dxcall ?? null,
    },
    qso: snap.qso,
    radio: r,
    needs,
    waterfall: { tier, markerWidthHz: waterfall.markerWidthHz, theme: waterfall.theme },
    log: {
      ...(snap.logTick !== undefined ? { logTick: snap.logTick } : {}),
      fieldDay: snap.fieldDay,
      fdActive,
      ...(snap.b4MatchMode !== undefined ? { b4MatchMode: snap.b4MatchMode } : {}),
      ...(snap.newModeByClass !== undefined ? { newModeByClass: snap.newModeByClass } : {}),
      ...(snap.hunt !== undefined ? { hunt: snap.hunt } : {}),
      ...(snap.activation !== undefined ? { activation: snap.activation } : {}),
    },
    line,
  }
}

/** How recent a "heard you" report must be to mark a station (seconds). */
export const HEARD_YOU_SECS = 900

/** The calls heard-you reports name on a band, upper case and sorted (a value, so an equal poll wakes nobody). */
export function heardYouCalls(prop: Pick<PropagationSnapshot, 'spots'> | null | undefined, band: string): string[] {
  const out = new Set<string>()
  for (const s of prop?.spots ?? []) if (s.heardMe && s.band === band && s.ageSecs <= HEARD_YOU_SECS) out.add(s.call.trim().toUpperCase())
  return [...out].sort()
}

const decodes = sliceStore<FtDecodeFeed>()
const roster = sliceStore<FtRosterFeed>()
const qso = sliceStore<QsoStatus | null>()
const radio = sliceStore<RadioStatus>()
const needs = sliceStore<FtNeeds>()
const waterfall = sliceStore<FtWaterfallFeed>()
const log = sliceStore<FtLogFeed>()
const line = sliceStore<FtLineFeed>()
const heardYou = sliceStore<string[]>()

/** App, during its render: the heard-you calls (`heardYouCalls`). */
export function stageFtHeardYou(calls: string[] | undefined): void {
  heardYou.stage(calls)
}

/** Outside a render (a test host, a probe page). */
export function publishFtHeardYou(calls: string[] | undefined): void {
  heardYou.publish(calls)
}

/** The calls that heard the operator on this band; undefined before App stages them. */
export function useFtHeardYou(): string[] | undefined {
  return heardYou.use()
}

/** App, during its render, where it has built the values (see sliceStore `stage`). */
export function stageFtSlices(s: FtSlices | undefined): void {
  decodes.stage(s?.decodes)
  roster.stage(s?.roster)
  qso.stage(s?.qso)
  radio.stage(s?.radio)
  needs.stage(s?.needs)
  waterfall.stage(s?.waterfall)
  log.stage(s?.log)
  line.stage(s?.line)
  // Gone with the rest when App goes; staged on its own while it is here.
  if (!s) heardYou.stage(undefined)
}

/** Outside a render (a test host, a probe page): the slices, readers told at once. */
export function publishFtSlices(s: FtSlices | undefined): void {
  decodes.publish(s?.decodes)
  roster.publish(s?.roster)
  qso.publish(s?.qso)
  radio.publish(s?.radio)
  needs.publish(s?.needs)
  waterfall.publish(s?.waterfall)
  log.publish(s?.log)
  line.publish(s?.line)
  if (!s) heardYou.publish(undefined)
}

/** The decode windows' feed. Undefined before App stages it. */
export function useFtDecodes(): FtDecodeFeed | undefined {
  return decodes.use()
}

/** The roster's feed. */
export function useFtRoster(): FtRosterFeed | undefined {
  return roster.use()
}

/** The QSO in progress: null for none, undefined before App stages it. */
export function useFtQso(): QsoStatus | null | undefined {
  return qso.use()
}

/** The radio status. */
export function useFtRadio(): RadioStatus | undefined {
  return radio.use()
}

/** The need tags, alerts and scopes. */
export function useFtNeeds(): FtNeeds | undefined {
  return needs.use()
}

/** What the waterfall is drawn against. */
export function useFtWaterfall(): FtWaterfallFeed | undefined {
  return waterfall.use()
}

/** The log tick, the contest, the hunt and the activation. */
export function useFtLog(): FtLogFeed | undefined {
  return log.use()
}

/** What the radio line draws its band and dial against. */
export function useFtLine(): FtLineFeed | undefined {
  return line.use()
}
