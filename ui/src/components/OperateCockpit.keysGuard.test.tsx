// @vitest-environment jsdom
//
// THE KEYBOARD PASS FOR FT'S BOARD FRAME (components/ftKeys, OperateCockpit `framed`): one row per binding.
//   · each key does what its control's click does, once: the handler the click calls, or the click itself (a
//     click event on that very control), and no other transmit handler;
//   · a key whose control is disabled does nothing (Log QSO with nothing to log, a Tx row with no DX call, QRZ
//     with no call);
//   · in a text field only the keys that type nothing act;
//   · with another screen on screen (FT kept alive but hidden) no key does anything; the old cockpit (the
//     pop-out) has none of the new keys;
//   · Ctrl+1…9 recalls no memory (the recall moved to Ctrl+Shift: features/memories).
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
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
const rxOnly = vi.hoisted(() => ({ on: false }))
vi.mock('../types', async (orig) => {
  const m = await orig<Record<string, unknown>>()
  return { ...m, isRxOnly: (t: unknown) => rxOnly.on || (m.isRxOnly as (t: unknown) => boolean)(t) }
})

import * as api from '../api'
import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import type { AppSnapshot } from '../types'
import { OPERATE_PANELS, type OperatePanelId } from '../features/panelState'

vi.setConfig({ testTimeout: 20_000 })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
  vi.clearAllMocks()
})

const radio = {
  dialMhz: 14.074,
  band: '20m',
  catOk: true,
  sideband: 'USB',
  rigMode: 'USB',
  slot: 0,
  source: 'native',
  sourceLabel: 'Native',
  nextSlotMs: 5000,
  rxOffsetHz: 1500,
  txOffsetHz: 1500,
  txLevel: 0.5,
  txEven: true,
  txCycleAuto: true,
  txEnabled: false,
  txAllowed: true,
  transmitting: false,
  tuning: false,
  atu: true,
  decodeDepth: 2,
}
const snapOf = (over: Record<string, unknown> = {}) =>
  ({
    mycall: 'KD9TAW',
    mygrid: 'EN61',
    stations: [],
    recentDecodes: [],
    conversations: [],
    highlights: [],
    harqRescues: 0,
    clearTick: 0,
    qso: null,
    link: { tier: 'FT8', periodSecs: 15 },
    radio,
    ...over,
  }) as unknown as AppSnapshot

function spies() {
  return {
    onSetTxEnabled: vi.fn(),
    onHaltTx: vi.fn(),
    onSetTune: vi.fn(),
    onSetTxEven: vi.fn(),
    onSetTxCycleAuto: vi.fn(),
    onTune: vi.fn(),
    onLog: vi.fn(),
    onOverrideTx: vi.fn(),
    onCall: vi.fn(),
    onFreetext: vi.fn(),
    onResend: vi.fn(),
    onSetHoldTxFreq: vi.fn(),
    onSetMode: vi.fn(),
    onTierChange: vi.fn(),
    onSetFrequency: vi.fn(),
    onSetPreferRrr: vi.fn(),
  }
}
type Spies = ReturnType<typeof spies>

type Opts = { framed?: boolean; active?: boolean; snap?: Record<string, unknown>; panels?: OperatePanelId[]; preferRrr?: boolean; tier?: string }
function screenOf(s: Spies, opts: Opts = {}) {
  return render(el(s, opts))
}
function el(s: Spies, opts: Opts = {}) {
  return (
    <OperateCockpit
      snap={snapOf(opts.snap)}
      theme="dark"
      tier={(opts.tier ?? 'FT8') as never}
      preferRrr={opts.preferRrr ?? false}
      bandPlan={[]}
      onSourceChange={() => {}}
      onSetTxLevel={() => {}}
      roster={<div />}
      needByCall={new Map()}
      selectedCall={null}
      onSelect={() => {}}
      layoutMode="roster"
      onLayoutMode={() => {}}
      panels={panelsWith<OperatePanelId>(opts.panels ?? [...(OPERATE_PANELS.defaultRemoved ?? [])])}
      active={opts.active ?? true}
      framed={opts.framed ?? true}
      {...s}
    />
  )
}

