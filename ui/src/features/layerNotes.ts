// WHY A LAYER THAT IS ON DRAWS NOTHING — one rule for the 2-D map's panel, the 3-D globe's and the board bar's
// Layers menu, by the menu's ids (features/conditions/mapLayers). A map hands over what it holds now; a layer that
// has something to draw gets no line. One whose answer is not here (the first is still on its way, or there is no
// network) says that it has no data yet: "none" is said only of an answer that says none.
import type { AuroraPicture, CapPicture } from '../capsNow'
import { t } from '../i18n'
import type { Projection } from '../mapGeo'
import type { PropagationSnapshot } from '../types'
import type { MapStation } from './mapStation'
import { zoneStamp } from './zoneTime'

/** What the map on screen holds. A count is of what its layer would draw; null = not known, and
 *  the row says so. */
export interface LayerFacts {
  kind: Projection | '3d'
  station: MapStation | null
  /** Only the station you work is on. */
  only: boolean
  spots: number | null
  located: number
  txPaths: number | null
  rxPaths: number
  dxped: number | null
  openings: number | null
  flare: boolean | null
  muf: number | null
  mufBands?: number | null
  reach?: number | null
  ota?: number | null
  /** Null = no answer yet; an answer without satellites is 0. */
  sats: number | null
  beam?: boolean | null
  coverage: number | null
  /** Whether a pass is being tracked (the globe's scene). */
  pass?: boolean
  /** The polar cap and the aurora as they are drawn now (capsNow); null = no answer yet; 'none' = the station
   *  answered that it has no proton reading. */
  cap: CapPicture | null | 'none'
  aurora: AuroraPicture | null
}

export type LayerNotes = Readonly<Record<string, string>>

/** The layers Only the station you work hides, by the menu's ids. */
export const HIDDEN_BY_ONLY: readonly string[] = ['liveSpots', 'stations', 'txPaths', 'rxPaths', 'dxped', 'ota', 'aprs', 'heat']

function stationNote(s: MapStation | null): string | null {
  if (!s) return t('map.layer.why.noStation')
  return s.ll || !s.settled ? null : t('map.layer.why.noPosition', { call: s.call })
}

/** What the propagation answer holds of its layers, each null while it cannot be known: a count of none is a fact only
 *  in a full, fresh answer (`live`). The calendar of DXpeditions is never empty, so an empty one did not answer. */
export function propFacts(prop: PropagationSnapshot | null, txPaths: number): Pick<LayerFacts, 'spots' | 'txPaths' | 'openings' | 'dxped'> {
  const known = (n: number, answered = true) => (n > 0 || (answered && prop?.source === 'live') ? n : null)
  const dx = prop?.dxpeditions
  return {
    spots: known(prop?.spots?.length ?? 0),
    txPaths: known(txPaths),
    openings: known(prop?.openings?.length ?? 0),
    dxped: known(dx?.workableNow?.length ?? 0, !!(dx?.active?.length || dx?.upcoming?.length)),
  }
}

/** A count's note: not known, none (`none` says it), or nothing to say. */
function countNote(n: number | null | undefined, none: () => string): string | null {
  if (n === null) return t('map.layer.why.noData')
  return n === 0 ? none() : null
}

function capNote(p: CapPicture | null | 'none'): string | null {
  if (p == null) return t('map.layer.why.noData')
  if (p === 'none') return t('map.layer.pca.none')
  if (p.source !== 'none') return null
  if (p.why === 'quiet') return t('map.layer.pca.quiet')
  if (p.why === 'stale' && p.protonsAt != null) return t('map.layer.pca.stale', { time: zoneStamp(p.protonsAt) })
  if (p.why === 'ahead' && p.protonsAt != null) return t('map.layer.pca.ahead', { time: zoneStamp(p.protonsAt) })
  return p.why === 'undated' ? t('map.layer.pca.undated') : t('map.layer.pca.unknown')
}

function auroraNote(p: AuroraPicture | null): string | null {
  if (p == null) return t('map.layer.why.noData')
  if (p.mode !== 'none') return null
  if (p.why === 'stale') return t('map.layer.aurora.stale', { time: zoneStamp(p.forecastAt) })
  return p.why === 'undated' ? t('map.layer.aurora.undated') : t('map.layer.aurora.none')
}

function why(id: string, f: LayerFacts): string | null {
  if (f.only && HIDDEN_BY_ONLY.includes(id)) return t('map.layer.why.hidden')
  switch (id) {
    case 'onlyStation':
    case 'paths':
      return stationNote(f.station)
    case 'liveSpots':
    case 'heat':
      return countNote(f.spots, () => t('map.layer.why.noSpots'))
    case 'stations':
      return f.located === 0 ? t('map.layer.why.noDecodes') : null
    case 'txPaths':
      return countNote(f.txPaths, () => t('map.layer.why.notHeard'))
    case 'rxPaths':
      return f.located === 0 ? t('map.layer.why.noDecodes') : f.rxPaths === 0 ? t('map.layer.why.noRxPaths') : null
    case 'dxped':
      return countNote(f.dxped, () => t('map.layer.why.noDxped'))
    case 'openings':
      return countNote(f.openings, () => t('map.layer.why.noOpening'))
    case 'flare':
      return countNote(f.flare == null ? null : Number(f.flare), () => t('map.layer.why.noFlare'))
    case 'muf':
      return countNote(f.muf, () => t('map.layer.why.noSondes'))
    case 'mufBands':
      return countNote(f.mufBands, () => t('map.layer.why.noSondes'))
    case 'reach':
      return countNote(f.reach, () => t('map.layer.why.noReach'))
    case 'ota':
      return countNote(f.ota, () => t('map.layer.why.noParks'))
    case 'sats':
      return countNote(f.sats, () => t('map.layer.why.noSats'))
    case 'aprs':
      return t('map.layer.why.aprsScreen')
    case 'beam':
      return countNote(f.beam == null ? null : Number(f.beam), () => t('map.layer.why.noBeam'))
    case 'coverage':
      return countNote(f.coverage, () => t('map.layer.why.noCoverage'))
    case 'pass':
      return f.pass === false ? t('map.layer.why.noPass') : null
    case 'pca':
      return capNote(f.cap)
    case 'aurora':
      return auroraNote(f.aurora)
    case 'relief':
      return f.kind === 'world' ? null : t('map.layer.why.flatOnly')
    case 'rings':
      return f.kind === 'world' ? t('map.layer.why.notFlat') : null
    default:
      return null
  }
}

/** The reasons for the layers in `on` (the operator's ticks), by id. */
export function layerNotes(on: readonly string[], facts: LayerFacts): Record<string, string> {
  const out: Record<string, string> = {}
  for (const id of on) {
    const w = why(id, facts)
    if (w) out[id] = w
  }
  return out
}
