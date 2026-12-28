// @vitest-environment jsdom
//
// THE SIGNALS IN FT'S FEEDS (features/widgets/ft/ftSignals.css, features/signalOrder):
//   · inside the frame's provider every FT feed marks a row with the meaning that colours it, in the highlight
//     list's order, and a switch in the list re-marks it; outside one no row is marked (the old cockpit's look);
//   · the sheet, computed: in the frame the meaning's tokens win a row's bar and wash over the old need and CQ
//     tints, Classic's fill wins only under `data-highlight='classic'`, a row no meaning colours is neutral, and
//     the sheet declares colours only, so switching looks moves no box;
//   · the Classic switch in Settings reaches the frame at once (one list per window).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

vi.mock('../../../api', async (importOriginal) => (await import('../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { WidgetView } from '../WidgetView'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../widgets.testkit'
import { FtFrameProvider } from './ftFrame'
import { SignalOrderProvider, useHighlightOrder } from '../../signalOrder'
import { useSignalHighlights } from '../../signalHighlights'
import { parseRules, winnerAt, type El } from '../../../cssCascade'
import { SettingsHighlights } from '../../../components/SettingsHighlights'
import { BoardFrame } from '../../boards/BoardFrame'
import { WIDGET_CATALOG } from '../registry'
import { FT_ROSTER_BOARD, renderFtWidget } from './ftBoards'
import { EN } from '../../../i18n/en'

vi.setConfig({ testTimeout: 60_000 })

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
})

/** The widgets drawn in a frame that colours by the signals, with the list's own order. */
function Framed({ ids, signals = true }: { ids: string[]; signals?: boolean }) {
  const order = useHighlightOrder()
  const body = ids.map((id) => <WidgetView key={id} id={id} instance={`frame.${id}`} />)
  return <FtFrameProvider actions={{ onCall: () => {} }}>{signals ? <SignalOrderProvider value={order}>{body}</SignalOrderProvider> : body}</FtFrameProvider>
}
const marks = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-signal]')].map((e) => `${e.className.split(' ')[0]}:${e.dataset.signal}`)

