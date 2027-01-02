// The raw "Spots" board — every recent cluster/RBN spot (CW/Phone/Digital, all sources),
// NOT needs-gated. This is the firehose view: see everything,
// filter client-side. The Needed board stays the curated "what to work" list; this is the
// "what's on the air" list. Single-click a row to QSY/work the spot.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every operator-visible
// string comes from the catalog; a hardcoded one fails CI. What does NOT come from it: every
// value a row prints (callsign, spotter, entity, US state, band, mode/submode, frequency,
// comment) and the age column below — all data and measurement, invariant in every locale.
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useSessionState } from '../useSessionState'
import { useRememberedChoice, useRememberedList } from '../useRememberedList'
import type { BandChannel, FieldDayStatus, NeedAlert, NeedTag, SpotRow } from '../types'
import { callCardTrigger, qrzPageOf } from './CallCard'
import { useCallMenu } from './useCallMenu'
import { azimuthLabel, azimuthTitle, azimuthTo } from '../grid'
import { useEntityCentroids } from '../features/entityCentroids'
import { alertsByCall, alertsForSurface, confirmOnlyOnWorkedBand, isActivityTag } from '../features/needs'
import { NEED_CHIP } from '../features/needVisuals'
import { CONTINENT_CODES } from '../features/dxccGeo'
import { bandOk, presentStates, privilegeOk, searchMatcher, stateOk } from '../spotFilters'
import { OsnCredit, OsnScoreChip } from './OsnScoreChip'
import { scoreFor, useOsnScores } from '../features/osnScores'
import { FilterSearch, PrivilegesChip, StateChips } from './SharedFilterChips'
import { HideCallsPicker } from './HideCallsPicker'
import { isCallHidden, isCallHiddenScoped, useHideCalls } from '../features/hideCalls'
import { hasOverridingNeed, isHiddenByCountry, useCountryExclude } from '../features/countryExclude'
import { baseCall, sameCall } from '../callsign'
import { t } from '../i18n'
import { useLocale } from '../i18n/useLocale'
import { quietlyEqual } from '../keepAliveProps'
import { hiddenBandRows, onHiddenBand, useMyBands } from '../features/myBands'
import { BandFilterChips } from './BandFilterChips'
import { HiddenBandsNote } from './HiddenBandsNote'
import { spotMarkWords, spotMultTag, useContestSpotMarker } from '../features/contestSpotMarks'
import { useWatchMatch } from '../watchlist'
import { WatchTile } from './WatchTile'
import { SpotsSpotMe, type SpotMeStation } from './SpotsSpotMe'
import { SpotDialog } from './SpotDialog'
import { WorkedWindowSelect, isWorkedWindow, workedWithin, type WorkedWindow } from './WorkedWindowSelect'
import { setPounceSpotterFilter } from '../api'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { RADEV2 } from '../features/freedvList'

type SortKey = 'age' | 'call' | 'entity' | 'state' | 'band' | 'freq' | 'mode'

/** cty.dat's continent codes, in the order the spotted-from chips show them (#174). Tokens,
 * not prose: the same two letters in every language. The shared list — Band Activity's
 * hide-by-continent and the decode alert scope read the same one. */
const CONTINENT_ORDER = CONTINENT_CODES

/** What the board hides by country while "Spots too" is off: nothing. */
const NO_COUNTRIES: ReadonlySet<string> = new Set()

/** Compact age string from seconds-since-received (−1 = unknown). A number and its unit
 * letter, with no prose in it at all — a measurement, so it is not a catalog string. Connect's
 * Getting Out box prints its receivers' ages with it too, so the two lists read alike. */
export function ageLabel(secs: number): string {
  if (secs < 0) return '—'
  if (secs < 60) return `${secs}s`
  if (secs < 3600) return `${Math.round(secs / 60)}m`
  return `${Math.round(secs / 3600)}h`
}

/** How long ago the operator worked a station, for the row badge. `ageLabel`'s vocabulary, with
 * DAYS added: the worked windows reach a week, and "168h" is not a thing anyone reads. YEARS too, for
 * Always, which reaches the whole log. */
function workedAgeLabel(secs: number): string {
  const days = Math.round(secs / 86_400)
  return secs < 86_400 ? ageLabel(secs) : days < 365 ? `${days}d` : `${Math.floor(days / 365)}y`
}

// The worked window, its rule and its picker are shared with the Call Roster.
export { WORKED_WINDOWS, isWorkedWindow, workedWithin, type WorkedWindow } from './WorkedWindowSelect'

/** Whether the Needed board holds a New IOTA need for this station's group. */
export function iotaNeeded(alerts: NeedAlert[] | undefined, iota: string): boolean {
  return (alerts ?? []).some((a) => a.tags.includes('NewIota') && a.iota === iota)
}

/**
 * Does a need the Needed board admitted still apply HERE — on the band and mode this spot is on?
 *
 * The rescue that makes Hide worked safe, and it is the roster's own rule rather than one of this
 * panel's: gate the call's alerts to the surface (`alertsForSurface` — a 40 m new-band slot says
 * nothing about a 20 m spot), then keep the row if anything that survives is a real NEED. An
 * activity label (POTA/SOTA/DXpedition) is not: being a DXpedition is not something you can need. Nor
 * is a confirmation alone on a station already worked on this band (`workedBand`): every contact waits
 * for its QSL, so counting it kept each station just worked on the board (#752; the roster's #350).
 *
 * The answer is the need itself, for the row to name: the first real one, a confirmation only when it is
 * all there is; null = nothing needed here.
 */
export function needHere(alerts: NeedAlert[] | undefined, band: string, mode: string, workedBand?: boolean): NeedTag | null {
  const tags = alertsForSurface(alerts, band, mode).flatMap((a) => a.tags.filter((tag) => !isActivityTag(tag)))
  return confirmOnlyOnWorkedBand(tags, workedBand) ? null : (tags.find((tag) => tag !== 'Confirm') ?? tags[0] ?? null)
}

/** Whether this row is one Hide worked is for: worked inside the window, or, while a contest runs, a dupe in
 *  that contest whatever the window, and nothing worked before it (#752; operator, 2026-12-27). */
function workedAsHidden(s: SpotRow, window: WorkedWindow): boolean {
  return s.contestDupe ?? workedWithin(s, window)
}

export function neededHere(alerts: NeedAlert[] | undefined, band: string, mode: string, workedBand?: boolean): boolean {
  return needHere(alerts, band, mode, workedBand) != null
}

export interface SpotsPanelProps {
  spots: SpotRow[]
  bandPlan: BandChannel[]
  selectedCall: string | null
  onSelect: (call: string) => void
  /** Work the spot — QSY to its freq/mode and open the matching cockpit. */
  onWork: (spot: SpotRow) => void

