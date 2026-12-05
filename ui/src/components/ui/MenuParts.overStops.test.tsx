// @vitest-environment jsdom
// FT'S MODE MENU AND BAND MENU OPEN STRAIGHT BELOW THEIR BUTTONS, OVER STOP TX (the operator's rulings, 2026-12-05).
//
// Every menu keeps clear of the stop controls (menuClear.ts) — but two, both in FT's radio line: the mode menu (More
// modes ▾) and the band menu (the band picker that leads the line). The operator: "I want to go back to the FT mode
// dropdown that goes below the dropdown bar. I don't care if it covers the stop tx button, that is fine." and then the
// same for the band list. So those two menus open on their buttons' own side, below them, are never moved, capped or
// pointed by the fit, and stand above the stop layer while open; Esc or a click outside closes them and Stop TX is
// back. Every other menu keeps its fit: the band menu of every other screen (FrequencyControl without `overStops`, the
// BandMenu alone) is the control that it still does.
// jsdom lays nothing out: what is held here is that the fit is never started for those two menus (and is for the
// others), the side Radix opens them on, and the z-index the cascade gives each against the stop layer's. Where they
// land on a real screen is the menu-stop probe's (`scripts/browser-probe --desktop menustop`).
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

vi.mock('../../api', async (importOriginal) =>
  (await import('../../features/widgets/widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { FtTierGroup, RadioLineWidget } from '../../features/widgets/ft/RadioLine'
import { FtFrameProvider } from '../../features/widgets/ft/ftFrame'
import { FrameInfoProvider } from '../../features/boards/BoardFrame'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../../features/widgets/widgets.testkit'
import { BandMenu } from '../BandMenu'
import { FrequencyControl } from '../FrequencyControl'

beforeAll(() => loadSheets(['styles.css', 'cockpit-panes.css']))
beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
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

describe('the FT mode menu and band menu open over Stop TX; every other menu keeps clear of it', () => {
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

  it('the FT radio line\'s band menu opens below its button, untouched by the fit, above the stop layer', async () => {
    const { container } = render(
      <FrameInfoProvider value={{ tier: 'lg', widgets: new Set(['radioLine', 'waterfall']) }}>
        <FtFrameProvider actions={{ onCall: () => {} }}>
          <RadioLineWidget instance="t" />
        </FtFrameProvider>
      </FrameInfoProvider>,
    )
    const band = container.querySelector<HTMLElement>('.radio-line .rl-band .band-menu-trigger')
    expect(band, 'premise: the FT radio line draws its band picker').not.toBeNull()
    fireEvent.pointerDown(band!, { button: 0, ctrlKey: false })
    const menu = await screen.findByRole('menu')
    expect(menu.classList.contains('band-menu'), 'premise: the menu opened is the band menu').toBe(true)
    expect(menu.getAttribute('data-side')).toBe('bottom')
    expect(fits.started, 'the fit that moves a menu off the stop controls ran on the FT band menu').toEqual([])
    expect(menu.style.translate).toBe('')
    expect(menu.parentElement?.style.translate ?? '').toBe('')
    expect(document.querySelector('.ui-menu-pointer')).toBeNull()
    expect(Number(css(menu, 'z-index')), 'the FT band menu stands above the stop layer while it is open').toBeGreaterThan(stopLayerZ())
  })

  it('another screen\'s band picker (FrequencyControl as the cockpits draw it) still keeps clear, under the stop layer', async () => {
    render(
      <FrequencyControl
        channels={[{ band: '20m', dialMhz: 14.074, group: 'HF', mode: 'USB', label: '20 m · FT8', note: '' }]}
        dialMhz={14.074}
        band="20m"
        mode="USB"
        variant="compact"
        showReadout={false}
        showModeToggle={false}
        onSet={() => {}}
      />,
    )
    fireEvent.pointerDown(screen.getByRole('button', { name: /channel/i }), { button: 0, ctrlKey: false })
    const menu = await screen.findByRole('menu')
    expect(menu.hasAttribute('data-over-stops')).toBe(false)
    expect(fits.started).toEqual([menu])
    expect(Number(css(menu, 'z-index'))).toBeLessThan(stopLayerZ())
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
