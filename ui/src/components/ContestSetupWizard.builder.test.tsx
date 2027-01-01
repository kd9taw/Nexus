// @vitest-environment jsdom
//
// ⭐ BUILD YOUR OWN CONTEST, in the contest setup: the builder's steps (a required box empty refuses
// Next and says which), Save installs it and comes back to the pick with it picked, Edit / Export… /
// Delete on the operator's own contests, Import… with the Replace-or-Keep-both choice, the FT8/FT4
// line saying what this build does, the RTTY Roundup question defaulting to No,
// and the typed values (an age) asked on the exchange step into `contestEntered`.
//
// The station's commands are mocked as the station answers them (src-tauri's
// `preview_custom_contest`, `save_custom_contest`, …); the rules themselves are Rust's and pinned
// there. These tests pin what the screen does with the answers.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ContestSetupHost, ContestSetupWizard } from './ContestSetupWizard'
import { __resetContestSetupAskForTests, askContestBuild } from './ContestSoon'
import { cleanCustomDef, ftLine } from './CustomContestBuilder'
import type { AppSnapshot, Settings } from '../types'
import type { CustomContest, CustomContestDef, CustomContestPreview, FdRulesetDto } from '../api'
import { enteredTyped, setCustomContests } from '../features/customContests'
import { contestName, contestClubRefusal, clubSyncRefusalText } from '../fdEvent'
import { chainOf, parseRules, winnerAt } from '../cssCascade'

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const mod: Record<string, unknown> = {}
  for (const name of Object.keys(actual)) {
    mod[name] = typeof actual[name] === 'function' ? api.get(name) : actual[name]
  }
  return mod
})

const NOW = Date.UTC(2026, 9, 21, 12) / 1000

/** A club sprint with an age in its exchange, as the station lists it. */
const SPRINT: CustomContestDef = {
  format: 'nexus-custom-contest',
  version: 1,
  id: 'custom_club_sprint',
  name: 'Club Sprint',
  short: 'Sprint',
  cabrillo_contest: 'CLUB-SPRINT',
  modes: ['CW'],
  window: { kind: 'weekend', month: 3, weekend: 'nth_full', n: 1, start_hour_utc: 14, duration_hours: 4 },
  exchange: [{ field: 'rst' }, { field: 'age' }],
  dupe: 'band',
  points: { CW: 1, PH: 1, DIG: 1 },
}
const listed = (def: CustomContestDef, exchangeLocked = false): CustomContest => ({
  def,
  enteredSlots: def.exchange.some((f) => f.field === 'age') ? ['AGE'] : [],
  sentSettings: [],
  exchangeLocked,
})

let station: Partial<Settings> = {}
/** The contests installed on the station. */
let installed: CustomContest[] = []

/** The station's preview of a definition: its refusal verbatim, else what it would send, a sample
 *  line, and the FT8/FT4 answer — the RTTY Roundup's messages for its shape when asked, standard
 *  messages otherwise. */
function previewOf(def: CustomContestDef): CustomContestPreview {
  const blank: Omit<CustomContestPreview, 'refusal'> = { youSend: '', startProblem: '', sampleQsoLine: '', ftShape: null, ftActivity: null, ftMessages: 'standard', ftCq: '', ftSends: '', ftRefusal: '', enteredSlots: [] }
  if (def.exchange.filter((f) => f.field === 'rst').length > 1) return { ...blank, refusal: 'the exchange carries rst twice' }
  const ft = def.modes.includes('FT8') || def.modes.includes('FT4')
  const shape = def.exchange.map((f) => f.field).join()
  const roundup = ft && (shape === 'rst,serial' || shape === 'rst,state_province')
  const asked = roundup && !!def.ft_roundup
  return {
    ...blank,
    refusal: '',
    youSend: def.exchange.map((f) => (f.field === 'rst' ? '599' : f.field === 'serial' ? '1' : '?')).join(' '),
    sampleQsoLine: `QSO:  7025 CW 2026-03-07 1400 K9ABC 599 1 W1AW 599 1`,
    ftShape: roundup ? 'rtty_roundup' : null,
    // The station sends the Roundup's messages once the operator says Yes to them.
    ftActivity: asked ? 'rtty_roundup' : null,
    ftMessages: asked ? 'rtty_roundup' : 'standard',
    ftCq: asked ? 'CQ RU K9ABC EN52' : '',
    ftSends: asked ? '579 0001' : '',
  }
}

