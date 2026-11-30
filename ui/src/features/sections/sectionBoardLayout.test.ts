// The section template's arithmetic (features/sections/sectionBoard): companions by width, the lead first and
// alone in its cell at every width, the table at its useful width while the map takes the surplus, and a board the
// engine accepts as it is written.
import { describe, expect, it } from 'vitest'
import { columnPx, FILL_MIN_PX, sectionBoard, standingColumns, type SectionBoardSpec } from './sectionBoardLayout'
import { normalizeLayout, TRACK_WEIGHT_MAX, type BoardLayout } from '../boards/boardGrid'

const SPEC: SectionBoardSpec = {
  section: 'needed',
  lead: 'neededTable',
  usefulPx: 1340,
  columns: [
    { items: ['selection', 'rotor', 'bestTimes'], width: 410, fromPx: 1800 },
    { items: ['conditionsMap'], width: 'fill', fromPx: 2400 },
  ],
}
const only = (b: ReturnType<typeof sectionBoard>): BoardLayout => Object.values(b.layouts)[0]!

describe('a section board by its frame width', () => {
  it('stands the table alone until the frame is measured, and on a laptop-wide frame', () => {
    for (const w of [null, 760, 1366, 1799]) {
      const l = only(sectionBoard(SPEC, w, 'Needed'))
      expect(l.cells.map((c) => c.items.map((i) => i.key))).toEqual([['neededTable']])
    }
  })

  it('adds the detail column from 1800 px and the map from 2400 px, never by a width class', () => {
    expect(standingColumns(SPEC, 1800).map((c) => c.items[0])).toEqual(['selection'])
    expect(standingColumns(SPEC, 2399).map((c) => c.items[0])).toEqual(['selection'])
    expect(standingColumns(SPEC, 2400).map((c) => c.items[0])).toEqual(['selection', 'conditionsMap'])
  })

  it('keeps the table first and alone in its cell, under one key, at every width', () => {
    for (const w of [null, 1366, 1920, 2560, 3440, 5120]) {
      const first = only(sectionBoard(SPEC, w, 'Needed')).cells[0]
      expect(first.x).toBe(0)
      expect(first.items).toEqual([{ key: 'neededTable', widget: 'neededTable' }])
    }
  })

  it('caps the table at its useful width while the map stands, and gives the map the rest', () => {
    const px = columnPx(SPEC, 3440, standingColumns(SPEC, 3440))
    expect(px).toEqual([1340, 410, 3440 - 410 - 1340])
    // A frame too narrow for both: the table yields to keep the map its least width.
    const tight = columnPx(SPEC, 2200, standingColumns(SPEC, 3440))
    expect(tight[0]).toBe(2200 - 410 - FILL_MIN_PX)
    expect(tight[2]).toBe(FILL_MIN_PX)
  })

  it('gives the table the rest where no fill column stands', () => {
    expect(columnPx(SPEC, 1920, standingColumns(SPEC, 1920))).toEqual([1920 - 410, 410])
  })

  it('writes column weights in proportion to those widths, inside the engine range', () => {
    const l = only(sectionBoard(SPEC, 3440, 'Needed'))
    const [a, b, c] = l.colWeights!
    expect(a / b).toBeCloseTo(1340 / 410, 1)
    expect(c / b).toBeCloseTo(1690 / 410, 1)
    for (const w of l.colWeights!) expect(w).toBeLessThanOrEqual(TRACK_WEIGHT_MAX)
  })

  it('writes a layout the engine keeps as it is (valid, in reading order), with a factory id', () => {
    for (const w of [null, 1920, 3440]) {
      const b = sectionBoard(SPEC, w, 'Needed')
      expect(b.id).toBe('factory:section-needed')
      expect(b.frame).toBe('free')
      const l = only(b)
      expect(normalizeLayout(l, () => ({ role: 'fill' }))).toEqual(l)
    }
  })
})

describe('the Spots section board', () => {
  it('stands the band map and the detail beside the table from 1800 px, the map from 2400 px', async () => {
    const { SPOTS_BOARD } = await import('./spotsBoard')
    const at = (w: number) => only(sectionBoard(SPOTS_BOARD, w, 'Spots')).cells.map((c) => c.items[0].key)
    expect(at(1366)).toEqual(['spotsTable'])
    expect(at(1920)).toEqual(['spotsTable', 'bandMap', 'selection'])
    expect(at(3440)).toEqual(['spotsTable', 'bandMap', 'selection', 'conditionsMap'])
  })
})

describe('the POTA/SOTA section board', () => {
  it('stands the map over the activating strip and Activation beside the hunt at 1366, then Selected over them and the map alone', async () => {
    const { POTA_BOARD } = await import('./potaBoard')
    const cells = (w: number) => only(sectionBoard(POTA_BOARD, w, 'POTA')).cells.map((c) => c.items.map((i) => i.key))
    expect(cells(1366)).toEqual([['otaHunt'], ['conditionsMap', 'otaActivate', 'activation']])
    expect(cells(1920)).toEqual([['otaHunt'], ['selection', 'otaActivate', 'activation'], ['conditionsMap']])
    expect(cells(3440)).toEqual([['otaHunt'], ['selection', 'otaActivate', 'activation'], ['conditionsMap']])
    // The map leads its cell at every width: its cell keeps one key, so it is never remounted.
    for (const w of [1366, 1920, 3440]) expect(cells(w).find((c) => c.includes('conditionsMap'))![0]).toBe('conditionsMap')
  })
})
