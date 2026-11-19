// @vitest-environment jsdom
//
// THE WIDGET REGISTRY (features/widgets/registry) AND THE WIDGET ITSELF (features/widgets/WidgetView):
//   · the registry is the shared list, derived, never copied — one truth;
//   · no widget can be a transmit or safety control: by type, at import, and by what each one DRAWS;
//   · every entry renders ALONE in a test host, with no props from App, and draws exactly the body the same
//     box draws beside a cockpit today;
//   · the per-pane text size carries over, and the selection bus links the widgets.
// Every rule is proven to FIRE on a planted breach, so a green run is a reading, not a blind pass.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, within } from '@testing-library/react'

vi.mock('../../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return {
    ...auto,
    getGettingOut: vi.fn(async () => ({
      count: 2,
      maxKm: 3200,
      reports: [
        { call: 'K1ABC', octant: 'E', km: 1500, band: '20m', snr: -12 },
        { call: 'G4XYZ', octant: 'NE', km: 3200, band: '20m', snr: -18 },
      ],
    })),
    getBandOutlook: vi.fn(async () => ({ bands: [], mufNow: 0 })),
    getSpaceWxScales: vi.fn(async () => ({ scales: { r: 0, s: 0, g: 0 }, alerts: [] })),
    getKc2gMuf: vi.fn(async () => []),
    getXrayNow: vi.fn(async () => ({ flux: 1e-7, asOf: 0 })),
    getDxpedWindows: vi.fn(async () => []),
    getKpForecast: vi.fn(async () => ({ points: [] })),
    getSolarIndices: vi.fn(async () => ({ days: [] })),
    getPathOutlook: vi.fn(async () => null),
    getDxccEntityLocations: vi.fn(async () => []),
    getOpeningsLog: vi.fn(async () => []),
    getSatellites: vi.fn(async () => null),
    getContests: vi.fn(async () => []),
    getSpectrumRow: vi.fn(() => Promise.reject(new Error('no spectrum here'))),
    // A configured rotator, so the Rotor widget draws its own ■ STOP (the antenna's, never a transmitter's).
    getSettings: vi.fn(async () => ({ rotatorModel: 202, rotatorHost: '' })),
    readRotator: vi.fn(async () => 180),
    readRotatorState: vi.fn(async () => null),
    getMoonStatus: vi.fn(async () => null),
    startMoonTrack: vi.fn(async () => ({ state: 'following', elevation: true, azDeg: null, elDeg: null })),
    getDeclination: vi.fn(async () => null),
    // The log entry's call (the live fixture lends one), for the Rotor widget's second line.
    rotatorBearingToCall: vi.fn(async () => ({ pointed: { bearing: 45, to: 'grid', grid: 'JO40', country: null }, km: 6500 })),
    getSatTrackStatus: vi.fn(async () => null),
    getOtaSpots: vi.fn(async () => []),
    getActivation: vi.fn(async () => ({ program: null, reference: null, qsoCount: 0 })),
    parksCount: vi.fn(async () => 0),
    huntedParksCount: vi.fn(async () => 0),
  }
})

import { SHARED_PANES } from '../sharedPanes'
import { STOP_CONTROL_WORDS } from '../panelState'
import {
  WIDGETS,
  defineWidgetId,
  isStopControlId,
  knownWidgetIds,
  namesAStopControl,
  paneFrameRole,
  widgetById,
} from './registry'
import { WidgetView } from './WidgetView'
import { BoxBody } from '../../components/panes/BoxBody'
import { PaneFrame } from '../../components/connect/PaneFrame'
import { usePaneContext, resolveSelection } from '../../components/connect/usePaneContext'
import type { BoxSelection } from '../../components/panes/CockpitBox'
import { selectStation, toggleBand } from './selectionBus'
import { setWidgetSettings } from './settings'
import { EMPTY_LENT, FULL_LENT, renderWidgetAlone, resetWidgetStores } from './widgets.testkit'
import type { AppLentWidgetData } from './appLent'

// Each widget renders, settles its mocked fetches and is compared; under a loaded full suite that outruns
// vitest's 5 s default, which is a budget, not a claim about the widgets. A test that hangs still fails.
vi.setConfig({ testTimeout: 60_000 })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(EMPTY_LENT)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  resetWidgetStores(null)
})

