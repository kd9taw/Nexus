// @vitest-environment jsdom
//
// The Logbook's columns: what the log stores and the table never showed (their grid, IOTA, county,
// zones, continent, distance, the QSL dates, each service's upload state, the contest exchange),
// a chooser that shows and hides them, a drag or keyboard resize, and the choice handed to the
// one writer that saves it in settings.json — clamped against the window when it is read back.
//
// The contact below is shaped as the engine's page answer carries a stored contest contact
// (`log_queries` → `LoggedQso`): the tags the store keeps verbatim ride in `extra`, IOTA in `ota`,
// the stamps in `upload` and the contest block in `contest`. src-tauri's
// `a_page_row_carries_what_the_logbook_columns_show` holds the engine to that shape from a real
// store.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { render, waitFor, fireEvent, screen, cleanup, within, act } from '@testing-library/react'
import { Logbook } from './Logbook'
import * as api from '../api'
import { announce } from '../announce'
import type { LogQuestion } from '../features/logAnswers'
import { ACTIONS_TRACK, type LogColumnsSaved } from '../features/logColumns'
import { chooseRowAction } from './Logbook.rowMenu.testkit'
import { t } from '../i18n'
import { parksChanged } from '../features/parkNames'

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 120 })
})

const engineLog = vi.hoisted(() => vi.fn())
vi.mock('../api', () => {
  const noop = () => vi.fn()
  return {
    askLog: vi.fn(async (q: LogQuestion) => (await import('../features/logAnswers.testkit')).answerAs(q, await engineLog())),
    deleteQsoById: noop(), exportGeneralLog: noop(), importAdif: noop(),
    editQsoById: vi.fn(() => Promise.resolve({ kind: 'applied' })),
    logOperators: vi.fn(() => Promise.resolve([] as string[])), exportLogForOperator: noop(),
    logActivations: vi.fn(() => Promise.resolve([])), exportLogForActivation: noop(),
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    lookupPark: vi.fn(async (ref: string) =>
      ({ 'US-0001': { reference: 'US-0001', name: 'Acadia National Park', grid: 'FN54', location: 'US-ME' },
        'US-1234': { reference: 'US-1234', name: 'Lake Park', grid: 'EN52', location: 'US-WI' } })[ref] ?? null),
    parksCount: vi.fn(async () => 3),
    logQso: vi.fn(() => Promise.resolve({})), purgeLog: noop(), qrzLookup: noop(),
    markQslSentById: noop(), markQslCardById: noop(),
    syncLotwReport: noop(), uploadLotwReport: noop(), qrzPushQso: noop(),
    clublogPushQso: noop(), hrdlogPushQso: noop(), wrlPushQso: noop(),
  }
})
vi.mock('../announce', () => ({ announce: vi.fn() }))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn((run: () => Promise<unknown>) => run()),
}))

/** A stored contest contact as a page answer carries it. */
const CONTACT = {
  id: 'id-DL1ABC', call: 'DL1ABC', grid: 'JO31LK', band: '20m', freqMhz: 14.025, mode: 'CW',
  rstSent: '599', rstRcvd: '599', name: null, qth: null, comment: null, notes: null,
  country: 'Fed. Rep. of Germany', whenUnix: 1_700_000_000,
  confirmed: true, awardConfirmed: true,
  qslRcvd: { card: false, lotw: true, eqsl: false, qrz: false },
  qslSent: { sent: true, via: 'B', dateUnix: 1_700_500_000 },
  ota: { myProgram: null, myRef: null, theirProgram: null, theirRef: null, iota: 'EU-005' },
  upload: { lotw: { outcome: 'accepted', whenUnix: 1_700_100_000 }, clublog: { outcome: 'rejected', whenUnix: 1_700_200_000, detail: 'record' } },
  contest: { contestId: 'CQ-WW-CW', stx: 12, srx: 345, sent: [['RST', '599'], ['CQZ', '4']], rcvd: [['RST', '599'], ['CQZ', '14']] },
  extra: [
    ['CNTY', 'MA,MIDDLESEX'], ['CQZ', '14'], ['ITUZ', '28'], ['CONT', 'EU'], ['DISTANCE', '6512.4'],
    ['QSLRDATE', '20240102'], ['LOTW_QSLRDATE', '20240203'], ['EQSL_QSLRDATE', '20240304'],
  ],
}

