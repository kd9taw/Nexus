// @vitest-environment jsdom
//
// NOTHING OF FT'S TRANSMIT CHROME IS FULL-ONLY. Every control the Full strip and dock draw is, in the Simple layout,
// drawn or one named press away (the strip's ⋯, the dock's Tx ▴): by accessible name and by count, Simple with its
// sheets open holds at least what Full holds. And what Simple promises with no press is there with none.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { useRef, type ReactNode } from 'react'
import { OperateQsoStrip } from './OperateQsoStrip'
import { FtDock, dockDrawsMeters } from './FtDock'
import { FrameInfoProvider, useFrameInfo } from '../features/boards/BoardFrame'
import { FrameSheetsProvider, useFrameSheetsState } from '../features/boards/frameSheets'
import { useSimpleForm } from '../features/boards/simpleForm'
import type { BoardTier } from '../features/boards/boardGrid'
import { __resetLayoutForTests } from '../features/layout'
import { QSO, RADIO, machine, stripSpies } from './ftFull.fixture.testkit'
import { t } from '../i18n'

vi.mock('../api', () => {
  const ok = vi.fn(async () => ({}))
  return { dismissTxAlarm: ok, requestWindowAttention: ok, openQrzPage: ok }
})

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
  __resetLayoutForTests()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

const layout = (l: 'simple' | 'full') => {
  if (l === 'simple') localStorage.setItem('nexus-layout', 'simple')
  else localStorage.removeItem('nexus-layout')
  __resetLayoutForTests()
}

/** The strip as FT's frame draws it: the dock draws the meters where the frame says it does (components/ftScreen). */
function Strip() {
  const { tier } = useFrameInfo()
  const simple = useSimpleForm()
  return (
    <OperateQsoStrip
      qso={QSO}
      radio={RADIO}
      {...stripSpies()}
      skipTx1={false}
      nextSlotSec={7}
      rotor={<button type="button">Stop rotation</button>}
      telemetry={<button type="button">Larger meters</button>}
      power={<input type="range" aria-label="Drive" />}
      metersInDock={dockDrawsMeters(tier, simple)}
    />
  )
}
function Screen({ tier }: { tier: BoardTier }) {
  const ref = useRef<HTMLElement>(null)
  const sheets = useFrameSheetsState(ref)
  const wrap = (children: ReactNode) => (
    <FrameInfoProvider value={{ tier, width: 1264, widgets: new Set<string>(), fold: false }}>
      <FrameSheetsProvider value={sheets}>{children}</FrameSheetsProvider>
    </FrameInfoProvider>
  )
  return wrap(
    <main ref={ref}>
      <Strip />
      <div className="board-canvas" />
      <FtDock tx={machine()} qso={QSO} qsoMacros={[]} meters={<button type="button">Larger meters</button>} power={<input type="range" aria-label="Drive" />} onLog={() => {}} />
    </main>,
  )
}

/** Every control of the strip and the dock, by accessible name, with how many of each. */
function controls(root: ParentNode): Map<string, number> {
  const out = new Map<string, number>()
  for (const e of root.querySelectorAll<HTMLElement>('.cockpit-ftstrip button, .cockpit-ftstrip input, .ft-dock button, .ft-dock input')) {
    if (e.hasAttribute('data-sheet-button')) continue
    const name = (e.getAttribute('aria-label') ?? e.textContent ?? '').replace(/\s+/g, ' ').trim() || e.getAttribute('placeholder') || e.className
    out.set(name, (out.get(name) ?? 0) + 1)
  }
  return out
}
function read(l: 'simple' | 'full', tier: BoardTier, open: readonly string[] = []) {
  layout(l)
  const { container } = render(<Screen tier={tier} />)
  const union = controls(container)
  for (const id of open) {
    const b = container.querySelector<HTMLButtonElement>(`[data-sheet-button="${id}"]`)
    if (!b) continue
    fireEvent.click(b)
    for (const [n, c] of controls(container)) union.set(n, Math.max(union.get(n) ?? 0, c))
    fireEvent.click(b)
  }
  cleanup()
  return union
}
const missing = (full: Map<string, number>, simple: Map<string, number>) => [...full].filter(([n, c]) => (simple.get(n) ?? 0) < c).map(([n, c]) => `${n} ×${c} (Simple ${simple.get(n) ?? 0})`)

