// @vitest-environment jsdom
// #768: AN IC-7300 OPERATOR WAS TOLD HIS RADIO HAS NO NOTCH. An Icom reports where its notch knob
// stands (`notchPos`, 0 to 1) and no frequency, so the frequency slider had nothing to show and
// the pane's foot line read "Not on this radio: IF SHIFT · NOTCH · CONTOUR".
//
// Pinned here: a radio that reports a position gets the NOTCH row as a position, never in Hz; the
// slider reaches every one of the radio's 256 positions and sends the one it was put on; a radio
// that reports Hz keeps the Hz row; and the foot line says what NEXUS does not control instead of
// what the radio lacks.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { PhoneCockpit } from './PhoneCockpit'
import { setNotchFreq, setNotchPos } from '../api'
import { pushToast } from '../toast'
import type { AppSnapshot } from '../types'

vi.mock('../api', () => ({
  getSettings: vi.fn(async () => ({})),
  setPtt: vi.fn(async () => ({})),
  setNotchFreq: vi.fn(async () => {}),
  setNotchPos: vi.fn(async () => undefined),
}))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div /> }))
vi.mock('./VoiceKeyer', () => ({ VoiceKeyer: () => <div /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

const snapWith = (radio: Record<string, unknown>): AppSnapshot =>
  ({
    mycall: 'W9XYZ',
    mygrid: 'EN37',
    activeRadioId: 0,
    radio: {
      dialMhz: 14.2, band: '20m', sideband: 'USB', catOk: true, transmitting: false, txEnabled: false,
      txAllowed: true, slot: 0, nextSlotMs: 0, ...radio,
    },
    link: {}, qso: {}, stations: [], conversations: [],
  }) as unknown as AppSnapshot

/** What an IC-7300 reports about its receiver: both notch switches and the knob, no Hz. */
const ICOM = { notch: false, manualNotch: true, notchPos: 128 / 255, notchFreqHz: null }
const mount = (radio: Record<string, unknown>) => render(<PhoneCockpit snap={snapWith(radio)} theme="dark" />)
const position = () => screen.queryByLabelText('Manual notch position') as HTMLInputElement | null
const hertz = () => screen.queryByLabelText('Manual notch frequency in hertz')
const foot = () => document.querySelector('[data-pane="receiver"] .ph-chain-absent')?.textContent ?? ''

describe('#768: the notch of a radio that reports a position', () => {
  it('is offered as a position, not in Hz, and is not named at the foot', () => {
    mount(ICOM)
    expect(position()?.value).toBe('128')
    expect([position()?.min, position()?.max, position()?.step]).toEqual(['0', '255', '1'])
    expect(position()?.getAttribute('aria-valuetext')).toBe('50%')
    expect(document.querySelector('[data-chain="NOTCHF"]')?.textContent).toContain('50%')
    expect(hertz(), 'no figure in Hz is claimed').toBeNull()
    expect(foot()).not.toContain('NOTCH')
  })

  it('sends the position it was put on, and nothing before that', () => {
    mount(ICOM)
    expect(setNotchPos).not.toHaveBeenCalled()
    fireEvent.change(position()!, { target: { value: '131' } })
    expect(vi.mocked(setNotchPos).mock.calls).toEqual([[131 / 255]])
    expect(setNotchFreq).not.toHaveBeenCalled()
  })

  it('follows the radio, also by one position', () => {
    const { rerender } = mount(ICOM)
    rerender(<PhoneCockpit snap={snapWith({ ...ICOM, notchPos: 129 / 255 })} theme="dark" />)
    expect(position()?.value).toBe('129')
  })

  it('goes back to the radio’s position when the station refuses one, and says so', async () => {
    vi.mocked(setNotchPos).mockRejectedValueOnce(new Error('no link'))
    mount(ICOM)
    fireEvent.change(position()!, { target: { value: '10' } })
    await waitFor(() => expect(position()?.value).toBe('128'))
    expect(vi.mocked(pushToast).mock.calls[0]?.[1]).toBe('error')
  })

  it('is dead on FM with its reason, like the Hz one', () => {
    mount({ ...ICOM, sidebandOverride: 'FM' })
    expect(position()?.disabled).toBe(true)
    expect(document.querySelector('[data-chain="NOTCHF"] .ph-unavail')).not.toBeNull()
  })

  // Xiegu's own table has a G90, X5105 and X108G answer every level they do not have with 0000, so a
  // position alone is no proof of a notch. A switch for one is.
  it('is not offered on a number alone: a radio that reports no notch switch gets no row', () => {
    mount({ notchPos: 0, notchFreqHz: null, notch: null, manualNotch: null, nb: false, squelch: 0 })
    expect(position()).toBeNull()
    expect(document.querySelector('[data-chain="NOTCHF"]')).toBeNull()
    expect(foot()).toMatch(/ NOTCH( |$)/)
  })

  it.each([
    ['only the manual notch', { manualNotch: false, notch: null }],
    ['only the auto notch', { manualNotch: null, notch: false }],
  ])('is offered when the radio reports %s switch, on or off', (_, switches) => {
    mount({ ...switches, notchPos: 128 / 255, notchFreqHz: null })
    expect(position()?.disabled).toBe(false)
    expect(foot()).not.toMatch(/ NOTCH( |$)/)
  })

  it('CONTROL: a radio that reports Hz needs no switch for its row', () => {
    mount({ notchFreqHz: 1200, notch: null, manualNotch: null })
    expect(hertz()).not.toBeNull()
  })

  it('CONTROL: a radio that reports Hz keeps its Hz row', () => {
    mount({ notchFreqHz: 1200, manualNotch: true })
    expect(hertz()).not.toBeNull()
    expect(position()).toBeNull()
  })
})

describe('#768: the foot line', () => {
  it('says what Nexus does not control, and does not say the radio lacks it', () => {
    mount({ ...ICOM, nb: false, nr: false })
    expect(foot()).toContain('Not controlled from Nexus on this radio: ')
    expect(foot()).toContain('IF SHIFT')
  })
})
