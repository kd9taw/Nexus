// @vitest-environment jsdom
//
// SETTINGS ▸ CONTESTING — the contest picker and the role/category block (spec §9).
//
// Three things this owes an operator, and each has been wrong in a shipped build:
//
//  1. ONE contest picker, FIRST on the tab. The contest decides the exchange, the dupe
//     rule, the multiplier universe and the Cabrillo headers, so Contest mode is the
//     setup for whichever contest is picked — not the place the contest is chosen.
//  2. The ROLE is READ-ONLY. A role is derived from where the operator is; one that
//     could be typed independently of the location would let the two disagree.
//  3. `CATEGORY-OPERATOR` is a DECLARATION the operator makes. It shipped as the string
//     literal `MULTI-OP`, so every solo Field Day entry Nexus exported claimed more
//     than one operator was at the station.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import { t } from '../i18n'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Mock EVERY export of `../api`, derived from the real module rather than a hand-kept list.
//
// The list was the problem: a verb missing from it made the panel THROW ON MOUNT ("No export is
// defined on the mock"), which presents as a behaviour regression in whichever test happened to
// run -- not as the out-of-date mock it actually is. Reading the real module's export names makes
// that failure impossible by construction.
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const mod: Record<string, unknown> = {}
  for (const name of Object.keys(actual)) {
    mod[name] = typeof actual[name] === 'function' ? api.get(name) : actual[name]
  }
  return mod
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()),
}))

const features: FeaturesApi = {
  enabled: () => true,
  setEnabled: vi.fn(),
  all: () => [],
  profile: 'full',
  setProfile: vi.fn(),
} as unknown as FeaturesApi

function renderPanel(fieldDay: unknown = null) {
  return render(
    <SettingsPanel
      fieldDay={fieldDay as never}
      activeRadioId={0}
      scale={1 as never}
      scaleMode={'auto' as never}
      scaleCap={1 as never}
      onScaleModeChange={() => {}}
      onScaleCapChange={() => {}}
      density={'comfortable' as never}
      onDensityChange={() => {}}
      onResetLayout={() => {}}
      features={features}
    />,
  )
}

beforeEach(() => {
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  api.get('getRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getAllRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getSerialPortsDetailed').mockImplementation(() => Promise.resolve([]))
  api.get('getBandPlan').mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve([]))
  api.get('getConnectionLog').mockImplementation(() => Promise.resolve([]))
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('0.21.3'))
  api.get('getSettings').mockImplementation(() =>
    Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52' } as never),
  )
})
afterEach(cleanup)

const openContesting = async () =>
  fireEvent.click(await screen.findByRole('tab', { name: 'Contesting' }))

/** The fieldset a control sits in, by its <legend>. */
const sectionOf = (el: HTMLElement) =>
  el.closest('fieldset')?.querySelector('legend')?.textContent ?? null

/** The chip group a labelled control owns. The section's <legend> can carry the same
 *  word as the control's own label, so match on the LABEL element specifically. */
const groupFor = async (label: string) =>
  (await screen.findByText(label, { selector: '.settings-label' })).closest('.settings-field')!

const chip = async (label: string, text: string) =>
  [...(await groupFor(label)).querySelectorAll('button')].find(
    (b) => b.textContent === text,
  ) as HTMLButtonElement


