// @vitest-environment jsdom
//
// ONE WATERFALL AFTER THE MAIN PAGE STARTS (#718). A start puts a waterfall that was out back in the FT screen
// (features/panelState `redockAllStalePopouts`). Where the main page only reloaded (the Reload button of a crashed
// screen, or a system that restarts a web page's process), the waterfall's own window is still there, so the start
// closes it as well. A pop-out's own start does not: that page may be the waterfall's window itself.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { waitFor } from '@testing-library/react'

const calls = vi.hoisted(() => ({ closed: [] as string[] }))
vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return { ...auto, isTauri: () => true, clientStatus: vi.fn(async () => null), uiStateLoad: vi.fn(async () => ({})), closePanelWindow: async (panel: string) => void calls.closed.push(panel) }
})
vi.mock('./App', () => ({ default: () => <p data-testid="up" /> }))
vi.mock('./DetachedPanel', () => ({ DetachedPanel: () => <p data-testid="up" /> }))
vi.mock('./features/contestTable', () => ({ reloadContestTable: vi.fn(async () => {}), followContestTableChanges: vi.fn() }))
vi.mock('./remote-native/stream-input', () => ({ installStreamInput: vi.fn() }))

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const RECORD = 'nexus.panels.operate.main'
const waterfall = () => JSON.parse(localStorage.getItem(RECORD) ?? '{}').state?.waterfall

/** main.tsx run afresh at `url`, with the waterfall out in its window. */
async function start(url: string): Promise<void> {
  window.history.replaceState(null, '', url)
  localStorage.setItem(RECORD, JSON.stringify({ v: 1, state: { waterfall: 'popped' }, share: {} }))
  document.body.innerHTML = '<div id="root"></div>'
  await import('./main')
  await waitFor(() => expect(document.querySelector('[data-testid="up"]')).not.toBeNull(), { timeout: 30_000 })
}

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  calls.closed.length = 0
})

describe('the main page starts with the waterfall’s window still open', () => {
  it('brings the waterfall back and closes that window', async () => {
    await start('/')
    expect(waterfall(), 'control: the start re-docks it').toBe('docked')
    expect(calls.closed, 'the start left the waterfall window open: two waterfalls').toEqual(['waterfall'])
  })

  it('a pop-out’s own start closes nothing and leaves the record alone', async () => {
    await start('/?panel=waterfall')
    expect(calls.closed).toEqual([])
    expect(waterfall()).toBe('popped')
  })
})
