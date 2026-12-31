// @vitest-environment jsdom
//
// THE SETUP WIZARD'S FIRST PAGE ASKS FOR THE ANTENNA AND THE POWER, under the callsign and the grid. Every answer
// may stay blank, only what was answered is written, a gain Nexus filled in is never written as the operator's own,
// and a second run shows what is stored.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SetupWizard } from './SetupWizard'
import type { Settings } from '../types'

vi.mock('../api', () => ({
  importAdif: vi.fn(),
  detectRigs: vi.fn(() => Promise.resolve([])),
  discoverFlex: vi.fn(() => Promise.resolve([])),
  tciProbe: vi.fn(() => Promise.resolve({ host: '127.0.0.1', resolved: true, tried: [], found: null })),
  getAudioDevices: vi.fn(() => Promise.resolve({ input: [], output: [] })),
  getRigModels: vi.fn(() => Promise.resolve([])),
  getAllRigModels: vi.fn(() => Promise.resolve([])),
  probeCatPorts: vi.fn(() => Promise.resolve({ found: false, detail: 'no rig answered' })),
  addRadio: vi.fn(() => Promise.resolve(null)),
  getSettings: vi.fn(() => Promise.resolve({ radios: [] })),
  updateRadioProfile: vi.fn(() => Promise.resolve(null)),
  getCredentialsStatus: vi.fn(() => Promise.resolve([])),
}))
beforeEach(() => localStorage.clear())
afterEach(cleanup)

function open(settings: Partial<Settings> = {}) {
  const onApply = vi.fn()
  render(
    <SetupWizard
      settings={settings as Settings}
      onApply={onApply}
      onTestCat={vi.fn(() => Promise.resolve({} as never)) as never}
      onSkip={vi.fn()}
    />,
  )
  return onApply
}
const next = () => fireEvent.click(screen.getByRole('button', { name: /^Next/ }))
const type = () => screen.getByRole('combobox', { name: 'Antenna type' }) as HTMLSelectElement
const gain = () => screen.getByRole('spinbutton', { name: 'Antenna gain (dBi)' }) as HTMLInputElement
const power = () => screen.getByRole('spinbutton', { name: 'Station power (W)' }) as HTMLInputElement
const put = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })
/** Finish the wizard; the draft it writes. */
function finished(onApply: ReturnType<typeof vi.fn>) {
  for (let i = 0; i < 3; i++) next()
  fireEvent.click(screen.getByRole('button', { name: /^Finish/ }))
  return onApply.mock.calls[0][4]
}

describe('the first page asks for the antenna and the power', () => {
  it('offers the eight answers, Not sure first, and all three boxes blank', () => {
    open()
    expect([...type().options].map((o) => o.text)).toEqual([
      'Not sure', 'Dipole or inverted V', 'Vertical or ground plane', 'Yagi or other beam', 'Loop', 'End-fed wire', 'Magnetic loop', 'Other',
    ])
    expect([type().value, gain().value, power().value]).toEqual(['', '', ''])
  })

  it('never holds Next, and left blank it writes nothing', () => {
    const onApply = open()
    expect((screen.getByRole('button', { name: /^Next/ }) as HTMLButtonElement).disabled).toBe(false)
    expect(finished(onApply)).toStrictEqual({})
  })

  it('fills in the usual gain of a dipole and keeps it apart from a typed one', () => {
    const onApply = open()
    put(type(), 'dipole')
    expect(gain().value).toBe('2.15')
    expect(screen.getByText(/The usual gain for this type/)).toBeTruthy()
    put(power(), '100')
    expect(finished(onApply)).toStrictEqual({ antennaKind: 'dipole', antTypeGainDbi: 2.15, stationPowerW: 100 })
  })

  it.each(['vertical', 'yagi', 'endfed', 'magloop', 'other'])('%s has no single honest figure: the gain stays blank and says why', (kind) => {
    const onApply = open()
    put(type(), 'loop')
    expect(gain().value).toBe('3.3')
    put(type(), kind)
    expect(gain().value).toBe('')
    expect(screen.getByText(/Blank counts as 0/)).toBeTruthy()
    expect(finished(onApply)).toStrictEqual({ antennaKind: kind })
  })

  it('a gain changed by hand is the operator’s, and another type never replaces it', () => {
    const onApply = open()
    put(type(), 'dipole')
    put(gain(), '1.5')
    put(type(), 'loop')
    expect(gain().value).toBe('1.5')
    expect(screen.queryByText(/The usual gain for this type/)).toBeNull()
    expect(finished(onApply)).toStrictEqual({ antennaKind: 'loop', antTxGainDbi: 1.5, antGainAnswered: true })
  })

  it('a decimal can be typed through a 0, and a cleared gain stays cleared', () => {
    const onApply = open()
    put(type(), 'dipole')
    put(gain(), '0')
    expect(gain().value).toBe('0')
    put(gain(), '0.5')
    expect(gain().value).toBe('0.5')
    put(gain(), '')
    fireEvent.blur(gain())
    expect(gain().value).toBe('')
    expect(finished(onApply)).toStrictEqual({ antennaKind: 'dipole', antGainAnswered: true })
  })
})

