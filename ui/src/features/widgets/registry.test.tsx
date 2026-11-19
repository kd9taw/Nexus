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
  buildWidgets,
  defineWidgetId,
  excludedWidgetIds,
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
import { TX_CONTROL_NAME } from '../../components/txControlNames.testkit'
import { paneById } from '../../components/connect/panes'
import { paneRoleStyle } from '../../components/panes/CockpitPaneFrame'
import { loadGetoutSort } from '../getoutSort'
import { t } from '../../i18n'
import { setWidgetSettings } from './settings'
import { EMPTY_LENT, FULL_FEEDS, FULL_LENT, renderWidgetAlone, resetWidgetStores } from './widgets.testkit'
import type { FeedBoards } from '../selfFed/feeds'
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

  it('takes its title from the Conditions box, and its minimums from the cockpit pane frame, inventing none', () => {
    for (const w of WIDGETS) {
      expect(w.title, w.id).toBe(paneById(w.pane)!.title)
      expect(w.title.length, `${w.id} has no title`).toBeGreaterThan(0)
      const frame = paneRoleStyle(w.role === 'fill' ? { weight: w.weight } : { fit: 'content' })
      expect(w.minHeight, w.id).toBe(frame.minHeight == null ? null : String(frame.minHeight))
      expect(w.minWidth, w.id).toBeNull()
    }
    // What that reads today: a fill widget floors at the host's stock fill floor, a content widget at nothing.
    expect(new Set(WIDGETS.filter((w) => w.role === 'fill').map((w) => w.minHeight))).toEqual(new Set(['var(--cockpit-fill-min, 0)']))
    expect(new Set(WIDGETS.filter((w) => w.role === 'content').map((w) => w.minHeight))).toEqual(new Set([null]))
  })
})

describe('no widget can be a transmit or safety control', () => {
  it('by id: none is named for a stop control, and the check fires on every word of the name guard', () => {
    expect(WIDGETS.filter((w) => isStopControlId(w.id)).map((w) => w.id)).toEqual([])
    expect(excludedWidgetIds(), 'a shared-list id names a stop control and was left out of the registry').toEqual([])
    for (const word of STOP_CONTROL_WORDS) expect(isStopControlId(word), word).toBe(true)
    // Compared exactly as the name guard compares: case and separators do not hide a word.
    for (const id of ['stopTx', 'stop_tx', 'STOPTX', 'Ptt', 'enable-tx']) expect(isStopControlId(id), id).toBe(true)
    // Whole words, as the guard: a pane named for a keyer is not a stop control by name.
    expect(isStopControlId('voiceKeyer')).toBe(false)
  })

  it('at import: a stop-word entry is LEFT OUT and reported, never thrown (a throw would blank the window)', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const planted = [...SHARED_PANES, { id: 'stopTx', pane: 'clock', role: 'content', remote: true }, { id: 'PTT', pane: 'clock', role: 'content', remote: true }] as const
    let built!: ReturnType<typeof buildWidgets>
    expect(() => (built = buildWidgets(planted))).not.toThrow()
    expect(built.excluded).toEqual(['stopTx', 'PTT'])
    expect(built.widgets.map((w) => w.id)).toEqual(SHARED_PANES.map((e) => e.id))
    expect(errors).toHaveBeenCalledTimes(2)
    errors.mockRestore()
  })

  it('by type, for ids written in code; defineWidgetId never throws on anything read at runtime', () => {
    expect(defineWidgetId('bandScope')).toBe('bandScope')
    // @ts-expect-error a literal stop-control id does not compile
    defineWidgetId('stopTx')
    // @ts-expect-error case and separators do not hide it from the type either
    defineWidgetId('Stop_TX')
    // @ts-expect-error
    defineWidgetId('ptt')
    // A string from a file is not the type's to judge: it passes through, and isStopControlId is its check.
    const fromFile: string = 'abort'
    expect(() => defineWidgetId(fromFile)).not.toThrow()
    expect(isStopControlId(fromFile)).toBe(true)
  })

  it('by type: a widget is given its id and instance, and nothing App could hand it', () => {
    // @ts-expect-error a widget takes no App props
    void (<WidgetView id="clock" instance="a" prop={null} />)
    expect(true).toBe(true)
  })
})

