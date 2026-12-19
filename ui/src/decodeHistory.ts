import type { DecodeRefill, DecodeRow, LateDecodes, Tier } from './types'

// Pure model behind the Band Activity / Rx Frequency panes (OperateDecodes).
// Kept DOM-free so the WSJT-X-critical behaviors — chronological flow, the
// Rx-Frequency pane filter, and what a band or mode change keeps — are unit-testable.

export type DecodeFilter = 'all' | 'cq' | 'cq73' | 'me' | 'rx' | 'b4' | 'new'
/** The filter chips in bar order. A runtime list so the bar OperateDecodes renders and the
 *  validator that sanitizes the persisted chip (operateFilters.ts) cannot drift apart — a
 *  chip added here appears in both, instead of one being silently reset on restart. */
export const DECODE_FILTERS: readonly DecodeFilter[] = ['all', 'cq', 'cq73', 'me', 'rx', 'b4', 'new']
export type DecodeSort = 'time' | 'snr' | 'freq' | 'dt'

/** A decode plus the slot + wall-clock time it was first heard (history bookkeeping). */
export interface DecodeEntry extends DecodeRow {
  slot: number
  /** Epoch ms when the row first reached the list: its order within a period, and the arrival time
   *  in the UTC column's tooltip (the column itself shows the period, {@link rowTimeMs}). */
  at: number
  /** Stable dedupe key (slot-scoped) — doubles as the React row key. */
  id: string
  /** Set on a row heard before a band or mode change — the period the change caught decoding
   *  ({@link DecodeHistory.ingestLate}), or a row the pane kept across the change
   *  ({@link DecodeHistory.setScope}): what it was received on. Such a row is shown under these
   *  and never worked. */
  heard?: HeardOn
  /** Which run of the pane between band or mode changes the row arrived in ({@link DecodeHistory.setScope}).
   *  Time order sorts by it first: each mode numbers its slots by its own period, so a slot number
   *  from before a mode change cannot be compared with one from after it. Absent counts as 0. */
  era?: number
  /** #452: a row of a period this pane missed, filled in afterwards from the station's decode
   *  history ({@link DecodeHistory.applyRefill}). History, drawn as such: it never reached the
   *  snapshot's live feed late, so nothing that reacts to a new decode ever sees it. */
  refilled?: true
  /** The T/R period (ms) the pane knew when the row arrived. `slot` counts periods of this length: once the
   *  operator saves another period, the live one no longer says when the row was heard. */
  periodMs?: number
}

/** What a row heard before a band or mode change was received on. The dial is known for the period
 *  a change caught decoding (the station sends it); a row the pane kept has none, as the pane never
 *  knew it. */
export type HeardOn = Omit<LateDecodes, 'slot' | 'rows' | 'dialMhz'> & { dialMhz?: number }

/**
 * WSJT-X's "Erase decodes after band change" (`settings.eraseDecodesAfterBandChange`, default off)
 * as this window last read its settings: App and each pop-out note it whenever their settings load
 * or change. Read by a pane at the moment its band changes, never on a timer.
 */
let eraseAfterBandChange = false

/** Note the station's "Erase decodes after band change" (absent = off, WSJT-X's default). */
export function noteEraseDecodesAfterBandChange(on: boolean | undefined): void {
  eraseAfterBandChange = on === true
}

