// @vitest-environment jsdom
//
// THE NOTICES AS POP-UPS (osnNotices.ts): one quiet pop-up per new notice, none with either pop-up switch off,
// no opening notice for a band Nexus's own opening detector already has (a closing one still pops up), nothing old
// at the first read, and nothing read while the notices are not wanted.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolve } from 'node:path'

const pushed = vi.hoisted(() => [] as unknown[][])
vi.mock('../toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../toast')>()
  return { ...actual, pushToast: (...a: Parameters<typeof actual.pushToast>) => (pushed.push(a), actual.pushToast(...a)) }
})

import { noteOsnSettings, noticeWords, setOsnFiguresSource, setOsnPopups, type OsnNotice } from './osnFigures'
import { NOTICE_POPUP_MS, openingDetectorHas, osnNoticesWanted, watchOsnNotices } from './osnNotices'
import { setRemoteStation } from './durableStore'
import { dismissToast, setPopupNotifications, subscribePopups, subscribeToasts, type Toast } from '../toast'
import type { Settings } from '../types'
import { osnStation } from '../components/osn/osnFixtures.testkit'
import { isTransmitCall } from './boards/txApi.testkit'
import { reachableFrom } from './widgets/importGraph.testkit'

const IN_USE = { takePart: true, showScores: false, consented: true, figures: true, notices: true }
const saved = (osn: object = IN_USE, more: Partial<Settings> = {}) => ({ osn, fdActive: false, unassistedMode: false, ...more }) as unknown as Settings

const notice = (id: number, band = '20m', kind: OsnNotice['kind'] = 'opening'): OsnNotice => ({ id, at: 1_765_800_000 + id, kind, band, areas: ['JO'], pct: 74 })

/** A station whose list holds `list`; what was asked is in `asked`. */
function station(list: { now: OsnNotice[] }) {
  const s = osnStation({ notices: async (after) => list.now.filter((n) => n.id > after) })
  setOsnFiguresSource(s)
  return s
}
const reads = (s: ReturnType<typeof station>) => s.asked.filter(([k]) => k === 'notices')

let all: Toast[] = []
let shown: Toast[] = []
let stops: (() => void)[] = []

beforeEach(() => {
  vi.useFakeTimers()
  pushed.length = 0
  localStorage.clear()
  setPopupNotifications(true)
  stops = [subscribeToasts((t) => (all = t)), subscribePopups((t) => (shown = t))]
})
afterEach(() => {
  for (const s of stops) s()
  for (const t of all) dismissToast(t.id)
  noteOsnSettings(null, false)
  setRemoteStation(false)
  vi.useRealTimers()
})

/** Start the watch with the settings `settings` and the detector holding `busy`; two reads go by. */
async function watching(settings: Settings | null, busy: string[] = []) {
  noteOsnSettings(settings, false)
  const stop = watchOsnNotices({ wanted: () => osnNoticesWanted(settings), detectorHas: (b) => busy.includes(b) }, 1000)
  stops.push(stop)
  await vi.advanceTimersByTimeAsync(0)
  return stop
}
const next = () => vi.advanceTimersByTimeAsync(1000)

describe('a notice becomes one quiet pop-up', () => {
  it('one per new notice, info, 12 s, not prominent, and nothing old at the first read', async () => {
    const list = { now: [notice(1)] }
    station(list)
    await watching(saved())
    expect(pushed, 'the first read only notes where the list stands').toEqual([])
    list.now = [notice(1), notice(2, '15m'), notice(3, '10m', 'closing')]
    await next()
    expect(pushed).toEqual([
      [noticeWords(notice(2, '15m')), 'info', NOTICE_POPUP_MS, { alert: true }],
      [noticeWords(notice(3, '10m', 'closing')), 'info', NOTICE_POPUP_MS, { alert: true }],
    ])
    expect(NOTICE_POPUP_MS).toBe(12_000)
    expect(shown.map((t) => t.message)).toEqual([noticeWords(notice(2, '15m')), noticeWords(notice(3, '10m', 'closing'))])
    expect(shown.every((t) => t.kind === 'info' && !t.prominent && t.action == null)).toBe(true)
    await next()
    expect(pushed, 'and each once').toHaveLength(2)
  })

  it("follows the app's pop-up setting; CONTROL: it pops up with the setting on", async () => {
    const list = { now: [] as OsnNotice[] }
    station(list)
    await watching(saved())
    setPopupNotifications(false)
    list.now = [notice(1)]
    await next()
    expect(shown).toEqual([])
    setPopupNotifications(true)
    expect(shown.map((t) => t.message)).toEqual([noticeWords(notice(1))])
  })

  it('none with the box\'s "Pop-up notices" off; CONTROL: on again, the next one pops up', async () => {
    const list = { now: [] as OsnNotice[] }
    station(list)
    await watching(saved())
    setOsnPopups(false)
    list.now = [notice(1)]
    await next()
    expect(pushed).toEqual([])
    setOsnPopups(true)
    list.now = [notice(1), notice(2)]
    await next()
    expect(pushed.map((p) => p[0])).toEqual([noticeWords(notice(2))])
  })

  it('no OPENING notice for a band the opening detector has open or alerted within its cooldown; CONTROL: another band pops up', async () => {
    const list = { now: [] as OsnNotice[] }
    station(list)
    await watching(saved(), ['15m'])
    list.now = [notice(1, '15m'), notice(2, '20m')]
    await next()
    expect(pushed.map((p) => p[0])).toEqual([noticeWords(notice(2, '20m'))])
  })

  it('a CLOSING notice pops up even while the detector has its band open, and still follows both pop-up switches', async () => {
    const list = { now: [] as OsnNotice[] }
    station(list)
    await watching(saved(), ['15m'])
    list.now = [notice(1, '15m', 'closing')]
    await next()
    expect(pushed.map((p) => p[0]), 'the detector does not hold a closing back').toEqual([noticeWords(notice(1, '15m', 'closing'))])
    setOsnPopups(false)
    list.now = [notice(1, '15m', 'closing'), notice(2, '15m', 'closing')]
    await next()
    expect(pushed, "CONTROL: the box's \"Pop-up notices\" off still holds it back").toHaveLength(1)
    setOsnPopups(true)
    for (const t of all) dismissToast(t.id)
    setPopupNotifications(false)
    list.now = [notice(1, '15m', 'closing'), notice(2, '15m', 'closing'), notice(3, '15m', 'closing')]
    await next()
    expect(shown, "CONTROL: the app's pop-up setting off still holds it back").toEqual([])
  })
})

