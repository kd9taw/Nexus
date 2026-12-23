// @vitest-environment jsdom
//
// THE TRANSMIT BANDWIDTH'S SECOND HOME: beside COMP in the transmit chain. The transmit strip's meters drop COMP and its
// buttons where the line is short, so the control stands here too, in a pane that never does. It is the same button, the same
// command and the same refusals as the strip's (TxMeters `TxBwButton`), and drawing it, or a snapshot arriving, sends nothing.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { PhoneCockpit } from './PhoneCockpit'
import * as api from '../api'
import { pushToast } from '../toast'
import type { AppSnapshot } from '../types'

vi.mock('../api', () => ({
  // The Phone cockpit reads the FM repeater shift from Settings — it is the only surface
  // that carries it, and the transmit contract will not state a frequency without it.
  getSettings: vi.fn(async () => ({})),
  setPtt: vi.fn(async () => ({})),
  setTxEnabled: vi.fn(async () => ({})),
  setRfPower: vi.fn(async () => {}),
  setMicGain: vi.fn(async () => {}),
  setNrLevel: vi.fn(async () => {}),
  setCompLevel: vi.fn(async () => {}),
  setNotchFreq: vi.fn(async () => {}),
  setAgc: vi.fn(async () => ({})),
  setScopeSpan: vi.fn(async () => ({})),
  setScopeRef: vi.fn(async () => {}),
  setFlexPanSpan: vi.fn(async () => ({})),
  setFlexPanRef: vi.fn(async () => ({})),
  startQsoRecording: vi.fn(async () => ({})),
  stopQsoRecording: vi.fn(async () => ({})),
  setTune: vi.fn(async () => ({})),
  haltTx: vi.fn(async () => ({})),
  setFrequency: vi.fn(async () => ({})),
  setSplit: vi.fn(async () => ({})),
  setRigFunc: vi.fn(async () => ({})),
  setTxBw: vi.fn(async () => ({})),
  setSidebandOverride: vi.fn(async () => ({})),
  setFilterWidth: vi.fn(async () => ({})),
  openPanelWindow: vi.fn(async () => {}),
}))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
// Not what this file is about.
vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./VoiceKeyer', () => ({ VoiceKeyer: () => <div data-testid="vk-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))


afterEach(cleanup)

/** A Phone snapshot with the radio reporting exactly what is given. */
function snapWith(radio: Record<string, unknown>): AppSnapshot {
  return {
    mycall: 'KD9TAW',
    mygrid: 'EN52',
    radio: {
      dialMhz: 14.2,
      band: '20m',
      sideband: 'USB',
      catOk: true,
      transmitting: false,
      txEnabled: false,
      txAllowed: true,
      slot: 0,
      nextSlotMs: 0,
      ...radio,
    },
    link: {},
    qso: {},
    stations: [],
    conversations: [],
  } as unknown as AppSnapshot
}

const mount = (radio: Record<string, unknown>) =>
  render(<PhoneCockpit snap={snapWith(radio)} theme="dark" />)

const STEPS = ['WIDE', 'MID', 'NAR']
const all = () => screen.queryAllByRole('button', { name: /^SSB transmit bandwidth/ }) as HTMLButtonElement[]
/** The chain's button: the one outside the meters. */
const chain = () => all().find((b) => b.closest('.ph-chain') && !b.closest('.ph-txmeters'))
const meters = () => all().find((b) => b.closest('.ph-txmeters'))
/** Every command that writes to the radio or the transmitter. */
const writes = () => Object.entries(api).filter(([k, f]) => /^(set|halt|start|stop)/.test(k) && vi.isMockFunction(f) && f.mock.calls.length > 0).map(([k]) => k)

describe('the transmit bandwidth beside COMP in the transmit chain', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('stands right after COMP and shows the step the radio reported', () => {
    mount({ compLevel: 0.4, comp: true, txBw: 'MID', txBwSteps: STEPS })
    const b = chain()!
    expect(b.textContent).toBe('MID')
    const items = [...b.closest('.ph-chain')!.querySelectorAll('.ph-chain-item')]
    expect(items.indexOf(b.closest('.ph-chain-item')!)).toBe(items.findIndex((i) => i.getAttribute('data-chain') === 'COMPLVL') + 1)
    expect(meters(), 'the strip keeps its own').toBeTruthy()
  })

  it('one click sends the radio\'s next step, by the one command, and wraps', () => {
    const r = mount({ txBw: 'MID', txBwSteps: STEPS })
    fireEvent.click(chain()!)
    expect(vi.mocked(api.setTxBw).mock.calls).toEqual([['NAR']])
    r.rerender(<PhoneCockpit snap={snapWith({ txBw: 'NAR', txBwSteps: STEPS })} theme="dark" />)
    fireEvent.click(chain()!)
    expect(vi.mocked(api.setTxBw).mock.calls).toEqual([['NAR'], ['WIDE']])
    expect(writes()).toEqual(['setTxBw'])
  })

  it('drawing it sends nothing: not the first draw, not a snapshot, not a key, not the step changing at the radio', () => {
    const r = mount({ txBw: 'MID', txBwSteps: STEPS })
    const before = writes()
    for (const radio of [{ txBw: 'MID' }, { txBw: 'NAR' }, { txBw: 'NAR', rigKeyed: true }, { txBw: null }, { txBw: 'WIDE' }]) {
      r.rerender(<PhoneCockpit snap={snapWith({ txBwSteps: STEPS, ...radio })} theme="dark" />)
    }
    expect(chain()!.textContent).toBe('WIDE')
    fireEvent.focus(chain()!)
    fireEvent.mouseOver(chain()!)
    fireEvent.wheel(chain()!, { deltaY: 100 })
    expect(api.setTxBw).not.toHaveBeenCalled()
    expect(writes()).toEqual(before)
  })

  it.each([['keyed at the radio', { rigKeyed: true }], ['an over of ours', { transmitting: true }], ['any other owner of the transmitter', { txBusyReason: 'Tuning' }]])('refused on the air, as the strip\'s is, and says so: %s', (_, radio) => {
    mount({ txBw: 'MID', txBwSteps: STEPS, ...radio })
    for (const b of [chain()!, meters()!]) {
      expect(b.disabled).toBe(true)
      expect(b.title).toMatch(/^Not while transmitting/)
      fireEvent.click(b)
    }
    expect(api.setTxBw).not.toHaveBeenCalled()
  })

  it('is not drawn for a radio that has read no step back, or has only one', () => {
    mount({ compLevel: 0.4, txBwSteps: STEPS })
    expect(all()).toEqual([])
    cleanup()
    mount({ compLevel: 0.4, txBw: 'WIDE', txBwSteps: ['WIDE'] })
    expect(all()).toEqual([])
  })

  it('a refusal from the station is said', async () => {
    vi.mocked(api.setTxBw).mockRejectedValueOnce('Not while transmitting')
    mount({ txBw: 'MID', txBwSteps: STEPS })
    fireEvent.click(chain()!)
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith('Not while transmitting', 'error'))
  })
})