async function renderLog(
  { log = [CONTACT], ...props }: { columns?: LogColumnsSaved | null; onColumnsChange?: (c: LogColumnsSaved | null) => void; log?: object[] } = {},
) {
  engineLog.mockResolvedValue(log)
  const utils = render(<Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" {...props} />)
  await waitFor(() => expect(utils.container.querySelector('.logbook-row:not(.head):not(.placeholder)')).not.toBeNull())
  return utils
}

const headers = () => screen.getAllByRole('columnheader').map((h) => h.getAttribute('aria-label') ?? (h.firstChild?.textContent ?? '').trim())
const row = (c: HTMLElement) => c.querySelector('.logbook-row:not(.head):not(.placeholder)') as HTMLElement
const table = (c: HTMLElement) => c.querySelector('.logbook-table') as HTMLElement
const template = (c: HTMLElement) => table(c).style.getPropertyValue('--log-cols')
/** A template's tracks: split on the spaces outside `minmax(…)`. */
const tracksOf = (tpl: string) => {
  // Split on the spaces at paren depth 0: a track may nest (the actions track's `minmax(max(…), max(…))`).
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of tpl) {
    if (ch === ' ' && depth === 0) { out.push(cur); cur = ''; continue }
    if (ch === '(') depth++
    if (ch === ')') depth--
    cur += ch
  }
  return [...out, cur]
}

async function openChooser() {
  fireEvent.keyDown(screen.getByRole('button', { name: 'Columns' }), { key: 'Enter' })
  return screen.findByRole('menu')
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  // The park names a window keeps, forgotten as a new park list forgets them.
  parksChanged()
  localStorage.clear()
  document.documentElement.removeAttribute('data-viewport')
  document.documentElement.style.removeProperty('--vw-eff')
  document.documentElement.style.removeProperty('--vh-eff')
})

describe('the default table is the one the Logbook had', () => {
  it('the same columns, and one track per cell rendered', async () => {
    const { container } = await renderLog()
    expect(headers()).toEqual(['Call', 'Country', 'Band', 'Freq', 'Mode', 'Sent', 'Rcvd', 'Date (UTC)', 'Time (UTC)', 'Park', 'QSL', 'Notes', 'Edit / delete'])
    const tracks = tracksOf(template(container))
    expect(tracks).toHaveLength(row(container).querySelectorAll(':scope > .log-cell').length)
    expect(tracks).toHaveLength(container.querySelectorAll('.logbook-row.head > .log-cell').length)
    expect(table(container).classList.contains('wide')).toBe(false)
  })

  it('at a narrow window: the six columns, each with its track', async () => {
    document.documentElement.setAttribute('data-viewport', 'sm')
    const { container } = await renderLog()
    expect(headers()).toEqual(['Call', 'Country', 'Band', 'QSL', 'Notes', 'Edit / delete'])
    // The QSL track holds an 88px floor, so every mark fits (logColumns.ts).
    expect(template(container)).toBe(`minmax(96px, 1fr) 1.3fr 0.7fr minmax(88px, 0.7fr) 1fr ${ACTIONS_TRACK}`)
    expect(row(container).querySelectorAll(':scope > .log-cell')).toHaveLength(6)
  })
})

