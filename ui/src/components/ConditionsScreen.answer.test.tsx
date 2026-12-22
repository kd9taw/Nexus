// @vitest-environment jsdom
//
// THE CONDITIONS SCREEN SAYS WHAT EACH BOARD IS FOR: a stock board has its question on one line between the
// board bar and the boards' frame; the side stage's column has none.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  return auto
})
vi.mock('./connect/ConditionsMap', () => ({ ConditionsMap: () => <div data-testid="map" /> }))

import { ConditionsScreen } from './ConditionsScreen'

const props = { myGrid: 'EN52', myCall: '', theme: 'dark' as const, stations: [], prop: null, selectedCall: null, onSelectCall: () => {}, needByCall: new Map() }

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('the board’s question on the Conditions screen', () => {
  it('stands between the board bar and the frame, and follows the board picked', async () => {
    const { container } = render(<ConditionsScreen {...props} />)
    await act(async () => {})
    const screen = container.querySelector('.conditions-screen')!
    expect([...screen.children].map((c) => c.className.split(' ')[0])).toEqual(['conditions-boardbar', 'conditions-answerline', 'board-frame'])
    expect(container.querySelector('.conditions-question')!.textContent).toBe('Which band, which way, right now?')
    fireEvent.click([...container.querySelectorAll('.conditions-board')].find((b) => b.textContent === 'POTA/SOTA')!)
    await act(async () => {})
    expect(container.querySelector('.conditions-question')!.textContent).toBe('Which activators can I actually hear?')
  })

  it('is not drawn in the side stage’s column', async () => {
    const { container } = render(<ConditionsScreen {...props} stage />)
    await act(async () => {})
    expect(container.querySelector('.conditions-boardbar')).not.toBeNull()
    expect(container.querySelector('.conditions-answerline')).toBeNull()
  })
})