describe('what stands under the gain', () => {
  const sent = () => screen.queryByText(/a gain you type here is sent/)

  it('says that a typed gain can be sent and a filled-in one is not, whatever the box holds', () => {
    open()
    expect(sent()?.textContent).toMatch(/Open Spotting Network.*Nexus filled in is not/)
    put(type(), 'dipole')
    expect(sent()).toBeTruthy()
    put(gain(), '6')
    fireEvent.blur(gain())
    expect(sent()).toBeTruthy()
    expect(sent()!.closest('[hidden]')).toBeNull()
  })

  it.each([['dipole', '2.15'], ['loop', '3.3']])('a %s with a cleared box is not said to have no usual gain, only that blank counts as 0', (kind, usual) => {
    open()
    put(type(), kind)
    expect(gain().value).toBe(usual)
    put(gain(), '')
    fireEvent.blur(gain())
    expect(screen.queryByText(/no usual gain/)).toBeNull()
    expect(screen.getByText('Blank counts as 0.')).toBeTruthy()
  })

  it('a type without one still says so', () => {
    open()
    put(type(), 'vertical')
    expect(screen.getByText(/no usual gain/)).toBeTruthy()
  })

  it('a typed 0 is an answer: another type fills nothing in over it', () => {
    const onApply = open()
    put(type(), 'dipole')
    put(gain(), '0')
    fireEvent.blur(gain())
    put(type(), 'loop')
    expect(gain().value).toBe('')
    expect(finished(onApply)).toStrictEqual({ antennaKind: 'loop', antGainAnswered: true })
  })
})

describe('run again', () => {
  const STORED = { antennaKind: 'yagi', antTxGainDbi: 7, antRxGainDbi: 3, antTypeGainDbi: 0, stationPowerW: 400 }

  it('shows what is stored and, untouched, writes nothing', () => {
    const onApply = open(STORED)
    expect([type().value, gain().value, power().value]).toEqual(['yagi', '7', '400'])
    expect(finished(onApply)).toStrictEqual({})
  })

  it('writes only the answer that changed', () => {
    const onApply = open(STORED)
    put(power(), '')
    expect(finished(onApply)).toStrictEqual({ stationPowerW: null })
  })

  it('a gain kept from the old RX box shows, says so, and is not written as a typed one', () => {
    const onApply = open({ antRxGainDbi: 6 })
    expect(gain().value).toBe('6')
    expect(screen.getByText(/from the RX box Nexus had before/)).toBeTruthy()
    put(type(), 'yagi')
    expect(gain().value).toBe('6')
    expect(finished(onApply)).toStrictEqual({ antennaKind: 'yagi' })
  })

  it('a cleared gain stays cleared with an old RX value kept', () => {
    const onApply = open(STORED)
    put(gain(), '')
    fireEvent.blur(gain())
    expect(gain().value).toBe('')
    expect(finished(onApply)).toStrictEqual({ antTxGainDbi: 0, antGainAnswered: true })
  })
})