/** One instant for every draw: the clock and the beacon on the air now would otherwise differ between two
 *  draws of the same widget (frozen 1 ms before a 10 s beacon slot changes, so a moving clock fails every run). */
function freezeClock() {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(Date.UTC(2026, 9, 8, 12, 0, 9, 999)))
}

/** React's useId values differ between two roots; everything else must not. */
const html = (el: Element) => el.innerHTML.replace(/:r[0-9a-z]+:/g, ':id:')

describe('the registry is the shared list, derived', () => {
  it('has every shared-list entry once, in order, with its own id, box, role, weight and remote flag', () => {
    expect(WIDGETS.length, 'the registry is empty: every check below would be reading nothing').toBe(SHARED_PANES.length)
    expect(WIDGETS.map(({ id, pane, role, remote, ...rest }) => ({ id, pane, role, remote, ...('weight' in rest ? { weight: rest.weight } : {}) }))).toEqual(
      SHARED_PANES.map((e) => ({ ...e })),
    )
    expect([...knownWidgetIds()]).toEqual(SHARED_PANES.map((e) => e.id))
    for (const e of SHARED_PANES) expect(widgetById(e.id)?.pane).toBe(e.pane)
    expect(widgetById('nothing')).toBeUndefined()
  })

  it('hands the cockpit pane frame its role exactly: content is fit="content", fill is its weight', () => {
    for (const w of WIDGETS) {
      expect(paneFrameRole(w)).toEqual(w.role === 'content' ? { fit: 'content' } : { weight: w.weight })
    }
    expect(WIDGETS.some((w) => w.role === 'content') && WIDGETS.some((w) => w.role === 'fill'), 'only one role read').toBe(true)
  })

  it('carries a transmit class of never and the default settings on every entry', () => {
    for (const w of WIDGETS) {
      expect(w.transmits).toBe('never')
      expect(w.defaults).toEqual({ textScale: 1 })
    }
  })
})

describe('no widget can be a transmit or safety control', () => {
  it('by id: none is named for a stop control, and the check fires on every word of the name guard', () => {
    expect(WIDGETS.filter((w) => isStopControlId(w.id)).map((w) => w.id)).toEqual([])
    for (const word of STOP_CONTROL_WORDS) expect(isStopControlId(word), word).toBe(true)
    // Compared exactly as the name guard compares: case and separators do not hide a word.
    for (const id of ['stopTx', 'stop_tx', 'STOPTX', 'Ptt', 'enable-tx']) expect(isStopControlId(id), id).toBe(true)
    // Whole words, as the guard: a pane named for a keyer is not a stop control by name.
    expect(isStopControlId('voiceKeyer')).toBe(false)
  })

  it('by type, and at runtime for an id the type cannot see', () => {
    expect(defineWidgetId('bandScope')).toBe('bandScope')
    // @ts-expect-error a literal stop-control id does not compile
    expect(() => defineWidgetId('stopTx')).toThrow(/names a stop control/)
    // @ts-expect-error case and separators do not hide it from the type either
    expect(() => defineWidgetId('Stop_TX')).toThrow(/names a stop control/)
    // @ts-expect-error
    expect(() => defineWidgetId('ptt')).toThrow(/names a stop control/)
    const plain: string = 'abort'
    expect(() => defineWidgetId(plain)).toThrow(/names a stop control/)
  })

  it('by type: a widget is given its id and instance, and nothing App could hand it', () => {
    // @ts-expect-error a widget takes no App props
    void (<WidgetView id="clock" instance="a" prop={null} />)
    expect(true).toBe(true)
  })
})

/** A transmit control by its accessible name: the name guard's words, plus every sender's (the dashboard
 *  rail's sweep). */
const SENDER = /\b(ptt|push to talk|tx|transmit\w*|key(ing)?|unkey|tune|cq|send\w*|halt|abort)\b/i
const CONTROL = 'button, input, select, textarea, a[href], [role="button"], [role="switch"], [role="checkbox"], [role="menuitem"], [role="radio"], [role="slider"], [role="tab"], [role="combobox"]'

function nameOf(el: Element): string {
  const by = el.getAttribute('aria-labelledby')
  const labelled = by ? by.split(/\s+/).map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '').join(' ') : ''
  return (el.getAttribute('aria-label') || labelled || el.textContent || el.getAttribute('title') || '').trim()
}