describe('the added columns show what the store holds', () => {
  const ALL_ADDED: LogColumnsSaved = {
    shown: ['grid', 'iota', 'county', 'cqz', 'ituz', 'cont', 'distance', 'qslSentDate', 'qslRcvdDate', 'lotwRcvdDate', 'eqslRcvdDate', 'upLotw', 'upEqsl', 'upQrz', 'upClublog', 'contest', 'exchSent', 'exchRcvd'],
    hidden: [],
    widths: {},
  }

  it('each column prints its value from the contact', async () => {
    const { container } = await renderLog({ columns: ALL_ADDED })
    const h = headers()
    const cells = [...row(container).querySelectorAll(':scope > .log-cell')]
    const at = (name: string) => cells[h.indexOf(name)]
    expect(cells).toHaveLength(h.length)
    expect(at('Their grid').textContent).toBe('JO31LK')
    expect(at('IOTA').textContent).toBe('EU-005')
    expect(at('County').textContent).toBe('MA,MIDDLESEX')
    expect(at('CQ zone').textContent).toBe('14')
    expect(at('ITU zone').textContent).toBe('28')
    expect(at('Continent').textContent).toBe('EU')
    expect(at('Distance (km)').textContent).toBe('6512')
    expect(at('Card sent').textContent).toBe('2023-11-20')
    expect(at('Card received').textContent).toBe('2024-01-02')
    expect(at('LoTW received').textContent).toBe('2024-02-03')
    expect(at('eQSL received').textContent).toBe('2024-03-04')
    expect(at('LoTW upload').textContent).toBe('✓')
    expect(at('LoTW upload').getAttribute('title')).toMatch(/^Uploaded, 2023-11-16/)
    expect(at('Club Log upload').textContent).toBe('✗')
    expect(at('QRZ upload').getAttribute('title')).toBe('Not uploaded')
    expect(at('Contest').textContent).toBe('CQ-WW-CW')
    expect(at('Exchange sent').textContent).toBe('599 4')
    expect(at('Exchange received').textContent).toBe('599 14')
    // A table showing added columns scrolls sideways, as "More columns" did.
    expect(table(container).classList.contains('wide')).toBe(true)
    // The columns' shares in rem, plus the action cluster's fixed 80 px.
    expect(table(container).style.getPropertyValue('--log-min-w')).toMatch(/^calc\([\d.]+rem \+ 80px\)$/)
  })

  it('every column but the actions sorts: its header is a button, and a click asks the engine for that order', async () => {
    const MORE = ['end', 'myGrid', 'myRig', 'name', 'qth', 'state', 'power', 'operator']
    await renderLog({ columns: { ...ALL_ADDED, shown: [...ALL_ADDED.shown, ...MORE] } })
    const all = screen.getAllByRole('columnheader')
    const buttons = all.filter((h) => h.tagName === 'BUTTON')
    // Every column is shown: 39, of which the action cluster alone has no order.
    expect(all).toHaveLength(39)
    expect(buttons).toHaveLength(38)
    expect(all.filter((h) => h.tagName !== 'BUTTON').map((h) => h.getAttribute('aria-label'))).toEqual(['Edit / delete'])
    const header = (name: string) => all.find((x) => x.textContent?.startsWith(name)) as HTMLElement
    const asked = () => vi.mocked(api.askLog).mock.calls.map(([q]) => q).filter((q) => q.kind === 'page').slice(-1)[0]
    // The end time opens newest first; a click again flips it.
    fireEvent.click(header('End'))
    await waitFor(() => expect(asked()).toMatchObject({ query: { sort: 'end', asc: false } }))
    expect(header('End').getAttribute('aria-sort')).toBe('descending')
    fireEvent.click(header('End'))
    await waitFor(() => expect(asked()).toMatchObject({ query: { sort: 'end', asc: true } }))
    // Shift adds a second key: the CQ zone, ascending.
    fireEvent.click(header('CQ zone'), { shiftKey: true })
    await waitFor(() => expect(asked()).toMatchObject({ query: { sort: 'end', asc: true, then: [{ sort: 'cqz', asc: true }] } }))
  })
})

