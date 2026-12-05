// @vitest-environment jsdom
// THE FT MODE MENU OPENS STRAIGHT BELOW ITS BUTTON, OVER STOP TX (the operator's ruling, 2026-12-05).
//
// Every menu keeps clear of the stop controls (menuClear.ts) — but one: FT's mode menu (the radio line's More modes ▾).
// The operator: "I want to go back to the FT mode dropdown that goes below the dropdown bar. I don't care if it covers
// the stop tx button, that is fine." So that one menu opens on its button's own side, below it, is never moved, capped
// or pointed by the fit, and stands above the stop layer while it is open; Esc or a click outside closes it and Stop TX
// is back. Every other menu keeps its fit, and the band menu here is the control that it still does.
// jsdom lays nothing out: what is held here is that the fit is never started for the mode menu (and is for the band
// menu), the side Radix opens it on, and the z-index the cascade gives each against the stop layer's. Where it lands
// on a real screen is the menu-stop probe's (`scripts/browser-probe --desktop menustop`).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { css, loadSheets } from '../../cssCascade.testkit'

const fits = vi.hoisted(() => ({ started: [] as HTMLElement[] }))
vi.mock('./menuClear', () => ({
  keepClearOfStops: (el: HTMLElement) => {
    fits.started.push(el)
    return () => {}
  },
}))

import { FtTierGroup } from '../../features/widgets/ft/RadioLine'
import { BandMenu } from '../BandMenu'

beforeAll(() => loadSheets(['styles.css', 'cockpit-panes.css']))
beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  fits.started.length = 0
})

/** The z-index the cascade gives a real `.stop-layer`. */
function stopLayerZ(): number {
  const layer = document.createElement('div')
  layer.className = 'stop-layer'
  document.body.appendChild(layer)
  const z = Number(css(layer, 'z-index'))
  layer.remove()
  return z
}

describe('the FT mode menu opens over Stop TX; every other menu keeps clear of it', () => {
  it('More modes ▾ opens below its button, untouched by the fit, above the stop layer', async () => {
    render(<FtTierGroup tier="FT8" periodSecs={15} />)
    fireEvent.pointerDown(screen.getByRole('button', { name: /^More modes/ }), { button: 0, ctrlKey: false })
    const menu = await screen.findByRole('menu')
    expect(menu.getAttribute('data-side')).toBe('bottom')
    expect(fits.started, 'the fit that moves a menu off the stop controls ran on the FT mode menu').toEqual([])
    expect(menu.style.translate).toBe('')
    expect(menu.parentElement?.style.translate ?? '').toBe('')
    expect(document.querySelector('.ui-menu-pointer')).toBeNull()
    const z = Number(css(menu, 'z-index'))
    expect(Number.isFinite(z), 'premise: the mode menu has a z-index').toBe(true)
    expect(z, 'the FT mode menu stands above the stop layer while it is open').toBeGreaterThan(stopLayerZ())
  })

  it('the band menu (the control) still keeps clear, under the stop layer', async () => {
    render(
      <BandMenu
        items={[{ value: '20m', label: '20 m', conditionBand: '20m' }]}
        value="20m"
        onPick={() => {}}
        triggerLabel="20 m"
        triggerClassName="freq-channel"
        ariaLabel="Band"
      />,
    )
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Band' }), { button: 0, ctrlKey: false })
    const menu = await screen.findByRole('menu')
    expect(fits.started).toEqual([menu])
    expect(Number(css(menu, 'z-index'))).toBeLessThan(stopLayerZ())
  })
})
