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
import { TempoFrame, migrateTempoWaterfall } from './TempoFrame'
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
  afterEach(() => localStorage.clear())
  const stored = () => JSON.parse(localStorage.getItem('nexus.tempo.headFill') ?? 'null') as Record<string, number> | null

  it('is carried into the head height once, for every width class, in em of this window', () => {
    localStorage.setItem('nexus.split.tempo.waterfall', '20')
    // 20 % of an 800 px window is 160 px: 10 em at 16 px.
    expect(migrateTempoWaterfall(800, 16)).toBe(true)
    expect(stored()).toEqual(Object.fromEntries(BOARD_TIERS.map((t) => [t, 10])))
    expect(localStorage.getItem('nexus.split.tempo.waterfall'), 'the old record is left as it was').toBe('20')
    // Once: a head height of the frame's own wins, and nothing is written again.
    localStorage.setItem('nexus.tempo.headFill', JSON.stringify({ lg: 12 }))
    expect(migrateTempoWaterfall(800, 16)).toBe(false)
    expect(stored()).toEqual({ lg: 12 })
  })

  it('is clamped on load to the share of this window the head may take, and to the head’s own range', () => {
    // 60 % stored on a tall monitor, read on a 600 px window: the head may take 30 %, 180 px, 11.25 em.
    localStorage.setItem('nexus.split.tempo.waterfall', '60')
    expect(migrateTempoWaterfall(600, 16)).toBe(true)
    expect(stored()?.md).toBe(11.25)
    localStorage.clear()
    // 5 % of a 400 px window is 20 px, 1.25 em: the head's floor (5 em) instead.
    localStorage.setItem('nexus.split.tempo.waterfall', '5')
    expect(migrateTempoWaterfall(400, 16)).toBe(true)
    expect(stored()?.md).toBe(5)
  })

  it('writes nothing where nothing usable was stored', () => {
    expect(migrateTempoWaterfall(800, 16)).toBe(false)
    localStorage.setItem('nexus.split.tempo.waterfall', 'tall')
    expect(migrateTempoWaterfall(800, 16)).toBe(false)
    expect(stored()).toBeNull()
  })

  it('reaches the head the frame draws', () => {
    localStorage.setItem('nexus.split.tempo.waterfall', '20')
    frame()
    expect(stored(), 'the frame carried the old height over on mount').not.toBeNull()
  })
})

