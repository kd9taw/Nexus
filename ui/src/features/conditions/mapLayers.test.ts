// The map bar's one list: every layer either engine draws is in it, once, and what the map on screen cannot draw
// is marked, never dropped.
import { describe, expect, it } from 'vitest'
import { DEFAULT_LAYERS } from '../../components/MapView'
import { defaultGlobeLayers } from '../globeLayers'
import { MAP_LAYERS, layerUnavailable, pinsOf } from './mapLayers'
import { t } from '../../i18n'
import { CONDITIONS_BOARD_IDS, GALLERY_BOARD_IDS, MAP_KEY, conditionsFactoryBoard } from './conditionsBoards'

describe('the map bar’s layers', () => {
  it('lists every 2-D layer and every globe layer exactly once', () => {
    const flat = MAP_LAYERS.map((l) => l.flat).filter((k) => k != null)
    const globe = MAP_LAYERS.map((l) => l.globe).filter((k) => k != null)
    expect([...flat].sort()).toEqual(Object.keys(DEFAULT_LAYERS).sort())
    expect([...globe].sort()).toEqual(Object.keys(defaultGlobeLayers(true)).sort())
    expect(new Set(MAP_LAYERS.map((l) => l.id)).size).toBe(MAP_LAYERS.length)
  })

  it('marks what the view cannot draw: the globe’s own layers on the 2-D map, the 2-D map’s on the globe, the ITU zones everywhere', () => {
    const by = (id: string) => MAP_LAYERS.find((l) => l.id === id)!
    expect(layerUnavailable(by('lights'), false)).toBe(t('map.layer.only3d'))
    expect(layerUnavailable(by('lights'), true)).toBeNull()
    expect(layerUnavailable(by('relief'), true)).toBe(t('map.layer.only2d'))
    expect([layerUnavailable(by('beam'), true), layerUnavailable(by('beam'), false)]).toEqual([null, null])
    expect(layerUnavailable(by('ituzones'), false)).toBe(t('map.layer.noData'))
    expect(layerUnavailable(by('ituzones'), true)).toBe(t('map.layer.noData'))
    expect(layerUnavailable(by('daynight'), true)).toBeNull()
  })

  it('gives every layer a tip that says more than its name', () => {
    for (const l of MAP_LAYERS) expect(l.tip().length, l.id).toBeGreaterThan(l.label().length)
    expect(new Set(MAP_LAYERS.map((l) => l.tip())).size).toBe(MAP_LAYERS.length)
  })

  it('every board pins known layers, at most six', () => {
    for (const id of [...CONDITIONS_BOARD_IDS, ...GALLERY_BOARD_IDS]) {
      const raw = conditionsFactoryBoard(id).settings?.[MAP_KEY]?.pins
      const pins = pinsOf(raw)
      expect(pins, id).toEqual(raw)
      expect(pins.length, id).toBeGreaterThan(0)
    }
    expect(pinsOf(['nope', 'daynight', 'daynight'])).toEqual(['daynight'])
  })
})
