// @vitest-environment jsdom
//
// PTT METHOD VOX KEYS NOTHING, AND A TUNE START SAYS SO (operator decision, 2026-12-11), on every
// Tune button Nexus draws: the TX strip of the cockpits (`CockpitTxStrip`), FT's own strip
// (`OperateQsoStrip`) and the shell's second row on screens with no cockpit (`ShellBars`). Words
// only: the click calls its `onTune` exactly as before (the tone still plays, which is what the
// radio's VOX keys on). A stop of a running tune says nothing, nor does Tune while it is the Flex
// radio's own carrier, nor any method that sends a key (no `pttVox`).
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { render, cleanup, screen, fireEvent } from '@testing-library/react'
import { CockpitTxStrip } from './components/CockpitTxStrip'
import { OperateQsoStrip } from './components/OperateQsoStrip'
import { ChromeBars, QUIET_RADIO } from './shell/chrome.testkit'
import type { RadioStatus } from './types'
import { EN } from './i18n/en'
import { pushToast } from './toast'

vi.mock('./api', () => ({
  appVersion: vi.fn(() => Promise.resolve('0.0.0')),
  setFrequency: vi.fn(() => Promise.resolve(null)),
  haltTx: vi.fn(),
}))
vi.mock('./toast', async (original) => ({
  ...(await original<typeof import('./toast')>()),
  pushToast: vi.fn(),
}))

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  vi.mocked(pushToast).mockClear()
})

const VOX = EN['radio.ptt.voxKeysNothing']
const voxToasts = () => vi.mocked(pushToast).mock.calls.filter((c) => c[0] === VOX).length
const radio = (over: Partial<RadioStatus>) => ({ ...QUIET_RADIO, txEnabled: true, ...over }) as RadioStatus

const surfaces: [string, (r: RadioStatus, onTune: (on: boolean) => void) => void][] = [
  ['the cockpit TX strip', (r, onTune) => render(<CockpitTxStrip radio={r} onTune={onTune} onStopTx={() => {}} />)],
  [
    "FT's strip",
    (r, onTune) => {
      const noop = vi.fn()
      render(
        <OperateQsoStrip qso={null} radio={r} onSetMode={noop} onCallCq={noop} onResend={noop} onFreetext={noop}
          onLog={noop} onSetTxEnabled={noop} onSetTune={onTune} onAtuTune={noop} onAtuBypass={noop}
          onHaltTx={noop} onSetHoldTxFreq={noop} />,
      )
    },
  ],
  ['the shell row', (r, onTune) => render(<ChromeBars radio={r} onSetTune={onTune} />)],
]

describe('Tune under PTT Method VOX', () => {
  for (const [name, draw] of surfaces) {
    it(`${name}: a Tune start says VOX keys nothing, and still tunes as before`, () => {
      const onTune = vi.fn()
      draw(radio({ pttVox: true }), onTune)
      fireEvent.click(screen.getByRole('button', { name: 'Tune' }))
      expect(vi.mocked(pushToast)).toHaveBeenCalledWith(VOX, 'info', 5000)
      expect(voxToasts()).toBe(1)
      expect(onTune.mock.calls).toEqual([[true]])
    })

    it(`${name}: stopping a running tune says nothing`, () => {
      const onTune = vi.fn()
      draw(radio({ pttVox: true, tuning: true }), onTune)
      fireEvent.click(screen.getByRole('button', { name: 'Tune' }))
      expect(voxToasts()).toBe(0)
      expect(onTune.mock.calls).toEqual([[false]])
    })

    it(`${name}: CONTROL — CAT, RTS or DTR keying (no pttVox) says nothing`, () => {
      const onTune = vi.fn()
      draw(radio({}), onTune)
      fireEvent.click(screen.getByRole('button', { name: 'Tune' }))
      expect(voxToasts()).toBe(0)
      expect(onTune.mock.calls).toEqual([[true]])
    })
  }

  it("the Flex radio's own carrier keys the radio itself: nothing is said", () => {
    const onTune = vi.fn()
    render(<CockpitTxStrip radio={radio({ pttVox: true, flexTune: { txTimeoutMs: 0 } as never })} onTune={onTune} onStopTx={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Tune' }))
    expect(voxToasts()).toBe(0)
    expect(onTune.mock.calls).toEqual([[true]])
  })
})
