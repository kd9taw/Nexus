// CLOSED SPACE-WEATHER CARDS. An operator closes a card on the map (its X) and it stays closed, on every map and in
// every window, until there is something new to read. What counts as new, card by card:
//   · flare: one at least twice as strong as the flare closed, by the class the card shows (X1, then X2; one R level
//     spans X1 to X9), or any flare a day after the close: a flare is over in hours, so by then it is another;
//   · proton event: a stronger one (NOAA's S level), or one that comes after a day without any;
//   · aurora: a stronger storm (NOAA's G level, of the Kp or the watch the card names, none being 0), or a card that
//     comes after a day without a storm: a card that only says there is no current oval does not carry an old storm's
//     close on. A watch the card did not name, the Kp being a storm's already, is told by the watch's own card: it is
//     noted while the aurora card is closed, so that a Kp gone missing (a restart, a lost feed) does not make it news;
//   · storm watch: another watch from NOAA (its code and serial number), a higher G level, or a new arrival measured
//     at L1.
// A countdown, a newer reading or a new time on the card is not new. A card that has come back stays until it is
// closed again, though the event weakens. A day without one is a day in which no map showed one: with no map open
// nothing notes that the event goes on.
//
// Nothing here touches a layer: a closed aurora card leaves the aurora drawn.
//
// ONE RECORD FOR THE STATION'S WINDOWS, in localStorage, read again before each write and shared through the `storage`
// event. Whatever is on record is checked as it is read: what is not a close of a known card is no close. Nor is one
// dated ahead of the clock (the clock was wrong and has been put right): it hides nothing, and is taken off the record.
import { useSyncExternalStore } from 'react'

type LevelCard = 'flare' | 'pca' | 'aurora'
/** What a card shows now, for telling old from new. */
export type CardNow =
  | { card: 'flare'; flux: number }
  | { card: 'pca'; level: number }
  | { card: 'aurora'; kp: number; watch: number }
  | { card: 'watch'; watch: { id: string; g: number } | null; arrivedAt: number | null }
export type WxCard = CardNow['card']

interface LevelClose {
  /** NOAA's S or G level; for the flare card, the flare's X-ray flux (W/m²). */
  level: number
  /** Unix seconds: when it was closed; for the proton and aurora cards, when the event was last seen since. */
  at: number
  /** The aurora card: the strongest watch noted since. */
  watch?: number
}
interface WatchClose {
  watch: { id: string; g: number } | null
  arrivedAt: number | null
}
export type Closes = Partial<Record<LevelCard, LevelClose> & { watch: WatchClose }>

export const CLOSED_KEY = 'nexus.map.wxClosed'
const LEVEL_CARDS = ['flare', 'pca', 'aurora'] as const
const DAY = 86_400
/** How often a closed event still going on is noted as seen. */
const NOTE_EVERY = 3600
/** The shack dates an arrival at the largest step of the last hour, so one arrival's time can move within it. */
const SAME_ARRIVAL = 3600

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** The record as stored, with everything in it that is not a close of a known card left out. */
export function readCloses(raw: string | null): Closes {
  let v: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}')
    if (typeof parsed !== 'object' || parsed === null) return {}
    v = parsed as Record<string, unknown>
  } catch {
    return {}
  }
  const out: Closes = {}
  for (const card of LEVEL_CARDS) {
    const c = v[card] as Partial<LevelClose> | null | undefined
    if (c && isNum(c.level) && isNum(c.at)) {
      out[card] = { level: Math.min(5, Math.max(0, c.level)), at: c.at }
      if (card === 'aurora' && isNum(c.watch)) out.aurora!.watch = Math.min(5, Math.max(0, c.watch))
    }
  }
  const w = v.watch as Partial<WatchClose> | null | undefined
  if (w && typeof w === 'object') {
    const watch = w.watch && typeof w.watch.id === 'string' && isNum(w.watch.g) ? { id: w.watch.id, g: w.watch.g } : null
    const arrivedAt = isNum(w.arrivedAt) ? w.arrivedAt : null
    if (watch || arrivedAt != null) out.watch = { watch, arrivedAt }
  }
  return out
}

/** How strong the event on a card is: the aurora card's level is that of the reason it names. */
const levelOf = (c: Exclude<CardNow, { card: 'watch' }>) =>
  c.card === 'aurora' ? c.kp || c.watch : c.card === 'flare' ? c.flux : c.level

/** A flux to the tenth of a class that the card shows, so that a flare shown as X2.0 is twice one shown as X1.0. */
const shownFlux = (flux: number) => Number(flux.toPrecision(2))

