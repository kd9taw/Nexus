// @vitest-environment jsdom
//
// THE FT FAMILY'S SLICES (features/selfFed/ft): built from what App holds, field for field; each kind of
// reader woken only by its own slice, and only when it changed in value (a poll that moved nothing but
// the meters wakes no hidden reader); empty before App stages and after it goes.
import { afterEach, describe, expect, it } from 'vitest'
import { memo } from 'react'
import { cleanup, render, act } from '@testing-library/react'
import { useCommitSlices } from './sliceStore'
import {
  ftSlicesFrom,
  publishFtSlices,
  stageFtSlices,
  useFtDecodes,
  useFtNeeds,
  useFtQso,
  useFtRadio,
  useFtRoster,
  useFtLog,
  useFtWaterfall,
  type FtNeeds,
} from './ft'
import { APP_SNAPSHOT } from '../../appCockpits.testkit'
import type { AppSnapshot, QsoStatus } from '../../types'

const NEEDS: FtNeeds = { needByCall: new Map([['K1ABC', 'NewDxcc' as never]]) }
const WF = { markerWidthHz: 50, theme: 'dark' }
const snapWith = (over: Partial<AppSnapshot> = {}, radio: Partial<AppSnapshot['radio']> = {}): AppSnapshot =>
  ({ ...APP_SNAPSHOT, ...over, radio: { ...APP_SNAPSHOT.radio, ...radio } }) as AppSnapshot

const DECODE = { utc: '120000', snr: -10, dt: 0.1, freqHz: 1500, message: 'CQ K1ABC FN42', call: 'K1ABC', grid: 'FN42', isCq: true } as unknown as AppSnapshot['recentDecodes'][number]
const STATION = { call: 'K1ABC', grid: 'FN42', snr: -10, lastHeardSlot: 0, heardCount: 1, presence: 'active', worked: false } as unknown as AppSnapshot['stations'][number]
const QSO = { dxcall: 'K1ABC', state: 'Reply' } as unknown as QsoStatus

afterEach(cleanup)

describe('the slices are what App holds, field for field', () => {
  it('maps the snapshot, the tier, the needs and the waterfall’s inputs', () => {
    const snap = snapWith(
      { recentDecodes: [DECODE], stations: [STATION], qso: QSO, clearTick: 4, rxFreqClearTick: 2, harqRescues: 7, highlights: [{ call: 'K1ABC', bg: '#000' }] },
      { slot: 41, rxOffsetHz: 1234, band: '20m' },
    )
    const s = ftSlicesFrom(snap, 'FT4', NEEDS, WF, true)
    expect(s.decodes).toEqual({
      decodes: [DECODE],
      highlights: [{ call: 'K1ABC', bg: '#000' }],
      slot: 41,
      rxOffsetHz: 1234,
      band: '20m',
      tier: 'FT4',
      periodSecs: snap.link.periodSecs,
      clockOffsetMs: snap.radio.clockOffsetMs,
      harqRescues: 7,
      clearTick: 4,
      rxFreqClearTick: 2,
      myGrid: 'EN52',
      myCall: snap.mycall,
    })
    expect(s.roster).toEqual({ stations: [STATION], slot: 41, band: '20m', tier: 'FT4', myGrid: 'EN52', myCall: snap.mycall, workingCall: 'K1ABC' })
    expect(s.qso).toBe(QSO)
    expect(s.radio).toBe(snap.radio)
    expect(s.needs).toBe(NEEDS)
    expect(s.waterfall).toEqual({ tier: 'FT4', markerWidthHz: 50, theme: 'dark' })
    expect(s.log).toEqual({ logTick: snap.logTick, fieldDay: snap.fieldDay, fdActive: true, b4MatchMode: snap.b4MatchMode, hunt: snap.hunt, activation: snap.activation })
    // Counting new modes by class reaches the card's feed.
    expect(ftSlicesFrom(snapWith({ newModeByClass: true }), 'FT8', NEEDS, WF, false).log.newModeByClass).toBe(true)
    // Absent ticks read as 0, no QSO as no working call.
    const bare = ftSlicesFrom(snapWith({ qso: null, clearTick: undefined, rxFreqClearTick: undefined }), 'FT8', NEEDS, WF, false)
    expect([bare.decodes.clearTick, bare.decodes.rxFreqClearTick, bare.roster.workingCall, bare.qso]).toEqual([0, 0, null, null])
  })
})

