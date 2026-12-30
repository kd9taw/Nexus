// @vitest-environment jsdom
//
// FT'S PANES AS WIDGETS (features/widgets/ft/FtWidgets, registered in features/widgets/cockpitWidgets):
//   · every one renders ALONE in the test host, its id and instance and nothing else, from the self-fed
//     slices; with nothing staged it draws nothing (never a made-up station);
//   · it draws the cockpit's own pane: the same component over the same values draws the same body;
//   · no widget draws a stop control, read by the stop line's name guard over everything it draws;
//   · a double-click works a station ONLY inside an FT frame, through the frame's own handler, once; outside
//     one it is inert;
//   · the senders stand in the FT frame only, by the registry's own catalogue.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

vi.mock('../../../api', async (importOriginal) => (await import('../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import * as api from '../../../api'
import { WIDGETS, WIDGET_CATALOG, widgetById } from '../registry'
import { COCKPIT_WIDGETS } from '../cockpitWidgets'
import { RADIO_WIDGETS } from '../radio/radioWidgetEntries'
import { DIGITAL_WIDGETS } from '../digital/digitalWidgets'
import { widgetAllowed } from '../../boards/boardSchema'
import { FULL_FEEDS, FULL_FT, FULL_LENT, renderWidgetAlone, resetWidgetStores } from '../widgets.testkit'
import { controlsIn, txControls } from '../txSweep.testkit'
import { WidgetView } from '../WidgetView'
import { FtFrameProvider, type FtFrameActions } from './ftFrame'
import { ftHistory } from './FtWidgets'
import { OperateRoster } from '../../../components/OperateRoster'
import { DEFAULT_ROSTER_SORT } from '../../../components/OperateRoster'
import { t } from '../../../i18n'
import { isTransmitCall } from '../../boards/txApi.testkit'
import { ftSlicesFrom } from '../../selfFed/ft'
import { APP_SNAPSHOT } from '../../../appCockpits.testkit'
import type { AppSnapshot } from '../../../types'

vi.setConfig({ testTimeout: 60_000 })

// FT's own widgets: the cockpit list less the Phone and CW radio readouts it also carries.
// FT's own: the cockpit list less the Phone/CW radio readouts and the Conditions map (each tested with its own).
// Not FT's: the radio readouts, the digital frames' panes, the Conditions map and the sections' tables (free boards' widgets).
const NOT_FT = new Set(['conditionsMap', 'neededTable', 'spotsTable', 'bandMap', 'otaHunt', 'otaActivate', 'satSchedule', 'satPass', 'satRadio', 'satLog', 'satBirds', 'satGlobe'])
const FT_IDS = COCKPIT_WIDGETS.filter((w) => !RADIO_WIDGETS.some((r) => r.id === w.id) && !DIGITAL_WIDGETS.some((d) => d.id === w.id) && !NOT_FT.has(w.id)).map((w) => w.id)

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
  resetWidgetStores(null)
})

const html = (el: Element) => el.innerHTML.replace(/:r[0-9a-z]+:/g, ':id:')

describe('every FT widget renders alone, from the stores', () => {
  it('the seventeen are registered, each a cockpit widget with its component', () => {
    // The Guided board's four stand after Needed on this band, then the Moon.
    expect(FT_IDS).toEqual(['radioLine', 'waterfall', 'rfScope', 'callRoster', 'bandActivity', 'rxfreq', 'neededBand', 'guidedContact', 'guidedCallers', 'guidedWorkable', 'guidedWatching', 'moon', 'stations', 'recall', 'stats', 'recent', 'txMetersPane'])
    for (const id of FT_IDS) expect(widgetById(id)?.source, id).toBe('cockpit')
  })

  it('over a live station each draws its pane; with nothing staged each draws nothing but the card, which keeps its place', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const blank: string[] = []
    for (const id of FT_IDS) {
      const { container, unmount } = await renderWidgetAlone(id)
      const body = container.querySelector(`.pane-frame[data-widget="${id}"] > .pane-body`)
      expect(body, `${id} drew no frame`).not.toBeNull()
      expect(container.querySelector('.view-crash'), `${id} crashed`).toBeNull()
      if (body!.innerHTML === '') blank.push(id)
      unmount()
    }
    expect(blank, 'these drew an empty body over a live station').toEqual([])
    resetWidgetStores(FULL_LENT, FULL_FEEDS)
    for (const id of FT_IDS) {
      const { container, unmount } = await renderWidgetAlone(id)
      if (id === 'recall') expect(container.querySelector('.recall-idle')).not.toBeNull()
      else expect(container.querySelector('.pane-body')!.innerHTML, `${id} drew something with nothing staged`).toBe('')
      unmount()
    }
  })

  it('the card draws the station selected on the bus', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const { selectStation } = await import('../selectionBus')
    const { container } = await renderWidgetAlone('recall')
    expect(container.querySelector('.recall-idle')).not.toBeNull()
    await act(async () => selectStation('K1CW'))
    for (let i = 0; i < 4; i++) await act(async () => {})
    expect(container.textContent).toContain('K1CW')
    expect(container.querySelector('.recall-idle')).toBeNull()
  })

  it('draws the cockpit’s own pane: the roster widget is OperateRoster over the same values', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const { container, unmount } = await renderWidgetAlone('callRoster')
    const drawn = html(container.querySelector('.pane-body')!)
    unmount()
    const r = FULL_FT.roster
    let direct!: ReturnType<typeof render>
    await act(async () => {
      direct = render(
        <OperateRoster
          paneTitle={t('operate.panel.callRoster')}
          stations={r.stations}
          myGrid={r.myGrid}
          currentSlot={r.slot}
          needByCall={FULL_FT.needs.needByCall}
          needAlertsByCall={FULL_FT.needs.needAlertsByCall}
          band={r.band}
          feedMode={r.tier}
          selectedCall={null}
          workingCall={r.workingCall}
          onSelect={() => {}}
          onCall={() => {}}
          sort={DEFAULT_ROSTER_SORT}
          onSort={() => {}}
        />,
      )
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    expect(drawn).toBe(html(direct.container))
  })

  // #822: on a board the roster learns my call and the station being worked from the stores; in a contest the
  // station being worked is the contest's.
  it('a board’s Call Roster keeps a station calling me and the one being worked from a hidden country', async () => {
    localStorage.setItem('nexus.decodes.countryExclude', '["dl"]')
    localStorage.setItem('nexus.decodes.countryExclude.hideNeeded', '1')
    const snap = APP_SNAPSHOT as unknown as AppSnapshot
    const dl = (call: string, calling: string | null) =>
      ({ ...FULL_FT.roster.stations[0], call, country: 'Fed. Rep. of Germany', calling, lastHeardSlot: snap.radio.slot })
    const stations = [dl('DL1ABC', null), dl('DL2CAL', 'KD9TAW'), dl('DL3XX', 'W1AW')]
    const partner = { state: 'Report', dxcall: 'DL1ABC' }
    for (const [mode, over] of [
      ['a contact', { qso: partner, fieldDay: null }],
      ['a contest contact', { qso: null, fieldDay: { ...FULL_FT.log.fieldDay, ...partner } }],
    ] as const) {
      const heard = { ...snap, mycall: 'KD9TAW', stations, ...over } as unknown as AppSnapshot
      resetWidgetStores(FULL_LENT, FULL_FEEDS, ftSlicesFrom(heard, 'FT8', { needByCall: new Map() }, { markerWidthHz: null, theme: 'dark' }, false))
      const { container, unmount } = await renderWidgetAlone('callRoster')
      const rows = [...container.querySelectorAll('.or-row')].map((r) => /DL\d[A-Z]+/.exec(r.textContent ?? '')?.[0]).filter(Boolean).sort()
      expect(rows, mode).toEqual(['DL1ABC', 'DL2CAL'])
      unmount()
    }
  })

  // #714: a pane that is not told its band and mode marks nobody, and nothing else on it looks wrong.
  it('the station that reported hearing me is marked in each pane of a board', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const { band, tier } = FULL_FT.roster
    const asBefore = vi.mocked(api.getGettingOut).getMockImplementation()!
    vi.mocked(api.getGettingOut).mockResolvedValue({ count: 0, maxKm: 0, reports: [], marks: [{ call: 'K1CW', band: band!, mode: tier, time: Math.floor(Date.now() / 1000) - 60, snr: -14 }] })
    for (const id of ['callRoster', 'bandActivity', 'rxfreq']) {
      const { container, unmount } = await renderWidgetAlone(id)
      for (let i = 0; i < 4; i++) await act(async () => {})
      expect(container.querySelectorAll('.heard-me-mark'), id).toHaveLength(1)
      unmount()
    }
    vi.mocked(api.getGettingOut).mockImplementation(asBefore)
  })

  it('the decode windows keep their rows in the window’s history across a remount', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const a = await renderWidgetAlone('bandActivity')
    const rows = a.container.textContent
    expect(rows).toContain('CQ K1CW FN42')
    a.unmount()
    const b = await renderWidgetAlone('bandActivity')
    expect(b.container.textContent).toBe(rows)
    expect(ftHistory('band')).toBe(ftHistory('band'))
    expect(ftHistory('band')).not.toBe(ftHistory('rx'))
  })
})

