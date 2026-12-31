// THE MAP'S LAYERS AS ONE LIST — every layer the Conditions map can draw, on either engine, in the four groups
// of the map bar (Sun & sky, Propagation, Stations, Reference). Pure, so the list unit-tests without React.
//
// WHAT IT GUARANTEES
//   · ONE LIST FOR BOTH MAPS. The 2-D map (MapView) and the 3-D globe (Globe3D) keep their own records; a layer
//     both draw is ONE entry naming its key in each. A layer the map on screen cannot draw is still listed,
//     marked unavailable with the reason (the bar draws it dashed): a 3-D-only layer on the 2-D map, a 2-D-only
//     layer on the globe. Nothing is dropped from the list because the view cannot draw it.
//   · A LAYER WITH NO DATA IN THIS BUILD IS LISTED AND SAYS SO: the ITU zones, whose outlines are not bundled yet.
//   · EVERY LAYER EITHER ENGINE HAS IS HERE (mapLayers.test.ts reads both engines' own key lists), so a layer
//     added to a map without an entry here is a red test, never a layer the bar cannot reach.
import { t } from '../../i18n'
import type { LayerKey } from '../mapLayerTable'
import type { GlobeLayers } from '../globeLayers'

export type MapLayerGroup = 'sky' | 'prop' | 'stations' | 'reference'
export const MAP_LAYER_GROUPS: readonly MapLayerGroup[] = ['sky', 'prop', 'stations', 'reference']

export interface MapLayerEntry {
  /** The bar's id: the 2-D key where there is one, else the globe's. */
  id: string
  group: MapLayerGroup
  /** What it draws, in a sentence: the tip on its row in the bar's menu and in both maps' own panels. */
  tip: () => string
  /** Its name, in the language on screen. */
  label: () => string
  /** The 2-D map's key, or null where only the globe draws it. */
  flat: LayerKey | null
  /** The globe's key, or null where only the 2-D map draws it. */
  globe: keyof GlobeLayers | null
  /** No engine has its data in this build (the bar shows it dashed with `noDataWhy`). */
  noData?: true
}

const e = (id: string, group: MapLayerGroup, tip: () => string, label: () => string, flat: LayerKey | null, globe: keyof GlobeLayers | null): MapLayerEntry => ({ id, group, tip, label, flat, globe })