// ── Each reader, behind a host that never re-renders it: the hidden keep-alive cockpit's case. ─────────
const renders: Record<string, number> = {}
const hooks = { decodes: useFtDecodes, roster: useFtRoster, qso: useFtQso, radio: useFtRadio, needs: useFtNeeds, waterfall: useFtWaterfall, log: useFtLog }
type Name = keyof typeof hooks
const NAMES = Object.keys(hooks) as Name[]

const Reader = memo(
  function Reader({ name }: { name: Name }) {
    hooks[name]()
    renders[name] = (renders[name] ?? 0) + 1
    return null
  },
  () => true,
)

function App({ snap, tier = 'FT8', needs = NEEDS }: { snap: AppSnapshot; tier?: 'FT8' | 'FT4'; needs?: FtNeeds }) {
  useCommitSlices()
  stageFtSlices(ftSlicesFrom(snap, tier, needs, WF, false))
  return (
    <>
      {NAMES.map((n) => (
        <Reader key={n} name={n} />
      ))}
    </>
  )
}

/** Which hidden readers one more App render woke. */
function woken(rerender: (ui: React.ReactElement) => void, ui: React.ReactElement): Name[] {
  const before = { ...renders }
  rerender(ui)
  return NAMES.filter((n) => renders[n] !== before[n])
}

describe('each reader wakes for its own slice, and only when it changed in value', () => {
  it('a poll equal in value, or moving only the meters, wakes no one', () => {
    const meters = { rxLevel: 0.1, smeterDb: -80, nextSlotMs: 0 }
    const base = snapWith({ recentDecodes: [DECODE], stations: [STATION] }, meters)
    const { rerender } = render(<App snap={base} />)
    expect(woken(rerender, <App snap={snapWith({ recentDecodes: [{ ...DECODE }], stations: [{ ...STATION }] }, meters)} />)).toEqual([])
    expect(woken(rerender, <App snap={snapWith({ recentDecodes: [DECODE], stations: [STATION] }, { rxLevel: 0.9, smeterDb: -73, nextSlotMs: 1234 })} />)).toEqual([])
    // CONTROL: a radio field that is not a meter does wake the radio's reader.
    expect(woken(rerender, <App snap={snapWith({ recentDecodes: [DECODE], stations: [STATION] }, { rxLevel: 0.9, smeterDb: -73, nextSlotMs: 1234, transmitting: true })} />)).toEqual(['radio'])
  })

  it('a new decode wakes the decode windows only; a station the roster only; a QSO the QSO reader and the roster', () => {
    const { rerender } = render(<App snap={snapWith()} />)
    expect(woken(rerender, <App snap={snapWith({ recentDecodes: [DECODE] })} />)).toEqual(['decodes'])
    expect(woken(rerender, <App snap={snapWith({ recentDecodes: [DECODE], stations: [STATION] })} />)).toEqual(['roster'])
    expect(woken(rerender, <App snap={snapWith({ recentDecodes: [DECODE], stations: [STATION], qso: QSO })} />)).toEqual(['roster', 'qso'])
  })

  it('a band change wakes every reader that shows the band; new needs wake the needs reader; a tier the waterfall too', () => {
    const { rerender } = render(<App snap={snapWith()} />)
    expect(woken(rerender, <App snap={snapWith({}, { band: '40m' })} />)).toEqual(['decodes', 'roster', 'radio'])
    expect(woken(rerender, <App snap={snapWith({}, { band: '40m' })} needs={{ needByCall: new Map() }} />)).toEqual(['needs'])
    expect(woken(rerender, <App snap={snapWith({}, { band: '40m' })} needs={{ needByCall: new Map() }} tier="FT4" />).sort()).toEqual(['decodes', 'needs', 'roster', 'waterfall'].sort())
  })
})

describe('nothing is shimmed', () => {
  it('every slice is undefined before App stages it, and again after App goes', () => {
    const seen: Record<string, unknown> = {}
    function Probe() {
      for (const n of NAMES) seen[n] = hooks[n]()
      return null
    }
    render(<Probe />)
    expect(NAMES.map((n) => seen[n])).toEqual(NAMES.map(() => undefined))
    cleanup()
    const app = render(<App snap={snapWith({ qso: null })} />)
    app.unmount()
    render(<Probe />)
    expect(NAMES.map((n) => seen[n])).toEqual(NAMES.map(() => undefined))
  })

  it('publish, outside a render, tells the readers at once (a test host’s way in)', () => {
    let got: unknown
    function One() {
      got = useFtRoster()?.workingCall
      return null
    }
    render(<One />)
    act(() => publishFtSlices(ftSlicesFrom(snapWith({ qso: QSO }), 'FT8', NEEDS, WF, false)))
    expect(got).toBe('K1ABC')
  })
})
