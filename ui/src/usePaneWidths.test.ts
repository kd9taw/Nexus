// @vitest-environment jsdom
//
// WHAT IS LEFT OF TEMPO'S RAIL WIDTHS (usePaneWidths): Tempo's three-pane rails went with the screen (step six of the
// redesign). Settings ▸ Workspace's "Reset pane sizes" still forgets the widths stored for them, in THIS window only,
// and `effWidth` still measures the window as the zoomed app lays it out (the dashboard rail reads it).
import { describe, it, expect, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { effWidth, usePaneWidths } from './usePaneWidths'

afterEach(() => {
  localStorage.clear()
  document.documentElement.style.removeProperty('--ui-zoom')
})

describe('usePaneWidths', () => {
  it('Reset pane sizes forgets the stored rail widths and the rail set last', () => {
    localStorage.setItem('tempo-left-rail-w', '300')
    localStorage.setItem('tempo-right-rail-w', '420')
    localStorage.setItem('tempo-rail-last', 'right')
    const { result } = renderHook(() => usePaneWidths())
    act(() => result.current.resetWidths())
    expect(Number(localStorage.getItem('tempo-left-rail-w')) > 0).toBe(false)
    expect(Number(localStorage.getItem('tempo-right-rail-w')) > 0).toBe(false)
    expect(localStorage.getItem('tempo-rail-last')).toBe('')
  })

  it('effWidth is the window width under the UI zoom', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1300, configurable: true, writable: true })
    document.documentElement.style.setProperty('--ui-zoom', '0.65')
    expect(effWidth()).toBeCloseTo(2000)
    document.documentElement.style.removeProperty('--ui-zoom')
    expect(effWidth()).toBe(1300)
  })
})
