// @vitest-environment jsdom
//
// THE BOARD'S QUESTION AND ITS ANSWER — the one line under the board picker. Each factory board asks one
// question; the answer is made of the sentences its own boxes already say, so the line and a box can never
// disagree, and what was not measured is not answered.
import { afterEach, describe, expect, it, vi, beforeAll, afterAll } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chainOf, parseRules, winnerAt } from '../../cssCascade'
import type { FieldDayStatus, MufStation, PropagationSnapshot, SatView, SpotRow } from '../../types'

// Times print in UTC and local (features/zoneTime). This file pins UTC so both sides read alike
// and the expected strings stay plain; zoneTime.test.ts proves the local side in other zones.
const ZONE_PRIOR_TZ = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'UTC'
})
afterAll(() => {
  if (ZONE_PRIOR_TZ === undefined) delete process.env.TZ
  else process.env.TZ = ZONE_PRIOR_TZ
})

const sats = vi.hoisted(() => ({ view: null as unknown }))
vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSatellites: vi.fn(async () => sats.view),
}))

import type { PaneContext } from './paneContext'
import { BoardAnswerLine } from './BoardAnswerLine'
import { boardAnswer, boardQuestion } from '../../features/conditions/boardAnswer'
import { CONDITIONS_BOARD_IDS, GALLERY_BOARD_IDS, stockIntent, type StockBoardId } from '../../features/conditions/conditionsBoards'
import { destination } from '../../features/conditions/reach'
import { getSatellites } from '../../api'
import { forgetSatPlan } from '../../features/conditions/useSatPlan'
import { toggleSatChasing } from '../../features/satChase'

const NOW = Date.UTC(2026, 10, 25, 15, 11, 0)
const EN52 = { lat: 42.5, lon: -89 }
const sounder = (bearing: number): MufStation => ({ ...destination(EN52.lat, EN52.lon, bearing, 800), fof2Mhz: 8, mufMhz: 24, ageSecs: 300, confidence: 90 })
const band = (b: string, modeled: string, tier: string, region?: string) => ({ band: b, tier, score: 0.5, nHearMe: 0, nIHear: 4, bestRegion: region ? { region } : null, confidence: 'Likely', reason: '', modeled })
const PROP = {
  source: 'live',
  asOf: NOW / 1000,
  advisory: { headline: '', banners: [], bands: [band('20m', 'Open', 'Active', 'Europe'), band('6m', 'Closed', 'Closed')] },
  openings: [],
  spaceWx: { sfi: 142, kp: 2, aIndex: 5, xrayClass: 'B5.7', flare: false, fetched: true, sfiAt: NOW / 1000 - 600, kpAt: NOW / 1000 - 300, xrayAt: NOW / 1000 - 100 },
  spots: [],
} as unknown as PropagationSnapshot
const ctx = (id: StockBoardId, over: Partial<PaneContext> = {}): PaneContext =>
  ({ myGrid: 'EN52', units: 'imperial', intent: stockIntent(id), prop: PROP, scales: null, muf: [0, 90, 180, 270].map(sounder), focusBand: null, toggleFocusBand: () => {}, ...over }) as unknown as PaneContext

const sheet = (name: string) => readFileSync(resolve(process.cwd(), 'src', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const RULES = parseRules([sheet('styles.css'), sheet('cockpit-panes.css'), sheet('components/connect/conditions.css')].join('\n'))
const won = (el: Element, prop: string) => winnerAt(RULES, 'dark', chainOf(el), prop)?.value

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  sats.view = null
  forgetSatPlan()
  localStorage.clear()
})

describe('each factory board asks one question', () => {
  it('in the design’s words, one per board, each ending in a question mark', () => {
    const all = [...CONDITIONS_BOARD_IDS, ...GALLERY_BOARD_IDS]
    expect(all.map(boardQuestion)).toEqual([
      'Which band, which way, right now?',
      'Which activators can I actually hear?',
      'Where are my rate and my multipliers this hour?',
      'What is the next pass I can work?',
      'Where is it open, and who is on?',
      'What is the ionosphere doing?',
      'Is the magic band open, and how?',
      'How far am I getting out from here?',
    ])
    expect(new Set(all.map(boardQuestion)).size).toBe(all.length)
  })
})

