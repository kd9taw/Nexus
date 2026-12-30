// @vitest-environment jsdom
//
// THE HEIGHT OF FT'S CALLSIGN CARD IS THE OPERATOR'S: its handle, Shift and the arrows, and the Size dialog change
// what the board keeps for that card, and nothing else on the board. The card draws what the board keeps, with a
// station or with none. Every other screen's card, and the one-line card, keep their own height. jsdom lays nothing
// out: how tall the card is, what shows in it and that no list moves are the cardheight and cardplace probes' to hold.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { CallsignCardWidget, CARD_LINE_KEY } from './FtWidgets'
import { FtFrameProvider } from './ftFrame'
import { FT_CLASSIC_BOARD, FT_GUIDED_BOARD } from './ftBoards'
import { selectStation } from '../selectionBus'
import { ftSlicesFrom, publishFtSlices } from '../../selfFed/ft'
import { APP_SNAPSHOT } from '../../../appCockpits.testkit'
import { boardEditContext } from '../../../components/boardActions'
import { panelSize, resizeEdge, type EditResult, type PanelSize } from '../../boards/boardEdit'
import { coerceBoard, type Board } from '../../boards/boardSchema'
import { BOARD_TIERS } from '../../boards/boardGrid'
import { OPERATING_FRAME_IDS } from '../../boards/frames'
import { factoryBoards } from '../factoryBoards'
import { WIDGET_CATALOG } from '../registry'
import type { AppSnapshot, LoggedQso } from '../../../types'
import type { LogQuestion } from '../../logAnswers'

// The station's log: one contact with K1ABC, none with anyone else.
vi.mock('../../../api', async (real) => ({
  ...(await real<object>()),
  askLog: async (q: LogQuestion) =>
    (await import('../../logAnswers.testkit')).answerAs(q, [{ call: 'K1ABC', band: '40m', mode: 'FT8', freqMhz: 7.074, whenUnix: Date.UTC(2026, 2, 14) / 1000 } as LoggedQso]),
}))