  onPopOut?: () => void
  /** The operator's own square — origin for the beam heading beside each entity. A
   * cluster/RBN spot carries no grid, so that heading is always the entity centre. */
  myGrid?: string
  /** The Needed board's alerts, for the ONE thing Hide worked asks of them: a station still
   * needed on the band and mode it is spotted on is never hidden as worked (`neededHere`).
   * Absent = no rescue, which only ever shows fewer rows, never more. */
  needAlerts?: NeedAlert[]
  /** Hosted as a PANE of another screen rather than as the Spots view — see SpotsPane. The
   *  Spots view passes none and is exactly as it was. */
  pane?: SpotsPane
  /** The running contest, passed by the CW and Phone cockpits' pane: a dupe row is struck through
   *  and dimmed and says DUPE, a row that would be a new multiplier says MULT
   *  (`features/contestSpotMarks.ts`). Absent = only DUPE, on the rows the station says it of
   *  (`SpotRow.contestDupe`). */
  fieldDay?: FieldDayStatus | null
  /** The station, for the Spot me in the board's head (SpotsSpotMe.tsx: one cluster spot of the
   *  operator's own call per press, its comment "CQ <mode>"). App gives it to every host of the board;
   *  absent = no Spot me. */
  spotMe?: SpotMeStation
  /** The operator's own call, and the station the sequencer or the contest is working (the Call Roster's
   *  `workingCall`): their spots stay although their country is hidden. */
  myCall?: string
  workingCall?: string | null
  /** This board IS the window Pop out opened (DetachedPanel's `?panel=spots`): as it first mounts it takes
   *  the filters the view handed over with the press (`adoptPopOutFilters`). Absent, the board opens on its
   *  own copy, or the defaults, as every other host does. */
  poppedOut?: boolean
  /** The lead of the Spots section's board (features/sections/SectionBoard): the same board, drawn in the board's
   *  cell as a panel rather than as the window's view, its head the section's toolbar. */
  section?: boolean
}

/**
 * The board as a PANE of another screen (#345: the Phone cockpit's Spots pane). A second host of
 * the same component, and everything it needs to be a board of its own:
 *
 *  - `scope` names this host's copy of every filter: `nexus.spots.bands` becomes the key
 *    `nexus.spots.bands.<scope>`, so neither host's chips can move the other's. A pane that names its
 *    modes (a cockpit's) remembers its bands and allowed modes across a restart, each pane its own copy,
 *    as the view remembers its own (operator, 2026-12-17: #686); the rest of its copy goes at exit, and
 *    so does all of Connect's box's, which names no modes. How far back Hide worked reaches is remembered by
 *    every one of them (`WORKED_WINDOW`).
 *  - `modes` are the modes it opens on, and they are an ALLOW-list: a mode that first appears
 *    later stays hidden until its chip is ticked. The view's HIDDEN set does the opposite (a new
 *    mode shows) — right for a firehose, wrong for Phone's "SSB/AM/FM spots on the band you're
 *    on", which a digital mode turning up must not quietly widen. ABSENT (Connect's Spots box, the
 *    firehose in a box), the pane keeps the view's rule — a hidden set, every mode shown — in its
 *    own copy.
 *  - `band` is the radio's band ('' off the plan), and the band filter FOLLOWS it: that band's
 *    chip is lit while it does, and unticking it stops following. ABSENT, there is nothing to
 *    follow and no follow switch is kept (the Connect box, which is not on any band).
 *
 * As a pane it draws no heading of its own (the frame's head names it) and its filter bar opens
 * on the funnel only: the bar is several lines of chips, a pane is a few inches tall, and the
 * funnel still reads "Filtered" and the head still counts "n of m".
 */
export interface SpotsPane {
  readonly scope: string
  readonly modes?: readonly string[]
  readonly band?: string
  /** THE PLACEMENT'S COMPACT FORM (features/widgets/formOption: a Simple board's Spots pane): ONE HEAD LINE. The
   *  count and Filters go in the pane frame's own title line (`headHost`, a place in the frame's head the host
   *  hands over), and the search box and Spot me move into the Filters fold with the filter row. No control is
   *  added or removed: each is one press on Filters away at most. */
  readonly compact?: boolean
  readonly headHost?: HTMLElement | null
}

/**
 * POP OUT OPENS ITS WINDOW ON THE VIEW'S FILTERS (operator, 2026-10-20: copy the main view's filters), and from
 * there each window keeps its own. A browser copies a page's sessionStorage into a window that page opens; the
 * window Rust opens for Pop out starts with none, and the one store both windows reach is localStorage. So the
 * press copies the view's own entries (its bare `nexus.spots.<name>` keys; a pane's carry its scope after the
 * name) into one localStorage record stamped with the time, before it asks for the window, and the window moves
 * them into its own session before its board's first paint. That copy is then the window's own, and goes when
 * the window closes, as before.
 *
 * MODES AND BANDS OUTLIVE THE RUN (`REMEMBERED_FILTERS`), and travel in the same record into the window's own
 * remembered copy. One thing differs: a view with neither has nothing to hand over, so its press leaves them out
 * and the window comes back on the picks it remembers, which is how an operator who filters only in the Pop out
 * gets them back after a restart. A view with either hands over both, as a press always has.
 *
 * Taken once, never stale. The window takes the record only while it holds no copy of its own, so a press that
 * only brings the open window forward, or the window reloading, moves nothing in it. It deletes the record as it
 * reads it, and one stamped more than a minute from now (an earlier press, an earlier run of the app) is deleted
 * unused. A minute leaves room for a slow window: its first paint waits on the operator data, which a computer
 * driving a station from afar fetches from that station.
 */
const POP_OUT_FILTERS_KEY = 'nexus.spotsPopOut.filters'
const POP_OUT_FILTERS_MAX_AGE_MS = 60_000
const VIEW_ENTRY = /^nexus\.spots\.[A-Za-z]+$/
/** The two filters that come back after a restart, each window its own copy. They are what an operator sets up
 *  and means to keep. The rest stay for the run, each for a reason: the search and sort are the question of the
 *  moment, and a search term left over from yesterday would hide nearly the board with no chip to show for it;
 *  Heard on my continent and Hide worked are on again next launch by the operator's choice (how far back Hide
 *  worked reaches is kept: `WORKED_WINDOW`), and the zone filters beside them go with Heard on my continent; the state and
 *  spotted-from chips offer only what the feed holds at launch, so a remembered one would have no chip, and
 *  spotted-from also narrows the Pounce alert, which should not change because a run from last week said so.
 *  My privileges has no such reason against it; it stays for the run only because nobody has asked otherwise. */
const REMEMBERED_FILTERS: readonly string[] = ['nexus.spots.hiddenModes', 'nexus.spots.bands']
/** How far back Hide worked reaches comes back after a restart too, on every host (#752; operator, 2026-12-27). A
 *  view it was picked in hands it over with every press, so the window agrees with it. */
const WORKED_WINDOW = 'nexus.spots.workedWindow'
const isSpotsWindow = (v: unknown): v is WorkedWindow => v === 'always' || isWorkedWindow(v)
/** A band as the band plan spells them (`20m`, `1.25m`, `70cm`, `2.5mm`), whether or not it has spots today. */
const isBandName = (band: string) => /^\d+(\.\d+)?(m|cm|mm)$/.test(band)
/** Modes are whatever the feed sends, so only the plainly broken are refused. An unknown one costs one unlit chip. */
const isModeName = (mode: string) => mode.trim() !== '' && mode.length <= 24

/** This window's copy of the view's filters, as stored. */
function viewEntries(): Record<string, string> {
  const entries: Record<string, string> = {}
  for (let i = 0; i < sessionStorage.length; i++) {
    const key = sessionStorage.key(i)
    if (key == null || !VIEW_ENTRY.test(key)) continue
    const value = sessionStorage.getItem(key)
    if (value != null) entries[key] = value
  }
  return entries
}

/** The press, before it asks for the window: hand the view's filters over. An earlier press's record goes
 *  first, so a record this press cannot store never leaves an older one in its place. */
export function handOffFilters(): void {
  try {
    const filters = viewEntries()
    const remembered = REMEMBERED_FILTERS.map((key) => [key, surfaceGet(key)] as const)
    if (remembered.some(([, value]) => value != null && value !== '[]')) {
      for (const [key, value] of remembered) if (value != null) filters[key] = value
    }
    const reach = surfaceGet(WORKED_WINDOW)
    if (reach != null) filters[WORKED_WINDOW] = reach
    localStorage.removeItem(POP_OUT_FILTERS_KEY)
    localStorage.setItem(POP_OUT_FILTERS_KEY, JSON.stringify({ at: Date.now(), filters }))
  } catch {
    /* storage refused: the window opens on the defaults, as it did before there was a hand-off */
  }
}