describe('the answer is the boxes’ own sentences', () => {
  it('DX chase: the best band the board is about, then what the field does to a path', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    expect(boardAnswer('dx', ctx('dx'), null)).toBe('Best band now: 20m, open to Europe. Quiet field: paths are stable, including the ones over the poles.')
  })

  it('the park boards: where the close-in band is and where the next one’s skip zone ends', () => {
    expect(boardAnswer('pota', ctx('pota'), null)).toMatch(/^40m is the close-in band right now \(no skip zone\); 30m skips over everything nearer than \d+ mi\.$/)
    expect(boardAnswer('rove', ctx('rove'), null)).toBe(boardAnswer('pota', ctx('pota'), null))
  })

  it('Contest: the rate and what the spots would add while a contest runs, the band and the field when none does', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    const now = NOW / 1000
    const log = Array.from({ length: 60 }, (_, i) => ({ call: `K${i}AA`, class: '', section: '', band: '15m', whenUnix: now - 30 - i * 60 }))
    const fieldDay = { running: true, state: 'idle', qsoCount: 60, sections: 0, points: 60, log, event: 'cqww', multCount: 3 } as unknown as FieldDayStatus
    const rows = [{ call: 'ZD7BG', band: '15m', freqMhz: 21.02, mode: 'CW', ageSecs: 30, spotter: 'W3LPL', corroborators: [], contestMults: [{ id: 'zone', value: '36' }] }] as unknown as SpotRow[]
    expect(boardAnswer('contest', ctx('contest', { fieldDay, spotsFeed: { rows, board: {} } } as never), null)).toBe(
      'Rate is steady: 60 contacts in the last 60 minutes. 15m has the most on the spots: stations not worked 1, multipliers 1.',
    )
    expect(boardAnswer('contest', ctx('contest', { fieldDay: null }), null)).toBe('Best band now: 20m, open to Europe. Quiet field: paths are stable, including the ones over the poles.')
  })

  it('Satellites: the next pass of the passes it is handed, and nothing before the passes are known', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    const now = NOW / 1000
    const view = { passes: [{ name: 'RS-44', aosUnix: now + 720, losUnix: now + 1740, maxElDeg: 61, aosAzDeg: 12, losAzDeg: 208 }] } as unknown as SatView
    expect(boardAnswer('sats', ctx('sats'), view)).toBe('Next: RS-44 in 12 min, max 61° N→SW.')
    expect(boardAnswer('sats', ctx('sats'), null)).toBeNull()
  })

  it('Propagation, Band watch and 6m/VHF read the sun, the bands and the sporadic-E line', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    expect(boardAnswer('prop', ctx('prop'), null)).toMatch(/^Quiet field: paths are stable, including the ones over the poles\. .*24 MHz/)
    expect(boardAnswer('bandwatch', ctx('bandwatch'), null)).toBe('Best band now: 20m, open to Europe.')
    expect(boardAnswer('vhf', ctx('vhf'), null)).toBe('6m quiet — outside Es season.')
  })

  it('what was not measured is not answered: no snapshot, no sounder and no grid give no answer', () => {
    for (const id of ['dx', 'pota', 'contest', 'bandwatch', 'prop', 'rove'] as const) expect(boardAnswer(id, ctx(id, { prop: null, muf: [], myGrid: '' }), null), id).toBeNull()
  })
})

