// WHICH SIGNAL A ROW IS — the classification table of the signals module (tokens/signals): which meaning
// each need tag of the need engine (types `NeedTag`), each need category of the decode feed
// (features/needVisuals `NeedCat`) and each of a decode's own flags is drawn as, and which one of them
// colours a row. Every FT feed, the Needed on this band widget and the highlight list
// (features/signalHighlights) read it, so they agree. Pure: no React, no IO.
//
// WHAT IT GUARANTEES
//   · ONE ROW PER NEED TAG AND PER NEED CATEGORY, checked by the compiler (`Record<NeedTag, …>`,
//     `Record<NeedCat, …>`): one the engine adds later does not compile until it is classified here.
//   · A DECODE'S OWN FLAGS: my own transmission is "my-tx", a message to my call "my-call", a CQ "cq", a
//     LoTW user "lotw" (a tag in every preset but WSJT-X's).
//   · A ROW TAKES THE COLOUR OF THE HIGHEST MEANING IT CARRIES that the highlight list has switched on and
//     gives a colour (`leadSignal` over `colourOrder`); every other meaning it carries is a tag only.
//   · A need is a COLOURED meaning (it has a signal id, which the highlight list orders and switches on
//     and off) or a TAG-ONLY one (null: the signals module's `TAG_ONLY` set, a text tag that never takes
//     a bar, a wash or a fill). Nothing else.
//   · The mapping follows the need engine's own words: a new band is "entity worked, this band not"
//     (features/needs `NEED_TIER`), which is the signals module's "new DXCC on this band"; a call the
//     operator asked for by name (`Wanted`) is the watch list's meaning. New mode, IOTA, a park not yet
//     worked, a confirmation and the activity labels have no colour of their own in any preset.
import type { NeedTag } from '../types'
import type { SignalId } from '../tokens/signals'
import type { NeedCat } from './needVisuals'
import type { HighlightRow } from './signalHighlights'

/** The signal each need tag is drawn as; null for a tag-only need (see the header). */
export const NEED_SIGNAL: Readonly<Record<NeedTag, SignalId | null>> = {
  Wanted: 'watch',
  NewEntity: 'new-dxcc',
  NewBand: 'new-dxcc-band',
  NewZone: 'new-zone',
  NewGrid: 'new-grid',
  NewState: 'new-state',
  NewMode: null,
  NewIota: null,
  NewPark: null,
  Confirm: null,
  Dxped: null,
  Pota: null,
  Sota: null,
  Wwff: null,
}

/** Whether a need is one the highlight list lets through: a tag-only need always (the list has no switch
 *  for it), a coloured one while its meaning is switched on. */
export function needListed(tag: NeedTag, enabled: (s: SignalId) => boolean): boolean {
  const s = NEED_SIGNAL[tag]
  return s == null || enabled(s)
}

/** The signal each need category of the decode feed is drawn as; null for a tag-only one. The same meanings as
 *  `NEED_SIGNAL` (the categories are the tags, grouped as the feed's icons are). */
export const CAT_SIGNAL: Readonly<Record<NeedCat, SignalId | null>> = {
  wanted: 'watch',
  entity: 'new-dxcc',
  band: 'new-dxcc-band',
  zone: 'new-zone',
  grid: 'new-grid',
  state: 'new-state',
  mode: null,
  iota: null,
  park: null,
  confirm: null,
  dxped: null,
  pota: null,
  sota: null,
  wwff: null,
}

/** Every meaning a decode carries: its own flags, then its needs (see the header). */
export function decodeSignals(d: { mine?: boolean; directedToMe?: boolean; isCq?: boolean; lotwUser?: boolean }, cats: readonly NeedCat[]): SignalId[] {
  const out: SignalId[] = []
  if (d.mine) out.push('my-tx')
  if (d.directedToMe) out.push('my-call')
  for (const c of cats) {
    const s = CAT_SIGNAL[c]
    if (s && !out.includes(s)) out.push(s)
  }
  if (d.isCq) out.push('cq')
  if (d.lotwUser) out.push('lotw')
  return out
}

/** Every meaning a heard station carries (the roster, the Stations list, Needed on this band): its needs here, the
 *  watch list, LoTW. */
export function stationSignals(tags: readonly NeedTag[], watched: boolean, lotw?: boolean): SignalId[] {
  const out: SignalId[] = watched ? ['watch'] : []
  for (const t of tags) {
    const s = NEED_SIGNAL[t]
    if (s && !out.includes(s)) out.push(s)
  }
  if (lotw) out.push('lotw')
  return out
}

/** The meanings that can colour a row, highest first: switched on in the highlight list and given a colour there
 *  (the watch list's meaning has the operator's own colours, so it always has one). */
export function colourOrder(rows: readonly HighlightRow[]): SignalId[] {
  return rows.filter((r) => r.enabled && (r.colour != null || r.id === 'watch')).map((r) => r.id)
}

/** The meaning that colours a row: the first of `order` it carries, or null for a row no meaning colours. */
export function leadSignal(meanings: readonly SignalId[], order: readonly SignalId[]): SignalId | null {
  return order.find((s) => meanings.includes(s)) ?? null
}