/** The window, as its board first mounts: move the view's filters into this window's own session. */
function adoptPopOutFilters(): void {
  try {
    // A copy of its own already (the board mounting again, as on a reload, or React's second render in
    // development): that copy stands.
    if (Object.keys(viewEntries()).length > 0) return
    const raw = localStorage.getItem(POP_OUT_FILTERS_KEY)
    if (raw == null) return
    localStorage.removeItem(POP_OUT_FILTERS_KEY)
    const { at, filters } = JSON.parse(raw) as { at?: unknown; filters?: Record<string, unknown> }
    if (typeof at !== 'number' || Math.abs(Date.now() - at) > POP_OUT_FILTERS_MAX_AGE_MS) return
    for (const [key, value] of Object.entries(filters ?? {})) {
      if (!VIEW_ENTRY.test(key) || typeof value !== 'string') continue
      if (REMEMBERED_FILTERS.includes(key) || key === WORKED_WINDOW) surfaceSet(key, value)
      else sessionStorage.setItem(key, value)
    }
  } catch {
    /* storage refused, or a record that does not parse: the defaults */
  }
}

/** The rows a board draws before it is scrolled (a pane shows a few dozen; the Spots view at 4K under a hundred),
 *  and how many more each time the list is scrolled to the end of what is drawn (see `drawnMax`). */
const SPOTS_FIRST_ROWS = 200
const SPOTS_MORE_ROWS = 200

// THE SPOT LAST CLICKED, whose row stays marked until another is (#795), as the Needed board's does (NeededPanel
// `workedRow`): one per window, so the cockpit a click opens marks it in its own Spots pane, and held in memory only.
// Not the window's selected station, which a band change clears.
let workedSpot: SpotRow | null = null
const workedSpotSubs = new Set<() => void>()
function setWorkedSpot(spot: SpotRow) {
  workedSpot = spot
  workedSpotSubs.forEach((f) => f())
}
function subscribeWorkedSpot(f: () => void) {
  workedSpotSubs.add(f)
  return () => {
    workedSpotSubs.delete(f)
  }
}

/** The clicked spot's row in the list as it is now. A station spotted again is a new row, a little off in frequency
 *  and by another spotter, so it is the call's nearest one on that band in that mode. */
function workedRowIn(spots: SpotRow[], worked: SpotRow): SpotRow | null {
  const off = (s: SpotRow) => Math.abs(s.freqMhz - worked.freqMhz)
  let row: SpotRow | null = null
  for (const s of spots) {
    if (s.call === worked.call && s.band === worked.band && s.mode === worked.mode && (!row || off(s) < off(row))) row = s
  }
  return row
}

/**
 * The board, drawn again only when what it was handed changed in VALUE. Every host builds `pane` and `spotMe`
 * afresh on each render, and on an operating screen the host renders on every 300 ms snapshot poll (twice, on a
 * board: the cockpit, then its frame's store), so a plain component redrew every row each time: with the 20-minute
 * feed's two thousand spots that was the whole main thread, and the waterfall beside it lost its rows (#611). The
 * board's own state, its stores and its context still draw it as before; only a host's render that changed nothing
 * it was given is skipped. Handlers compare by identity (keepAliveProps `quietlyEqual`).
 */
export const SpotsPanel = memo(SpotsPanelView, quietlyEqual)

