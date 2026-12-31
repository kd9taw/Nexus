// @vitest-environment jsdom
//
// THE STOP LINE ON SATELLITES. The screen has no transmit strip: its Stop TX stands alone at the right end of the
// shell's second row (shell/ShellBars, screenChrome `stopTx`), outside the board. The real App is on show here, and
// the Satellites board is one of the operator's own with each panel it can lose taken off, singly and all at once, and
// then being arranged: Stop TX is on screen, enabled, once, and in no part of the board. The pop-out window's is
// DetachedPanel.satsStop.test.tsx; what a press sends is stop-control-wiring.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers } = await import('../appCockpits.testkit')
  return { ...auto, ...appApiAnswers(), getSatellites: vi.fn(async () => null) }
})
vi.mock('../toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))

import App from '../App'
import { removeWidget } from '../features/boards/boardEdit'
import { copyOf, replaceBoard } from '../features/boards/boardLibrary'
import { widgetsOf } from '../features/boards/boardSchema'
import { sectionBoard } from '../features/sections/sectionBoardLayout'
import { SATS_BOARD, SAT_SCHEDULE } from '../features/sections/satsBoard'
import { changeBoardLibrary, showBoard } from '../features/widgets/boardHost'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { __resetBoardEditForTests, boardEditPlace, enterBoardEdit } from './boardEditSession'
import { resetBoards } from './ownBoard.testkit'

vi.setConfig({ testTimeout: 60_000 })

const HOME = 'section-sats'
/** The board as it stands on a wide window, every panel the section has on it. */
const STOCK = sectionBoard(SATS_BOARD, 2560, 'Satellites')
const PANELS = [...new Set(Object.values(STOCK.layouts).flatMap((l) => l?.cells.flatMap((c) => c.items.map((i) => i.widget)) ?? []))]
const LOSABLE = PANELS.filter((w) => w !== SAT_SCHEDULE)

beforeEach(() => {
  resetBoards()
  __resetBoardEditForTests()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { sats: true } }))
  window.location.hash = '#sats'
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  __resetBoardEditForTests()
})

/** Show a board of the operator's own without the panels `off`. */
function showWithout(off: string[]) {
  resetBoards()
  let id = ''
  const saved = changeBoardLibrary((l) => {
    const made = copyOf(l, HOME, STOCK, 'Mine', [])
    if (!made.ok) throw new Error(made.reason)
    const left = widgetsOf(made.board)
      .filter((k) => off.includes(k))
      .reduce((b, k) => {
        const res = removeWidget(b, k, { catalog: WIDGET_CATALOG, home: HOME })
        if (!res.ok) throw new Error(`${k}: ${res.reason}`)
        return res.board
      }, made.board)
    const out = replaceBoard(made.library, HOME, left)
    if (!out.ok) throw new Error(out.reason)
    id = made.board.id
    return out.library
  })
  expect(saved, 'the board was not saved').toBeTruthy()
  showBoard(HOME, id)
}
const drawn = () => [...document.querySelectorAll<HTMLElement>('.section-board .board-widget')].map((w) => w.dataset.widget!)

function holds(where: string) {
  const stops = [...document.querySelectorAll<HTMLButtonElement>('button')].filter((b) => /^stop tx$/i.test(b.textContent?.trim() ?? '') && b.closest('[hidden]') == null)
  expect(stops.length, `${where}: Stop TX is not on screen once`).toBe(1)
  expect(stops[0].disabled, `${where}: Stop TX is disabled`).toBe(false)
  expect(stops[0].dataset.stopControl, where).toBe('stop-tx')
  expect(stops[0].closest('.section-board, .board-widget, .pane-frame, .board-canvas, [inert]'), `${where}: Stop TX stands inside the board`).toBeNull()
  expect(document.querySelector('.shell-row')!.lastElementChild!.contains(stops[0]), `${where}: Stop TX is not at the row's right end`).toBe(true)
}

describe('THE STOP LINE ON SATELLITES', () => {
  it('control: the board has panels to lose', () => {
    expect(LOSABLE.sort()).toEqual(['rotor', 'satBirds', 'satGlobe', 'satLog', 'satPass', 'satRadio'])
  })

  it('Stop TX is on screen, enabled and outside the board: with every panel off, singly and all at once, and while it is arranged', async () => {
    render(<App />)
    await waitFor(() => expect(document.querySelector('.sats-lead')).not.toBeNull(), { timeout: 20_000 })
    holds('the stock board')
    for (const off of [...LOSABLE.map((w) => [w]), LOSABLE]) {
      act(() => showWithout(off))
      await waitFor(() => {
        expect(drawn(), `control: the table stands with ${off.join('+')} off`).toContain(SAT_SCHEDULE)
        for (const w of off) expect(drawn(), `control: ${w} is off the board`).not.toContain(w)
      })
      holds(`${off.join('+')} off`)
    }
    act(() => void enterBoardEdit(HOME))
    await waitFor(() => expect(boardEditPlace()).toBe(HOME))
    holds('the board being arranged')
  })
})
