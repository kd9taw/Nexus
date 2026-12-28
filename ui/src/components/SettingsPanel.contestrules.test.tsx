// @vitest-environment jsdom
//
// SETTINGS ▸ CONTESTING ▸ CONTEST LIST AND RULES UPDATES — the rules data's own section, last on the
// tab. "Check for rules updates" was the last row of the first card, under the contest picker and the
// Contest mode switch, where a check of a data file read as part of picking a contest. The button,
// the command it runs and its toasts are the ones it had; what the section adds is when the data was
// last checked, and a line that stays after a check that failed (the toast alone is gone in seconds).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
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

/** The clock stands still, in the year of the rules data: by the real clock, a run that crossed New Year (UTC) read this
 *  year's rules as last year's. */
const YEAR = 2026
const today = (iso: string) => vi.useFakeTimers({ now: Date.parse(iso), toFake: ['Date'] })

beforeEach(() => {
  today(`${YEAR}-12-09T12:00:00Z`)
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
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
beforeEach(() => vi.mocked(pushToast).mockClear())

const openTab = async (name: string) => fireEvent.click(await findPageRow(name))


const SECTION = '#settings-contest-rules-updates'
const section = () => document.querySelector(SECTION) as HTMLElement
const checkButton = async () => (await screen.findByRole('button', { name: 'Check for rules updates' })) as HTMLButtonElement
/** The lines of the section's one status region, in order. */
const statusLines = () =>
  [...section().querySelector('[role="status"]')!.children].map((el) => el.textContent ?? '')

/** What the station answers when asked how current its rules data is. */
const rulesAre = (st: Record<string, unknown> | null) =>
  api.get('getFdRulesStatus').mockImplementation(() => Promise.resolve(st as never))
const CURRENT = { rulesYear: YEAR, activeGenerated: `${YEAR}-11-21T08:00:00Z`, installedGenerated: '', fetchedAt: 0 }
const STATUS = `${YEAR} rules · data ${YEAR}-11-21`
const HINT =
  'One file holds every contest in the list: dates, exchanges, scoring and multipliers. Nexus checks only when you press the button. A downloaded update applies the next time Nexus starts, and never changes a contest that is running.'

describe('the rules data has its own section, last on the tab', () => {
  it('holds the button, under its own heading, after every other section', async () => {
    rulesAre(CURRENT)
    renderPanel()
    await openTab('Contests')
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
    await openTab('Contests')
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
      await openTab('Contests')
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
    await openTab('Contests')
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
    await openTab('Contests')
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
    await openTab('Contests')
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
    await openTab('Contests')
    const FAILED = 'The last check failed: no route to host.'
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
    await openTab('Contests')
    await checkButton()
    await waitFor(() => expect(statusLines()).toEqual([STATUS]))
    expect(checkedLine()).toBe('Not checked yet on this computer.')
  })

  it('when it was last checked, in the operator\'s own date format', async () => {
    rulesAre({ ...CURRENT, fetchedAt: 1_796_824_920 })
    renderPanel()
    await openTab('Contests')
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
    await openTab('Contests')
    fireEvent.click(await checkButton())
    await waitFor(() =>
      expect(checkedLine()).toBe(`Last checked ${displayLocalDateTime(new Date(1_800_000_000 * 1000))}`),
    )
  })

  it('the station could not say: the list that came with this version', async () => {
    rulesAre(null)
    renderPanel()
    await openTab('Contests')
    await checkButton()
    expect(statusLines()).toEqual(['Using the contest list that came with this version of Nexus.'])
  })

  it('a downloaded file waiting for the next start', async () => {
    rulesAre({ ...CURRENT, installedGenerated: `${YEAR}-12-05T08:00:00Z`, fetchedAt: 1_796_824_920 })
    renderPanel()
    await openTab('Contests')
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
    await openTab('Contests')
    await checkButton()
    await waitFor(() => expect(statusLines()).toEqual([STATUS]))
  })

  it('rules from an earlier year say so, for any contest and not "the event"', async () => {
    holding({ fdEvent: 'ilqp' })
    rulesAre({ ...CURRENT, rulesYear: YEAR - 1, activeGenerated: `${YEAR - 1}-11-21T08:00:00Z` })
    renderPanel()
    await openTab('Contests')
    await checkButton()
    const STALE = `Rules data is from ${YEAR - 1}. Check for updates before your next contest.`
    await waitFor(() => expect(statusLines()).toContain(STALE))
    expect(section().textContent).not.toMatch(/the event|Field Day/)
    cleanup()
    // CONTROL: this year's rules carry no such line.
    rulesAre(CURRENT)
    renderPanel()
    await openTab('Contests')
    await checkButton()
    await waitFor(() => expect(statusLines()).toEqual([STATUS]))
  })

  it('the same rules are this year\'s to the last second of the year (UTC), and an earlier year\'s from the first of the next', async () => {
    for (const [now, lines] of [
      [`${YEAR}-12-31T23:59:59Z`, [STATUS]],
      [`${YEAR + 1}-01-01T00:00:00Z`, [STATUS, `Rules data is from ${YEAR}. Check for updates before your next contest.`]],
    ] as const) {
      today(now)
      rulesAre(CURRENT)
      renderPanel()
      await openTab('Contests')
      await checkButton()
      await waitFor(() => expect(statusLines(), now).toEqual(lines))
      cleanup()
    }
  })
})

// ONE FILE, SETS OF TWO YEARS. Winter Field Day's sponsor published its 2027 rules in October, so the
// file holds one set of 2027 among the sets of 2026. The newest year used to speak for them all:
// "2027 rules", and no reminder in January although the next contest's rules were of 2026.
describe('rules of two years in one file', () => {
  const TWO = { ...CURRENT, rulesYear: YEAR + 1, oldestRulesYear: YEAR, nextRulesYear: YEAR }
  const BOTH = `${YEAR}–${YEAR + 1} rules · data ${YEAR}-11-21`
  const STALE = `Rules data is from ${YEAR}. Check for updates before your next contest.`
  const JANUARY = `${YEAR + 1}-01-02T12:00:00Z`
  const linesWith = async (st: Record<string, unknown>) => {
    rulesAre(st)
    renderPanel()
    await openTab('Contests')
    await checkButton()
    await waitFor(() => expect(statusLines().length).toBeGreaterThan(0))
    await waitFor(() => expect(statusLines()[0]).toMatch(/ rules · data /))
    const lines = statusLines()
    cleanup()
    return lines
  }

  it('names both years, and one year when every set is of it', async () => {
    expect(await linesWith(TWO)).toEqual([BOTH])
    expect(await linesWith({ ...TWO, rulesYear: YEAR })).toEqual([STATUS])
  })

  it('in January the reminder goes by the contest that comes next, not by the newest set', async () => {
    today(JANUARY)
    expect(await linesWith(TWO)).toEqual([BOTH, STALE])
    // CONTROL: the next contest is the one whose rules are of this year.
    expect(await linesWith({ ...TWO, nextRulesYear: YEAR + 1 })).toEqual([BOTH])
  })

  it('does not ask for a check that was made in the last seven days', async () => {
    today(JANUARY)
    const now = Date.parse(JANUARY) / 1000
    const DAY = 86_400
    // What Nexus's own daily check leaves behind: the server was reached and had nothing newer.
    const checked = { ...TWO, keyed: true, autoCheck: true, lastResult: 'current' }
    const CHECKED = 'The last check found the rules current.'
    expect(await linesWith({ ...checked, fetchedAt: now - DAY })).toEqual([BOTH, CHECKED])
    expect(await linesWith({ ...checked, fetchedAt: now - 7 * DAY })).toEqual([BOTH, CHECKED])
    expect(await linesWith({ ...checked, fetchedAt: now - 7 * DAY - 1 })).toEqual([BOTH, STALE, CHECKED])
    // An attempt that never reached the server is no check.
    expect(await linesWith({ ...TWO, keyed: true, attemptedAt: now })).toEqual([BOTH, STALE])
  })
})

// THE AUTOMATIC CHECK. A build with the rules-signing key checks a minute or two after it starts and
// once a day, on unless the operator turns it off here, and puts a newer file in use at once. A build
// without the key checks only when the button is pressed, and a download applies at the next start:
// there is no switch, and the words say so. Every line and toast is true for the build it is drawn in.
describe('the automatic check: a switch in a build with the key, words in one without', () => {
  const KEYED = { ...CURRENT, keyed: true, autoCheck: true, attemptedAt: 0, lastResult: '', lastDetail: '' }
  const KEYLESS = { ...KEYED, keyed: false }
  const autoSwitch = () => within(section()).queryByRole('switch', { name: 'Check for updates by itself' }) as HTMLButtonElement | null
  const AUTO_HINT =
    'A minute or two after Nexus starts, then once a day, Nexus downloads the public rules file and its signature from its releases on GitHub. Nothing about you or your station is sent: GitHub sees what any download shows, your internet address, the time, the file asked for and which copy of it you already have. Turn this off and Nexus checks only when you press the button.'
  const KEYED_HINT =
    'One file holds every contest in the list: dates, exchanges, scoring and multipliers. Every file is signed, and one that is not is refused. A newer file is put in use at once, with no restart; one that would change a contest you are running waits until you stop that contest.'

  it('a build with no key: no switch, and the hint says only the button checks', async () => {
    rulesAre(KEYLESS)
    renderPanel()
    await openTab('Contests')
    await checkButton()
    await waitFor(() => expect(statusLines()).toContain(STATUS))
    expect(autoSwitch()).toBeNull()
    expect(section().textContent).toContain(HINT)
    expect(section().textContent).not.toContain(KEYED_HINT)
    expect(section().textContent).not.toContain(AUTO_HINT)
  })

  it('a build with the key: the switch, on, with what it fetches, from where, how often and how to stop it', async () => {
    rulesAre(KEYED)
    renderPanel()
    await openTab('Contests')
    await waitFor(() => expect(autoSwitch()).not.toBeNull())
    expect(autoSwitch()!.getAttribute('aria-checked')).toBe('true')
    expect(autoSwitch()!.disabled).toBe(false)
    expect(section().textContent).toContain(AUTO_HINT)
    expect(section().textContent).toContain(KEYED_HINT)
    // The keyless words are not drawn: "checks only when you press" and "next start" are false here.
    expect(section().textContent).not.toContain(HINT)
  })

  it('turning it off asks the station, and the switch shows what the station answers', async () => {
    rulesAre(KEYED)
    api.get('setFdRulesAutoCheck').mockImplementation((on: unknown) => Promise.resolve({ ...KEYED, autoCheck: on } as never))
    renderPanel()
    await openTab('Contests')
    await waitFor(() => expect(autoSwitch()).not.toBeNull())
    fireEvent.click(autoSwitch()!)
    expect(api.get('setFdRulesAutoCheck')).toHaveBeenCalledWith(false)
    await waitFor(() => expect(autoSwitch()!.getAttribute('aria-checked')).toBe('false'))
    fireEvent.click(autoSwitch()!)
    expect(api.get('setFdRulesAutoCheck')).toHaveBeenLastCalledWith(true)
    await waitFor(() => expect(autoSwitch()!.getAttribute('aria-checked')).toBe('true'))
    // Not a form setting: Save is never involved.
    expect(api.get('setSettings')).not.toHaveBeenCalled()
  })

  it('off at the station reads off; a switch the station refused says why', async () => {
    rulesAre({ ...KEYED, autoCheck: false })
    api.get('setFdRulesAutoCheck').mockImplementation(() => Promise.reject(new Error('That can only be done at the station, on its own screen.')))
    renderPanel()
    await openTab('Contests')
    await waitFor(() => expect(autoSwitch()).not.toBeNull())
    expect(autoSwitch()!.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(autoSwitch()!)
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith('That can only be done at the station, on its own screen.', 'error'))
    expect(autoSwitch()!.getAttribute('aria-checked')).toBe('false')
  })

  it('from a computer driving the station: drawn, disabled, and says it is set at the station', async () => {
    api.get('isTauri').mockImplementation(() => true as never)
    api.get('clientStatus').mockImplementation(() => Promise.resolve({ station: 'shack' } as never))
    rulesAre(KEYED)
    renderPanel()
    await openTab('Contests')
    await waitFor(() => expect(autoSwitch()?.disabled).toBe(true))
    expect(autoSwitch()!.getAttribute('aria-checked')).toBe('true')
    expect(section().querySelector('[data-set-at-station="fdRulesAutoCheck"]')!.textContent).toBe('Set at the station')
    fireEvent.click(autoSwitch()!)
    expect(api.get('setFdRulesAutoCheck')).not.toHaveBeenCalled()
  })

  it('CONTROL: at the station itself the same switch is live and carries no such line', async () => {
    rulesAre(KEYED)
    renderPanel()
    await openTab('Contests')
    await waitFor(() => expect(autoSwitch()).not.toBeNull())
    expect(autoSwitch()!.disabled).toBe(false)
    expect(section().querySelector('[data-set-at-station]')).toBeNull()
  })

  it('a newer file put in use by the press: the toast says it is in use, not "already current"', async () => {
    rulesAre(KEYED)
    const NEW = `${YEAR}-12-05T08:00:00Z`
    api.get('fetchFdRules').mockImplementation(() =>
      Promise.resolve({ ...KEYED, activeGenerated: NEW, installedGenerated: NEW, fetchedAt: 1_800_000_000, attemptedAt: 1_800_000_000, lastResult: 'installed' } as never),
    )
    renderPanel()
    await openTab('Contests')
    fireEvent.click(await checkButton())
    await waitFor(() => expect(pushToast).toHaveBeenCalled())
    expect(pushToast).toHaveBeenCalledWith(`Rules data updated: the newer file is in use (data ${YEAR}-12-05).`, 'success', 5000)
    await waitFor(() => expect(statusLines()).toContain('The last check put a newer rules file in use.'))
    expect(statusLines().join('\n')).not.toMatch(/next time Nexus starts/)
  })

  it('a newer file kept for the next start, keyed or not: the toast says so', async () => {
    for (const st of [KEYED, KEYLESS]) {
      rulesAre(st)
      api.get('fetchFdRules').mockImplementation(() =>
        Promise.resolve({ ...st, installedGenerated: `${YEAR}-12-05T08:00:00Z`, fetchedAt: 1_800_000_000, attemptedAt: 1_800_000_000, lastResult: 'nextLaunch' } as never),
      )
      renderPanel()
      await openTab('Contests')
      fireEvent.click(await checkButton())
      await waitFor(() => expect(pushToast).toHaveBeenCalled())
      expect(pushToast).toHaveBeenCalledWith(`Rules data downloaded — applies at next launch (data ${YEAR}-12-05).`, 'success', 5000)
      cleanup()
      vi.mocked(pushToast).mockClear()
    }
  })

  it('the last check\'s result, from the automatic check or the button, under the data in use', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ lastResult: 'current' }, 'The last check found the rules current.'],
      [{ lastResult: 'installed' }, 'The last check put a newer rules file in use.'],
      [{ lastResult: 'waiting', lastDetail: 'cqww-cw' }, 'The last check found a newer rules file. It is put in use when you stop the contest it changes (cqww-cw).'],
      [{ lastResult: 'refusedSignature', lastDetail: 'signature does not match' }, "Two checks in a row found a rules file and a signature that didn't match (signature does not match). The rules in use stay."],
      [{ lastResult: 'refusedInvalid', lastDetail: 'bad window' }, 'The last check refused a rules file this version of Nexus cannot use (bad window). The rules in use stay.'],
      // A file that could not be saved: only "nothing changed" where that is true.
      [{ lastResult: 'failed', lastDetail: 'disk full' }, 'The last check could not save a newer rules file on this computer (disk full). The rules in use stay.'],
      [{ lastResult: 'failedInUse', lastDetail: 'disk full' }, 'The last check put a newer rules file in use, but could not save it on this computer (disk full). It is used until Nexus restarts; after that the older rules are used until a check can save it.'],
    ]
    for (const [over, line] of cases) {
      rulesAre({ ...KEYED, attemptedAt: 1_796_824_920, fetchedAt: 1_796_824_920, ...over })
      renderPanel()
      await openTab('Contests')
      await checkButton()
      await waitFor(() => expect(statusLines(), String(over.lastResult)).toEqual([STATUS, line]))
      // Drawn as a warning exactly when something was refused or could not be saved.
      const warn = ['refusedSignature', 'refusedInvalid', 'failed', 'failedInUse'].includes(String(over.lastResult))
      expect(section().querySelector('[data-rules-result]')!.classList.contains('settings-warn'), String(over.lastResult)).toBe(warn)
      // When it last checked is when it last reached the server, whatever it found there.
      expect(section().querySelector('[data-rules-checked]')!.textContent).toBe(`Last checked ${displayLocalDateTime(new Date(1_796_824_920 * 1000))}`)
      cleanup()
    }
    // CONTROL: a file kept for the next start has its own line already, and no result line of its own
    // (after a restart it would no longer be true); and no result yet, no line.
    for (const over of [{ lastResult: 'nextLaunch' }, { lastResult: '' }]) {
      rulesAre({ ...KEYED, attemptedAt: 1_796_824_920, ...over })
      renderPanel()
      await openTab('Contests')
      await checkButton()
      await waitFor(() => expect(statusLines()).toEqual([STATUS]))
      cleanup()
    }
  })

  // An offline station sees nothing from the automatic check: an attempt that could not reach the
  // server records only its time (attemptedAt), so nothing here turns red, and "last checked" is
  // the last time the server was reached, or never.
  it('offline: nothing red, and "last checked" is the last time the server was reached', async () => {
    const warns = () => section().querySelectorAll('.settings-warn').length
    rulesAre({ ...KEYED, attemptedAt: 1_800_000_000, fetchedAt: 1_796_824_920, lastResult: 'current' })
    renderPanel()
    await openTab('Contests')
    await checkButton()
    await waitFor(() => expect(statusLines()).toEqual([STATUS, 'The last check found the rules current.']))
    expect(section().querySelector('[data-rules-checked]')!.textContent).toBe(`Last checked ${displayLocalDateTime(new Date(1_796_824_920 * 1000))}`)
    expect(warns()).toBe(0)
    cleanup()
    rulesAre({ ...KEYED, attemptedAt: 1_800_000_000, fetchedAt: 0, lastResult: '' })
    renderPanel()
    await openTab('Contests')
    await checkButton()
    await waitFor(() => expect(statusLines()).toEqual([STATUS]))
    expect(section().querySelector('[data-rules-checked]')!.textContent).toBe('Last checked: never (no connection)')
    expect(warns()).toBe(0)
    expect(pushToast).not.toHaveBeenCalled()
  })

  it('a press that fails: its own line, and the earlier result is not shown beside it', async () => {
    rulesAre({ ...KEYED, attemptedAt: 1_796_824_920, lastResult: 'current' })
    api.get('fetchFdRules').mockImplementation(() => Promise.reject(new Error('no route to host')))
    renderPanel()
    await openTab('Contests')
    await waitFor(() => expect(statusLines()).toContain('The last check found the rules current.'))
    fireEvent.click(await checkButton())
    await waitFor(() => expect(statusLines()).toEqual([STATUS, 'The last check failed: no route to host.']))
  })
})