function SpotsPanelView({ spots, bandPlan, selectedCall, onSelect, onWork, onPopOut, myGrid = '', needAlerts, pane, fieldDay, spotMe, myCall = '', workingCall = null, poppedOut, section }: SpotsPanelProps) {
  // Drawn again when the language changes: a host's render no longer reaches it (the memo above).
  useLocale()
  const marker = useContestSpotMarker(fieldDay)
  // The call menu (Best times first, then watch and hide), on a right-click or the menu key on a row.
  const callMenu = useCallMenu()
  // The Open Spotting Network's scores, beside FT8 and FT4 spots (features/osnScores.ts): the ones the
  // station already holds for stations its radio decoded; the board asks the network for nothing.
  const osn = useOsnScores()
  // What that menu's Hide puts away (#599): the FT lists' hide lists, read the same way — the call, and the
  // row's band where a hide names one. Display only; the Hide calls chip in the head is the way back.
  const hides = useHideCalls()
  // The countries and continents hidden in Band Activity, here too while "Spots too" is ticked in that menu
  // (features/countryExclude; operator, 2026-12-30).
  const countries = useCountryExclude()
  const hiddenCountries = countries.spotsToo ? countries.hidden : NO_COUNTRIES
  // The row-level Spot button (reuses SpotDialog, the same reviewable popup Operate/Phone open):
  // which row's call+freq is being spotted, or null when the popup is closed. A right-there spot
  // for a station already on the board is one click, then the confirm (it posts publicly from the
  // station's own cluster login — the review step is deliberate, never bypassed).
  const [spotRow, setSpotRow] = useState<{ call: string; freqMhz: number } | null>(null)
  // Entity centres — the only geometry the firehose carries (a spot has no grid).
  const centroids = useEntityCentroids()
  // The operator's watch list, live — the matcher the Call Roster and the Stations list ask, so
  // a watched station wears the same WATCH tile on this board.
  const watchOf = useWatchMatch()
  // Whose copy of every filter below: the view's own keys, or this pane's (see SpotsPane). The
  // memos below key on booleans (`isPane`, `allowModes`), never on `pane`: the host passes a fresh
  // object every render.
  const host = pane?.scope
  const isPane = pane != null
  // Which mode rule this host keeps: an ALLOW-list when the pane names the modes it opens on, the
  // view's hidden set otherwise (SpotsPane). Keyed on the NAMES, never on `pane`: Connect's box is
  // a pane that keeps the view's rule.
  const allowModes = pane?.modes != null
  // The window Pop out opened: the view's filters, moved into this window's own session before a filter
  // below reads it. A state initializer, so it runs as the board mounts and never on a later render.
  useState(() => {
    if (poppedOut) adoptPopOutFilters()
  })
  // ONE flat mode filter: the SPECIFIC modes present (CW/Phone/FT8/FT4/RTTY/Digital…), each a
  // show/hide toggle. The view stores the HIDDEN set (empty = all shown) so a mode that first
  // appears mid-session shows by default instead of being silently hidden. A pane that names its
  // modes stores the SHOWN set instead — it opens on them, and a new one must not widen it by
  // arriving. One key per semantic, each kept by the host it belongs to; a chip toggles membership
  // in whichever this host keeps, which flips that chip either way.
  // A cockpit's pane (one that names its modes) remembers its allowed modes and bands across a restart; the band
  // the rig is on is followed afresh each run, as `followBand` below starts on.
  const [hiddenModes, setHiddenModes] = useRememberedList('nexus.spots.hiddenModes', allowModes ? null : host, isModeName)
  const [shownModes, setShownModes] = useRememberedList('nexus.spots.shownModes', allowModes ? host : null, isModeName, {
    remember: true,
    init: pane?.modes,
  })
  const [bands, setBands] = useRememberedList('nexus.spots.bands', host, isBandName, { remember: allowModes }) // empty = all
  // My bands: a hidden band's rows leave the board (features/myBands `hiddenBandRows`) until its note is pressed.
  const my = useMyBands()
  const [showHiddenBands, setShowHiddenBands] = useSessionState('nexus.spots.hiddenBandRows', false, host)
  // …and so for the rows in hidden countries: their note's press, for this run of the app.
  const [showHiddenCountries, setShowHiddenCountries] = useSessionState('nexus.spots.hiddenCountryRows', false, host)
  // A pane FOLLOWS the radio's band until that band's chip is unticked (SpotsPane). `bands` is
  // then the operator's OTHER picks, and the filter is both. The view, and a pane with no band to
  // follow, keep no such switch.
  const [followBand, setFollowBand] = useSessionState('nexus.spots.followBand', true, pane?.band != null ? host : null)
  const [sort, setSort] = useSessionState<{ key: SortKey; dir: 'asc' | 'desc' }>('nexus.spots.sort', { key: 'age', dir: 'asc' }, host)
  // The filter bar: null until the operator presses Filter, then whatever they chose (#628). Until then the
  // view opens it for an active filter (below), so a filter hiding rows is on screen at launch.
  const [filtersOpen, setFiltersOpen] = useSessionState<boolean | null>('nexus.spots.filtersOpen', null, host)
  // Freeform search over the firehose: space-separated terms AND together, each term
  // matching ANY field (call/entity/spotter/mode/band/frequency) — so "w1 20m cw"
  // narrows to W1-calls spotted on 20 m CW.
  const [query, setQuery] = useSessionState('nexus.spots.query', '', host)
  // Privilege filter (operator 2026-07-21): hide spots you may not transmit to. The
  // `licensed` flag is computed backend-side from the SAME tables as the TX lockout;
  // an Open-class (non-US) operator has every spot licensed, so the toggle is a no-op.
  const [licensedOnly, setLicensedOnly] = useSessionState('nexus.spots.licensedOnly', false, host)
  // "Heard on my continent" — keep only spots at least one voice on the operator's OWN
  // CONTINENT reported. The same question the Needed board asks; the panel had no locality test
  // at all, so a US operator saw JA stations only Europe and Asia had heard, which says nothing
  // about a path from here (operator, 2026-08-19).
  //
  // ⚠️ IT WAS LABELLED "Heard near me", and a reporter asked us to BUILD a "spotted from Europe
  // only" filter while standing in front of it, default on. The label named a feeling; the
  // predicate is a continent. The words on the chip now say what the tooltip always did.
  //
  // DEFAULT ON, and the count of what it hides is printed beside it — a filter that removes
  // rows silently is how "my spots disappeared" becomes an unanswerable report.
  const [localOnly, setLocalOnly] = useSessionState('nexus.spots.localOnly', true, host)
  // #811: the same question of my own CQ zone and my own ITU zone. OFF until pressed: a zone is a small place, and
  // most boards would be all but empty.
  const [cqZoneOnly, setCqZoneOnly] = useSessionState('nexus.spots.cqZoneOnly', false, host)
  const [ituZoneOnly, setItuZoneOnly] = useSessionState('nexus.spots.ituZoneOnly', false, host)
  // Hide worked (operator decision 2026-09-17): a station already in the log is not what an
  // operator is scanning this board for. DEFAULT ON, like the locality chip, and for the same
  // reason it prints its count: what it hides has to be visible and one click away.
  const [hideWorked, setHideWorked] = useSessionState('nexus.spots.hideWorked', true, host)
  // How far back "worked" reaches. Kept over a restart, unlike Hide worked itself, and validated on
  // read — a stale or hand-edited value falls back to the UTC day rather than hiding nothing.
  const [workedWindow, setWorkedWindow] = useRememberedChoice<WorkedWindow>(WORKED_WINDOW, host, isSpotsWindow, 'utcDay')
  // US-state (WAS) filter, from the roster-resolved state on each spot. Empty = all.
  const [states, setStates] = useSessionState<string[]>('nexus.spots.states', [], host)
  // #174 — where a spot was REPORTED from: the continents and DXCC countries of every voice for
  // it (spotter + corroborators), resolved in Rust because the UI has no cty.dat. Empty = all.
  // A spot stays when ANY voice matches — the same "one voice is enough" rule as the continent
  // chip, which asks the narrower question "heard on MY continent".
  const [spotterConts, setSpotterConts] = useSessionState<string[]>('nexus.spots.spotterConts', [], host)
  const [spotterEntities, setSpotterEntities] = useSessionState<string[]>('nexus.spots.spotterEntities', [], host)
  // Pounce follows the Spots view's own Spotted-from chips (#174), so narrowing the board to
  // France also keeps the rare-DX alert to spots heard from France. Only the view's copy: a pane
  // on another screen keeps chips of its own for its own box. Sent on every change and on mount;
  // the station applies them before its alert gate, and nothing is saved.
  useEffect(() => {
    if (host !== undefined) return
    setPounceSpotterFilter(spotterConts, spotterEntities).catch(() => {})
  }, [host, spotterConts, spotterEntities])

  const knownBands = useMemo(() => new Set(bandPlan.map((b) => b.band)), [bandPlan])

  // The band a pane follows, and the band filter with it folded in. Derived at render, never
  // copied into state: the radio changing band IS the follow, with no effect to fire late.
  const rigBand = pane?.band ?? ''
  const shownBands = useMemo(
    () => (isPane && followBand && rigBand && !bands.includes(rigBand) ? [...bands, rigBand] : bands),
    [isPane, followBand, rigBand, bands],
  )

  // The band a pane follows always has a chip (it is the one way to stop following it), and so
  // does a picked band: a filter with no chip empties the board and cannot say why.
  const keptBands = useMemo(() => (rigBand ? [...bands, rigBand] : bands), [bands, rigBand])
  // The SPECIFIC modes present in the firehose (skimmer submode, else the class label), in a
  // natural operating order (CW, Phone, then the digital submodes), unknowns trailing alpha.
  const availableModes = useMemo(() => {
    const set = new Set<string>()
    for (const s of spots) set.add(s.submode ?? s.mode)
    // So does a hidden mode, for the same reason, whether or not the feed holds it right now.
    for (const m of hiddenModes) set.add(m)
    // And an allowed mode on a pane that names its modes: its lit chip is what explains a board
    // with none of it yet (#686: the Phone pane lost its Phone chip after a restart).
    if (allowModes) for (const m of shownModes) set.add(m)
    const order = ['CW', 'Phone', 'FT8', 'FT4', 'RTTY', 'PSK', 'Digital']
    const rank = (m: string) => {
      const i = order.indexOf(m)
      return i < 0 ? order.length : i
    }
    return [...set].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  }, [spots, hiddenModes, allowModes, shownModes])
  // US states present (resolved for stations heard before with a grid).
  const availableStates = useMemo(() => presentStates(spots), [spots])

  // Is a mode's chip lit? The view keeps the HIDDEN set, a pane naming its modes the SHOWN one.
  const modeShown = (m: string) => (allowModes ? shownModes.includes(m) : !hiddenModes.includes(m))
  // Toggle a mode's visibility: membership in whichever set this host keeps flips its chip.
  const toggleMode = (m: string) =>
    (allowModes ? setShownModes : setHiddenModes)((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]))
  const toggleBand = (b: string) => {
    // The band a pane follows: its chip IS the follow switch. Lit, a click stops following (and
    // drops the band from the other picks too, or the chip would stay lit); dark, it follows again.
    if (pane && b === rigBand) {
      if (shownBands.includes(b)) {
        setFollowBand(false)
        setBands((prev) => prev.filter((x) => x !== b))
      } else setFollowBand(true)
      return
    }
    setBands((prev) => (prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]))
  }
  const toggleState = (st: string) =>
    setStates((prev) => (prev.includes(st) ? prev.filter((x) => x !== st) : [...prev, st]))
  // #174: only the continents and countries some voice in the current feed actually has, like
  // the state chips — a chip that can never match is a trap. Continents in cty.dat's fixed
  // order; countries alphabetical.
  const availableSpotterConts = useMemo(() => {
    const set = new Set<string>()
    for (const s of spots) for (const c of s.spotterConts ?? []) set.add(c)
    return CONTINENT_ORDER.filter((c) => set.has(c)).concat([...set].filter((c) => !CONTINENT_ORDER.includes(c)).sort())
  }, [spots])
  const availableSpotterEntities = useMemo(() => {
    const set = new Set<string>()
    for (const s of spots) for (const e of s.spotterEntities ?? []) set.add(e)
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [spots])
  const toggleSpotterCont = (c: string) =>
    setSpotterConts((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]))
  const toggleSpotterEntity = (e: string) =>
    setSpotterEntities((prev) => (prev.includes(e) ? prev.filter((x) => x !== e) : [...prev, e]))

  const hasActiveFilters =
    shownBands.length > 0 ||
    (allowModes ? availableModes.some((m) => !shownModes.includes(m)) : hiddenModes.length > 0) ||
    licensedOnly ||
    localOnly ||
    cqZoneOnly ||
    ituZoneOnly ||
    hideWorked ||
    states.length > 0 ||
    spotterConts.length > 0 ||
    spotterEntities.length > 0
  // A pane opens its bar on the funnel only (SpotsPane); the view also opens it for an active filter, so what
  // hides rows is on screen by default. Only by default: once Filter is pressed it opens and closes the bar as
  // its label says. It used to stay open whenever a filter was on, and Hide worked starts on, so out of the box
  // the button did nothing (#628).
  const barOpen = filtersOpen ?? (!pane && hasActiveFilters)

  // The Needed board's alerts by call, for the rescue in `neededHere`.
  const needsByCall = useMemo(() => alertsByCall(needAlerts ?? []), [needAlerts])

  const lastWorked = useSyncExternalStore(subscribeWorkedSpot, () => workedSpot)
  // The station being worked, which stays although its country is hidden: the one selected, the sequencer's or the
  // contest's, and the spot last clicked (a click that changes band clears the selection). While this read of the
  // feed is on the board, so do the ones before it: a click that takes up another station then moves no row, and the
  // second press of a double click lands on the row of the first.
  const working = useMemo(() => new Set<string>(), [spots]) // eslint-disable-line react-hooks/exhaustive-deps
  for (const call of [selectedCall, workingCall, lastWorked?.call]) if (call) working.add(baseCall(call))
  const { rows, onHidden, countryHidden, workedHidden, bandCounts } = useMemo(() => {
    // Terms still narrow (AND), which is right here: a spot row is call + entity + spotter
    // + mode + band + frequency flattened together, so "20m ft8" means both. What changed is
    // that a term may now carry `*`/`?` and be matched as a whole-word pattern — `PA*` finds
    // the PA prefix here exactly as it does in the Stations list. A term without a wildcard
    // behaves as it always has, so nobody's saved habits move.
    const search = searchMatcher(query)
    // How many rows Hide worked is holding back RIGHT NOW — counted LAST, after everything else
    // the operator asked for, so the number on the chip is exactly what one click brings back.
    let worked = 0
    // How many rows are in hidden countries, shown now or not: what every other filter lets through, My bands apart
    // (its own note counts those, so a board both empty still says so).
    let inHidden = 0
    // Is the spotted station's country hidden? Band Activity's rule, never the spotter's country.
    const countryOut = (s: SpotRow) =>
      hiddenCountries.has(s.entity) &&
      isHiddenByCountry(
        {
          entity: s.entity,
          call: s.call,
          qsoPartner: working.has(baseCall(s.call)) ? s.call : null,
          addressedToMe: myCall !== '' && sameCall(s.call, myCall),
          needed: hasOverridingNeed(alertsForSurface(needsByCall.get(s.call.toUpperCase()), s.band, s.submode ?? s.mode).flatMap((a) => a.tags)),
        },
        hiddenCountries,
        countries.hideNeeded,
      )
    // The band chips' counts (BandFilterChips), FACETED: every filter here but the band one, so a
    // click on a chip shows exactly as many rows as it says.
    const facet = new Map<string, number>()
    const passed = spots.filter((s) => {
      // The privilege, band, state and search rules are the Needed board's too (spotFilters.ts).
      if (!privilegeOk(licensedOnly, s.licensed)) return false
      if (localOnly && s.spotterLocal === false) return false
      if (cqZoneOnly && s.spotterInMyCqZone === false) return false
      if (ituZoneOnly && s.spotterInMyItuZone === false) return false
      const mode = s.submode ?? s.mode
      if (allowModes ? !shownModes.includes(mode) : hiddenModes.includes(mode)) return false
      const bandIn = bandOk(shownBands, s.band)
      // A state filter hides spots whose state is unknown (cluster spots of unheard stations).
      if (!stateOk(states, s.state)) return false
      // Spotted-from (#174): ANY voice on a chosen continent / in a chosen country keeps the
      // spot. A spot whose voices could not be placed matches nothing, like an unknown state.
      if (spotterConts.length > 0 && !(s.spotterConts ?? []).some((c) => spotterConts.includes(c))) return false
      if (spotterEntities.length > 0 && !(s.spotterEntities ?? []).some((e) => spotterEntities.includes(e))) return false
      if (search && !search([s.call, s.entity, s.spotter, s.mode, s.submode ?? '', s.band, s.freqMhz.toFixed(4)])) return false
      if (isCallHidden(s.call, hides.entries) || isCallHiddenScoped(s.call, s.band || null, hides.scoped, Date.now())) return false
      const outByCountry = countryOut(s)
      // Worked LAST, and the rescue rides with it: a station you still need on THIS band and
      // mode stays whatever the log says, which is what makes hiding by callsign safe. So does
      // a station on your watch list — it counts as a need, worked or not (maintainer,
      // 2026-09-23), as it does under the Call Roster's Hide worked. In a contest worked is a dupe
      // there (`workedAsHidden`). Many contests count a dupe wider than a need, once per band or once in
      // all, so a need saves one too (#752), but not on the band and mode of the contest contact itself:
      // the needs are read off the logbook, which has no contest contact until the contest is merged into it.
      if (
        hideWorked &&
        workedAsHidden(s, workedWindow) &&
        (s.contestWorkedHere || !neededHere(needsByCall.get(s.call.toUpperCase()), s.band, s.submode ?? s.mode, s.workedBand)) &&
        !watchOf({ call: s.call, entity: s.entity, grid: s.grid })
      ) {
        // Not one My bands would still hold back: the count is what one click brings back.
        if (bandIn && (!outByCountry || showHiddenCountries) && (showHiddenBands || !onHiddenBand(s.band, keptBands, my))) worked++
        return false
      }
      if (outByCountry) {
        if (bandIn) inHidden++
        if (!showHiddenCountries) return false
      }
      if (s.band) facet.set(s.band, (facet.get(s.band) ?? 0) + 1)
      return bandIn
    })
    const { rows: filtered, onHidden } = hiddenBandRows(passed, (s) => s.band, keptBands, my, showHiddenBands)
    const dir = sort.dir === 'asc' ? 1 : -1
    filtered.sort((a, b) => {
      let c = 0
      switch (sort.key) {
        case 'age':
          c = a.ageSecs - b.ageSecs
          break
        case 'call':
          c = a.call.localeCompare(b.call)
          break
        case 'entity':
          c = a.entity.localeCompare(b.entity)
          break
        case 'state':
          // Unknown states sort LAST both directions — '—' rows are noise when sorting by state.
          c = (a.state || '\u{10FFFF}').localeCompare(b.state || '\u{10FFFF}')
          break
        case 'band':
          c = a.freqMhz - b.freqMhz // band sort by frequency reads naturally
          break
        case 'freq':
          c = a.freqMhz - b.freqMhz
          break
        case 'mode':
          c = a.mode.localeCompare(b.mode)
          break
      }
      if (c === 0) c = a.ageSecs - b.ageSecs // tiebreak: newest first
      return c * dir
    })
    return { rows: filtered, onHidden, countryHidden: inHidden, workedHidden: worked, bandCounts: facet }
  }, [spots, allowModes, hiddenModes, shownModes, shownBands, states, spotterConts, spotterEntities, sort, query, licensedOnly, localOnly, cqZoneOnly, ituZoneOnly, hideWorked, workedWindow, needsByCall, watchOf, hides.entries, hides.scoped, keptBands, my, showHiddenBands, hiddenCountries, countries.hideNeeded, showHiddenCountries, working, selectedCall, workingCall, myCall, lastWorked])

  // Looked for in the whole feed, not in the rows shown: while a filter hides the row, no other takes its mark.
  const workedRow = useMemo(() => lastWorked && workedRowIn(spots, lastWorked), [spots, lastWorked])
  // Until a row is clicked, the station selected elsewhere in the window (the map, a cockpit) is marked.
  const isMarked = (s: SpotRow) => (lastWorked ? s === workedRow : s.call === selectedCall)

  // THE ROWS ARE DRAWN AS THEY ARE SCROLLED TO (#611). The feed keeps twenty minutes of spots, thousands on a
  // busy band, and every row drawn is a few dozen elements the page carries on every frame. So the board draws
  // the first rows and a marker after them, and each time the marker comes within reach of sight (the list
  // scrolled down to it, or a board taller than what is drawn) it draws the next rows. Every row is still one
  // scroll away; the count in the head is still all of them. Without an IntersectionObserver (jsdom) every row
  // is drawn, as before.
  const [drawnMax, setDrawnMax] = useState(SPOTS_FIRST_ROWS)
  const capped = typeof IntersectionObserver !== 'undefined' && rows.length > drawnMax
  const drawnRows = capped ? rows.slice(0, drawnMax) : rows
  const moreRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = moreRef.current
    if (!capped || !el) return
    // Observed afresh after every step, so a marker still within reach after one draws the next at once.
    const io = new IntersectionObserver((seen) => {
      if (seen.some((e) => e.isIntersecting)) setDrawnMax((n) => n + SPOTS_MORE_ROWS)
    }, { rootMargin: '600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [capped, drawnMax])

  // How many rows the locality filter is holding back RIGHT NOW — the honest half of a filter
  // that is on by default. Counted against everything else the operator has chosen, so it says
  // "hidden from what you asked for", not "hidden from the firehose".
  const farHidden = useMemo(
    () => (localOnly ? spots.filter((s) => s.spotterLocal === false).length : 0),
    [spots, localOnly],
  )

  // `data-col` names the column a header heads, so a host that drops a column (Connect's narrow
  // box, styles.css) can drop its header with it — the Needed board's zone column is the precedent.
  const th = (key: SortKey, label: string) => (
    <button
      type="button"
      data-col={key}
      className={`np-th${sort.key === key ? ' active' : ''}`}
      onClick={() =>
        setSort((p) =>
          p.key === key ? { key, dir: p.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' },
        )
      }
    >
      {label}
      {sort.key === key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
    </button>
  )

  // As a pane the board is CONTENT inside a frame, not a view: no second <main>, none of the
  // view shell's sizing (`.layout.single`), and no heading — the frame's head is its name.
  // On a section board the board's frame is the <main>, and this is the panel in its first cell.
  const Root = pane ? 'div' : section ? 'section' : 'main'
  // The placement's compact form (see `SpotsPane.compact`): the search box and Spot me stand in the Filters fold.
  const compact = pane?.compact === true
  const searchBox = <FilterSearch query={query} onQuery={setQuery} placeholder={t('spots.search.placeholder')} label={t('spots.search.label')} />
  const headEl = (
    <div className="np-head">
      {!pane && <h2>{t('spots.title')}</h2>}
      {/* What this board lists, against Needed: the count's tooltip in every placement. */}
      <span className="np-count np-count-about" title={t('spots.about')}>{rows.length}</span>
      {spots.length !== rows.length && <span className="np-count np-count-filtered">{t('spots.countFiltered', { count: spots.length })}</span>}
      <HiddenBandsNote count={onHidden} shown={showHiddenBands} onToggle={() => setShowHiddenBands((v) => !v)} chipClass="np-chip" />
      {/* The rows in countries hidden in Band Activity, in the same form: how many, and the press that shows them. */}
      {countryHidden > 0 && (
        <button
          type="button"
          className={`np-chip hidden-bands-note hidden-countries-note${showHiddenCountries ? ' active' : ''}`}
          aria-pressed={showHiddenCountries}
          onClick={() => setShowHiddenCountries((v) => !v)}
          title={showHiddenCountries ? t('spots.hiddenCountries.hide.title') : t('spots.hiddenCountries.show.title')}
        >
          {t('spots.hiddenCountries.note', { count: countryHidden })}
        </button>
      )}
      {/* Not in a pane: "every spot on the air" is untrue of a filtered pane. */}
      {!pane && <span className="np-hint">{t('spots.hint')}</span>}
      {!compact && searchBox}
      <button
        type="button"
        className={`np-filter-toggle${barOpen || hasActiveFilters ? ' active' : ''}`}
        onClick={() => setFiltersOpen(!barOpen)}
        title={t('spots.filter.toggle.title')}
        aria-expanded={barOpen}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M1 2.5A.5.5 0 0 1 1.5 2h13a.5.5 0 0 1 .354.854L10 8.707V14.5a.5.5 0 0 1-.724.447l-4-2A.5.5 0 0 1 5 12.5V8.707L1.146 2.854A.5.5 0 0 1 1 2.5z" />
        </svg>{' '}
        {hasActiveFilters ? t('spots.filter.toggle.active') : t('spots.filter.toggle.idle')}
      </button>
      {/* Hide calls — while the row menu (or an FT list) has hidden anyone: the way back (#599). */}
      {hides.entries.length + hides.scoped.length > 0 && <HideCallsPicker chipClass="np-chip" />}
      {/* Spot me: one cluster spot of this station per press (SpotsSpotMe.tsx). Not on a page that
          only watches. */}
      {!compact && spotMe && <SpotsSpotMe {...spotMe} />}
      {onPopOut && (
        <button
          type="button"
          className="np-popout"
          onClick={() => {
            // The window opens on these filters (handOffFilters), so they go over before it is asked for.
            handOffFilters()
            onPopOut()
          }}
          title={t('spots.popOut.title')}
        >
          {t('spots.popOut.label')}
        </button>
      )}
    </div>
  )
  return (
    <Root data-form={compact ? 'compact' : undefined} className={pane ? 'np-board sp-board' : section ? 'panel needed-panel spots-panel section-lead np-section sp-board' : 'layout single needed-panel spots-panel sp-board'}>
      {pane?.compact && pane.headHost ? createPortal(headEl, pane.headHost) : headEl}

      {/* `barOpen`: the funnel's choice, else (on the view) open for an active filter. */}
      {barOpen && (
        <div className="np-filters" role="group" aria-label={t('spots.filters.aria')}>
          {compact && searchBox}
          {compact && spotMe && <SpotsSpotMe {...spotMe} />}
          <div className="np-filter-group np-filter-bands">
            <BandFilterChips
              counts={bandCounts}
              keep={keptBands}
              chipClass="np-chip"
              active={(band) => shownBands.includes(band)}
              onToggle={toggleBand}
              title={(band) => (pane && band === rigBand ? t('spots.filter.band.follow.title', { band }) : undefined)}
            />
          </div>
          {(availableModes.length > 1 || hiddenModes.length > 0) && (
            <>
              <div className="np-filter-sep" aria-hidden="true" />
              <div className="np-filter-group" role="group" aria-label={t('spots.filters.modes.aria')}>
                {availableModes.map((m) => {
                  const shown = modeShown(m)
                  return (
                    <button
                      key={m}
                      type="button"
                      className={`np-chip${shown ? ' active' : ''}`}
                      aria-pressed={shown}
                      onClick={() => toggleMode(m)}
                      title={
                        shown
                          ? t('spots.filter.mode.hide.title', { mode: m })
                          : t('spots.filter.mode.show.title', { mode: m })
                      }
                    >
                      {m}
                    </button>
                  )
                })}
              </div>
            </>
          )}
          {/* US-state chips — only states we could resolve (a station heard before with a grid). */}
          <StateChips
            available={availableStates}
            picked={states}
            onToggle={toggleState}
            ariaLabel={t('spots.filters.states.aria')}
            titleFor={(st) => t('spots.filter.state.title', { state: st })}
          />
          {/* Spotted from (#174) — continents, then countries, of the voices in this feed. */}
          {availableSpotterConts.length > 0 && (
            <>
              <div className="np-filter-sep" aria-hidden="true" />
              <div className="np-filter-group" role="group" aria-label={t('spots.filters.spotterConts.aria')}>
                {availableSpotterConts.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`np-chip${spotterConts.includes(c) ? ' active' : ''}`}
                    aria-pressed={spotterConts.includes(c)}
                    onClick={() => toggleSpotterCont(c)}
                    title={t('spots.filter.spotterCont.title', { continent: c })}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </>
          )}
          {availableSpotterEntities.length > 0 && (
            <>
              <div className="np-filter-sep" aria-hidden="true" />
              <div className="np-filter-group" role="group" aria-label={t('spots.filters.spotterEntities.aria')}>
                {availableSpotterEntities.map((e) => (
                  <button
                    key={e}
                    type="button"
                    className={`np-chip${spotterEntities.includes(e) ? ' active' : ''}`}
                    aria-pressed={spotterEntities.includes(e)}
                    onClick={() => toggleSpotterEntity(e)}
                    title={t('spots.filter.spotterEntity.title', { country: e })}
                  >
                    {e}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="np-filter-sep" aria-hidden="true" />
          <PrivilegesChip on={licensedOnly} onToggle={() => setLicensedOnly((v) => !v)} title={t('spots.filter.privileges.title')} />
          {/* Locality. The count of what it is hiding rides ON the chip, so the answer to
              "where are my spots" is on screen rather than in a support thread. */}
          <button
            type="button"
            className={`np-chip${localOnly ? ' active' : ''}`}
            aria-pressed={localOnly}
            onClick={() => setLocalOnly((v) => !v)}
            title={t('spots.filter.local.title')}
          >
            {localOnly && farHidden > 0
              ? t('spots.filter.local.hidden', { count: farHidden })
              : t('spots.filter.local.label')}
          </button>
          {(
            [
              ['CQ', cqZoneOnly, setCqZoneOnly, 'spotterInMyCqZone'],
              ['ITU', ituZoneOnly, setItuZoneOnly, 'spotterInMyItuZone'],
            ] as const
          ).map(([zone, on, setOn, flag]) => {
            const count = on ? spots.filter((s) => s[flag] === false).length : 0
            return (
              <button
                key={zone}
                type="button"
                className={`np-chip${on ? ' active' : ''}`}
                aria-pressed={on}
                onClick={() => setOn((v) => !v)}
                title={t('spots.filter.zone.title', { zone })}
              >
                {count > 0 ? t('spots.filter.zone.hidden', { zone, count }) : t('spots.filter.zone.label', { zone })}
              </button>
            )
          })}
          {/* Hide worked + how far back it reaches. Same bargain as the chip above: on by
              default, and the count of what it is hiding is ON it, one click from coming back. */}
          <button
            type="button"
            className={`np-chip${hideWorked ? ' active' : ''}`}
            aria-pressed={hideWorked}
            onClick={() => setHideWorked((v) => !v)}
            title={t('spots.filter.worked.title')}
          >
            {hideWorked && workedHidden > 0
              ? t('spots.filter.worked.hidden', { count: workedHidden })
              : t('spots.filter.worked.label')}
          </button>
          <WorkedWindowSelect
            className="sp-worked-window"
            value={workedWindow}
            onChange={(w) => setWorkedWindow(w ?? 'utcDay')}
            always
          />
          {hasActiveFilters && (
            <button
              type="button"
              className="np-chip np-chip-clear"
              onClick={() => {
                setBands([])
                // "Clear to see all", on a pane too: every mode on the board right now, and the
                // band no longer followed. A mode that arrives later still waits for its chip.
                if (allowModes) setShownModes([...availableModes])
                else setHiddenModes([])
                if (pane?.band != null) setFollowBand(false)
                setStates([])
                setSpotterConts([])
                setSpotterEntities([])
                setLicensedOnly(false)
                setLocalOnly(false)
                setCqZoneOnly(false)
                setItuZoneOnly(false)
                setHideWorked(false)
              }}
              title={t('spots.filter.clear.title')}
            >
              {t('spots.filter.clear.label')}
            </button>
          )}
        </div>
      )}

      <div className="np-grid sp-grid" role="table">
        <div className="np-row np-header" role="row">
          {th('age', t('spots.column.age'))}
          {th('call', t('spots.column.call'))}
          {th('entity', t('spots.column.entity'))}
          {th('state', t('spots.column.state'))}
          {th('band', t('spots.column.band'))}
          {th('freq', t('spots.column.freq'))}
          {th('mode', t('spots.column.mode'))}
          <span className="np-th-static" data-col="spotter">{t('spots.column.spotter')}</span>
          <span className="np-th-static" data-col="comment">{t('spots.column.comment')}</span>
        </div>
        {rows.length === 0 ? (
          <>
          <div className="np-empty">
            {/* When Hide worked is what emptied the board, say so and name the way back — a
                default-on filter that leaves a blank panel is the report this feature must not
                generate. */}
            {workedHidden > 0
              ? t('spots.empty.worked', { count: workedHidden })
              : countryHidden > 0
                ? t('spots.empty.countries')
                : onHidden > 0
                  ? t('myBands.rows.empty')
                  : hasActiveFilters
                    ? t('spots.empty.filtered')
                    : t('spots.empty')}
          </div>
          {/* An empty board is where a new operator asks what it is for: what it lists, on a line of
              its own below whichever line says why it is empty (that line stays the whole of
              `.np-empty`). */}
          <div className="np-about">{t('spots.about')}</div>
          </>
        ) : (
          drawnRows.map((s) => {
            const canQsy = knownBands.has(s.band)
            // Worked inside the window the chip is set to — so the badge below answers for the
            // rows Hide worked would drop, and says nothing about a contact from last month. In a
            // contest that row says DUPE instead.
            const workedAge =
              s.workedAgoSecs != null && s.contestDupe == null && workedWithin(s, workedWindow)
                ? workedAgeLabel(s.workedAgoSecs)
                : null
            // Why Hide worked leaves this worked station on the board: the need it still has here. The
            // watch list has its own mark in the cell, and so has an IOTA need when this row's comment
            // names the island; another spot of the station may be the one that does.
            const keptFor = workedAge || (s.contestDupe && !s.contestWorkedHere)
              ? needHere(needsByCall.get(s.call.toUpperCase()), s.band, s.submode ?? s.mode, s.workedBand)
              : null
            const iotaSaid = s.iota != null && iotaNeeded(needsByCall.get(s.call.toUpperCase()), s.iota)
            const keptChip = keptFor && keptFor !== 'Wanted' && !(keptFor === 'NewIota' && iotaSaid) ? NEED_CHIP[keptFor] : null
            const watch = watchOf({ call: s.call, entity: s.entity, grid: s.grid })
            // A board that is not handed the contest (the view, its Pop out, Connect's box) marks the dupe
            // the station named.
            const mark = marker?.(s) ?? (s.contestDupe ? { dupe: true, mults: [], predicted: [] } : null)
            const markWords = spotMarkWords(mark)
            const multTag = spotMultTag(mark)
            const rowTitle = canQsy
              ? t('spots.row.work.title', {
                  call: s.call,
                  mode: s.mode,
                  freq: s.freqMhz.toFixed(3),
                  spotter: s.spotter,
                })
              : t('spots.row.title', {
                  call: s.call,
                  freq: s.freqMhz.toFixed(3),
                  spotter: s.spotter,
                })
            return (
              <div
                key={`${s.call}|${s.freqMhz}|${s.spotter}`}
                role="row"
                aria-selected={isMarked(s)}
                className={`np-row sp-row${isMarked(s) ? ' selected' : ''}${mark?.dupe ? ' contest-dupe' : ''}`}
                title={markWords.length > 0 ? [rowTitle, ...markWords].join(' · ') : rowTitle}
                onClick={() => {
                  setWorkedSpot(s)
                  onSelect(s.call)
                  onWork(s)
                }}
                {...callMenu.on(`${s.call}|${s.freqMhz}|${s.spotter}`, s.call, { band: s.band || null, country: s.entity || null })}
              >
                <span className="np-age">{ageLabel(s.ageSecs)}</span>
                <span className="np-call">
                  {callMenu.at(`${s.call}|${s.freqMhz}|${s.spotter}`)}
                  {/* The station card; stopping the click keeps the row's tune from firing. */}
                  <button
                    type="button"
                    className="qrz-link-call"
                    {...callCardTrigger(s.call, qrzPageOf(s.call), true)}
                  >
                    {s.call}
                  </button>
                  {/* Last in the cell, so a long call clips the chip, never the call. Scores are for FT8
                      and FT4 stations: a spot whose skimmer named one of those modes, on its own band (a
                      human spot names no exact mode, so it has none). */}
                  {(s.submode === 'FT8' || s.submode === 'FT4') && <OsnScoreChip p={scoreFor(osn, s.call, s.band, s.submode)} />}
                </span>
                {/* Entity then heading, same cell shape as the Needed board — the two
                    boards sit one click apart and have to read as one thing. */}
                <span className="np-entity">
                  <span className="np-name">{s.entity || '—'}</span>
                  {(() => {
                    const az = azimuthTo(myGrid, s.grid, s.entity, centroids)
                    return az ? (
                      <span className="np-az" title={azimuthTitle(az, s.entity)}>
                        {azimuthLabel(az)}
                      </span>
                    ) : null
                  })()}
                </span>
                {/* The panel already FILTERS by state; now it shows the value it filters on
                    (operator ask, 2026-08-16). FCC-index / heard-grid resolved; '—' = unknown
                    (a cluster spot of a station never heard, or a non-US/VE call). */}
                <span className="sp-state">{s.state || '—'}</span>
                <span className="np-band">{s.band || '—'}</span>
                <span className="sp-freq">{s.freqMhz.toFixed(3)}</span>
                <span
                  className={`np-mode-col np-mode-${s.mode.toLowerCase()}`}
                  title={
                    s.freedv && s.submode && s.submode !== RADEV2
                      ? t('spots.freedv.mode.title', { mode: s.submode })
                      : s.submode
                        ? t('spots.row.mode.submode.title', { submode: s.submode, mode: s.mode })
                        : t('spots.row.mode.title', { mode: s.mode })
                  }
                >
                  {s.submode ?? s.mode}
                </span>
                <span className="sp-spotter">{s.spotter}</span>
                <span className="np-why">
                  {/* The WATCH tile leads the cell, ahead of the worked badge: the comment
                      ellipsizes, and first is the one place the tile cannot be cut. */}
                  {watch && <WatchTile entry={watch} />}
                  {/* The contest marks lead too: a word on the row, not only a colour. */}
                  {mark?.dupe && (
                    <span className="spot-contest-tag dupe" title={markWords.join(' · ')}>
                      {t('contestSpot.tag.dupe')}
                    </span>
                  )}
                  {multTag && (
                    <span
                      className={`spot-contest-tag spot-mult-tag${multTag === 'predicted' ? ' predicted' : ''}`}
                      title={markWords.join(' · ')}
                    >
                      {multTag === 'predicted' ? t('contestSpot.tag.predicted') : t('contestSpot.tag.mult')}
                    </span>
                  )}
                  {/* The island group the comment names (`iota::in_comment`, the reading the Needed
                      board scores New IOTA by), in the need's colour while it is one. */}
                  {s.iota && (
                    <span
                      className={`sp-iota${iotaNeeded(needsByCall.get(s.call.toUpperCase()), s.iota) ? ' need-chip need-iota' : ''}`}
                      title={
                        iotaNeeded(needsByCall.get(s.call.toUpperCase()), s.iota)
                          ? t('spots.row.iota.needed', { ref: s.iota })
                          : t('spots.row.iota.title', { ref: s.iota })
                      }
                    >
                      {s.iota}
                    </span>
                  )}
                  {keptChip && (
                    <span className={`sp-need need-chip need-${keptChip.cls}`} title={keptChip.title}>
                      {keptChip.label}
                    </span>
                  )}
                  {/* What Hide worked would drop, said on the row itself — so turning the chip
                      off answers "which of these have I worked, and when" without a tooltip.
                      In the widest column, because the age is the part worth reading. */}
                  {workedAge && (
                    <span
                      className="sp-worked"
                      title={t('spots.row.worked.title', { call: s.call, age: workedAge })}
                    >
                      {t('spots.row.worked', { age: workedAge })}
                    </span>
                  )}
                  {s.comment || (workedAge || watch || mark ? '' : '—')}
                </span>
                {/* Spot THIS station in one click — the reviewable cluster-spot popup
                    (SpotDialog), seeded with its call and frequency. Its OWN trailing cell
                    (`data-col='spot'`, a 10th grid track; hidden in the narrow Connect box), so the
                    call and comment cells keep their exact text and the WATCH tile keeps the lead of
                    its cell. `stopPropagation` so the press spots rather than working the row. The
                    small-action button style is the Needed board's ↗ (`np-point`). */}
                <span className="sp-actions" data-col="spot">
                  <button
                    type="button"
                    className="np-point sp-spot-btn"
                    onClick={(e) => { e.stopPropagation(); setSpotRow({ call: s.call, freqMhz: s.freqMhz }) }}
                    aria-label={t('spots.row.spot.aria', { call: s.call })}
                    title={t('operate.header.spot.title')}
                  >
                    📢
                  </button>
                </span>
              </div>
            )
          })
        )}
        {capped && <div ref={moreRef} className="sp-more" aria-hidden="true" />}
      </div>
      <OsnCredit book={osn} />
      {/* The row Spot popup — one instance for the board, seeded from whichever row's
          button was pressed (SpotDialog re-seeds each time `open` goes true). Portals out, so it
          is fine in the view, in a cockpit pane and in a box alike. */}
      <SpotDialog
        open={spotRow != null}
        onClose={() => setSpotRow(null)}
        initialCall={spotRow?.call ?? ''}
        freqMhz={spotRow?.freqMhz ?? 0}
        defaultComment=""
      />
    </Root>
  )
}