describe('the feeds mark their rows inside the frame only', () => {
  it('a new band and a CQ: the decode windows, the roster and Needed mark the new band, which the standard ranks first', async () => {
    let r!: ReturnType<typeof render>
    await act(async () => {
      r = render(<Framed ids={['bandActivity', 'callRoster', 'neededBand', 'stations']} />)
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    const m = marks(r.container)
    expect(m).toContain('decode-row:new-dxcc-band')
    expect(m).toContain('or-row:new-dxcc-band')
    expect(m).toContain('nb-card:new-dxcc-band')
    expect(m).toContain('station-card:new-dxcc-band')
  })

  it('a switch in the list re-marks them: with the new band off the CQ colours the decode', async () => {
    let list!: ReturnType<typeof useSignalHighlights>
    function Switch() {
      list = useSignalHighlights()
      return null
    }
    let r!: ReturnType<typeof render>
    await act(async () => {
      r = render(
        <>
          <Switch />
          <Framed ids={['bandActivity', 'callRoster']} />
        </>,
      )
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    await act(async () => list.setEnabled('new-dxcc-band', false))
    const m = marks(r.container)
    expect(m).toContain('decode-row:cq')
    // The roster carries no CQ meaning: with its need switched off no meaning colours its row.
    expect(m.filter((x) => x.startsWith('or-row'))).toEqual([])
  })

  it('outside the frame’s provider nothing is marked', async () => {
    let r!: ReturnType<typeof render>
    await act(async () => {
      r = render(<Framed ids={['bandActivity', 'callRoster', 'neededBand', 'stations']} signals={false} />)
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    expect(r.container.querySelector('.decode-row'), 'the feed drew no row: the check reads nothing').not.toBeNull()
    expect(marks(r.container)).toEqual([])
  })
})

describe('the sheet, computed', () => {
  const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const sheet = (rel: string) => readFileSync(resolve(process.cwd(), 'src', rel), 'utf8')
  const STYLES = sheet('styles.css')
  const SIGNALS = sheet('features/widgets/ft/ftSignals.css')
  const NEEDED = sheet('features/widgets/ft/neededBand.css')
  const order = { n: 0 }
  const OURS = parseRules(blank(SIGNALS), { n: 1e6 })
  const RULES = [...parseRules(blank(STYLES), order), ...parseRules(blank(NEEDED), { n: 5e5 }), ...OURS]
  const frame = (classic: boolean): El => ({ tag: 'main', classes: ['board-frame'], attrs: { 'data-frame': 'ft', ...(classic ? { 'data-highlight': 'classic' } : {}) } })
  const row = (classes: string[], signal?: string): El => ({ tag: 'div', classes, attrs: signal ? { 'data-signal': signal } : {} })
  const fromOurs = (w: ReturnType<typeof winnerAt>) => (w ? OURS.includes(w.rule) : false)

  it('in the frame a decode row’s bar and wash are its meaning’s, over the old need tint; Classic’s fill only under Classic', () => {
    const r = row(['decode-row', 'need-entity'], 'new-dxcc')
    const calmBg = winnerAt(RULES, 'dark', [frame(false), r], 'background', 'background-color')!
    expect(fromOurs(calmBg)).toBe(true)
    expect(calmBg.value).toBe('var(--sig-wash, transparent)')
    expect(winnerAt(RULES, 'dark', [frame(false), r], 'border-left-color', 'border-left', 'border-color')!.value).toBe('var(--sig-bar, transparent)')
    const classicBg = winnerAt(RULES, 'dark', [frame(true), r], 'background', 'background-color')!
    expect(classicBg.value).toBe('var(--sig-fill, transparent)')
    // Outside the frame the old tint stands.
    expect(fromOurs(winnerAt(RULES, 'dark', [row(['decode-row', 'need-entity'], 'new-dxcc')], 'background', 'background-color'))).toBe(false)
  })

  it('a row no meaning colours is neutral in the frame: the old CQ, new-row and need tints do not reach in', () => {
    for (const cls of ['cq', 'new', 'need-mode', 'need-pota', 'directed', 'mine']) {
      const w = winnerAt(RULES, 'dark', [frame(false), row(['decode-row', cls])], 'background', 'background-color')!
      expect(fromOurs(w), cls).toBe(true)
      // With no meaning the row has no wash: the token is not set on it, so the fallback is what paints.
      expect(w.value, cls).toBe('var(--sig-wash, transparent)')
    }
    const msg = winnerAt(RULES, 'dark', [frame(false), row(['decode-row', 'cq']), { tag: 'span', classes: ['decode-msg'], attrs: {} }], 'color')!
    expect(msg.value).toBe('inherit')
  })

  it('the roster’s selected row keeps the selection’s fill and takes the bar; the station worked keeps the transmit look', () => {
    const sel = row(['or-row', 'selected'], 'new-zone')
    expect(fromOurs(winnerAt(RULES, 'dark', [frame(false), sel], 'background', 'background-color'))).toBe(false)
    expect(winnerAt(RULES, 'dark', [frame(false), sel], 'box-shadow')!.value).toBe('inset 2px 0 0 var(--sig-bar, transparent)')
    const working = row(['or-row', 'working'], 'new-zone')
    expect(fromOurs(winnerAt(RULES, 'dark', [frame(false), working], 'box-shadow'))).toBe(false)
    expect(fromOurs(winnerAt(RULES, 'dark', [frame(true), working], 'background', 'background-color'))).toBe(false)
  })

  it('Classic letters a filled roster row in the fill’s ink, but the heard-me mark keeps its own ink on its own green', () => {
    const ink = (cls: string) => winnerAt(RULES, 'light', [frame(true), row(['or-row'], 'new-dxcc'), { tag: 'span', classes: ['or-snr'], attrs: {} }, { tag: 'span', classes: [cls], attrs: {} }], 'color')!.value
    expect(ink('heard-me-mark')).toBe('var(--accent-ink)')
    expect(ink('or-age')).toBe('inherit')
  })

  it('COLOUR ONLY: the sheet declares nothing that sizes or places a box, so switching looks moves none', () => {
    const allowed = new Set(['border-left-color', 'background-color', 'color', 'box-shadow'])
    const props = new Set(OURS.flatMap((r) => r.decls.map((d) => d.prop)).filter((p) => !p.startsWith('--')))
    expect([...props].filter((p) => !allowed.has(p))).toEqual([])
    expect(props.size, 'the sheet parsed to no declarations: the check reads nothing').toBeGreaterThan(2)
    // The box shadows are insets on a row, the bar and the tag's edge; none spreads outside its box.
    for (const r of OURS) for (const d of r.decls) if (d.prop === 'box-shadow') expect(d.value, r.selector).toMatch(/^inset /)
  })
})

describe('the Classic switch reaches the frame', () => {
  it('ticking Classic highlighting in Settings marks the frame at once', async () => {
    function Ft() {
      const { classic } = useSignalHighlights()
      return (
        <FtFrameProvider actions={{ onCall: () => {} }}>
          <BoardFrame
            frame="ft"
            board={FT_ROSTER_BOARD}
            factory
            catalog={WIDGET_CATALOG}
            renderWidget={renderFtWidget}
            highlight={classic ? 'classic' : undefined}
            strip={<div className="cockpit-ftstrip" />}
            dock={<div className="cockpit-txdock" />}
          />
        </FtFrameProvider>
      )
    }
    const r = render(
      <>
        <SettingsHighlights />
        <Ft />
      </>,
    )
    await act(async () => {})
    const main = () => r.container.querySelector<HTMLElement>('main.board-frame')!
    expect(main().hasAttribute('data-highlight')).toBe(false)
    await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name: EN['signals.list.classic.label'] })))
    expect(main().getAttribute('data-highlight')).toBe('classic')
    expect(JSON.parse(localStorage.getItem('nexus-signal-highlights')!)).toEqual({ preset: 'nexus', classic: true })
    await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name: EN['signals.list.classic.label'] })))
    expect(main().hasAttribute('data-highlight')).toBe(false)
    expect(localStorage.getItem('nexus-signal-highlights'), 'the standard, calm, stores nothing').toBeNull()
  })
})
