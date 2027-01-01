// @vitest-environment jsdom
//
// THE RAIL CALLS THE CONTEST SCREEN "CONTEST". It is the workspace for whichever contest is
// picked, so its label is the word and its tooltip names the contest ("Contest — Illinois QSO
// Party"). The item keeps its id, `fieldDay`, because the operator's rail order and every stored
// record name it by id: an operator who dragged it next to the Logbook finds it there after the
// upgrade, under its new name, and the record says exactly what it said before.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { ChromeNav as ModeNav } from './chrome.testkit'
import type { FeatureId } from '../features/registry'
import type { OpMode } from '../types'
import { contestEntries } from '../features/contestTable'

const ALL_ON = new Proxy({}, { get: () => true }) as Record<FeatureId, boolean>

function renderNav(contest?: string) {
  render(
    <ModeNav
      // A screen of the Events area, so the second row lists Contest and POTA/SOTA.
      view="pota"
      mode="chat"
      enabled={ALL_ON}
      onSelect={vi.fn()}
      tier="FT8"
      onDigitalMode={vi.fn()}
      onClubBoard={vi.fn()}
      contest={contest}
    />,
  )
}

/** The areas, left to right, and the sections of the area on screen, by the label on screen. */
const areaLabels = () => [...document.querySelectorAll('.shell-areas > .shell-area')].map((el) => el.textContent)
const sectionLabels = () => [...document.querySelectorAll('.shell-sections > [data-section]')].map((el) => el.textContent)

// ⭐ AN UPGRADE FIXTURE: the record an older build stored for an operator who had dragged the
// Field Day item up beside the Logbook in the rail that build drew.
const STORED = JSON.stringify(['logbook', 'fieldDay', 'connect', 'needed', 'spots', 'awards', 'stats'])

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('the section button for the contest screen', () => {
  it('reads "Contest", and its tooltip names the picked contest', () => {
    renderNav('Illinois QSO Party')
    const btn = screen.getByRole('button', { name: 'Contest — Illinois QSO Party' })
    expect(btn.textContent).toBe('Contest')
    // The event keeps its own name everywhere it is the event; the section is not the event.
    expect(sectionLabels()).toEqual(['Contest', 'POTA/SOTA', 'Calendar'])
  })

  it('before the settings arrive, the label alone', () => {
    renderNav()
    expect(screen.getByRole('button', { name: 'Contest' }).textContent).toBe('Contest')
  })

  it('keeps its place: an older build’s stored rail order carries over, record untouched', () => {
    localStorage.setItem('nexus.navOrder', STORED)
    renderNav('ARRL Field Day')
    // The rail had Logbook, then the contest screen, then Conditions, Needed…: the areas stand in
    // the order their first section stood, after Operate, and the ones it never named keep their place.
    expect(areaLabels()).toEqual(['Operate', 'Log', 'Events', 'Conditions', 'Hunt', 'Station', 'Networks', 'Settings'])
    expect(sectionLabels()).toEqual(['Contest', 'POTA/SOTA', 'Calendar'])
    // The Club Board button still rides directly after it.
    const buttons = [...document.querySelectorAll('.shell-sections button')]
    const contest = buttons.findIndex((b) => b.getAttribute('aria-label') === 'Contest — ARRL Field Day')
    expect(buttons[contest + 1].getAttribute('aria-label')).toMatch(/club band board/i)
    // Nothing rewrote the record: it is byte for byte what the older build stored.
    expect(localStorage.getItem('nexus.navOrder')).toBe(STORED)
  })
})

