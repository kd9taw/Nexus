// @vitest-environment jsdom
//
// THE FEED'S CREDIT. PSK Reporter's live feed is free on conditions, and one of them is credit: "one
// line where your users can see it". Every box built from its reports carries that line under its
// panel, through the one renderer of a box's body (PaneBody), so it goes wherever the box goes: the
// Conditions board, the dashboard window, the rail and a cockpit's shared area alike.
//
// What is pinned here:
//   · the boxes that show PSK Reporter's reports are the ones that carry the line, and only they;
//   · the line is under the panel, once, in the box that has something to show;
//   · a box with nothing to show (its one line alone) shows no spots, and so no credit.
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { HeardNear, PropagationSnapshot } from '../../types'
import { PaneBody } from './PaneFrame'
import { PANES } from './panes'
import type { PaneContext } from './paneContext'

const CREDIT = 'Data from PSK Reporter by Philip Gladstone. Live spots from mqtt.pskreporter.info by Tom Fanning M0LTE.'

const near: HeardNear = { call: 'DL1ABC', band: '20m', mode: 'FT8', freqMhz: 14.074, grid: null, rxCall: 'K9NEAR', rxKm: 150, receivers: 1, snr: -11, ageSecs: 60 }
const prop = (over: Partial<PropagationSnapshot> = {}): PropagationSnapshot =>
  ({
    advisory: {
      headline: '20m is open to Europe',
      banners: [],
      bands: [{ band: '20m', tier: 'Active', score: 0.8, nHearMe: 4, nIHear: 9, bestRegion: { region: 'Europe', octant: 'NE', bearingDeg: 45, stations: 9, bidirectional: true }, confidence: 'High', reason: '', modeled: 'Open' }],
    },
    openings: [],
    spaceWx: { sfi: 148, kp: 2, aIndex: 6, xrayClass: 'B4.1', flare: false, fetched: true },
    source: 'live',
    spots: [],
    insights: [],
    bestToRegion: [],
    regionBand: [],
    heardNear: { rows: [near], hfTotal: 1, vhfTotal: 0 },
    ...over,
  }) as unknown as PropagationSnapshot

const ctx = (over: Partial<PaneContext> = {}): PaneContext =>
  ({
    myGrid: 'EN52', intent: 'dx', prop: prop(), scales: null, alerts: [], muf: [], selectedCall: null, pathOpen: [], outlookOpen: [],
    getout: { count: 1, maxKm: 7000, reports: [{ call: 'DL2AA', grid: 'JN58', band: '20m', snr: -15, bearingDeg: 45, km: 7000, octant: 'NE', ageSecs: 30 }] },
    needAlerts: [], needByCall: new Map(), dxpedWindows: new Map(), units: 'metric', onSelectCall: () => {}, toggleFocusBand: () => {}, ...over,
  }) as unknown as PaneContext

afterEach(cleanup)

const body = (pane: Parameters<typeof PaneBody>[0]['pane'], c = ctx()) => render(<PaneBody pane={pane} ctx={c} />).container

describe('the boxes built from PSK Reporter credit it', () => {
  it('names the boxes that show its reports, and no others', () => {
    expect(PANES.filter((p) => p.credit === 'pskReporter').map((p) => p.id)).toEqual(['bandAdvisor', 'bandTiles', 'openings', 'getout', 'esNowcast', 'heardNear'])
  })

  it('says the line once, under the panel, in a box that shows reports', () => {
    for (const pane of ['bandAdvisor', 'getout', 'heardNear'] as const) {
      const el = body(pane)
      const lines = el.querySelectorAll('.pane-credit')
      expect(lines, pane).toHaveLength(1)
      expect(lines[0].textContent, pane).toBe(CREDIT)
      expect(el.lastElementChild, `${pane}: last, under the panel`).toBe(lines[0])
      cleanup()
    }
  })

  it('a box that shows no reports carries no credit', () => {
    expect(body('spacewx').querySelector('.pane-credit')).toBeNull()
    cleanup()
    // Nothing heard near you: the box is its one line, with no spots on it.
    expect(body('heardNear', ctx({ prop: prop({ heardNear: undefined }) })).querySelector('.pane-credit')).toBeNull()
  })
})
