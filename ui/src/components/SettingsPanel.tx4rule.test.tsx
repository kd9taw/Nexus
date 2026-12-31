// @vitest-environment jsdom
//
// SETTINGS ▸ DIGITAL ▸ ROGER WITH RRR SHOWS TX4 AS SENT (components/tx4Final, WSJT-X 3.0.2's rule): with my call a
// compound call off WSJT-X's short list the switch reads on (RRR), cannot be changed and says why; otherwise it is the
// operator's switch, and it says FT4 always sends RR73.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'

// THE BUDGET (2026-10-09). The slowest case here, "is one fieldset on the Digital tab, between PSK and…", takes
// 0.25 s and 0.27 s on one core (two runs); a loaded full suite on this box has run cases up to 20 times slower than
// one core, past vitest's 5 s default. 15 s is the house budget; a test that hangs still fails, after 15 s.
vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Every export of `../api`, derived from the real module (the SettingsPanel.aprsplacement
// pattern) so a verb missing from a hand-kept list cannot throw on mount.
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

const who = vi.hoisted(() => ({ call: 'KD9TAW', rrr: false }))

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
  api.get('appVersion').mockImplementation(() => Promise.resolve('0.21.2'))
  api.get('getSettings').mockImplementation(() =>
    Promise.resolve({ ...defaultSettings, mycall: who.call, mygrid: 'EN52', preferRrr: who.rrr } as never),
  )
})
afterEach(cleanup)

async function rrrSwitch(): Promise<HTMLButtonElement> {
  renderPanel()
  fireEvent.click(await findPageRow('FT8 and FT4'))
  const span = (await screen.findAllByText('Roger with RRR (not RR73)')).find((n) => n.classList.contains('settings-label'))!
  return span.closest('.settings-field')!.querySelector<HTMLButtonElement>('button[role="switch"]')!
}

describe('Roger with RRR shows Tx4 as sent', () => {
  it('a compound call off the short list: on, disabled, and it says why', async () => {
    Object.assign(who, { call: 'KD9TAW/MM', rrr: false })
    const sw = await rrrSwitch()
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(sw.disabled).toBe(true)
    expect(sw.closest('.settings-field')!.textContent).toContain('KD9TAW/MM')
  })
  it("a plain call: the operator's switch, as set, and FT4's RR73 is named", async () => {
    Object.assign(who, { call: 'KD9TAW', rrr: false })
    const sw = await rrrSwitch()
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(sw.disabled).toBe(false)
    expect(sw.closest('.settings-field')!.textContent).toContain('FT4')
  })
  it('a compound call on the short list (KD9TAW/P) is the operator\'s switch too', async () => {
    Object.assign(who, { call: 'KD9TAW/P', rrr: true })
    const sw = await rrrSwitch()
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(sw.disabled).toBe(false)
  })
})
