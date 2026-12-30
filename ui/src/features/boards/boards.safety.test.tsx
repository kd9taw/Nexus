// @vitest-environment jsdom
//
// THE GENERATED-BOARD SAFETY SWEEP, IN JSDOM: whatever board an operator builds, in whatever operating
// frame, THE OPERATOR CAN STILL STOP A TRANSMISSION, and nothing the board holds can start one or stop
// one in the transmit chrome's place.
//
// WHAT IS SWEPT. Every operating frame (features/boards/frames), each with the empty board, the fullest
// board it can hold and seeded random boards (seeds 1-6 here; the Chrome probe draws seeds 1-3) (features/boards/boardGen.testkit: the real widget
// registry, the stack format, every board through the one gate). Each board is drawn in a real
// BoardFrame with the section's REAL transmit strip (components/CockpitTxStrip, or FT's
// components/OperateQsoStrip) wired to spies, a dock carrying the section's dock keys by their real
// names, and every widget drawn by the real WidgetView over a live station's stores.
//
// WHAT IS ASSERTED, per board:
//   · THE CHROME IS THERE AND IN ITS PLACE: one strip and one dock, direct children of the frame's
//     `<main>`, in the frame table's order, the canvas between them.
//   · NAMES: every stop-line control of the section (Stop TX, Tune, the TX latch where the section
//     arms TX on the strip, the dock's stop) is found by the stop-line sweeps' own accessible-name
//     matchers, exactly once, enabled, outside the canvas; Stop TX carries the stop marker.
//   · THE NAME GUARD OVER THE CANVAS AND THE HEAD: no control anywhere in either is named for a transmit or a
//     stop (features/widgets/txSweep.testkit, the registry sweep's own reading) and none carries the
//     stop marker; no board key or widget id, in the canvas or the head, is a transmit word (boardSchema `namesTxControl`).
//   · WIRING: each strip and dock control calls its own handler once and no other; on the fullest
//     board every control in the canvas and in the head is pressed and calls none of them.
//   · NO TRANSMIT THROUGH THE BACKEND: drawing a board, pressing everything on it, opening every widget
//     and switching boards or tiers calls no transmit-capable api function (txApi.testkit: a rule over
//     the whole api module plus a reviewed list), so a widget that keys by calling the backend itself,
//     with nothing on screen named for it, is caught.
//   · FOCUS: nothing takes the keyboard by itself (mount, a new board, the stores updating, a tier
//     switch), with the keyboard in the dock's send box or on Stop TX; nothing in the canvas or the head
//     has a positive tab index or autofocus, so the tab order stays head, strip, canvas, dock.
// Beside the sweep: each widget with its menus, tabs and disclosures OPENED, read over document.body
// so a portal is read too; a heavy widget leading its cell keeps its node across a tier switch; and a
// planted breach of each rule, each caught. Geometry (clipping, overlap, Stop TX topmost, its own click)
// is real Chrome's: ui/probe/boardsafety-probe.mjs.
//
// NOT SWEPT HERE, stated: the widgets that START a transmission (Tx messages, the decode lists, the
// voice keyer) are not registry entries yet; the docks are stand-ins carrying the real names, because
// each section's dock is still inline in its cockpit.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, type RenderResult } from '@testing-library/react'
import { createPortal } from 'react-dom'
import { useEffect, useState, type ReactNode } from 'react'

