// THE 2-D MAP'S LAYER TABLE — its layers, their defaults, each intent's preset, and the per-intent record the
// operator's picks are kept in (features/intentMapSettings). Moved out of components/MapView so a control outside
// the map (the Conditions map bar) reads and writes the same table without importing the map component, which
// many tests replace with a stand-in. MapView re-exports every name, so nothing that imported them there changes.
import type { MapIntent } from '../components/MapView'
import type { Projection } from '../mapGeo'
import { loadIntentSetup, saveIntentSetup } from './intentMapSettings'
import { ownGlobePicks, type SharedMapLayer } from './globeLayers'

export type LayerKey =
  | 'daynight'
  | 'sunMoon'
  | 'relief'
  | 'muf'
  | 'mufBands'
  | 'reach'
  | 'aurora'
  | 'flare'
  | 'pca'
  | 'gridLabels'
  | 'cqzones'
  | 'coverage'
  | 'sats'
  | 'aprs'
  | 'coast'
  | 'states'
  | 'grid'
  | 'rings'
  | 'beam'
  | 'heat'
  | 'openings'
  | 'liveSpots'
  | 'stations'
  | 'paths'
  | 'onlyStation'
  | 'txPaths'
  | 'rxPaths'
  | 'dxped'
  | 'ota'
export interface Layer {
  visible: boolean
  opacity: number
}

export const DEFAULT_LAYERS: Record<LayerKey, Layer> = {
  daynight: { visible: true, opacity: 1 },
  // The sun and the moon where each is overhead. On by default and free: they are drawn in the
  // redraws the map already makes (the 60 s greyline clock moves them), never on a clock of their own.
  sunMoon: { visible: true, opacity: 1 },
  relief: { visible: true, opacity: 1 },
  muf: { visible: true, opacity: 0.9 },
  // The MUF rings (features/conditions/mufContours): the measured MUF interpolated between sounders and cut at
  // each band's edge. Off by default; the Propagation board turns it on.
  mufBands: { visible: false, opacity: 0.85 },
  // Reach from here (features/conditions/reach): where each band's first hop from the grid lands, with the skip
  // zone as the hole. Off by default; the chase, park and contest boards turn it on.
  reach: { visible: false, opacity: 0.9 },
  aurora: { visible: false, opacity: 0.85 },
  // Visible by default and FREE until a real event: the layer only draws during
  // an M/X flare (R1+, the same onset as the flare insight + toast) — so the
  // default costs nothing until the sun actually does something.
  flare: { visible: true, opacity: 0.8 },
  // Same free-until-real-event pattern: PCA points only exist during a proton
  // event (S1+), so the default-on layer draws nothing on a quiet sun.
  pca: { visible: true, opacity: 0.8 },
  coast: { visible: true, opacity: 0.85 },
  states: { visible: true, opacity: 0.55 },
  grid: { visible: true, opacity: 0.5 },
  gridLabels: { visible: false, opacity: 0.7 },
  cqzones: { visible: false, opacity: 0.6 },
  coverage: { visible: false, opacity: 0.45 },
  sats: { visible: false, opacity: 0.9 },
  // Off by default on Connect — APRS has its own section, and this layer is fed
  // by that section rather than polled here.
  aprs: { visible: false, opacity: 0.95 },
  rings: { visible: true, opacity: 0.55 },
  // The rotator's heading and beam width from your station (the compass dial's partner): off by default, and it
  // draws only while a rotator reports where it points.
  beam: { visible: false, opacity: 0.85 },
  heat: { visible: true, opacity: 0.55 },
  // Free until a real event: sectors draw only while a band is actually open,
  // so the default-on layer costs nothing on a quiet band.
  openings: { visible: true, opacity: 0.8 },
  liveSpots: { visible: true, opacity: 0.9 },
  stations: { visible: true, opacity: 1 },
  // The line to the station you work, have selected or are reading in the Logbook (features/mapStation).
  paths: { visible: true, opacity: 1 },
  // That station alone: the other stations' markers and lines are left out while it is on (`withoutOthers`).
  onlyStation: { visible: false, opacity: 1 },
  // "Am I getting out" — the scarce, high-value half of the picture (5–40 paths on a
  // busy band), and the 3-D globe has drawn these arcs by default since it shipped.
  txPaths: { visible: true, opacity: 0.9 },
  // OFF by default, deliberately. The roster on a busy FT8 band is 100+ stations, and a
  // line is far more ink than a dot — default-on would web the map for every operator on
  // upgrade. One checkbox turns it on, and `mapPaths` caps it either way.
  rxPaths: { visible: false, opacity: 0.75 },
  // Off by default: Connect is the PROPAGATION view (DXpeditions have their own area).
  // The layer toggle stays for anyone who wants DX-target markers on the map.
  dxped: { visible: false, opacity: 1 },
  // Parks on the air. Off by default like the other activity overlays, but the
  // POTA/SOTA intent preset turns it on — that preset's whole promise is
  // "park/summit activators", and until this layer existed it could not keep it.
  ota: { visible: false, opacity: 1 },
}

