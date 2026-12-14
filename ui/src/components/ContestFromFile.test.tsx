// @vitest-environment jsdom
//
// ⭐ A CONTEST THAT ARRIVES AS A RULES-FILE ROW, WITH NO CODE CHANGE. The station's answer gains two
// contests no build has a line for — the Zed QSO Party, which this build runs, and the Why QSO
// Party, whose row says it needs Nexus 99 — and nothing else changes. The Zed QSO Party is on the
// pick list and picked by a press, named by its own words on the Contest screen and its badge,
// given its own off time and upload address; the Why QSO Party is on the list greyed, with the
// version it needs, and cannot be picked by a press or by Enter. (The station side of the same
// story — started, logged, on the scoreboard, exported — is `contest_from_file.rs` in tempo-app.)
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react'
import { ContestPickList } from './ContestPickList'
import { ContestView } from './ContestView'
import { contestEntries, setContestTable, type ContestDomainList, type ContestEntry } from '../features/contestTable'
import table from '../features/__fixtures__/contest-table.json'
import { contestBadgeName, contestName, contestShortName, contestSubmit } from '../fdEvent'
import { offTimeRule } from '../features/contestOpTime'
import { inDomain } from '../features/contestDomains'
import defaultSettings from './__fixtures__/defaultSettings.json'
import type { FieldDayStatus } from '../types'

vi.mock('../api', () => ({
  contestRemoved: vi.fn(async () => []),
  contestUnmerged: vi.fn(async () => []),
  getSettings: vi.fn(async () => ({ ...defaultSettings })),
  setSettings: vi.fn(async () => ({})),
  setFdOperator: vi.fn(async () => ({})),
  exportLog: vi.fn(async () => ''),
  fdClubExport: vi.fn(async () => ''),
  fdSetUpload: vi.fn(async () => ({})),
  saveTextToDownloads: vi.fn(async () => ''),
  openPanelWindow: vi.fn(async () => {}),
}))

const row = (id: string, name: string, needsBuild: string | null): ContestEntry => ({
  id,
  name,
  short: id.toUpperCase(),
  badge: id.toUpperCase(),
  sponsor: '',
  group: 'qso_party',
  modes: ['CW', 'PH'],
  rulesUrl: '',
  submit: 'https://example.org/logs/',
  minOffMinutes: 45,
  needsBuild,
  clubRefusal: null,
  sendsPower: false,
})
const ZED_COUNTIES: ContestDomainList = {
  id: 'zz_counties',
  groups: [{ label: 'ZZ', values: [{ code: 'ALFA', name: 'Alfa' }, { code: 'BRAV', name: 'Bravo' }] }],
  same: {},
}

beforeEach(() => {
  setContestTable(
    [...contestEntries(), row('zzqp', 'Zed QSO Party', null), row('yyqp', 'Why QSO Party', '99.0.0')],
    [...(table.domains as ContestDomainList[]), ZED_COUNTIES],
  )
})
afterEach(() => cleanup())

const radio = (name: string) =>
  screen.getAllByRole('radio').find((r) => r.querySelector('.contest-setup-pick-name')!.textContent === name)!

describe('a contest the rules file added', () => {
  it('is on the pick list, and a press picks it', () => {
    const onPick = vi.fn()
    render(<ContestPickList value="ilqp" onPick={onPick} windows={null} />)
    fireEvent.click(radio('Zed QSO Party'))
    expect(onPick).toHaveBeenCalledWith('zzqp')
  })

  it('is named, badged, timed and sent where its row says', () => {
    expect(contestName('zzqp')).toBe('Zed QSO Party')
    expect(contestShortName('zzqp')).toBe('ZZQP')
    expect(contestBadgeName('zzqp')).toBe('ZZQP')
    expect(contestSubmit('zzqp')).toBe('https://example.org/logs/')
    expect(offTimeRule('zzqp')).toEqual({ minOffSec: 45 * 60, fromRules: true })
    // Its county list checks what is typed, with no call.
    expect(inDomain('zz_counties', 'alfa')).toBe(true)
    expect(inDomain('zz_counties', 'CHAR')).toBe(false)
  })

  it('heads the Contest screen by its own name', async () => {
    const status = {
      running: true,
      state: 'sp',
      qsoCount: 0,
      sections: 0,
      points: 0,
      multCount: 0,
      totalScore: 0,
      bonusPoints: 0,
      event: 'zzqp',
      role: 'w_ve',
      receives: [{ key: 'RST', kind: 'rst', required: true, adif: 'RST_RCVD' }],
      composing: [{ key: 'RST', raw: '599' }],
      sentExchange: '599 IL',
      log: [],
      boards: [],
    } as unknown as FieldDayStatus
    render(<ContestView fieldDay={status} onSetMode={() => {}} />)
    await act(async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve()
    })
    expect(document.querySelector('.fd-event-name')!.textContent).toBe('Zed QSO Party')
    expect(document.querySelector('.conv-peer')!.textContent).toBe('ZZQP')
  })
})

describe('a contest whose row needs a newer Nexus', () => {
  it('is listed greyed with the version it needs, and neither a press nor Enter picks it', () => {
    const onPick = vi.fn()
    render(<ContestPickList value="ilqp" onPick={onPick} windows={null} />)
    const why = radio('Why QSO Party')
    expect(why.getAttribute('aria-disabled')).toBe('true')
    expect(why.textContent).toContain('needs Nexus 99.0.0 or later')
    fireEvent.click(why)
    fireEvent.change(screen.getByRole('textbox', { name: 'Search contests' }), { target: { value: 'why' } })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search contests' }), { key: 'Enter' })
    expect(onPick).not.toHaveBeenCalled()
    // POSITIVE CONTROL: the same press and Enter pick a contest this build runs.
    fireEvent.change(screen.getByRole('textbox', { name: 'Search contests' }), { target: { value: 'zed' } })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search contests' }), { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith('zzqp')
  })
})
