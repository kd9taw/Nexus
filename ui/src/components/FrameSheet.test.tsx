// @vitest-environment jsdom
//
// THE SIMPLE LAYOUT'S SHEETS AS DRAWN: the button, the three boxes, and FT's ⋯ Radio drawer and ⚙ tools as the real
// widgets draw them. A drawer and a panel's tools hold no stop control and no transmit surface, and opening or
// closing one asks the station for nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useRef, type ReactNode } from 'react'

vi.mock('../api', async (importOriginal) => (await import('../features/widgets/widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import * as api from '../api'
import { AnchoredSheet, CanvasDrawer, PanelTools, SheetButton, useSheetDomId } from './FrameSheet'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import { FrameSheetsProvider, useFrameSheets, useFrameSheetsState, type FrameSheetId } from '../features/boards/frameSheets'
import { RadioLineWidget } from '../features/widgets/ft/RadioLine'
import { BandActivityWidget, RxFrequencyWidget, WaterfallWidget } from '../features/widgets/ft/FtWidgets'
import { FtFrameProvider } from '../features/widgets/ft/ftFrame'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { TX_SURFACES } from '../features/txSurfaces'
import { STOP_CONTROL } from './stopControl'
import { widgetById } from '../features/widgets/registry'
import type { BoardSettings } from '../features/boards/boardSchema'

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

const COMPACT: BoardSettings = { form: 'compact' }
const ON_BOARD = new Set(['radioLine', 'waterfall', 'bandActivity', 'rxfreq'])
const BOARD_SETTINGS = { radioLine: COMPACT, waterfall: COMPACT, bandActivity: COMPACT, rxfreq: COMPACT }

/** A frame as BoardFrame provides it: its info, its sheet state, a strip, a canvas, a dock. */
function Frame({ head, canvas, settings = BOARD_SETTINGS }: { head?: ReactNode; canvas?: ReactNode; settings?: Record<string, BoardSettings> }) {
  const ref = useRef<HTMLElement>(null)
  const sheets = useFrameSheetsState(ref)
  return (
    <FrameInfoProvider value={{ tier: 'md', width: 1264, widgets: ON_BOARD, fold: false, settings }}>
      <FrameSheetsProvider value={sheets}>
        <FtFrameProvider actions={{ onCall: () => {} }}>
          <main ref={ref}>
            <div className="board-head">{head}</div>
            <section className="cockpit-ftstrip">
              <button type="button" data-stop-control="stop-tx">
                Stop TX
              </button>
            </section>
            <div className="board-canvas" data-testid="canvas">
              {canvas}
            </div>
            <section className="cockpit-txdock" />
          </main>
        </FtFrameProvider>
      </FrameSheetsProvider>
    </FrameInfoProvider>
  )
}
/** Every call the station was asked for so far, by name. */
const asked = () => Object.entries(api).filter(([, f]) => vi.isMockFunction(f) && (f as ReturnType<typeof vi.fn>).mock.calls.length > 0).map(([n]) => n).sort()
const btn = (id: FrameSheetId) => document.querySelector<HTMLButtonElement>(`[data-sheet-button="${id}"]`)!
const sheetOf = (id: FrameSheetId) => [...document.querySelectorAll<HTMLElement>(`[data-frame-sheet="${id}"]`)].find((e) => !e.hidden) ?? null

describe('the button and the boxes', () => {
  function Parts() {
    const sheets = useFrameSheets()
    const id = useSheetDomId()
    return (
      <>
        <SheetButton sheet="tx" controls={id} title="open">
          Tx
        </SheetButton>
        {sheets.open === 'tx' && (
          <AnchoredSheet sheet="tx" id={id} edge="bottom" label="Tx messages">
            <button type="button" data-testid="inside">
              Tx 1
            </button>
          </AnchoredSheet>
        )}
      </>
    )
  }

  it('the button toggles and says so; the sheet is a named, non-modal dialog the button controls', () => {
    render(<Frame canvas={<Parts />} />)
    expect(btn('tx').getAttribute('aria-expanded')).toBe('false')
    expect(btn('tx').getAttribute('aria-controls')).toBeNull()
    fireEvent.click(btn('tx'))
    const sheet = sheetOf('tx')!
    expect([sheet.getAttribute('role'), sheet.getAttribute('aria-label'), sheet.getAttribute('aria-modal')]).toEqual(['dialog', 'Tx messages', null])
    expect(btn('tx').getAttribute('aria-expanded')).toBe('true')
    expect(btn('tx').getAttribute('aria-controls')).toBe(sheet.id)
    expect(sheet.classList.contains('frame-sheet-bottom')).toBe(true)
  })

  it('opening moves no focus; closing with the keyboard inside returns it to the button', () => {
    render(<Frame canvas={<Parts />} />)
    const elsewhere = document.querySelector<HTMLButtonElement>('[data-stop-control]')!
    elsewhere.focus()
    fireEvent.click(btn('tx'))
    expect(document.activeElement).toBe(elsewhere)
    const inside = document.querySelector<HTMLButtonElement>('[data-testid="inside"]')!
    inside.focus()
    fireEvent.click(btn('tx'))
    expect(sheetOf('tx')).toBeNull()
    expect(document.activeElement).toBe(btn('tx'))
  })

  it('closing with the keyboard somewhere else leaves it there', () => {
    render(<Frame canvas={<Parts />} />)
    fireEvent.click(btn('tx'))
    const elsewhere = document.querySelector<HTMLButtonElement>('[data-stop-control]')!
    elsewhere.focus()
    fireEvent.click(btn('tx'))
    expect(document.activeElement).toBe(elsewhere)
  })

  it('a canvas drawer is drawn inside the frame’s canvas and nowhere else; outside a frame it draws nothing', () => {
    function Drawer() {
      const sheets = useFrameSheets()
      const id = useSheetDomId()
      return (
        <>
          <SheetButton sheet="radio" controls={id}>
            Radio
          </SheetButton>
          {sheets.open === 'radio' && (
            <CanvasDrawer id={id} label="Radio controls">
              <span data-testid="pane">pane</span>
            </CanvasDrawer>
          )}
        </>
      )
    }
    const { getByTestId } = render(<Frame head={<Drawer />} />)
    fireEvent.click(btn('radio'))
    const drawer = sheetOf('radio')!
    expect(drawer.parentElement).toBe(getByTestId('canvas'))
    expect(drawer.classList.contains('frame-drawer')).toBe(true)
    expect(document.querySelector('.board-head [data-frame-sheet]')).toBeNull()
    cleanup()
    render(
      <CanvasDrawer id="x" label="Radio controls">
        <span data-testid="lost">pane</span>
      </CanvasDrawer>,
    )
    expect(document.querySelector('[data-testid="lost"]')).toBeNull()
  })

  it('a panel’s tools, not compact, are the rows themselves: no box, no button', () => {
    const { container } = render(
      <PanelTools compact={false} label="Display tools" title="t">
        <div className="row">tools</div>
      </PanelTools>,
    )
    expect(container.innerHTML).toBe('<div class="row">tools</div>')
  })
})

describe('FT’s ⋯ Radio drawer, as the radio line draws it', () => {
  const draw = () => render(<Frame head={<RadioLineWidget instance="ft.radioLine" settings={COMPACT} />} />)

  it('the compact line is one row: the band, FT8 and FT4, the dial, ⋯ Radio; nothing else of the line', () => {
    draw()
    const line = document.querySelector<HTMLElement>('.radio-line')!
    expect(line.getAttribute('data-form')).toBe('compact')
    expect(line.querySelectorAll(':scope > .rl-row')).toHaveLength(1)
    expect([...line.querySelectorAll('.rl-tiers .tier-btn')].map((b) => b.textContent?.replace(/15s$/, ''))).toEqual(['FT8', 'FT4'])
    expect(line.querySelector('.rl-more-modes, .rl-station, .rl-decode, .tuning-strip, .ph-split-toggle')).toBeNull()
    expect(btn('radio')).not.toBeNull()
  })

  it('the tier in use, where it is another, is a pill on the line too (FT2, or one of the other modes)', () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, { ...FULL_FT, waterfall: { ...(FULL_FT as { waterfall: object }).waterfall, tier: 'FT2' } } as typeof FULL_FT)
    draw()
    expect([...document.querySelectorAll('.radio-line .rl-tiers .tier-btn')].map((b) => b.textContent?.replace(/15s$/, ''))).toEqual(['FT8', 'FT4', 'FT2'])
  })

  it('opening it asks the station for nothing, and so does closing it', () => {
    draw()
    const before = asked()
    fireEvent.click(btn('radio'))
    expect(sheetOf('radio')).not.toBeNull()
    expect(asked()).toEqual(before)
    fireEvent.click(btn('radio'))
    expect(sheetOf('radio')).toBeNull()
    expect(asked()).toEqual(before)
  })

  it('it holds the rest of the line, each control once: FT2 and More modes, the tuning step, Split, the station tools', () => {
    draw()
    fireEvent.click(btn('radio'))
    const drawer = sheetOf('radio')!
    const tiers = [...drawer.querySelectorAll('.rl-tiers .tier-btn')].map((b) => b.textContent?.trim())
    expect(tiers[0]).toBe('FT2')
    expect(drawer.querySelector('.rl-more-modes')).not.toBeNull()
    expect(drawer.querySelector('.rl-station')).not.toBeNull()
    // Nothing the line draws is drawn again in the drawer.
    const onLine = [...document.querySelectorAll('.radio-line .rl-tiers .tier-btn')].map((b) => b.textContent?.replace(/15s$/, ''))
    for (const t of tiers) expect(onLine, t).not.toContain(t)
    // The decode tools are the waterfall's (the board holds one), so not here.
    expect(drawer.querySelector('.rl-decode')).toBeNull()
  })

  it('it holds no stop control and no transmit surface, and it stands in the canvas, under the strip and the dock', () => {
    draw()
    fireEvent.click(btn('radio'))
    const drawer = sheetOf('radio')!
    expect(drawer.querySelector(STOP_CONTROL)).toBeNull()
    expect(drawer.querySelector(TX_SURFACES)).toBeNull()
    expect(drawer.closest('.board-canvas')).not.toBeNull()
    expect(drawer.closest(TX_SURFACES)).toBeNull()
  })

  it('the panel whose drawer it is, is registered as never transmitting and may stand in a head', () => {
    const entry = widgetById('radioLine')!
    expect(entry.transmits).toBe('never')
    for (const id of ['waterfall', 'radioHeadLine', 'radioScope', 'bandGrid', 'modeGrid', 'vfoB', 'tuning', 'filterDsp', 'levels']) expect(widgetById(id)!.transmits, id).toBe('never')
  })

  it('a board with no waterfall: the decode tools are the drawer’s', () => {
    render(
      <FrameInfoProvider value={{ tier: 'md', width: 1264, widgets: new Set(['radioLine']), fold: false }}>
        <DrawerHost />
      </FrameInfoProvider>,
    )
    fireEvent.click(btn('radio'))
    expect(sheetOf('radio')!.querySelector('.rl-decode')).not.toBeNull()
  })
})

/** The compact line in a frame whose board holds no waterfall. */
function DrawerHost() {
  const ref = useRef<HTMLElement>(null)
  const sheets = useFrameSheetsState(ref)
  return (
    <FrameSheetsProvider value={sheets}>
      <FtFrameProvider actions={{ onCall: () => {} }}>
        <main ref={ref}>
          <RadioLineWidget instance="ft.radioLine" settings={COMPACT} />
          <div className="board-canvas" />
        </main>
      </FtFrameProvider>
    </FrameSheetsProvider>
  )
}

describe('the compact waterfall’s ⚙', () => {
  const draw = (settings?: BoardSettings) =>
    render(
      <Frame
        head={
          <div className="board-widget">
            <WaterfallWidget instance="ft.waterfall" settings={settings} />
          </div>
        }
      />,
    )

  it('closed: the picture and the ⚙ only; the title bar takes no box; the callsign tags are off', () => {
    draw(COMPACT)
    const wrap = document.querySelector<HTMLElement>('.waterfall-wrap')!
    expect(wrap.getAttribute('data-form')).toBe('compact')
    const bar = wrap.querySelector<HTMLElement>(':scope > .panel-header')!
    expect(bar.hidden).toBe(true)
    expect(bar.classList.contains('panel-sheet-closed')).toBe(true)
    expect(btn('scope').closest('.wf-stage')).not.toBeNull()
    expect(wrap.querySelectorAll('.wf-tag')).toHaveLength(0)
  })

  it('⚙ opens the title bar, whole, as a sheet in the panel’s own box, with the decode tools; it asks the station for nothing', () => {
    draw(COMPACT)
    const before = asked()
    fireEvent.click(btn('scope'))
    const sheet = sheetOf('scope')!
    expect(sheet.classList.contains('panel-header')).toBe(true)
    expect(sheet.getAttribute('role')).toBe('dialog')
    expect(sheet.closest('.board-widget')).not.toBeNull()
    expect(sheet.querySelector('.rl-decode'), 'the compact line hands its decode tools here').not.toBeNull()
    expect(sheet.querySelector('.wf-calls')).not.toBeNull()
    expect(sheet.querySelector(STOP_CONTROL)).toBeNull()
    expect(sheet.querySelector(TX_SURFACES)).toBeNull()
    expect(asked()).toEqual(before)
  })

  it('the Calls toggle still switches the tags on, under the compact waterfall’s own key: Full’s choice is not touched', () => {
    localStorage.setItem('nexus.operate.waterfallCalls', '0')
    draw(COMPACT)
    fireEvent.click(btn('scope'))
    const calls = document.querySelector<HTMLButtonElement>('.wf-calls')!
    expect(calls.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(calls)
    expect(calls.getAttribute('aria-pressed')).toBe('true')
    expect(localStorage.getItem('nexus.operate.waterfallCalls')).toBe('0')
  })

  it('not compact: the title bar stands over the picture as ever, with no ⚙ and no sheet', () => {
    draw(undefined)
    const wrap = document.querySelector<HTMLElement>('.waterfall-wrap')!
    expect(wrap.getAttribute('data-form')).toBeNull()
    expect(wrap.querySelector(':scope > .panel-header')!.className).toBe('panel-header')
    expect(document.querySelector('[data-sheet-button]')).toBeNull()
    expect(document.querySelector('[data-frame-sheet]')).toBeNull()
  })
})

describe('the compact feeds: one head line', () => {
  it('Band Activity: the heard count in the title’s line, the chips and the search behind Filters', () => {
    render(<Frame canvas={<BandActivityWidget instance="ft.bandActivity" settings={COMPACT} />} />)
    const pane = document.querySelector<HTMLElement>('.operate-decodes')!
    expect(pane.getAttribute('data-form')).toBe('compact')
    expect(pane.querySelector(':scope > .od-status')).toBeNull()
    expect(pane.querySelector('.od-titlerow .od-status-inline')).not.toBeNull()
    expect(pane.querySelector('.od-search')).toBeNull()
    expect(pane.querySelector('.od-controls')).toBeNull()
    const fold = pane.querySelector<HTMLButtonElement>('.od-fold')!
    act(() => void fireEvent.click(fold))
    expect(pane.querySelector('.od-controls .od-search')).not.toBeNull()
    expect(pane.querySelector('.od-controls .od-filters')).not.toBeNull()
  })

  it('Band Activity, not compact: the search in the title’s line and the status under the head, as ever', () => {
    render(<Frame canvas={<BandActivityWidget instance="ft.bandActivity" />} />)
    const pane = document.querySelector<HTMLElement>('.operate-decodes')!
    expect(pane.getAttribute('data-form')).toBeNull()
    expect(pane.querySelector('.od-titlerow .od-search')).not.toBeNull()
    expect(pane.querySelector(':scope > .od-status')).not.toBeNull()
  })

  it('Rx Frequency: its −B4 and Erase stay drawn', () => {
    render(<Frame canvas={<RxFrequencyWidget instance="ft.rxfreq" settings={COMPACT} />} />)
    const pane = document.querySelector<HTMLElement>('.operate-decodes')!
    expect(pane.getAttribute('data-form')).toBe('compact')
    expect(pane.querySelector('.od-b4')).not.toBeNull()
    expect(pane.querySelector('.od-controls')).not.toBeNull()
  })
})
