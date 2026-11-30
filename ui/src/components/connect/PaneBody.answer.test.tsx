// @vitest-environment jsdom
//
// THE ANSWER FIRST. A Conditions box used to open on its instrument: gauges, a matrix, a heat map, with
// no word of what they mean. The operator's ruling: one plain sentence first, then the instrument an
// experienced operator expects under it, on every box, with no Simple/Expert switch.
//
// What is pinned here:
//   · a box with something to show says its answer ABOVE its instrument, once;
//   · a box with nothing to show says its one line once, never twice (the answer is not a second copy);
//   · Space Wx says what the readings do to a path before it says the readings, and says nothing it
//     has not measured;
//   · measured and modelled are named beside the answer, because the two are trusted differently;
//   · a box whose body already opens with its own sentence is left alone.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { PropagationSnapshot } from '../../types'

vi.mock('../../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return { ...auto, getSolarIndices: vi.fn(async () => ({ days: [] })) }
})

import { PaneBody } from './PaneFrame'
import { PANES } from './panes'
import { bandAnswer, spaceWxAnswer } from './paneFormat'
import type { PaneContext } from './paneContext'

const NOW_S = Date.UTC(2026, 10, 25, 15, 11) / 1000

const wx = (over: Partial<PropagationSnapshot['spaceWx']> = {}) => ({
  sfi: 148, kp: 2, aIndex: 6, xrayClass: 'B4.1', flare: false, fetched: true, sfiAt: NOW_S - 600, kpAt: NOW_S - 600, xrayAt: NOW_S - 120, ...over,
})
const prop = (over: Partial<PropagationSnapshot> = {}): PropagationSnapshot =>
  ({
    advisory: {
      headline: '20m is open to Europe',
      banners: [],
      bands: [{ band: '20m', tier: 'Active', score: 0.8, nHearMe: 4, nIHear: 9, bestRegion: { region: 'Europe', octant: 'NE', bearingDeg: 45, stations: 9, bidirectional: true }, confidence: 'High', reason: '', modeled: 'Open' }],
    },
    openings: [],
    dxpeditions: { workableNow: [], active: [], upcoming: [] },
    spaceWx: wx(),
    source: 'live',
    asOf: NOW_S,
    spots: [],
    insights: [],
    bestToRegion: [],
    regionBand: [{ region: 'Europe', band: '20m', stations: 9, hearMe: 4, iHear: 9 }],
    ...over,
  }) as unknown as PropagationSnapshot

const ctx = (over: Partial<PaneContext> = {}): PaneContext =>
  ({
    myGrid: 'EN52', prop: prop(), scales: null, alerts: [], muf: [], getout: null, selectedCall: null, pathOpen: [], outlookOpen: [],
    needAlerts: [], needByCall: new Map(), dxpedWindows: new Map(), units: 'metric', onSelectCall: () => {}, toggleFocusBand: () => {}, ...over,
  }) as unknown as PaneContext

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW_S * 1000)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const body = (pane: Parameters<typeof PaneBody>[0]['pane'], c = ctx()) => render(<PaneBody pane={pane} ctx={c} />).container

