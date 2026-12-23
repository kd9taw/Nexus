// @vitest-environment jsdom
//
// WHEN A CLOSED SPACE-WEATHER CARD COMES BACK, card by card, and what the record does with bad or old contents.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { CLOSED_KEY, closeCard, isClosed, noteCards, readCloses, reopenCards, type CardNow } from './wxCardsClosed'

const T0 = Date.UTC(2026, 9, 31, 12) / 1000
const HOUR = 3600
const at = (secs: number) => vi.setSystemTime(secs * 1000)
const record = () => localStorage.getItem(CLOSED_KEY)
const closed = (c: CardNow) => isClosed(c, readCloses(record()), Date.now() / 1000)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  localStorage.clear()
  at(T0)
})
afterEach(() => vi.useRealTimers())

const M = 1e-5
const X = 1e-4
const flare = (flux: number): CardNow => ({ card: 'flare', flux })
const pca = (level: number): CardNow => ({ card: 'pca', level })
const aurora = (kp: number, watch = 0): CardNow => ({ card: 'aurora', kp, watch })
const watch = (id: string | null, g = 1, arrivedAt: number | null = null): CardNow => ({ card: 'watch', watch: id ? { id, g } : null, arrivedAt })

describe('the flare card', () => {
  it.each([
    ['X1', X, 'X1', X, true],
    ['X1', X, 'M5', 5 * M, true],
    ['X1', X, 'X1.9', 1.9 * X, true],
    ['X1', X, 'X2', 2 * X, false],
    ['X1', X, 'X9, the same R level', 9 * X, false],
    ['M1', M, 'M1.3', 1.3 * M, true],
    ['M1', M, 'M4, the same R level', 4 * M, false],
    ['M9', 9 * M, 'X1, a higher R level and not twice as strong', X, true],
    ['M5', 5 * M, 'X1', X, false],
    // Told by what the cards say, to the tenth: this one is 1.88 times the other.
    ['X1.0 on the card', 1.04 * X, 'X2.0 on the card', 1.96 * X, false],
  ])('closed at %s (%f), and then %s (%f): still closed is %s', (_a, was, _b, now, still) => {
    expect(closed(flare(was))).toBe(false)
    closeCard(flare(was))
    at(T0 + 10 * HOUR)
    expect(closed(flare(now))).toBe(still)
  })
  it('comes back for any flare 24 hours after the close, however often flares were seen between', () => {
    closeCard(flare(5 * M))
    for (let h = 1; h < 24; h++) {
      at(T0 + h * HOUR)
      noteCards([flare(5 * M)])
    }
    at(T0 + 24 * HOUR - 1)
    expect(closed(flare(M))).toBe(true)
    at(T0 + 24 * HOUR)
    expect(closed(flare(M))).toBe(false)
  })
})

describe('the proton card', () => {
  it('stays closed through an event of days, and comes back for a higher S level', () => {
    closeCard(pca(1))
    for (let h = 1; h <= 70; h++) {
      at(T0 + h * HOUR)
      noteCards([pca(1)])
      expect(closed(pca(1)), `${h} h on`).toBe(true)
    }
    expect(closed(pca(2))).toBe(false)
  })
  it('comes back for an event after a day without one, and not before', () => {
    closeCard(pca(2))
    at(T0 + 24 * HOUR - 1)
    expect(closed(pca(1))).toBe(true)
    at(T0 + 24 * HOUR)
    expect(closed(pca(1))).toBe(false)
  })
})

describe('the aurora card', () => {
  it('comes back for a higher G level, not for the same or a lower one', () => {
    closeCard(aurora(2))
    expect(closed(aurora(2))).toBe(true)
    expect(closed(aurora(1))).toBe(true)
    expect(closed(aurora(3))).toBe(false)
  })
  it('closed with no storm on (no oval to draw), it comes back when a storm starts', () => {
    closeCard(aurora(0))
    expect(closed(aurora(0))).toBe(true)
    expect(closed(aurora(0, 1))).toBe(false)
    expect(closed(aurora(1))).toBe(false)
  })
  it('named by a watch, it goes by the watch, and a Kp of that level or under is not stronger', () => {
    closeCard(aurora(0, 2))
    expect(closed(aurora(2, 2))).toBe(true)
    expect(closed(aurora(0, 3))).toBe(false)
    expect(closed(aurora(3, 2))).toBe(false)
  })
  it('a stronger watch that came while the Kp was named is not news when the Kp goes missing', () => {
    closeCard(aurora(1, 1))
    noteCards([aurora(1, 3)])
    expect(closed(aurora(0, 3)), 'a restart: the watch is known before the Kp').toBe(true)
    // It does not hide a storm that grows: the card names the Kp.
    expect(closed(aurora(2, 3))).toBe(false)
  })
  it('stays closed through a storm of days, and comes back after a day without', () => {
    closeCard(aurora(1))
    at(T0 + 20 * HOUR)
    noteCards([aurora(1)])
    at(T0 + 43 * HOUR)
    expect(closed(aurora(1))).toBe(true)
    at(T0 + 44 * HOUR)
    expect(closed(aurora(1))).toBe(false)
  })
  it('days of "no current oval" with no storm on do not carry the close of a storm over to the next one', () => {
    closeCard(aurora(3))
    for (let h = 1; h <= 23; h++) {
      at(T0 + h * HOUR)
      noteCards([aurora(0)])
      expect(closed(aurora(0)), `${h} h on`).toBe(true)
    }
    at(T0 + 24 * HOUR)
    expect(closed(aurora(2)), 'a weaker storm, a day later').toBe(false)
  })
  it('closed with no storm on, it stays closed for as long as there is none, and a storm still opens it', () => {
    closeCard(aurora(0))
    for (let h = 1; h <= 70; h++) {
      at(T0 + h * HOUR)
      noteCards([aurora(0)])
      expect(closed(aurora(0)), `${h} h on`).toBe(true)
    }
    expect(closed(aurora(1))).toBe(false)
  })
})