describe('no FT widget draws a stop control', () => {
  it('sweeps all twelve over a live station: no control named for a stop, and the sweep reads controls', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const found: string[] = []
    let controls = 0
    for (const id of FT_IDS) {
      const { container, unmount } = await renderWidgetAlone(id)
      controls += controlsIn(container).length
      found.push(...txControls(id, container))
      unmount()
    }
    expect(controls, 'the FT widgets drew no control: the sweep is reading nothing').toBeGreaterThan(20)
    expect(found).toEqual([])
  })

  it('FIRES: in a sender, every stop and sender word is caught but CQ in a row; CQ in a button’s own name is caught too', () => {
    const { container } = render(
      <div>
        <button>Stop TX</button>
        <button title="Halt">x</button>
        <button>Send</button>
        <button>Transmit</button>
        <button>Tx 6</button>
        <button>Key</button>
        <button>Call CQ</button>
        <button>CQ</button>
        {/* A decode row: CQ in its words, a double-click handler, not a button. */}
        <div role="row" onDoubleClick={() => {}}>
          CQ K1CW FN42
        </div>
      </div>,
    )
    expect(txControls('callRoster', container)).toEqual([
      'callRoster: Stop TX',
      'callRoster: Halt',
      'callRoster: Send',
      'callRoster: Transmit',
      'callRoster: Tx 6',
      'callRoster: Key',
      'callRoster: Call CQ',
      'callRoster: CQ',
    ])
    // The CQ filter chip's own name is allowed on the decode windows only, exactly: Call CQ is still caught there.
    expect(txControls('bandActivity', container)).toEqual(['bandActivity: Stop TX', 'bandActivity: Halt', 'bandActivity: Send', 'bandActivity: Transmit', 'bandActivity: Tx 6', 'bandActivity: Key', 'bandActivity: Call CQ'])
    // Outside a sender the row's CQ counts too.
    expect(txControls('recall', container)).toContain('recall: CQ K1CW FN42')
  })
})