describe('a box says its answer first', () => {
  it('Space Wx: what the field does to a path, then the gauges under it', () => {
    const el = body('spacewx')
    const answer = el.querySelector('.pane-answer')!
    expect(answer.textContent).toContain('Quiet field: paths are stable, including the ones over the poles.')
    // The sentence is the first thing in the box, and the instrument follows it.
    expect(el.firstElementChild).toBe(answer)
    const gauges = el.querySelector('.swx-gauge')
    expect(gauges, 'the gauges are still drawn').toBeTruthy()
    expect(answer.compareDocumentPosition(gauges!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(el.querySelectorAll('.pane-answer')).toHaveLength(1)
  })

  it('Open now by region: the busiest band and region, then the matrix', () => {
    const el = body('activity')
    expect(el.firstElementChild?.className).toBe('pane-answer')
    expect(el.firstElementChild?.textContent).toMatch(/20m/)
    expect(el.children.length).toBeGreaterThan(1)
  })

  it('a box with nothing to show says its one line once, not an answer over a copy of it', () => {
    const el = body('activity', ctx({ prop: prop({ regionBand: [] }) }))
    expect(el.querySelectorAll('.pane-answer')).toHaveLength(0)
    expect(el.querySelectorAll('.pane-basic')).toHaveLength(1)
  })

  it('measured and modelled are named beside the answer', () => {
    expect(body('spacewx').querySelector('.pane-basis')?.textContent).toBe('measured')
    cleanup()
    expect(body('activity').querySelector('.pane-basis')?.textContent).toBe('measured')
    // Each box that answers says one or the other, or neither where it mixes both: never a third word.
    for (const p of PANES) expect([undefined, 'measured', 'modelled']).toContain(p.basis)
    expect(PANES.filter((p) => p.basis === 'modelled').map((p) => p.id)).toEqual(['bandHours', 'reach', 'coming'])
  })

  it('the boxes that answer, and the ones whose body already opens with its own sentence', () => {
    expect(PANES.filter((p) => p.answer).map((p) => p.id)).toEqual(['bandAdvisor', 'bandTiles', 'outlook', 'openings', 'spacewx', 'bestband', 'activity', 'beacons', 'bandHours', 'esNowcast', 'measuredMuf', 'reach', 'contestRate', 'contestMults', 'coming', 'bandLadder', 'heardNear'])
    // Greyline opens with "Sunrise in …", Getting Out with who hears you, the advisory with its headline.
    for (const id of ['greyline', 'getout', 'advisory']) expect(PANES.find((p) => p.id === id)!.answer, id).toBeUndefined()
  })
})

describe('Space Wx says the consequence, from what was measured', () => {
  const say = (over: Partial<PropagationSnapshot['spaceWx']> = {}, scales: PaneContext['scales'] = null) => spaceWxAnswer(ctx({ prop: prop({ spaceWx: wx(over) }), scales }))

  it('quiet, unsettled and storm, at the gauge’s own Kp thresholds', () => {
    expect(say({ kp: 2 })).toBe('Quiet field: paths are stable, including the ones over the poles.')
    expect(say({ kp: 4 })).toBe('Unsettled field: paths over the poles and at high latitudes are weak; the rest are normal.')
    expect(say({ kp: 6 })).toBe('Geomagnetic storm: polar and high-latitude paths are degraded. Paths nearer the equator hold up best.')
  })

  it('a flare in progress and a radio blackout are each a sentence of their own, the blackout first', () => {
    expect(say({ flare: true, xrayClass: 'M5.2' })).toBe(
      'Quiet field: paths are stable, including the ones over the poles. A flare is in progress (M5.2): the low bands fade on the daylight side until it passes.',
    )
    expect(say({ flare: true, xrayClass: 'X1.0' }, { r: 3, s: 0, g: 0, gTomorrow: null })).toBe(
      'Quiet field: paths are stable, including the ones over the poles. Radio blackout R3: HF is absorbed on the daylight side, the low bands most.',
    )
  })

  it('says nothing it has not measured: a stand-in or an old Kp is no sentence', () => {
    expect(say({ fetched: false, kpAt: null })).toBeNull()
    expect(say({ kpAt: NOW_S - 86_400 * 3 })).toBeNull()
    expect(spaceWxAnswer(ctx({ prop: prop({ source: 'offline' }) }))).toBeNull()
    // And the box then draws its instrument (or its one line) with no answer over it.
    expect(body('spacewx', ctx({ prop: prop({ spaceWx: wx({ kpAt: NOW_S - 86_400 * 3 }) }) })).querySelector('.pane-answer')).toBeNull()
  })
})

describe('the band answer is about the board it stands on', () => {
  const band = (b: string, modeled: 'Open' | 'Marginal' | 'Closed', region?: string) => ({
    band: b, tier: 'Quiet', score: 0.5, nHearMe: 0, nIHear: 0, confidence: 'Low', reason: '', modeled,
    bestRegion: region ? { region, octant: 'NE', bearingDeg: 45, stations: 3, bidirectional: false } : null,
  })
  const say = (intent: string, bands: ReturnType<typeof band>[]) =>
    bandAnswer(ctx({ intent, prop: prop({ advisory: { headline: '', banners: [], bands } } as never) } as never))

  it('a chase board never answers 60 m, which earns no DXCC credit; a board about any band does', () => {
    const bands = [band('60m', 'Open'), band('20m', 'Open', 'Europe')]
    expect(say('dx', bands)).toBe('Best band now: 20m, open to Europe.')
    expect(say('casual', bands)).toBe('Best band now: 60m, open.')
  })

  it('a contest board answers a contest band, and the VHF board a VHF band', () => {
    const bands = [band('17m', 'Open'), band('15m', 'Marginal'), band('6m', 'Marginal', 'North America')]
    expect(say('contest', bands)).toBe('Best band now: 15m, but only marginal.')
    expect(say('vhf', bands)).toBe('Best band now: 6m to North America, but only marginal.')
  })

  it('an open band beats a marginal one listed before it; none open is said; no data is no answer', () => {
    expect(say('dx', [band('40m', 'Marginal'), band('20m', 'Open')])).toBe('Best band now: 20m, open.')
    expect(say('dx', [band('60m', 'Open'), band('20m', 'Closed')])).toBe('No band this board is about is open right now.')
    expect(say('dx', [])).toBeNull()
    expect(bandAnswer(ctx({ prop: prop({ source: 'offline' }) }))).toBeNull()
  })
})
