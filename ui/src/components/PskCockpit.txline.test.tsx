// @vitest-environment jsdom
//
// THE PSK TX LINE — what this station is sending, which PSK lacked while RTTY had it (the
// operator asked for PSK's to match). The same line RTTY's cockpit draws (`KeyboardTxLine`),
// fed by PSK's own engine state (`txText` / `txKeyed` / `txCut`).
//
// What this pins, against the component that ships:
//   · the keyed part apart from what is still to go, and a stopped over's never-sent part;
//   · in the board frame it is the transmit strip's "going out" cell; in the plain cockpit it
//     sits in the dock's compose row — outside every pane either way, and no control at all;
//   · a station too old to send the fields leaves it empty instead of throwing.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import { PskCockpit } from './PskCockpit'
import type { AppSnapshot, PskState } from '../types'
import { ShellSlotHost } from '../shell/shellSlots'
import { panelsWith } from './stop-line.testkit'
import { PSK_PANEL_IDS, type PskPanelId } from '../features/panelState'
import { t } from '../i18n'

vi.setConfig({ testTimeout: 15_000 })

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

const IDLE: PskState = { armed: true, afcHz: 0, signal: false, centerHz: 1000, text: '', charConf: [], sending: false, latched: false, keyerError: null }
const state: { current: PskState } = { current: IDLE }

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getPskState: vi.fn(async () => state.current),
  getLicensedBandPlan: vi.fn(async () => []),
  pskArm: vi.fn(async () => state.current),
  pskAutoArm: vi.fn(async () => state.current),
  pskClear: vi.fn(async () => state.current),
  pskAfcReset: vi.fn(async () => state.current),
  pskNet: vi.fn(async () => state.current),
  pskSend: vi.fn(async () => state.current),
  pskSetLatched: vi.fn(async () => state.current),
  pskSetMode: vi.fn(async () => state.current),
  pskType: vi.fn(async () => state.current),
  pskStop: vi.fn(async () => state.current),
  haltTx: vi.fn(async () => ({})),
  getCallStats: vi.fn(async () => null),
}))
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()) }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./RotorStrip', () => ({ RotorStrip: () => null }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))

afterEach(cleanup)

const snap = {
  mycall: 'KD9TAW',
  radio: { dialMhz: 14.07, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, txAllowed: true, atu: null },
} as unknown as AppSnapshot

async function show(over: Partial<PskState>, { framed = true, removed = [] as PskPanelId[] } = {}) {
  state.current = { ...IDLE, ...over }
  render(
    <>
      <ShellSlotHost name="boardTools" className="board-tools-host" />
      <PskCockpit snap={snap} active framed={framed} panels={panelsWith<PskPanelId>(removed)} onSetTxEnabled={() => {}} />
    </>,
  )
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0))
  })
}

const line = () => document.querySelector('.rtty-txline') as HTMLElement
const plate = () => line().querySelector('.rtty-txline-plate')?.textContent
/** A part's visible text — the screen-reader label inside it excluded. */
const part = (cls: string) => {
  const el = line().querySelector(`.${cls}`)
  if (!el) return null
  return [...el.childNodes]
    .filter((n) => !(n instanceof HTMLElement && n.classList.contains('sr-only')))
    .map((n) => n.textContent)
    .join('')
}

const OVER = 'CQ CQ DE KD9TAW KD9TAW K'

describe('PSK TX line', () => {
  it('shows the over going out, the keyed part apart from what is still to go', async () => {
    await show({ sending: true, txText: OVER, txKeyed: 6, txCut: false })
    expect(document.querySelectorAll('.rtty-txline').length).toBe(1)
    expect(plate()).toBe(t('rtty.txline.sending'))
    expect(line().classList.contains('live')).toBe(true)
    expect(part('rtty-txline-keyed')).toBe('CQ CQ ')
    expect(part('rtty-txline-pending')).toBe('DE KD9TAW KD9TAW K')
    expect(line().querySelector('.rtty-txline-unsent')).toBeNull()
    // PSK's transcript keeps no sent marks, so its tooltip does not promise one.
    expect(line().getAttribute('title')).toBe(t('psk.txline.title'))
  })

  it('keeps the last over once the air is quiet, all of it gone', async () => {
    await show({ sending: false, txText: OVER, txKeyed: OVER.length, txCut: false })
    expect(plate()).toBe(t('rtty.txline.sent'))
    expect(part('rtty-txline-keyed')).toBe(OVER)
    expect(line().querySelector('.rtty-txline-pending')).toBeNull()
  })

  it('marks what a Stop kept off the air', async () => {
    await show({ sending: false, txText: OVER, txKeyed: 6, txCut: true })
    expect(plate()).toBe(t('rtty.txline.stopped'))
    expect(part('rtty-txline-keyed')).toBe('CQ CQ ')
    expect(part('rtty-txline-unsent')).toBe('DE KD9TAW KD9TAW K')
    expect(line().querySelector('.rtty-txline-pending')).toBeNull()
  })

  it('is empty before the first over — and for a station too old to send the fields', async () => {
    await show({})
    expect(plate()).toBe('TX')
    expect(line().textContent).toContain(t('rtty.txline.empty'))
  })

  it('stands in the transmit strip’s going-out cell in the board frame, outside every pane, and is no control', async () => {
    await show({ sending: true, txText: OVER, txKeyed: 6 }, { removed: [...PSK_PANEL_IDS] })
    const el = line()
    expect(el.closest('.cockpit-txstrip .dstrip-out')).not.toBeNull()
    expect(el.closest('.pane-frame, [data-widget]')).toBeNull()
    expect(el.querySelectorAll('button, input, textarea, select, a, [tabindex]').length).toBe(0)
    expect(el.hasAttribute('tabindex')).toBe(false)
  })

  it('sits in the dock’s compose row in the plain cockpit, before the compose field', async () => {
    await show({ sending: true, txText: OVER, txKeyed: 6 }, { framed: false, removed: [...PSK_PANEL_IDS] })
    const el = line()
    expect(el.parentElement?.classList.contains('cw-send')).toBe(true)
    expect(el.closest('.cockpit-txdock')).not.toBeNull()
    expect(el.closest('.pane-frame')).toBeNull()
    const compose = el.parentElement!.querySelector('input, textarea')!
    expect(el.compareDocumentPosition(compose) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