export const INTENT_PRESETS: Record<
  MapIntent,
  { kind: Projection; colorBy: 'need' | 'snr'; layers: Partial<Record<LayerKey, boolean>> }
> = {
  // ⭐ EVERY INTENT OPENS ON THE GLOBE (operator decision 2026-09-13, late: Globe is the map
  // picker's default). A projection — or 3D — the operator picks is remembered per intent
  // (features/intentMapSettings). All four presets agree, which is the 2026-07-26 ruling: one intent
  // silently switching projection reads as a rendering bug, not a preset.
  // Chase DX: need-colored, openings + DXpeditions + rings on.
  dx: { kind: 'globe', colorBy: 'need', layers: { dxped: false, rings: true, heat: true, reach: true } },
  // POTA/SOTA: need-colored activators; de-emphasize rings and heat.
  pota: { kind: 'globe', colorBy: 'need', layers: { dxped: false, rings: false, heat: false, ota: true, reach: true } },
  // Ragchew: who-can-I-hear (signal), calm — dxped off.
  casual: { kind: 'globe', colorBy: 'snr', layers: { dxped: false, rings: true, heat: false } },
  // 6m/VHF: heat ON — visualizing the Es/F2 opening footprint IS this intent.
  vhf: { kind: 'globe', colorBy: 'snr', layers: { dxped: false, rings: true, heat: true, openings: true } },
  // The Conditions boards that came after the four intents (features/conditions/conditionsBoards): each keeps
  // its own record the way an intent does. Their opening view is the board's (that module's
  // `boardDefaultMap`), so `kind` here is only the 2-D map's first projection.
  // Contest: bearings matter — the beam map, need-coloured spots, greyline; no heat or DXpeditions.
  contest: { kind: 'aeqd', colorBy: 'need', layers: { dxped: false, rings: true, heat: false, reach: true } },
  // Satellites: the birds with their footprints, the sun and the moon; nothing that crowds a pass, and none of the
  // HF layers (who hears you on HF, the HF openings, the ionosondes' MUF).
  sats: { kind: 'globe', colorBy: 'snr', layers: { sats: true, dxped: false, rings: false, heat: false, liveSpots: false, txPaths: false, openings: false, muf: false } },
  // Propagation: the measured MUF, the aurora oval, the polar cap and the greyline on the flat map.
  prop: { kind: 'world', colorBy: 'snr', layers: { muf: true, mufBands: true, aurora: true, pca: true, daynight: true, heat: true, dxped: false } },
}


/** The 2-D table of a window where the 2-D map has never been shown starts, for the layers both maps
 *  draw, from what the operator chose on THIS window's 3-D globe (features/globeLayers
 *  `ownGlobePicks`); an intent's preset goes on top, so the layers it names keep that intent's promise.
 *  A window that lived on the globe used to meet a 2-D table nobody there had chosen — another window's,
 *  or the defaults with their state outlines — the day it showed the 2-D map (2026-10-04). */
export function withOwnGlobePicks(L: Record<LayerKey, Layer>): Record<LayerKey, Layer> {
  const next = { ...L }
  for (const [k, on] of Object.entries(ownGlobePicks()) as [SharedMapLayer, boolean][]) {
    next[k] = { ...next[k], visible: on }
  }
  return next
}

/** What Only the station you work leaves out: every layer that marks other stations, or is built from them. */
const OTHER_STATIONS: readonly LayerKey[] = ['liveSpots', 'stations', 'txPaths', 'rxPaths', 'dxped', 'ota', 'aprs', 'heat']

/** The table as it is DRAWN: the operator's own, or without the other stations while Only the station you work is
 *  on. The ticks themselves are never touched, so unticking it brings back exactly the map there was. */
