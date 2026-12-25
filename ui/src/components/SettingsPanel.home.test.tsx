// @vitest-environment jsdom
//
// MY STATION, THE FRONT PAGE, IN THE PANEL: Settings opens on it, opening it asks nothing outside this computer, every
// press lands on the line it speaks of, and each light has its word. What each light claims is stationHealth.test.ts.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import type { RadioStatus } from '../types'
import defaultSettings from './__fixtures__/defaultSettings.json'

vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => (spies[name] ??= vi.fn(() => Promise.resolve(null)))
  return { spies, get }
})
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return Object.fromEntries(Object.entries(actual).map(([k, v]) => [k, typeof v === 'function' ? api.get(k) : v]))
})
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()) }))

const features = { enabled: () => true, setEnabled: vi.fn(), all: () => [], profile: 'full', setProfile: vi.fn() } as unknown as FeaturesApi
const SETTINGS = {
  ...defaultSettings, mycall: 'N0CALL', mygrid: 'EN52', rigModel: 3073, rigModelName: 'IC-7300', serialPort: 'COM5',
  radios: [{ ...defaultSettings.radios[0], rigModel: 3073, rigModelName: 'IC-7300', serialPort: 'COM5' }],
}
const report = (o: object = {}) =>
  ({ catOk: true, catDetail: '', rxLevel: 0.003, swrScaleVerified: true, clockOffsetMs: 40, clockAgeSecs: 5, transmitting: false, ...o }) as unknown as RadioStatus

