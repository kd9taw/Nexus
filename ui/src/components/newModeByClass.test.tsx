// @vitest-environment jsdom
//
// "COUNT NEW MODES BY CLASS" ON EVERY SURFACE OF THE WINDOW (#610). The boards show what the needs
// engine ranked (crates/propagation/tests/needs_by_class.rs holds it); what the window decides for itself
// is held here: where a row's MODE chip may stand (the roster, Band Activity, Needed on this band, Spots'
// Hide worked), the callsign cards' "New mode-slot", and that the engine-answered cards ask again when
// the switch moves. The mixed log throughout: the United States on SSB and FT8, never RTTY or CW.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LogEntry } from './LogEntry'
import { OperateRecall } from './OperateRecall'
import { OperateRoster } from './OperateRoster'
import { OperateDecodes } from './OperateDecodes'
import { neededHere } from './SpotsPanel'
import { CallStatsPane } from './CallStatsPane'
import { neededOnBand } from '../features/widgets/ft/neededOnBand'
import { alertsByCall, topNeedByCall } from '../features/needs'
import { askLog, getCallStats } from '../api'
import { t } from '../i18n'
import { answerFrom, type LogQuestion } from '../features/logAnswers'
import type { AppSnapshot, DecodeRow, LoggedQso, NeedAlert, Station } from '../types'

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return {
    ...auto,
    askLog: vi.fn(),
    qrzLookup: vi.fn(async () => null),
    resolveEntity: vi.fn(async () => 'United States'),
    lookupPark: vi.fn(async () => null),
    lookupParkLive: vi.fn(async () => null),
    searchParks: vi.fn(async () => []),
  }
})

const contact = (id: string, mode: string) => ({
  id, call: 'W1ABC', country: 'United States', grid: 'FN31', band: '20m', freqMhz: 14.2, mode,
  rstSent: '59', rstRcvd: '57', whenUnix: 1_770_000_000, confirmed: false, awardConfirmed: false,
})
const LOG = [contact('a', 'SSB'), contact('b', 'FT8')] as unknown as LoggedQso[]

const snap = (newModeByClass: boolean) =>
  ({
    mygrid: 'EN52', stations: [], fieldDay: null, hunt: null, logTick: 1, newModeByClass,
    radio: { band: '20m', dialMhz: 14.08, slot: 100 },
  }) as unknown as AppSnapshot

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  vi.mocked(askLog).mockImplementation((async (q: LogQuestion) => answerFrom(LOG, q, 1)) as never)
})
afterEach(() => {
  cleanup()
  vi.mocked(askLog).mockReset()
  vi.mocked(getCallStats).mockReset()
})

const badge = () => document.querySelector('.recall-card .recall-badge.need')?.textContent ?? null
const NEW_MODE = `★ ${t('recall.need.mode')}`
/** The card's badge once the log has answered: its prior contacts are listed by then. */
async function settledBadge() {
  await waitFor(() => expect(document.querySelectorAll('.recall-log-list [role="listitem"]').length).toBe(LOG.length))
  await act(async () => {})
  return badge()
}

describe('the callsign cards count a new mode as the boards do', () => {
  const CASES: [mode: string, byClass: boolean, want: string | null][] = [
    ['RTTY', false, NEW_MODE],
    ['RTTY', true, null],
    ['CW', true, NEW_MODE],
    ['FM', false, NEW_MODE],
    ['FM', true, null],
    ['FREEDV', true, null],
  ]

  it.each(CASES)('the log strip in %s, by class %s: %s', async (mode, byClass, want) => {
    render(<LogEntry snap={snap(byClass)} mode={mode} defaultRst="59" exchange="terrestrial" fieldDay={null} fdMode={undefined} />)
    fireEvent.change(screen.getByPlaceholderText(t('logEntry.call.placeholder')), { target: { value: 'W1ABC' } })
    expect(await settledBadge()).toBe(want)
  })

  it.each(CASES)('the Operate card in %s, by class %s: %s', async (mode, byClass, want) => {
    render(<OperateRecall snap={snap(byClass)} call="W1ABC" mode={mode} fdActive={false} />)
    expect(await settledBadge()).toBe(want)
  })
})