/** The contest preview for the pick: a custom contest sends RST and the typed age. */
function fdPreview(patch: Partial<Settings>): FdRulesetDto {
  const s = { ...station, ...patch }
  const event = s.fdEvent || 'arrlfd'
  const base: FdRulesetDto = { event, rulesYear: 2026, bannedModes: [], spottingAllowed: true, clusterAllowed: true, enforcement: 'warn', role: '' }
  if (event === SPRINT.id) {
    const age = s.contestEntered?.[event]?.AGE ?? ''
    return {
      ...base,
      exchange: age ? ['599', age] : [],
      problem: age ? '' : 'Your AGE is empty — it is part of the exchange you transmit. Fill it in when you set up the contest.',
      sentSettings: [],
      enteredSlots: ['AGE'],
    }
  }
  return { ...base, exchange: [s.fdClass ?? '', s.fdSection ?? ''], problem: '', sentSettings: ['fd_class', 'fd_section'] }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW * 1000 })
  for (const spy of Object.values(api.spies)) {
    spy.mockReset()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  setCustomContests([])
  installed = []
  station = { mycall: 'K9ABC', fdActive: false, fdEvent: 'arrlfd', fdClass: '1D', fdSection: 'WI', contestEntered: {} }
  api.get('getSettings').mockImplementation(() => Promise.resolve(structuredClone(station)))
  api.get('setSettings').mockImplementation((s: Partial<Settings>) => {
    station = structuredClone(s)
    return Promise.resolve({ mode: 'fieldDay', fieldDay: { event: s.fdEvent, running: false } } as unknown as AppSnapshot)
  })
  api.get('getSnapshot').mockImplementation(() => Promise.resolve({ fieldDay: null, mode: 'chat', radio: { catOk: true } }))
  api.get('contestWindows').mockImplementation(() => Promise.resolve([]))
  api.get('previewFdRuleset').mockImplementation((patch: Partial<Settings>) => Promise.resolve(fdPreview(patch)))
  api.get('getFdRuleset').mockImplementation(() => Promise.resolve(fdPreview({})))
  api.get('listCustomContests').mockImplementation(() => Promise.resolve(structuredClone(installed)))
  api.get('previewCustomContest').mockImplementation((def: CustomContestDef) => Promise.resolve(previewOf(def)))
  api.get('saveCustomContest').mockImplementation((def: CustomContestDef) => {
    installed = [...installed.filter((c) => c.def.id !== def.id), listed(def)]
    return Promise.resolve()
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

async function open(props: Partial<Parameters<typeof ContestSetupWizard>[0]> = {}) {
  render(<ContestSetupWizard onClose={() => {}} {...props} />)
  await screen.findByRole('dialog', { name: 'Set up a contest' })
  return screen.findByRole('radiogroup', { name: 'Your contests' })
}
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const nextButton = () => button('Next') as HTMLButtonElement
const typeIn = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const saved = () => api.get('saveCustomContest').mock.calls.map((c) => c[0] as CustomContestDef)

/** Build your own…, the Basics filled in. */
async function startBuilding(modes: string[] = ['CW']) {
  await open()
  fireEvent.click(button('Build your own…'))
  await screen.findByRole('dialog', { name: 'Build your own contest' })
  typeIn('Contest name', 'Club Sprint')
  typeIn('Cabrillo contest name', 'club-sprint')
  for (const m of ['CW', 'SSB', 'FM', 'RTTY', 'PSK', 'FT8', 'FT4']) {
    const box = screen.getByRole('checkbox', { name: m }) as HTMLInputElement
    if (box.checked !== modes.includes(m)) fireEvent.click(box)
  }
}

describe('build your own contest', () => {
  it('⭐ a contest built step by step is saved, then picked in Your contests', async () => {
    await startBuilding()
    fireEvent.click(nextButton()) // → Exchange: RST and serial to start from
    expect(screen.getAllByRole('combobox', { name: /^Field \d$/ }).map((s) => (s as HTMLSelectElement).value)).toEqual(['rst', 'serial'])
    fireEvent.click(nextButton()) // → Rules
    fireEvent.click(screen.getByRole('radio', { name: 'Once per band and mode' }))
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '2' } })
    fireEvent.click(nextButton()) // → Check: the station's preview
    expect(await screen.findByText('You send: 599 1')).toBeTruthy()
    expect(screen.getByText(/^QSO: 7025 CW 2026-03-07/)).toBeTruthy()
    fireEvent.click(button('Save contest'))

    const group = await screen.findByRole('radiogroup', { name: 'Your contests' })
    const pick = within(group).getByRole('radio', { name: 'Club Sprint' })
    expect(pick.getAttribute('aria-checked')).toBe('true')
    expect(saved()).toEqual([
      {
        ...SPRINT,
        exchange: [{ field: 'rst' }, { field: 'serial' }],
        window: { kind: 'weekend', month: 1, weekend: 'nth_full', n: 1, start_hour_utc: 0, duration_hours: 24 },
        short: '',
        dupe: 'band_mode',
        points: { CW: 1, PH: 2, DIG: 1 },
      },
    ])
    // Its name is the operator's own wherever a contest is named.
    expect(contestName('custom_club_sprint')).toBe('Club Sprint')
  })

  it('⭐ a contest with a locator in the exchange can score one point per km (IARU Region 1 VHF rule)', async () => {
    await startBuilding()
    fireEvent.click(nextButton()) // → Exchange
    fireEvent.click(button('Add a field'))
    fireEvent.change(screen.getAllByRole('combobox', { name: /^Field \d$/ })[2], { target: { value: 'grid6' } })
    fireEvent.click(nextButton()) // → Rules
    const perKm = screen.getByRole('checkbox', { name: /one point per km/i }) as HTMLInputElement
    expect(perKm.disabled).toBe(false)
    expect(perKm.checked).toBe(false)
    fireEvent.click(perKm)
    // The mode-class points are not used while the distance scores.
    expect(screen.queryByLabelText('Phone')).toBeNull()
    fireEvent.click(nextButton()) // → Check
    await screen.findByText(/^You send:/)
    fireEvent.click(button('Save contest'))
    await screen.findByRole('radiogroup', { name: 'Your contests' })
    expect(saved()[0].points).toEqual({ CW: 1, PH: 1, DIG: 1, per_km: true })
  })

  it('without a locator in the exchange, scoring by distance is not offered', async () => {
    await startBuilding()
    fireEvent.click(nextButton()) // → Exchange: RST and serial
    fireEvent.click(nextButton()) // → Rules
    const perKm = screen.getByRole('checkbox', { name: /one point per km/i }) as HTMLInputElement
    expect(perKm.disabled).toBe(true)
    expect(screen.getByLabelText('Phone')).toBeTruthy()
  })

  it('a four-character grid is not enough to score by distance, and says why', async () => {
    await startBuilding()
    fireEvent.click(nextButton()) // → Exchange
    fireEvent.click(button('Add a field'))
    fireEvent.change(screen.getAllByRole('combobox', { name: /^Field \d$/ })[2], { target: { value: 'grid4' } })
    fireEvent.click(nextButton()) // → Rules
    const perKm = screen.getByRole('checkbox', { name: /one point per km/i }) as HTMLInputElement
    expect(perKm.disabled).toBe(true)
    expect(screen.getByText(/6 characters/)).toBeTruthy()
    expect(screen.getByLabelText('Phone')).toBeTruthy()
  })

  it('refuses Next with the reason while a required box is empty', async () => {
    await open()
    fireEvent.click(button('Build your own…'))
    await screen.findByRole('dialog', { name: 'Build your own contest' })
    expect(nextButton().disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toBe('Give the contest a name.')
    typeIn('Contest name', 'Club Sprint')
    expect(nextButton().disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toBe('Give the Cabrillo contest name: 1 to 32 capital letters, digits or -.')
    typeIn('Cabrillo contest name', 'CLUB SPRINT')
    expect(nextButton().disabled, 'a space is not in a Cabrillo name').toBe(true)
    typeIn('Cabrillo contest name', 'CLUB-SPRINT')
    fireEvent.click(screen.getByRole('checkbox', { name: 'CW' }))
    expect(screen.getByRole('alert').textContent).toBe('Tick at least one mode.')
    fireEvent.click(screen.getByRole('checkbox', { name: 'SSB' }))
    // A one-date contest needs its date.
    fireEvent.click(screen.getByRole('radio', { name: 'One date' }))
    expect(screen.getByRole('alert').textContent).toBe('Pick the date and the start time.')
    typeIn('Date (UTC)', '2026-12-05')
    typeIn('Start time (UTC)', '14:00')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(nextButton().disabled).toBe(false)
    // The exchange step refuses an empty exchange.
    fireEvent.click(nextButton())
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0])
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0])
    expect(nextButton().disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toBe('Add at least one field to the exchange.')
  })

  it('caps the exchange at five fields', async () => {
    await startBuilding()
    fireEvent.click(nextButton())
    const add = button('Add a field') as HTMLButtonElement
    fireEvent.click(add)
    fireEvent.click(add)
    fireEvent.click(add)
    expect(screen.getAllByRole('combobox', { name: /^Field \d$/ })).toHaveLength(5)
    expect(add.disabled).toBe(true)
    expect(screen.getByText('An exchange has at most 5 fields.')).toBeTruthy()
  })

  it("shows the station's refusal verbatim, and Save waits for a definition the station takes", async () => {
    await startBuilding()
    fireEvent.click(nextButton())
    fireEvent.change(screen.getAllByRole('combobox', { name: /^Field \d$/ })[1], { target: { value: 'rst' } })
    fireEvent.click(nextButton())
    fireEvent.click(nextButton())
    const refusal = await screen.findByText('the exchange carries rst twice')
    expect(refusal.closest('[data-refusal]')).toBeTruthy()
    expect((button('Save contest') as HTMLButtonElement).disabled).toBe(true)
  })

  it('⭐ asks whether to use RTTY Roundup messages on FT8 for RST + serial, No by default, and says FT8 sends standard messages', async () => {
    await startBuilding(['CW', 'FT8'])
    fireEvent.click(nextButton())
    const ask = screen.getByRole('radiogroup', { name: 'Use RTTY Roundup messages on FT8 (CQ RU)?' })
    expect((within(ask).getByRole('radio', { name: 'No: standard messages' }) as HTMLInputElement).checked).toBe(true)
    expect((within(ask).getByRole('radio', { name: 'Yes: RTTY Roundup messages' }) as HTMLInputElement).checked).toBe(false)
    // What this build sends: standard messages, which carry the RST as the report and not the serial.
    await waitFor(() =>
      expect(document.querySelector('[data-ft-line]')?.textContent).toBe(
        'FT8/FT4: Nexus sends standard messages (grid and signal report). Your RST goes as the signal report in dB (such as -12), and the log keeps the report each way as it went on the air, as WSJT-X logs it. The rest of your exchange is not sent.',
      ),
    )
    // Said Yes: this build sends the Roundup's messages, and the line says which, with its limits.
    fireEvent.click(within(ask).getByRole('radio', { name: 'Yes: RTTY Roundup messages' }))
    await waitFor(() =>
      expect(document.querySelector('[data-ft-line]')?.textContent).toBe(
        "FT8/FT4: this exchange is WSJT-X's ARRL RTTY Roundup message. Nexus calls CQ RU K9ABC EN52 and sends 579 0001. Stations you work need the same contest messages: in WSJT-X, Settings ▸ Advanced ▸ Special operating activity ▸ ARRL RTTY Roundup. That message carries serials 1 to 7999 and a US state, Canadian province or DC; Nexus refuses anything else (DX included) rather than send it wrong.",
      ),
    )
    fireEvent.click(within(ask).getByRole('radio', { name: 'No: standard messages' }))
    fireEvent.click(nextButton())
    fireEvent.click(nextButton())
    await screen.findByText('You send: 599 1')
    fireEvent.click(button('Save contest'))
    await screen.findByRole('radiogroup', { name: 'Your contests' })
    expect('ft_roundup' in saved()[0], 'No is not written').toBe(false)
  })

  it('a contest with no FT8 or FT4 asks nothing about FT8', async () => {
    await startBuilding(['CW'])
    fireEvent.click(nextButton())
    expect(screen.queryByRole('radiogroup', { name: /RTTY Roundup/ })).toBeNull()
    expect(document.querySelector('[data-ft-line]')).toBeNull()
  })
})