describe('only an FT frame makes one send', () => {
  const rosterRow = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[role="row"], tr, .roster-row')].find((r) => r.textContent?.includes('K1CW'))
  const decodeRow = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[title], [aria-label], li, div')].reverse().find((r) => /K1CW.*CQ K1CW/.test(r.getAttribute('aria-label') ?? ''))

  async function inFrame(id: string, actions?: FtFrameActions) {
    let r!: ReturnType<typeof render>
    const view = <WidgetView id={id} instance={`frame.${id}`} />
    await act(async () => {
      r = render(actions ? <FtFrameProvider actions={actions}>{view}</FtFrameProvider> : view)
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    return r
  }

  it('a double-click on a roster row or a decode works the station once, through the frame’s handler', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    for (const [id, find] of [['callRoster', rosterRow], ['bandActivity', decodeRow]] as const) {
      const onCall = vi.fn()
      const r = await inFrame(id, { onCall })
      const row = find(r.container)
      expect(row, `${id}: no K1CW row to double-click`).toBeTruthy()
      await act(async () => void fireEvent.doubleClick(row!))
      expect(onCall, id).toHaveBeenCalledTimes(1)
      expect(onCall.mock.calls[0][0], id).toBe('K1CW')
      r.unmount()
    }
  })

  it('outside an FT frame a double-click on every sender’s rows asks the backend to transmit nothing', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const api = (await import('../../../api')) as unknown as Record<string, ReturnType<typeof vi.fn>>
    const txApi = Object.keys(api).filter((k) => typeof api[k] === 'function' && isTransmitCall(k))
    expect(txApi, 'the rule reads no transmit call at all: the check is reading nothing').toContain('callStation')
    for (const k of txApi) api[k].mockClear()
    let rows = 0
    for (const id of ['callRoster', 'bandActivity', 'rxfreq', 'neededBand', 'stations']) {
      const r = await inFrame(id)
      // Every element with a double-click (a row), double-clicked; then every button, clicked.
      for (const el of r.container.querySelectorAll<HTMLElement>('*')) {
        const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
        if (key && typeof (el as unknown as Record<string, Record<string, unknown>>)[key]?.onDoubleClick === 'function') {
          rows++
          await act(async () => void fireEvent.doubleClick(el))
        }
      }
      r.unmount()
    }
    expect(rows, 'no row with a double-click was found: the check is reading nothing').toBeGreaterThan(2)
    expect(txApi.filter((k) => api[k].mock.calls.length > 0)).toEqual([])
    // CONTROL: the same roster row inside a frame does reach the frame's sender.
    const spy = vi.fn()
    const framed = await inFrame('callRoster', { onCall: spy })
    await act(async () => void fireEvent.doubleClick(rosterRow(framed.container)!))
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('the senders stand in the FT frame only; the card, the stats and the recent list anywhere', () => {
    // FT's own; the digital frames' senders (Tempo's stations and band activity) are held to their frame below.
    const senders = WIDGETS.filter((w) => w.transmits === 'starts' && !DIGITAL_WIDGETS.some((d) => d.id === w.id)).map((w) => w.id)
    expect(senders).toEqual(['callRoster', 'bandActivity', 'rxfreq', 'neededBand', 'guidedContact', 'guidedCallers', 'guidedWorkable', 'guidedWatching', 'stations'])
    for (const d of DIGITAL_WIDGETS.filter((w) => w.transmits === 'starts')) {
      const spec = WIDGET_CATALOG.get(d.id)!
      for (const f of d.frames) expect(widgetAllowed(spec, f), `${d.id} in ${f}`).toBe(true)
      for (const f of ['ft', 'phone', 'free'] as const) expect(widgetAllowed(spec, f), `${d.id} in ${f}`).toBe(false)
    }
    for (const id of senders) {
      const spec = WIDGET_CATALOG.get(id)!
      expect(widgetAllowed(spec, 'ft'), id).toBe(true)
      for (const f of ['phone', 'tempo', 'free'] as const) expect(widgetAllowed(spec, f), `${id} in ${f}`).toBe(false)
    }
    for (const id of ['recall', 'stats', 'recent']) expect(widgetAllowed(WIDGET_CATALOG.get(id)!, 'free'), id).toBe(true)
  })
})
