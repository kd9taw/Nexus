// @vitest-environment jsdom
//
// TEMPO'S BOARD PANES FILL THEIR CELLS (components/TempoFrame). App hands the frame its own stations list and band
// activity rail, and the frame draws the conversation's thread: each is a panel of its own, with its own header. They
// stood in the three-pane grid's cells, which stretched them; in the board they stood at their content's height and
// left the rest of each column blank (the space probe: 25 to 40 % of the window unallocated at 1366x768 and wider).
// Each now stands in a `.tempo-pane`, a one-track grid that hands its panel the whole cell, and none is boxed twice
// (band activity drew the frame's title bar over its own header).
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { TempoFrame, tempoWaterfallMigration } from './TempoFrame'
import { BOARD_TIERS } from '../features/boards/boardGrid'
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

describe("the operator's old Tempo waterfall height", () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())
  const stored = () => JSON.parse(localStorage.getItem('nexus.tempo.headFill') ?? 'null') as Record<string, number> | null

  it('is offered once, as em of this window in the head’s own font size', () => {
    localStorage.setItem('nexus.split.tempo.waterfall', '20')
    // 20 % of an 800 px window is 160 px: 10 em at the head's 16 px.
    expect(tempoWaterfallMigration(800, 16)).toBe(10)
    expect(localStorage.getItem('nexus.split.tempo.waterfall'), 'the old record is left as it was').toBe('20')
    // Once: the window's marker says it was offered; nothing comes back, even with no head height stored.
    expect(tempoWaterfallMigration(800, 16)).toBeNull()
  })

  it('never over a head height the frame already has', () => {
    localStorage.setItem('nexus.split.tempo.waterfall', '20')
    localStorage.setItem('nexus.tempo.headFill', JSON.stringify({ lg: 12 }))
    expect(tempoWaterfallMigration(800, 16)).toBeNull()
  })

  it('is clamped on load to the share of this window the head may take, and to the head’s own range', () => {
    // 60 % stored, read on a 600 px window: Tempo's head may take 65 %, so it is carried over whole, 360 px, 22.5 em.
    localStorage.setItem('nexus.split.tempo.waterfall', '60')
    expect(tempoWaterfallMigration(600, 16)).toBe(22.5)
    localStorage.clear()
    // 80 %, more than the head may take: 65 % of the window, 390 px, 24.38 em (to the hundredth).
    localStorage.setItem('nexus.split.tempo.waterfall', '80')
    expect(tempoWaterfallMigration(600, 16)).toBe(24.38)
    localStorage.clear()
    // 5 % of a 400 px window is 20 px, 1.25 em: the head's floor (5 em) instead.
    localStorage.setItem('nexus.split.tempo.waterfall', '5')
    expect(tempoWaterfallMigration(400, 16)).toBe(5)
  })

  it('offers nothing where nothing usable was stored', () => {
    expect(tempoWaterfallMigration(800, 16)).toBeNull()
    localStorage.clear()
    localStorage.setItem('nexus.split.tempo.waterfall', 'tall')
    expect(tempoWaterfallMigration(800, 16)).toBeNull()
  })

  it('reaches the head the frame draws, for every width class, and a reset head height stays reset', () => {
    localStorage.setItem('nexus.split.tempo.waterfall', '20')
    frame()
    const first = stored()
    expect(first && Object.keys(first).sort(), 'the frame carried the old height over on mount').toEqual([...BOARD_TIERS].sort())
    cleanup()
    // The operator resets the head (the factory heights back): a later mount does not import the old height again.
    localStorage.setItem('nexus.tempo.headFill', '{}')
    frame()
    expect(stored()).toEqual({})
  })
})
