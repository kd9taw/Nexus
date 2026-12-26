// @vitest-environment jsdom
//
// The map bar's Layers menu writes the record of the map on screen and asks the map to read it again; a layer
// the view cannot draw is listed, disabled and says why; Escape closes the menu and is not swallowed.
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MapLayersMenu } from './MapLayersMenu'
import { intentMapLayers } from '../MapView'
import { loadGlobeLayers } from '../../features/globeLayers'
import { MAP_LAYERS } from '../../features/conditions/mapLayers'
import { t } from '../../i18n'

beforeEach(() => localStorage.clear())
afterEach(cleanup)
const label = (id: string) => MAP_LAYERS.find((l) => l.id === id)!.label()

describe('the Layers menu', () => {
  it('on the 2-D map: a switch writes the intent’s 2-D record and bumps the map; a globe-only layer is disabled and says why', () => {
    const changed = vi.fn()
    render(<MapLayersMenu intent="contest" on3d={false} pins={['daynight']} onChanged={changed} />)
    fireEvent.click(screen.getByRole('button', { name: /^Layers/ }))
    const cq = screen.getByRole('checkbox', { name: label('cqzones') })
    expect(intentMapLayers('contest').cqzones.visible).toBe(false)
    fireEvent.click(cq)
    expect(intentMapLayers('contest').cqzones.visible).toBe(true)
    expect(changed).toHaveBeenCalledTimes(1)
    const lights = screen.getByRole('checkbox', { name: label('lights') }) as HTMLInputElement
    expect(lights.disabled).toBe(true)
    expect(lights.closest('[data-unavailable]')?.textContent).toContain(t('map.layer.only3d'))
    expect((screen.getByRole('checkbox', { name: label('ituzones') }) as HTMLInputElement).disabled).toBe(true)
  })

  it('on the globe: a switch writes the globe’s record', () => {
    render(<MapLayersMenu intent="dx" on3d pins={[]} onChanged={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /^Layers/ }))
    const before = loadGlobeLayers(true).lights
    fireEvent.click(screen.getByRole('checkbox', { name: label('lights') }))
    expect(loadGlobeLayers(true).lights).toBe(!before)
  })

  it('a pinned chip toggles its layer; Escape closes the menu and still reaches the window', () => {
    render(<MapLayersMenu intent="dx" on3d={false} pins={['cqzones']} onChanged={() => {}} />)
    const chip = screen.getByRole('button', { name: label('cqzones') })
    fireEvent.click(chip)
    expect(intentMapLayers('dx').cqzones.visible).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /^Layers/ }))
    const heard = vi.fn()
    window.addEventListener('keydown', heard)
    fireEvent.keyDown(screen.getByRole('checkbox', { name: label('coast') }), { key: 'Escape' })
    window.removeEventListener('keydown', heard)
    expect(screen.queryByRole('checkbox', { name: label('coast') })).toBeNull()
    expect(heard).toHaveBeenCalled()
  })

  it('says on each row what the layer draws, and beside one that is on with nothing to draw, why', () => {
    const why = t('map.layer.why.noSpots')
    render(<MapLayersMenu intent="dx" on3d={false} pins={[]} notes={{ liveSpots: why, cqzones: why }} onChanged={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /^Layers/ }))
    const row = (id: string) => screen.getByRole('checkbox', { name: label(id) }).closest('.map-bar-layer')!
    for (const l of MAP_LAYERS) if (l.flat) expect(row(l.id).querySelector('label')!.title).toBe(l.tip())
    expect(row('liveSpots').textContent).toContain(why)
    // Off, so nothing is said of it (control).
    expect(row('cqzones').textContent).not.toContain(why)
  })
})
