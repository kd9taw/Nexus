// Pure filter predicate for the Needed panel — no React, no IO, fully testable.
// Imported by NeededPanel.tsx and tested in neededFilters.test.ts.

import type { NeedAlert, NeedTag } from './types'
import { bandOk, privilegeOk, searchMatcher, stateOk } from './spotFilters'
import { RADEV2 } from './features/freedvList'

/** Need-type filter buckets surfaced in the filter bar. */
export type NeedTypeFilter =
  | 'all'
  | 'wanted'
  | 'atno'
  | 'newBand'
  | 'newMode'
  | 'newZone'
  | 'newGrid'
  | 'newState'
  | 'newIota'
  | 'newPark'
  | 'confirm'
  | 'dxped'
  | 'pota'
  | 'sota'
  | 'wwff'

/** The operating-mode classes a need can carry. */
export type ModeClass = 'Digital' | 'CW' | 'Phone'
export const MODE_CLASSES: readonly ModeClass[] = ['Digital', 'CW', 'Phone']

/** What a mode chip names: a class, or RADEV2, which the awards count as Phone and the board lists apart. */
export type ModeChip = ModeClass | typeof RADEV2
export const MODE_CHIPS: readonly ModeChip[] = [...MODE_CLASSES, RADEV2]

/** Per-mode visibility — the operator ticks the modes they actually operate. Independent
 * per mode (multi-select), so a non-CW op can show Phone+Digital and hide CW. */
export type ModeSet = Record<ModeChip, boolean>
export const ALL_MODES_ON: ModeSet = { Digital: true, CW: true, Phone: true, RADEV2: true }

/** The mode a row shows, sorts by and is searched by: RADEV2 for a station from the FreeDV list, else its own
 *  `mode`. That one stays Phone, which is what a click, the awards and the license go by. */
export function shownMode(a: Pick<NeedAlert, 'mode' | 'rule'>): string {
  return a.rule === 'freedvList' ? RADEV2 : a.mode
}

export interface NeededFilters {
  needTypes: NeedTypeFilter[]  // multi-select; empty = All. Never contains 'all'.
  bands: string[]              // multi-select; empty = All
  modes: ModeSet               // each mode independently on/off; default all on
  // The Spots board's filters, by its rules (spotFilters.ts). Each OFF by default, and off for a
  // record written before they existed, so an operator's board never hides more on upgrade.
  licensedOnly: boolean        // "My privileges"
  states: string[]             // US-state multi-select; empty = All
  // #628: the buckets the operator HIDES outright. The need-type chips only ever add rows, so a POTA
  // activator who is also a new state got in whatever was done with the POTA chip. Empty (and absent
  // in a record written before it existed) hides nothing.
  hiddenTypes: HideableNeedType[]
}

/** The buckets that can be hidden outright: the programmes' and the new park's, the rows an operator
 *  who does not chase parks or summits wants off the board whatever else the station needs. */
export type HideableNeedType = 'pota' | 'sota' | 'wwff' | 'newPark'
export const HIDEABLE_NEED_TYPES: readonly HideableNeedType[] = ['pota', 'sota', 'wwff', 'newPark']

export const DEFAULT_FILTERS: NeededFilters = {
  needTypes: [],
  bands: [],
  modes: { ...ALL_MODES_ON },
  licensedOnly: false,
  states: [],
  hiddenTypes: [],
}

/** NeedTag → filter bucket mapping. TOTAL (`Record`, not `Partial`) on
 * purpose: the map used to omit `Wanted` — the TOP tier at 120 — so any active
 * filter hid the operator's own watch-list rows, with no chip to ask for them.
 * A new NeedTag now fails to compile until it names its bucket. */
const TAG_TO_BUCKET: Record<NeedTag, NeedTypeFilter> = {
  Wanted:    'wanted',
  NewEntity: 'atno',
  NewBand:   'newBand',
  NewMode:   'newMode',
  NewZone:   'newZone',
  NewGrid:   'newGrid',
  NewState:  'newState',
  NewIota:   'newIota',
  NewPark:   'newPark',
  Confirm:   'confirm',
  Dxped:     'dxped',
  Pota:      'pota',
  Sota:      'sota',
  Wwff:      'wwff',
}

/** The valid persisted values — localStorage may hold a stale/renamed bucket
 * from an older build; an unknown value must fall back to 'all', not silently
 * empty the board with no active chip. */
export const NEED_TYPE_VALUES: readonly NeedTypeFilter[] = [
  'all', 'wanted', 'atno', 'newBand', 'newMode', 'newZone', 'newGrid', 'newState', 'newIota', 'newPark', 'confirm', 'dxped', 'pota', 'sota', 'wwff',
]

/** True when the alert matches the given filter set (all filters AND together). `query` is the
 *  head's search box, kept apart from the saved filters: it lives for the session, as on Spots. */
export function filterAlerts(alerts: NeedAlert[], filters: NeededFilters, query = ''): NeedAlert[] {
  const search = searchMatcher(query)
  return alerts.filter((a) => {
    // ---- The rules the Spots board shares (spotFilters.ts) ----
    if (!privilegeOk(filters.licensedOnly, a.licensed)) return false
    if (!stateOk(filters.states, a.state)) return false
    // What a need row holds that a search can mean: call, entity, mode and the exact mode it was
    // heard in (the Spots row's mode and submode), band, frequency. A need has no spotter.
    const freq = a.freqMhz != null ? a.freqMhz.toFixed(4) : ''
    if (search && !search([a.call, a.entity, shownMode(a), a.mode, a.exactMode ?? '', a.band, freq])) {
      return false
    }

    // ---- Hidden buckets: a row carrying any of them is off the board, whatever else it needs ----
    if (filters.hiddenTypes.length > 0) {
      const hidden: readonly NeedTypeFilter[] = filters.hiddenTypes
      if (a.tags.some((t) => hidden.includes(TAG_TO_BUCKET[t]))) return false
    }

    // ---- Need-type multi-select (OR across the picked buckets; empty = all) ----
    if (filters.needTypes.length > 0) {
      const matches = a.tags.some((t) => {
        const bucket = TAG_TO_BUCKET[t]
        return bucket !== undefined && filters.needTypes.includes(bucket)
      })
      if (!matches) return false
    }

    // ---- Band multi-select ----
    if (!bandOk(filters.bands, a.band)) return false

    // ---- Mode multi-select: keep only the operator's enabled modes (an unknown mode
    // class always shows, so the board never silently swallows a need it can't classify).
    // RTTY/FT8/FT4/JTTY are Digital submodes (no separate chip), so the Digital toggle governs them. ----
    const cls = (
      a.mode === 'RTTY' || a.mode === 'FT8' || a.mode === 'FT4' || a.mode === 'JTTY' ? 'Digital' : shownMode(a)
    ) as ModeChip
    if (MODE_CHIPS.includes(cls) && !filters.modes[cls]) return false

    return true
  })
}

/** Human-readable age string derived from an admittedAt unix-seconds timestamp.
 * Returns null when admittedAt is null/undefined. */
export function ageLabel(admittedAt: number | null | undefined): string | null {
  if (admittedAt == null || admittedAt <= 0) return null
  const diffSec = Math.max(0, Math.floor((Date.now() / 1000) - admittedAt))
  if (diffSec < 90) return 'just now'
  const mins = Math.round(diffSec / 60)
  return `${mins} min ago`
}
