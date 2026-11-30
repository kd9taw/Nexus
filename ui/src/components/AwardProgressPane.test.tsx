// @vitest-environment jsdom
//
// AWARD PROGRESS (components/AwardProgressPane): the Awards page's headline standings as a read-only panel a board can
// hold. Five rows, confirmed over the award's goal with what is worked beside it; nothing in it can be pressed; with no
// summary yet it says its one line and invents no numbers; it reads again when the log changes.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { AwardProgressPane, awardProgressRows } from './AwardProgressPane'
import type { AwardSummary } from '../types'

const summary = (over: Partial<AwardSummary> = {}): AwardSummary =>
  ({
    dxccWorked: 140, dxccConfirmed: 87, slotsWorked: 610, slotsConfirmed: 402, fiveBandWorked: 51, fiveBandConfirmed: 33,
    wazWorked: 38, wazConfirmed: 31, was: { worked: 50, confirmed: 50, needed: [], fiveBandWorked: 40, fiveBandConfirmed: 22 },
    ...over,
  }) as unknown as AwardSummary

afterEach(cleanup)

describe('award progress', () => {
  it('lists the five headline awards in the Awards page’s order, confirmed over the goal, with what is worked', () => {
    expect(awardProgressRows(summary())).toEqual([
      { id: 'dxcc', name: 'DXCC', confirmed: 87, worked: 140, goal: 100 },
      { id: 'challenge', name: 'Challenge', confirmed: 402, worked: 610, goal: 1000 },
      { id: 'fiveBandDxcc', name: '5-Band DXCC', confirmed: 33, worked: 51, goal: 100 },
      { id: 'waz', name: 'WAZ', confirmed: 31, worked: 38, goal: 40 },
      { id: 'was', name: 'WAS', confirmed: 50, worked: 50, goal: 50 },
    ])
  })

  it('draws each row with its count and a bar that never passes full, and nothing that can be pressed', async () => {
    const { container } = render(<AwardProgressPane load={async () => summary({ dxccConfirmed: 212 })} />)
    await waitFor(() => expect(container.querySelectorAll('.ap-row').length).toBe(5))
    const rows = [...container.querySelectorAll<HTMLElement>('.ap-row')]
    expect(rows.map((r) => r.querySelector('.ap-name')!.textContent)).toEqual(['DXCC', 'Challenge', '5-Band DXCC', 'WAZ', 'WAS'])
    expect(rows[0].querySelector('.ap-count')!.textContent).toBe('212 / 100')
    expect(rows[0].querySelector<HTMLElement>('.aw-fill')!.style.width).toBe('100%')
    expect(rows[1].querySelector<HTMLElement>('.aw-fill')!.style.width).toBe('40%')
    expect(rows[3].querySelector('.ap-worked')!.textContent).toBe('38 worked')
    expect(rows[3].getAttribute('aria-label')).toBe('WAZ: 31 of 40 confirmed, 38 worked')
    expect(container.querySelector('button, a, input, select, [role="button"], [tabindex]')).toBeNull()
  })

  it('says its one line until a summary arrives, and when the station cannot give one: no made-up numbers', async () => {
    let fail!: (e: unknown) => void
    const { container } = render(<AwardProgressPane load={() => new Promise<AwardSummary>((_, no) => (fail = no))} />)
    expect(container.textContent).toBe('Your standing toward DXCC, WAS and WAZ appears here once the log is read.')
    await act(async () => fail(new Error('offline')))
    expect(container.querySelector('.ap-row')).toBeNull()
    expect(container.textContent).toBe('Your standing toward DXCC, WAS and WAZ appears here once the log is read.')
  })

  it('draws no row from a summary that is not whole: an older station’s, or a page with no station behind it', async () => {
    for (const part of [{}, null, summary({ was: undefined }), summary({ wazConfirmed: undefined as unknown as number })]) {
      const load = vi.fn(async () => part as AwardSummary)
      const { container, unmount } = render(<AwardProgressPane load={load} />)
      await waitFor(() => expect(load).toHaveBeenCalled())
      await act(async () => {})
      expect(container.querySelector('.ap-row'), JSON.stringify(part)).toBeNull()
      expect(container.textContent).toContain('appears here once the log is read')
      unmount()
    }
  })

  it('reads the log again when it changes, and keeps what it showed if that read fails', async () => {
    const load = vi.fn<() => Promise<AwardSummary>>().mockResolvedValueOnce(summary()).mockResolvedValueOnce(summary({ dxccConfirmed: 88 })).mockRejectedValueOnce(new Error('busy'))
    const { container, rerender } = render(<AwardProgressPane load={load} tick={1} />)
    await waitFor(() => expect(container.querySelector('.ap-count')?.textContent).toBe('87 / 100'))
    rerender(<AwardProgressPane load={load} tick={2} />)
    await waitFor(() => expect(container.querySelector('.ap-count')?.textContent).toBe('88 / 100'))
    rerender(<AwardProgressPane load={load} tick={3} />)
    await waitFor(() => expect(load).toHaveBeenCalledTimes(3))
    expect(container.querySelector('.ap-count')?.textContent).toBe('88 / 100')
    // The same tick again reads nothing.
    rerender(<AwardProgressPane load={load} tick={3} />)
    expect(load).toHaveBeenCalledTimes(3)
  })
})