/** Every kind of element a pointer or a key can act on: native controls, focusable elements, every
 *  interactive ARIA role, and (below) anything React gave a click or key handler. */
const CONTROL = [
  'button', 'input', 'select', 'textarea', 'summary', 'a', '[tabindex]',
  ...['button', 'switch', 'checkbox', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'radio', 'slider', 'tab', 'combobox', 'option', 'link', 'treeitem', 'gridcell', 'spinbutton'].map((r) => `[role="${r}"]`),
].join(', ')

/** Handlers that make an element act on a press, as React attaches them (its props on the DOM node). */
const PRESS_HANDLERS = ['onClick', 'onMouseDown', 'onMouseUp', 'onPointerDown', 'onPointerUp', 'onKeyDown', 'onKeyUp', 'onDoubleClick'] as const

function hasReactPressHandler(el: Element): boolean {
  const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
  if (!key) return false
  const props = (el as unknown as Record<string, Record<string, unknown>>)[key]
  return PRESS_HANDLERS.some((h) => typeof props?.[h] === 'function')
}

/** Every element in `root` that can be acted on. */
function controlsIn(root: Element): Element[] {
  const out = new Set<Element>(root.querySelectorAll(CONTROL))
  for (const el of root.querySelectorAll('*')) if (hasReactPressHandler(el)) out.add(el)
  return [...out]
}

/** The accessible name as a screen reader computes it (aria-labelledby, aria-label, content, title). */
function nameOf(el: Element): string {
  const by = el.getAttribute('aria-labelledby')
  const labelled = by ? by.split(/\s+/).map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '').join(' ') : ''
  return (labelled || el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '').trim()
}

/** The one stop a widget may draw: the Rotor's ■ STOP, which stops the antenna and keys nothing. */
const ANTENNA_STOP = { widget: 'rotor', name: /^(■\s*)?stop$/i }

/** The words a widget's control may carry although they name a stop, each EXACTLY one catalogue string on
 *  one widget, and why: a description that names a stop to say what the control is not, or the antenna's.
 *  Read in the catalogue's words, so a reworded string is a red here, not a silent pass. */
const ALLOWED_WORDS: ReadonlyArray<{ widget: string; text: () => string; why: string }> = [
  { widget: 'rotor', text: () => t('rotor.pane.stop.title'), why: 'the title of the antenna’s ■ STOP: it stops the rotator' },
  { widget: 'amp', text: () => t('amp.strip.toStandby.title'), why: 'Standby’s title, which says it does NOT stop a transmission' },
]

/** Every control in `root` the stop line would treat as a transmit or stop control, as "widget: string".
 *  Every word a control carries is read, TOGETHER and not first-non-empty: its accessible name, its
 *  aria-label, its content, its title, its id and its name attribute — a label saying "Hold" over content
 *  saying "PTT" is caught. The Rotor's STOP is allowed only as its accessible name; its id, title and the
 *  rest are still read. */
function txControls(widget: string, root: Element): string[] {
  const out: string[] = []
  for (const el of controlsIn(root)) {
    const name = nameOf(el)
    const strings = [name, el.getAttribute('aria-label'), el.textContent?.trim(), el.getAttribute('title'), el.id, el.getAttribute('name')]
    for (const str of new Set(strings.filter((x): x is string => !!x))) {
      if (!(namesAStopControl(str) || TX_CONTROL_NAME.test(str))) continue
      if (widget === ANTENNA_STOP.widget && str === name && ANTENNA_STOP.name.test(str)) continue
      if (str === el.getAttribute('title') && ALLOWED_WORDS.some((a) => a.widget === widget && a.text() === str)) continue
      out.push(`${widget}: ${str}`)
    }
  }
  return out
}

/** A Conditions box's body, in a real PaneFrame, over the same lent data and feed boards a widget is given —
 *  built the way ConnectView builds it (its own pane context, the boards handed in), not through the
 *  widget's path. */
