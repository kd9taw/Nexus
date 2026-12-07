// @vitest-environment jsdom
//
// A COMPUTER DRIVING A STATION HOLDS ITS PTT BY RE-ASSERTING IT. Each `set_ptt` on from this
// screen is one hold of a held press on the station's Stop road (client mode), so while the PTT is
// down the screen's own timer sends one every 100 ms, as the stream page's does, and the release
// stops it: the station ends the press 200 ms after the last, so a hung screen cannot leave its
// over on the air. Lock is the same press, re-asserted with no finger on PTT (`hold_ptt_lock`)
// until PTT is clicked again; "Still talking?" shows when the hold's answer asks it, and K or its
// button answers on the next hold. A press the station refused or ended (the Lock's cap among
// them) reads Over ended until it is let go. CONTROL: at the shack's own screen one press is one
// call, and the shack's Lock keys with `set_ptt` as it always has.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { PhoneCockpit } from './PhoneCockpit'
import type { AppSnapshot } from '../types'
import { EN } from '../i18n/en'

const { setPtt, holdPttLock, pushToast, driving } = vi.hoisted(() => ({
  setPtt: vi.fn(async (_on: boolean) => ({})),
  holdPttLock: vi.fn(async (_stillTalking: boolean): Promise<{ ask: boolean; leftMs?: number }> => ({ ask: false })),
  pushToast: vi.fn(),
  driving: { value: true },
}))

vi.mock('../api', () => ({
  getSettings: vi.fn(async () => ({})),
  setPtt,
  holdPttLock,
  setTxEnabled: vi.fn(async () => ({})),
  setRfPower: vi.fn(async () => {}),
  setMicGain: vi.fn(async () => {}),
  setNrLevel: vi.fn(async () => {}),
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
  setSidebandOverride: vi.fn(async () => ({})),
  setFilterWidth: vi.fn(async () => ({})),
  openPanelWindow: vi.fn(async () => {}),
}))
vi.mock('../toast', () => ({
  pushToast,
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('../features/durableStore', async (actual) => ({
  ...(await actual<typeof import('../features/durableStore')>()),
  drivesAnotherStation: () => driving.value,
}))

vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./VoiceKeyer', () => ({ VoiceKeyer: () => <div data-testid="vk-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

beforeEach(() => {
  vi.useFakeTimers()
  driving.value = true
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  setPtt.mockReset()
  setPtt.mockImplementation(async () => ({}))
  holdPttLock.mockReset()
  holdPttLock.mockImplementation(async () => ({ ask: false }))
  pushToast.mockClear()
})

function makeSnap(): AppSnapshot {
  return {
    mycall: 'KD9TAW',
    radio: {
      dialMhz: 14.2,
      band: '20m',
      catOk: true,
      sideband: 'USB',
      sidebandOverride: null,
      rigMode: 'USB',
      transmitting: false,
      txEnabled: true,
      txAllowed: true,
      qsoRecording: false,
      rfPower: null,
      micGain: null,
      nrLevel: 0.3,
      agc: 'fast',
      nb: true,
      nr: true,
      notch: null,
      comp: null,
      vox: null,
      filterWidthHz: null,
      splitTxMhz: null,
      smeterDb: null,
      rxLevel: 0,
      phoneSegLo: null,
      phoneSegHi: null,
    },
  } as unknown as AppSnapshot
}

const renderPhone = () =>
  render(<PhoneCockpit snap={makeSnap()} theme="dark" onWorkSpot={() => {}} spots={[]} />)

const ptt = () => document.querySelector('.ph-ptt') as HTMLButtonElement
const holds = () => setPtt.mock.calls.filter(([on]) => on === true).length

async function step(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms)
  })
}