describe('the satellite columns (#423) and the park name (#437)', () => {
  const SAT = {
    ...CONTACT, id: 'id-RL1F', call: 'RL1F', propMode: 'SAT', satName: 'RS-44',
    ota: { myProgram: null, myRef: null, theirProgram: 'POTA', theirRef: 'US-1234,US-0001', iota: null },
  }

  it('are off in the default table and offered in the chooser', async () => {
    await renderLog({ log: [SAT] })
    for (const name of ['Satellite', 'Propagation', 'Park name']) expect(headers()).not.toContain(name)
    const menu = await openChooser()
    for (const name of ['Satellite', 'Propagation', 'Park name'])
      expect(within(menu).getByRole('menuitemcheckbox', { name }).getAttribute('aria-checked')).toBe('false')
  })

  it('turned on, print the bird, the mode and every park name of a two-fer', async () => {
    const { container } = await renderLog({ log: [SAT], columns: { shown: ['satName', 'propMode', 'parkName'], hidden: [], widths: {} } })
    const h = headers()
    const cells = [...row(container).querySelectorAll(':scope > .log-cell')]
    const at = (name: string) => cells[h.indexOf(name)]
    expect(cells).toHaveLength(h.length)
    expect(at('Satellite').textContent).toBe('RS-44')
    expect(at('Propagation').textContent).toBe('SAT')
    await waitFor(() => expect(at('Park name').textContent).toBe('Lake Park / Acadia National Park'))
    expect(at('Park name').getAttribute('title')).toBe('Lake Park / Acadia National Park')
    expect(api.lookupPark).toHaveBeenCalledWith('US-1234')
  })

  it('a park the list does not hold, and a contact with no park, print the dash', async () => {
    const NONE = { ...CONTACT, id: 'id-K1ABC', call: 'K1ABC', ota: { ...SAT.ota, theirRef: 'US-9999' } }
    const { container } = await renderLog({ log: [NONE], columns: { shown: ['parkName'], hidden: [], widths: {} } })
    const cell = () => [...row(container).querySelectorAll(':scope > .log-cell')][headers().indexOf('Park name')]
    await waitFor(() => expect(api.lookupPark).toHaveBeenCalledWith('US-9999'))
    expect(cell().textContent).toBe('—')
    cleanup()
    const { container: c2 } = await renderLog({ columns: { shown: ['parkName'], hidden: [], widths: {} } })
    expect([...row(c2).querySelectorAll(':scope > .log-cell')][headers().indexOf('Park name')].textContent).toBe('—')
  })

  it('fifty contacts in one park ask the station once, and a remount asks nothing', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({ ...SAT, id: `id-P${i}`, call: `K${i}AB`, whenUnix: 1_700_000_000 + i * 60 }))
    const columns = { shown: ['parkName'], hidden: [], widths: {} }
    const { container } = await renderLog({ log: fifty, columns })
    await waitFor(() => expect(container.querySelectorAll('.logbook-row:not(.head):not(.placeholder)').length).toBeGreaterThan(1))
    await waitFor(() => expect(row(container).textContent).toContain('Lake Park / Acadia National Park'))
    // One lookup per park, however many rows show it.
    expect(vi.mocked(api.lookupPark).mock.calls.map(([r]) => r).sort()).toEqual(['US-0001', 'US-1234'])
    cleanup()
    vi.mocked(api.lookupPark).mockClear()
    const again = await renderLog({ log: fifty, columns })
    await waitFor(() => expect(row(again.container).textContent).toContain('Lake Park / Acadia National Park'))
    expect(api.lookupPark).not.toHaveBeenCalled()
  })

  it('a park the list does not hold is asked once; a new park list asks again', async () => {
    const NONE = { ...SAT, ota: { ...SAT.ota, theirRef: 'US-9999' } }
    const columns = { shown: ['parkName'], hidden: [], widths: {} }
    const cell = (c: HTMLElement) => [...row(c).querySelectorAll(':scope > .log-cell')][headers().indexOf('Park name')]
    const first = await renderLog({ log: [NONE, { ...NONE, id: 'id-2', call: 'K2AB' }], columns })
    await waitFor(() => expect(api.lookupPark).toHaveBeenCalledTimes(1))
    expect(cell(first.container).textContent).toBe('—')
    cleanup()
    await renderLog({ log: [NONE], columns })
    expect(api.lookupPark).toHaveBeenCalledTimes(1)
    // The list is downloaded and now holds it: the cell shown asks again and names it.
    vi.mocked(api.lookupPark).mockResolvedValueOnce({ reference: 'US-9999', name: 'Badlands', grid: '', location: 'US-SD' })
    act(() => parksChanged())
    await waitFor(() => expect(cell(document.body).textContent).toBe('Badlands'))
    expect(api.lookupPark).toHaveBeenCalledTimes(2)
  })

  it('with no park list loaded, the header says where to get one', async () => {
    const columns = { shown: ['parkName'], hidden: [], widths: {} }
    vi.mocked(api.parksCount).mockResolvedValue(0)
    await renderLog({ log: [SAT], columns })
    const header = () => screen.getAllByRole('columnheader').find((x) => x.textContent?.startsWith('Park name')) as HTMLElement
    await waitFor(() => expect(header().getAttribute('title')).toContain(t('logbook.column.parkName.noList')))
    // A list loaded: the plain sort hint.
    vi.mocked(api.parksCount).mockResolvedValue(80_000)
    act(() => parksChanged())
    await waitFor(() => expect(header().getAttribute('title')).toBe(t('logbook.sort.shiftHint')))
    vi.mocked(api.parksCount).mockResolvedValue(3)
  })

  it('each header sorts: a click asks the engine for that order', async () => {
    await renderLog({ log: [SAT], columns: { shown: ['satName', 'propMode', 'parkName'], hidden: [], widths: {} } })
    const all = screen.getAllByRole('columnheader')
    const header = (name: string) => all.find((x) => x.textContent?.startsWith(name)) as HTMLElement
    const asked = () => vi.mocked(api.askLog).mock.calls.map(([q]) => q).filter((q) => q.kind === 'page').slice(-1)[0]
    for (const [name, sort] of [['Satellite', 'satName'], ['Propagation', 'propMode'], ['Park name', 'parkName']]) {
      expect(header(name).tagName).toBe('BUTTON')
      fireEvent.click(header(name))
      await waitFor(() => expect(asked()).toMatchObject({ query: { sort, asc: true } }))
    }
  })
})

describe('the chooser shows and hides columns, and hands each choice to be saved', () => {
  it('turns IOTA on, then a default column off, then resets', async () => {
    const saved = vi.fn()
    const { container } = await renderLog({ onColumnsChange: saved })
    let menu = await openChooser()
    fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: 'IOTA' }))
    expect(saved).toHaveBeenLastCalledWith({ shown: ['iota'], hidden: [], widths: {} })
    expect(headers()).toContain('IOTA')
    expect(row(container).textContent).toContain('EU-005')

    fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: 'Freq' }))
    expect(saved).toHaveBeenLastCalledWith({ shown: ['iota'], hidden: ['freq'], widths: {} })
    expect(headers()).not.toContain('Freq')
    // The callsign and the controls are not offered: they cannot be hidden.
    expect(within(menu).queryByRole('menuitemcheckbox', { name: 'Call' })).toBeNull()

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Reset to the default columns' }))
    expect(saved).toHaveBeenLastCalledWith(null)
    menu = await openChooser()
    expect(within(menu).getByRole('menuitemcheckbox', { name: 'Freq' }).getAttribute('aria-checked')).toBe('true')
    expect(headers()).not.toContain('IOTA')
  })
})

