// @vitest-environment jsdom
// FT'S MODE MENU AND EVERY BAND MENU OPEN STRAIGHT BELOW THEIR BUTTONS, OVER STOP TX (the operator's rulings: FT's two
// 2026-12-05, the band menu of every screen 2026-12-27).
//
// Every menu keeps clear of the stop controls (menuClear.ts) but these two: FT's mode menu (More modes ▾) and the band
// menu (BandMenu.tsx, drawn by FrequencyControl and by Phone's and CW's BandPicker). The operator: "I want to go back to
// the FT mode dropdown that goes below the dropdown bar. I don't care if it covers the stop tx button, that is fine." and
// then the same for the band list. So they open on their buttons' own side, below them, are never moved or pointed by the
// fit, and may cover Stop TX while open (nothing is drawn through them); Esc or a click outside closes them and Stop TX
// is back. Every other menu keeps its fit: a plain Menu is the control that it still does.
// jsdom lays nothing out: what is held here is that the fit is never started for those two menus (and is for
// another), the side Radix opens them on, and that they stand at the menus' own z-index, no higher. Where they
// land on a real screen is bandmenu-probe's and the menu-stop probe's (`scripts/browser-probe --desktop bandmenu`, `menustop`).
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

vi.mock('../../api', async (importOriginal) => ({
  ...(await import('../../features/widgets/widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()),
  getLicensedBandPlan: async () => [],
}))

import { FtTierGroup, RadioLineWidget } from '../../features/widgets/ft/RadioLine'
import { FtFrameProvider } from '../../features/widgets/ft/ftFrame'
import { FrameInfoProvider } from '../../features/boards/BoardFrame'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../../features/widgets/widgets.testkit'
import { BandPicker } from '../BandPicker'
import { FrequencyControl } from '../FrequencyControl'
import { Menu } from './Menu'
import type { AppSnapshot } from '../../types'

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

/** The z-index the cascade gives a plain `.ui-menu`: every menu's, the FT two included. */
function menuZ(): number {
  const m = document.createElement('div')
  m.className = 'ui-menu'
  document.body.appendChild(m)
  const z = Number(css(m, 'z-index'))
  m.remove()
  return z
}

describe('the FT mode menu and the band menus open over Stop TX; every other menu keeps clear of it', () => {
  it('More modes ▾ opens below its button, untouched by the fit, at a menu\'s own z-index', async () => {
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
    expect(z, 'the FT mode menu stands where every menu stands, no higher').toBe(menuZ())
  })

  it('the FT radio line\'s band menu opens below its button, untouched by the fit, at a menu\'s own z-index', async () => {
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
    expect(Number(css(menu, 'z-index')), 'the FT band menu stands where every menu stands, no higher').toBe(menuZ())
  })

  /** The open band menu, dropped below its button and left alone by the fit. */
  async function droppedBelow() {
    const menu = await screen.findByRole('menu')
    expect(menu.classList.contains('band-menu'), 'premise: the menu opened is the band menu').toBe(true)
    expect(menu.getAttribute('data-side')).toBe('bottom')
    expect(menu.hasAttribute('data-over-stops')).toBe(true)
    expect(fits.started, 'the fit that moves a menu off the stop controls ran on a band menu').toEqual([])
  }

  it('the band menu of the cockpits and the shell (FrequencyControl) opens the same way', async () => {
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
    await droppedBelow()
  })

  it('the band menu of Phone and CW (BandPicker) opens the same way', async () => {
    const snap = { radio: { band: '20m', dialMhz: 14.2, sideband: 'USB', txAllowed: true } } as unknown as AppSnapshot
    const { container } = render(<BandPicker snap={snap} mode="phone" />)
    fireEvent.pointerDown(container.querySelector('.band-menu-trigger')!, { button: 0, ctrlKey: false })
    await droppedBelow()
  })

  it('any other menu (the control) still keeps clear', async () => {
    render(<Menu trigger={<button type="button">More</button>} items={[{ label: 'One', onSelect: () => {} }]} />)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }), { button: 0, ctrlKey: false })
    const menu = await screen.findByRole('menu')
    expect(menu.hasAttribute('data-over-stops')).toBe(false)
    expect(fits.started).toEqual([menu])
  })
})
