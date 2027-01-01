import { describe, expect, it } from 'vitest'
import { isFm, rxControl } from './rxControl'

const WINDOWS = 'Microphone (USB Audio CODEC)'
const LINUX = 'plughw:CARD=CODEC,DEV=0 USB AUDIO CODEC'
/** The same chip as some computers list it: in capitals, with two spaces. */
const TWO_SPACES = 'Microphone (2- USB AUDIO  CODEC)'

describe("the control that sets a radio's receive level", () => {
  it('has the name its manual gives it, on the card inside the radio', () => {
    for (const card of [WINDOWS, LINUX, TWO_SPACES]) {
      expect(rxControl(3073, card, 'USB')).toEqual({ radio: 'IC-7300', control: 'ACC/USB AF Output Level (SET > Connectors)' })
    }
    expect(rxControl(3085, 'Microphone (IC-705)', null)?.control).toBe('AF Output Level (SET > Connectors > USB AF/IF Output)')
    expect(rxControl(2037, WINDOWS, null)).toEqual({ radio: 'TS-590SG', control: 'USB audio output level (menu 072)' })
    expect(rxControl(1049, 'Microphone (USB Audio Device)', 'CW')?.control).toBe('USB OUT LEVEL (CW SETTING)')
  })

  it('is the one of the mode in use where a radio has one for each', () => {
    const ftdx10 = (mode: string | null) => rxControl(1042, WINDOWS, mode)?.control
    expect(ftdx10('PKTUSB')).toBe('DATA OUT LEVEL (RADIO SETTING)')
    expect(ftdx10('USB')).toBe('SSB OUT LEVEL (RADIO SETTING)')
    expect(ftdx10('LSB')).toBe('SSB OUT LEVEL (RADIO SETTING)')
    expect(ftdx10('FM')).toBe('FM OUT LEVEL (RADIO SETTING)')
    expect(ftdx10('CWR')).toBe('CW OUT LEVEL (CW SETTING)')
    expect(ftdx10('RTTYR')).toBe('RTTY OUT LEVEL (RADIO SETTING)')
    // The mode not read: the part all of them share, never one of them.
    expect(ftdx10(null)).toBe('OUT LEVEL (RADIO SETTING)')
  })

  it('is not named for a radio with no manual here, or a card that is not the radio\'s own', () => {
    expect(rxControl(3070, WINDOWS, 'USB')).toBeNull()
    expect(rxControl(0, WINDOWS, null)).toBeNull()
    // An interface of its own, and the computer's default input.
    expect(rxControl(1042, 'Microphone (USB PnP Sound Device)', 'USB')).toBeNull()
    expect(rxControl(1042, ' ', 'USB')).toBeNull()
  })

  it('FM is every FM, the data mode too, where a closed squelch is silent', () => {
    expect(['FM', 'FMN', 'PKTFM', 'USB', 'PKTUSB', 'AM', null].map(isFm)).toEqual([true, true, true, false, false, false, false])
  })
})