/** Whether the card is closed: it was, and nothing on it is new since. */
export function isClosed(c: CardNow, closes: Closes, now: number): boolean {
  if (c.card !== 'watch') {
    const was = closes[c.card]
    if (!was || was.at > now || now - was.at >= DAY) return false
    if (c.card === 'flare') return shownFlux(c.flux) < 2 * shownFlux(was.level)
    const told = c.card === 'aurora' && c.kp === 0 ? Math.max(was.level, was.watch ?? 0) : was.level
    return levelOf(c) <= told
  }
  const was = closes.watch
  if (!was) return false
  if (c.watch && (c.watch.id !== was.watch?.id || c.watch.g > was.watch.g)) return false
  return c.arrivedAt == null || (was.arrivedAt != null && Math.abs(c.arrivedAt - was.arrivedAt) < SAME_ARRIVAL)
}

// What this window holds: the stored text, or its own copy where storage refuses the write.
let held: string | null = null
let loaded = false
/** Storage refused the last write: until it takes one, this window goes by its own copy, not by the older text there. */
let refused = false
const listeners = new Set<() => void>()
const read = (): string | null => {
  if (refused) return held
  try {
    return localStorage.getItem(CLOSED_KEY)
  } catch {
    return held
  }
}
function raw(): string | null {
  if (!loaded) {
    held = read()
    loaded = true
  }
  return held
}
const tell = () => listeners.forEach((l) => l())
function write(change: (c: Closes) => Closes): void {
  held = JSON.stringify(change(readCloses(read())))
  loaded = true
  try {
    localStorage.setItem(CLOSED_KEY, held)
    refused = false
  } catch {
    refused = true // private mode, quota: this window still keeps it until it is shut
  }
  tell()
}
function onStorage(e: StorageEvent): void {
  if (e.key !== CLOSED_KEY && e.key !== null) return
  held = read()
  tell()
}

const nowSecs = () => Math.floor(Date.now() / 1000)

export function closeCard(c: CardNow): void {
  write((was) => ({
    ...was,
    ...(c.card === 'watch'
      ? { watch: { watch: c.watch ?? was.watch?.watch ?? null, arrivedAt: c.arrivedAt ?? was.watch?.arrivedAt ?? null } }
      : { [c.card]: { level: levelOf(c), at: nowSecs(), ...(c.card === 'aurora' ? { watch: c.watch } : {}) } }),
  }))
}

export function reopenCards(cards: readonly WxCard[]): void {
  write((was) => {
    const next = { ...was }
    for (const c of cards) delete next[c]
    return next
  })
}

/** Keep the record true to the cards there are now: a card that has come back is closed no more, nor is one whose close
 *  is dated ahead of the clock, and a proton event or a storm still going on is noted as seen. Writes only when one of
 *  those changes something. */
export function noteCards(cards: readonly CardNow[]): void {
  const now = nowSecs()
  const closes = readCloses(raw())
  const back: WxCard[] = cards.filter((c) => closes[c.card] && !isClosed(c, closes, now)).map((c) => c.card)
  back.push(...LEVEL_CARDS.filter((k) => (closes[k]?.at ?? 0) > now && !back.includes(k)))
  if (back.length) reopenCards(back)
  const noted: Closes = {}
  for (const c of cards) {
    if ((c.card !== 'pca' && c.card !== 'aurora') || back.includes(c.card)) continue
    const was = closes[c.card]
    if (!was) continue
    // No storm on: the card says only that there is no current oval, and the storm that was closed is not seen in it.
    if (c.card === 'aurora' && levelOf(c) === 0 && was.level > 0) continue
    const watch = c.card === 'aurora' && c.watch > (was.watch ?? 0) ? c.watch : was.watch
    if (now - was.at >= NOTE_EVERY || watch !== was.watch) noted[c.card] = { ...was, at: now, ...(watch != null ? { watch } : {}) }
  }
  if (Object.keys(noted).length) write((was) => ({ ...was, ...noted }))
}

/** The closes, re-rendering the caller when any map or window changes them. */
export function useCloses(): Closes {
  const text = useSyncExternalStore((l) => {
    if (listeners.size === 0) window.addEventListener('storage', onStorage)
    listeners.add(l)
    return () => {
      listeners.delete(l)
      if (listeners.size === 0) {
        window.removeEventListener('storage', onStorage)
        loaded = false // another window may write while nothing here listens
      }
    }
  }, raw)
  return readCloses(text)
}

/** Tests: no close carried from one test to the next (src/test-setup.ts). */
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(() => {
  held = null
  loaded = false
  refused = false
})