/** Every layer, in the bar's order. */
export const MAP_LAYERS: readonly MapLayerEntry[] = [
  e('daynight', 'sky', () => t('map.layer.daynight.tip'), () => t('map.layer.daynight.label'), 'daynight', 'greyline'),
  e('sunMoon', 'sky', () => t('map.layer.sunMoon.tip'), () => t('map.layer.sunMoon.label'), 'sunMoon', 'sunMoon'),
  e('aurora', 'sky', () => t('map.layer.aurora.tip'), () => t('map.layer.aurora.label'), 'aurora', 'aurora'),
  e('flare', 'sky', () => t('map.layer.flare.tip'), () => t('map.layer.flare.label'), 'flare', 'flare'),
  e('pca', 'sky', () => t('map.layer.pca.tip'), () => t('map.layer.pca.label'), 'pca', 'pca'),
  e('muf', 'prop', () => t('map.layer.muf.tip'), () => t('map.layer.muf.label'), 'muf', 'muf'),
  e('mufBands', 'prop', () => t('map.layer.mufBands.tip'), () => t('map.layer.mufBands.label'), 'mufBands', null),
  e('reach', 'prop', () => t('map.layer.reach.tip'), () => t('map.layer.reach.label'), 'reach', null),
  e('heat', 'prop', () => t('map.layer.heat.tip'), () => t('map.layer.heat.label'), 'heat', 'heat'),
  e('openings', 'prop', () => t('map.layer.openings.tip'), () => t('map.layer.openings.label'), 'openings', 'openings'),
  e('liveSpots', 'stations', () => t('map.layer.liveSpots.tip'), () => t('map.layer.liveSpots.label'), 'liveSpots', 'spots'),
  e('stations', 'stations', () => t('map.layer.stations.tip'), () => t('map.layer.stations.label'), 'stations', 'decodes'),
  e('txPaths', 'stations', () => t('map.layer.txPaths.tip'), () => t('map.layer.txPaths.label'), 'txPaths', 'arcs'),
  e('rxPaths', 'stations', () => t('map.layer.rxPaths.tip'), () => t('map.layer.rxPaths.label'), 'rxPaths', 'rxarcs'),
  e('paths', 'stations', () => t('map.layer.paths.tip'), () => t('map.layer.paths.label'), 'paths', 'paths'),
  e('onlyStation', 'stations', () => t('map.layer.onlyStation.tip'), () => t('map.layer.onlyStation.label'), 'onlyStation', 'onlyStation'),
  e('dxped', 'stations', () => t('map.layer.dxped.tip'), () => t('map.layer.dxped.label'), 'dxped', 'dxped'),
  e('ota', 'stations', () => t('map.layer.ota.tip'), () => t('map.layer.ota.label'), 'ota', null),
  e('sats', 'stations', () => t('map.layer.sats.tip'), () => t('map.layer.sats.label'), 'sats', 'sats'),
  e('pass', 'stations', () => t('map.layer.pass.tip'), () => t('globe.layer.pass'), null, 'pass'),
  e('aprs', 'stations', () => t('map.layer.aprs.tip'), () => t('map.layer.aprs.label'), 'aprs', null),
  e('coast', 'reference', () => t('map.layer.coast.tip'), () => t('map.layer.coast.label'), 'coast', null),
  e('states', 'reference', () => t('map.layer.states.tip'), () => t('map.layer.states.label'), 'states', 'states'),
  e('grid', 'reference', () => t('map.layer.grid.tip'), () => t('map.layer.grid.label'), 'grid', 'grid'),
  e('gridLabels', 'reference', () => t('map.layer.gridLabels.tip'), () => t('map.layer.gridLabels.label'), 'gridLabels', null),
  e('cqzones', 'reference', () => t('map.layer.cqzones.tip'), () => t('map.layer.cqzones.label'), 'cqzones', 'cqzones'),
  { ...e('ituzones', 'reference', () => t('map.layer.ituzones.tip'), () => t('map.layer.ituzones.label'), null, null), noData: true },
  e('beam', 'reference', () => t('map.layer.beam.tip'), () => t('map.layer.beam.label'), 'beam', 'beam'),
  e('rings', 'reference', () => t('map.layer.rings.tip'), () => t('map.layer.rings.label'), 'rings', 'rings'),
  e('coverage', 'reference', () => t('map.layer.coverage.tip'), () => t('map.layer.coverage.label'), 'coverage', 'coverage'),
  e('relief', 'reference', () => t('map.layer.relief.tip'), () => t('map.layer.relief.label'), 'relief', null),
  e('lights', 'reference', () => t('map.layer.lights.tip'), () => t('globe.layer.lights'), null, 'lights'),
]

/** The entry of a 2-D layer, and of a globe layer. */
export const flatEntry = (k: LayerKey): MapLayerEntry => MAP_LAYERS.find((l) => l.flat === k)!
export const globeEntry = (k: keyof GlobeLayers): MapLayerEntry => MAP_LAYERS.find((l) => l.globe === k)!

/** Why a layer cannot be drawn on the map on screen, in words, or null where it can. */
export function layerUnavailable(entry: MapLayerEntry, on3d: boolean): string | null {
  if (entry.noData) return t('map.layer.noData')
  if (on3d && entry.globe == null) return t('map.layer.only2d')
  if (!on3d && entry.flat == null) return t('map.layer.only3d')
  return null
}

/** The layers a board pins to its bar by default (its map setting `pins`), else these three. */
export const DEFAULT_PINS: readonly string[] = ['daynight', 'muf', 'liveSpots']

/** A board's pins from its stored value: known ids only, at most six, no repeats. */
export function pinsOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_PINS]
  const ids = new Set(MAP_LAYERS.map((l) => l.id))
  return [...new Set(raw.filter((x): x is string => typeof x === 'string' && ids.has(x)))].slice(0, 6)
}
