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

  it('is where the mode in use has it', () => {
    const ft710 = (mode: string | null) => rxControl(1049, 'Microphone (USB Audio Device)', mode)?.control
    expect(['PKTUSB', 'USB', 'FM', null].map(ft710)).toEqual(Array(4).fill('USB OUT LEVEL (RADIO SETTING)'))
    expect(ft710('CWR')).toBe('USB OUT LEVEL (CW SETTING)')
  })

  it('is not named where the manual gives it to another socket', () => {
    for (const model of [1035, 1040, 1042, 1044]) expect(rxControl(model, WINDOWS, 'PKTUSB')).toBeNull()
  })

  it('is not named for a radio with no manual here, or a card that is not the radio\'s own', () => {
    expect(rxControl(3070, WINDOWS, 'USB')).toBeNull()
    expect(rxControl(0, WINDOWS, null)).toBeNull()
    // An interface of its own, and the computer's default input.
    expect(rxControl(3073, 'Microphone (USB PnP Sound Device)', 'USB')).toBeNull()
    expect(rxControl(3073, ' ', 'USB')).toBeNull()
  })

  it('FM is every FM, the data mode too, where a closed squelch is silent', () => {
    expect(['FM', 'FMN', 'PKTFM', 'USB', 'PKTUSB', 'AM', null].map(isFm)).toEqual([true, true, true, false, false, false, false])
  })
})
