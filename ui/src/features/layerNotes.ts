// WHY A LAYER THAT IS ON DRAWS NOTHING — one rule for the 2-D map's panel, the 3-D globe's and the board bar's
// Layers menu, by the menu's ids (features/conditions/mapLayers). A map hands over what it holds now; a layer that
// has something to draw, or whose answer is still on its way, gets no line.
import type { AuroraPicture, CapPicture } from '../capsNow'
import { t } from '../i18n'
import type { Projection } from '../mapGeo'
import type { MapStation } from './mapStation'
import { zoneStamp } from './zoneTime'

/** What the map on screen holds. A count is of what its layer would draw; null = not known yet, and nothing is said. */
export interface LayerFacts {
  kind: Projection | '3d'
  station: MapStation | null
  /** Only the station you work is on. */
  only: boolean
  spots: number
  located: number
  txPaths: number
  rxPaths: number
  dxped: number
  openings: number
  flare: boolean
  muf: number
  mufBands?: number
  reach?: number
  ota?: number | null
  /** Null = no answer yet; an answer without satellites is 0. */
  sats: number | null
  aprs?: number
  beam?: boolean
  coverage: number | null
  /** Whether a pass is being tracked (the globe's scene). */
  pass?: boolean
  /** The polar cap and the aurora as they are drawn now (capsNow); null = off, or no answer yet; 'none' = the station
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

function capNote(p: CapPicture | null | 'none'): string | null {
  if (p === 'none') return t('map.layer.pca.none')
  if (p?.source !== 'none') return null
  if (p.why === 'quiet') return t('map.layer.pca.quiet')
  if (p.why === 'stale' && p.protonsAt != null) return t('map.layer.pca.stale', { time: zoneStamp(p.protonsAt) })
  if (p.why === 'ahead' && p.protonsAt != null) return t('map.layer.pca.ahead', { time: zoneStamp(p.protonsAt) })
  return p.why === 'undated' ? t('map.layer.pca.undated') : t('map.layer.pca.unknown')
}

function auroraNote(p: AuroraPicture | null): string | null {
  if (p?.mode !== 'none') return null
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
      return f.spots === 0 ? t('map.layer.why.noSpots') : null
    case 'stations':
      return f.located === 0 ? t('map.layer.why.noDecodes') : null
    case 'txPaths':
      return f.txPaths === 0 ? t('map.layer.why.notHeard') : null
    case 'rxPaths':
      return f.located === 0 ? t('map.layer.why.noDecodes') : f.rxPaths === 0 ? t('map.layer.why.noRxPaths') : null
    case 'dxped':
      return f.dxped === 0 ? t('map.layer.why.noDxped') : null
    case 'openings':
      return f.openings === 0 ? t('map.layer.why.noOpening') : null
    case 'flare':
      return f.flare ? null : t('map.layer.why.noFlare')
    case 'muf':
      return f.muf === 0 ? t('map.layer.why.noSondes') : null
    case 'mufBands':
      return f.mufBands === 0 ? t('map.layer.why.noSondes') : null
    case 'reach':
      return f.reach === 0 ? t('map.layer.why.noReach') : null
    case 'ota':
      return f.ota === 0 ? t('map.layer.why.noParks') : null
    case 'sats':
      return f.sats === 0 ? t('map.layer.why.noSats') : null
    case 'aprs':
      return f.aprs === 0 ? t('map.layer.why.noAprs') : null
    case 'beam':
      return f.beam === false ? t('map.layer.why.noBeam') : null
    case 'coverage':
      return f.coverage === 0 ? t('map.layer.why.noCoverage') : null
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
