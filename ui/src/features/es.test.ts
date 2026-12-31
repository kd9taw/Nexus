import { describe, it, expect } from 'vitest'
import { isEsSeason } from './es'

const DAY_MS = 86_400_000
const JAN_1_NOON = Date.UTC(2026, 0, 1, 12)

type Runs = ReadonlyArray<readonly [number, number]>
const NORTH: Runs = [[121, 223]]
const SOUTH: Runs = [[1, 38], [307, 365]]
/** The season day by day through 2026 at 1200 UTC, as [grid, the runs of days of the year in season,
 *  first and last, 1 = 1 January]. The engine's table (likelihood.rs `SHARED_SEASON`), row for row: a
 *  change on either side breaks one of the two tests. */
const SHARED_SEASON: ReadonlyArray<readonly [string, Runs]> = [
  ['EN52', NORTH],
  ['JP99', NORTH],
  ['FK52', NORTH],
  ['JJ00', NORTH], // the first square north of the equator
  ['JI09', SOUTH], // and the first south of it
  ['RE78', SOUTH],
  [' RE78 ', SOUTH], // typed with blanks round it
  [' RE78', SOUTH], // and with one before it, which its first four characters would cut short
  ['QF56', SOUTH],
  ['KG33', SOUTH],
  ['GG66', SOUTH],
  ['rf80aa', SOUTH],
  ['RE78x', SOUTH], // half a subsquare: its square is read
  ['', NORTH], // no grid
  ['ZZ99', NORTH], // names no place
  ['RE78ZZ', NORTH], // nor does this
]

describe('isEsSeason (a seasonal prior for the station’s own hemisphere)', () => {
  it('in the north: true near the June solstice, false in December', () => {
    expect(isEsSeason(Date.UTC(2024, 5, 21), 'EN52')).toBe(true)
    expect(isEsSeason(Date.UTC(2024, 11, 21), 'EN52')).toBe(false)
  })

  it.each(['RE78', 'QF56', 'KG33', 'GG66'])('in the south (%s): true in December and January, false in June', (grid) => {
    expect(isEsSeason(Date.UTC(2026, 11, 21), grid)).toBe(true)
    expect(isEsSeason(Date.UTC(2027, 0, 15), grid)).toBe(true)
    expect(isEsSeason(Date.UTC(2026, 5, 21), grid)).toBe(false)
  })

  it.each(SHARED_SEASON)('%s: the engine’s answer on every day of a year', (grid, runs) => {
    for (let day = 1; day <= 365; day++) {
      expect(isEsSeason(JAN_1_NOON + (day - 1) * DAY_MS, grid), `day ${day}`).toBe(runs.some(([a, b]) => day >= a && day <= b))
    }
  })
})