export function withoutOthers(L: Record<LayerKey, Layer>): Record<LayerKey, Layer> {
  if (!L.onlyStation.visible) return L
  const next = { ...L }
  for (const k of OTHER_STATIONS) next[k] = { ...next[k], visible: false }
  return next
}

/** An intent's preset applied over a layer table: only the layers it names change. The table it goes over is
 *  the defaults with this window's own globe picks, never another intent's table, so what an intent opens on
 *  never depends on which board was shown before it. */
export function withIntentPreset(L: Record<LayerKey, Layer>, intent: MapIntent): Record<LayerKey, Layer> {
  const p = INTENT_PRESETS[intent]
  const next = { ...L }
  for (const k of Object.keys(p.layers) as LayerKey[]) {
    next[k] = { ...next[k], visible: p.layers[k]! }
  }
  return next
}

// THE OPERATOR'S MAP SETUP — projection, layer picks (#199) and colour mode — is remembered PER
// INTENT and PER SURFACE by features/intentMapSettings (with the 2-D/3-D choice ConnectView keeps
// there too). It used to be one shared projection key and one shared layer key that every intent
// switch overwrote with that intent's preset. The embedded sat/APRS maps never touch it: they
// force their own layer sets, exactly as the detail globe force-locks its projection.

/** Stored blob → a full layer table, or `null` for anything unusable. Everything accepted
 *  is CLAMPED against the current table: unknown keys dropped, missing keys defaulted,
 *  opacity bounded to [0,1] — a persisted blob from an older or newer build is exactly the
 *  input this will meet. Pure and exported for `MapView.layers.test.ts`. */
export function layersFromStored(v: string | null): Record<LayerKey, Layer> | null {
  if (!v) return null
  let raw: unknown
  try {
    raw = JSON.parse(v)
  } catch {
    return null
  }
  return layersFromValue(raw)
}

/** Turn one layer on or off in an intent's stored map setup on this surface, starting from what the
 *  map shows there: the stored table, or the intent's preset for an intent not yet used here. A
 *  LAYOUT'S reach into the map (features/connectPresets `mapLayers`): Connect calls this when a
 *  layout is picked, then bumps the map's `layersRev` so a mounted map reads its layers again.
 *  Returns whether anything changed. */
export function setIntentMapLayer(intent: MapIntent, key: keyof typeof DEFAULT_LAYERS, on: boolean): boolean {
  const table = layersFromValue(loadIntentSetup(intent)?.layers) ?? withIntentPreset(DEFAULT_LAYERS, intent)
  if (table[key].visible === on) return false
  saveIntentSetup(intent, { layers: { ...table, [key]: { ...table[key], visible: on } } })
  return true
}

/** The layer table an intent's 2-D map shows on this surface: the stored table, or the intent's preset for an
 *  intent not yet used here (what `setIntentMapLayer` starts from). For a control outside the map (the
 *  Conditions map bar), which writes through the two setters and bumps the map's `layersRev`. */
export function intentMapLayers(intent: MapIntent): Record<LayerKey, Layer> {
  return layersFromValue(loadIntentSetup(intent)?.layers) ?? withIntentPreset(DEFAULT_LAYERS, intent)
}

/** Set one layer's opacity in an intent's stored map setup on this surface, clamped to [0, 1]. Returns whether
 *  anything changed. */
export function setIntentMapLayerOpacity(intent: MapIntent, key: LayerKey, opacity: number): boolean {
  const table = intentMapLayers(intent)
  const o = Math.min(1, Math.max(0, opacity))
  if (!Number.isFinite(o) || table[key].opacity === o) return false
  saveIntentSetup(intent, { layers: { ...table, [key]: { ...table[key], opacity: o } } })
  return true
}

/** `layersFromStored` for an already-parsed value (the per-intent store holds the table as JSON). */
export function layersFromValue(raw: unknown): Record<LayerKey, Layer> | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const blob = raw as Record<string, { visible?: unknown; opacity?: unknown }>
  const out = { ...DEFAULT_LAYERS }
  for (const k of Object.keys(DEFAULT_LAYERS) as LayerKey[]) {
    const r = blob[k]
    if (typeof r !== 'object' || r === null) continue
    out[k] = {
      visible: typeof r.visible === 'boolean' ? r.visible : DEFAULT_LAYERS[k].visible,
      opacity:
        typeof r.opacity === 'number' && r.opacity >= 0 && r.opacity <= 1
          ? r.opacity
          : DEFAULT_LAYERS[k].opacity,
    }
  }
  return out
}

