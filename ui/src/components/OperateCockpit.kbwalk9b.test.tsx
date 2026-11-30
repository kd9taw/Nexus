// @vitest-environment jsdom
//
// rvtx-2-ft-9b (TX review, step 2 chunk 9): FT's rotor point-at target in the board frame, and the
// widget-selection bus clear on F4 / after-log. Items 4 and 5 of the chunk's TX list.
//   · framed: the rotor's "→ CALL" names the bus's station when one is selected, else App's selection;
//     the click points at exactly the call named on the button.
//   · F4 and the after-log clear empty the bus, so the rotor never keeps offering the cleared station;
//     the bus clear calls no frequency, TX or halt API.
//   · the pop-out (not framed): the bus never steers the rotor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))

import * as api from '../api'
import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { clearWidgetSelection } from '../features/widgets/selectionBus'
import type { AppSnapshot } from '../types'
import { OPERATE_PANELS, type OperatePanelId } from '../features/panelState'

vi.setConfig({ testTimeout: 15_000 })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
  clearWidgetSelection()
  vi.clearAllMocks()
  vi.mocked(api.readRotator).mockResolvedValue(212 as never)
  vi.mocked(api.getSettings).mockResolvedValue({ rotatorModel: 603, rotatorHost: '127.0.0.1', macros: { cwProfiles: [], activeCwProfile: 0 } } as never)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
  clearWidgetSelection()
})

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', rigMode: 'USB', slot: 0, source: 'native',
  sourceLabel: 'Native', nextSlotMs: 5000, rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, txEven: true,
  txCycleAuto: true, txEnabled: true, txAllowed: true, transmitting: false, tuning: false, atu: true, decodeDepth: 2,
}
const snap = {
  mycall: 'KD9TAW', mygrid: 'EN61', stations: [], recentDecodes: [], conversations: [], highlights: [],
  harqRescues: 0, clearTick: 0, qso: null, link: { tier: 'FT8', periodSecs: 15 }, radio,
} as unknown as AppSnapshot

const handlers = () => ({
  onSetFrequency: vi.fn(), onTune: vi.fn(), onCall: vi.fn(), onSetTxLevel: vi.fn(), onSetMode: vi.fn(),
  onSetTxEven: vi.fn(), onSetTxCycleAuto: vi.fn(), onResend: vi.fn(), onFreetext: vi.fn(), onLog: vi.fn(),
  onOverrideTx: vi.fn(), onHaltTx: vi.fn(), onSetTxEnabled: vi.fn(), onSetTune: vi.fn(), onSetHoldTxFreq: vi.fn(),
  onClearSelection: vi.fn(),
})

function cockpit(framed: boolean, selectedCall: string | null, h: ReturnType<typeof handlers>, dxClearTick = 0) {
  return (
    <OperateCockpit
      snap={snap}
      theme="dark"
      tier="FT8"
      onTierChange={() => {}}
      bandPlan={[]}
      onSourceChange={() => {}}
      {...h}
      dxClearTick={dxClearTick}
      roster={<div />}
      needByCall={new Map()}
      selectedCall={selectedCall}
      onSelect={() => {}}
      layoutMode="roster"
      onLayoutMode={() => {}}
      panels={panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])])}
      active
      framed={framed}
    />
  )
}




const press = async (el: Element, key: string) => {
  fireEvent.keyDown(el, { key, code: key === ' ' ? 'Space' : key })
  await act(async () => { await new Promise((r) => setTimeout(r, 5)) })
}
const focused = () => document.activeElement as HTMLElement
const label = (el: HTMLElement) => `${el.getAttribute('role')}:${(el.textContent || '').replace(/\s+/g, ' ').trim()}`

