// @vitest-environment jsdom
//
// SETTINGS ▸ PHONE: the switch of RADEV2's microphone level. On for a settings file from before it, it stands with the
// microphones, and it writes its own key and nothing else.
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
import { saveAll } from './settingsSave.testkit'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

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
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()),
}))

type Doc = Record<string, unknown>

/** A settings file from before the switch: the one a 1.17.0 station wrote (the file the
 *  rigctl tests in tempo-audio load, where its provenance is written down). */
const STORED_BY_1_17_0: Doc = JSON.parse(
  readFileSync(
    join(__dirname, '../../../crates/tempo-audio/tests/fixtures/settings-1.17.0-net-rigctl-clash.json'),
    'utf8',
  ),
)
let onDisk: Doc
const copy = (doc: Doc): Doc => JSON.parse(JSON.stringify(doc))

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
      activeRadioId={onDisk.activeRadio as number}
      radio={undefined}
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
  localStorage.clear()
  onDisk = copy(STORED_BY_1_17_0)
  api.get('getSettings').mockImplementation(() => Promise.resolve(copy(onDisk)))
  api.get('setSettings').mockImplementation((doc: Doc) => {
    onDisk = copy(doc)
    return Promise.resolve(null)
  })
  api.get('getRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getAllRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getSerialPortsDetailed').mockImplementation(() => Promise.resolve([]))
  api.get('getBandPlan').mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve([]))
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.17.0'))
  api.get('getDxccEntityNames').mockImplementation(() => Promise.resolve([]))
})
afterEach(cleanup)

const NAME = 'RADEV2: automatic microphone level'

async function save(): Promise<Doc> {
  await saveAll()
  await waitFor(() => expect(api.get('setSettings')).toHaveBeenCalled())
  return api.get('setSettings').mock.lastCall![0] as Doc
}

it('is on for an older file, and a click writes off and nothing else', async () => {
  renderPanel()
  fireEvent.click(await findPageRow('Phone'))
  const level = await screen.findByRole('switch', { name: NAME })
  expect(level.getAttribute('aria-checked')).toBe('true')
  expect(level.closest('fieldset')!.textContent).toContain('Microphone')
  const before = copy(onDisk)
  fireEvent.click(level)
  expect(screen.getByRole('switch', { name: NAME }).getAttribute('aria-checked')).toBe('false')
  const saved = await save()
  expect(saved.radev2MicLevel).toBe(false)
  const changed = Object.keys(before).filter((k) => JSON.stringify(saved[k]) !== JSON.stringify(before[k]))
  expect(changed).toEqual([])
})
