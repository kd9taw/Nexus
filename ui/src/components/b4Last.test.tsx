// @vitest-environment jsdom
//
// #753: the B4 chip's hover says when, and on which band and mode, the station was last worked, in
// Band Activity, the Call Roster and the station list. The engine sends the contact with the row
// (`workedLast`); a station that does not (an older one, or a contest's own marks) keeps the old words.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { OperateDecodes } from './OperateDecodes'
import { OperateRoster } from './OperateRoster'
import { StationList } from './StationList'
import { setDateFormatMirror } from '../features/dateFormat'
import type { DecodeRow, Station } from '../types'

vi.mock('../api', () => ({ openQrzPage: vi.fn(), getDeclination: vi.fn(async () => null) }))

// 2026-05-12 23:30 UTC: the log's day, whatever the PC's own zone calls it.
const whenUnix = Date.UTC(2026, 4, 12, 23, 30) / 1000
const marks = [
  { call: 'W1HERE', worked: true, workedBand: true, workedLast: { whenUnix, band: '20m', mode: 'CW' } },
  { call: 'W2FAR', worked: true, workedBand: false, workedLast: { whenUnix, band: '40m', mode: 'SSB' } },
  { call: 'W3HERE', worked: true, workedBand: true },
  { call: 'W4FAR', worked: true, workedBand: false },
]
const SAID = [
  'Worked before on this band, last on 2026-05-12 (20m CW)',
  'Worked before, last on 2026-05-12 (40m SSB)',
  'Worked before on this band',
  'Worked before (another band)',
]

const stations = marks.map(
  (m) => ({ ...m, grid: 'EN52', snr: -5, lastHeardSlot: 10, heardCount: 1, presence: 'active', tier: 'FT8' }) as Station,
)
const decodes = marks.map(
  ({ call, ...m }, i) =>
    ({
      ...m,
      from: call,
      snr: -12,
      dtSec: 0.2,
      freqHz: 900 + 200 * i,
      message: `CQ ${call} FN31`,
      isCq: true,
      directedToMe: false,
      tier: 'FT8',
      rv: 0,
    }) as DecodeRow,
)
const chips = () => [...document.querySelectorAll('.b4-chip')].map((c) => c.getAttribute('title')).sort()

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  setDateFormatMirror('auto')
})

describe('the B4 chip says when the station was last worked', () => {
  it('in Band Activity', () => {
    render(
      <OperateDecodes decodes={decodes} slot={100} rxOffsetHz={1200} band="20m" tier="FT8" harqRescues={0} onCall={() => {}} />,
    )
    expect(chips()).toEqual([...SAID].sort())
  })

  it('in the Call Roster', () => {
    render(
      <OperateRoster stations={stations} myGrid="EN52" band="20m" needByCall={new Map()} currentSlot={10} selectedCall={null} onSelect={() => {}} onCall={() => {}} />,
    )
    expect(chips()).toEqual([...SAID].sort())
  })

  it('in the station list', () => {
    render(
      <StationList
        stations={stations}
        myGrid="EN52"
        currentSlot={10}
        activePeer={null}
        unreadByPeer={{}}
        needByCall={new Map()}
        band="20m"
        feedMode="FT8"
        onSelect={() => {}}
        onCall={() => {}}
        conversations={[]}
        onArchive={() => {}}
        bandActive={false}
        bandUnread={0}
        onSelectBand={() => {}}
      />,
    )
    expect(chips()).toEqual([...SAID].sort())
  })

  it('in the date format you chose', () => {
    setDateFormatMirror('dmy')
    render(
      <OperateDecodes decodes={decodes.slice(0, 1)} slot={100} rxOffsetHz={1200} band="20m" tier="FT8" harqRescues={0} onCall={() => {}} />,
    )
    expect(chips()).toEqual(['Worked before on this band, last on 12-05-2026 (20m CW)'])
  })
})