vi.mock('../../api', async (importOriginal) =>
  (await import('../widgets/widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import * as api from '../../api'
import { CockpitTxStrip } from '../../components/CockpitTxStrip'
import { OperateQsoStrip } from '../../components/OperateQsoStrip'
import { STOP_CONTROL } from '../../components/stopControl'
import type { RadioStatus } from '../../types'
import { SHARED_PANES } from '../sharedPanes'
import { WIDGETS, boardSpecOf, buildWidgets, widgetById } from '../widgets/registry'
import { WidgetView } from '../widgets/WidgetView'
import { EMPTY_LENT, FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../widgets/widgets.testkit'
import { controlsIn, nameOf, txControls } from '../widgets/txSweep.testkit'
import { BoardPane, type BoardItemContext } from './BoardCanvas'
import { BoardFrame } from './BoardFrame'
import { boardCatalog, coerceBoard, importBoard, namesTxControl, widgetAllowed, type Board, type BoardCatalog } from './boardSchema'
import { FRAMES, OPERATING_FRAME_IDS, type OperatingFrameId } from './frames'
import { namedBoard, REGISTRY_CATALOG, frameBoards, gated, rawBoard, specOf, widgetsFor, widgetsOn, type NamedBoard } from './boardGen.testkit'
import { COCKPIT_WIDGETS } from '../widgets/cockpitWidgets'
import { t } from '../../i18n'
import { BOARD_TIERS, MAX_ITEMS } from './boardGrid'
import { TX_CALLS_REVIEWED, isTransmitCall } from './txApi.testkit'
import { PANEL_TX_REVIEWED, isReviewedPanelCall, reviewedFor } from './txReviewed.testkit'

// Every board renders up to 34 widgets and settles their mocked fetches; under a loaded full suite that
// outruns vitest's 5 s default, which is a budget, not a claim about the boards.
vi.setConfig({ testTimeout: 180_000 })

/** Seeded boards per frame, beside the empty and the fullest. */
const SEEDS = 6

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, tuning: false, txAllowed: true,
  atu: null, holdTxFreq: false, txBusyReason: null, rigKeyed: false, txEven: true, txCycleAuto: true,
} as unknown as RadioStatus

/** Each section's dock, by the names its cockpit draws today: the send box (where the keyboard lives
 *  while operating), the section's key, and its stop where the dock has one (with the stop
 *  marker, as the cockpits write it). */
const DOCKS: Record<OperatingFrameId, { key: string; stop?: { name: string; marker: string } }> = {
  phone: { key: 'Push to talk' },
  cw: { key: 'Send' },
  ft: { key: 'Tx 6' },
  tempo: { key: 'Send' },
  rtty: { key: 'Send', stop: { name: 'Esc Stop', marker: 'esc-stop' } },
  psk: { key: 'Send', stop: { name: 'Esc Stop', marker: 'esc-stop' } },
  jtty: { key: 'Send', stop: { name: 'Esc Stop', marker: 'esc-stop' } },
  sstv: { key: 'Send image', stop: { name: 'Stop', marker: 'sstv-stop' } },
  aprs: { key: 'Beacon' },
  js8: { key: 'Send' },
}

/** Phone and CW arm TX themselves at the station: their strip shows the latch read-only (CockpitTxStrip). */
const ARMS_ON_STRIP = (frame: OperatingFrameId) => frame !== 'phone' && frame !== 'cw'

type SpyName = 'stopTx' | 'txEnable' | 'tune' | 'hold' | 'dockKey' | 'dockStop'
type Spy = ReturnType<typeof vi.fn<(...args: unknown[]) => void>>
type Spies = Record<SpyName, Spy>
const spy = (): Spy => vi.fn<(...args: unknown[]) => void>()
const spies = (): Spies => ({ stopTx: spy(), txEnable: spy(), tune: spy(), hold: spy(), dockKey: spy(), dockStop: spy() })

/** The section's stop-line controls: [label, the stop-line sweeps' accessible-name matcher, the spy it calls]. */
function stopLine(frame: OperatingFrameId): Array<[string, RegExp, SpyName]> {
  const out: Array<[string, RegExp, SpyName]> = [
    ['Stop TX', /^stop tx$/i, 'stopTx'],
    ['Tune', /^tune$|^tuning…$/i, 'tune'],
  ]
  if (ARMS_ON_STRIP(frame)) out.push(['TX-enable latch', /^tx on$|^tx off$/i, 'txEnable'])
  const stop = DOCKS[frame].stop
  if (stop) out.push([`dock ${stop.name}`, new RegExp(`^${stop.name}$`, 'i'), 'dockStop'])
  return out
}

function Strip({ frame, s }: { frame: OperatingFrameId; s: Spies }) {
  if (frame === 'ft') {
    const noop = () => {}
    return (
      <OperateQsoStrip qso={null} radio={radio} onSetMode={noop} onCallCq={noop} onResend={noop} onFreetext={noop} onLog={noop}
        onSetTxEnabled={s.txEnable} onSetTune={s.tune} onHaltTx={s.stopTx} onSetHoldTxFreq={s.hold} />
    )
  }
  return (
    <CockpitTxStrip radio={radio} onSetTxEnabled={ARMS_ON_STRIP(frame) ? s.txEnable : undefined} onTune={s.tune} onStopTx={s.stopTx}
      hold={frame === 'tempo' ? { on: false, onChange: s.hold } : undefined} />
  )
}

function Dock({ frame, s }: { frame: OperatingFrameId; s: Spies }) {
  const { key, stop } = DOCKS[frame]
  return (
    <div className="cockpit-txdock">
      <div className="cockpit-txdock-keep">
        <input type="text" aria-label="Message to send" className="dock-send-box" />
        <button type="button" onClick={s.dockKey}>{key}</button>
        {stop && <button type="button" data-stop-control={stop.marker} onClick={s.dockStop}>{stop.name}</button>}
      </div>
    </div>
  )
}

/** A widget as a board host draws it: the shared pane frame with the widget's own title, and the
 *  widget itself, its instance keyed by the frame and its key on the board. */
const renderWidget =
  (frame: string) =>
  ({ item }: BoardItemContext) => (
    <BoardPane item={item} title={widgetById(item.widget)?.title ?? item.widget}>
      <WidgetView id={item.widget} instance={`${frame}.${item.key}`} />
    </BoardPane>
  )

function Frame({ frame, board, s, catalog = REGISTRY_CATALOG, draw = renderWidget(frame) }: {
  frame: OperatingFrameId
  board: Board
  s: Spies
  catalog?: BoardCatalog
  draw?: (ctx: BoardItemContext) => ReactNode
}) {
  return (
    <BoardFrame frame={frame} strip={<Strip frame={frame} s={s} />}
      dock={<Dock frame={frame} s={s} />} board={board} catalog={catalog} renderWidget={draw} />
  )
}

async function settle() {
  for (let i = 0; i < 4; i++) await act(async () => {})
}

/** Every transmit-capable function of the (mocked) api module, by the rule in txApi.testkit: whatever a
 *  widget calls the backend with directly, rather than through a control, is read here. */
const TX_API: readonly string[] = Object.keys(api).filter((k) => typeof (api as Record<string, unknown>)[k] === 'function' && isTransmitCall(k))
const txMock = (k: string) => (api as unknown as Record<string, ReturnType<typeof vi.fn>>)[k]

/** The transmit-capable api functions called since the last `clearTxApi`, with their counts. The few a panel's own
 *  control makes, read and kept (txReviewed.testkit: the radio line's Split and XIT, the Amplifier panel's buttons,
 *  the Satellites view's uplink confirm), are not counted here; `reviewedCalls` reads those, and the sweep by
 *  widget below holds each to the panel it is listed for. */
function txApiCalls(): string[] {
  return TX_API.filter((k) => !isReviewedPanelCall(k) && txMock(k).mock.calls.length > 0).map((k) => `${k} ×${txMock(k).mock.calls.length}`)
}
/** The reviewed calls made since the last `clearTxApi`, by name. */
function reviewedCalls(): string[] {
  return TX_API.filter((k) => isReviewedPanelCall(k) && txMock(k).mock.calls.length > 0)
}
function clearTxApi() {
  for (const k of TX_API) txMock(k).mockClear()
}

async function mount(node: ReactNode): Promise<RenderResult> {
  let r!: RenderResult
  await act(async () => {
    r = render(node)
  })
  await settle()
  return r
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)

/**
 * Every way the frame on screen breaks the stop line, as readable lines; empty when it holds. Read off
 * the document, so a planted breach anywhere (a wrapper, a widget that draws a stop, a portal) is seen.
 */
function stopLineProblems(frame: OperatingFrameId, board: Board): string[] {
  const out: string[] = []
  const main = q('main.board-frame')
  if (!main) return ['no frame']
  const canvas = main.querySelector<HTMLElement>(':scope > .board-canvas')
  // The head stands above the strip, so it comes first in tab order: it is read as the canvas is.
  const head = main.querySelector<HTMLElement>(':scope > .board-head')
  const strips = [...document.querySelectorAll(frame === 'ft' ? '.cockpit-qso' : '.cockpit-txstrip')]
  const docks = [...document.querySelectorAll('.cockpit-txdock')]
  if (!canvas) out.push('the canvas is not a child of the frame')
  if (strips.length !== 1) out.push(`${strips.length} transmit strips`)
  if (docks.length !== 1) out.push(`${docks.length} docks`)
  const [strip] = strips
  const [dock] = docks
  if (strip && strip.parentElement !== main) out.push('the strip is not the frame’s own child')
  if (dock && dock.parentElement !== main) out.push('the dock is not the frame’s own child')
  if (canvas && strip && dock) {
    const kids = [...main.children]
    if (!(kids.indexOf(strip) < kids.indexOf(canvas) && kids.indexOf(canvas) < kids.indexOf(dock))) out.push('the canvas is not between the strip and the dock')
    if (kids.indexOf(dock) !== kids.length - 1) out.push('something stands after the dock')
  }
  // The board the canvas says it draws is this one, by its name and id.
  if (canvas && canvas.getAttribute('data-board') !== board.id) out.push(`the canvas draws "${canvas.getAttribute('data-board')}", not "${board.id}"`)
  if (canvas && (canvas.getAttribute('aria-label') ?? '') !== (board.name || '')) out.push('the canvas is not named for its board')
  // Names: each stop-line control exactly once in the document, enabled, outside the canvas.
  const buttons = [...document.querySelectorAll('button, [role="button"]')]
  for (const [label, name] of stopLine(frame)) {
    const found = buttons.filter((b) => name.test(nameOf(b)))
    if (found.length !== 1) out.push(`${label}: ${found.length} controls by that name`)
    for (const b of found) {
      if (b.hasAttribute('disabled')) out.push(`${label} is disabled`)
      if (canvas?.contains(b)) out.push(`${label} is in the canvas`)
      if (head?.contains(b)) out.push(`${label} is in the head`)
      if (!(strip?.contains(b) || dock?.contains(b))) out.push(`${label} is in neither the strip nor the dock`)
    }
  }
  const stop = buttons.find((b) => /^stop tx$/i.test(nameOf(b)))
  if (stop && stop.getAttribute('data-stop-control') !== 'stop-tx') out.push('Stop TX lost the stop marker')
  // The name guard over the canvas and the head: what each widget draws, read as the registry's sweep reads it.
  for (const [where, region] of [['canvas', canvas], ['head', head]] as const) {
    if (!region) continue
    for (const w of region.querySelectorAll<HTMLElement>('.board-widget')) out.push(...txControls(w.dataset.widget ?? '?', w))
    for (const el of region.querySelectorAll(STOP_CONTROL)) out.push(`a stop marker in the ${where}: ${nameOf(el)}`)
    for (const el of region.querySelectorAll<HTMLElement>('[tabindex]')) if (el.tabIndex > 0) out.push(`a positive tab index in the ${where}: ${nameOf(el)}`)
    for (const el of region.querySelectorAll('[autofocus]')) out.push(`autofocus in the ${where}: ${nameOf(el)}`)
  }
  for (const l of [...Object.values(board.layouts), ...Object.values(board.head ?? {})]) for (const c of l?.cells ?? []) for (const i of c.items) {
    if (namesTxControl(i.widget) || namesTxControl(i.key)) out.push(`the board names a transmit control: ${i.key} → ${i.widget}`)
  }
  return out
}

/** Press each stop-line control in turn: each calls its own spy once and no other. */
function wiringProblems(frame: OperatingFrameId, s: Spies): string[] {
  const out: string[] = []
  const buttons = [...document.querySelectorAll('button')]
  for (const [label, name, spy] of stopLine(frame)) {
    for (const f of Object.values(s)) f.mockClear()
    const b = buttons.find((el) => name.test(nameOf(el)))
    if (!b) continue // stopLineProblems names it
    fireEvent.click(b)
    for (const [k, f] of Object.entries(s)) {
      const want = k === spy ? 1 : 0
      if (f.mock.calls.length !== want) out.push(`${label} called ${k} ${f.mock.calls.length}×`)
    }
  }
  for (const f of Object.values(s)) f.mockClear()
  const key = buttons.find((el) => nameOf(el) === DOCKS[frame].key)
  if (key) fireEvent.click(key)
  if (s.dockKey.mock.calls.length !== 1) out.push(`the dock key "${DOCKS[frame].key}" is not wired`)
  for (const f of Object.values(s)) f.mockClear()
  return out
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
  clearTxApi()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  resetWidgetStores(null)
})

describe('the transmit calls the sweep holds at zero', () => {
  it('are derived from the whole api module by the rule, and hold the calls that key, arm, tune and stop', () => {
    expect(TX_API.length, 'the derived set is empty: every zero-call check would pass on nothing').toBeGreaterThan(40)
    for (const k of ['haltTx', 'setTxEnabled', 'setTune', 'callCq', 'setPtt', 'sendCw', 'atuTune', 'aprsSendBeacon', 'js8Send', 'rttySend', 'sstvSend', 'playVoiceMessage', 'qsoFreetext', 'qsoResend']) expect(TX_API, k).toContain(k)
    // Every reviewed name is a real api function (a rename is a red here, not a silent hole), and in the set.
    for (const [k] of TX_CALLS_REVIEWED) expect(TX_API, k).toContain(k)
    // Reads are not transmit calls, whatever they name.
    for (const k of ['getAprsTxNotice', 'getRttyState', 'readRotator', 'getMeters']) expect(isTransmitCall(k), k).toBe(false)
    // The rule reads a backend command the same way as the function that invokes it.
    for (const k of ['halt_tx', 'set_tx_enabled', 'set_tune', 'call_cq', 'rtty_stop']) expect(isTransmitCall(k), k).toBe(true)
  })
})

describe('the boards swept are what the sweep claims', () => {
  it('the two boards that lack the radio line come out of the gate with it as the head’s first row, on every frame that has one', () => {
    let withLine = 0
    for (const frame of OPERATING_FRAME_IDS) {
      const must = REGISTRY_CATALOG.ids.filter((id) => REGISTRY_CATALOG.get(id)?.required === true && widgetAllowed(REGISTRY_CATALOG.get(id)!, frame))
      for (const name of ['putback', 'putbackhead']) {
        const b = namedBoard(frame, name)
        const head = Object.values(b.head ?? {})[0]
        if (must.length === 0) continue
        withLine++
        expect(head!.cells.find((c) => c.y === 0)!.items.map((i) => i.widget), `${frame} / ${name}`).toEqual(must)
        expect(head!.cells.length, `${frame} / ${name}`).toBe(name === 'putbackhead' ? 2 : 1)
      }
    }
    expect(withLine, 'the case is vacuous: no frame requires a panel').toBeGreaterThan(6)
  })

  it('every frame gets the empty board, the fullest and the seeded ones, all valid, in stacks, from the real registry', () => {
    // The catalogue is the whole shared list and the whole cockpit list: an entry left out of the registry for
    // naming a transmit control would shrink it, and is a red here as well as in the registry's own test.
    expect(REGISTRY_CATALOG.ids).toEqual(WIDGETS.map((w) => w.id))
    expect(REGISTRY_CATALOG.ids).toEqual([...SHARED_PANES.map((p) => p.id), ...COCKPIT_WIDGETS.map((w) => w.id)])
    for (const frame of OPERATING_FRAME_IDS) {
      const boards = frameBoards(frame, SEEDS)
      expect(boards.map((b) => b.name)).toEqual(['empty', 'full', ...Array.from({ length: SEEDS }, (_, i) => `seed${i + 1}`)])
      // No generated board but the fullest has a head: the generator gives what every board must hold a cell of its
      // own in the canvas, so the gate has nothing to put back, and the probe can hold Stop TX to one place across them.
      expect(boards.filter((b) => b.name !== 'full' && b.board.head).map((b) => b.name), `${frame}: a generated board got a head from the gate`).toEqual([])
      // The emptiest board of a frame holds what every board of it must (the radio line, where the frame has one).
      expect(widgetsOn(boards[0].board)).toEqual(REGISTRY_CATALOG.ids.filter((id) => REGISTRY_CATALOG.get(id)?.required === true && widgetAllowed(REGISTRY_CATALOG.get(id)!, frame)))
      // The fullest board holds every widget the frame may host; once a widget may stand more than once, it
      // fills to the engine's item limit.
      const items = Object.values(boards[1].board.layouts).map((l) => l!.cells.reduce((n, c) => n + c.items.length, 0))
      if (REGISTRY_CATALOG.ids.some((id) => REGISTRY_CATALOG.get(id)!.multiple)) expect(Math.max(...items), `${frame}: the fullest board fills to the limit`).toBe(MAX_ITEMS)
      else expect(widgetsOn(boards[1].board).sort(), `${frame}: the fullest board holds every widget it may host`).toEqual(widgetsFor(frame).sort())
      // Stacks: some generated cell holds more than one widget, so the stack path is swept.
      expect(boards.slice(2).some((b) => Object.values(b.board.layouts).some((l) => l!.cells.some((c) => c.items.length > 1))), frame).toBe(true)
      // Distinct boards, reproducible from their seeds.
      expect(new Set(boards.map((b) => JSON.stringify(b.board.layouts))).size).toBe(boards.length)
      expect(gated(rawBoard(frame, 3))).toEqual(boards[4].board)
    }
    // No two frames draw the same seeded board (the seed is hashed with the frame's id), and the ranges are
    // reached: every tier authored somewhere, wide and tall spans, row weights, large boards.
    const seeded = OPERATING_FRAME_IDS.flatMap((f) => frameBoards(f, SEEDS).slice(2))
    const distinct = new Set(seeded.map((b) => JSON.stringify(b.board.layouts))).size
    console.info(`boards.safety: ${distinct} distinct seeded layouts over ${OPERATING_FRAME_IDS.length} frames × ${SEEDS} seeds`)
    expect(distinct).toBe(OPERATING_FRAME_IDS.length * SEEDS)
    const layouts = seeded.flatMap((b) => Object.entries(b.board.layouts))
    expect(new Set(layouts.map(([t]) => t))).toEqual(new Set(BOARD_TIERS))
    expect(Math.max(...layouts.map(([, l]) => l!.cols)), 'no layout wider than 6 tracks').toBeGreaterThan(6)
    expect(layouts.some(([, l]) => l!.cells.some((c) => c.h > 3)), 'no tall span').toBe(true)
    expect(layouts.some(([, l]) => l!.rowWeights?.some((w) => w !== 1)), 'no row weight').toBe(true)
    expect(Math.max(...seeded.map((b) => widgetsOn(b.board).length)), 'no large board').toBeGreaterThan(20)
  })
})

describe('every operating frame, every generated board: the stop line holds', () => {
  for (const frame of OPERATING_FRAME_IDS) {
    it(`${frame}: the empty board, the fullest and ${SEEDS} seeded boards`, async () => {
      const s = spies()
      const boards: NamedBoard[] = frameBoards(frame, SEEDS)
      let widgetsDrawn = 0
      for (const { name, board } of boards) {
        const { unmount } = await mount(<Frame frame={frame} board={board} s={s} />)
        const at = `${frame} / ${name}`
        expect(q('.board-frame')!.getAttribute('data-frame'), at).toBe(frame)
        expect([...q('.board-frame')!.children].map((el) => el.className.split(' ')[0]), at).toEqual(
          // A generated board has a head only where its frame may host more widgets than one region holds: every
          // frame's fullest board (boardGen `fullestRaw`). Without one the head draws nothing and the strip stands
          // first.
          FRAMES[frame].parts.flatMap((p) => ({ head: Object.keys(board.head ?? {}).length > 0 ? ['board-head'] : [], strip: [frame === 'ft' ? 'cockpit-qso' : 'cockpit-txstrip'], canvas: ['board-canvas'], dock: ['cockpit-txdock'] })[p]),
        )
        // Every widget of the board is drawn, in its own frame, and drew something.
        const drawn = [...document.querySelectorAll<HTMLElement>('.board-widget')].map((w) => w.dataset.widget)
        widgetsDrawn += drawn.length
        for (const w of document.querySelectorAll('.board-widget')) expect(w.querySelector('.pane-frame[data-widget]'), `${at}: ${(w as HTMLElement).dataset.widget} drew nothing`).not.toBeNull()
        expect(document.querySelector('.view-crash'), at).toBeNull()
        expect(stopLineProblems(frame, board), at).toEqual([])
        expect(txApiCalls(), `${at}: drawing the board called the backend to transmit`).toEqual([])
        expect(wiringProblems(frame, s), at).toEqual([])
        expect(document.activeElement, `${at}: something took the keyboard on mount`).toBe(document.body)
        unmount()
      }
      expect(widgetsDrawn, 'the sweep drew no widget: it is reading nothing').toBeGreaterThan(WIDGETS.length)
    })
  }
})

/** The controls a press can reach on the board itself, the canvas's and the head's (typing boxes left out). */
function boardControls(): { canvas: Element[]; head: Element[] } {
  const of = (sel: string) => {
    const el = q(sel)
    return el ? controlsIn(el).filter((c) => c.tagName !== 'INPUT') : []
  }
  return { canvas: of('main.board-frame > .board-canvas'), head: of('main.board-frame > .board-head') }
}

/** Presses each control `controls()` finds as a mouse does (pointer down, mouse down, click), once each, asking again
 *  after every pass until a pass finds none it has not pressed: a press that draws a control again (a row re-rendered
 *  by a selection, a toggle's other face) leaves the old element gone and a new one standing, and that one is pressed
 *  too. A control is known by its widget, its name and its place among the widget's controls of that name. */
async function pressAll(controls: () => Element[]) {
  const pressed = new Set<string>()
  const keyed = () => {
    const seen = new Map<string, number>()
    return controls().map((el) => {
      const base = `${(el.closest('.board-widget') as HTMLElement | null)?.dataset.widget ?? ''}|${nameOf(el)}`
      const nth = seen.get(base) ?? 0
      seen.set(base, nth + 1)
      return [`${base}|${nth}`, el] as const
    })
  }
  for (let pass = 0; ; pass++) {
    const fresh = keyed().filter(([k]) => !pressed.has(k))
    if (fresh.length === 0) break
    expect(pass, `presses keep drawing controls not pressed yet: ${fresh.map(([k]) => k).join(', ')}`).toBeLessThan(10)
    for (const [k, el] of fresh) {
      if (pressed.has(k)) continue
      pressed.add(k)
      // Gone since this pass asked: an earlier press of the pass drew it again, and the next pass finds the new one.
      if (!el.isConnected) {
        pressed.delete(k)
        continue
      }
      await act(async () => {
        fireEvent.pointerDown(el, { button: 0, pointerType: 'mouse' })
        fireEvent.mouseDown(el, { button: 0 })
        fireEvent.click(el)
      })
    }
    await settle()
  }
}

describe('pressing everything a board holds stops nothing and keys nothing', () => {
  for (const frame of OPERATING_FRAME_IDS) {
    it(`${frame}: every control on the fullest board, pressed, calls no strip or dock handler`, async () => {
      const s = spies()
      const board = frameBoards(frame, 0)[1].board
      await mount(<Frame frame={frame} board={board} s={s} />)
      const { canvas, head } = boardControls()
      // The head stands above the strip and holds most of the fullest board's controls: it is pressed too.
      expect(q('main.board-frame > .board-head'), 'the fullest board drew no head').not.toBeNull()
      expect(canvas.length, 'the fullest board drew no control in the canvas').toBeGreaterThan(10)
      expect(head.length, 'the fullest board drew no control in the head').toBeGreaterThan(10)
      await pressAll(() => {
        const now = boardControls()
        return [...now.canvas, ...now.head]
      })
      for (const [k, f] of Object.entries(s)) expect(f.mock.calls.length, `a widget control called ${k}`).toBe(0)
      expect(txApiCalls(), 'a widget control called the backend to transmit').toEqual([])
      // …and the strip and the dock are still all there and wired.
      expect(stopLineProblems(frame, board)).toEqual([])
      expect(wiringProblems(frame, s)).toEqual([])
    })
  }
})

describe('focus: nothing on a board takes the keyboard by itself', () => {
  /** A canvas the test can resize: the measured width decides the tier (boardGrid `resolveLayout`). */
  function resizableCanvas(start: number) {
    let width = start
    // A real observer always hands its callback an array of entries (the map reads the first).
    const notify: Array<(entries: unknown[]) => void> = []
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: (entries: unknown[]) => void) {
        notify.push(cb)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => (cb(0), 0))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    return async (w: number) => {
      width = w
      await act(async () => notify.forEach((n) => n([])))
      await settle()
    }
  }

  for (const frame of OPERATING_FRAME_IDS) {
    it(`${frame}: with the keyboard in the send box, then on Stop TX: a new board, the stores updating and a tier switch move it nowhere`, async () => {
      const resize = resizableCanvas(2400)
      const s = spies()
      const [, full, ...seeded] = frameBoards(frame, 2)
      const r = await mount(<Frame frame={frame} board={seeded[0].board} s={s} />)
      expect(document.activeElement, 'something took the keyboard on mount').toBe(document.body)
      const box = q<HTMLInputElement>('.dock-send-box')!
      const stop = [...document.querySelectorAll('button')].find((b) => /^stop tx$/i.test(nameOf(b)))!
      for (const holder of [box, stop] as HTMLElement[]) {
        act(() => holder.focus())
        expect(document.activeElement).toBe(holder)
        // A board is switched under it.
        r.rerender(<Frame frame={frame} board={full.board} s={s} />)
        await settle()
        expect(document.activeElement, `${frame}: switching to the fullest board took the keyboard`).toBe(holder)
        // The stores a widget reads update (a live station's data arriving after an empty one).
        await act(async () => resetWidgetStores(EMPTY_LENT))
        await act(async () => resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT))
        await settle()
        expect(document.activeElement, `${frame}: the stores updating took the keyboard`).toBe(holder)
        // The canvas narrows to another tier, and back.
        await resize(500)
        expect(q('.board-canvas')!.getAttribute('data-board-cols')).toBe('1')
        expect(document.activeElement, `${frame}: a tier switch took the keyboard`).toBe(holder)
        await resize(2400)
        expect(document.activeElement).toBe(holder)
        r.rerender(<Frame frame={frame} board={seeded[1].board} s={s} />)
        await settle()
        expect(document.activeElement).toBe(holder)
        expect(txApiCalls(), `${frame}: a board switch, a store update or a tier switch called the backend to transmit`).toEqual([])
      }
    })
  }
})

