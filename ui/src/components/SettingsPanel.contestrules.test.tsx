// @vitest-environment jsdom
//
// SETTINGS ▸ CONTESTING ▸ CONTEST LIST AND RULES UPDATES — the rules data's own section, last on the
// tab. "Check for rules updates" was the last row of the first card, under the contest picker and the
// Contest mode switch, where a check of a data file read as part of picking a contest. The button,
// the command it runs and its toasts are the ones it had; what the section adds is when the data was
// last checked, and a line that stays after a check that failed (the toast alone is gone in seconds).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import { pushToast } from '../toast'
import { displayLocalDateTime } from '../features/dateFormat'
import defaultSettings from './__fixtures__/defaultSettings.json'

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Every export of `../api`, derived from the real module (the contest-pick suite's reason).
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

function renderPanel() {
  return render(
    <SettingsPanel
      fieldDay={null}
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

/** The station holds these settings, over the shipped defaults. */
const holding = (over: Record<string, unknown>) =>
  api.get('getSettings').mockImplementation(() =>
    Promise.resolve({ ...defaultSettings, mycall: 'W9XYZ', mygrid: 'EN52', ...over } as never),
  )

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
  holding({})
})
afterEach(cleanup)
beforeEach(() => vi.mocked(pushToast).mockClear())

const openTab = async (name: string) => fireEvent.click(await screen.findByRole('tab', { name }))


const SECTION = '#settings-contest-rules-updates'
const section = () => document.querySelector(SECTION) as HTMLElement
const checkButton = async () => (await screen.findByRole('button', { name: 'Check for rules updates' })) as HTMLButtonElement
/** The lines of the section's one status region, in order. */
const statusLines = () =>
  [...section().querySelector('[role="status"]')!.children].map((el) => el.textContent ?? '')

/** What the station answers when asked how current its rules data is. */
const rulesAre = (st: Record<string, unknown> | null) =>
  api.get('getFdRulesStatus').mockImplementation(() => Promise.resolve(st as never))
const YEAR = new Date().getUTCFullYear()
const CURRENT = { rulesYear: YEAR, activeGenerated: `${YEAR}-11-21T08:00:00Z`, installedGenerated: '', fetchedAt: 0 }
const STATUS = `${YEAR} rules · data ${YEAR}-11-21`
const HINT =
  'One file holds every contest in the list: dates, exchanges, scoring and multipliers. Nexus checks only when you press the button. A downloaded update applies the next time Nexus starts, and never changes a contest that is running.'

describe('the rules data has its own section, last on the tab', () => {
  it('holds the button, under its own heading, after every other section', async () => {
    rulesAre(CURRENT)
    renderPanel()
    await openTab('Contesting')
    const btn = await checkButton()
    expect(btn.closest('fieldset.settings-section')!.id).toBe('settings-contest-rules-updates')
    expect(section().querySelector('legend')!.textContent).toBe('Contest list and rules updates')
    const ids = [...document.querySelectorAll('fieldset.settings-section')].map((f) => f.id)
    expect(ids[ids.length - 1]).toBe('settings-contest-rules-updates')
    expect(section().textContent).toContain(HINT)
  })

  it('the first card no longer holds it: no button, no status line, no hint', async () => {
    rulesAre(CURRENT)
    renderPanel()
    await openTab('Contesting')
    await checkButton()
    await waitFor(() => expect(statusLines()).toContain(STATUS))
    const card = document.querySelector('#settings-contest-pick') as HTMLElement
    expect(card.querySelector('legend')!.textContent).toBe('Event')
    expect(within(card).queryByRole('button', { name: 'Check for rules updates' })).toBeNull()
    expect(card.textContent).not.toContain(STATUS)
    expect(card.textContent).not.toMatch(/rules data|rules updates|One file holds/i)
    // CONTROL: the same scan finds all three in the section that has them.
    expect(section().textContent).toContain(STATUS)
    expect(section().textContent).toMatch(/rules updates/i)
  })

  it('is there for a QSO party and for Field Day alike', async () => {
    for (const fdEvent of ['ilqp', 'arrlfd', 'wfd']) {
      holding({ fdEvent })
      renderPanel()
      await openTab('Contesting')
      expect((await checkButton()).closest('fieldset')!.id, fdEvent).toBe('settings-contest-rules-updates')
      cleanup()
    }
  })
})

describe('Check for rules updates does what it did', () => {
  it('runs the same command once and says the data is current', async () => {
    rulesAre(CURRENT)
    api.get('fetchFdRules').mockImplementation(() => Promise.resolve({ ...CURRENT, fetchedAt: 1_800_000_000 } as never))
    renderPanel()
    await openTab('Contesting')
    fireEvent.click(await checkButton())
    await waitFor(() => expect(pushToast).toHaveBeenCalled())
    expect(api.get('fetchFdRules')).toHaveBeenCalledTimes(1)
    expect(pushToast).toHaveBeenCalledWith(`Rules data is already current (data ${YEAR}-11-21).`, 'success', 5000)
    // Nothing is saved by a check: it is not a setting.
    expect(api.get('setSettings')).not.toHaveBeenCalled()
  })

  it('a newer file: the toast and the waiting line both say it applies at the next start', async () => {
    rulesAre(CURRENT)
    api.get('fetchFdRules').mockImplementation(() =>
      Promise.resolve({ ...CURRENT, installedGenerated: `${YEAR}-12-05T08:00:00Z`, fetchedAt: 1_800_000_000 } as never),
    )
    renderPanel()
    await openTab('Contesting')
    fireEvent.click(await checkButton())
    await waitFor(() => expect(pushToast).toHaveBeenCalled())
    expect(pushToast).toHaveBeenCalledWith(`Rules data downloaded — applies at next launch (data ${YEAR}-12-05).`, 'success', 5000)
    await waitFor(() =>
      expect(statusLines()).toContain(`Update downloaded (data ${YEAR}-12-05). It applies the next time Nexus starts.`),
    )
  })

  it('says Checking… and cannot be pressed twice while a check runs', async () => {
    rulesAre(CURRENT)
    let finish: (st: unknown) => void = () => {}
    api.get('fetchFdRules').mockImplementation(() => new Promise((res) => { finish = res }))
    renderPanel()
    await openTab('Contesting')
    const btn = await checkButton()
    fireEvent.click(btn)
    await waitFor(() => expect(btn.textContent).toBe('Checking…'))
    expect(btn.disabled).toBe(true)
    finish(CURRENT)
    await waitFor(() => expect(btn.textContent).toBe('Check for rules updates'))
    expect(btn.disabled).toBe(false)
  })

  it('a check that fails: the same toast, and a line that stays until a check works', async () => {
    rulesAre(CURRENT)
    api.get('fetchFdRules').mockImplementation(() => Promise.reject(new Error('no route to host')))
    renderPanel()
    await openTab('Contesting')
    const FAILED = 'The last check failed: no route to host. Nothing changed.'
    // CONTROL: before any check there is no such line.
    await checkButton()
    await waitFor(() => expect(statusLines()).toContain(STATUS))
    expect(statusLines()).not.toContain(FAILED)
    fireEvent.click(await checkButton())
    await waitFor(() => expect(statusLines()).toContain(FAILED))
    expect(pushToast).toHaveBeenCalledWith('Rules update failed: no route to host', 'error')
    // The data in use is still named.
    expect(statusLines()).toContain(STATUS)
    api.get('fetchFdRules').mockImplementation(() => Promise.resolve({ ...CURRENT, fetchedAt: 1_800_000_000 } as never))
    fireEvent.click(await checkButton())
    await waitFor(() => expect(statusLines()).not.toContain(FAILED))
  })
})

describe('the status line says which data is in use and when it was checked', () => {
  const checkedLine = () => section().querySelector('[data-rules-checked]')!.textContent

  it('the data in use, and that this computer has never checked', async () => {
    rulesAre(CURRENT)
    renderPanel()
    await openTab('Contesting')
    await checkButton()
    await waitFor(() => expect(statusLines()).toEqual([STATUS]))
    expect(checkedLine()).toBe('Not checked yet on this computer.')
  })

  it('when it was last checked, in the operator\'s own date format', async () => {
    rulesAre({ ...CURRENT, fetchedAt: 1_796_824_920 })
    renderPanel()
    await openTab('Contesting')
    await checkButton()
    await waitFor(() =>
      expect(checkedLine()).toBe(`Last checked ${displayLocalDateTime(new Date(1_796_824_920 * 1000))}`),
    )
    expect(checkedLine()).not.toBe('Not checked yet on this computer.')
  })

  it('a check moves "last checked" to now without the page being opened again', async () => {
    rulesAre(CURRENT)
    api.get('fetchFdRules').mockImplementation(() => Promise.resolve({ ...CURRENT, fetchedAt: 1_800_000_000 } as never))
    renderPanel()
    await openTab('Contesting')
    fireEvent.click(await checkButton())
    await waitFor(() =>
      expect(checkedLine()).toBe(`Last checked ${displayLocalDateTime(new Date(1_800_000_000 * 1000))}`),
    )
  })

  it('the station could not say: the list that came with this version', async () => {
    rulesAre(null)
    renderPanel()
    await openTab('Contesting')
    await checkButton()
    expect(statusLines()).toEqual(['Using the contest list that came with this version of Nexus.'])
  })

  it('a downloaded file waiting for the next start', async () => {
    rulesAre({ ...CURRENT, installedGenerated: `${YEAR}-12-05T08:00:00Z`, fetchedAt: 1_796_824_920 })
    renderPanel()
    await openTab('Contesting')
    await checkButton()
    await waitFor(() =>
      expect(statusLines()).toEqual([
        STATUS,
        `Update downloaded (data ${YEAR}-12-05). It applies the next time Nexus starts.`,
      ]),
    )
  })

  it('CONTROL: a downloaded file that is the one in use is not "waiting"', async () => {
    rulesAre({ ...CURRENT, installedGenerated: CURRENT.activeGenerated, fetchedAt: 1_796_824_920 })
    renderPanel()
    await openTab('Contesting')
    await checkButton()
    await waitFor(() => expect(statusLines()).toEqual([STATUS]))
  })

  it('rules from an earlier year say so, for any contest and not "the event"', async () => {
    holding({ fdEvent: 'ilqp' })
    rulesAre({ ...CURRENT, rulesYear: YEAR - 1, activeGenerated: `${YEAR - 1}-11-21T08:00:00Z` })
    renderPanel()
    await openTab('Contesting')
    await checkButton()
    const STALE = `Rules data is from ${YEAR - 1}. Check for updates before your next contest.`
    await waitFor(() => expect(statusLines()).toContain(STALE))
    expect(section().textContent).not.toMatch(/the event|Field Day/)
    cleanup()
    // CONTROL: this year's rules carry no such line.
    rulesAre(CURRENT)
    renderPanel()
    await openTab('Contesting')
    await checkButton()
    await waitFor(() => expect(statusLines()).toEqual([STATUS]))
  })
})