describe('the contest picker', () => {
  it('is the first section on the tab, and holds the Contest mode switch that starts the pick', async () => {
    renderPanel()
    await openContesting()
    const legends = [...document.querySelectorAll('fieldset.settings-section legend')].map(
      (n) => n.textContent,
    )
    expect(legends[0]).toBe('Contest')
    expect(sectionOf(await screen.findByRole('button', { name: 'Start contest…' }))).toBe('Contest')
    expect(legends).not.toContain('Field Day Setup')
    expect(legends).not.toContain('Contest mode')
  })

  it('offers the shipped contests and picks the one the settings name', async () => {
    api.get('getSettings').mockImplementation(() =>
      Promise.resolve({ ...defaultSettings, fdEvent: 'wfd' } as never),
    )
    renderPanel()
    await openContesting()
    const group = await groupFor('Contest')
    // ⭐ NINETEEN contests: the two Field Day events, the four state QSO parties batch 8
    // shipped as rulesets and nobody could select, Sweepstakes' TWO weekends, ARRL VHF's
    // THREE runnings, CQ WW's and CQ WPX's two each — ARRL and CQ both run the CW and
    // Phone runnings as separate contests on separate weekends, with separate scores and
    // separate Cabrillo tokens, and ARRL VHF's three differ in their point table as well
    // as their weekend — and CQ WW RTTY, a different sponsor's contest with its own
    // exchange, and the Illinois QSO Party, whose ruleset landed with the county
    // type-ahead, and the New York QSO Party after it, and the ARRL RTTY Roundup. The names are
    // the sponsors' own, and
    // the order is the picker's.
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'ARRL Field Day',
      'Winter Field Day',
      'ARRL November Sweepstakes (CW)',
      'ARRL November Sweepstakes (Phone)',
      'ARRL January VHF Contest',
      'ARRL June VHF Contest',
      'ARRL September VHF Contest',
      'ARRL RTTY Roundup',
      'ARRL 10-Meter Contest',
      'CQ World-Wide DX Contest (CW)',
      'CQ World-Wide DX Contest (SSB)',
      'CQ World-Wide RTTY DX Contest',
      'CQ World-Wide WPX Contest (CW)',
      'CQ World-Wide WPX Contest (SSB)',
      'WAE DX Contest (CW)',
      'WAE DX Contest (SSB)',
      'WAE DX Contest (RTTY)',
      'California QSO Party',
      'Illinois QSO Party',
      'New York QSO Party',
      'Ohio QSO Party',
      'Tennessee QSO Party',
      'Texas QSO Party',
    ])
    expect((await chip('Contest', 'Winter Field Day')).getAttribute('aria-pressed')).toBe('true')
  })

  it('picks a QSO party, and Field Day\'s class, section and power multiplier go, which it does not use', async () => {
    api.get('getSettings').mockImplementation(() =>
      Promise.resolve({ ...defaultSettings, fdEvent: 'tnqp' } as never),
    )
    renderPanel()
    await openContesting()
    expect((await chip('Contest', 'Tennessee QSO Party')).getAttribute('aria-pressed')).toBe(
      'true',
    )
    // CLASS and SECTION are Field Day's own exchange. A Tennessee QSO Party operator
    // sends a county, from Station data — prompting for a Field Day class here would be
    // asking for a value nothing transmits.
    expect(screen.queryByText('FD Class', { selector: '.settings-label' })).toBeNull()
    // The ARRL/RAC section input, found by ITS OWN datalist rather than by a caption —
    // Station data's state box is exactly the control a QSO party operator does fill in.
    expect(document.querySelector('#fd-section-list')).toBeNull()
    // The power multiplier is ARRL Field Day's alone: no other contest's score reads it.
    expect(screen.queryByRole('group', { name: 'Field Day power multiplier' })).toBeNull()
    // POSITIVE CONTROL: the same panel on a Field Day event still shows both.
    cleanup()
    api.get('getSettings').mockImplementation(() =>
      Promise.resolve({ ...defaultSettings, fdEvent: 'arrlfd' } as never),
    )
    renderPanel()
    await openContesting()
    expect(await screen.findByText('FD Class', { selector: '.settings-label' })).not.toBeNull()
    expect(document.querySelector('#fd-section-list')).not.toBeNull()
    expect(screen.getByRole('group', { name: 'Field Day power multiplier' })).not.toBeNull()
  })

  it('Winter Field Day scores by its objectives, so it has the class and section and no power multiplier', async () => {
    api.get('getSettings').mockImplementation(() =>
      Promise.resolve({ ...defaultSettings, fdEvent: 'wfd' } as never),
    )
    renderPanel()
    await openContesting()
    expect(
      await screen.findByText(t('settings.fieldDay.category.label'), { selector: '.settings-label' }),
    ).not.toBeNull()
    expect(screen.queryByRole('group', { name: 'Field Day power multiplier' })).toBeNull()
  })

  it('lives in ONE place — the picker is not also inside Field Day', async () => {
    renderPanel()
    await openContesting()
    // Two controls writing one setting is how they come to disagree. The contest chips
    // exist exactly once on the tab.
    const chips = [...document.querySelectorAll('button.theme-chip')].filter(
      (b) => b.textContent === 'ARRL Field Day',
    )
    expect(chips).toHaveLength(1)
    expect(sectionOf(chips[0] as HTMLElement)).toBe('Contest')
  })
})