describe('rvtx-2-ft-9b KEYBOARD WALK: every folded tool by keyboard alone', () => {
  for (const openKey of ['Enter', ' ']) {
    it(`opens with ${JSON.stringify(openKey)}, arrows to every row, Space/Enter toggle Hound with state announced, Companion and Spot activate`, async () => {
      let saved: Record<string, unknown> = { macros: { cwProfiles: [], activeCwProfile: 0 }, specialOp: 'none' }
      vi.mocked(api.getSettings).mockImplementation(async () => saved as never)
      vi.mocked(api.setSettings).mockImplementation(async (s: unknown) => { saved = s as Record<string, unknown>; return {} as never })
      const h = handlers()
      const onSourceChange = vi.fn()
      render(cloneWith(cockpit(true, null, h), { onSourceChange }))
      await waitFor(() => expect(screen.getAllByRole('button', { name: /^More/ }).length).toBeGreaterThan(0))
      const more = screen.getAllByRole('button', { name: /^More/ }).find((b) => b.classList.contains('rl-more') && !b.classList.contains('rl-more-modes'))!
      more.focus()
      await press(more, openKey)
      await waitFor(() => expect(focused().getAttribute('role') ?? '').toMatch(/^menuitem/))
      // Walk with ArrowDown until a row repeats.
      const seen: string[] = []
      for (let i = 0; i < 30; i++) {
        const l = label(focused())
        if (seen.includes(l)) break
        seen.push(l)
        await press(focused(), 'ArrowDown')
      }
      console.log('WALK', JSON.stringify(seen))
      for (const n of [/Hound/, /Record/i, /Native/, /Companion/, /Spot/i]) expect(seen.some((s) => n.test(s)), String(n)).toBe(true)
      const goTo = async (n: RegExp) => {
        await press(focused(), 'Home')
        for (let i = 0; i < 30 && !n.test(label(focused())); i++) await press(focused(), 'ArrowDown')
        expect(label(focused())).toMatch(n)
        return focused()
      }
      const badge = () => document.querySelectorAll('.cockpit-specialop-badge').length
      let hound = await goTo(/Hound/)
      expect(hound.getAttribute('aria-checked')).toBe('false')
      await press(hound, ' ')
      await waitFor(() => expect(saved.specialOp).toBe('hound'))
      await waitFor(() => expect(badge()).toBe(1))
      hound = screen.getByRole('menuitemcheckbox', { name: 'Hound' })
      expect(hound.getAttribute('aria-checked')).toBe('true')
      expect(document.querySelector('[data-radix-menu-content]'), 'menu stays open after a tick').not.toBeNull()
      hound.focus()
      await press(hound, 'Enter')
      await waitFor(() => expect(saved.specialOp).toBe('none'))
      await waitFor(() => expect(badge()).toBe(0))
      expect(screen.getByRole('menuitemcheckbox', { name: 'Hound' }).getAttribute('aria-checked')).toBe('false')
      const comp = await goTo(/Companion/)
      expect(comp.getAttribute('aria-checked')).toBe('false')
      await press(comp, 'Enter')
      expect(onSourceChange).toHaveBeenCalledWith('companion')
      const spot = await goTo(/Spot/i)
      await press(spot, 'Enter')
      await screen.findByRole('dialog')
      for (const k of ['onSetFrequency', 'onTune', 'onHaltTx', 'onSetTxEnabled', 'onSetTune', 'onOverrideTx', 'onCall', 'onLog'] as const)
        expect(h[k], k).not.toHaveBeenCalled()
    })
  }
})

describe('rvtx-2-ft-9b KEYBOARD: decode tools folded into More (no waterfall)', () => {
  it('depth radios, both offset fields and Decode are rows; Enter on an offset row puts the caret in its field; typing + Enter commits via onTune only', async () => {
    const h = handlers()
    const el = cockpit(true, null, h)
    render(cloneWith(el, { panels: panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? []), 'waterfall' as OperatePanelId]) }))
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^More/ }).length).toBeGreaterThan(0))
    const more = screen.getAllByRole('button', { name: /^More/ }).find((b) => b.classList.contains('rl-more') && !b.classList.contains('rl-more-modes'))!
    more.focus()
    await press(more, 'Enter')
    await waitFor(() => expect(focused().getAttribute('role') ?? '').toMatch(/^menuitem/))
    const seen: string[] = []
    for (let i = 0; i < 30; i++) {
      const l = label(focused())
      if (seen.includes(l)) break
      seen.push(l)
      await press(focused(), 'ArrowDown')
    }
    console.log('WALK-DECODE', JSON.stringify(seen))
    const field = Array.from(document.querySelectorAll('.rl-menu-field')) as HTMLElement[]
    expect(field.length, 'offset rows').toBe(2)
    await press(focused(), 'Home')
    for (let i = 0; i < 30 && !focused().classList.contains('rl-menu-field'); i++) await press(focused(), 'ArrowDown')
    const row = focused()
    expect(row.classList.contains('rl-menu-field')).toBe(true)
    await press(row, 'Enter')
    const input = row.querySelector('input')!
    expect(document.activeElement).toBe(input)
    fireEvent.change(input, { target: { value: '1234' } })
    await press(input, 'Enter')
    fireEvent.blur(input)
    await waitFor(() => expect(h.onTune).toHaveBeenCalled())
    console.log('ONTUNE', JSON.stringify(h.onTune.mock.calls))
    for (const k of ['onSetFrequency', 'onHaltTx', 'onSetTxEnabled', 'onSetTune', 'onOverrideTx', 'onCall', 'onLog'] as const)
      expect(h[k], k).not.toHaveBeenCalled()
  })
})

function cloneWith(el: ReturnType<typeof cockpit>, extra: Record<string, unknown>) {
  return { ...el, props: { ...(el.props as object), ...extra } } as typeof el
}