function ConditionsBox({ pane, lent, feeds, instance }: { pane: (typeof WIDGETS)[number]['pane']; lent: AppLentWidgetData; feeds: FeedBoards; instance: string }) {
  const { ctx } = usePaneContext({
    ...lent,
    ...feeds,
    intent: 'dx',
    rigBand: lent.rigBand ?? null,
    selectedCall: null,
    selection: resolveSelection(null, lent.stations, lent.prop),
    onSelectCall: () => {},
    focusBand: null,
    toggleFocusBand: () => {},
  })
  return <PaneFrame slotId={instance} paneId={pane} ctx={ctx} onAssign={() => {}} />
}

describe('every widget renders alone, with no props from App', () => {
  for (const [fixture, lent, feeds] of [
    ['an empty station', EMPTY_LENT, {}],
    ['a live station', FULL_LENT, FULL_FEEDS],
  ] as const) {
    it(`draws every entry over ${fixture}, exactly as the same box draws beside a cockpit`, async () => {
      freezeClock()
      resetWidgetStores(lent, feeds)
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
        // …and as the box draws on Conditions: a real PaneFrame, its context built apart from the widget's.
        let c!: ReturnType<typeof render>
        await act(async () => {
          c = render(<ConditionsBox pane={w.pane} lent={lent} feeds={feeds} instance={instance} />)
        })
        for (let i = 0; i < 4; i++) await act(async () => {})
        expect(drawn, `"${w.id}" draws other than its Conditions box`).toBe(html(c.container.querySelector('.pane-frame > .pane-body')!))
        c.unmount()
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
    resetWidgetStores(FULL_LENT, FULL_FEEDS)
    const found: string[] = []
    let controls = 0
    for (const w of WIDGETS) {
      const { container, unmount } = await renderWidgetAlone(w.id)
      controls += controlsIn(container).length
      found.push(...txControls(w.id, container))
      // The allowance is read, not assumed: the Rotor draws its STOP here.
      if (w.id === 'rotor') {
        expect(controlsIn(container).some((el) => ANTENNA_STOP.name.test(nameOf(el))), 'the rotator’s STOP never drew').toBe(true)
      }
      unmount()
    }
    expect(controls, 'the widgets drew no control at all: the sweep is reading nothing').toBeGreaterThan(10)
    expect(found).toEqual([])
  })

  it('FIRES: a planted transmit control is caught, whatever kind of element and wherever its words are', () => {
    const { container } = render(
      <div>
        <button>Stop TX</button>
        <button aria-label="Push to talk">●</button>
        <button title="PTT"></button>
        <button id="haltTx">x</button>
        <div role="button">Send CQ</div>
        <button>■ STOP</button>
        <button>Point</button>
        {/* The review's three: a focusable div with a click handler, an option, a label over other words. */}
        <div tabIndex={0} onClick={() => {}}>Send CQ now</div>
        <div role="option">PTT</div>
        <button aria-label="Hold">PTT ●</button>
        {/* Found by its React handler alone: no role, no tabindex. */}
        <span onClick={() => {}}>Tune</span>
        {/* The antenna STOP's allowance is for its name only: an id still counts. */}
        <button id="stopTx">■ STOP</button>
      </div>,
    )
    expect(txControls('clock', container)).toEqual([
      'clock: Stop TX',
      'clock: Push to talk',
      'clock: PTT',
      'clock: haltTx',
      'clock: Send CQ',
      'clock: ■ STOP',
      'clock: Send CQ now',
      'clock: PTT',
      'clock: PTT ●',
      'clock: ■ STOP',
      'clock: stopTx',
      'clock: Tune',
    ])
    // An allowed description counts only on its own widget and only as a title.
    const { container: amp } = render(
      <div>
        <button title={t('amp.strip.toStandby.title')}>Standby</button>
        <button>{t('amp.strip.toStandby.title')}</button>
      </div>,
    )
    expect(txControls('amp', amp)).toEqual([`amp: ${t('amp.strip.toStandby.title')}`])
    expect(txControls('clock', amp).length, 'on another widget the title counts').toBe(2)
    // In the Rotor widget its ■ STOP name is allowed; the planted id is not.
    expect(txControls('rotor', container).filter((x) => /STOP|stopTx/.test(x))).toEqual(['rotor: stopTx'])
  })
})

describe('the text size carries over', () => {
  it('a widget’s body carries its factor exactly as a Conditions box’s body does, and none at 1', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS)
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

describe('each instance keeps its own choices', () => {
  it('two Getting Out widgets: a sort chosen in one leaves the other, now and when both are drawn again', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS)
    const a = await renderWidgetAlone('getout', 'board.a')
    const b = await renderWidgetAlone('getout', 'board.b')
    const radio = (r: typeof a, name: RegExp) => within(r.container).getByRole('radio', { name }) as HTMLInputElement
    expect(radio(a, /distance/i).checked && radio(b, /distance/i).checked, 'both start on the stock sort').toBe(true)
    await act(async () => radio(a, /a.z/i).click())
    expect(radio(a, /a.z/i).checked).toBe(true)
    expect(radio(b, /distance/i).checked, 'the other instance moved').toBe(true)
    // Kept per instance, not per widget: the stored choice is keyed by each one's own name.
    expect([loadGetoutSort('board.a'), loadGetoutSort('board.b')]).toEqual(['call', 'distance'])
    a.unmount()
    b.unmount()
    const b2 = await renderWidgetAlone('getout', 'board.b')
    expect(radio(b2, /distance/i).checked, 'drawn again, the other instance took the first one’s sort').toBe(true)
  })
})

describe('the selection bus links the widgets', () => {
  it('a station selected in one widget fills the Selection widget, and nothing App owns is called', async () => {
    const lent: AppLentWidgetData = { ...FULL_LENT, onWorkSpot: vi.fn(), onPoint: vi.fn() }
    const feeds: FeedBoards = {
      ...FULL_FEEDS,
      neededBoard: { ...FULL_FEEDS.neededBoard!, onSelect: vi.fn(), onWork: vi.fn(), onQsy: vi.fn() },
      spotsFeed: { rows: FULL_FEEDS.spotsFeed!.rows, board: { ...FULL_FEEDS.spotsFeed!.board, onSelect: vi.fn(), onWork: vi.fn() } },
    }
    const appHandlers = () => ({
      neededSelect: feeds.neededBoard!.onSelect,
      neededWork: feeds.neededBoard!.onWork,
      neededQsy: feeds.neededBoard!.onQsy,
      spotsSelect: feeds.spotsFeed!.board.onSelect,
      spotsWork: feeds.spotsFeed!.board.onWork,
      workSpot: lent.onWorkSpot,
      point: lent.onPoint,
    })
    resetWidgetStores(lent, feeds)
    const sel = await renderWidgetAlone('selection')
    expect(sel.container.textContent).not.toContain('K1ABC')
    // A pure select: a Getting Out row selects its station and does nothing else.
    const getout = await renderWidgetAlone('getout')
    const row = [...getout.container.querySelectorAll<HTMLElement>('[title]')].find((r) => r.title === t('connect.getout.select.title', { call: 'K1ABC' }))
    expect(row, 'the Getting Out widget drew no K1ABC row').toBeTruthy()
    await act(async () => row!.click())
    expect(sel.container.textContent, 'the Selection widget did not follow the bus').toContain('K1ABC')
    for (const [name, fn] of Object.entries(appHandlers())) expect(fn, `${name} was called by a select`).not.toHaveBeenCalled()
  })

  it('a Needed row is select AND Work, as on the Needed board: the select goes to the bus, the Work to App', async () => {
    const feeds: FeedBoards = { ...FULL_FEEDS, neededBoard: { ...FULL_FEEDS.neededBoard!, onSelect: vi.fn(), onWork: vi.fn() } }
    resetWidgetStores(FULL_LENT, feeds)
    const sel = await renderWidgetAlone('selection')
    const needed = await renderWidgetAlone('neededBoard')
    const row = [...needed.container.querySelectorAll<HTMLElement>('.np-row')].find((r) => r.textContent?.includes('K1CW'))
    expect(row, 'the Needed widget drew no K1CW row').toBeTruthy()
    await act(async () => row!.click())
    expect(sel.container.textContent, 'the Selection widget did not follow the bus').toContain('K1CW')
    // App's selection is never what a widget's click sets…
    expect(feeds.neededBoard!.onSelect).not.toHaveBeenCalled()
    // …and the row's Work is the board's own, passed through unchanged (it moves the rig and keys nothing).
    expect(feeds.neededBoard!.onWork).toHaveBeenCalledTimes(1)
  })

  it('a band tile toggles the selected band for every widget', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS)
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
