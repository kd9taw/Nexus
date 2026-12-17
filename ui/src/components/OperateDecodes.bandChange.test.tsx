// @vitest-environment jsdom
//
// #684 — WHAT A BAND OR MODE CHANGE DOES TO THE DECODE PANES (operator ruling 2026-12-17, "Match
// WSJT-X"). WSJT-X keeps Band Activity and Rx Frequency across a band change unless Settings ▸
// General ▸ "Erase decodes after band change" is ticked (default off), and a mode change erases
// nothing. The rows kept are marked with the band they were heard on, and none of them can be
// worked: a double-click, Ctrl or Alt on one does nothing, as on the period a change catches
// decoding (OperateDecodes.heardBefore.test.tsx).
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, screen } from '@testing-library/react'
import { OperateDecodes } from './OperateDecodes'
import { noteEraseDecodesAfterBandChange } from '../decodeHistory'
import type { DecodeRow, Tier } from '../types'

afterEach(() => {
  cleanup()
  noteEraseDecodesAfterBandChange(false)
})

function row(message: string, freqHz: number, tier: Tier = 'FT8'): DecodeRow {
  return {
    from: message.split(' ')[1],
    snr: -10,
    dtSec: 0.1,
    freqHz,
    message,
    isCq: true,
    directedToMe: false,
    worked: false,
    tier,
    rv: -1,
  }
}

const old = row('CQ W9XYZ EN52', 1200)
const live = row('CQ JA1XYZ PM95', 900)

/** A pane heard on 20 m FT8 at slot 11 (the period that started at 00:02:30). */
function pane() {
  const onCall = vi.fn()
  const onSelectDecode = vi.fn()
  const onSetRx = vi.fn()
  const onToggleIgnore = vi.fn()
  const fixed = { rxOffsetHz: 1500, harqRescues: 0, onCall, onSelectDecode, onSetRx, onToggleIgnore }
  const view = render(<OperateDecodes decodes={[old]} slot={11} band="20m" tier="FT8" {...fixed} />)
  const change = (band: string, tier: Tier, decodes: DecodeRow[], slot: number) =>
    view.rerender(<OperateDecodes decodes={decodes} slot={slot} band={band} tier={tier} {...fixed} />)
  const rowFor = (message: string) =>
    [...view.container.querySelectorAll<HTMLElement>('.decode-row')].find((r) => r.textContent?.includes(message))
  return { onCall, onSelectDecode, onSetRx, onToggleIgnore, change, rowFor }
}

describe('a band change, "Erase decodes after band change" off (the default)', () => {
  it('keeps the row, marked as heard on the band left, under a separator naming it', () => {
    const { change, rowFor } = pane()
    // The station's live feed is empty after the change (the engine clears it): the row stays.
    change('40m', 'FT8', [], 11)
    const kept = rowFor('CQ W9XYZ EN52')
    expect(kept, 'the old band row is still shown').toBeDefined()
    expect(kept!.classList.contains('heard')).toBe(true)
    expect(kept!.querySelector('.decode-marker-heard')?.textContent).toBe('20m · FT8')
    expect(kept!.title).toBe(
      'Heard on 20m FT8 before the band or mode change. Shown only: it cannot be worked from here.',
    )
    const sep = screen.getByRole('separator', { name: 'Period 000230 UTC, heard on 20m FT8 before the change' })
    expect(sep.textContent).toBe('00023020m · FT8')
  })

  it('a kept row calls nobody: double-click, Ctrl and Alt do nothing, where a live row works', () => {
    const { onCall, onSelectDecode, onSetRx, onToggleIgnore, change, rowFor } = pane()
    change('40m', 'FT8', [live], 13)
    const kept = rowFor('CQ W9XYZ EN52')!
    fireEvent.click(kept)
    fireEvent.doubleClick(kept)
    fireEvent.doubleClick(kept, { ctrlKey: true })
    fireEvent.doubleClick(kept, { altKey: true })
    // The keyboard acts on the focused row (useRovingList): focus it first, or the keys reach no
    // row and the check below could not fail.
    kept.focus()
    fireEvent.focus(kept)
    fireEvent.keyDown(kept, { key: 'Enter', shiftKey: true })
    fireEvent.keyDown(kept, { key: 'Enter' })
    fireEvent.keyDown(kept, { key: 'Enter', altKey: true })
    expect(onCall).not.toHaveBeenCalled()
    expect(onSelectDecode).not.toHaveBeenCalled()
    expect(onSetRx).not.toHaveBeenCalled()
    expect(onToggleIgnore).not.toHaveBeenCalled()
    // The control: the same gestures on the band now selected.
    const now = rowFor('CQ JA1XYZ PM95')!
    expect(now.classList.contains('heard')).toBe(false)
    // A double-click acts on the row its first click landed on (useFirstClick).
    fireEvent.click(now)
    fireEvent.doubleClick(now)
    expect(onCall).toHaveBeenCalledWith('JA1XYZ', undefined, 'CQ JA1XYZ PM95', -10, 900)
    fireEvent.click(now)
    fireEvent.doubleClick(now, { altKey: true })
    expect(onToggleIgnore).toHaveBeenCalledWith('JA1XYZ')
    // And the keyboard: Shift+Enter on the live row, focused the same way, calls it.
    onCall.mockClear()
    now.focus()
    fireEvent.focus(now)
    fireEvent.keyDown(now, { key: 'Enter', shiftKey: true })
    expect(onCall).toHaveBeenCalledTimes(1)
    expect(onCall.mock.calls[0][0]).toBe('JA1XYZ')
  })
})

describe('a band change, "Erase decodes after band change" on', () => {
  it('wipes the pane, as it always did', () => {
    noteEraseDecodesAfterBandChange(true)
    const { change, rowFor } = pane()
    change('40m', 'FT8', [], 11)
    expect(rowFor('CQ W9XYZ EN52')).toBeUndefined()
  })
})

describe('a mode change never wipes, whatever the setting', () => {
  for (const erase of [false, true]) {
    it(`keeps the row, marked, with the setting ${erase ? 'on' : 'off'}`, () => {
      noteEraseDecodesAfterBandChange(erase)
      const { onCall, change, rowFor } = pane()
      change('20m', 'FT4', [], 30)
      const kept = rowFor('CQ W9XYZ EN52')
      expect(kept, 'kept across the mode change').toBeDefined()
      expect(kept!.classList.contains('heard')).toBe(true)
      expect(screen.getByRole('separator', { name: 'Period 000230 UTC, heard on 20m FT8 before the change' })).toBeTruthy()
      fireEvent.doubleClick(kept!)
      expect(onCall).not.toHaveBeenCalled()
    })
  }
})