const ft = boardEditContext('ft')
const own = (b: Board): Board => ({ ...b, id: 'mine', name: 'Mine', base: b.id })
const ok = (res: EditResult): Board => {
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
const bare = ({ settings: _s, ...rest }: Board) => rest
/** An own FT board of one arrangement at lg. */
const board = (cells: unknown[], cols = 1, settings?: unknown): Board => {
  const res = coerceBoard({ v: 1, id: 'mine', name: 'Mine', frame: 'ft', layouts: { lg: { cols, cells } }, ...(settings ? { settings } : {}) }, WIDGET_CATALOG, { home: 'ft' })
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
const strip = (s: PanelSize | null) => [s?.strip, s?.tall]
const cell = (x: number, y: number, items: string[], more = {}) => ({ x, y, items: items.map((widget) => ({ widget })), ...more })

describe('the card’s height on FT', () => {
  it('its bottom edge moves it, a tenth of its usual height a step, and nothing else on the board changes', () => {
    const b = own(FT_CLASSIC_BOARD)
    expect(panelSize(b, 'recall', ft, 'lg')).toMatchObject({ strip: false, top: false, bottom: true, twelfths: null, tall: 1 } satisfies Partial<PanelSize>)
    const taller = ok(resizeEdge(b, 'recall', 'bottom', 3, ft, 'lg'))
    expect(taller.settings).toEqual({ ...b.settings, recall: { height: 1.3 } })
    expect(bare(taller)).toEqual(bare(b))
    expect(panelSize(taller, 'recall', ft, 'lg')?.tall).toBe(1.3)
    // Back at its usual height it is the default again: nothing is kept.
    expect(ok(resizeEdge(taller, 'recall', 'bottom', -3, ft, 'lg')).settings?.recall).toBeUndefined()
  })

  it('it stops at both ends, whole: a step past one is refused', () => {
    const b = own(FT_CLASSIC_BOARD)
    expect(ok(resizeEdge(b, 'recall', 'bottom', 10, ft, 'lg')).settings?.recall).toEqual({ height: 2 })
    expect(resizeEdge(b, 'recall', 'bottom', 11, ft, 'lg')).toEqual({ ok: false, reason: 'limit' })
    expect(ok(resizeEdge(b, 'recall', 'bottom', -4, ft, 'lg')).settings?.recall).toEqual({ height: 0.6 })
    expect(resizeEdge(b, 'recall', 'bottom', -5, ft, 'lg')).toEqual({ ok: false, reason: 'limit' })
  })

  it('in Guided’s column too; at the foot of its column its top edge moves it, up being taller', () => {
    expect(panelSize(own(FT_GUIDED_BOARD), 'recall', ft, 'lg')).toMatchObject({ bottom: true, top: false, tall: 1 })
    const foot = board([cell(0, 0, ['bandActivity', 'recall'])])
    expect(panelSize(foot, 'recall', ft, 'lg')).toMatchObject({ strip: false, bottom: false, top: true })
    expect(ok(resizeEdge(foot, 'recall', 'top', -2, ft, 'lg')).settings?.recall).toEqual({ height: 1.2 })
    expect(resizeEdge(foot, 'recall', 'bottom', 2, ft, 'lg')).toEqual({ ok: false, reason: 'limit' })
  })

  it('a card that fills what is left of its cell, or stands behind a tab, has no edge of its own to move', () => {
    for (const b of [board([cell(0, 0, ['recall']), cell(1, 0, ['bandActivity'])], 2), board([cell(0, 0, ['recall', 'bandActivity'], { tabs: true })])]) {
      expect(panelSize(b, 'recall', ft, 'lg')).toMatchObject({ strip: false, top: false, bottom: false, tall: 1 })
      expect(resizeEdge(b, 'recall', 'bottom', 1, ft, 'lg')).toEqual({ ok: false, reason: 'limit' })
    }
  })

  it('a kept height is brought into range when the board is read, and a damaged one is the usual height', () => {
    const kept = (height: unknown) => board([cell(0, 0, ['recall', 'bandActivity'])], 1, { recall: { height } }).settings?.recall
    expect(kept(1.4)).toEqual({ height: 1.4 })
    expect(kept(99)).toEqual({ height: 2 })
    expect(kept(-3)).toEqual({ height: 0.6 })
    for (const bad of ['tall', null, {}, true]) expect(kept(bad), JSON.stringify(bad)).toBeUndefined()
  })

  it('the one-line card and every other screen’s card stay a strip of one height', () => {
    const line = board([{ x: 0, y: 0, items: [{ key: CARD_LINE_KEY, widget: 'recall' }] }, cell(0, 1, ['bandActivity'])])
    expect(strip(panelSize(line, CARD_LINE_KEY, ft, 'lg'))).toEqual([true, undefined])
    expect(resizeEdge(line, CARD_LINE_KEY, 'bottom', 1, ft, 'lg')).toEqual({ ok: false, reason: 'rigid' })
    let seen = 0
    for (const home of OPERATING_FRAME_IDS.filter((h) => h !== 'ft')) {
      for (const b of factoryBoards(home)) for (const tier of BOARD_TIERS) {
        const size = panelSize(b, 'recall', boardEditContext(home), tier)
        if (!size) continue
        seen++
        expect(strip(size), `${home} ${tier}`).toEqual([true, undefined])
      }
    }
    expect(seen).toBeGreaterThan(5)
  })
})

describe('the card draws the height its board keeps', () => {
  const SNAP = { ...APP_SNAPSHOT, qso: null } as unknown as AppSnapshot
  afterEach(() => {
    cleanup()
    act(() => {
      selectStation(null)
      publishFtSlices(undefined)
    })
  })
  const mount = (instance: string, settings?: Record<string, number>) => {
    act(() => publishFtSlices(ftSlicesFrom(SNAP, 'FT8', { needByCall: new Map() }, { markerWidthHz: 50, theme: 'dark' }, false)))
    const { container } = render(
      <FtFrameProvider actions={{ onCall: () => {} }}>
        <CallsignCardWidget instance={instance} settings={settings} />
      </FtFrameProvider>,
    )
    return () => {
      const card = container.querySelector<HTMLElement>('.recall-card')!
      const box = card.closest<HTMLElement>('.cockpit-recall-box')
      return box && box.style.getPropertyValue('--card-share')
    }
  }

  it('the same with nobody picked, with a station, and after it', async () => {
    const share = mount('ft.recall', { height: 1.6 })
    expect(share()).toBe('1.6')
    await act(async () => selectStation('K1ABC'))
    expect(share()).toBe('1.6')
    await act(async () => selectStation(null))
    expect(share()).toBe('1.6')
  })

  it('it says the last contact’s date, band and mode under the name, and nothing there for a station not in the log', async () => {
    mount('ft.recall')
    const last = () => document.querySelector('.recall-name-row + .recall-last')?.textContent ?? null
    await act(async () => selectStation('K1ABC'))
    await waitFor(() => expect(last()).toBe('14 Mar 2640m FT8'))
    await act(async () => selectStation('W9XYZ'))
    await waitFor(() => expect(document.querySelector('.recall-name')?.textContent).toBe('W9XYZ'))
    expect(last()).toBeNull()
  })

  it('with nothing kept it is its usual height; the one-line card and another screen’s card are not in the box', () => {
    expect(mount('ft.recall')()).toBe('1')
    cleanup()
    expect(mount(`ft.${CARD_LINE_KEY}`, { height: 1.6 })()).toBeNull()
    cleanup()
    expect(mount('js8.recall', { height: 1.6 })()).toBeNull()
  })
})