// THE MODE BADGE IN THE GLOBAL BAR NAMES THE CONTEST THAT IS RUNNING. It read FIELD DAY in Contest mode
// whatever ran (the operator, with the New York QSO Party set up and saved, on the CW cockpit). It names
// the contest the engine runs (`snap.fieldDay.event`) by the short form the Contest screen's header
// shows, in the badge's capitals, so ARRL Field Day keeps FIELD DAY; the three VHF contests by a
// shorter one, since "September" (and "January" at the larger text sizes) is wider than the rail; and
// a contest the picker does not list (one a downloaded rules file added) by its rules-file id, as
// that header does.
function badge(mode: OpMode, runningContest?: string, contestOn?: string): string | null {
  render(
    <ModeNav
      view="cw"
      mode={mode}
      enabled={ALL_ON}
      onSelect={vi.fn()}
      tier="FT8"
      onDigitalMode={vi.fn()}
      contest="New York QSO Party"
      runningContest={runningContest}
      contestOn={contestOn}
    />,
  )
  const text = document.querySelector('.mode-current')!.textContent
  cleanup()
  return text
}

describe('the mode badge', () => {
  it('reads NYQP with the New York QSO Party running in Contest mode', () => {
    expect(badge('fieldDay', 'nyqp')).toBe('NYQP')
  })

  it('CONTROL: ARRL Field Day still reads FIELD DAY, and so does a blank or absent event', () => {
    expect([badge('fieldDay', 'arrlfd'), badge('fieldDay', ''), badge('fieldDay')]).toEqual([
      'FIELD DAY',
      'FIELD DAY',
      'FIELD DAY',
    ])
  })

  it('CONTROL: with Contest mode off it is the plain mode badge, the party still picked', () => {
    expect([badge('qso', 'nyqp'), badge('chat', 'nyqp')]).toEqual(['QSO', 'CHAT'])
  })

  it('every contest on the picker reads its own short form, and one it does not list its id', () => {
    const want: Record<string, string> = {
      arrlfd: 'FIELD DAY',
      wfd: 'WFD',
      arrlss_cw: 'SS CW',
      arrlss_ssb: 'SS PHONE',
      arrlvhf_jan: 'JAN VHF',
      arrlvhf_jun: 'JUN VHF',
      arrlvhf_sep: 'SEP VHF',
      arrlrtty: 'RTTY RU',
      arrl10: 'ARRL 10 M',
      cqww_cw: 'CQ WW CW',
      cqww_ssb: 'CQ WW SSB',
      cqww_rtty: 'CQ WW RTTY',
      cqwpx_cw: 'CQ WPX CW',
      cqwpx_ssb: 'CQ WPX SSB',
      waedc_cw: 'WAE CW',
      waedc_ssb: 'WAE SSB',
      waedc_rtty: 'WAE RTTY',
      cqp: 'CQP',
      ilqp: 'ILQP',
      nyqp: 'NYQP',
      ohqp: 'OHQP',
      tnqp: 'TNQP',
      txqp: 'TXQP',
    }
    // The table is the whole picker: a contest added there is a row here.
    expect(Object.keys(want).sort()).toEqual(contestEntries().map((c) => c.id).sort())
    const got = Object.fromEntries([...Object.keys(want), 'mnqp'].map((id) => [id, badge('fieldDay', id)]))
    expect(got).toEqual({ ...want, mnqp: 'MNQP' })
  })
})

// THE CONTEST SWITCH ON, THE STATION IN PLAIN QSO MODE. A contest that uses standard FT8 messages (a QSO
// party, CQ WW, WPX) is worked from plain FT8 with the switch on, and a click on a CQ enters its S&P; the
// badge read QSO there, and an operator did not know a contest was on. With the switch on it names the
// picked contest (`contestOn`, the pick: the engine has no session to name yet), whatever has started.
describe('the mode badge with the contest switch on and the station in plain QSO mode', () => {
  it('reads NYQP with the New York QSO Party picked', () => {
    expect(badge('qso', undefined, 'nyqp')).toBe('NYQP')
  })

  it('a blank pick is ARRL Field Day, as it is everywhere else', () => {
    expect(badge('qso', undefined, '')).toBe('FIELD DAY')
  })

  it('CONTROL: the switch off reads QSO, the party still picked', () => {
    expect(badge('qso', 'nyqp', undefined)).toBe('QSO')
  })

  it('CONTROL: in the contest (S&P or Running) it still names the contest the engine runs', () => {
    expect(badge('fieldDay', 'nyqp', 'nyqp')).toBe('NYQP')
  })
})