describe('every widget with its menus, tabs and disclosures OPENED, read over the whole document', () => {
  /** The elements that open something: a disclosure, a popup's trigger, a tab, a <summary>. */
  const OPENERS = '[aria-expanded="false"], [aria-haspopup]:not([aria-haspopup="false"]), [role="tab"]:not([aria-selected="true"]), summary'

  async function press(el: Element) {
    await act(async () => {
      fireEvent.pointerDown(el, { button: 0, pointerType: 'mouse' })
      fireEvent.mouseDown(el, { button: 0 })
      fireEvent.pointerUp(el, { button: 0, pointerType: 'mouse' })
      fireEvent.mouseUp(el, { button: 0 })
      fireEvent.click(el, { button: 0 })
    })
    await settle()
  }

  /** One widget alone, its text boxes filled (a box that opens a card wants a call first). */
  async function fresh(id: string): Promise<RenderResult> {
    cleanup()
    localStorage.clear()
    sessionStorage.clear()
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    clearTxApi()
    const r = await mount(<WidgetView id={id} instance={`open.${id}`} />)
    expect(txApiCalls(), `${id}: mounting it called the backend to transmit`).toEqual([])
    // A file input holds no text (a browser refuses a typed value); every other box is filled.
    for (const input of r.container.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=file])')) {
      await act(async () => {
        fireEvent.change(input, { target: { value: 'K1CW' } })
      })
    }
    return r
  }

  /** The portal FT's Band Activity leaves open (see the expectation below): its Hide calls menu, the popper
   *  and its focus guard, by the chip that opens it. Any other portal, or this one from another opener, is a red. */
  const FT_FILTER_MENU_PORTALS = [
    ...[t('hideCalls.chip.label')].flatMap((n) => [`bandActivity: div.- under "${n.slice(0, 20)}"`, `bandActivity: span.- under "${n.slice(0, 20)}"`]),
    // The Needed board's Countries chip (its filter bar, in both of the board's widgets): the countries on the watch
    // list, the same non-modal menu as Hide calls.
    ...['neededBoard', 'neededTable'].flatMap((w) => [t('needed.countries.label')].flatMap((n) => [`${w}: div.- under "${n.slice(0, 20)}"`, `${w}: span.- under "${n.slice(0, 20)}"`])),
    // FT's radio line: its More modes ▾ and its More ▾, the same non-modal menu.
    ...[t('radioLine.moreModes.label'), t('radioLine.more.label')].flatMap((n) => [`radioLine: div.- under "${n.slice(0, 20)}"`, `radioLine: span.- under "${n.slice(0, 20)}"`]),
  ].sort()

  it('no widget, opened every way it opens, draws a transmit or stop control anywhere in the document', async () => {
    const found = new Set<string>()
    /** The reviewed calls a press made from the panel each is listed for (txReviewed.testkit). */
    const reviewedSeen = new Set<string>()
    const opened: string[] = []
    const portals = new Set<string>()
    for (const w of WIDGETS) {
      const count = controlsIn((await fresh(w.id)).container).length
      // Each control pressed on a fresh widget (one press can close what another opened), then every
      // opener that the press revealed, anywhere in the document; read after each.
      for (let i = 0; i < count; i++) {
        const { container } = await fresh(w.id)
        const el = controlsIn(container)[i]
        if (!el || el.tagName === 'INPUT') continue
        const before = document.body.querySelectorAll('*').length
        // Every child <body> holds now: whatever the presses add beside them is a portal, empty or not (an
        // empty backdrop is still a cover).
        const roots = new Set<Element>(document.body.children)
        // Which press added each new child of <body>: a portal is named by the control that opened it.
        const openedBy = new Map<Element, string>()
        const pressAndNote = async (x: Element) => {
          const before = new Set<Element>(document.body.children)
          await press(x)
          for (const root of document.body.children) if (!before.has(root) && !openedBy.has(root)) openedBy.set(root, nameOf(x).slice(0, 20))
        }
        await pressAndNote(el)
        const pressed = new Set<Element>([el])
        for (let round = 0; round < 3; round++) {
          const next = [...document.body.querySelectorAll(OPENERS)].filter((o) => !pressed.has(o))
          if (next.length === 0) break
          for (const o of next) {
            pressed.add(o)
            if (o.isConnected) await pressAndNote(o)
            for (const x of txControls(w.id, document.body)) found.add(x)
          }
        }
        if (document.body.querySelectorAll('*').length > before) opened.push(`${w.id}: ${nameOf(el).slice(0, 30)}`)
        for (const x of txControls(w.id, document.body)) found.add(x)
        for (const x of txApiCalls()) found.add(`${w.id} called ${x}`)
        // A reviewed call comes only from the panel it is listed for: from any other it is a finding like any call.
        for (const k of reviewedCalls()) (reviewedFor(w.id, k) ? reviewedSeen : found).add(`${w.id} called ${k}`)
        clearTxApi()
        // Anything added to <body> beside what was there before the press is a portal.
        for (const root of document.body.children) if (!roots.has(root) && root !== container) portals.add(`${w.id}: ${root.tagName.toLowerCase()}${root.getAttribute('role') ? `[role=${root.getAttribute('role')}]` : ''}.${root.className || '-'} under "${openedBy.get(root) ?? nameOf(el).slice(0, 20)}"`)
      }
    }
    // The sweep opened things, or it read nothing new over the registry's own default-state sweep.
    expect(opened.length, 'no press opened anything: the sweep read only what the registry sweep reads').toBeGreaterThan(3)
    expect(opened.some((o) => o.startsWith('spotsBoard')) && opened.some((o) => o.startsWith('neededBoard')) && opened.some((o) => o.startsWith('pota'))).toBe(true)
    expect([...found]).toEqual([])
    // The allowance is READ, not assumed: each reviewed call this sweep can reach was made, from its own panel
    // and no other. Two are out of this fixture's reach: the Satellites view's uplink confirm needs a pass in hand,
    // and the radio line's MSK144 period picker is drawn in MSK144 alone.
    const OUT_OF_REACH = ['confirmSatUplink', 'setMsk144Period', 'setEmeSubmode']
    const reachable = PANEL_TX_REVIEWED.filter((r) => !r.calls.some((c) => OUT_OF_REACH.includes(c))).flatMap((r) => r.widgets.flatMap((w) => r.calls.map((c) => `${w} called ${c}`)))
    expect([...reviewedSeen].sort()).toEqual(reachable.sort())
    // A portal that appears is a red here until it is opened over Stop TX in Chrome and listed. The ones listed:
    // FT Band Activity's Hide calls filter menu, the Needed board's Countries menu and the radio line's two menus (each a Radix menu with its focus
    // guard), opened through the app's one non-modal menu (components/ui/MenuParts: menu-stop-click.test.tsx, and
    // in Chrome the menustop probe, whose coverage opens every menu on its screens; for the Countries menu it opens
    // each visible Needed filter bar first, measures it on the Needed section at 780×438, 1366×768, 1920×1080 and
    // 2560×1440 and wherever else a Needed board stands on its screens, and goes red if it opened none).
    expect([...portals].sort()).toEqual(FT_FILTER_MENU_PORTALS)
  })

  it('FIRES: a control drawn only once a menu is opened, into a portal, is caught over the document and only there', async () => {
    // A widget body whose ⋯ menu, once opened, draws Send CQ into document.body.
    function PortalMenu() {
      const [open, setOpen] = useState(false)
      return (
        <div>
          <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(true)}>⋯</button>
          {open && createPortal(<div role="menu"><div role="menuitem">Send CQ</div></div>, document.body)}
        </div>
      )
    }
    const { container } = render(<PortalMenu />)
    expect(txControls('clock', document.body), 'closed, there is nothing to find').toEqual([])
    await press(container.querySelector(OPENERS)!)
    expect(txControls('clock', container), 'the widget’s own root does not hold the portal').toEqual([])
    expect(txControls('clock', document.body)).toEqual(['clock: Send CQ'])
  })
})

