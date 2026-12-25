// @vitest-environment jsdom
//
// EACH BOX SAVES ITS OWN SETTING. Settings that stand side by side and take the same kind of value (the power limits, the
// two watchdogs and the Tune timeout, the sound devices, the levels) each get a value of their own here, and the save is
// read back by name: two of them swapped would look right on the page and be wrong on the air.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { openSettled, saveAll, keepsWhatItIsSent } from './settingsSave.testkit'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import type { Settings } from '../types'
import defaultSettings from './__fixtures__/defaultSettings.json'

// The house budget: a loaded full suite has run cases far slower than one core.
vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Every export of `../api`, derived from the real module.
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

/** What the station holds: the shipped settings with a callsign, and whatever a case puts over them. */
let stored: Partial<Settings> = {}

beforeEach(() => {
  stored = {}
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
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.19.0'))
  api.get('getSettings').mockImplementation(() =>
    Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', ...stored } as never),
  )
  keepsWhatItIsSent(api)
  // The panel scrolls to the section it opens at; jsdom has no layout to scroll.
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

async function openAt(section: string) {
  render(
    <SettingsPanel
      activeRadioId={0}
      scale={1 as never}
      scaleMode={'auto' as never}
      scaleCap={1 as never}
      onScaleModeChange={() => {}}
      onScaleCapChange={() => {}}
      density={'comfortable' as never}
      onDensityChange={() => {}}
      theme={'dark' as never}
      onThemeChange={() => {}}
      onResetLayout={() => {}}
      features={features}
      motion={'system' as never}
      onMotionChange={() => {}}
      target={section}
    />,
  )
  return waitFor(() => {
    const el = document.getElementById(`settings-${section}`)
    expect(el).not.toBeNull()
    return el!
  })
}

const station = async () => (await (api.get('getSettings').getMockImplementation() as () => Promise<Settings>)())
const box = (key: keyof Settings) => {
  const el = document.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-setting="${key}"]`)
  if (!el) throw new Error(`no control writes ${key}`)
  return el
}
/** The control under a label as the operator reads it, never by the setting it writes. */
const labelled = (within: Element, words: string) => {
  const label = [...within.querySelectorAll('label')].find((l) => (l.querySelector('span') ?? l).textContent?.trim().startsWith(words))
  const el = label?.control as HTMLInputElement | HTMLSelectElement | null | undefined
  if (!el) throw new Error(`no control labelled ${words}`)
  return el
}
const type = (el: Element, value: string) => {
  fireEvent.change(el, { target: { value } })
  fireEvent.blur(el)
}

describe('each box saves its own setting', () => {
  it('the power limits: Phone, CW, Digital', async () => {
    const at = await openAt('transmit-limits')
    for (const [words, pct] of [['Phone', '31'], ['CW', '42'], ['Digital', '53']]) type(labelled(at, words), pct)
    await saveAll()
    const s = await station()
    expect([s.maxPowerPhone, s.maxPowerCw, s.maxPowerDigital]).toEqual([0.31, 0.42, 0.53])
  })

  it('the TX watchdog and the Tune timeout', async () => {
    const at = await openAt('transmit-limits')
    type(labelled(at, 'Tx Watchdog'), '4')
    type(labelled(at, 'Tune timeout'), '17')
    await saveAll()
    const s = await station()
    expect([s.txWatchdogMin, s.tuneTimeoutSecs, s.js8IdleWatchdogMin]).toEqual([4, 17, (defaultSettings as unknown as Settings).js8IdleWatchdogMin])
  })

  it('the JS8 watchdog is its own, not the one for the other modes', async () => {
    await openAt('js8')
    type(box('js8IdleWatchdogMin'), '37')
    await saveAll()
    const s = await station()
    expect([s.js8IdleWatchdogMin, s.txWatchdogMin]).toEqual([37, (defaultSettings as unknown as Settings).txWatchdogMin])
  })

  it('the rated power, the Tune power and the station power', async () => {
    const at = await openAt('power')
    type(labelled(at, 'Rated power'), '61')
    type(labelled(at, 'Tune power'), '12')
    type(labelled(document.body, 'Station power (W)'), '77')
    await saveAll()
    const s = await station()
    expect([s.ratedWatts, s.tunePowerPct, s.stationPowerW]).toEqual([61, 12, 77])
  })

  it('the sound devices and the levels', async () => {
    api.get('getAudioDevices').mockImplementation(() =>
      Promise.resolve({ input: ['in-a', 'in-b'].map((name) => ({ name, label: name })), output: ['out-a', 'out-b'].map((name) => ({ name, label: name })) }),
    )
    const at = await openAt('audio')
    openSettled()
    await waitFor(() => expect(labelled(at, 'Input Device').querySelector('option[value="in-b"]')).not.toBeNull())
    type(labelled(at, 'Input Device'), 'in-b')
    type(labelled(at, 'Output Device'), 'out-b')
    await saveAll()
    const s = await station()
    expect([s.audioIn, s.audioOut]).toEqual(['in-b', 'out-b'])
  })
})

it('Drive and RX gain each move their own level', async () => {
  await openAt('audio')
  fireEvent.change(screen.getByLabelText('Transmit drive level'), { target: { value: '0.5' } })
  await waitFor(() => expect(api.get('setTxLevel').mock.calls.length).toBeGreaterThan(0))
  expect(api.get('setRxGain')).not.toHaveBeenCalled()
  api.get('setTxLevel').mockClear()
  fireEvent.change(screen.getByLabelText('RX capture gain'), { target: { value: '3' } })
  fireEvent.pointerUp(screen.getByLabelText('RX capture gain'))
  await waitFor(() => expect(api.get('setRxGain')).toHaveBeenCalledWith(3))
  expect(api.get('setTxLevel')).not.toHaveBeenCalled()
})
