// @vitest-environment jsdom
//
// TUNE SAYS NOTHING UNDER PTT METHOD VOX (operator decision, 2026-12-11): Tune plays Nexus's tone,
// and under VOX that tone is what keys the radio, so a VOX station's Tune works and a notice would
// read as a fault. Only Phone's PTT press says that VOX keys nothing (PhoneCockpit.voxNote.test).
// Held on every Tune button Nexus draws: the TX strip of the cockpits (`CockpitTxStrip`), FT's own
// strip (`OperateQsoStrip`) and the shell's second row on screens with no cockpit (`ShellBars`).
// The click calls its `onTune` exactly as before, on a start and on a stop.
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
    it(`${name}: a Tune start says nothing, and tunes as before`, () => {
      const onTune = vi.fn()
      draw(radio({ pttVox: true }), onTune)
      fireEvent.click(screen.getByRole('button', { name: 'Tune' }))
      expect(voxToasts()).toBe(0)
      expect(onTune.mock.calls).toEqual([[true]])
    })

    it(`${name}: stopping a running tune says nothing, and stops as before`, () => {
      const onTune = vi.fn()
      draw(radio({ pttVox: true, tuning: true }), onTune)
      fireEvent.click(screen.getByRole('button', { name: 'Tune' }))
      expect(voxToasts()).toBe(0)
      expect(onTune.mock.calls).toEqual([[false]])
    })
  }
})
