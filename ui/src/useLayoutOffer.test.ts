// @vitest-environment jsdom
//
// THE ONE-TIME OFFER OF SIMPLE ON A SMALL SCREEN (useLayoutOffer): an existing install is never switched by an
// update; it is told once, in one line, never on the air, and never again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'

vi.mock('./toast', () => ({ pushToast: vi.fn() }))

import { pushToast } from './toast'
import { EN } from './i18n'
import { LAYOUT_KEY, LAYOUT_OFFERED_KEY, __resetLayoutForTests, currentLayout } from './features/layout'
import { useLayoutOffer } from './useLayoutOffer'

function setScreen(w: number, h: number) {
  Object.defineProperty(window.screen, 'availWidth', { value: w, configurable: true })
  Object.defineProperty(window.screen, 'availHeight', { value: h, configurable: true })
}
const offer = (o: Partial<Parameters<typeof useLayoutOffer>[0]> = {}) => {
  const onPick = vi.fn()
  const r = renderHook((p: Parameters<typeof useLayoutOffer>[0]) => useLayoutOffer(p), { initialProps: { ready: true, firstRun: false, onAir: false, onPick, ...o } })
  return { ...r, onPick }
}
const shown = () => vi.mocked(pushToast).mock.calls

const desktop = (on: boolean) => {
  if (on) (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {}
  else delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
}

beforeEach(() => {
  localStorage.clear()
  __resetLayoutForTests()
  vi.mocked(pushToast).mockClear()
  setScreen(1366, 728)
  desktop(true)
})
afterEach(() => {
  cleanup()
  setScreen(0, 0)
  desktop(false)
})

describe('the offer', () => {
  it('an existing install on a small screen is told once, in one line that goes by itself; the layout is NOT switched', () => {
    offer()
    expect(shown()).toHaveLength(1)
    const [message, kind, ttl, opts] = shown()[0]
    expect([message, kind, ttl]).toEqual([EN['layout.offer.notice'], 'info', 30_000])
    expect([opts!.actionLabel, opts!.secondaryLabel]).toEqual([EN['layout.offer.try'], EN['layout.offer.notNow']])
    expect(currentLayout()).toBe('full')
    expect(localStorage.getItem(LAYOUT_KEY)).toBeNull()
    expect(localStorage.getItem(LAYOUT_OFFERED_KEY)).toBe('1')
  })

  it('Try Simple asks for Simple the way a press does; Not now changes nothing', () => {
    const { onPick } = offer()
    const opts = shown()[0][3]!
    opts.secondaryAction!()
    expect(onPick).not.toHaveBeenCalled()
    opts.action!()
    expect(onPick.mock.calls).toEqual([['simple']])
  })

  it('never again: the next launch, a re-render, and a closed line all stay quiet', () => {
    const first = offer()
    first.rerender({ ready: true, firstRun: false, onAir: false, onPick: first.onPick })
    first.unmount()
    offer()
    expect(shown()).toHaveLength(1)
  })

  it('⛔ never on the air: it waits for the transmission to end, then shows', () => {
    const { rerender, onPick } = offer({ onAir: true })
    expect(shown()).toHaveLength(0)
    expect(localStorage.getItem(LAYOUT_OFFERED_KEY), 'not recorded as made before it was').toBeNull()
    rerender({ ready: true, firstRun: false, onAir: false, onPick })
    expect(shown()).toHaveLength(1)
  })

  it('not under a launch dialog (the Open Spotting Network step on its own): it waits for it to close, and is recorded only once shown', () => {
    const { rerender, onPick } = offer({ welcome: 'none', covered: true })
    expect(shown()).toHaveLength(0)
    expect(localStorage.getItem(LAYOUT_OFFERED_KEY), 'recorded as made while it was never seen').toBeNull()
    rerender({ ready: true, firstRun: false, onAir: false, onPick, welcome: 'none', covered: false })
    expect(shown()).toHaveLength(1)
    expect(localStorage.getItem(LAYOUT_OFFERED_KEY)).toBe('1')
  })

  it('not before the app is up, and not under the setup wizard', () => {
    const { rerender, onPick } = offer({ ready: false })
    expect(shown()).toHaveLength(0)
    rerender({ ready: true, firstRun: false, onAir: false, onPick })
    expect(shown()).toHaveLength(1)
  })

  it('not on a big screen, not where the screen cannot be measured, and not where Simple is already on', () => {
    setScreen(1920, 1040)
    offer()
    setScreen(0, 0)
    offer()
    setScreen(1366, 728)
    localStorage.setItem(LAYOUT_KEY, 'simple')
    __resetLayoutForTests()
    offer()
    expect(shown()).toHaveLength(0)
  })

  it('a page in a browser is not an install: it is not told, and nothing is recorded', () => {
    desktop(false)
    offer()
    expect(shown()).toHaveLength(0)
    expect(localStorage.getItem(LAYOUT_OFFERED_KEY)).toBeNull()
  })

  it('a NEW install is not told here (its wizard asks, with pictures), and is recorded as asked', () => {
    offer({ firstRun: true })
    expect(shown()).toHaveLength(0)
    expect(localStorage.getItem(LAYOUT_OFFERED_KEY)).toBe('1')
    cleanup()
    offer()
    expect(shown()).toHaveLength(0)
  })
})

// At the launch where the welcome screen opens (shell/Welcome.tsx) the offer is one of its lines.
describe('at the launch where the welcome screen opens', () => {
  it('waits for the word on the welcome: nothing is offered, and nothing recorded, until it is given', () => {
    const { result, rerender, onPick } = offer({ welcome: 'deciding' })
    expect(shown()).toHaveLength(0)
    expect(result.current).toBeNull()
    expect(localStorage.getItem(LAYOUT_OFFERED_KEY)).toBeNull()
    rerender({ ready: true, firstRun: false, onAir: false, onPick, welcome: 'none' })
    expect(shown()).toHaveLength(1)
  })

  it("is the welcome's line, not a pop-up line; recorded as made; Try Simple asks for Simple and the line goes", () => {
    const { result, onPick } = offer({ welcome: 'open' })
    expect(shown()).toHaveLength(0)
    expect(result.current).not.toBeNull()
    expect(localStorage.getItem(LAYOUT_OFFERED_KEY)).toBe('1')
    expect(currentLayout()).toBe('full')
    act(() => result.current!.pick())
    expect(onPick.mock.calls).toEqual([['simple']])
    expect(result.current).toBeNull()
  })

  it('unanswered, it goes with the welcome, and no pop-up line follows now or at the next launch', () => {
    const first = offer({ welcome: 'open' })
    first.rerender({ ready: true, firstRun: false, onAir: false, onPick: first.onPick, welcome: 'closed' })
    expect(first.result.current).toBeNull()
    first.unmount()
    offer()
    expect(shown()).toHaveLength(0)
  })

  it('where nothing is to be offered, the welcome gets no line', () => {
    setScreen(1920, 1040)
    expect(offer({ welcome: 'open' }).result.current).toBeNull()
  })
})
