// @vitest-environment jsdom
//
// A SHARED PANEL DRAWS THE SAME ON EVERY BOARD. The shared panels (the Conditions boxes) may stand on any
// mode's board and on a free board. Whichever screen hosts the board, the panel is drawn through the widget
// registry over what the window lends (features/widgets/appLent), and its body is the body the same box
// draws on Conditions and beside a cockpit:
//   · every one of them, through FT's, Phone's, CW's and a digital screen's board renderer and alone (a free
//     board), draws the same body as the box body does over the same lent data;
//   · under a key that is not one of a cockpit's own box slots it still draws (a panel the editor placed is
//     not one of the six kept boxes);
//   · with nothing lent it draws nothing on any of them, never a made-up station.
// registry.test.tsx holds the comparison with a real Conditions frame; this widens it to the board hosts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { ReactNode } from 'react'

vi.mock('../../api', async (importOriginal) =>
  (await import('./widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { boxWidgets } from './registry'
import { BoxBody } from '../../components/panes/BoxBody'
import type { BoxSelection } from '../../components/panes/CockpitBox'
import { selectStation, toggleBand } from './selectionBus'
import { isBoxId } from '../panelState'
import { EMPTY_LENT, FULL_FEEDS, FULL_LENT, resetWidgetStores } from './widgets.testkit'
import { renderFtWidget } from './ft/ftBoards'
import { FtFrameProvider } from './ft/ftFrame'
import { renderRadioWidget } from './radio/radioBoards'
import { RadioFrameProvider } from './radio/radioFrame'
import { renderDigitalWidget } from './digital/digitalBoards'
import { WidgetView } from './WidgetView'
import { renderBoardWidget } from './renderBoardWidget'
import { FRAME_IDS } from '../boards/frames'
import type { BoardItemContext } from '../boards/BoardCanvas'

vi.setConfig({ testTimeout: 120_000 })

const BOXES = boxWidgets()

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  resetWidgetStores(null)
})

function freezeClock() {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(Date.UTC(2026, 9, 8, 12, 0, 9, 999)))
}
const html = (el: Element) => el.innerHTML.replace(/:r[0-9a-z]+:/g, ':id:')

const ctx = (widget: string, key: string): BoardItemContext =>
  ({ item: { key, widget, role: 'content', weight: 1, stretch: false, floor: null }, cell: {} as never, settings: undefined }) as BoardItemContext

/** Each board host: its name, the scope its instances are keyed under, and how it draws one item. */
const HOSTS: Array<[name: string, scope: string, draw: (c: BoardItemContext) => ReactNode]> = [
  ['a free board', 'free', (c) => <WidgetView id={c.item.widget} instance={`free.${c.item.key}`} />],
  // FT's frame draws the boxes the operator kept itself (its six slots: title, picker, ✕), as the cockpit's does.
  ['the FT board', 'ft', (c) => <FtFrameProvider actions={{ onCall: () => {}, renderBox: (box) => (isBoxId(box) ? <div className="kept-box" data-box={box} /> : null) }}>{renderFtWidget(c)}</FtFrameProvider>],
  ['the Phone board', 'phone', (c) => <RadioFrameProvider panes={{}}>{renderRadioWidget(c, 'phone')}</RadioFrameProvider>],
  ['the CW board', 'cw', (c) => <RadioFrameProvider panes={{}}>{renderRadioWidget(c, 'cw')}</RadioFrameProvider>],
  ['a digital board (RTTY)', 'rtty', (c) => renderDigitalWidget(c, 'rtty')],
]

async function drawn(node: ReactNode) {
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(<>{node}</>)
  })
  for (let i = 0; i < 4; i++) await act(async () => {})
  return r
}

