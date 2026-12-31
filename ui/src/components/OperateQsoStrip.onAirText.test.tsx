// @vitest-environment jsdom
//
// THE TX LINE NAMES THE OVER ON THE AIR UNTIL IT ENDS. The sequencer queues nothing behind our 73, so
// `qso.txNow` empties as the 73 starts and the line read "listening" while the radio sent it (a field
// report). The snapshot's `txOnAir` is the over going out; the queued one shows between overs.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { OperateQsoStrip } from './OperateQsoStrip'
import type { QsoStatus, RadioStatus } from '../types'

afterEach(cleanup)

const radio = { txEnabled: true, transmitting: true, tuning: false, holdTxFreq: false } as unknown as RadioStatus
const done = { running: true, cqRunning: false, state: 'Done', dxcall: 'W9XYZ', txNow: null, rxReport: -12, txCount: 1 } as unknown as QsoStatus

function line(qso: QsoStatus | null, txOnAir?: string | null, contest?: { state: string; txNow?: string | null }) {
  const { container } = render(
    <OperateQsoStrip
      qso={qso}
      contest={contest}
      txOnAir={txOnAir}
      radio={radio}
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
  return container.querySelector('.cq-now-msg')?.textContent
}

describe('the TX line', () => {
  it('names our 73 while it goes out, and listens once it has ended', () => {
    expect(line(done, 'W9XYZ K2DEF 73')).toBe('W9XYZ K2DEF 73')
    cleanup()
    expect(line(done)).toBe('— listening')
  })

  it('names the over on the air ahead of the one queued next', () => {
    expect(line({ ...done, state: 'CallingCq', txNow: 'CQ K2DEF FN31' }, 'W9XYZ K2DEF RR73')).toBe('W9XYZ K2DEF RR73')
    cleanup()
    expect(line({ ...done, state: 'CallingCq', txNow: 'CQ K2DEF FN31' })).toBe('CQ K2DEF FN31')
  })

  it("does the same for a contest's last over", () => {
    expect(line(null, 'W9XYZ K2DEF RR73', { state: 'Done', txNow: null })).toBe('W9XYZ K2DEF RR73')
  })
})