// A pick saved while a contest runs switches it at once, as turning Contest mode off and on
// does: the running contest ends and the new one starts in S&P, each keeping its own contacts.
// The place the pick is made says so, naming the contest running.
describe('beside the picker while Contest mode is running a contest', () => {
  const RUNNING = (contest: string) =>
    `Contest mode is on for ${contest}. Saving a different pick ends it and starts the new one at once, without calling CQ. Each contest keeps its own contacts.`

  it('says a saved pick switches at once, naming the contest running', async () => {
    renderPanel({ event: 'ilqp', role: 'in_state' })
    await openContesting()
    const line = await screen.findByText(RUNNING('Illinois QSO Party'))
    expect(line.closest('.settings-field')).toBe(await groupFor('Contest'))
  })

  it('a session with no contest id is ARRL Field Day', async () => {
    renderPanel({ event: '', role: '' })
    await openContesting()
    expect(await screen.findByText(RUNNING('ARRL Field Day'))).not.toBeNull()
  })

  it('CONTROL: with no contest running, a pick starts with the next session, and it says nothing', async () => {
    renderPanel()
    await openContesting()
    expect((await groupFor('Contest')).textContent).toContain('Which contest you are entering.')
    expect(screen.queryByText(/Saving a different pick/)).toBeNull()
  })
})

