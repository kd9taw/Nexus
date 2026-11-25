// @vitest-environment jsdom
//
// THE GEAR SENDS NOTHING. On every screen with a second row, on the air (TX enabled, keyed, tuning),
// the gear and its folded form (the Help menu's first item, where the row's line is full) open
// Settings and nothing else: no transmit handler of the row runs and no backend command is invoked.
// And the gear is every row's LAST fold, so it can never push the transmit buttons onto a second
// line: on a transmit row from md it leaves only past the slot timing's three levels.
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'

const invoke = vi.hoisted(() => vi.fn(async () => ({})))
const forceFit = vi.hoisted(() => ({ level: 0 }))
vi.mock('./useBarFit', async (orig) => {
  const m = await orig<typeof import('./useBarFit')>()
  return { ...m, useBarFit: () => forceFit.level }
})
import { ChromeBars, QUIET_RADIO } from './chrome.testkit'
import type { RadioStatus } from '../types'

vi.setConfig({ testTimeout: 15_000 })
afterEach(() => { cleanup(); forceFit.level = 0 })
beforeAll(() => {
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke }
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
})
const ON_AIR = { ...QUIET_RADIO, txEnabled: true, transmitting: true, rigKeyed: true, tuning: true } as unknown as RadioStatus
function txSpies() {
  return { onSetTxEnabled: vi.fn(), onSetTune: vi.fn(), onHaltTx: vi.fn(), onSetHoldTxFreq: vi.fn(), onSetTxEven: vi.fn(), onSetTxCycleAuto: vi.fn() }
}
const VIEWS = ['operate', 'chat', 'phone', 'cw', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs', 'logbook', 'awards', 'stats', 'needed', 'spots', 'dxped', 'fieldDay', 'pota', 'memories', 'program', 'sats'] as const

describe('the gear while transmitting', () => {
  it('opens Settings and sends nothing on every screen', () => {
    for (const view of VIEWS) {
      invoke.mockClear()
      const tx = txSpies()
      const onOpenSettings = vi.fn()
      render(<ChromeBars view={view} radio={ON_AIR} onOpenSettings={onOpenSettings} {...tx} />)
      const gear = document.querySelector<HTMLButtonElement>('.shell-gear')
      expect(gear, view).not.toBeNull()
      invoke.mockClear()
      fireEvent.click(gear!)
      expect(onOpenSettings, view).toHaveBeenCalledTimes(1)
      for (const [k, f] of Object.entries(tx)) expect(f, `${view} ${k}`).not.toHaveBeenCalled()
      expect(invoke, view).not.toHaveBeenCalled()
      cleanup()
    }
  })

  it('folded (the row\'s line full): Help\'s first item, by keyboard, opens the same landing and sends nothing, on every screen', async () => {
    const want = (view: string) => (view === 'operate' ? 'q65' : null)
    for (const view of VIEWS) {
      forceFit.level = 1
      const tx = txSpies()
      const onOpenSettings = vi.fn()
      render(<ChromeBars view={view} tier="Q65" radio={ON_AIR} onOpenSettings={onOpenSettings} {...tx} />)
      expect(document.querySelector('.shell-gear'), view).toBeNull()
      const help = screen.getByRole('button', { name: 'Help' })
      help.focus()
      fireEvent.keyDown(help, { key: 'Enter' })
      const items = await screen.findAllByRole('menuitem')
      expect(items[0].textContent, view).toMatch(/settings/i)
      invoke.mockClear()
      await act(async () => { fireEvent.keyDown(items[0], { key: 'Enter' }) })
      expect(onOpenSettings, view).toHaveBeenCalledTimes(1)
      if (want(view)) expect(onOpenSettings, view).toHaveBeenCalledWith(want(view))
      for (const [k, f] of Object.entries(tx)) expect(f, `${view} ${k}`).not.toHaveBeenCalled()
      expect(invoke, view).not.toHaveBeenCalled()
      cleanup()
    }
  })

  it('on a transmit row from md the gear leaves only past the timing\'s levels: at tight it is still a button', () => {
    document.documentElement.setAttribute('data-viewport', 'md')
    try {
      for (const view of ['logbook', 'fieldDay', 'pota'] as const) {
        forceFit.level = 3
        render(<ChromeBars view={view} onOpenSettings={() => {}} />)
        expect(document.querySelector('.shell-gear'), `${view} at tight`).not.toBeNull()
        cleanup()
        forceFit.level = 4
        render(<ChromeBars view={view} onOpenSettings={() => {}} />)
        expect(document.querySelector('.shell-gear'), `${view} past tight`).toBeNull()
        cleanup()
      }
    } finally {
      document.documentElement.removeAttribute('data-viewport')
    }
  })
})