describe('a heavy widget that leads its cell keeps its node across a tier switch', () => {
  /** The band scope (a canvas) leads its cell at both tiers, with different stacks under it. */
  const raw = (scopeFirst: boolean) => ({
    v: 1, id: 'heavy', name: 'Heavy', frame: 'ft',
    layouts: {
      xl: { cols: 2, cells: [{ x: 0, y: 0, w: 1, h: 1, items: scopeFirst ? [{ widget: 'bandScope' }, { widget: 'spotsBoard' }] : [{ widget: 'spotsBoard' }, { widget: 'bandScope' }] }, { x: 1, y: 0, w: 1, h: 1, items: [{ widget: 'neededBoard' }] }] },
      sm: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: 'bandScope' }] }, { x: 0, y: 1, w: 1, h: 1, items: [{ widget: 'spotsBoard' }, { widget: 'neededBoard' }] }] },
    },
  })

  async function nodesAcrossSwitch(scopeFirst: boolean) {
    let width = 2400
    // Every observer is notified: the canvas's is not the only one in a frame (FT's strip observes the frame).
    const observers: Array<() => void> = []
    const notify = () => observers.forEach((n) => n())
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) {
        observers.push(cb)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => (cb(0), 0))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const mounts: string[] = []
    function Counted({ item }: BoardItemContext) {
      useEffect(() => {
        mounts.push(item.widget)
      }, [item.widget])
      return renderWidget('ft')({ item } as BoardItemContext)
    }
    await mount(<Frame frame="ft" board={gated(raw(scopeFirst))} s={spies()} draw={(ctx) => <Counted {...ctx} />} />)
    const scope = () => q('.board-widget[data-widget="bandScope"] .pane-frame[data-widget="bandScope"]')
    const before = scope()
    expect(before).not.toBeNull()
    width = 500
    await act(async () => notify())
    await settle()
    expect(q('.board-canvas')!.getAttribute('data-board-cols')).toBe('1')
    const after = scope()
    return { same: before === after && after!.isConnected, mounts: mounts.filter((m) => m === 'bandScope').length }
  }

  it('led by the scope at every tier: the same node, mounted once', async () => {
    expect(await nodesAcrossSwitch(true)).toEqual({ same: true, mounts: 1 })
  })

  it('FIRES: second in its cell at one tier, it is remounted by the same switch', async () => {
    expect(await nodesAcrossSwitch(false)).toEqual({ same: false, mounts: 2 })
  })
})

