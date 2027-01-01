// @vitest-environment jsdom
//
// The receive level and its sentence on the setup wizard's rig step, under the sound cards.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Settings } from '../types'
import { SetupWizard } from './SetupWizard'
import defaultSettings from './__fixtures__/defaultSettings.json'

const { CODEC, INPUTS } = vi.hoisted(() => {
  const CODEC = 'Microphone (USB Audio CODEC)'
  return { CODEC, INPUTS: [CODEC, 'Microphone (Webcam)'].map((name) => ({ name, label: name })) }
})
vi.mock('../api', () => ({
  detectRigs: vi.fn(() => Promise.resolve([])),
  discoverFlex: vi.fn(() => Promise.resolve([])),
  tciProbe: vi.fn(() => Promise.resolve({ host: '127.0.0.1', resolved: true, tried: [], found: null })),
  getAudioDevices: vi.fn(() => Promise.resolve({ input: INPUTS, output: [] })),
  getRigModels: vi.fn(() => Promise.resolve([])),
  getAllRigModels: vi.fn(() => Promise.resolve([])),
  probeCatPorts: vi.fn(() => Promise.resolve({ found: false, detail: '' })),
  addRadio: vi.fn(() => Promise.resolve(null)),
  getSettings: vi.fn(() => Promise.resolve({ radios: [] })),
  updateRadioProfile: vi.fn(() => Promise.resolve(null)),
  setTitleBarTheme: vi.fn(() => Promise.resolve()),
  getMeters: vi.fn(() => Promise.resolve({ rxLevel: 0.001, smeterDb: null, cwToneHz: null })),
  getRxLevelAdvice: vi.fn(() => Promise.resolve({ state: 'good', byGain: false })),
}))

afterEach(cleanup)

const words = () => document.querySelector('.rx-advice-words')?.textContent ?? null
async function rigStep(over: Partial<Settings>, props: Partial<Parameters<typeof SetupWizard>[0]> = {}) {
  render(
    <SetupWizard
      settings={{ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', rigModel: 1042, serialPort: 'COM5', audioIn: CODEC, ...over } as unknown as Settings}
      radio={{ rxLevel: 0.001, txEnabled: false, transmitting: false, rigMode: 'USB' }}
      onApply={() => {}}
      onTestCat={() => Promise.resolve({} as never)}
      onSkip={() => {}}
      rerun
      {...props}
    />,
  )
  fireEvent.click([...document.querySelectorAll('.wizard-dot')][1])
  await act(async () => void (await new Promise((done) => setTimeout(done, 50))))
}

describe("the receive level on the wizard's rig step", () => {
  it('stands under the sound cards, and keeps what was set on the way to RX Gain', async () => {
    const calls: string[] = []
    await rigStep({}, { onApply: () => calls.push('kept'), onOpenRxGain: () => calls.push('opened') })
    expect(words()).toBe('Good. Leave it as it is. A quiet band is not a fault.')
    expect(document.querySelector('.wizard-rxlevel [role="meter"]')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'RX Gain' }))
    expect(calls).toEqual(['kept', 'opened'])
  })

  it('has no way out of a first run', async () => {
    await rigStep({})
    expect(screen.queryByRole('button', { name: 'RX Gain' })).toBeNull()
  })

  it('says what to press when the input picked is not heard yet, and to pick one', async () => {
    await rigStep({ audioIn: '' })
    expect(words()).toBe("Nexus hears this computer's default input. Pick your radio's sound card above.")
    fireEvent.change(screen.getByLabelText('Audio in'), { target: { value: CODEC } })
    expect(words()).toBe('Press Test CAT to hear the input picked above.')
  })

  it('is not there over TCI, where no sound card is heard', async () => {
    await rigStep({ rigConn: 'tci' })
    expect(document.querySelector('.wizard-rxlevel')).toBeNull()
  })
})