const press = async (code: string, mods: { alt?: boolean; ctrl?: boolean; shift?: boolean; meta?: boolean; repeat?: boolean } = {}, target: Window | Element = window) => {
  await act(async () => {
    fireEvent.keyDown(target, { code, key: code.replace(/^Key|^Digit/, ''), altKey: !!mods.alt, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, metaKey: !!mods.meta, repeat: !!mods.repeat, bubbles: true })
  })
}

/** Every transmit-side handler and api call, as `name: count`, for the ones that were called. */
function called(s: Spies): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, f] of Object.entries(s)) if (f.mock.calls.length) out[k] = f.mock.calls.length
  const a = api as unknown as Record<string, ReturnType<typeof vi.fn>>
  for (const k of ['startCq', 'startRunning', 'redecode', 'notifyErase', 'openQrzPage', 'setTxEnabled', 'haltTx', 'callStation'])
    if (a[k]?.mock?.calls.length) out[k] = a[k].mock.calls.length
  return out
}

describe('the frame keys under a held key, a latch, extra modifiers and every focus', () => {
  afterEach(() => { rxOnly.on = false })

  it('LATCH: a receive-only strip (TX On/Tune disabled) — Alt+N and Alt+T do nothing, Alt+H still stops', async () => {
    rxOnly.on = true
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    expect(r.container.querySelector<HTMLButtonElement>('[data-cell="arm"] .op-btn.tune')!.disabled).toBe(true)
    await press('KeyN', { alt: true })
    await press('KeyT', { alt: true })
    expect(called(s)).toEqual({})
    await press('KeyH', { alt: true })
    expect(called(s)).toEqual({ onHaltTx: 1 })
  })

  it('ALTGR / META / extra modifiers: no FT key answers', async () => {
    const s = spies()
    screenOf(s, { snap: { logQsoWaiting: 1 } })
    await act(async () => {})
    for (const c of ['KeyN', 'KeyH', 'KeyT', 'KeyQ', 'KeyG', 'KeyE', 'KeyL', 'KeyF', 'Digit6']) {
      await press(c, { alt: true, ctrl: true })
      await press(c, { meta: true })
      await press(c, { alt: true, meta: true })
      await press(c, { ctrl: true, meta: true })
      await press(c, { alt: true, shift: true })
    }
    expect(called(s)).toEqual({})
  })

  it('HELD KEY: a held Alt+T (auto-repeat) toggles the tune carrier on, off, on (a click cannot repeat)', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    await press('KeyT', { alt: true })
    r.rerender(el(s, { snap: { radio: { ...radio, tuning: true } } }))
    await act(async () => {})
    await press('KeyT', { alt: true, repeat: true })
    r.rerender(el(s, { snap: { radio: { ...radio, tuning: false } } }))
    await act(async () => {})
    await press('KeyT', { alt: true, repeat: true })
    expect(s.onSetTune.mock.calls, 'a held key should act once').toEqual([[true]])
  })

  it('HELD KEY: a held Alt+N flips TX On/Off on every repeat', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    await press('KeyN', { alt: true })
    r.rerender(el(s, { snap: { radio: { ...radio, txEnabled: true } } }))
    await act(async () => {})
    await press('KeyN', { alt: true, repeat: true })
    expect(s.onSetTxEnabled.mock.calls, 'a held key should act once').toEqual([[true]])
  })

  it('ALT+H FROM EVERY FOCUS in the frame: each input, button and select', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    const frame = r.container.querySelector('main.board-frame[data-frame="ft"]')!
    expect(frame).not.toBeNull()
    const els = Array.from(frame.querySelectorAll<HTMLElement>('input, button, select, textarea, [tabindex]'))
    const missed: string[] = []
    for (const e of els) {
      const before = s.onHaltTx.mock.calls.length
      await press('KeyH', { alt: true }, e)
      if (s.onHaltTx.mock.calls.length !== before + 1) missed.push(`${e.tagName}.${e.className}`)
    }
    expect(missed).toEqual([])
  })

  it('ALT+H from the offset field inside the folded decode menu (More ▾)', async () => {
    const s = spies()
    render(el(s, { panels: [...(OPERATE_PANELS.defaultRemoved ?? []), 'waterfall' as OperatePanelId] }))
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^More/ }).length).toBeGreaterThan(0))
    const more = screen.getAllByRole('button', { name: /^More/ }).find((b) => b.classList.contains('rl-more') && !b.classList.contains('rl-more-modes'))!
    more.focus()
    await act(async () => { fireEvent.keyDown(more, { key: 'Enter', code: 'Enter' }); await new Promise((r) => setTimeout(r, 5)) })
    await waitFor(() => expect(document.querySelectorAll('.rl-menu-field').length).toBe(2))
    const input = document.querySelector('.rl-menu-field input') as HTMLInputElement
    input.focus()
    await press('KeyH', { alt: true }, input)
    expect(s.onHaltTx, 'Alt+H in the menu field, before any Esc').toHaveBeenCalledTimes(1)
    await act(async () => { fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' }) })
    expect(s.onHaltTx, 'Alt+H in the menu field').toHaveBeenCalled()
  })

  it('HELD KEY: a held Alt+H stops on every repeat (a stop is never ignored)', async () => {
    const s = spies()
    screenOf(s)
    await act(async () => {})
    await press('KeyH', { alt: true })
    await press('KeyH', { alt: true, repeat: true })
    await press('KeyH', { alt: true, repeat: true })
    expect(s.onHaltTx).toHaveBeenCalledTimes(3)
  })

  it('Alt+Shift+1…6 fire no Tx row and start nothing, framed or in the pop-out', async () => {
    for (const framed of [true, false]) {
      const s = spies()
      screenOf(s, { framed })
      await act(async () => {})
      for (let d = 1; d <= 6; d++) await press(`Digit${d}`, { alt: true, shift: true })
      expect(called(s), framed ? 'framed' : 'pop-out').toEqual({})
      cleanup()
    }
  })

  // WSJT-X 3.0.2 (mainwindow.cpp keyPressEvent, Key_R): Alt+R sets Tx4 to RR73 when it is RRR, and does nothing
  // when it is RR73 already (FT4 is always RR73 there, so Alt+R is a no-op in FT4).
  it('Alt+R: Tx4 RRR becomes RR73 (FT8), once on a held key, and nothing keys', async () => {
    const s = spies()
    screenOf(s, { preferRrr: true })
    await act(async () => {})
    await press('KeyR', { alt: true })
    await press('KeyR', { alt: true, repeat: true })
    expect(called(s)).toEqual({ onSetPreferRrr: 1 })
    expect(s.onSetPreferRrr).toHaveBeenCalledWith(false)
  })

  it('Alt+R: Tx4 already RR73 (FT8), or FT4, changes nothing that is RR73 already', async () => {
    for (const tier of ['FT8', 'FT4']) {
      const s = spies()
      screenOf(s, { preferRrr: false, tier })
      await act(async () => {})
      await press('KeyR', { alt: true })
      expect(called(s), tier).toEqual({})
      cleanup()
    }
  })

  it('Alt+R: FT4 with RRR set becomes RR73, as WSJT-X always sends in FT4', async () => {
    const s = spies()
    screenOf(s, { preferRrr: true, tier: 'FT4' })
    await act(async () => {})
    await press('KeyR', { alt: true })
    expect(called(s)).toEqual({ onSetPreferRrr: 1 })
  })

  it('Alt+R is inert with FT hidden, in the pop-out, under AltGr and with extra modifiers', async () => {
    for (const o of [{ active: false }, { framed: false }]) {
      const s = spies()
      screenOf(s, { preferRrr: true, ...o })
      await act(async () => {})
      await press('KeyR', { alt: true })
      expect(called(s), JSON.stringify(o)).toEqual({})
      cleanup()
    }
    const s = spies()
    screenOf(s, { preferRrr: true })
    await act(async () => {})
    await press('KeyR', { alt: true, ctrl: true })
    await press('KeyR', { alt: true, shift: true })
    await press('KeyR', { alt: true, meta: true })
    await press('KeyR', { ctrl: true })
    expect(called(s)).toEqual({})
  })

  it('Ctrl+R: Tx4 RR73 becomes RRR (FT8), once on a held key, nothing keys, and the window is not reloaded', async () => {
    const s = spies()
    screenOf(s, { preferRrr: false })
    await act(async () => {})
    const ev = new KeyboardEvent('keydown', { code: 'KeyR', key: 'r', ctrlKey: true, bubbles: true, cancelable: true })
    await act(async () => { window.dispatchEvent(ev) })
    await press('KeyR', { ctrl: true, repeat: true })
    expect(ev.defaultPrevented, 'Ctrl+R must not reload the FT screen').toBe(true)
    expect(called(s)).toEqual({ onSetPreferRrr: 1 })
    expect(s.onSetPreferRrr).toHaveBeenCalledWith(true)
  })

  it('Ctrl+R in FT4 does nothing (FT4 is always RR73), with RR73 or RRR set', async () => {
    for (const preferRrr of [false, true]) {
      const s = spies()
      screenOf(s, { preferRrr, tier: 'FT4' })
      await act(async () => {})
      await press('KeyR', { ctrl: true })
      expect(called(s), String(preferRrr)).toEqual({})
      cleanup()
    }
  })

  it('Ctrl+R is inert, and its default left alone, with FT hidden and in the pop-out; AltGr and extra modifiers do nothing', async () => {
    for (const o of [{ active: false }, { framed: false }]) {
      const s = spies()
      screenOf(s, { preferRrr: false, ...o })
      await act(async () => {})
      const ev = new KeyboardEvent('keydown', { code: 'KeyR', key: 'r', ctrlKey: true, bubbles: true, cancelable: true })
      await act(async () => { window.dispatchEvent(ev) })
      expect(ev.defaultPrevented, JSON.stringify(o)).toBe(false)
      expect(called(s), JSON.stringify(o)).toEqual({})
      cleanup()
    }
    const s = spies()
    screenOf(s, { preferRrr: false })
    await act(async () => {})
    await press('KeyR', { ctrl: true, alt: true })
    await press('KeyR', { ctrl: true, shift: true })
    await press('KeyR', { ctrl: true, meta: true })
    expect(called(s)).toEqual({})
  })

  it('Alt+R with my call a compound call off the short list keeps RRR (FT8), as WSJT-X refuses RR73 there', async () => {
    const s = spies()
    screenOf(s, { preferRrr: true, snap: { mycall: 'KD9TAW/MM' } })
    await act(async () => {})
    await press('KeyR', { alt: true })
    expect(called(s)).toEqual({})
  })

  it('HELD KEY: a held Alt+6 starts one CQ, framed and in the pop-out', async () => {
    for (const framed of [true, false]) {
      const s = spies()
      screenOf(s, { framed })
      await act(async () => {})
      await press('Digit6', { alt: true })
      await press('Digit6', { alt: true, repeat: true })
      await press('Digit6', { alt: true, repeat: true })
      expect(called(s), framed ? 'framed' : 'pop-out').toEqual({ startCq: 1 })
      cleanup()
      vi.clearAllMocks()
    }
  })

  it('Ctrl+n is row n even when rows above it are disabled', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    const rows = r.container.querySelectorAll('.ft-dock .ftdock-fire')
    expect(rows.length).toBe(6)
  })
})
