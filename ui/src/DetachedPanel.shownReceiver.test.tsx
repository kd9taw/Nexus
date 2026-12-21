// @vitest-environment jsdom
//
// A POP-OUT NAMES THE RECEIVER IT SHOWS (#698). Every retune a window sends names the receiver on its
// own screen (`shownReceiver.ts`, read by `api.ts` for each command in `RETUNES`), so the station can
// drop one computed from the dial of a receiver no longer selected at the radio. A pop-out has its own
// snapshot and its own copy of that module: without the call in DetachedPanel, its retunes would name
// nothing. App.receiverMoved.test.tsx holds the main window's.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { shownReceiver } from './shownReceiver'

const fx = vi.hoisted(() => ({ snap: null as unknown, push: null as null | ((s: unknown) => void) }))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers } = await import('./appCockpits.testkit')
  return {
    ...auto,
    ...appApiAnswers(),
    getSnapshot: vi.fn(async () => fx.snap),
    subscribeSnapshot: vi.fn((cb: (s: unknown) => void) => {
      fx.push = cb
      cb(fx.snap)
      return () => {}
    }),
    getSettings: vi.fn(async () => null),
  }
})
vi.mock('./components/MapView', () => ({ MapView: () => <div data-testid="map" /> }))

import { DetachedPanel } from './DetachedPanel'
import { APP_SNAPSHOT } from './appCockpits.testkit'

vi.setConfig({ testTimeout: 30_000 })

const on = (receiver: 'main' | 'sub' | undefined) => ({ ...APP_SNAPSHOT, radio: { ...APP_SNAPSHOT.radio, receiver } })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(cleanup)

describe('a pop-out names the receiver it shows with each retune', () => {
  it('follows the snapshot it draws', async () => {
    fx.snap = on('sub')
    await act(async () => {
      render(<DetachedPanel panel="bandmap" />)
    })
    expect(shownReceiver()).toBe('sub')
    await act(async () => fx.push?.(on('main')))
    expect(shownReceiver()).toBe('main')
    await act(async () => fx.push?.(on(undefined)))
    expect(shownReceiver()).toBeNull()
  })
})
