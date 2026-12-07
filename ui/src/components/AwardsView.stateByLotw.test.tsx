// @vitest-environment jsdom
// WAS counts a contact by LoTW's state where LoTW confirmed it with another state than the log
// has (kept beside the log's own), as DXCC counts LoTW's entity. The Awards view lists every such
// contact with both states, where it lists the DXCC differences; a station that sends none, or
// a log where nothing differs, shows no list.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import { AwardsView } from './AwardsView'
import type { AwardSummary } from '../types'
import { EN } from '../i18n'
import { getAwards } from '../api'

const BASE: AwardSummary = {
  qsos: 10,
  confirmedQsos: 5,
  dxccWorked: 1,
  dxccConfirmed: 1,
  dxccCredited: 0,
  readyToSubmit: 0,
  slotsWorked: 1,
  slotsConfirmed: 1,
  bands: [],
  modes: [],
  needed: [],
  slotNeeded: [],
  achievements: [],
  fiveBandWorked: 0,
  fiveBandConfirmed: 0,
  satDxccWorked: 0,
  satDxccConfirmed: 0,
  wazWorked: 1,
  wazConfirmed: 1,
  honorRoll: {
    currentTotal: 340,
    confirmed: 1,
    threshold: 331,
    achieved: false,
    needed: 330,
    numberOne: false,
    numberOneNeeded: 339,
  },
  was: { worked: 1, confirmed: 1, needed: [], fiveBandWorked: 0, fiveBandConfirmed: 0 },
  vucc: { worked: 0, confirmed: 0, bands: [], satWorked: 0, satConfirmed: 0, awards: [] },
  iota: { worked: 0, confirmed: 0, cardConfirmed: 0 },
  bandTargets: [],
}

const DIFFER: AwardSummary = {
  ...BASE,
  stateDisagreements: [
    {
      call: 'K7ABC',
      whenUnix: 516_121_200,
      band: '15m',
      mode: 'SSB',
      loggedState: 'NM',
      lotwState: 'AZ',
    },
  ],
}

vi.mock('../api', () => ({
  getDxccChart: vi.fn(() => new Promise(() => {})),
  getWhatToQsl: vi.fn(() => new Promise(() => {})),
  getPotaActivator: vi.fn(() => new Promise(() => {})),
  getCustomAwards: vi.fn(() => new Promise(() => {})),
  getAwards: vi.fn(),
  getConfirmationDiagnostics: vi.fn(() => Promise.resolve(null)),
  uploadLotwReportByIds: vi.fn(),
  qrzPushQso: vi.fn(),
  clublogPushQso: vi.fn(),
  eqslPushQso: vi.fn(),
}))

beforeEach(() => vi.mocked(getAwards).mockReset())
afterEach(cleanup)

async function renderWith(aw: AwardSummary) {
  vi.mocked(getAwards).mockResolvedValue(aw)
  render(<AwardsView showGamification={false} />)
  await waitFor(() => expect(screen.queryByText(EN['awards.loading.title'])).toBeNull())
  await screen.findAllByText(/DXCC/i)
}

describe('the states LoTW confirmed differently from the log', () => {
  it('lists every such contact with both states', async () => {
    await renderWith(DIFFER)
    expect(screen.getByText('LoTW counts as another state (1)')).toBeTruthy()
    expect(screen.getByText('K7ABC · 1986-05-10 · 15m SSB')).toBeTruthy()
    expect(screen.getByText('Your log: NM · LoTW: AZ')).toBeTruthy()
  })

  it('shows no list for a station that sends none, or when nothing differs', async () => {
    await renderWith(BASE)
    expect(screen.queryByText(/LoTW counts as another state/)).toBeNull()
    // Control: the Awards view itself rendered.
    expect(screen.getAllByText(/DXCC/i).length).toBeGreaterThan(0)
    cleanup()
    await renderWith({ ...DIFFER, stateDisagreements: [] })
    expect(screen.queryByText(/LoTW counts as another state/)).toBeNull()
  })
})