describe('resize', () => {
  it('Alt+→ on a header widens its column and saves the width', async () => {
    const saved = vi.fn()
    const { container } = await renderLog({ onColumnsChange: saved })
    fireEvent.keyDown(screen.getByRole('columnheader', { name: 'Country' }), { key: 'ArrowRight', altKey: true })
    // From the column's laid-out width (120 px here) by one step.
    expect(saved).toHaveBeenLastCalledWith({ shown: [], hidden: [], widths: { country: 136 } })
    expect(tracksOf(template(container))[1]).toBe('136px')
    // An arrow without Alt is the grid's own keys, not a resize.
    saved.mockClear()
    fireEvent.keyDown(screen.getByRole('columnheader', { name: 'Country' }), { key: 'ArrowRight' })
    expect(saved).not.toHaveBeenCalled()
  })

  it('dragging the header edge resizes without sorting, and saves once on release', async () => {
    const saved = vi.fn()
    const { container } = await renderLog({ onColumnsChange: saved })
    const header = screen.getByRole('columnheader', { name: 'Country' })
    const handle = header.querySelector('.log-col-resize') as HTMLElement
    expect(handle).not.toBeNull()
    fireEvent.pointerDown(handle, { button: 0, clientX: 300, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: 360, pointerId: 1 })
    expect(tracksOf(template(container))[1]).toBe('180px')
    expect(saved).not.toHaveBeenCalled()
    fireEvent.pointerUp(handle, { clientX: 360, pointerId: 1 })
    fireEvent.click(handle)
    expect(saved).toHaveBeenCalledTimes(1)
    expect(saved).toHaveBeenLastCalledWith({ shown: [], hidden: [], widths: { country: 180 } })
    expect(header.getAttribute('aria-sort'), 'the click that ends a drag must not sort').toBe('none')
  })
})