describe('the line under the board picker', () => {
  it('draws the question and the answer, the whole sentence as its tooltip; it holds no control', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    const { container } = render(<BoardAnswerLine board="dx" ctx={ctx('dx')} />)
    const line = container.querySelector('.conditions-answerline')!
    expect(line.querySelector('.conditions-question')!.textContent).toBe('Which band, which way, right now?')
    expect(line.querySelector('.conditions-answer')!.textContent).toMatch(/^Best band now: 20m, open to Europe\./)
    expect(line.querySelector('.conditions-answer')!.getAttribute('title')).toBe(line.querySelector('.conditions-answer')!.textContent)
    expect(line.querySelectorAll('button, a, input, select, [role=button], [tabindex]')).toHaveLength(0)
  })

  it('with nothing to answer the question stands alone', () => {
    const { container } = render(<BoardAnswerLine board="dx" ctx={ctx('dx', { prop: null })} />)
    expect(container.querySelector('.conditions-question')).not.toBeNull()
    expect(container.querySelector('.conditions-answer')).toBeNull()
  })

  it('asks for the passes only on the Satellites board', async () => {
    vi.mocked(getSatellites).mockClear()
    const now = Math.floor(Date.now() / 1000)
    sats.view = { birds: [], passes: [{ name: 'ISS', aosUnix: now + 7200, losUnix: now + 7800, maxElDeg: 38, aosAzDeg: 300, losAzDeg: 120 }] }
    const dx = render(<BoardAnswerLine board="dx" ctx={ctx('dx')} />)
    await act(async () => {})
    expect(getSatellites).not.toHaveBeenCalled()
    dx.unmount()
    const { container } = render(<BoardAnswerLine board="sats" ctx={ctx('sats')} />)
    await act(async () => {})
    expect(getSatellites).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.conditions-answer')!.textContent).toMatch(/^Next: ISS \d\d:\d\d UTC · \d\d:\d\d local, max 38° NW→SE\.$/)
  })

  it('on Satellites it names the pass the board’s boxes name: the ★ birds’ first pass inside the eight hours', async () => {
    const now = Math.floor(Date.now() / 1000)
    const p = (name: string, norad: number, inMin: number) => ({ name, norad, aosUnix: now + inMin * 60, losUnix: now + inMin * 60 + 600, maxElDeg: 40, aosAzDeg: 300, losAzDeg: 120 })
    // A beacon-only bird rises first and an unstarred bird second; the starred one third.
    sats.view = { birds: [{ name: 'BEACONSAT', norad: 1, classes: ['beacon'] }, { name: 'SO-50', norad: 27607, classes: ['fm'] }, { name: 'RS-44', norad: 44909, classes: ['linear'] }], passes: [p('BEACONSAT', 1, 5), p('SO-50', 27607, 20), p('RS-44', 44909, 45)] }
    // Nothing starred: every bird that can be worked, so not the beacon.
    const none = render(<BoardAnswerLine board="sats" ctx={ctx('sats')} />)
    await act(async () => {})
    expect(none.container.querySelector('.conditions-answer')!.textContent).toMatch(/^Next: SO-50 in 20 min/)
    none.unmount()
    forgetSatPlan()
    toggleSatChasing('RS-44', 44909)
    const starred = render(<BoardAnswerLine board="sats" ctx={ctx('sats')} />)
    await act(async () => {})
    expect(starred.container.querySelector('.conditions-answer')!.textContent).toMatch(/^Next: RS-44 in 45 min/)
    starred.unmount()
    forgetSatPlan()
    // A pass more than eight hours off is on no box of the board, so the line does not name it.
    sats.view = { birds: [{ name: 'RS-44', norad: 44909, classes: ['linear'] }], passes: [p('RS-44', 44909, 9 * 60)] }
    const far = render(<BoardAnswerLine board="sats" ctx={ctx('sats')} />)
    await act(async () => {})
    expect(far.container.querySelector('.conditions-answer')).toBeNull()
  })

  it('on Contest the rate is read again every five seconds, as the Rate box reads it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW))
    const now = NOW / 1000
    const log = Array.from({ length: 60 }, (_, i) => ({ call: `K${i}AA`, class: '', section: '', band: '15m', whenUnix: now - 30 - i * 60 }))
    const fieldDay = { running: true, state: 'idle', qsoCount: 60, sections: 0, points: 60, log, event: 'cqww', multCount: 3 } as unknown as FieldDayStatus
    const { container } = render(<BoardAnswerLine board="contest" ctx={ctx('contest', { fieldDay })} />)
    expect(container.querySelector('.conditions-answer')!.textContent).toMatch(/^Rate is steady: 60 contacts/)
    // Twenty minutes with nothing logged and no new snapshot: the line says so by itself.
    await act(async () => { vi.advanceTimersByTime(20 * 60_000) })
    expect(container.querySelector('.conditions-answer')!.textContent).toMatch(/^Rate is falling: /)
  })

  it('is one line of its own height that clips with an ellipsis: it never wraps and never takes the board’s room', () => {
    const { container } = render(
      <div className="conditions-screen">
        <BoardAnswerLine board="dx" ctx={ctx('dx')} />
      </div>,
    )
    const line = container.querySelector('.conditions-answerline')!
    expect(won(line, 'flex')).toBe('0 0 auto')
    expect(won(line, 'white-space')).toBe('nowrap')
    expect(won(line, 'overflow')).toBe('hidden')
    const answer = container.querySelector('.conditions-answer')!
    expect(won(answer, 'text-overflow')).toBe('ellipsis')
    expect(won(answer, 'min-width')).toBe('0')
    // The question never shrinks: the answer is what clips.
    expect(won(container.querySelector('.conditions-question')!, 'flex')).toBe('none')
  })
})