describe('your contests: edit, export, delete, import', () => {
  beforeEach(() => {
    installed = [listed(SPRINT)]
  })

  it('Edit opens the builder on it, and keeps its id', async () => {
    const group = await open()
    await within(group).findByRole('radio', { name: 'Club Sprint' })
    fireEvent.click(within(group).getByRole('button', { name: 'Edit…' }))
    await screen.findByRole('dialog', { name: 'Edit Club Sprint' })
    expect((screen.getByLabelText('Contest name') as HTMLInputElement).value).toBe('Club Sprint')
    typeIn('Contest name', 'Club Sprint Spring')
    fireEvent.click(nextButton())
    fireEvent.click(nextButton())
    fireEvent.click(nextButton())
    await screen.findByText(/^You send:/)
    fireEvent.click(button('Save contest'))
    await screen.findByRole('radiogroup', { name: 'Your contests' })
    expect(saved()[0]).toMatchObject({ id: 'custom_club_sprint', name: 'Club Sprint Spring' })
  })

  it('a contest with logged contacts keeps its exchange: the boxes are locked, and Save as a new one is offered', async () => {
    installed = [listed(SPRINT, true)]
    const group = await open()
    await within(group).findByRole('radio', { name: 'Club Sprint' })
    fireEvent.click(within(group).getByRole('button', { name: 'Edit…' }))
    await screen.findByRole('dialog', { name: 'Edit Club Sprint' })
    expect((screen.getByLabelText('Cabrillo contest name') as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(button('Save as a new contest instead'))
    expect((screen.getByLabelText('Cabrillo contest name') as HTMLInputElement).disabled).toBe(false)
    // No longer an edit: the dialog says so.
    expect(screen.getByRole('dialog', { name: 'Build your own contest' })).toBeTruthy()
    typeIn('Cabrillo contest name', 'CLUB-SPRINT-2')
    fireEvent.click(nextButton())
    fireEvent.click(nextButton())
    fireEvent.click(nextButton())
    await screen.findByText(/^You send:/)
    fireEvent.click(button('Save contest'))
    await screen.findByRole('radiogroup', { name: 'Your contests' })
    // A new id beside the old one, which keeps its logged contacts.
    expect(saved()[0]).toMatchObject({ id: 'custom_club_sprint_2', cabrillo_contest: 'CLUB-SPRINT-2' })
  })

  it('⭐ Export saves the definition text where the operator picks, and it holds no typed value', async () => {
    station = { ...station, contestEntered: { custom_club_sprint: { AGE: '42' } } }
    const text = JSON.stringify(SPRINT, null, 2)
    api.get('exportCustomContest').mockImplementation(() => Promise.resolve(text))
    api.get('saveTextAs').mockImplementation(() => Promise.resolve('/home/op/Downloads/club_sprint.nexus-contest.json'))
    const group = await open()
    await within(group).findByRole('radio', { name: 'Club Sprint' })
    fireEvent.click(within(group).getByRole('button', { name: 'Export…' }))
    await screen.findByText('Saved Club Sprint to /home/op/Downloads/club_sprint.nexus-contest.json')
    expect(api.get('exportCustomContest')).toHaveBeenCalledWith('custom_club_sprint')
    const [name, written] = api.get('saveTextAs').mock.calls[0] as [string, string]
    expect(name).toBe('club_sprint.nexus-contest.json')
    expect(written).toBe(text)
    expect(written).not.toMatch(/42|contestEntered|contest_entered/)
  })

  it('Delete asks first, and says why the station refused it', async () => {
    api.get('deleteCustomContest').mockImplementation(() =>
      Promise.reject('Club Sprint is the picked contest. Pick another contest before deleting it.'),
    )
    const group = await open()
    await within(group).findByRole('radio', { name: 'Club Sprint' })
    fireEvent.click(within(group).getByRole('button', { name: 'Delete' }))
    expect(api.get('deleteCustomContest')).not.toHaveBeenCalled()
    expect(screen.getByText('Delete Club Sprint? Contacts already logged in it stay on this computer.')).toBeTruthy()
    fireEvent.click(button('Delete it'))
    expect(
      (await screen.findByText(/^Club Sprint was not deleted:/)).textContent,
    ).toBe('Club Sprint was not deleted: Club Sprint is the picked contest. Pick another contest before deleting it.')
    // Kept: it is still listed.
    expect(within(group).getByRole('radio', { name: 'Club Sprint' })).toBeTruthy()
  })

  it('⭐ an import of a contest already here asks: Replace it or Keep both', async () => {
    api.get('importCustomContest').mockImplementation((_text: string, how: string) => {
      if (how === 'ask') return Promise.reject('collision:Club Sprint')
      const def = { ...SPRINT, id: 'custom_club_sprint_2', cabrillo_contest: 'CLUB-SPRINT-2' }
      installed = [...installed, listed(def)]
      return Promise.resolve(def)
    })
    const group = await open()
    await within(group).findByRole('radio', { name: 'Club Sprint' })
    const file = new File([JSON.stringify(SPRINT)], 'club_sprint.json', { type: 'application/json' })
    fireEvent.change(document.querySelector('[data-import-file]')!, { target: { files: [file] } })
    const ask = await screen.findByText('You already have this contest: Club Sprint. Replace it with the file, or keep both?')
    const choice = ask.closest('[data-collision]') as HTMLElement
    expect(within(choice).getByRole('button', { name: 'Replace it' })).toBeTruthy()
    fireEvent.click(within(choice).getByRole('button', { name: 'Keep both' }))
    await screen.findByText('Imported Club Sprint, and picked it.')
    expect(api.get('importCustomContest').mock.calls.map((c) => c[1])).toEqual(['ask', 'keep_both'])
    expect(api.get('importCustomContest').mock.calls[1][0]).toBe(JSON.stringify(SPRINT))
    const picks = within(group).getAllByRole('radio', { name: 'Club Sprint' })
    expect(picks).toHaveLength(2)
    expect(picks[1].getAttribute('aria-checked')).toBe('true')
  })

  it('⭐ the exchange step asks for the typed age, and the age reaches the preview and the save', async () => {
    const group = await open()
    fireEvent.click(await within(group).findByRole('radio', { name: 'Club Sprint' }))
    await waitFor(() => expect(nextButton().disabled).toBe(false))
    fireEvent.click(nextButton())
    // Blank: the station's own blocker holds Next.
    await screen.findByText(/^Your AGE is empty/)
    fireEvent.change(screen.getByLabelText('Your age'), { target: { value: '42' } })
    await screen.findByText('You send: 599 42')
    const asked = api.get('previewFdRuleset').mock.calls.map((c) => c[0] as Partial<Settings>)
    expect(asked[asked.length - 1].contestEntered).toEqual({ custom_club_sprint: { AGE: '42' } })
    await waitFor(() => expect(nextButton().disabled).toBe(false))
    fireEvent.click(nextButton())
    fireEvent.click(nextButton())
    fireEvent.click(nextButton())
    fireEvent.click(await screen.findByRole('button', { name: 'Start Club Sprint' }))
    await screen.findByText('Club Sprint is on · S&P')
    expect(station.contestEntered).toEqual({ custom_club_sprint: { AGE: '42' } })
    expect(station.fdEvent).toBe('custom_club_sprint')
  })
})

describe('what the contest file holds that this version cannot use', () => {
  it('is named with why, and Delete asks first, then removes it', async () => {
    let left = [{ id: 'custom_future', name: 'Future Sprint', why: 'custom contest file version 2 (this build reads version 1)' }]
    api.get('listUnusableCustomContests').mockImplementation(() => Promise.resolve(structuredClone(left)))
    api.get('deleteCustomContest').mockImplementation(() => {
      left = []
      return Promise.resolve()
    })
    await open()
    const row = (await screen.findByText(/^Future Sprint can't be used by this version of Nexus/)).closest('[data-unusable]') as HTMLElement
    expect(row.textContent).toContain('custom contest file version 2 (this build reads version 1)')
    fireEvent.click(within(row).getByRole('button', { name: 'Delete' }))
    expect(api.get('deleteCustomContest')).not.toHaveBeenCalled()
    fireEvent.click(within(row).getByRole('button', { name: 'Delete it' }))
    await screen.findByText('Deleted Future Sprint.')
    expect(api.get('deleteCustomContest')).toHaveBeenCalledWith('custom_future')
    await waitFor(() => expect(document.querySelector('[data-unusable]')).toBeNull())
  })
})

describe('typed values keep what the station sends', () => {
  it('an age is digits, a name one word of capitals, digits and /', () => {
    const box = document.createElement('input')
    box.value = 'al ex-2/p!'
    expect(enteredTyped('NAME', box)).toBe('ALEX2/P')
    box.value = '4a2'
    expect(enteredTyped('AGE', box)).toBe('42')
    // Upper-casing can lengthen a word (ß → SS): the box still holds no more than the station sends.
    box.value = 'straße'.repeat(2)
    expect(enteredTyped('NAME', box)).toBe('STRASSESTRAS')
    box.value = '1234'
    expect(enteredTyped('AGE', box)).toBe('12')
  })
})

describe('the operator\'s own contests elsewhere', () => {
  it('club sync names its own reason for a contest the operator built', () => {
    expect(contestClubRefusal('custom_club_sprint')).toBe('custom')
    expect(clubSyncRefusalText('custom', 'Club Sprint')).toMatch(/^Club sync does not run Club Sprint: it is a contest you built/)
  })
})

describe('layout: the step buttons stay reachable', () => {
  it('⭐ the setup\'s buttons are pinned to the bottom of its scrolling box, on an opaque ground', async () => {
    await open()
    const read = (name: string) => readFileSync(resolve(process.cwd(), 'src', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const rules = parseRules(read('styles.css'))
    const actions = document.querySelector('.contest-setup .wizard-actions')!
    const chain = chainOf(actions)
    expect(winnerAt(rules, 'dark', chain, 'position')?.value).toBe('sticky')
    expect(winnerAt(rules, 'dark', chain, 'bottom')?.value).toBe('0')
    expect(winnerAt(rules, 'dark', chain, 'background', 'background-color')?.value).toBe('var(--panel)')
    // …inside the dialog box, which is the one that scrolls.
    const box = chainOf(document.querySelector('.ui-dialog.contest-setup')!)
    expect(winnerAt(rules, 'dark', box, 'overflow-y')?.value).toBe('auto')
    // A focused control stops above the pinned buttons, not under them (the probe measures 5em).
    expect(winnerAt(rules, 'dark', box, 'scroll-padding-bottom', 'scroll-padding')?.value).toBe('5em')
  })
})

describe('the FT8/FT4 line', () => {
  const p = (patch: Partial<CustomContestPreview>): CustomContestPreview => ({
    refusal: '',
    youSend: '',
    startProblem: '',
    sampleQsoLine: '',
    ftShape: null,
    ftActivity: null,
    ftMessages: 'standard',
    ftCq: '',
    ftSends: '',
    ftRefusal: '',
    enteredSlots: [],
    ...patch,
  })

  it('names the WSJT-X activity this build sends, with the CQ and exchange the station rendered', () => {
    expect(ftLine(p({ ftShape: 'field_day', ftActivity: 'field_day', ftMessages: 'field_day', ftCq: 'CQ FD K9ABC EN52', ftSends: '1D WI' }))).toBe(
      "FT8/FT4: this exchange is WSJT-X's ARRL Field Day message. Nexus calls CQ FD K9ABC EN52 and sends 1D WI. Stations you work need the same contest messages: in WSJT-X, Settings ▸ Advanced ▸ Special operating activity ▸ ARRL Field Day.",
    )
    expect(ftLine(p({ ftShape: 'na_vhf', ftActivity: 'na_vhf', ftMessages: 'na_vhf', ftCq: 'CQ TEST K9ABC EN52', ftSends: 'EN52' }))).toMatch(
      /^FT8\/FT4: this exchange is WSJT-X's NA VHF message\. Nexus calls CQ TEST K9ABC EN52 and sends EN52\./,
    )
  })

  it('names EU VHF with its locator and its serial clamp', () => {
    expect(ftLine(p({ ftShape: 'eu_vhf', ftActivity: 'eu_vhf', ftMessages: 'eu_vhf', ftCq: 'CQ TEST K9ABC EN52', ftSends: '570001 EN52AB' }))).toBe(
      "FT8/FT4: this exchange is WSJT-X's EU VHF message. Nexus calls CQ TEST K9ABC EN52 and sends 570001 EN52AB. Stations you work need the same contest messages: in WSJT-X, Settings ▸ Advanced ▸ Special operating activity ▸ EU VHF. That message carries your six-character locator, and sends a serial above 2047 as 2047, as WSJT-X does.",
    )
  })

  it('says standard messages where the station sends them', () => {
    expect(ftLine(p({}))).toMatch(/^FT8\/FT4: no WSJT-X contest message carries this exchange/)
    expect(ftLine(p({ ftShape: 'eu_vhf', ftActivity: 'eu_vhf' }))).toMatch(/matches WSJT-X's EU VHF message, which this version of Nexus does not send yet/)
  })

  // The standard messages carry a signal report and a four-character grid, so an exchange made of
  // those is sent and logged; the line must never say it is not.
  const RST = 'Your RST goes as the signal report in dB (such as -12), and the log keeps the report each way as it went on the air, as WSJT-X logs it.'
  const GRID = 'Your grid goes as its four characters, and the log keeps the grid each way.'
  it('says the standard messages carry an RST and a four-character grid', () => {
    expect(ftLine(p({}), ['rst', 'grid4'])).toBe(
      `FT8/FT4: no WSJT-X contest message carries this exchange. Nexus sends standard messages (grid and signal report). ${RST} ${GRID}`,
    )
    expect(ftLine(p({}), ['rst'])).toBe(`FT8/FT4: no WSJT-X contest message carries this exchange. Nexus sends standard messages (grid and signal report). ${RST}`)
    expect(ftLine(p({}), ['grid4'])).toBe(`FT8/FT4: no WSJT-X contest message carries this exchange. Nexus sends standard messages (grid and signal report). ${GRID}`)
    for (const fields of [['rst', 'grid4'], ['rst'], ['grid4']]) expect(ftLine(p({}), fields)).not.toMatch(/not sent/)
  })

  it('says which part of the exchange the standard messages leave out', () => {
    // RST + serial with the Roundup messages declined: the report goes, the serial does not.
    expect(ftLine(p({ ftShape: 'rtty_roundup' }), ['rst', 'serial'])).toBe(
      `FT8/FT4: Nexus sends standard messages (grid and signal report). ${RST} The rest of your exchange is not sent.`,
    )
    expect(ftLine(p({}), ['serial', 'name'])).toBe(
      'FT8/FT4: no WSJT-X contest message carries this exchange. Nexus sends standard messages (grid and signal report). Your exchange is not sent.',
    )
    expect(ftLine(p({}), ['grid6'])).toMatch(/Your locator goes as its first four characters only: a standard message has no room for six\.$/)
    expect(ftLine(p({ ftShape: 'eu_vhf', ftActivity: 'eu_vhf' }), ['rst', 'serial', 'grid6'])).toBe(
      "FT8/FT4: this exchange matches WSJT-X's EU VHF message, which this version of Nexus does not send yet. It sends standard messages (grid and signal report). " +
        `${RST} Your locator goes as its first four characters only: a standard message has no room for six. The rest of your exchange is not sent.`,
    )
  })
})

describe('the RTTY Roundup answer', () => {
  it('is kept for either Roundup shape with FT8 or FT4, and dropped anywhere else', () => {
    const base: CustomContestDef = {
      format: 'nexus-custom-contest',
      version: 1,
      id: '',
      name: 'Club RU',
      cabrillo_contest: 'CLUB-RU',
      modes: ['FT8'],
      window: { kind: 'weekend', month: 1, weekend: 'nth_full', n: 1, start_hour_utc: 0, duration_hours: 24 },
      exchange: [{ field: 'rst' }, { field: 'state_province' }],
      ft_roundup: true,
      dupe: 'band',
    }
    expect(cleanCustomDef(base, 'custom_club_ru').ft_roundup).toBe(true)
    expect(cleanCustomDef({ ...base, exchange: [{ field: 'rst' }, { field: 'serial' }] }, 'custom_club_ru').ft_roundup).toBe(true)
    expect('ft_roundup' in cleanCustomDef({ ...base, modes: ['CW'] }, 'custom_club_ru')).toBe(false)
    expect('ft_roundup' in cleanCustomDef({ ...base, exchange: [{ field: 'rst' }, { field: 'cq_zone' }] }, 'custom_club_ru')).toBe(false)
  })

  it("adds the station's own refusal of the exchange, verbatim", () => {
    const why = 'Your QTH "DX" cannot go in WSJT-X\'s RTTY Roundup message on FT8/FT4.'
    const line = ftLine({
      refusal: '',
      youSend: '',
      startProblem: '',
      sampleQsoLine: '',
      ftShape: 'rtty_roundup',
      ftActivity: 'rtty_roundup',
      ftMessages: 'rtty_roundup',
      ftCq: 'CQ RU K9ABC EN52',
      ftSends: '579 DX',
      ftRefusal: why,
      enteredSlots: [],
    })
    expect(line.endsWith(why)).toBe(true)
  })
})

/** The local echo a box points at with aria-describedby ('' while it shows nothing). */
const echoOf = (box: HTMLElement) => document.getElementById(box.getAttribute('aria-describedby') ?? '')?.textContent ?? null

describe('the contest window echoes its UTC start on the local clock', () => {
  it('the weekend start hour and the one-date start time each describe themselves', async () => {
    await startBuilding()
    const hour = screen.getByLabelText('Starts (hours after 0000Z Saturday)')
    expect(echoOf(hour)).toMatch(/^= \d\d:\d\d local/)
    fireEvent.click(screen.getByRole('radio', { name: 'One date' }))
    const time = screen.getByLabelText('Start time (UTC)')
    expect(echoOf(time), 'no date yet shows an echo').toBe('')
    typeIn('Date (UTC)', '2027-03-06')
    typeIn('Start time (UTC)', '14:00')
    expect(echoOf(screen.getByLabelText('Start time (UTC)'))).toMatch(/^= \d\d:\d\d local/)
  })
})

describe('the builder asked for from the Calendar screen', () => {
  afterEach(__resetContestSetupAskForTests)
  it('opens on the contest it was given, saves nothing by itself, and closing it ends the ask', async () => {
    render(<ContestSetupHost />)
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => askContestBuild({ ...SPRINT, id: '', name: 'The DX Contest', exchange: [], window: { kind: 'once', start_utc: '2027-02-20T00:00Z', duration_hours: 48 } }))
    await screen.findByRole('dialog', { name: 'Build your own contest' })
    expect((screen.getByLabelText('Contest name') as HTMLInputElement).value).toBe('The DX Contest')
    expect((screen.getByLabelText('Date (UTC)') as HTMLInputElement).value).toBe('2027-02-20')
    expect(saved()).toEqual([])
    expect(api.get('setSettings')).not.toHaveBeenCalled()
    fireEvent.click(button('Cancel'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