describe("the opening detector's bands", () => {
  const COOL = 10 * 60_000
  const now = 1_765_800_000_000
  it('a band it lists as open now, or alerted within its cooldown in any mode', () => {
    expect(openingDetectorHas('15m', [{ band: '15m' }], new Map(), now, COOL)).toBe(true)
    expect(openingDetectorHas('6m', [], new Map([['6m|Es', now - COOL + 1]]), now, COOL)).toBe(true)
  })
  it('not a band it only lists as open: that one was never alerted', () => {
    expect(openingDetectorHas('15m', [{ band: '15m', openedUtc: null }], new Map(), now, COOL)).toBe(false)
    expect(openingDetectorHas('15m', [{ band: '15m', openedUtc: 1_765_790_000 }], new Map(), now, COOL)).toBe(true)
  })
  it('CONTROL: not another band, nor one whose alert is older than the cooldown', () => {
    expect(openingDetectorHas('20m', [{ band: '15m' }], new Map([['15m|F2', now]]), now, COOL)).toBe(false)
    expect(openingDetectorHas('6m', [], new Map([['6m|Es', now - COOL]]), now, COOL)).toBe(false)
    expect(openingDetectorHas('6m', [], new Map([['60m|F2', now]]), now, COOL), 'a band is matched whole').toBe(false)
  })
})

describe('nothing is read while the notices are not wanted', () => {
  const CASES: [string, Settings | null][] = [
    ['settings not known yet', null],
    ['the figures not in use', saved({ ...IN_USE, figures: false })],
    ['the notices off', saved({ ...IN_USE, notices: false })],
    ['both switches off', saved({ ...IN_USE, takePart: false })],
    ['no consent', saved({ ...IN_USE, consented: false })],
    ['a contest', saved(IN_USE, { fdActive: true })],
    ['an Unassisted entry', saved(IN_USE, { unassistedMode: true })],
  ]
  it.each(CASES)('%s', async (_name, settings) => {
    const s = station({ now: [notice(1)] })
    await watching(settings)
    await next()
    expect(reads(s)).toEqual([])
  })
  it('a computer driving a station', async () => {
    setRemoteStation(true)
    const s = station({ now: [notice(1)] })
    await watching(saved())
    await next()
    expect(reads(s)).toEqual([])
  })
  it('CONTROL: in use with the notices on, the list is read', async () => {
    const s = station({ now: [notice(1)] })
    await watching(saved())
    await next()
    expect(reads(s).length).toBeGreaterThan(0)
  })
  it('turned off and on again, nothing given meanwhile pops up', async () => {
    const list = { now: [notice(1)] }
    const s = station(list)
    let settings = saved()
    noteOsnSettings(settings, false)
    stops.push(watchOsnNotices({ wanted: () => osnNoticesWanted(settings), detectorHas: () => false }, 1000))
    await vi.advanceTimersByTimeAsync(0)
    settings = saved({ ...IN_USE, notices: false })
    const before = reads(s).length
    await next()
    expect(reads(s).length, 'not read while off').toBe(before)
    list.now = [notice(1), notice(2)]
    settings = saved()
    await next()
    expect(pushed, 'the first read after it comes back only notes the list').toEqual([])
    list.now = [notice(1), notice(2), notice(3)]
    await next()
    expect(pushed.map((p) => p[0])).toEqual([noticeWords(notice(3))])
  })
})

describe('a notice reaches nothing but the screen', () => {
  it('the watch imports no tune, transmit or call-queue call', () => {
    const SRC = resolve(process.cwd(), 'src')
    const api = resolve(SRC, 'api.ts')
    const graph = reachableFrom([resolve(SRC, 'features/osnNotices.ts')], new Set([api]))
    const names = [...graph.values()].flatMap(({ info }) => info.imports.filter((i) => i.file === api).flatMap((i) => i.names))
    expect(names, 'control: the walk reads the api imports').toContain('getDxccEntities')
    expect(names.filter((n) => isTransmitCall(n) || !(n.startsWith('get') || ['uiStateLoad', 'uiStateSave', 'OTA_SPOTS_RETIRED'].includes(n)))).toEqual([])
  })
})