describe('the storm-watch card', () => {
  it('stays closed for the same watch however long it runs', () => {
    closeCard(watch('WATA20 1134'))
    at(T0 + 72 * HOUR)
    expect(closed(watch('WATA20 1134'))).toBe(true)
  })
  it('comes back for another serial, another code, or a higher G level', () => {
    closeCard(watch('WATA20 1134'))
    expect(closed(watch('WATA20 1135'))).toBe(false)
    expect(closed(watch('WATA30 1134'))).toBe(false)
    expect(closed(watch('WATA20 1134', 2))).toBe(false)
  })
  it('comes back for an arrival measured at L1, once: the same arrival re-timed within the hour is not new', () => {
    closeCard(watch('WATA20 1134'))
    expect(closed(watch('WATA20 1134', 1, T0))).toBe(false)
    closeCard(watch('WATA20 1134', 1, T0))
    expect(closed(watch('WATA20 1134', 1, T0 + 900))).toBe(true)
    expect(closed(watch('WATA20 1134', 1, T0 + HOUR))).toBe(false)
  })
  it('an arrival dated ahead of a slow clock can be closed, and a close far ahead of it hides no arrival', () => {
    closeCard(watch('WATA20 1134', 1, T0 + 2 * HOUR))
    expect(closed(watch('WATA20 1134', 1, T0 + 2 * HOUR))).toBe(true)
    closeCard(watch('WATA20 1134', 1, T0 + 1e8))
    expect(closed(watch('WATA20 1134', 1, T0))).toBe(false)
  })
  it('an arrival closed on its own does not take the watch that was closed before with it', () => {
    closeCard(watch('WATA20 1134'))
    closeCard(watch(null, 0, T0))
    expect(closed(watch('WATA20 1134'))).toBe(true)
  })
})

describe('a card that has come back', () => {
  it('stays though the event weakens, until it is closed again', () => {
    closeCard(flare(M))
    noteCards([flare(3 * M)])
    expect(closed(flare(M))).toBe(false)
    closeCard(flare(M))
    expect(closed(flare(M))).toBe(true)
  })
  it('leaves the other closes alone', () => {
    closeCard(flare(M))
    closeCard(pca(1))
    noteCards([flare(3 * M), pca(1)])
    expect(closed(pca(1))).toBe(true)
  })
})

describe('the record', () => {
  it('a press opens the cards it names', () => {
    closeCard(flare(M))
    closeCard(pca(1))
    reopenCards(['flare'])
    expect(closed(flare(M))).toBe(false)
    expect(closed(pca(1))).toBe(true)
  })
  it('is written again only when there is something to say', () => {
    closeCard(pca(1))
    const set = vi.spyOn(Storage.prototype, 'setItem')
    at(T0 + 600)
    noteCards([pca(1), flare(M)])
    expect(set).not.toHaveBeenCalled()
    set.mockRestore()
  })
  it.each([null, '', '{', '[]', 'null', '7', '{"flare":true,"pca":{"level":"2","at":1},"aurora":null,"watch":{"watch":{"id":3}}}'])(
    'what is not a close is no close: %s', (raw) => expect(readCloses(raw)).toEqual({}))
  it('clamps a level to 0–5 on load', () => {
    const c = readCloses(JSON.stringify({ pca: { level: 99, at: T0 }, aurora: { level: -4, at: T0, watch: 50 } }))
    expect(c).toEqual({ pca: { level: 5, at: T0 }, aurora: { level: 0, at: T0, watch: 5 } })
  })
})

describe('closed while the clock ran ahead, the clock then set right', () => {
  const AHEAD = 90 * 24 * HOUR
  it.each([['flare', flare(M)], ['pca', pca(1)], ['aurora', aurora(1)]] as const)('the %s card is back at once', (_name, c) => {
    at(T0 + AHEAD)
    closeCard(c)
    expect(closed(c)).toBe(true)
    at(T0)
    expect(closed(c)).toBe(false)
    // The card is on the map: the close goes for good, and one made now holds.
    noteCards([c])
    expect(record()).toBe('{}')
    closeCard(c)
    expect(closed(c)).toBe(true)
  })
  it('and with no such card on the map, the close does not wait for its date', () => {
    at(T0 + AHEAD)
    closeCard(flare(M))
    at(T0)
    closeCard(pca(1))
    noteCards([pca(1)])
    at(T0 + AHEAD + HOUR)
    expect(closed(flare(M))).toBe(false)
  })
})