/** The one stop a widget may draw: the Rotor's ■ STOP, which stops the antenna and keys nothing. */
const ANTENNA_STOP = { widget: 'rotor', name: /^(■\s*)?stop$/i }

/** Every control in `root` the stop line would treat as a transmit or stop control, as "widget: name". */
function txControls(widget: string, root: Element): string[] {
  const out: string[] = []
  for (const el of root.querySelectorAll(CONTROL)) {
    // Its accessible name and its ids. Not a title beside a name: that is a description, and the
    // Amplifier's Standby rightly explains there that it does NOT stop a transmission.
    const names = [nameOf(el), el.id, el.getAttribute('name') ?? ''].filter(Boolean)
    const flagged = names.find((n) => namesAStopControl(n) || SENDER.test(n))
    if (!flagged) continue
    if (widget === ANTENNA_STOP.widget && ANTENNA_STOP.name.test(nameOf(el))) continue
    out.push(`${widget}: ${flagged}`)
  }
  return out
}

describe('every widget renders alone, with no props from App', () => {
  for (const [fixture, lent] of [
    ['an empty station', EMPTY_LENT],
    ['a live station', FULL_LENT],
  ] as const) {
    it(`draws every entry over ${fixture}, exactly as the same box draws beside a cockpit`, async () => {
      freezeClock()
      resetWidgetStores(lent)
      const blank: string[] = []
      for (const w of WIDGETS) {
        const instance = `test.${w.id}`
        const { container, unmount } = await renderWidgetAlone(w.id, instance)
        const frame = container.querySelector(`.pane-frame[data-widget="${w.id}"]`)
        expect(frame, `"${w.id}" drew no frame`).not.toBeNull()
        expect(container.querySelector('.view-crash'), `"${w.id}" crashed`).toBeNull()
        const body = frame!.querySelector(':scope > .pane-body')!
        if (body.innerHTML === '') blank.push(w.id)
        const drawn = html(body)
        unmount()
        // The same box today: the cockpit boxes' body, given the same lent source and selection.
        const selection: BoxSelection = { selectedCall: null, onSelectCall: selectStation, focusBand: null, toggleFocusBand: toggleBand, intent: 'dx' }
        let r!: ReturnType<typeof render>
        await act(async () => {
          r = render(<BoxBody pane={w.pane} source={lent} selection={selection} instance={instance} />)
        })
        for (let i = 0; i < 4; i++) await act(async () => {})
        expect(drawn, `"${w.id}" draws other than its box`).toBe(html(r.container))
        r.unmount()
      }
      expect(blank, 'these widgets drew an empty body').toEqual([])
    })
  }

  it('draws nothing for an id it does not know, or while App lends nothing (never a made-up station)', async () => {
    expect((await renderWidgetAlone('nothing')).container.innerHTML).toBe('')
    cleanup()
    resetWidgetStores(null)
    expect((await renderWidgetAlone('clock')).container.innerHTML).toBe('')
  })
})

describe('no widget draws a transmit control', () => {
  it('sweeps every widget over a live station: no control named for a transmit or a stop, but the rotator’s', async () => {
    resetWidgetStores(FULL_LENT)
    const found: string[] = []
    let controls = 0
    for (const w of WIDGETS) {
      const { container, unmount } = await renderWidgetAlone(w.id)
      controls += container.querySelectorAll(CONTROL).length
      found.push(...txControls(w.id, container))
      // The allowance is read, not assumed: the Rotor draws its STOP here.
      if (w.id === 'rotor') {
        expect([...container.querySelectorAll(CONTROL)].some((el) => ANTENNA_STOP.name.test(nameOf(el))), 'the rotator’s STOP never drew').toBe(true)
      }
      unmount()
    }
    expect(controls, 'the widgets drew no control at all: the sweep is reading nothing').toBeGreaterThan(10)
    expect(found).toEqual([])
  })

  it('FIRES: a planted transmit control is caught, by name, by a title that is its name, and by id', () => {
    const root = document.createElement('div')
    root.innerHTML = [
      '<button>Stop TX</button>',
      '<button aria-label="Push to talk">●</button>',
      '<button title="PTT"></button>',
      '<button id="haltTx">x</button>',
      '<div role="button">Send CQ</div>',
      '<button>■ STOP</button>',
      '<button>Point</button>',
    ].join('')
    expect(txControls('clock', root)).toEqual(['clock: Stop TX', 'clock: Push to talk', 'clock: PTT', 'clock: haltTx', 'clock: Send CQ', 'clock: ■ STOP'])
    // The antenna's STOP is allowed in the Rotor widget only.
    expect(txControls('rotor', root)).not.toContain('rotor: ■ STOP')
  })
})

