// WHICH SIGNAL A NEED IS — the one table that says which meaning of the signals module (tokens/signals)
// each need tag of the need engine (types `NeedTag`) is drawn as, so every FT feed, the Needed on this
// band widget and the highlight list (features/signalHighlights) agree on it. Pure: no React, no IO.
//
// WHAT IT GUARANTEES
//   · ONE ROW PER NEED TAG, checked by the compiler (`Record<NeedTag, …>`): a tag the engine adds later
//     does not compile until it is classified here.
//   · A need is a COLOURED meaning (it has a signal id, which the highlight list orders and switches on
//     and off) or a TAG-ONLY one (null: the signals module's `TAG_ONLY` set, a text tag that never takes
//     a bar, a wash or a fill). Nothing else.
//   · The mapping follows the need engine's own words: a new band is "entity worked, this band not"
//     (features/needs `NEED_TIER`), which is the signals module's "new DXCC on this band"; a call the
//     operator asked for by name (`Wanted`) is the watch list's meaning. New mode, IOTA, a park not yet
//     worked, a confirmation and the activity labels have no colour of their own in any preset.
import type { NeedTag } from '../types'
import type { SignalId } from '../tokens/signals'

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
