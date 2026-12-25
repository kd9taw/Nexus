// @vitest-environment jsdom
//
// AN UNKEY ALARM IN FT'S NOTE CELL CARRIES THE NOTES THAT WAIT IN ITS HOVER. In a narrow cell its short words ("TX MAY BE
// ON") stand alone, without the "+N" that opens the list (ftStrip.css), so the hover is where the rest is said.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, render, cleanup } from '@testing-library/react'
import { OperateQsoStrip } from './OperateQsoStrip'
import { setStatus } from '../status'
import { audioErrorLane } from '../features/audioError'
import type { RadioStatus } from '../types'

afterEach(() => {
  act(() => {
    setStatus('audio', null)
    setStatus('mic', null)
  })
  cleanup()
})

const n = vi.fn()
const draw = () =>
  render(
    <OperateQsoStrip qso={null} radio={{ txEnabled: true, filterWidthHz: 500 } as unknown as RadioStatus} onSetMode={n} onResend={n} onFreetext={n} />,
  ).container.querySelector('.ftstrip-note-words')!

describe('the note cell’s hover', () => {
  it('an unkey alarm: its full words, then every note that waits', () => {
    act(() => setStatus('audio', audioErrorLane('no answer', 'unkeyUnconfirmed')))
    const [first, ...rest] = (draw() as HTMLElement).title.split('\n')
    expect(first).toMatch(/^PTT OFF NOT CONFIRMED — /)
    expect(rest.join(' ')).toContain('500')
  })
  it('any other alarm: its own words, as ever (its "+N" is always there)', () => {
    act(() => setStatus('mic', { tier: 'critical', message: 'COMPUTER MIC', detail: 'busy' }))
    expect((draw() as HTMLElement).title).toBe('COMPUTER MIC — busy')
  })
})