describe('the text size carries over', () => {
  it('a widget’s body carries its factor exactly as a Conditions box’s body does, and none at 1', async () => {
    resetWidgetStores(FULL_LENT)
    const box = (scale: number) => {
      const Host = () => {
        const { ctx } = usePaneContext({
          myGrid: 'EN52', theme: 'dark', intent: 'dx', prop: null, needByCall: new Map(), rigBand: null, selectedCall: null,
          selection: resolveSelection(null, [], null), onSelectCall: () => {}, focusBand: null, toggleFocusBand: () => {},
        })
        return <PaneFrame slotId="left1" paneId="clock" ctx={ctx} onAssign={() => {}} textScale={scale} />
      }
      const r = render(<Host />)
      const b = r.container.querySelector('.pane-frame[data-slot] > .pane-body')!
      const out = { style: b.getAttribute('style'), parent: b.parentElement!.className }
      r.unmount()
      return out
    }
    for (const scale of [1, 0.8, 1.3, 1.6]) {
      setWidgetSettings('t.clock', { textScale: scale })
      const { container, unmount } = await renderWidgetAlone('clock', 't.clock')
      const b = container.querySelector('.pane-frame[data-slot] > .pane-body')
      expect(b, 'the widget’s body is not where the sheet’s box text-size rule reads it').not.toBeNull()
      expect({ style: b!.getAttribute('style'), parent: b!.parentElement!.className }, `at ${scale}`).toEqual(box(scale))
      unmount()
    }
    // CONTROL: the factor was written at all (the box frame draws one off 1).
    expect(box(1.3).style).toContain('--box-text-scale: 1.3')
  })

  it('a per-instance size re-renders its widget only, and is clamped into the menu’s range', async () => {
    const a = await renderWidgetAlone('clock', 'a')
    const b = await renderWidgetAlone('clock', 'b')
    await act(async () => setWidgetSettings('a', { textScale: 9 }))
    const style = (r: typeof a) => r.container.querySelector('.pane-body')!.getAttribute('style')
    expect(style(a)).toContain('--box-text-scale: 1.6')
    expect(style(b)).toBeNull()
  })
})

describe('the selection bus links the widgets', () => {
  it('a station selected in one widget fills the Selection widget, and nothing App owns moves', async () => {
    const lent: AppLentWidgetData = { ...FULL_LENT, neededBoard: { ...FULL_LENT.neededBoard!, onSelect: vi.fn() } }
    resetWidgetStores(lent)
    const sel = await renderWidgetAlone('selection')
    expect(sel.container.textContent).not.toContain('K1CW')
    const needed = await renderWidgetAlone('neededBoard')
    const row = [...needed.container.querySelectorAll<HTMLElement>('.np-row')].find((r) => r.textContent?.includes('K1CW'))
    expect(row, 'the Needed widget drew no K1CW row').toBeTruthy()
    await act(async () => row!.click())
    expect(sel.container.textContent, 'the Selection widget did not follow the bus').toContain('K1CW')
    // The board's own select (App's selection) is never what a widget's click calls.
    expect(lent.neededBoard!.onSelect).not.toHaveBeenCalled()
  })

  it('a band tile toggles the selected band for every widget', async () => {
    resetWidgetStores(FULL_LENT)
    const tiles = await renderWidgetAlone('bandTiles', 'tiles')
    const tile = within(tiles.container).queryAllByRole('button').find((b) => /20m/.test(b.textContent ?? ''))
    expect(tile, 'no 20m tile to press').toBeTruthy()
    const { widgetSelection } = await import('./selectionBus')
    await act(async () => tile!.click())
    expect(widgetSelection().band).toBe('20m')
    await act(async () => tile!.click())
    expect(widgetSelection().band).toBeNull()
  })
})