describe.each(['md', 'lg', 'xl'] as const)('at %s', (tier) => {
  it('every control of Full’s strip and dock is in Simple, drawn or behind ⋯ or Tx ▴, by name and count', () => {
    const full = read('full', tier)
    const simple = read('simple', tier, ['strip', 'tx'])
    expect(full.size).toBeGreaterThan(20)
    expect(missing(full, simple)).toEqual([])
  })

  it('the guard bites: with the sheets closed, Simple holds less than Full (control)', () => {
    const lost = missing(read('full', tier), read('simple', tier))
    expect(lost.some((l) => l.startsWith('Drive'))).toBe(true)
    expect(lost.some((l) => l.startsWith('Send'))).toBe(true)
  })
})

describe('what Simple promises with no press', () => {
  // Log QSO by the catalogue's own word for it (the strip's and the dock's one label).
  const PROMISED = ['TX On', 'Tune', 'ATU ON', 'Stop TX', 'Hold Tx', 'Call CQ', 'S&P', '↻', 'Stop rotation', t('operate.strip.log.label'), 'QRZ', 'Larger meters']

  it.each(['md', 'lg', 'xl'] as const)('%s: TX On/Off, Tune, ATU, Stop TX, Hold Tx, Call CQ, S&P, Resend, the rotator’s Stop, Log QSO and the meters are drawn', (tier) => {
    const simple = read('simple', tier)
    for (const name of PROMISED) expect(simple.get(name) ?? 0, name).toBeGreaterThanOrEqual(1)
  })

  it('md: the six Tx rows and Drive are NOT drawn until their press (they are the two sheets’)', () => {
    const simple = read('simple', 'md')
    for (const name of ['Tx 1', 'Tx 6', 'Drive', 'Send']) expect(simple.get(name) ?? 0, name).toBe(0)
  })

  it('xl: the six Tx rows are drawn in the dock with no press (the operator’s ruling); Drive is still the strip’s ⋯', () => {
    const simple = read('simple', 'xl')
    for (let n = 1; n <= 6; n++) expect(simple.get(`Tx ${n}`) ?? 0, `Tx ${n}`).toBe(1)
    expect(simple.get('Drive') ?? 0).toBe(0)
    expect(read('simple', 'xl', ['strip']).get('Drive')).toBe(1)
  })
})

describe('no board, option or stored record chooses the strip’s or the dock’s form', () => {
  /** The two forms on screen for a layout, whatever the board's settings say. */
  function forms(l: 'simple' | 'full', settings: Record<string, Record<string, string>> | undefined) {
    layout(l)
    function Host() {
      const ref = useRef<HTMLElement>(null)
      const sheets = useFrameSheetsState(ref)
      return (
        <FrameInfoProvider value={{ tier: 'md', width: 1264, widgets: new Set(['radioLine', 'waterfall', 'bandActivity', 'rxfreq']), fold: false, settings }}>
          <FrameSheetsProvider value={sheets}>
            <main ref={ref}>
              <Strip />
              <FtDock tx={machine()} qso={QSO} qsoMacros={[]} />
            </main>
          </FrameSheetsProvider>
        </FrameInfoProvider>
      )
    }
    const { container } = render(<Host />)
    const got = [container.querySelector('.cockpit-ftstrip')!.getAttribute('data-strip-form'), container.querySelector('.ft-dock')!.getAttribute('data-dock-form')]
    cleanup()
    return got
  }
  const EVERY_KEY = Object.fromEntries(['radioLine', 'waterfall', 'bandActivity', 'rxfreq', 'strip', 'dock', 'ftDock', 'txStrip', 'frame'].map((k) => [k, { form: 'compact' }]))
  const FULL_KEYS = Object.fromEntries(Object.keys(EVERY_KEY).map((k) => [k, { form: 'full' }]))
  const SIMPLE_KEYS = Object.fromEntries(Object.keys(EVERY_KEY).map((k) => [k, { form: 'simple' }]))

  it('Full: a board with `form` on every key draws Full’s strip and dock', () => {
    const plain = forms('full', undefined)
    expect(plain).toEqual(['two', 'two'])
    for (const s of [EVERY_KEY, FULL_KEYS, SIMPLE_KEYS]) expect(forms('full', s)).toEqual(plain)
  })

  it('Simple: no board setting takes the Simple forms away or changes them', () => {
    const plain = forms('simple', undefined)
    expect(plain).toEqual(['simple', 'simple'])
    for (const s of [EVERY_KEY, FULL_KEYS, SIMPLE_KEYS]) expect(forms('simple', s)).toEqual(plain)
  })
})
