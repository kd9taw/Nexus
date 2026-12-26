// @vitest-environment jsdom
//
// EVERY WHEEL-TUNE SURFACE REFUSES WHEN THE MAIN DIAL DOES. The dial over the frequency readout
// has long refused while the radio is keyed by anyone (`rigKeyed`: a hand mic or a straight key
// Nexus did not press, read back over CAT) and while the tune carrier is up (`tuning`). The Phone
// scope, the CW scope, VFO A's band display, the band strips, the band map and the tuning strip's
// readout read only CAT/`txBusyReason`/`transmitting`, so one notch over them could move the VFO
// under a live over the dial itself would not move. They now share the dial's one predicate,
// `wheelTuneOpen`, so they cannot drift apart again.
//
// A refused notch sends no `set_frequency`; an open one sends exactly one. The predicate's own
// table is here too, and a source check lists every site that must ask it.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PhoneCockpit } from './PhoneCockpit'
import { CwCockpit } from './CwCockpit'
import { TuningStrip } from './TuningStrip'
import { wheelTuneOpen } from '../wheelTuningPolicy'
import { setFrequency } from '../api'
import type { AppSnapshot } from '../types'

vi.setConfig({ testTimeout: 15_000 })

vi.mock('../api', async (importOriginal) => {
  // Every export auto-stubbed from the real module, so a call this list does not know about
  // cannot throw on mount.
  const actual = await importOriginal<Record<string, unknown>>()
  const reads: Record<string, unknown> = {
    getLicensedBandPlan: [],
    getBandPlan: [],
    getCatCwUnprovenRigModels: [],
    getMeters: { rxLevel: 0, smeterDb: null, cwToneHz: null },
    getSettings: { macros: { cwProfiles: [], activeCwProfile: 0 } },
    cwDecode: { text: '', wpm: 22, sent: [], keyerError: null, candidates: [], state: 'listening', headline: '', prompt: '', recommended: null, workedCall: null, rst: null, name: null },
  }
  return Object.fromEntries(
    Object.entries(actual).map(([name, value]) => [
      name,
      typeof value === 'function' ? vi.fn(async () => structuredClone(reads[name] ?? {})) : value,
    ]),
  )
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
// The scope's drawing is PhoneScope's own tests'; the wheel listener sits on the cockpit's wrap.
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView = vi.fn()
})
beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

const RIG = {
  dialMhz: 14.2,
  band: '20m',
  sideband: 'USB',
  catOk: true,
  rigMode: 'USB',
  transmitting: false,
  tuning: false,
  rigKeyed: false,
  txBusyReason: null,
  txEnabled: false,
  txAllowed: true,
  slot: 0,
  nextSlotMs: 0,
  filterWidthHz: 2400,
}

function snapWith(radio: Record<string, unknown>): AppSnapshot {
  return {
    mycall: 'KD9TAW',
    mygrid: 'EN52',
    radio,
    link: {},
    qso: {},
    stations: [],
    conversations: [],
  } as unknown as AppSnapshot
}

/** One notch up over `el`, then past the coalescer's flush window. */
function notch(el: Element) {
  fireEvent.wheel(el, { deltaY: -100, deltaMode: 0 })
  act(() => {
    vi.advanceTimersByTime(500)
  })
}

type Site = [name: string, mount: (radio: Record<string, unknown>) => Element]

// VFO A's band display is drawn in the board frame (`framed`); the scope in either.
const phone = (radio: Record<string, unknown>, framed = false) => render(<PhoneCockpit snap={snapWith(radio)} theme="dark" framed={framed} />).container
const cw = (radio: Record<string, unknown>, framed = false) => render(<CwCockpit snap={snapWith(radio)} theme="dark" framed={framed} />).container
const pick = (root: Element, sel: string) => {
  const el = root.querySelector(sel)
  if (!el) throw new Error(`fixture: ${sel} is not drawn`)
  return el
}

const SITES: Site[] = [
  ['the Phone scope', (r) => pick(phone(r), '.ph-scope-wrap')],
  ['Phone’s VFO A band display', (r) => pick(phone(r, true), '.vfo-act')],
  ['the CW scope', (r) => pick(cw(r), 'section.ph-scope-panel')],
  ['CW’s VFO A band display', (r) => pick(cw(r, true), '.vfo-act')],
  [
    'the tuning strip’s readout',
    (r) => pick(render(<TuningStrip snap={snapWith(r)} step={1000} onStep={() => {}} />).container, '.tuning-readout-wheel'),
  ],
]

describe('a wheel notch over every tuning surface refuses while the radio is keyed or tuning', () => {
  describe.each(SITES)('%s', (_name, mount) => {
    it('keyed by anyone (rigKeyed): no set_frequency', () => {
      notch(mount({ ...RIG, rigKeyed: true }))
      expect(setFrequency).not.toHaveBeenCalled()
    })
    it('the tune carrier up (tuning): no set_frequency', () => {
      notch(mount({ ...RIG, tuning: true }))
      expect(setFrequency).not.toHaveBeenCalled()
    })
    it('neither, CAT up: tunes, once', () => {
      notch(mount(RIG))
      expect(setFrequency).toHaveBeenCalledTimes(1)
    })
  })
})

describe('wheelTuneOpen — the one predicate, the main dial’s rule', () => {
  const open = { catOk: true, txBusyReason: null, transmitting: false, rigKeyed: false, tuning: false }
  it('open with CAT up and nothing on the air', () => {
    expect(wheelTuneOpen(open)).toBe(true)
  })
  it.each([
    ['CAT down', { catOk: false }],
    ['CAT unknown', { catOk: null }],
    ['the transmitter held', { txBusyReason: 'Voice keyer' }],
    ['an FT slot over', { transmitting: true }],
    ['keyed at the radio', { rigKeyed: true }],
    ['the tune carrier', { tuning: true }],
  ])('closed: %s', (_name, change) => {
    expect(wheelTuneOpen({ ...open, ...change })).toBe(false)
  })
})

// Every wheel-tune surface asks the shared predicate rather than spelling the flags out again,
// which is how these drifted from the dial in the first place.
describe('every wheel-tune site asks wheelTuneOpen', () => {
  const src = (f: string) => readFileSync(join(__dirname, f), 'utf8')
  it.each([
    ['CockpitHeader.tsx', 1],
    ['PhoneCockpit.tsx', 3],
    ['CwCockpit.tsx', 3],
    ['TuningStrip.tsx', 1],
    ['VfoBPanel.tsx', 1],
    ['../DetachedPanel.tsx', 1],
  ])('%s', (file, sites) => {
    const text = src(file)
    expect(text.match(/wheelTuneOpen\(/g)?.length ?? 0, `${file}: a site no longer asks the predicate`).toBe(sites)
  })
})