describe('move', () => {
  /** jsdom lays nothing out: give each header cell a 100 px slot by its place in the header row. */
  function layHeaders() {
    return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const i = this.dataset.col ? [...this.parentElement!.children].indexOf(this) : -1
      const left = i < 0 ? 0 : i * 100
      const width = i < 0 ? 0 : 100
      return { left, right: left + width, width, x: left, top: 0, bottom: width ? 20 : 0, height: width ? 20 : 0, y: 0, toJSON() {} } as DOMRect
    })
  }
  const DEFAULT_HEADERS = ['Call', 'Country', 'Band', 'Freq', 'Mode', 'Sent', 'Rcvd', 'Date (UTC)', 'Time (UTC)', 'Park', 'QSL', 'Notes', 'Edit / delete']

  it('dragging a header onto another moves the column, saves the order once, and does not sort', async () => {
    const rects = layHeaders()
    try {
      const saved = vi.fn()
      await renderLog({ onColumnsChange: saved })
      expect(headers()).toEqual(DEFAULT_HEADERS)
      const notes = screen.getByRole('columnheader', { name: 'Notes' })
      // Notes (slot 11) dragged onto Country's left half (slot 1: 100–200).
      fireEvent.pointerDown(notes, { button: 0, clientX: 1150, clientY: 10, pointerId: 1 })
      fireEvent.pointerMove(notes, { clientX: 700, clientY: 10, pointerId: 1 })
      fireEvent.pointerMove(notes, { clientX: 120, clientY: 10, pointerId: 1 })
      expect(saved).not.toHaveBeenCalled()
      fireEvent.pointerUp(notes, { clientX: 120, clientY: 10, pointerId: 1 })
      // A pointer's click carries its click count (detail 1); a keyboard's Enter/Space click carries 0.
      fireEvent.click(notes, { detail: 1 })
      expect(headers()).toEqual(['Call', 'Notes', 'Country', 'Band', 'Freq', 'Mode', 'Sent', 'Rcvd', 'Date (UTC)', 'Time (UTC)', 'Park', 'QSL', 'Edit / delete'])
      expect(saved).toHaveBeenCalledTimes(1)
      const order = saved.mock.calls[0][0].order as string[]
      expect(order.slice(0, 3)).toEqual(['call', 'notes', 'country'])
      expect(screen.getByRole('columnheader', { name: 'Notes' }).getAttribute('aria-sort'), 'the click that ends a drag must not sort').toBe('none')
      // The rows follow the header: the second cell of a row is now the notes cell.
      expect(announce).toHaveBeenCalledWith('Notes moved to place 2 of 13')
    } finally {
      rects.mockRestore()
    }
  })

  it('a click with no travel still sorts', async () => {
    const rects = layHeaders()
    try {
      const saved = vi.fn()
      await renderLog({ onColumnsChange: saved })
      const country = screen.getByRole('columnheader', { name: 'Country' })
      fireEvent.pointerDown(country, { button: 0, clientX: 150, clientY: 10, pointerId: 1 })
      fireEvent.pointerMove(country, { clientX: 152, clientY: 11, pointerId: 1 })
      fireEvent.pointerUp(country, { clientX: 152, clientY: 11, pointerId: 1 })
      fireEvent.click(country, { detail: 1 })
      expect(saved).not.toHaveBeenCalled()
      expect(headers()).toEqual(DEFAULT_HEADERS)
      expect(screen.getByRole('columnheader', { name: /^Country/ }).getAttribute('aria-sort')).toBe('ascending')
    } finally {
      rects.mockRestore()
    }
  })

  it('a drag that ends with no click on the header does not swallow the next Enter or Space sort', async () => {
    const rects = layHeaders()
    try {
      await renderLog({ onColumnsChange: vi.fn() })
      const notes = screen.getByRole('columnheader', { name: 'Notes' })
      fireEvent.pointerDown(notes, { button: 0, clientX: 1150, clientY: 10, pointerId: 1 })
      fireEvent.pointerMove(notes, { clientX: 120, clientY: 10, pointerId: 1 })
      // Released outside the header (or the window): the browser sends no click to it.
      fireEvent.pointerUp(notes, { clientX: 120, clientY: 10, pointerId: 1 })
      expect(headers().slice(0, 2)).toEqual(['Call', 'Notes'])
      // Enter or Space on a focused header is a click with detail 0 and no pointerdown before it.
      const country = screen.getByRole('columnheader', { name: 'Country' })
      fireEvent.click(country, { detail: 0 })
      expect(screen.getByRole('columnheader', { name: /^Country/ }).getAttribute('aria-sort'), 'the keyboard sort must not be swallowed').toBe('ascending')
    } finally {
      rects.mockRestore()
    }
  })

  it('a keyboard move scrolls the moved header into view inside the table', async () => {
    const scrolled: { el: Element; arg: unknown }[] = []
    const proto = HTMLElement.prototype as unknown as { scrollIntoView?: (arg?: unknown) => void }
    const had = proto.scrollIntoView
    proto.scrollIntoView = function (this: Element, arg?: unknown) {
      scrolled.push({ el: this, arg })
    }
    try {
      await renderLog({ onColumnsChange: vi.fn() })
      screen.getByRole('columnheader', { name: 'Country' }).focus()
      scrolled.length = 0
      fireEvent.keyDown(screen.getByRole('columnheader', { name: 'Country' }), { key: 'ArrowRight', altKey: true, shiftKey: true })
      const country = screen.getByRole('columnheader', { name: 'Country' })
      expect(document.activeElement).toBe(country)
      expect(scrolled.filter((s) => s.el === country).map((s) => s.arg)).toEqual([{ block: 'nearest', inline: 'nearest' }])
    } finally {
      if (had) proto.scrollIntoView = had
      else delete proto.scrollIntoView
    }
  })

  it('Alt+Shift+← and → on a focused header move its column a place, save, and say where it went', async () => {
    const saved = vi.fn()
    await renderLog({ onColumnsChange: saved })
    screen.getByRole('columnheader', { name: 'Country' }).focus()
    fireEvent.keyDown(screen.getByRole('columnheader', { name: 'Country' }), { key: 'ArrowRight', altKey: true, shiftKey: true })
    expect(headers().slice(0, 3)).toEqual(['Call', 'Band', 'Country'])
    expect(saved).toHaveBeenCalledTimes(1)
    // A move is not a resize: no width was saved.
    expect(saved.mock.calls[0][0].widths).toEqual({})
    expect(announce).toHaveBeenLastCalledWith('Country moved to place 3 of 13')
    // The header keeps the focus it had, so the next press carries on.
    expect(document.activeElement).toBe(screen.getByRole('columnheader', { name: 'Country' }))
    fireEvent.keyDown(screen.getByRole('columnheader', { name: 'Country' }), { key: 'ArrowLeft', altKey: true, shiftKey: true })
    expect(headers()).toEqual(DEFAULT_HEADERS)
    // Back where it began: nothing but the default table is saved.
    expect(saved).toHaveBeenLastCalledWith({ shown: [], hidden: [], widths: {} })
    // At the first place it goes no further, and says so.
    saved.mockClear()
    fireEvent.keyDown(screen.getByRole('columnheader', { name: 'Call' }), { key: 'ArrowLeft', altKey: true, shiftKey: true })
    expect(saved).not.toHaveBeenCalled()
    expect(announce).toHaveBeenLastCalledWith('Call is already the first column')
  })

  it('a saved order loads in that order, and Reset puts the default order back', async () => {
    const saved = vi.fn()
    await renderLog({ columns: { shown: [], hidden: [], widths: {}, order: ['notes', 'call'] }, onColumnsChange: saved })
    expect(headers().slice(0, 3)).toEqual(['Notes', 'Call', 'Country'])
    const menu = await openChooser()
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Reset to the default columns' }))
    expect(saved).toHaveBeenLastCalledWith(null)
    expect(headers()).toEqual(DEFAULT_HEADERS)
  })

  it('an old saved choice with no order shows the table it always did', async () => {
    await renderLog({ columns: { shown: ['iota'], hidden: ['freq'], widths: {} } })
    expect(headers()).toEqual(['Call', 'Country', 'Band', 'Mode', 'Sent', 'Rcvd', 'Date (UTC)', 'Time (UTC)', 'Park', 'QSL', 'IOTA', 'Notes', 'Edit / delete'])
  })
})