describe('every shared panel draws on every board as its box does', () => {
  for (const [fixture, lent, feeds] of [
    ['an empty station', EMPTY_LENT, {}],
    ['a live station', FULL_LENT, FULL_FEEDS],
  ] as const) {
    for (const [host, scope, draw] of HOSTS) {
      it(`${host}, over ${fixture}: each of the ${BOXES.length} draws the box's own body`, async () => {
        freezeClock()
        resetWidgetStores(lent, feeds)
        const selection: BoxSelection = { selectedCall: null, onSelectCall: selectStation, focusBand: null, toggleFocusBand: toggleBand, intent: 'dx' }
        const blank: string[] = []
        for (const w of BOXES) {
          // A key of the editor's own making: not one of a cockpit's six box slots.
          const key = `placed-${w.id}`
          const instance = `${scope}.${key}`
          const r = await drawn(draw(ctx(w.id, key)))
          const frame = r.container.querySelector(`.pane-frame[data-widget="${w.id}"]`)
          expect(frame, `${host}: "${w.id}" drew no frame`).not.toBeNull()
          expect(frame!.getAttribute('data-slot'), `${host}: "${w.id}" stands under another instance`).toBe(instance)
          expect(r.container.querySelector('.view-crash'), `${host}: "${w.id}" crashed`).toBeNull()
          const body = frame!.querySelector(':scope > .pane-body')!
          if (body.innerHTML === '') blank.push(w.id)
          const got = html(body)
          r.unmount()
          const box = await drawn(<BoxBody pane={w.pane} source={lent} selection={selection} instance={instance} />)
          expect(got, `${host}: "${w.id}" draws other than its box`).toBe(html(box.container))
          box.unmount()
        }
        expect(blank, `${host}: these panels drew an empty body`).toEqual([])
      })
    }
  }

  it('FT: a box the operator kept in one of the six slots is still the frame\'s own box', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS)
    const draw = HOSTS.find(([, scope]) => scope === 'ft')![2]
    const r = await drawn(draw(ctx('clock', 'box2')))
    expect(r.container.querySelector('.kept-box[data-box="box2"]')).not.toBeNull()
    expect(r.container.querySelector('.pane-frame')).toBeNull()
    r.unmount()
  })

  it('the Conditions map, the one shared panel that is not a box, draws on every host over the lend and not without it', async () => {
    for (const [host, , draw] of HOSTS) {
      resetWidgetStores(FULL_LENT, FULL_FEEDS)
      const live = await drawn(draw(ctx('conditionsMap', 'placed-map')))
      expect(live.container.querySelector('.view-crash'), host).toBeNull()
      expect(live.container.textContent !== '' || live.container.querySelector('canvas, svg, .maplibregl-map, [data-widget], [class*="map"]') != null, `${host}: the map drew nothing over a live station`).toBe(true)
      live.unmount()
      resetWidgetStores(null)
      const none = await drawn(draw(ctx('conditionsMap', 'placed-map')))
      expect(none.container.querySelector('canvas, svg, .maplibregl-map, [class*="map"]'), `${host}: a map with nothing lent`).toBeNull()
      none.unmount()
    }
  })

  it('the one renderer by frame draws a shared panel as each frame’s own renderer does, on all eleven frames', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS)
    for (const frame of FRAME_IDS) {
      const c = ctx('clock', 'placed-clock')
      const one = await drawn(renderBoardWidget(frame, c))
      const frameEl = one.container.querySelector('.pane-frame[data-widget="clock"]')
      expect(frameEl, `${frame}: the shared panel drew no frame`).not.toBeNull()
      expect(frameEl!.getAttribute('data-slot'), frame).toBe(`${frame}.placed-clock`)
      one.unmount()
    }
    // A place's own name is the instance's scope where the host gives one (a free board in the side stage).
    const staged = await drawn(renderBoardWidget('free', ctx('clock', 'k'), 'stage'))
    expect(staged.container.querySelector('.pane-frame')!.getAttribute('data-slot')).toBe('stage.k')
    staged.unmount()
  })

  it('with nothing lent, no host draws one (never a made-up station)', async () => {
    resetWidgetStores(null)
    for (const [host, , draw] of HOSTS) {
      const r = await drawn(draw(ctx('clock', 'placed-clock')))
      expect(r.container.querySelector('.pane-frame'), host).toBeNull()
      r.unmount()
    }
  })
})
