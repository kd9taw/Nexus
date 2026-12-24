// @vitest-environment jsdom
//
// THE CALLS OVER THE FT WATERFALL ARE THE WHOLE LAST PERIOD'S. A period is decoded twice, and the station
// sends what its second pass adds as `recentDecodes`, with what the first pass had shown as `earlierDecodes`
// (the engine's `period_calls_tests.rs` holds that half). Drawn by the waterfall on FT's board, by the FT
// cockpit's own, and by one that comes on screen after the second pass (docked again from its own window).
// A signal both passes read has one call over it, and the board's RF scope is given the same calls.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

vi.mock('../api', async (importOriginal) => (await import('../features/widgets/widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

const scope = vi.hoisted(() => ({ ft: null as FtOverlay | null }))
vi.mock('./RfScopePane', () => ({ RfScopePane: (p: { ft: FtOverlay | null }) => ((scope.ft = p.ft), null) }))

import { APP_SNAPSHOT } from '../appCockpits.testkit'
import { ftSlicesFrom, publishFtSlices } from '../features/selfFed/ft'
import { RfScopeWidget, WaterfallWidget } from '../features/widgets/ft/FtWidgets'
import { resetWidgetStores } from '../features/widgets/widgets.testkit'
import type { FtOverlay } from '../spectrum/overlays'
import type { AppSnapshot, DecodeRow, Tier } from '../types'
import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  Element.prototype.scrollIntoView = () => {}
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

/** `^` before a call: read without its error check. */
const row = (call: string, freqHz: number, tier: Tier): DecodeRow => ({
  from: call.replace('^', ''), snr: -8, dtSec: 0.1, freqHz, message: `CQ ${call.replace('^', '')} FN31`, isCq: true, directedToMe: false,
  worked: false, tier, rv: -1, ...(call.startsWith('^') ? { unchecked: true } : {}),
})
const heard = (tier: Tier, recent: [string, number][], earlier?: [string, number][]): AppSnapshot =>
  ({
    ...APP_SNAPSHOT,
    recentDecodes: recent.map(([c, hz]) => row(c, hz, tier)),
    ...(earlier ? { earlierDecodes: earlier.map(([c, hz]) => row(c, hz, tier)) } : {}),
  }) as unknown as AppSnapshot
const tags = () => [...document.querySelectorAll('.wf-tag')].map((el) => el.textContent).sort()

/** The board's waterfall, fed as App feeds it. */
function board(tier: Tier) {
  const publish = (snap: AppSnapshot) => publishFtSlices(ftSlicesFrom(snap, tier, { needByCall: new Map() }, { theme: 'dark' }, false))
  const draw = () => render(<WaterfallWidget instance="ft.waterfall" />)
  return {
    show: (snap: AppSnapshot) => {
      act(() => publish(snap))
      if (!document.querySelector('.waterfall-wrap')) draw()
    },
  }
}

/** The FT cockpit's own waterfall. */
function cockpit(tier: Tier) {
  const noop = () => {}
  const at = (snap: AppSnapshot) => {
    const props = {
      snap, theme: 'dark', tier, onTierChange: noop, bandPlan: [], onSetFrequency: noop, onSourceChange: noop, onTune: noop, onCall: noop,
      onSetTxLevel: noop, onSetMode: noop, onSetTxEven: noop, onSetTxCycleAuto: noop, onResend: noop, onFreetext: noop, onLog: noop,
      onOverrideTx: noop, onHaltTx: noop, onSetTxEnabled: noop, onSetTune: noop, onSetHoldTxFreq: noop, roster: null,
      needByCall: new Map(), selectedCall: null, onSelect: noop, layoutMode: 'classic', onLayoutMode: noop, panels: panelsWith([]),
    } as unknown as Parameters<typeof OperateCockpit>[0]
    return <OperateCockpit {...props} />
  }
  let view: ReturnType<typeof render> | undefined
  return {
    show: (snap: AppSnapshot) => {
      if (view) view.rerender(at(snap))
      else view = render(at(snap))
    },
  }
}

for (const tier of ['FT8', 'FT4'] as const)
  for (const [name, surface] of [['the board’s waterfall', board], ['the FT cockpit’s waterfall', cockpit]] as const)
    describe(`${name}, ${tier}`, () => {
      it('keeps the first pass’s calls when the second one adds its own, and clears them for the next period', () => {
        const s = surface(tier)
        s.show(heard(tier, [['K1ABC', 700], ['W2XYZ', 1500]]))
        expect(tags()).toEqual(['K1ABC', 'W2XYZ'])
        s.show(heard(tier, [['N3QQ', 2100]], [['K1ABC', 700], ['W2XYZ', 1500]]))
        expect(tags()).toEqual(['K1ABC', 'N3QQ', 'W2XYZ'])
        s.show(heard(tier, [['K4ZZ', 900]]))
        expect(tags()).toEqual(['K4ZZ'])
      })

      it('shows the whole period when it comes on screen after the second pass', () => {
        surface(tier).show(heard(tier, [['N3QQ', 2100]], [['K1ABC', 700], ['W2XYZ', 1500]]))
        expect(tags()).toEqual(['K1ABC', 'N3QQ', 'W2XYZ'])
      })

      // The second pass can read a signal again without its error check: another text of the same station, or another call.
      it.each([['the same call', '^K1ABC'], ['another call', '^G0GUESS']])('has one call on a signal read again unchecked as %s, and it goes with its period', (_, guess) => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
        const s = surface(tier)
        s.show(heard(tier, [['K1ABC', 700], ['W2XYZ', 1500]]))
        s.show(heard(tier, [[guess, 700]], [['K1ABC', 700], ['W2XYZ', 1500]]))
        expect(tags()).toEqual(['K1ABC', 'W2XYZ'])
        s.show(heard(tier, [['K4ZZ', 900]]))
        expect(tags()).toEqual(['K4ZZ'])
        s.show(heard(tier, [['K5ZZ', 950], ['K6ZZ', 1960]]))
        expect(tags()).toEqual(['K5ZZ', 'K6ZZ'])
        expect(errors.mock.calls.filter((c) => String(c[0]).includes('same key'))).toEqual([])
        errors.mockRestore()
      })
    })

it('gives the RF scope on the board the whole period’s calls, and the next period’s alone after it', () => {
  const show = (snap: AppSnapshot) => act(() => publishFtSlices(ftSlicesFrom(snap, 'FT8', { needByCall: new Map() }, { theme: 'dark' }, false)))
  const calls = () => scope.ft?.decodes.map((d) => d.call).sort()
  show(heard('FT8', [['N3QQ', 2100]], [['K1ABC', 700], ['W2XYZ', 1500]]))
  render(<RfScopeWidget instance="ft.rfScope" />)
  expect(calls()).toEqual(['K1ABC', 'N3QQ', 'W2XYZ'])
  show(heard('FT8', [['K4ZZ', 900]]))
  expect(calls()).toEqual(['K4ZZ'])
})
