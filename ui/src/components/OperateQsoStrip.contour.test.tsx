// @vitest-environment jsdom
//
// A CONTOUR LEFT ON FOLLOWS THE OPERATOR INTO FT8 (#696), by the IF shift's rule. The radio keeps the contour set on the
// Phone screen, and Nexus never sends one in a DATA mode, so it never switches it off either. If the radio applies it in
// DATA too, FT8 hears through a dip or lift in its audio. The station reads the contour on every screen, so FT8's note
// cell says so while the radio reports it on: a quiet note, nothing sent, nothing moved.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'

import { OperateQsoStrip } from './OperateQsoStrip'
import type { QsoStatus, RadioStatus } from '../types'

afterEach(cleanup)

const qso = { running: false, state: 'Idle', dxcall: null, txNow: null } as unknown as QsoStatus
const RANGES = { freqRange: { min: 10, max: 3200, step: 1 }, levelRange: { min: -40, max: 20, step: 1 } }

function strip(radio: Partial<RadioStatus>, extra: Partial<Parameters<typeof OperateQsoStrip>[0]> = {}) {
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
      {...extra}
    />,
  )
}

const note = () => document.querySelector('[data-note="contour"]')

describe('FT8 says when the radio has its contour on', () => {
  it('a contour on is named, as a quiet note that says why', () => {
    strip({ contour: { on: true, freqHz: 800, levelDb: -15, ...RANGES } })
    expect(screen.getByText('Contour on')).toBeTruthy()
    expect(note()?.getAttribute('data-level')).toBe('info')
  })

  it('says nothing with it off, unread, or on a radio that has none', () => {
    for (const radio of [
      { contour: { on: false, freqHz: 800, levelDb: -15, ...RANGES } },
      { contour: { on: null, freqHz: null, levelDb: null, ...RANGES } },
      { contour: null },
      {},
    ]) {
      strip(radio)
      expect(note(), JSON.stringify(radio)).toBeNull()
      expect(screen.queryByText(/Contour/), JSON.stringify(radio)).toBeNull()
      cleanup()
    }
  })

  it('with an IF shift on as well, both are said: the shift first, the contour after it', () => {
    strip({ ifShiftHz: 600, contour: { on: true, freqHz: 800, levelDb: -15, ...RANGES } })
    expect(document.querySelector('[data-note]')?.getAttribute('data-note')).toBe('ifshift')
    fireEvent.click(document.querySelector('.ftstrip-note-more')!)
    const list = [...document.querySelectorAll('.ftstrip-note-list li')].map((li) => li.textContent)
    expect(list).toEqual(['IF shift +600 Hz', 'Contour on'])
  })
})

// Like the shift's, the contour note is a quiet info note at the end of the line: through a contest weekend it never
// pushes the contest chip (a control) or the no-credit caution off the strip.
describe('the contour note never outranks the contest', () => {
  const top = () => document.querySelector('[data-note]')?.getAttribute('data-note')

  it('the contest chip stays on the strip with the contour on', () => {
    strip({ contour: { on: true, freqHz: 800, levelDb: -15, ...RANGES } }, { contestChip: <button type="button">CONTEST CHIP</button> })
    expect(top()).toBe('contest')
    expect(screen.getByRole('button', { name: 'CONTEST CHIP' })).toBeTruthy()
  })

  it("the contest's no-credit caution stays on top with the contour on", () => {
    strip({ contour: { on: true, freqHz: 800, levelDb: -15, ...RANGES } }, { noCredit: { words: 'FT8 · no credit', title: 'FT8 earns no credit' } })
    expect(top()).toBe('nocredit')
  })
})
