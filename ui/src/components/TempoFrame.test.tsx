// @vitest-environment jsdom
//
// TEMPO'S BOARD PANES FILL THEIR CELLS (components/TempoFrame). App hands the frame its own stations list and band
// activity rail, and the frame draws the conversation's thread: each is a panel of its own, with its own header. They
// stood in the three-pane grid's cells, which stretched them; in the board they stood at their content's height and
// left the rest of each column blank (the space probe: 25 to 40 % of the window unallocated at 1366x768 and wider).
// Each now stands in a `.tempo-pane`, a one-track grid that hands its panel the whole cell, and none is boxed twice
// (band activity drew the frame's title bar over its own header).
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { TempoFrame } from './TempoFrame'
import { snap } from './stop-line.testkit'
import { css, loadSheets } from '../cssCascade.testkit'
import type { Settings } from '../types'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()) }))

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

afterEach(cleanup)
beforeAll(() => loadSheets(['styles.css', 'cockpit-panes.css']))

const MACROS = { qso: ['RR73', '73'], chat: ['TNX', '73'], band: ['QRZ?', '73 to all'] } as unknown as Settings['macros']

function frame() {
  const noop = () => {}
  return render(
    <TempoFrame
      snap={{ ...snap, chatCq: 'off' } as never}
      active
      tier="TempoFast"
      onTierChange={noop}
      bandPlan={[]}
      onSetFrequency={noop}
      onSetTxLevel={noop}
      onToggleCqRun={noop}
      onResumeCqRun={noop}
      onSetTxEnabled={noop}
      onSetTune={noop}
      onAtuTune={noop}
      onHaltTx={noop}
      onSetHoldTxFreq={noop}
      conversation={null}
      peer={null}
      macros={MACROS}
      onSend={noop}
      onBroadcast={noop}
      onCallCq={noop}
      beaconOn={false}
      onToggleBeacon={noop}
      waterfall={<div className="waterfall-wrap" />}
      stations={<aside className="station-list panel" />}
      bandActivity={<aside className="right-rail panel"><h2>Band activity</h2></aside>}
    />,
  )
}

describe("Tempo's board panes", () => {
  it('each stands in a pane that hands it the whole cell', () => {
    const { container } = frame()
    for (const [widget, panel] of [['tempoStations', '.station-list'], ['tempoConversation', '.conversation'], ['tempoBandActivity', '.right-rail']]) {
      const el = container.querySelector(`[data-widget="${widget}"] ${panel}`)
      expect(el, `${widget} is drawn`).not.toBeNull()
      const pane = el!.parentElement!
      expect(pane.classList.contains('tempo-pane'), `${widget} stands in a .tempo-pane`).toBe(true)
      expect(css(pane, 'flex-grow'), `${widget}'s pane grows`).toBe('1')
      expect(css(pane, 'display')).toBe('grid')
      expect(css(pane, 'grid-template-rows')).toBe('minmax(0, 1fr)')
      expect(css(pane, 'min-height')).toBe('0px')
    }
  })

  it('draws band activity once, under its own header, with no title bar over it', () => {
    const { container } = frame()
    expect(container.querySelector('[data-widget="tempoBandActivity"] .pane-frame')).toBeNull()
  })
})