/** Whether a band change wipes the decode panes ({@link noteEraseDecodesAfterBandChange}). */
export function eraseDecodesAfterBandChange(): boolean {
  return eraseAfterBandChange
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(() => {
  eraseAfterBandChange = false
})

/** The key of a row heard before a band or mode change: the period it was heard in, not a slot, so
 *  a row the pane kept and the same line in the period the change caught decoding are ONE row. */
function heardId(periodStart: number, d: DecodeRow): string {
  return `late|${periodStart}|${d.message}|${Math.round(d.freqHz / 5)}`
}

/** What an erase remembers a received row by once the station can offer it as the period a change caught
 *  decoding: the period it was heard in and its text, NOT its pitch. That period is decoded afresh, and a full
 *  pass can put a line a few Hz from where its early pass did. The engine counts a message once a period too. */
function erasedKey(periodStart: number, d: DecodeRow): string {
  return `${periodStart}|${d.message}`
}

/** A run of periods (ingest slots, inclusive) this pane missed that the station no longer held,
 *  so they could not be filled in (#452). */
export interface HistoryGap {
  from: number
  to: number
}

/** The refill a pane owes after missing periods: ingest slots `from..=to`, asked under `epoch`. */
export interface RefillAsk {
  from: number
  to: number
  epoch: number
}

/** The newest gaps a pane keeps a marker for. */
const MAX_GAPS = 50

/** Periods missed that begin between two adjacent drawn rows' slots (either order): the marker goes
 *  where the missing stretch STARTS. Our own overs of those periods still draw (the ring re-sends
 *  them), so a gap is seldom bare of rows end to end. */
export function missedBetween(gaps: readonly HistoryGap[], a: number, b: number): number {
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  let n = 0
  for (const g of gaps) if (lo < g.from && g.from <= hi) n += g.to - g.from + 1
  return n
}

/** A received decode's dedupe key: slot-scoped, so re-polls and a refill of the same line agree. */
function receivedId(slot: number, d: DecodeRow): string {
  return `${slot}|${d.message}|${Math.round(d.freqHz / 5)}`
}

/**
 * Rolling STORE cap, oldest rows dropped first — what a pane KEEPS, not what it draws.
 *
 * ⚠️ THE STORE AND THE RENDER ARE CAPPED SEPARATELY, and conflating them is what made the
 * Rx-Frequency pane forgetful (operator, 2026-08-18: "it's good to be able to look back").
 * Both panes ingest the SAME full decode list and filter at RENDER, so the Rx pane spent its
 * entire budget on band-wide rows it never displays: an 80-decode period on a busy evening
 * filled 300 rows in under four minutes, and the two or three rows on the operator's own
 * frequency — the whole point of that pane — were evicted along with them. A pane that shows
 * five rows was remembering four minutes.
 *
 * Sized for the pane that keeps the least per row stored, then: 3,000 rows is ~10 minutes of a
 * very busy band for Band Activity, and hours of the operator's own frequency for the Rx pane,
 * which is the one an operator actually scrolls back through. The DOM cost does not follow it —
 * see MAX_ROWS.
 */
export const MAX_HISTORY = 3000

/**
 * How many rows a pane may DRAW, newest kept.
 *
 * Unvirtualized rows are the pane's real cost — the cockpit's own 4 Hz ticker comment records
 * that 300 of them per pane is what a machine without GPU compositing can paint. That number
 * is unchanged by the deeper store: the extra history is reachable by scrolling back through
 * what the filter keeps, not by painting more at once.
 */
export const MAX_ROWS = 300

/** The newest `MAX_ROWS` of an ordered list — what the pane actually renders. */
export function renderWindow<T>(ordered: T[]): T[] {
  return ordered.length > MAX_ROWS ? ordered.slice(ordered.length - MAX_ROWS) : ordered
}
/** "On RX freq" tolerance (Hz) — decodes within this of the RX marker. */
export const RX_TOL_HZ = 50
/** Fallback own-TX cycle key width (ms) when a mine row carries no txAt. */
const SLOT_MS = 15_000

/** Same fields, same values. Every DecodeEntry field is a primitive except `heard`, which only
 *  rows heard before a band or mode change carry, and which {@link DecodeHistory.ingest} only ever
 *  hands on as the same object. */
function sameEntry(a: DecodeEntry, b: DecodeEntry): boolean {
  const ka = Object.keys(a) as (keyof DecodeEntry)[]
  if (ka.length !== Object.keys(b).length) return false
  return ka.every((k) => a[k] === b[k])
}

/** T/R period per tier (s) — mirrors the engine's modes::slot_secs. The slot
 * index is floor(epoch_ms / period_ms), so slot × period = the period's UTC start. */
export const TIER_PERIOD_SECS: Record<Tier, number> = {
  FT8: 15,
  FT4: 7.5,
  // FT2's period is FIXED at 3.75 s — the only sub-4-second tier, and the one
  // entry in this table that is a fact rather than a default: there is no FT2
  // period setting to diverge from it.
  FT2: 3.75,
  // FST4/FST4W periods are an operator setting (15..1800); these are the
  // defaults. A decode row's true period comes from the ModeKind the engine
  // tagged it with.
  FST4: 15,
  FST4W: 120,
  // MSK144's period is an operator setting (5/10/15/30); this is the default. Same
  // caveat as FST4/Q65 below — a decode row's true period comes from the engine, and
  // live surfaces should read link.periodSecs, not this table.
  MSK144: 15,
  JT65: 60,
  WSPR: 120,
  // JS8's period follows the TRANSMIT speed setting (30/15/10/6 s for Slow/Normal/Fast/
  // Turbo); this is Normal, the default. A decode row's true period rides the ModeKind the
  // engine tagged it with, exactly as for FST4/Q65/MSK144 above.
  JS8: 15,
  // Q65's period is an operator setting (15/30/60/120/300), so this table cannot
  // state it. 60 is the default and the EME working period; a decode row's true
  // period comes from the ModeKind the engine tagged it with.
  Q65: 60,
  TempoFast: 4,
  TempoDeep: 15,
}

/** UTC epoch-ms of a slot's period start (engine slots count from the Unix epoch). `periodSecs` is
 *  the live T/R period (`link.periodSecs`) where the caller has it; the table's is the default. */
export function periodStartMs(slot: number, tier: Tier, periodSecs: number = TIER_PERIOD_SECS[tier]): number {
  return slot * periodSecs * 1000
}

/** The station's slot clock as the pane knows it: the live T/R period, and the offset (ms, positive =
 *  the computer runs fast) the station steers its slots by (`radio.clockOffsetMs`). */
export interface SlotClock {
  periodMs: number
  offsetMs: number
}

/**
 * The slot an own over was sent in, from its transmit stamp — numbered as the engine numbers slots
 * (`floor(slot-clock ms / period)`), so an over sent in s sorts with the decodes ingested at s.
 *
 * `txAt` is the COMPUTER's clock truncated to the second, so the over went out somewhere in
 * [txAt, txAt + 1 s) of it; the slot clock is that minus the steering offset. An over keys at or
 * after its period's start, and a boundary over a few hundred ms into it, so the period is read from
 * the LATEST moment the stamp allows: the start of the second would put a boundary over (and every
 * FT4 boundary, which falls on the half second) in the period before.
 */
export function ownTxSlot(txAtSec: number, clock: SlotClock): number {
  return Math.floor((txAtSec * 1000 + 999 - clock.offsetMs) / clock.periodMs)
}

/**
 * UTC epoch-ms a row's time column shows: the START of the period it was heard in, as WSJT-X's Band
 * Activity and ALL.TXT stamp a decode. Never the moment the row reached the list (`at`, which the
 * column's tooltip gives): a full-pass decode lands seconds into the NEXT period, and stamped with
 * its arrival it read as heard there. A row ingested at slot s carries audio from slot s-1, as for
 * the period separator. A row heard before a band or mode change keeps the period it was heard in;
 * an own transmission shows when it was sent.
 */
export function rowTimeMs(d: DecodeEntry, tier: Tier, periodSecs?: number): number {
  if (d.heard) return d.heard.periodStartMs
  if (d.mine) return d.at
  return periodStartMs(d.slot - 1, tier, periodSecs)
}

/** UTC HHMMSS (matches WSJT-X's compact time column / period separator). */
export function fmtUtc(atMs: number): string {
  const d = new Date(atMs)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`
}

/**
 * One pane filter predicate. The 'rx' case is the Rx Frequency pane: WSJT-X
 * shows our own TX, EVERY message addressed to MyCall (regardless of audio
 * offset — a caller off-frequency must never be missed), and anything within
 * ±RX_TOL_HZ of the RX marker.
 */
export function passesFilter(d: DecodeRow, filter: DecodeFilter, rxOffsetHz: number): boolean {
  switch (filter) {
    case 'cq':
      return d.isCq
    case 'cq73':
      // The CQ view plus RR73/73 signoffs (tester request): a signoff means that
      // frequency is about to free up. Plain 'cq' above stays signoff-free so the
      // chip existing operators use doesn't change under them. The flag is the
      // engine's parse-typed classification (Msg::is_signoff), not a text match.
      return d.isCq || Boolean(d.signoff)
    case 'me':
      return d.directedToMe
    case 'rx':
      return Boolean(d.mine) || d.directedToMe || Math.abs(d.freqHz - rxOffsetHz) <= RX_TOL_HZ
    case 'b4':
      return d.worked
    case 'new':
      // STRICTLY new ones (entity/grid) — a plain unworked CQ is not a "new one",
      // and including it diluted the chaser's most-used filter into noise.
      return Boolean(d.newDxcc || d.newGrid)
    default:
      return true
  }
}

/** Sort for display. 'time' is WSJT-X chronological: OLDEST first, newest at
 * the bottom (slot order, then first-heard order within a slot).
 *
 * ⚠️ WITHIN A SLOT, RECEIVED ROWS COME BEFORE OWN OVERS. A decode ingested at slot s was heard in
 * s-1; an over in slot s was sent during s, so it always answers or follows those decodes. Their
 * two `at` clocks cannot order them: a decode's is when it reached the pane (a later pass lands
 * seconds into s), an over's is its whole transmit second (often s+0). Compared directly, the 73
 * sent in reply to a station's RR73 drew ABOVE that RR73. */
export function orderEntries(list: DecodeEntry[], sort: DecodeSort): DecodeEntry[] {
  const out = [...list]
  out.sort((a, b) => {
    switch (sort) {
      case 'snr':
        return b.snr - a.snr
      case 'freq':
        return a.freqHz - b.freqHz
      case 'dt':
        return a.dtSec - b.dtSec
      default:
        return (
          (a.era ?? 0) - (b.era ?? 0) ||
          a.slot - b.slot ||
          Number(!!a.mine) - Number(!!b.mine) ||
          a.at - b.at
        )
    }
  })
  return out
}

/**
 * The per-pane rolling history. WSJT-X flow: every period appends its decodes
 * as new lines (a station re-heard NEXT period gets a NEW row — "I see him
 * calling every cycle"); within one period, snapshot re-polls of the same
 * decode list dedupe to a single row (slot-scoped keys). A band or mode change
 * keeps the rows, each marked with what it was heard on and never worked from;
 * a band change wipes them instead when the operator asks for it (WSJT-X's
 * "Erase decodes after band change").
 */
export class DecodeHistory {
  private map = new Map<string, DecodeEntry>()
  private scope: string | null = null
  /**
   * Transmit time (epoch SECONDS) of the newest over this pane has erased, or null.
   *
   * ⚠️ WHY A PANE HAS TO REMEMBER BEING ERASED (#178 reopened, #189). Erase clears the map,
   * and the next 4 Hz poll used to paint the same overs straight back: the engine keeps a
   * 30-deep DISPLAY ring of transmissions already sent and appends ALL of it to EVERY
   * snapshot. That is deliberate on its side — see `own_tx` in engine.rs, where clearing it
   * on a halt is what made an operator's own calls vanish on a band QSY performed under them
   * — so the ring cannot be the thing that forgets. Own-TX rows persist for 30 overs, so
   * Erase appeared to do nothing to them and only restarting Nexus cleared them. Received rows
   * are held back by `erasedRows` instead (below).
   *
   * Per-pane, like the map it guards: Band Activity and Rx Frequency are independent views
   * (WSJT-X), so erasing one must not blank the other. A watermark also keeps the gesture
   * meaning what it says — everything sent UP TO NOW is gone, the next over still arrives.
   */
  private erasedThroughSec: number | null = null
  /**
   * The received rows an Erase took away (id → ingest slot), while the station can still offer them.
   *
   * ⚠️ WHY RECEIVED ROWS NEED IT TOO (#689). The snapshot re-offers the current period's decode list at
   * 4 Hz for the whole period, so a bare wipe was painted straight back by the next poll: Erase blinked
   * and the window filled up again with the last period. WSJT-X's Erase clears the window's text, and
   * only what the decoder prints after it appears, so here a row erased stays gone, and a row first
   * offered after the Erase (a later decoding pass of the same period, the next period) shows. By id,
   * not by slot, for exactly that later pass. Kept until the station can no longer offer it: dropped
   * once the pane has ingested past its slot and no refill still owed or in flight reaches back to it
   * (see {@link ingest}), by a band or mode change, or a reset.
   */
  private erasedRows = new Map<string, DecodeEntry>()
  /**
   * The same rows as the period a change caught decoding re-offers them ({@link ingestLate}), by
   * {@link erasedKey}.
   *
   * ⚠️ FILED BY THE ERASE ITSELF, NEVER BY THE PANE'S OWN BAND OR MODE CHANGE. The engine starts its
   * decoding afresh, and sends the caught period, on changes this pane cannot see: another radio on the
   * same band and mode, a saved T/R period or submode, a hop between FM and SSB, another decode source.
   * Filed only when the pane's scope changed, an erased row came back on each of those.
   *
   * Kept until a wipe or a reset, the newest {@link MAX_HISTORY}.
   */
  private erasedLate = new Set<string>()
  /** The last NAMED band this pane was bound to — what an off-band dial keeps pointing at. */
  private lastBand = ''
  /** The mode the pane is bound to, and its live period (ms) as the last poll gave it: what a row
   *  kept across a change is dated by. */
  private tier: Tier | null = null
  private periodMs: number | null = null
  /** See {@link DecodeEntry.era}: bumped by every band or mode change. */
  private era = 0
  /**
   * Bumped by every change to what {@link entries} returns, and only then.
   *
   * The snapshot re-offers the same decode list at 4 Hz for a whole period, so most polls change
   * nothing; the pane keys its filter/sort pipeline and its re-render on this counter, so a poll
   * that changed nothing costs neither (two panes × 3,000 rows × every poll was a CPU report).
   */
  private ver = 0
  /**
   * #452 — THE PERIODS THIS PANE MISSED. The snapshot's decode list is the CURRENT period only,
   * while our own overs ride the engine's 30-deep ring on every poll (see `erasedThroughSec`). So a
   * pane that stopped ingesting for a while — closed, its window in the background (App Nap,
   * WebKit timer throttling), a pop-out out of sight — came back with the received rows of the
   * periods in between gone for good and our report and RR73 back in place: a contact that read
   * as sent to a station never heard. `lastSlot` is the newest ingest slot; a jump past it is a
   * miss, owed a refill ({@link takeRefill}) from the engine's history.
   */
  private lastSlot: number | null = null
  private ask: { from: number; to: number } | null = null
  /**
   * The first slot of each refill taken ({@link takeRefill}) and not yet answered ({@link applyRefill}).
   * The pane keeps polling while one is in flight, and an erased row of a slot the answer will cover
   * must stay held back until it arrives, or the answer paints it back (#689). A read that fails never
   * answers, so its entry stays until the next wipe; that only keeps erased ids, which are slot-scoped
   * and so never match a later row.
   */
  private inFlight: number[] = []
  /** Bumped by every wipe: a refill asked before one is answered into a pane it no longer fits. */
  private epoch = 0
  private gapList: HistoryGap[] = []

  /** The change counter (see `ver`): equal values mean equal {@link entries}. */
  get version(): number {
    return this.ver
  }

  /**
   * Bind the history to a band+tier. Returns true if the scope changed.
   *
   * WHAT A CHANGE DOES (#684, operator ruling 2026-12-17, "Match WSJT-X"). WSJT-X keeps Band
   * Activity and Rx Frequency across a band change unless Settings ▸ General ▸ "Erase decodes
   * after band change" is ticked (default off), and a mode change erases nothing. So a change
   * KEEPS the rows, and a band change with `eraseAfterBandChange` wipes them as this pane always
   * used to. A kept row is marked with what it was heard on (`heard`, as the period a change
   * catches decoding always was): the pane draws it under that band and never works it, so a
   * double-click cannot start a QSO with a station on a band or mode the radio has left. The
   * engine forgets what it answers from on every change whatever the panes keep
   * (`clear_decode_context`): keeping is display only.
   *
   * AN OFF-BAND EXCURSION IS NOT A BAND CHANGE (operator ruling 2026-08-13: listening off the
   * ham bands is a first-class use case). Off the bands the backend sends `radio.band` as the
   * empty string — "no ham-band claim" — and keyed raw that empty label was a band NAME: a
   * twenty-second listen to WWV off the edge of 40m wiped the pane on the way out AND again on
   * the way back, undoing at the UI layer the backend's own rule that remembers the band it left
   * (`off_band_from`) so returning to it is a return, not a QSY. So the band component ignores an
   * empty label and keeps the last named band, which makes every off-band frequency one scope —
   * the same treatment tuning WITHIN a band already gets, and an off-band excursion is the same
   * kind of move. A TIER change is still a change regardless of where the dial is.
   */
  setScope(band: string, tier: Tier, eraseAfterBandChange = false): boolean {
    const named = band.trim() ? band : this.lastBand
    const was = { band: this.lastBand, tier: this.tier }
    this.lastBand = named
    this.tier = tier
    const key = `${named}|${tier}`
    if (this.scope === key) return false
    const first = this.scope == null
    this.scope = key
    if (!first && was.tier && !(eraseAfterBandChange && was.band !== named)) {
      this.keepAcrossChange(was.band, was.tier)
    } else {
      this.map.clear()
      // A wipe is a fresh pane, not an erase: the new band's own-TX rows are all still to come,
      // and carrying a watermark across would silently hide the first overs on it. Nor does it
      // hold back any received row: everything it is offered shows.
      this.erasedThroughSec = null
      this.erasedRows.clear()
      this.erasedLate.clear()
    }
    this.forgetSlots()
    this.era++
    this.ver++
    return true
  }

  /** Mark every row not already marked as heard on the band and mode being left (see
   *  {@link setScope}). A received row is re-keyed by its period ({@link heardId}); an own over
   *  keeps its key, so the engine's ring re-sending it finds it and leaves it marked.
   *
   *  Erased rows need only their slot keys dropped (a slot number means nothing on the new band or
   *  mode): the period caught decoding is held back by `erasedLate`, where the erase filed them. */
  private keepAcrossChange(band: string, tier: Tier): void {
    this.erasedRows.clear()
    const kept = new Map<string, DecodeEntry>()
    for (const d of this.map.values()) {
      if (d.heard) {
        kept.set(d.id, d)
        continue
      }
      const periodStart = d.mine ? d.at : this.heardFrom(d, tier)
      const id = d.mine ? d.id : heardId(periodStart, d)
      kept.set(id, { ...d, id, heard: { band, tier, periodStartMs: periodStart } })
    }
    this.map = kept
  }

  /** The start (UTC ms) of the period a live received row was heard in, by the T/R period it arrived under. */
  private heardFrom(d: DecodeEntry, tier: Tier): number {
    const periodMs = d.periodMs ?? this.periodMs
    return periodStartMs(d.slot - 1, tier, periodMs != null ? periodMs / 1000 : undefined)
  }

  /** A new transport observation session cannot inherit rows or an erase watermark. */
  reset(): void {
    this.map.clear()
    this.forgetSlots()
    this.erasedThroughSec = null
    this.erasedRows.clear()
    this.erasedLate.clear()
    this.ver++
  }

  /**
   * Ingest one snapshot poll's decode list for the given slot. Returns whether the history
   * changed. A re-polled row that changed nothing keeps its existing entry OBJECT, so a row the
   * pane already drew is the same value next poll; a row whose flags moved (worked, needs) is a
   * new one.
   */
  ingest(decodes: DecodeRow[], slot: number, now: number = Date.now(), clock?: SlotClock): boolean {
    if (clock) this.periodMs = clock.periodMs
    const m = this.map
    let changed = false
    for (const d of decodes) {
      // Skip an own-TX row the operator has already erased — the engine re-offers its whole
      // ring every poll (see `erasedThroughSec`). Only `mine` rows carry `txAt`, and a row
      // without one cannot be aged, so it is kept rather than guessed at.
      if (d.mine && d.txAt != null && this.erasedThroughSec != null && d.txAt <= this.erasedThroughSec)
        continue
      // Own TX rows key by the engine's actual TRANSMIT time (txAt), so the same
      // transmission re-emitted across poll boundaries stays ONE row and each
      // new cycle is a new row. Received decodes key per (slot, message, ~freq):
      // re-polls dedupe, re-transmissions next period append (WSJT-X flow).
      // The message is part of an own row's key because txAt is whole seconds: a mid-over
      // switch (the report on the air, then the 73 the RR73 calls for) records two overs in
      // the same second, and keyed on txAt alone the second replaced the first.
      const id = d.mine
        ? `mine|${d.txAt ?? Math.floor(now / SLOT_MS)}|${d.message}`
        : receivedId(slot, d)
      // A received row the operator erased stays erased (see `erasedRows`).
      if (!d.mine && this.erasedRows.has(id)) continue
      const prev = m.get(id)
      // Keep the first-heard timestamp (chronological position is stable);
      // own-TX rows timestamp by their transmit cycle, not the ingest clock.
      const at = d.mine && d.txAt ? d.txAt * 1000 : (prev?.at ?? now)
      // #15: an own-TX row EVICTED by the row cap and re-served from the engine's
      // 30-deep TX ring must not land in the CURRENT period. It keeps its transmit
      // time (`at` above), but with no surviving entry to inherit a slot from it
      // used the INGEST slot — so a busy band resurrected old CQ calls under the
      // live period separator with stale clock times ("old calls duplicated in
      // the timeline"). Pin it to the period its own transmit time names.
      // (SLOT_MS is the FT8 period; on FT4 the estimate lands an older period —
      // never the live one, which is the failure that matters.)
      // With the pane's slot clock the transmit time names the period exactly
      // ({@link ownTxSlot}) — and must: the ingest `slot` is the last DECODED one, two
      // periods back for an over keyed at a boundary before that period's decodes fold.
      const slotFor =
        prev?.slot ??
        (d.mine && d.txAt != null
          ? clock
            ? ownTxSlot(d.txAt, clock)
            : slot - Math.max(0, Math.round((now - d.txAt * 1000) / SLOT_MS))
          : slot)
      const periodMs = prev ? prev.periodMs : (this.periodMs ?? undefined)
      // An own over the pane kept across a band or mode change stays marked, in its run.
      const next: DecodeEntry = prev?.heard
        ? { ...d, slot: slotFor, at, id, era: prev.era, periodMs, heard: prev.heard }
        : { ...d, slot: slotFor, at, id, era: prev?.era ?? this.era, periodMs }
      if (prev && sameEntry(prev, next)) continue
      m.set(id, next)
      changed = true
    }
    this.cap()
    // A jump past the last slot ingested is periods missed: the refill covers from that slot (its
    // later decodes may have folded after the pane stopped) through this one (its earlier ones).
    if (this.lastSlot != null && slot > this.lastSlot + 1) {
      this.ask = {
        from: Math.min(this.ask?.from ?? this.lastSlot, this.lastSlot),
        to: Math.max(this.ask?.to ?? slot, slot),
      }
    }
    // An erased row of a slot before the last one ingested can no longer be offered: the live list
    // is one period, and a refill starts from the last slot ingested. Unless a refill owed or still in
    // flight reaches back to it: its answer offers it again.
    if (this.lastSlot != null) {
      const floor = Math.min(this.lastSlot, this.ask?.from ?? Infinity, ...this.inFlight)
      for (const [id, e] of this.erasedRows) if (e.slot < floor) this.erasedRows.delete(id)
    }
    if (this.lastSlot == null || slot > this.lastSlot) this.lastSlot = slot
    if (changed) this.ver++
    return changed
  }

  /** The refill owed for periods this pane missed, once: taking it clears it. */
  takeRefill(): RefillAsk | null {
    const ask = this.ask
    this.ask = null
    if (ask) this.inFlight.push(ask.from)
    return ask && { ...ask, epoch: this.epoch }
  }

  /**
   * Fill in the periods an {@link RefillAsk} covers from the station's answer, and mark the ones it
   * no longer held. Returns whether the history changed. A row already here is left as it is (a
   * line is never drawn twice), our own overs are never taken from it (the ring re-sends those),
   * and an answer to an ask made before a band or mode change, an Erase or a reset is dropped.
   * `atOf(slot)` stamps a refilled row: it orders before the live rows of its slot.
   */
  applyRefill(ask: RefillAsk, refill: DecodeRefill, atOf: (slot: number) => number): boolean {
    if (ask.epoch !== this.epoch) return false
    const i = this.inFlight.indexOf(ask.from)
    if (i >= 0) this.inFlight.splice(i, 1)
    let changed = false
    for (const { slot, row } of refill.rows) {
      if (row.mine || slot < ask.from || slot > ask.to) continue
      const id = receivedId(slot, row)
      if (this.map.has(id) || this.erasedRows.has(id)) continue
      this.map.set(id, { ...row, slot, at: atOf(slot), id, era: this.era, periodMs: this.periodMs ?? undefined, refilled: true })
      changed = true
    }
    this.cap()
    // The slots strictly between the two ingests that the station no longer held whole.
    const from = ask.from + 1
    const to = Math.min(ask.to - 1, refill.coveredFrom - 1)
    if (to >= from) {
      this.gapList = [...this.gapList, { from, to }].slice(-MAX_GAPS)
      changed = true
    }
    if (changed) this.ver++
    return changed
  }

  /** The missed periods that could not be filled in, oldest first. */
  gaps(): readonly HistoryGap[] {
    return this.gapList
  }

  private forgetSlots(): void {
    this.lastSlot = null
    this.ask = null
    this.inFlight = []
    this.gapList = []
    this.epoch++
  }

  private cap(): void {
    const m = this.map
    if (m.size > MAX_HISTORY) {
      const drop = m.size - MAX_HISTORY
      const it = m.keys()
      for (let i = 0; i < drop; i++) m.delete(it.next().value as string)
    }
  }

  /**
   * Ingest the period a band or mode change caught while it was decoding (the snapshot's
   * `lateDecodes`), as WSJT-X shows it: after the rows from before the change, under its own slot,
   * with the band, mode, dial and period it was heard on kept on every row. A line of it the pane
   * already showed (an early pass, or a decode streamed before the change) and kept is that same
   * row, now with the dial. Returns whether the history changed; an unchanged re-poll keeps each
   * entry object, as {@link ingest} does.
   */
  ingestLate(late: LateDecodes, now: number = Date.now()): boolean {
    const heard = { band: late.band, dialMhz: late.dialMhz, tier: late.tier, periodStartMs: late.periodStartMs }
    let changed = false
    for (const d of late.rows) {
      if (this.erasedLate.has(erasedKey(late.periodStartMs, d))) continue
      const id = heardId(late.periodStartMs, d)
      const prev = this.map.get(id)
      // A kept row of this period moves into the run the late period belongs to: after the change.
      const next: DecodeEntry = { ...d, slot: late.slot, at: prev?.at ?? now, id, era: this.era, heard }
      // `heard` is a fresh object per call: compare it by its fields, then the rest by value.
      if (
        prev?.heard &&
        prev.heard.band === heard.band &&
        prev.heard.dialMhz === heard.dialMhz &&
        prev.heard.tier === heard.tier &&
        prev.heard.periodStartMs === heard.periodStartMs &&
        sameEntry(prev, { ...next, heard: prev.heard })
      )
        continue
      this.map.set(id, next)
      changed = true
    }
    if (this.map.size > MAX_HISTORY) {
      const it = this.map.keys()
      for (let i = this.map.size - MAX_HISTORY; i > 0; i--) this.map.delete(it.next().value as string)
    }
    if (changed) this.ver++
    return changed
  }

  /**
   * Wipe this pane (WSJT-X "Erase").
   *
   * `nowSec` is the moment being erased THROUGH (epoch seconds, default now): every own-TX
   * row the engine ring re-serves at or before it stays gone. See `erasedThroughSec`. Every
   * received row on show stays gone too, and a row first offered after it shows: see `erasedRows`
   * and `erasedLate`.
   */
  erase(nowSec: number = Math.floor(Date.now() / 1000)): void {
    for (const e of this.map.values()) {
      if (e.mine) continue
      this.erasedLate.add(erasedKey(e.heard?.periodStartMs ?? this.heardFrom(e, this.tier ?? 'FT8'), e))
      if (!e.heard) this.erasedRows.set(e.id, e)
    }
    for (const k of this.erasedLate) {
      if (this.erasedLate.size <= MAX_HISTORY) break
      this.erasedLate.delete(k)
    }
    this.map.clear()
    this.forgetSlots()
    this.ver++
    this.erasedThroughSec =
      this.erasedThroughSec == null ? nowSec : Math.max(this.erasedThroughSec, nowSec)
  }

  /** All entries in insertion (≈ chronological) order. */
  entries(): DecodeEntry[] {
    return Array.from(this.map.values())
  }
}