describe('the role / category block', () => {
  it('says there is no role to choose when the contest is symmetric', async () => {
    renderPanel({ role: '' })
    await openContesting()
    expect(
      await screen.findByText(/This contest works the same way for everyone/),
    ).not.toBeNull()
  })

  it('names the live role in words, read-only, when the session has one', async () => {
    renderPanel({ role: 'in_state' })
    await openContesting()
    expect(
      await screen.findByText(
        'Your station is in-state. Your location decides this, so moving across the line changes it.',
      ),
    ).not.toBeNull()
    // Never the rules data's id: it read "Running as in_state".
    expect((await groupFor('Your role')).textContent).not.toContain('in_state')
    // READ-ONLY: nothing in the role field is a control.
    expect((await groupFor('Your role')).querySelector('button, input, select')).toBeNull()
  })

  it.each([
    ['out_of_state', 'out-of-state'],
    ['w_ve', 'W/VE'],
    ['dx', 'DX'],
  ])('names the %s role as %s', async (role, words) => {
    renderPanel({ role })
    await openContesting()
    expect(
      await screen.findByText(
        `Your station is ${words}. Your location decides this, so moving across the line changes it.`,
      ),
    ).not.toBeNull()
  })

  it('names the role the saved settings would start in, in words, before the contest runs', async () => {
    api.get('getFdRuleset').mockImplementation(() =>
      Promise.resolve({
        event: 'cqww_rtty',
        rulesYear: 2026,
        bannedModes: [],
        spottingAllowed: true,
        clusterAllowed: true,
        enforcement: 'warn',
        role: 'w_ve',
        exchange: ['599', '4', 'IL'],
        problem: '',
      } as never),
    )
    renderPanel()
    await openContesting()
    expect(
      await screen.findByText(
        'Your station is W/VE. Your location decides this, so moving across the line changes it.',
      ),
    ).not.toBeNull()
  })

  it('shows the W/VE warning the saved settings would start the contest with', async () => {
    api.get('getFdRuleset').mockImplementation(() =>
      Promise.resolve({
        event: 'cqww_rtty',
        rulesYear: 2026,
        bannedModes: [],
        spottingAllowed: true,
        clusterAllowed: true,
        enforcement: 'warn',
        role: 'dx',
        exchange: ['599', '4'],
        problem: '',
        locationWarning: { typed: '', hints: [] },
      } as never),
    )
    renderPanel()
    await openContesting()
    const w = await screen.findByText(/^Your call is in the US or Canada/)
    expect(sectionOf(w)).toBe('Contest')
    // …and the LIVE session's warning once the contest is running.
    cleanup()
    api.get('getFdRuleset').mockImplementation(() => Promise.resolve(null))
    renderPanel({ role: 'dx', locationWarning: { typed: 'NL', hints: ['NF', 'LB'] } })
    await openContesting()
    expect(await screen.findByText(/^NL is not a state or province this contest lists.*Did you mean NF \/ LB\?$/)).not.toBeNull()
  })

  it('declares SINGLE-OP by default and writes the token the operator picks', async () => {
    renderPanel()
    await openContesting()
    expect((await chip('Entry category', 'SINGLE-OP')).getAttribute('aria-pressed')).toBe('true')
    expect((await chip('Entry category', 'MULTI-OP')).getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(await chip('Entry category', 'MULTI-OP'))
    expect((await chip('Entry category', 'MULTI-OP')).getAttribute('aria-pressed')).toBe('true')
    // CHECKLOG is the third — a log sent to help the sponsor check others.
    expect(await chip('Entry category', 'CHECKLOG')).not.toBeUndefined()
  })

  // A club event needs ports through a firewall that is on, so the ports are named where the
  // event is switched on, on every platform (Windows' button is SettingsPanel.clubfirewall).
  it('names the club event\'s firewall ports beside Host a club event', async () => {
    renderPanel()
    await openContesting()
    expect(
      await screen.findByText(
        'A club event uses TCP 42073 (the Host port), UDP 42074 (Find club events) and TCP 7373 (the club TV scoreboard). A firewall that is on must let Nexus in on them.',
      ),
    ).toBeTruthy()
  })

  // While a contest that allows spotting only over amateur RF runs (Winter Field Day 2027), no PSK
  // Reporter report goes out whatever the switch says, so Settings says so beside the switch.
  it('says beside PSK Reporter that a contest allowing spots only over RF pauses the reports', async () => {
    const note = /While Winter Field Day runs, its rules allow spots only over amateur RF/
    const wfd = { event: 'wfd', rulesYear: 2027, bannedModes: [], spottingAllowed: true, clusterAllowed: true, enforcement: 'warn', role: '', exchange: [], problem: '' }
    const show = async (fdActive: boolean, spotsRfOnly: boolean) => {
      api.get('getSettings').mockImplementation(() =>
        Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', fdEvent: 'wfd', fdActive } as never),
      )
      api.get('getFdRuleset').mockImplementation(() => Promise.resolve({ ...wfd, ...(spotsRfOnly ? { spotsRfOnly } : {}) } as never))
      renderPanel()
      fireEvent.click(await screen.findByRole('tab', { name: 'Services' }))
      await screen.findByText('PSK Reporter')
      // The ruleset arrives on its own fetch; let it land before anything is read off the page.
      await waitFor(() => expect(api.get('getFdRuleset')).toHaveBeenCalled())
      await act(async () => {
        for (let i = 0; i < 8; i++) await Promise.resolve()
      })
    }
    await show(true, true)
    expect(await screen.findByText(note)).toBeTruthy()
    // CONTROLS: the contest switched off, and a ruleset without the rule, say nothing.
    for (const [fdActive, spotsRfOnly] of [[false, true], [true, false]] as const) {
      cleanup()
      await show(fdActive, spotsRfOnly)
      expect(screen.queryByText(note), `fdActive ${fdActive}, spotsRfOnly ${spotsRfOnly}`).toBeNull()
    }
  })

  // Winter Field Day has no high-power entry (2027 rules: 100 W PEP, and the Cabrillo takes QRP
  // or LOW), so beside the Power category picker Settings says what a HIGH pick writes there.
  it('says beside the Power picker that Winter Field Day takes QRP or LOW, and only for it', async () => {
    const note = /Winter Field Day takes QRP or LOW/
    api.get('getSettings').mockImplementation(() =>
      Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', fdEvent: 'wfd' } as never),
    )
    renderPanel()
    await openContesting()
    expect(await screen.findByText(note)).toBeTruthy()
    cleanup()
    // CONTROL: ARRL Field Day, whose power is a scoring tier, gets no such note.
    api.get('getSettings').mockImplementation(() =>
      Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', fdEvent: 'arrlfd' } as never),
    )
    renderPanel()
    await openContesting()
    await groupFor('Power category')
    expect(screen.queryByText(note)).toBeNull()
  })
})