/** K1TTY heard on RTTY, the United States worked on SSB alone: the engine's row, by class or not. */
const row = (byClass: boolean): NeedAlert => ({
  call: 'K1TTY', entity: 'United States', band: '20m', zone: 5, tags: ['NewMode'], priority: 30,
  headline: `New mode — ${byClass ? 'Digital' : 'RTTY'} United States (any band)`,
  mode: 'RTTY', exactMode: 'RTTY', freqMhz: null, ...(byClass ? { newModeByClass: true } : {}),
})
const STATION = {
  call: 'K1TTY', grid: null, snr: -10, lastHeardSlot: 100, heardCount: 1, presence: 'heard', worked: false,
} as unknown as Station

/** Which of the window's surfaces say K1TTY is a new mode on 20 m in `tier`. */
function surfaces(alert: NeedAlert, tier: 'FT8') {
  const byCall = alertsByCall([alert])
  const roster = render(
    <OperateRoster stations={[STATION]} myGrid="EN52" currentSlot={100} needByCall={topNeedByCall(byCall)}
      needAlertsByCall={byCall} band="20m" feedMode={tier} selectedCall={null} onSelect={() => {}} onCall={() => {}} />,
  ).container
  const decode = {
    from: 'K1TTY', snr: -10, dtSec: 0.1, freqHz: 1200, message: 'CQ K1TTY', isCq: true, directedToMe: false,
    worked: false, tier, rv: 0,
  } as DecodeRow
  const activity = render(
    <OperateDecodes decodes={[decode]} slot={100} rxOffsetHz={1200} band="20m" tier={tier} harqRescues={0}
      onCall={() => {}} needAlertsByCall={byCall} />,
  ).container
  expect(roster.querySelectorAll('.or-row:not(.or-header)').length, 'the roster lists it').toBe(1)
  expect(activity.querySelectorAll('.decode-row').length, 'Band Activity lists it').toBe(1)
  return {
    roster: [...roster.querySelectorAll('.or-row *')].some((e) => e.childElementCount === 0 && e.textContent === 'MODE'),
    activity: activity.querySelector('.decode-row .need-chip.need-mode') != null,
    onBand: neededOnBand({
      stations: [STATION], slot: 100, band: '20m', tier, needByCall: topNeedByCall(byCall), needAlertsByCall: byCall,
      enabled: () => true, watched: () => false, putAway: () => false,
    }).some((c) => c.tags.includes('NewMode')),
    spots: neededHere([alert], '20m', tier),
  }
}

describe('a need for a class shows on every mode of the class', () => {
  it('RTTY heard, Digital never worked: an FT8 contact fills it, so the FT8 surfaces say so', () => {
    expect(surfaces(row(true), 'FT8')).toEqual({ roster: true, activity: true, onBand: true, spots: true })
  })

  it('each mode on its own: an RTTY need says nothing on FT8 (control)', () => {
    expect(surfaces(row(false), 'FT8')).toEqual({ roster: false, activity: false, onBand: false, spots: false })
  })

  it('and never on another class', () => {
    expect(neededHere([row(true)], '20m', 'CW')).toBe(false)
    expect(neededHere([row(true)], '20m', 'SSB')).toBe(false)
  })
})

describe('the Stats pane', () => {
  it('asks again for the same station when the switch moves', async () => {
    vi.mocked(getCallStats).mockResolvedValue({} as never)
    const pane = (on: boolean) => <CallStatsPane call="K1TTY" band="20m" mode="RTTY" logTick={1} newModeByClass={on} />
    const { rerender } = render(pane(false))
    await waitFor(() => expect(getCallStats).toHaveBeenCalledTimes(1))
    rerender(pane(true))
    await waitFor(() => expect(getCallStats).toHaveBeenCalledTimes(2))
    rerender(pane(true))
    await act(async () => {})
    expect(getCallStats).toHaveBeenCalledTimes(2)
  })
})