describe('the Phone PTT on a computer driving a station', () => {
  it('re-asserts the press every 100 ms from its own timer while held, and stops at the release', async () => {
    renderPhone()
    await act(async () => {
      fireEvent.pointerDown(ptt())
    })
    expect(holds(), 'the first hold goes at the press').toBe(1)
    await step(350)
    expect(holds()).toBe(4)
    await act(async () => {
      fireEvent.pointerUp(ptt())
    })
    expect(setPtt).toHaveBeenLastCalledWith(false)
    await step(500)
    expect(holds(), 'a hold after the release').toBe(4)
    expect(ptt().textContent).toMatch(/PUSH TO TALK/)
  })

  it('a press the station refused or ended stops re-asserting and reads Over ended until let go', async () => {
    const words = EN['client.refused.pressEnded']
    setPtt.mockImplementation(async (on: boolean) => {
      if (on) throw words
      return {}
    })
    renderPhone()
    await act(async () => {
      fireEvent.pointerDown(ptt())
    })
    await step(10)
    // Lock off: letting go is what clears it, so the words say release — by text and by name.
    expect(ptt().textContent).toBe('Over ended — release PTT')
    expect(screen.getByRole('button', { name: 'Over ended — release PTT' })).toBe(ptt())
    expect(pushToast).toHaveBeenCalledWith(words, 'info', 4000)
    await step(500)
    expect(holds(), 'it kept re-asserting a press that ended').toBe(1)
    await act(async () => {
      fireEvent.pointerUp(ptt())
    })
    expect(ptt().textContent).toMatch(/PUSH TO TALK/)
    setPtt.mockImplementation(async () => ({}))
    await act(async () => {
      fireEvent.pointerDown(ptt())
    })
    await step(250)
    expect(holds(), 'a new press after the release').toBe(4)
    expect(ptt().textContent).toMatch(/ON AIR|Armed/)
  })

  const lockOn = async () => {
    await act(async () => {
      fireEvent.click(document.querySelector('.ph-lock input') as HTMLInputElement)
    })
  }
  const click = async () => {
    await act(async () => {
      fireEvent.pointerDown(ptt())
      fireEvent.pointerUp(ptt())
    })
  }
  const lockHolds = () => holdPttLock.mock.calls.length

  it('Lock is the same held press, re-asserted every 100 ms with no finger, until PTT is clicked again', async () => {
    renderPhone()
    await lockOn()
    await click()
    expect(lockHolds(), 'the first hold goes at the click').toBe(1)
    await step(350)
    expect(lockHolds(), 'held with no finger on PTT').toBe(4)
    expect(holdPttLock.mock.calls.every(([still]) => still === false)).toBe(true)
    expect(holds(), 'never the PTT command').toBe(0)
    expect(ptt().textContent).toMatch(/ON AIR|Armed/)
    expect(pushToast).not.toHaveBeenCalledWith(EN['phone.tx.remoteLock'], 'info', 4000)
    await click()
    expect(setPtt).toHaveBeenLastCalledWith(false)
    await step(500)
    expect(lockHolds(), 'a hold after the Lock was let go').toBe(4)
    expect(ptt().textContent).toMatch(/PUSH TO TALK/)
  })

  it('asks "Still talking?" when the hold says so, and K answers on the next hold', async () => {
    holdPttLock.mockImplementation(async () => ({ ask: true, leftMs: 14_200 }))
    renderPhone()
    await lockOn()
    await click()
    await step(10)
    const plate = () => document.querySelector('.ph-still-talking')
    expect(plate()?.textContent).toContain(EN['phone.lock.stillTalking'].replace('{{seconds}}', '15'))
    holdPttLock.mockImplementation(async () => ({ ask: false }))
    await act(async () => {
      fireEvent.keyDown(window, { code: 'KeyK', key: 'k' })
    })
    expect(plate(), 'answered').toBeNull()
    await step(100)
    expect(holdPttLock).toHaveBeenLastCalledWith(true)
    await step(100)
    expect(holdPttLock, 'one answer, one hold').toHaveBeenLastCalledWith(false)
  })

  it('the button answers too, and Space or Enter on PTT still unkeys while asked', async () => {
    holdPttLock.mockImplementation(async () => ({ ask: true, leftMs: 5_000 }))
    renderPhone()
    await lockOn()
    await click()
    await step(10)
    await act(async () => {
      fireEvent.click(document.querySelector('.ph-still-talking button') as HTMLButtonElement)
    })
    await step(100)
    expect(holdPttLock).toHaveBeenLastCalledWith(true)
    await step(10)
    expect(document.querySelector('.ph-still-talking'), 'asked again by the hold').not.toBeNull()
    await act(async () => {
      fireEvent.keyDown(ptt(), { key: 'Enter', code: 'Enter' })
    })
    expect(setPtt).toHaveBeenLastCalledWith(false)
    const after = lockHolds()
    await step(500)
    expect(lockHolds(), 'let go').toBe(after)
    expect(document.querySelector('.ph-still-talking')).toBeNull()
  })

  it('a Lock ended at its cap stops re-asserting, says why, and reads Over ended until clicked', async () => {
    const words = EN['client.refused.lockCapped']
    holdPttLock.mockImplementation(async () => {
      throw words
    })
    renderPhone()
    await lockOn()
    await click()
    await step(10)
    expect(pushToast).toHaveBeenCalledWith(words, 'info', 4000)
    // Lock on: a release does nothing and the next press unkeys, so the words name the press.
    expect(ptt().textContent).toBe('Over ended — press PTT to unkey')
    expect(screen.getByRole('button', { name: 'Over ended — press PTT to unkey' })).toBe(ptt())
    await step(500)
    expect(lockHolds(), 'it kept re-asserting a Lock that ended').toBe(1)
    await click()
    expect(setPtt).toHaveBeenLastCalledWith(false)
    expect(ptt().textContent).toMatch(/PUSH TO TALK/)
  })

  // UNTICKING LOCK LETS GO OF THE PRESS AND LEAVES PTT IDLE. The untick unkeys (the Lock's own
  // cleanup sends set_ptt off), so the button must say so: no "release PTT" over a press nobody
  // holds, and nothing keys again until a new press — which is then an ordinary press.
  const lockOff = lockOn
  const keysSince = (n: number) => setPtt.mock.calls.slice(n).filter(([on]) => on === true).length

  it('unticking Lock in the Over ended state leaves PTT idle and keys nothing until a new press', async () => {
    holdPttLock.mockImplementation(async () => {
      throw EN['client.refused.lockCapped']
    })
    renderPhone()
    await lockOn()
    await click()
    await step(10)
    expect(ptt().textContent).toBe('Over ended — press PTT to unkey')
    const before = setPtt.mock.calls.length
    await lockOff()
    expect(ptt().textContent).toBe('PUSH TO TALK')
    expect(screen.getByRole('button', { name: 'PUSH TO TALK' })).toBe(ptt())
    await step(500)
    expect(keysSince(before), 'a key-down with no press').toBe(0)
    expect(lockHolds(), 'a Lock hold after the untick').toBe(1)
    // The next press is a fresh held press, and its release unkeys.
    await act(async () => {
      fireEvent.pointerDown(ptt())
    })
    expect(keysSince(before)).toBe(1)
    expect(ptt().textContent).toMatch(/ON AIR — release to stop|Armed/)
    await act(async () => {
      fireEvent.pointerUp(ptt())
    })
    expect(setPtt).toHaveBeenLastCalledWith(false)
    expect(ptt().textContent).toBe('PUSH TO TALK')
  })

  it('after unticking Lock in the Over ended state, a press at the shack’s own screen reads ON AIR', async () => {
    holdPttLock.mockImplementation(async () => {
      throw EN['client.refused.lockCapped']
    })
    const { rerender } = renderPhone()
    await lockOn()
    await click()
    await step(10)
    await lockOff()
    // The station is handed back: this screen keys its own rig now, and the old ending is gone.
    driving.value = false
    rerender(<PhoneCockpit snap={makeSnap()} theme="dark" onWorkSpot={() => {}} spots={[]} />)
    await act(async () => {
      fireEvent.pointerDown(ptt())
    })
    expect(setPtt).toHaveBeenLastCalledWith(true)
    expect(ptt().textContent).toBe('ON AIR — release to stop')
  })

  it('unticking Lock while keyed under Lock unkeys and stays unkeyed', async () => {
    renderPhone()
    await lockOn()
    await click()
    await step(250)
    expect(ptt().textContent).toMatch(/ON AIR — press again to stop|Armed/)
    const held = lockHolds()
    const before = setPtt.mock.calls.length
    await lockOff()
    expect(setPtt).toHaveBeenLastCalledWith(false)
    expect(ptt().textContent).toBe('PUSH TO TALK')
    await step(500)
    expect(lockHolds(), 'a Lock hold after the untick').toBe(held)
    expect(keysSince(before), 'a key-down with no press').toBe(0)
  })

  it('at the shack’s own screen, unticking Lock while keyed unkeys and stays unkeyed', async () => {
    driving.value = false
    renderPhone()
    await lockOn()
    await click()
    expect(ptt().textContent).toBe('ON AIR — press again to stop')
    const before = setPtt.mock.calls.length
    await lockOff()
    expect(setPtt).toHaveBeenLastCalledWith(false)
    expect(ptt().textContent).toBe('PUSH TO TALK')
    await step(500)
    expect(keysSince(before), 'a key-down with no press').toBe(0)
    // A plain press-and-release now is an ordinary held press: one key-down, then the unkey.
    await click()
    expect(keysSince(before)).toBe(1)
    expect(setPtt).toHaveBeenLastCalledWith(false)
    expect(ptt().textContent).toBe('PUSH TO TALK')
  })

  it('control: the shack’s own Lock keys with set_ptt as it always has', async () => {
    driving.value = false
    renderPhone()
    await lockOn()
    await click()
    await step(350)
    expect(holds()).toBe(1)
    expect(lockHolds()).toBe(0)
    await click()
    expect(setPtt).toHaveBeenLastCalledWith(false)
  })

  it('control: at the shack’s own screen one press is one call', async () => {
    driving.value = false
    renderPhone()
    await act(async () => {
      fireEvent.pointerDown(ptt())
    })
    await step(350)
    expect(holds()).toBe(1)
  })
})
