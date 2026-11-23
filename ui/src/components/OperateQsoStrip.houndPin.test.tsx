// @vitest-environment jsdom
//
// THE HOUND BADGE IS NEVER FOLDED AWAY. The note cell shows its top entry and folds the rest behind "+N"; an alarm
// outranks every note, so with one up the HOUND badge went behind the "+N" and Hound, which changes what the
// sequencer sends, could be on with nothing on screen saying so. The badge is pinned beside whatever is on top.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { OperateQsoStrip } from './OperateQsoStrip'
import type { QsoStatus, RadioStatus } from '../types'

afterEach(cleanup)

const radio = { txEnabled: true, tuning: false, holdTxFreq: false } as unknown as RadioStatus
const badge = <span className="cockpit-specialop-badge hound">HOUND</span>

function el(alarms: { id: number; text: string; radioId: number; radioName: string; atMs: number }[]) {
  return (
    <OperateQsoStrip
      qso={null as unknown as QsoStatus}
      radio={radio}
      alarms={alarms as never}
      specialOpBadge={badge}
      onSetMode={vi.fn()}
      onCallCq={vi.fn()}
      onResend={vi.fn()}
      onFreetext={vi.fn()}
      onLog={vi.fn()}
      onSetTxEnabled={vi.fn()}
      onSetTune={vi.fn()}
      onHaltTx={vi.fn()}
      onSetHoldTxFreq={vi.fn()}
    />
  )
}

describe('the HOUND badge in the strip', () => {
  it('stands as the note when nothing outranks it, once', () => {
    const { container } = render(el([]))
    const note = container.querySelector('.ftstrip-note')!
    expect(note.getAttribute('data-note')).toBe('hound')
    expect(note.querySelectorAll('.cockpit-specialop-badge')).toHaveLength(1)
  })

  it('stays on screen beside an alarm on top, not behind its "+N"', () => {
    const { container } = render(el([{ id: 7, text: 'SWR high', radioId: 1, radioName: 'IC-7300', atMs: Date.UTC(2026, 10, 22, 12) }]))
    const note = container.querySelector('.ftstrip-note')!
    expect(note.getAttribute('data-level')).toBe('alarm')
    expect(note.querySelector('.ftstrip-note-pin .cockpit-specialop-badge')).not.toBeNull()
  })
})