describe('a saved choice is clamped against the window it is read on', () => {
  it('a 1800 px width saved on a big monitor comes back as half a 1366 px window', async () => {
    // The effective window as useViewport publishes it.
    document.documentElement.style.setProperty('--vw-eff', '1366px')
    document.documentElement.style.setProperty('--vh-eff', '768px')
    const { container } = await renderLog({ columns: { shown: ['county'], hidden: [], widths: { county: 1800 } } })
    expect(template(container).split(' ')).toContain('683px')
    expect(template(container)).not.toContain('1800px')
  })
})

describe('the editor shows the added fields and edits IOTA', () => {
  async function openEdit(container: HTMLElement) {
    fireEvent.click(container.querySelector('button[aria-label="Edit DL1ABC"]') as HTMLButtonElement)
    await waitFor(() => expect(container.querySelector('.logbook-form')).not.toBeNull())
    return container.querySelector('.logbook-form') as HTMLElement
  }

  it('opens on the stored IOTA and sends a changed one in the edit', async () => {
    const { container } = await renderLog()
    const form = await openEdit(container)
    const iota = within(form).getByLabelText('IOTA') as HTMLInputElement
    expect(iota.value).toBe('EU-005')
    fireEvent.change(iota, { target: { value: 'eu-115' } })
    fireEvent.click(within(form).getByRole('button', { name: /save/i }))
    await waitFor(() => expect(api.editQsoById).toHaveBeenCalled())
    const edit = vi.mocked(api.editQsoById).mock.calls[0][1]
    expect(edit.ota).toEqual({ myProgram: null, myRef: null, theirProgram: null, theirRef: null, iota: 'EU-115' })
  })

  it('refuses a value that is not an IOTA reference, and sends nothing', async () => {
    const { container } = await renderLog()
    const form = await openEdit(container)
    fireEvent.change(within(form).getByLabelText('IOTA'), { target: { value: 'XX5' } })
    fireEvent.click(within(form).getByRole('button', { name: /save/i }))
    expect(await within(form).findByRole('alert')).toBeTruthy()
    expect(api.editQsoById).not.toHaveBeenCalled()
  })

  it('takes an obvious spelling ("eu 115") as the reference it is, EU-115', async () => {
    const { container } = await renderLog()
    const form = await openEdit(container)
    fireEvent.change(within(form).getByLabelText('IOTA'), { target: { value: 'eu 115' } })
    fireEvent.click(within(form).getByRole('button', { name: /save/i }))
    await waitFor(() => expect(api.editQsoById).toHaveBeenCalled())
    expect(vi.mocked(api.editQsoById).mock.calls[0][1].ota.iota).toBe('EU-115')
  })

  it('lists what the contact carries that no box edits', async () => {
    const { container } = await renderLog()
    const form = await openEdit(container)
    const also = form.querySelector('.logbook-also') as HTMLElement
    expect(also).not.toBeNull()
    const pairs = [...also.querySelectorAll('dt')].map((dt) => `${dt.textContent}=${dt.nextElementSibling?.textContent}`)
    expect(pairs).toEqual(expect.arrayContaining([
      'County=MA,MIDDLESEX', 'CQ zone=14', 'ITU zone=28', 'Continent=EU', 'Distance (km)=6512',
      'LoTW upload=Uploaded', 'Club Log upload=Refused', 'Contest=CQ-WW-CW', 'Exchange sent=599 4',
    ]))
    // The two the form edits are boxes, not this line.
    expect(pairs.some((p) => p.startsWith('IOTA=') || p.startsWith('Their grid='))).toBe(false)
  })
})

