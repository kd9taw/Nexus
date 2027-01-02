// The picture through our own over, decided from the rows the station serves (see txHold.ts). The component's side of it,
// the commits themselves, is Waterfall.rows.test.tsx's.
import { describe, expect, it } from 'vitest'
import { TxHold, TX_HOLD_SETTLE_MS } from './txHold'

const row = (n: number) => [n, n + 1, n + 2]
/** Feed rows at 120 ms from `t0`; the answers, one a row (true = held). */
function feed(hold: TxHold, rows: number[][], onAir: boolean, t0: number) {
  return rows.map((r, i) => hold.holds(r, onAir, t0 + i * 120))
}
const live = (from: number, count: number) => Array.from({ length: count }, (_, i) => row(from + i))
const repeats = (n: number, count: number) => Array.from({ length: count }, () => row(n))

describe('TxHold', () => {
  it('leaves out more than the first row after the key up: a window of audio (171 ms) and a row (120 ms) at least', () => {
    expect(TX_HOLD_SETTLE_MS).toBeGreaterThanOrEqual(171 + 120)
  })

  it('receiving, nothing is held, not even a row served twice', () => {
    const h = new TxHold()
    expect(feed(h, [...live(1, 5), ...repeats(5, 5)], false, 0)).toEqual(Array(10).fill(false))
  })

  it('holds from the first row under the word to the settle after the rows change again, the word still up', () => {
    const h = new TxHold()
    feed(h, live(1, 5), false, 0)
    expect(feed(h, repeats(5, 20), true, 1000)).toEqual(Array(20).fill(true))
    const after = feed(h, live(50, 10), true, 5000)
    const resumes = Math.ceil(TX_HOLD_SETTLE_MS / 120)
    expect(after).toEqual(after.map((_, i) => i < resumes))
    // The word falls at the end of the period: nothing is held a second time.
    expect(feed(h, live(70, 3), false, 7000)).toEqual([false, false, false])
  })

  it('a second over under a word that never fell (a beacon, period after period) is held again', () => {
    const h = new TxHold()
    feed(h, live(1, 5), false, 0)
    feed(h, repeats(5, 20), true, 1000)
    feed(h, live(50, 10), true, 5000)
    expect(feed(h, repeats(59, 4), true, 7000)).toEqual([true, true, true, true])
  })

  it('rows that never repeat under the word are no key up: held until the word falls', () => {
    const h = new TxHold()
    feed(h, live(1, 5), false, 0)
    expect(feed(h, live(20, 30), true, 1000)).toEqual(Array(30).fill(true))
  })

  it('the word falling ends it after the settle, even on a source that serves one row for ever', () => {
    const h = new TxHold()
    feed(h, live(1, 5), false, 0)
    feed(h, repeats(5, 5), true, 1000)
    const after = feed(h, repeats(5, 10), false, 2000)
    expect(after[0]).toBe(true)
    expect(after[9]).toBe(false)
  })
})
