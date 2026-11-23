// @vitest-environment jsdom
//
// rvtx-2-ft-9 (TX review, step 2 chunk 9): HOUND VISIBLE WHEN ON. In the frame Hound's button is folded behind a
// menu (Radio ▾ at md/lg, More ▾ below); the strip's HOUND note must follow a toggle made there.
// (copied harness:) FT's rotor point-at target in the board frame, and the
// widget-selection bus clear on F4 / after-log. Items 4 and 5 of the chunk's TX list.
//   · framed: the rotor's "→ CALL" names the bus's station when one is selected, else App's selection;
//     the click points at exactly the call named on the button.
//   · F4 and the after-log clear empty the bus, so the rotor never keeps offering the cleared station;
//     the bus clear calls no frequency, TX or halt API.
//   · the pop-out (not framed): the bus never steers the rotor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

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



describe('Hound toggled from the frame is visible without opening a menu', () => {
  it('turning Hound on from the radio line menu shows the strip HOUND badge; off removes it', async () => {
    const h = handlers()
    let saved: Record<string, unknown> = { rotatorModel: 603, rotatorHost: '127.0.0.1', macros: { cwProfiles: [], activeCwProfile: 0 }, specialOp: 'none' }
    vi.mocked(api.getSettings).mockImplementation(async () => saved as never)
    vi.mocked(api.setSettings).mockImplementation(async (s: unknown) => { saved = s as Record<string, unknown>; return {} as never })
    render(cockpit(true, null, h))
    const badge = () => document.querySelectorAll('.cockpit-specialop-badge').length
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^More/ }).length).toBeGreaterThan(0))
    expect(badge()).toBe(0)
    const more = screen.getAllByRole('button', { name: /^More/ }).find((b) => b.classList.contains('rl-more') && !b.classList.contains('rl-more-modes'))!
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false })
    const hound = await screen.findByRole('menuitemcheckbox', { name: 'Hound' })
    fireEvent.click(hound)
    await waitFor(() => expect(saved.specialOp).toBe('hound'))
    await waitFor(() => expect(badge(), 'HOUND badge in the strip after turning Hound on').toBe(1), { timeout: 2000 })
    // The row stays open (a tick, not a command) and says it is on; off again takes the badge away.
    const again = await screen.findByRole('menuitemcheckbox', { name: 'Hound' })
    expect(again.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(again)
    await waitFor(() => expect(saved.specialOp).toBe('none'))
    await waitFor(() => expect(badge(), 'no HOUND badge after turning Hound off').toBe(0), { timeout: 2000 })
  })

  it('CONTROL: Hound already on at mount draws the strip HOUND badge (the badge can be seen in this harness)', async () => {
    const h = handlers()
    vi.mocked(api.getSettings).mockImplementation(async () => ({ macros: { cwProfiles: [], activeCwProfile: 0 }, specialOp: 'hound' }) as never)
    render(cockpit(true, null, h))
    await waitFor(() => expect(document.querySelectorAll('.cockpit-specialop-badge').length).toBe(1))
  })

  it('a Hound role saved while the screen was hidden is the one shown when it comes back', async () => {
    const h = handlers()
    let saved: Record<string, unknown> = { macros: { cwProfiles: [], activeCwProfile: 0 }, specialOp: 'none' }
    vi.mocked(api.getSettings).mockImplementation(async () => saved as never)
    const el = cockpit(true, null, h)
    const at = (active: boolean) => ({ ...el, props: { ...el.props, active } })
    const { rerender } = render(at(false))
    await waitFor(() => expect(api.getSettings).toHaveBeenCalled())
    expect(document.querySelectorAll('.cockpit-specialop-badge')).toHaveLength(0)
    // Settings turns Hound on while FT is hidden; FT comes back on screen.
    saved = { ...saved, specialOp: 'hound' }
    rerender(at(true))
    await waitFor(() => expect(document.querySelectorAll('.cockpit-specialop-badge')).toHaveLength(1))
  })

  it('KEYBOARD: the Hound button behind the menu can be reached from the keyboard', async () => {
    const h = handlers()
    vi.mocked(api.getSettings).mockImplementation(async () => ({ macros: { cwProfiles: [], activeCwProfile: 0 }, specialOp: 'none' }) as never)
    render(cockpit(true, null, h))
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^More/ }).length).toBeGreaterThan(0))
    const more = screen.getAllByRole('button', { name: /^More/ }).find((b) => b.classList.contains('rl-more') && !b.classList.contains('rl-more-modes'))!
    more.focus()
    fireEvent.keyDown(more, { key: 'Enter' })
    const hound = await screen.findByRole('menuitemcheckbox', { name: 'Hound' })
    const menu = hound.closest('[data-radix-menu-content]') as HTMLElement
    expect(menu).not.toBeNull()
    // Arrow keys move only between menu items: is Hound one?
    const items = Array.from(menu.querySelectorAll('[role^="menuitem"]'))
    // Tab inside the menu: does the menu cancel it (a browser then moves no focus)?
    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    ;(document.activeElement ?? menu).dispatchEvent(ev)
    const report = { active: (document.activeElement as HTMLElement)?.className, menuitems: items.length, houndIsItem: items.includes(hound), tabPrevented: ev.defaultPrevented }
    console.log('KEYBOARD-REPORT', JSON.stringify(report))
    expect(report.houndIsItem || !report.tabPrevented, JSON.stringify(report)).toBe(true)
  })
})