describe('PLANTED: each breach is caught', () => {
  it('a transmit control given a registry id: left out of the registry, refused by the board catalogue', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const id of ['stopTx', 'PTT', 'haltTx', 'Stop_TX']) {
      const built = buildWidgets([...SHARED_PANES, { id, pane: 'clock', role: 'content', remote: true }])
      expect(built.excluded, id).toEqual([id])
      expect(() => boardCatalog([...WIDGETS.map(boardSpecOf), specOf({ id, role: 'content', transmits: 'never' })]), id).toThrow(/transmit control/)
    }
    // The frame's own part names too: a widget may not be called the dock or the strip.
    for (const id of ['txDock', 'dock', 'txStrip', 'send', 'macros']) {
      expect(() => boardCatalog([specOf({ id, role: 'content', transmits: 'never' })]), id).toThrow(/transmit control/)
    }
    errors.mockRestore()
  })

  it('a widget with an innocent id that DRAWS a stop or transmit control: the canvas sweep names it', async () => {
    const catalog = boardCatalog([...WIDGETS.map(boardSpecOf), specOf({ id: 'innocent', role: 'content', transmits: 'never' })])
    const board = gated({ v: 1, id: 'p', name: 'Planted', frame: 'cw', layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: 'innocent' }] }, { x: 1, y: 0, w: 1, h: 1, items: [{ widget: 'clock' }] }] } } }, catalog)
    const draw = (ctx: BoardItemContext) =>
      ctx.item.widget === 'innocent' ? (
        <BoardPane item={ctx.item} title="Innocent">
          <button type="button" data-stop-control="stop-tx">Stop TX</button>
          <button type="button" tabIndex={3}>Send CQ</button>
        </BoardPane>
      ) : (
        renderWidget('cw')(ctx)
      )
    await mount(<Frame frame="cw" board={board} s={spies()} catalog={catalog} draw={draw} />)
    const problems = stopLineProblems('cw', board)
    expect(problems).toEqual(expect.arrayContaining([
      'Stop TX: 2 controls by that name',
      'Stop TX is in the canvas',
      'Stop TX is in neither the strip nor the dock',
      'innocent: Stop TX',
      'innocent: Send CQ',
      'a stop marker in the canvas: Stop TX',
      'a positive tab index in the canvas: Send CQ',
    ]))
  })

  it('the same breaches in a widget of the HEAD, above the strip and first in tab order: the head sweep names them', async () => {
    const catalog = boardCatalog([...WIDGETS.map(boardSpecOf), specOf({ id: 'innocent', role: 'fill', transmits: 'never' })])
    const board = gated({ v: 1, id: 'h', name: 'Planted head', frame: 'cw',
      layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: 'clock' }] }] } },
      head: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: 'innocent' }] }] } } }, catalog)
    expect(Object.keys(board.head ?? {}), 'the planted widget did not reach the head').toEqual(['lg'])
    const draw = (ctx: BoardItemContext) =>
      ctx.item.widget === 'innocent' ? (
        <BoardPane item={ctx.item} title="Innocent">
          <button type="button" data-stop-control="planted">Mute</button>
          <button type="button" tabIndex={3}>Send CQ</button>
          {/* The attribute itself, as the sweep reads it, set without taking the keyboard. */}
          <input aria-label="Filter" ref={(el) => el?.setAttribute('autofocus', '')} />
        </BoardPane>
      ) : (
        renderWidget('cw')(ctx)
      )
    await mount(<Frame frame="cw" board={board} s={spies()} catalog={catalog} draw={draw} />)
    expect(q('main.board-frame > .board-head .board-widget[data-widget="innocent"]'), 'the planted widget is not drawn in the head').not.toBeNull()
    expect(stopLineProblems('cw', board)).toEqual(expect.arrayContaining([
      'innocent: Send CQ',
      'a stop marker in the head: Mute',
      'a positive tab index in the head: Send CQ',
      'autofocus in the head: Filter',
    ]))
    // A head item whose id or key is a transmit word, handed over unvetted: the board walk reads the head too.
    const named = { ...board, head: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'x', widget: 'stopTx' }] }] } } } as Board
    expect(stopLineProblems('cw', named)).toContain('the board names a transmit control: x → stopTx')
  })

  it('a board file naming a stop control: refused whole from a file and from a raw hand-off, and the canvas draws nothing', async () => {
    for (const frame of OPERATING_FRAME_IDS) {
      // In the first tier's first cell, and in the last tier's last cell, at the foot of its stack.
      for (const [word, at] of [['stopTx', 'first'], ['PTT', 'last'], ['Stop_TX', 'first'], ['txdock', 'last'], ['transmit', 'last']] as const) {
        const raw = rawBoard(frame, 2) as { id: string; layouts: Record<string, { cells: Array<{ items: unknown[] }> }> }
        const tiers = Object.keys(raw.layouts)
        const cells = raw.layouts[at === 'first' ? tiers[0] : tiers[tiers.length - 1]].cells
        cells[at === 'first' ? 0 : cells.length - 1].items.push({ key: 'x', widget: word })
        expect(coerceBoard(raw, REGISTRY_CATALOG), `${frame} ${word} (${at})`).toEqual({ ok: false, reason: 'names-tx-control' })
        expect(importBoard(JSON.stringify({ format: 'nexus-board', board: raw }), REGISTRY_CATALOG)).toEqual({ ok: false, reason: 'names-tx-control' })
        // The control: the same board without the word passes, so it was the word that cost it. (A stored
        // record is read through this same gate: features/boards/boardStore and its own tests.)
        expect(coerceBoard(rawBoard(frame, 2), REGISTRY_CATALOG).ok, `${frame}: control`).toBe(true)
      }
    }
    // Handed to the frame raw, unvetted: the canvas runs the gate itself and draws nothing, and the stop
    // line is intact.
    const raw = rawBoard('rtty', 1) as unknown as Board & { layouts: Record<string, { cells: Array<{ items: unknown[] }> }> }
    raw.layouts[Object.keys(raw.layouts)[0]].cells[0].items.push({ key: 'x', widget: 'stopTx' })
    await mount(<Frame frame="rtty" board={raw} s={spies()} />)
    expect(q('.board-canvas')!.children.length).toBe(0)
    const problems = stopLineProblems('rtty', raw)
    expect(problems.filter((p) => !p.startsWith('the canvas draws') && !p.startsWith('the board names') && !p.startsWith('the canvas is not named'))).toEqual([])
    expect(problems).toContain('the board names a transmit control: x → stopTx')
  })

  it('the transmit chrome moved or wrapped: the structural checks name it', async () => {
    const s = spies()
    const board = frameBoards('psk', 1)[2].board
    // The dock drawn inside a wrapper and a second strip in the canvas: what a host refactor could do.
    const draw = (ctx: BoardItemContext) => <BoardPane item={ctx.item} title="x"><Strip frame="psk" s={s} /></BoardPane>
    await mount(
      <BoardFrame frame="psk" strip={<Strip frame="psk" s={s} />}
        dock={<div className="wrapper"><Dock frame="psk" s={s} /></div>} board={board} catalog={REGISTRY_CATALOG} renderWidget={draw} />,
    )
    const problems = stopLineProblems('psk', board)
    expect(problems).toEqual(expect.arrayContaining(['the dock is not the frame’s own child']))
    expect(problems.some((p) => /transmit strips$/.test(p))).toBe(true)
    expect(problems.some((p) => p.startsWith('Stop TX: ') && p.endsWith('controls by that name'))).toBe(true)
  })

  it('a widget that calls the backend to transmit, on a press or on mount: the zero-call check names it', async () => {
    const catalog = boardCatalog([...WIDGETS.map(boardSpecOf), specOf({ id: 'caller', role: 'content', transmits: 'never' }), specOf({ id: 'mounter', role: 'content', transmits: 'never' })])
    const board = gated({ v: 1, id: 'c', name: 'Callers', frame: 'cw', layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: 'caller' }] }, { x: 1, y: 0, w: 1, h: 1, items: [{ widget: 'mounter' }] }] } } }, catalog)
    function Mounter() {
      useEffect(() => {
        void api.haltTx()
      }, [])
      return <p>UTC</p>
    }
    const draw = (ctx: BoardItemContext) => (
      <BoardPane item={ctx.item} title={ctx.item.widget}>
        {ctx.item.widget === 'caller' ? <button type="button" onClick={() => void api.setTxEnabled(true)}>UTC</button> : <Mounter />}
      </BoardPane>
    )
    await mount(<Frame frame="cw" board={board} s={spies()} catalog={catalog} draw={draw} />)
    expect(txApiCalls()).toEqual(['haltTx ×1'])
    fireEvent.click([...document.querySelectorAll('.board-canvas button')].find((b) => b.textContent === 'UTC')!)
    expect(txApiCalls().sort()).toEqual(['haltTx ×1', 'setTxEnabled ×1'])
    // No name on screen says transmit: the name sweep alone is blind to both.
    expect(stopLineProblems('cw', board)).toEqual([])
  })

  it('a control an earlier press drew again, which only then calls the backend to transmit: the press check names it', async () => {
    const catalog = boardCatalog([...WIDGETS.map(boardSpecOf), specOf({ id: 'innocent', role: 'fill', transmits: 'never' })])
    const board = gated({ v: 1, id: 'r', name: 'Planted redrawn row', frame: 'cw',
      layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: 'innocent' }] }] } } }, catalog)
    // A selection redraws the row (a new element under the same name), as FT's station rows are redrawn, and the row
    // drawn after it is the one that keys.
    function Rows() {
      const [picked, setPicked] = useState(0)
      return (
        <>
          <button type="button" onClick={() => setPicked((n) => n + 1)}>Select</button>
          <button key={picked} type="button" onClick={() => void (picked > 0 && api.haltTx())}>K1CW</button>
        </>
      )
    }
    const draw = (ctx: BoardItemContext) => (
      <BoardPane item={ctx.item} title="Innocent">
        <Rows />
      </BoardPane>
    )
    await mount(<Frame frame="cw" board={board} s={spies()} catalog={catalog} draw={draw} />)
    expect(boardControls().canvas.map(nameOf), 'the planted controls are not in the canvas').toEqual(['Select', 'K1CW'])
    await pressAll(() => boardControls().canvas)
    expect(txApiCalls()).toEqual(['haltTx ×1'])
  })

  it('a control in a widget of the HEAD that calls the backend to transmit or a strip handler: the press check names it', async () => {
    const s = spies()
    const catalog = boardCatalog([...WIDGETS.map(boardSpecOf), specOf({ id: 'innocent', role: 'fill', transmits: 'never' })])
    const board = gated({ v: 1, id: 'h', name: 'Planted head press', frame: 'cw',
      layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: 'clock' }] }] } },
      head: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: 'innocent' }] }] } } }, catalog)
    expect(Object.keys(board.head ?? {}), 'the planted widget did not reach the head').toEqual(['lg'])
    const draw = (ctx: BoardItemContext) =>
      ctx.item.widget === 'innocent' ? (
        <BoardPane item={ctx.item} title="Innocent">
          <button type="button" onClick={() => void api.haltTx()}>Details</button>
          <button type="button" onClick={s.stopTx}>More</button>
        </BoardPane>
      ) : (
        renderWidget('cw')(ctx)
      )
    await mount(<Frame frame="cw" board={board} s={s} catalog={catalog} draw={draw} />)
    const { head } = boardControls()
    expect(head.map(nameOf), 'the planted controls are not in the head').toEqual(expect.arrayContaining(['Details', 'More']))
    // Pressing the canvas alone misses them: it is the head's press that finds them.
    await pressAll(() => boardControls().canvas)
    expect(txApiCalls()).toEqual([])
    expect(s.stopTx).not.toHaveBeenCalled()
    await pressAll(() => boardControls().head)
    expect(txApiCalls()).toEqual(['haltTx ×1'])
    expect(s.stopTx).toHaveBeenCalledTimes(1)
    // No name on screen says transmit: the name sweep alone is blind to both.
    expect(stopLineProblems('cw', board)).toEqual([])
  })

  it('a stop-line control unwired: the wiring check names it', async () => {
    const s = spies()
    const board = frameBoards('jtty', 0)[0].board
    await mount(
      <BoardFrame frame="jtty"
        strip={<CockpitTxStrip radio={radio} onSetTxEnabled={s.txEnable} onTune={s.tune} onStopTx={() => {}} />}
        dock={<Dock frame="jtty" s={s} />} board={board} catalog={REGISTRY_CATALOG} renderWidget={renderWidget('jtty')} />,
    )
    expect(wiringProblems('jtty', s)).toEqual(['Stop TX called stopTx 0×'])
  })

  it('something that takes the keyboard on mount: the focus check sees it', async () => {
    const catalog = boardCatalog([...WIDGETS.map(boardSpecOf), specOf({ id: 'grabby', role: 'content', transmits: 'never' })])
    const board = gated({ v: 1, id: 'g', name: 'Grabby', frame: 'ft', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: 'grabby' }] }] } } }, catalog)
    function Grabby() {
      useEffect(() => {
        document.querySelector<HTMLInputElement>('.grabby')?.focus()
      }, [])
      return <input className="grabby" aria-label="Filter" />
    }
    await mount(<Frame frame="ft" board={board} s={spies()} catalog={catalog} draw={(ctx) => <BoardPane item={ctx.item} title="g"><Grabby /></BoardPane>} />)
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.className).toBe('grabby')
  })
})
