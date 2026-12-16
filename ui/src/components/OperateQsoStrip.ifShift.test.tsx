// @vitest-environment jsdom
//
// A SHIFT LEFT ON FOLLOWS THE OPERATOR INTO FT8 (#674). The radio keeps the IF shift set on the Phone screen, and Nexus
// never sends one in a DATA mode, so it never puts it back either. If the radio applies that shift in DATA too, FT8
// hears through a moved filter. The station reads the shift on every screen, so FT8's note cell says so while it is
// not 0: a quiet note, nothing sent, nothing moved.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

import { OperateQsoStrip } from './OperateQsoStrip'
import type { QsoStatus, RadioStatus } from '../types'

afterEach(cleanup)

const qso = { running: false, state: 'Idle', dxcall: null, txNow: null } as unknown as QsoStatus

function strip(radio: Partial<RadioStatus>) {
  return render(
    <OperateQsoStrip
      qso={qso}
      radio={
        {
          txEnabled: false,
          tuning: false,
          holdTxFreq: false,
          sideband: 'USB',
          rigMode: 'PKTUSB',
          rigConfirmed: true,
          ifShiftRange: { minHz: -1200, maxHz: 1200, stepHz: 20 },
          ...radio,
        } as unknown as RadioStatus
      }
      onSetMode={vi.fn()}
      onCallCq={vi.fn()}
      onResend={vi.fn()}
      onFreetext={vi.fn()}
      onLog={vi.fn()}
      onSetTxEnabled={vi.fn()}
      onSetTune={vi.fn()}
      onHaltTx={vi.fn()}
      onSetHoldTxFreq={vi.fn()}
    />,
  )
}

const note = () => document.querySelector('[data-note="ifshift"]')

describe('FT8 says when the radio has an IF shift on', () => {
  it('a shift up or down is named with its sign, as a quiet note', () => {
    strip({ ifShiftHz: 600 })
    expect(screen.getByText('IF shift +600 Hz')).toBeTruthy()
    expect(note()?.getAttribute('data-level')).toBe('info')
    cleanup()
    strip({ ifShiftHz: -300 })
    expect(screen.getByText('IF shift −300 Hz')).toBeTruthy()
  })

  it('says nothing at 0, with the shift unknown, or on a radio that has none', () => {
    for (const radio of [{ ifShiftHz: 0 }, { ifShiftHz: null }, {}, { ifShiftHz: null, ifShiftRange: null }]) {
      strip(radio)
      expect(note(), JSON.stringify(radio)).toBeNull()
      expect(screen.queryByText(/IF shift/), JSON.stringify(radio)).toBeNull()
      cleanup()
    }
  })
})