// The operator's report: cards marked received showed in the QSL column, and the Card received
// column beside it stayed empty — the mark wrote no date. The engine now dates the card it marks
// (ADIF `QSLRDATE`); the row the Logbook reloads after the mark shows that date.
describe('a card marked received shows its date', () => {
  it('in the Card received column, from the row the engine answers after the mark', async () => {
    const unmarked = {
      ...CONTACT,
      qslRcvd: { card: false, lotw: false, eqsl: false, qrz: false },
      confirmed: false, awardConfirmed: false,
      extra: CONTACT.extra.filter(([k]) => !k.endsWith('QSLRDATE')),
    }
    const marked = {
      ...unmarked,
      qslRcvd: { ...unmarked.qslRcvd, card: true },
      confirmed: true, awardConfirmed: true,
      extra: [...unmarked.extra, ['QSLRDATE', '20261031']],
    }
    engineLog.mockResolvedValue([unmarked])
    vi.mocked(api.markQslCardById).mockImplementationOnce(async () => {
      engineLog.mockResolvedValue([marked])
      return { kind: 'applied' } as Awaited<ReturnType<typeof api.markQslCardById>>
    })
    const columns: LogColumnsSaved = { shown: ['qslRcvdDate'], hidden: [], widths: {} }
    const { container } = render(
      <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" columns={columns} />,
    )
    await waitFor(() => expect(row(container)).not.toBeNull())
    const cell = () => [...row(container).querySelectorAll(':scope > .log-cell')][headers().indexOf('Card received')]
    expect(cell().textContent).toBe('—')

    await chooseRowAction('DL1ABC', 'QSL', t('logbook.row.qslRcvd.card'))
    await waitFor(() => expect(api.markQslCardById).toHaveBeenCalledWith(expect.objectContaining({ id: 'id-DL1ABC' }), true))
    await waitFor(() => expect(cell().textContent).toBe('2026-10-31'))
  })
})

describe('whose columns these are changes (the layout, Full or Simple): the saved choice is read again, and the view is NOT remounted', () => {
  const FULLS: LogColumnsSaved = { shown: ['iota'], hidden: [], widths: {} }
  const SIMPLES: LogColumnsSaved = { shown: [], hidden: ['notes', 'park'], widths: {} }
  const Log = (p: { columns: LogColumnsSaved; columnsOf: string; onColumnsChange?: (c: LogColumnsSaved | null) => void }) => (
    <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" {...p} />
  )

  it('a choice made in one is not carried into the other, and the search being typed stays', async () => {
    engineLog.mockResolvedValue([CONTACT])
    const onColumnsChange = vi.fn()
    const { container, rerender } = render(<Log columns={FULLS} columnsOf="full" onColumnsChange={onColumnsChange} />)
    await waitFor(() => expect(row(container)).not.toBeNull())
    expect(headers()).toContain('IOTA')
    // The operator hides a column in Full: this view's own choice now leads the saved one.
    const menu = await openChooser()
    fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: /^Notes/ }))
    await waitFor(() => expect(headers()).not.toContain('Notes'))
    expect(onColumnsChange).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    // A search is being typed.
    const search = container.querySelector<HTMLInputElement>('.logbook input[placeholder]')!
    fireEvent.change(search, { target: { value: 'DL1' } })
    const table0 = table(container)

    // The layout switches: Simple's own saved choice, whatever this view chose a moment ago.
    rerender(<Log columns={SIMPLES} columnsOf="simple" onColumnsChange={onColumnsChange} />)
    expect(headers()).not.toContain('IOTA')
    expect(headers()).not.toContain('Park')
    expect(headers()).toContain('Country')
    // The same view: the table element is the one that was there, and the search holds what was typed.
    expect(table(container)).toBe(table0)
    expect(container.querySelector<HTMLInputElement>('.logbook input[placeholder]')).toBe(search)
    expect(search.value).toBe('DL1')
    expect(onColumnsChange, 'a switch writes nothing').toHaveBeenCalledTimes(1)

    // And back: Full's saved choice as the host holds it.
    rerender(<Log columns={{ ...FULLS, hidden: ['notes'] }} columnsOf="full" onColumnsChange={onColumnsChange} />)
    expect(headers()).toContain('IOTA')
    expect(headers()).not.toContain('Notes')
    expect(headers()).toContain('Park')
    expect(search.value).toBe('DL1')
  })

  it('without a change of whose they are, the view’s own choice still leads a stale saved one (as before)', async () => {
    engineLog.mockResolvedValue([CONTACT])
    const { container, rerender } = render(<Log columns={FULLS} columnsOf="full" />)
    await waitFor(() => expect(row(container)).not.toBeNull())
    const menu = await openChooser()
    fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: /^Notes/ }))
    await waitFor(() => expect(headers()).not.toContain('Notes'))
    rerender(<Log columns={FULLS} columnsOf="full" />)
    expect(headers()).not.toContain('Notes')
  })
})
