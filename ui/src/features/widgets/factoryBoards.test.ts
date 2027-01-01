// @vitest-environment jsdom
//
// EVERY FACTORY BOARD PASSES THE GATE WHOLE, WITH THE REAL CATALOGUE. The gate moves a widget that may not stand
// above the transmit strip out of a head, and drops a widget bound to another home (features/boards/boardSchema).
// Both rules read what the registry's entries declare (`head`, `homes`), and the boards an operator's own boards
// are copied from are code: a factory board that the gate would rearrange is a build error, to be seen here.
import { widgetAllowed } from '../boards/boardSchema'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../api', async (importOriginal) =>
  (await import('./widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { coerceBoard, mayStandInHead, widgetsOf, type Board } from '../boards/boardSchema'
import { HOME_IDS, homeFrame } from '../boards/homes'
import { WIDGETS, WIDGET_CATALOG, widgetById } from './registry'
import { FT_CLASSIC_BOARD, FT_ROSTER_BOARD, FT_SIMPLE_BOARD } from './ft/ftBoards'
import { CW_BOARD, CW_BOARD_RIG_SCOPE, CW_SIMPLE_BOARD, PHONE_BOARD, PHONE_SIMPLE_BOARD, RADIO_ARRANGEMENTS, phoneBoardFreedv, radioBoardArranged } from './radio/radioBoards'
import { APRS_BOARD, APRS_BOARD_MAP_RIGHT, JS8_BOARD, JTTY_BOARD, PSK_BOARD, RTTY_BOARD, SSTV_BOARD, TEMPO_BOARD } from './digital/digitalBoards'
import { SATS_BOARD } from '../sections/satsBoard'
import { sectionBoard } from '../sections/sectionBoardLayout'

const OPERATING: Board[] = [
  FT_ROSTER_BOARD,
  FT_CLASSIC_BOARD,
  FT_SIMPLE_BOARD,
  ...RADIO_ARRANGEMENTS.flatMap((a) => [radioBoardArranged(PHONE_BOARD, a), phoneBoardFreedv(a), radioBoardArranged(CW_BOARD, a), radioBoardArranged(CW_BOARD_RIG_SCOPE, a)]),
  PHONE_SIMPLE_BOARD,
  CW_SIMPLE_BOARD,
  RTTY_BOARD,
  PSK_BOARD,
  JTTY_BOARD,
  TEMPO_BOARD,
  SSTV_BOARD,
  APRS_BOARD,
  APRS_BOARD_MAP_RIGHT,
  JS8_BOARD,
]

describe('every factory board passes the gate whole', () => {
  it('reads the boards (control): every operating frame has one, each with a head', () => {
    expect(new Set(OPERATING.map((b) => b.frame)).size).toBe(10)
    for (const b of OPERATING) expect(Object.keys(b.head ?? {}).length, b.id).toBeGreaterThan(0)
  })

  for (const b of OPERATING) {
    it(`${b.id} (${b.frame}): nothing left out, nothing moved out of its head, read for its own home`, () => {
      const res = coerceBoard(b, WIDGET_CATALOG, { factory: true, home: b.frame })
      if (!res.ok) throw new Error(res.reason)
      expect(res.left).toEqual([])
      expect(res.moved, 'a widget of this board’s head does not say it may stand above the transmit strip').toEqual([])
      expect(widgetsOf(res.board).sort()).toEqual(widgetsOf(b).sort())
      expect(res.board.head).toBeDefined()
    })
  }

  it('the Satellites section’s board keeps its view and its places in its own home, at every width it has', () => {
    for (const px of [null, 700, 1200, 1700, 2600, 3600]) {
      const b = sectionBoard(SATS_BOARD, px, 'Satellites')
      const res = coerceBoard(b, WIDGET_CATALOG, { factory: true, home: 'section-sats' })
      if (!res.ok) throw new Error(res.reason)
      expect(res.left, String(px)).toEqual([])
      expect(widgetsOf(res.board).sort()).toEqual(widgetsOf(b).sort())
    }
  })
})

describe('what the registry declares for the two rules', () => {
  it('`head` is declared exactly by the STRIPS a factory board’s head holds: none more, so no strip is above the transmit strip unread', () => {
    const inHeads = new Set(OPERATING.flatMap((b) => Object.values(b.head ?? {}).flatMap((l) => l.cells.flatMap((c) => c.items.map((i) => i.widget)))))
    const strips = [...inHeads].filter((id) => widgetById(id)!.role === 'content')
    expect(strips.length).toBeGreaterThan(5)
    expect(strips.filter((id) => !widgetById(id)!.head)).toEqual([])
    const declared = WIDGETS.filter((w) => w.head).map((w) => w.id)
    // Every strip declared for a head stands in a factory board's head: none is declared and drawn nowhere.
    expect(declared.filter((id) => !inHeads.has(id))).toEqual([])
    // The flag is a strip's: a feed needs none (the head's fill row is one fixed height). No sender and no shared
    // panel (a Conditions box, whose strip is as tall as its data) says it may stand there.
    for (const w of WIDGETS.filter((w) => w.head)) {
      expect(w.role, w.id).toBe('content')
      expect(w.transmits, w.id).toBe('never')
      expect(w.source, w.id).toBe('cockpit')
    }
    // Every widget of every factory head may stand there by the gate's own rule.
    for (const id of inHeads) expect(mayStandInHead(WIDGET_CATALOG.get(id)!), id).toBe(true)
  })

  it('four displays may stand on a free board (the waterfall, the RF scope, the large TX meters, the bar meters); the needle meter and the radio line may not', () => {
    const free = (id: string) => widgetAllowed(WIDGET_CATALOG.get(id)!, 'free')
    expect(['waterfall', 'rfScope', 'txMetersPane', 'meterBars'].map(free)).toEqual([true, true, true, true])
    // Each reads and shows; none starts a transmission (and the sweep of every widget drawn alone, with no cockpit
    // behind it, finds no transmit control in any of them: registry.test.tsx).
    for (const id of ['waterfall', 'rfScope', 'txMetersPane', 'meterBars']) expect(WIDGET_CATALOG.get(id)!.transmits, id).toBe('never')
    // The needle is Phone's and CW's alone (a free board can stand beside a digital cockpit); the radio line is its
    // screen's.
    expect(['meterNeedle', 'radioLine', 'callRoster'].map(free)).toEqual([false, false, false])
  })

  it('`leads` is declared by the heavy widgets (the waterfall, the scopes, the Conditions map), and each already leads its stack on every factory board at every size', () => {
    expect(WIDGETS.filter((w) => w.leads).map((w) => w.id).sort()).toEqual(['conditionsMap', 'radioScope', 'rfScope', 'waterfall'])
    for (const b of OPERATING) {
      for (const l of [...Object.values(b.layouts), ...Object.values(b.head ?? {})]) {
        for (const c of l.cells) {
          const at = c.items.findIndex((i) => widgetById(i.widget)?.leads)
          expect(at <= 0, `${b.id}: "${c.items[Math.max(0, at)].widget}" stands at ${at} in its stack: the first edit would move it`).toBe(true)
        }
      }
    }
  })

  it('the Satellites view and its places are bound to the Satellites section, the Activation head to POTA/SOTA; nothing else is bound', () => {
    const bound = Object.fromEntries(WIDGETS.filter((w) => w.homes).map((w) => [w.id, w.homes]))
    expect(bound).toEqual({
      otaActivate: ['section-pota'],
      satSchedule: ['section-sats'],
      satPass: ['section-sats'],
      satRadio: ['section-sats'],
      satLog: ['section-sats'],
      satBirds: ['section-sats'],
      satGlobe: ['section-sats'],
    })
    // Each home a widget names is a home, and one whose frame the widget may stand in.
    for (const w of WIDGETS.filter((w) => w.homes)) {
      for (const h of w.homes!) {
        expect(HOME_IDS as readonly string[], w.id).toContain(h)
        expect(w.frames === 'any' || w.frames.includes(homeFrame(h as never)), `${w.id} in ${h}`).toBe(true)
      }
    }
  })

  it('a bound part is dropped from a free-library board and from another section’s, and named', () => {
    const b = { v: 1, id: 'mine', name: 'Mine', frame: 'free', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'satSchedule' }, { widget: 'satPass' }, { widget: 'otaActivate' }, { widget: 'clock' }] }] } } }
    const free = coerceBoard(b, WIDGET_CATALOG, { home: 'free' })
    const sats = coerceBoard(b, WIDGET_CATALOG, { home: 'section-sats' })
    if (!free.ok || !sats.ok) throw new Error('refused')
    expect(widgetsOf(free.board)).toEqual(['clock'])
    expect(free.left).toEqual([{ widget: 'otaActivate', why: 'home' }, { widget: 'satPass', why: 'home' }, { widget: 'satSchedule', why: 'home' }])
    expect(widgetsOf(sats.board)).toEqual(['satSchedule', 'satPass', 'clock'])
    expect(sats.left).toEqual([{ widget: 'otaActivate', why: 'home' }])
  })
})