beforeEach(() => {
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  for (const n of ['getRigModels', 'getAllRigModels', 'getSerialPortsDetailed', 'getBandPlan', 'getCredentialsStatus', 'getConnectionLog', 'detectRigs']) {
    api.get(n).mockImplementation(() => Promise.resolve([]))
  }
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.0.0'))
  api.get('getSettings').mockImplementation(() => Promise.resolve(SETTINGS as never))
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

const panel = (radio: RadioStatus, extra: object = {}) => (
  <SettingsPanel
    activeRadioId={0} radio={radio} scale={1 as never} scaleMode={'auto' as never} scaleCap={1 as never}
    onScaleModeChange={() => {}} onScaleCapChange={() => {}} density={'comfortable' as never} onDensityChange={() => {}}
    onResetLayout={() => {}} features={features} {...extra}
  />
)
/** Opens Settings, then lets the station report once more, as it does three times a second. */
async function open(o: object = {}) {
  const view = render(panel(report(o)))
  await screen.findByRole('button', { name: /^Sound/ })
  view.rerender(panel(report(o)))
  return view
}

const READS = ['getFeedHealth', 'getLogCopy', 'getRemoteStationStatus']

describe('My station', () => {
  it('is what Settings opens on, first in the list', async () => {
    await open()
    const tabs = screen.getAllByRole('tab')
    expect(tabs[0].textContent).toContain('My station')
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')
  })

  it('a link to a section still opens that section', async () => {
    render(panel(report(), { target: 'audio' }))
    await waitFor(() => expect(document.getElementById('settings-audio')).not.toBeNull())
    expect(document.getElementById('settings-home-chain')).toBeNull()
  })

  it('names each part with its light in words, and the word is not only colour', async () => {
    await open({ catOk: false, catDetail: 'timeout' })
    screen.getByRole('button', { name: /^Radio checked and failing: ?The radio does not answer$/ })
    screen.getByRole('button', { name: /^Sound checked and good: ?Sound is arriving$/ })
    screen.getByRole('button', { name: /^Antenna and rotator not checked: ?No rotator set up$/ })
    for (const mark of document.querySelectorAll('.station-light')) expect(mark.getAttribute('aria-hidden')).toBe('true')
  })

  it('counts nothing as reported until the station reports again', async () => {
    render(panel(report()))
    const sound = await screen.findByRole('button', { name: /^Sound/ })
    expect(sound.dataset.light).toBe('unknown')
  })

  it('goes grey when the reports stop, by its own clock', async () => {
    await open()
    expect(screen.getByRole('button', { name: /^Radio/ }).dataset.light).toBe('good')
    vi.useFakeTimers({ now: Date.now() + 60_000, toFake: ['Date'] })
    try {
      await act(() => new Promise((r) => setTimeout(r, 2_300)))
    } finally {
      vi.useRealTimers()
    }
    expect(screen.getByRole('button', { name: /^Radio/ }).dataset.light).toBe('unknown')
  })

  it('opening it calls no command that another page does not, and the lights take three reads of the station’s own record', async () => {
    // The list carries the lights on every page, so what they read is read on all of them.
    const reads = readFileSync(resolve(process.cwd(), 'src/settings/useStationReads.ts'), 'utf8')
    expect(/import \{([^}]*)\} from '\.\.\/api'/.exec(reads)![1].split(',').map((x) => x.trim())).toEqual(READS)
    expect(readFileSync(resolve(process.cwd(), 'src/components/StationHealth.tsx'), 'utf8')).not.toMatch(/from '\.\.\/api'/)
    // What the panel calls on a page with nothing of this one.
    render(panel(report(), { target: 'audio' }))
    await waitFor(() => expect(document.getElementById('settings-audio')).not.toBeNull())
    await waitFor(() => expect(api.get('getCredentialsStatus')).toHaveBeenCalled())
    await act(() => new Promise((r) => setTimeout(r, 50)))
    const called = () => Object.keys(api.spies).filter((k) => api.spies[k].mock.calls.length > 0)
    const before = new Set(called())
    expect(called()).toEqual(expect.arrayContaining(READS))
    expect(called()).not.toContain('readRotatorState')
    cleanup()
    for (const spy of Object.values(api.spies)) spy.mockClear()
    await open()
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(called().filter((k) => !before.has(k))).toEqual([])
    expect(called()).not.toContain('readRotatorState')
    expect(api.get('getCredentialsStatus').mock.calls.length).toBe(1)
  })

  it.each([
    ['a silent radio, on its serial port', { catOk: false }, /^Radio/, 'settings-rig-control', '[data-help-name~="settings.rigControl.serialPort.hint.other"]'],
    ['no sound, on the input', { rxLevel: 0 }, /^Sound/, 'settings-audio', '[data-help-name~="settings.audio.input.hint"]'],
    ['the SWR stop, on its switch', {}, /^Power/, 'settings-transmit-limits', '[data-setting="swrStopEnabled"]'],
  ])('a press lands on the line: %s', async (_n, o, name, section, line) => {
    await open(o)
    fireEvent.click(screen.getByRole('button', { name }))
    await waitFor(() => expect(document.getElementById(section)?.querySelector(line)).toBeTruthy())
    await waitFor(() => expect(document.getElementById(section)!.contains(document.activeElement)).toBe(true))
    const at = document.querySelector(line)!
    const box = at.closest('.settings-field') ?? at
    expect(box === document.activeElement || box.contains(document.activeElement)).toBe(true)
  })

  it('a logins read that answers with no list is no answer, and the page stands', async () => {
    api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve({} as never))
    await open()
    expect(document.querySelector<HTMLElement>('[data-also="uploads"]')!.dataset.light).toBe('unknown')
  })

  it('says what needs the operator, and its button lands on the cure', async () => {
    await open({ catOk: false, rxLevel: 0 })
    const need = document.querySelector<HTMLElement>('[data-need="radio"]')!
    expect(within(need).getAllByRole('listitem')).toHaveLength(3)
    expect(document.querySelectorAll('[data-need]')).toHaveLength(1)
    fireEvent.click(within(need).getByRole('button', { name: /^Take me there: The radio does not answer/ }))
    await waitFor(() => expect(document.getElementById('settings-rig-control')).not.toBeNull())
  })

  it('with no fault it claims only what was checked, with no light of its own', async () => {
    await open()
    const quiet = document.querySelector('[data-home-quiet]')!
    expect(quiet.textContent).toContain('Grey lights are things it has not checked')
    expect(quiet.querySelector('.station-light')).toBeNull()
  })
})
