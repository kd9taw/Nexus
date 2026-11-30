// @vitest-environment jsdom
//
// NEEDED ON THIS BAND (features/widgets/ft/NeededBand and its join, neededBand):
//   · the join reads a need the roster's way (band and mode gate, the strongest alert's lead tag, no
//     activity label, no confirmation alone on a station worked on the band), lists only stations heard
//     now and not put away, follows the highlight list's switches, and orders most valuable first;
//   · the widget says "nothing needed" on one line naming the band, counts its cards in its head, and
//     a click selects on the bus and with the frame, a double-click works the card with exactly the
//     arguments the roster's double-click passes for the same station, once; outside an FT frame it is
//     inert; the Board button opens the Needed section.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

vi.mock('../../../api', async (importOriginal) => (await import('../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { WidgetView } from '../WidgetView'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../widgets.testkit'
import { FtFrameProvider, type FtFrameActions } from './ftFrame'
import { HIDE_CALLS_KEY, saveHideCalls } from '../../hideCalls'

vi.setConfig({ testTimeout: 60_000 })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

describe('the widget never offers a call the operator put away', () => {
  async function draw(actions: FtFrameActions) {
    let r!: ReturnType<typeof render>
    await act(async () => {
      r = render(<FtFrameProvider actions={actions}><WidgetView id="neededBand" instance="frame.neededBand" /></FtFrameProvider>)
    })
    for (let i = 0; i < 4; i++) await act(async () => {})
    return r
  }
  it('a blocked call (the frame ignore set) is no card', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const onCall = vi.fn()
    const r = await draw({ onCall, ignoredCalls: new Set(['K1CW']) })
    expect(r.container.querySelector('.nb-card')).toBeNull()
  })
  it('a hidden call (the hide list) is no card', async () => {
    saveHideCalls(['K1CW'])
    expect(localStorage.getItem(HIDE_CALLS_KEY)).toContain('K1CW')
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const r = await draw({ onCall: vi.fn() })
    expect(r.container.querySelector('.nb-card')).toBeNull()
  })
  it('control: unblocked it is a card', async () => {
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    const r = await draw({ onCall: vi.fn() })
    expect(r.container.querySelector('.nb-card')).not.toBeNull()
  })
})
