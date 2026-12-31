// The "what's needed now" board: every needed station the engine sees
// (from the log — new DXCC/ATNO, new band-slot, new mode, new zone, needs-confirm),
// ranked by priority and boldly colored by the shared need palette. Single-click a
// row to QSY the radio to that band and listen. The same stations light up on the
// Connect map (shared needByCall), so this is the list half of "list + map".
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every operator-visible
// string comes from the catalog; a hardcoded one fails CI. What does NOT come from it: the
// callsigns, DXCC entity names, band names, CQ zones, frequencies, headings and evidence lines
// the rows print (data), the MODE_OPTS labels (mode-class names), and the POTA/SOTA filter
// chips (the programmes' own names) — all invariant tokens, see `i18n/index.ts`. The need
// chips' words live in `features/needVisuals.ts`, which is migrated with that registry.
//
// FILTERS MATCH THE SPOTS BOARD'S where a need can be judged the same way: the search box, the
// band and US-state chips and "My privileges" are the Spots board's controls and rules
// (SharedFilterChips.tsx, spotFilters.ts). What it leaves out, and why:
//  * "Heard on my continent" is not a switch here — the list arrives already put through it
//    (`cluster_spot_heards`), so it is drawn as a fixed rule (dashed, unfilled), saying so.
//  * Hide worked: left out by choice. It would hide little — the Spots board's rescue
//    (`neededHere`) keeps any station still needed on its band and mode — but not nothing: an
//    activation-only row (a park hunted today that adds no award) carries only activity tags,
//    which `neededHere` does not count as a need, so that row would be hidden.
//  * Spotted from (continent/country): a need carries no list of who heard it, and the spotted
//    rows all had a voice on the operator's continent already.
//  * A pane following the radio's band: this board's worth is the bands you are NOT on.
//  * Mode chips stay mode classes (Digital/CW/Phone), the board's own routing.
import { useCallMenu } from './useCallMenu'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useRowWindow } from './useRowWindow'
import { useRovingList } from '../useRovingList'
import { useScreenShown } from './LiveMeters'
import type { BandChannel, FeedStatus, NeedAlert, NeedTag } from '../types'
import {
  filterAlerts,
  ageLabel,
  DEFAULT_FILTERS,
  ALL_MODES_ON,
  MODE_CHIPS,
  type NeededFilters,
  type NeedTypeFilter,
  shownMode,
  type ModeChip,
  type ModeClass,
  type ModeSet,
  NEED_TYPE_VALUES,
  HIDEABLE_NEED_TYPES,
  type HideableNeedType,
} from '../neededFilters'
import { RADEV2 } from '../features/freedvList'
import { rotorMoveAsked } from '../features/rotorAsked'
import { pointRotator, readRotator, openQrzPage } from '../api'
import { t } from '../i18n'
import { countByBand, hiddenBandRows, useMyBands } from '../features/myBands'
import { BandFilterChips } from './BandFilterChips'
import { HiddenBandsNote } from './HiddenBandsNote'
import { T } from '../i18n/T'
import { pushToast, withErrorToast } from '../toast'
import { pollSingleFlight } from '../singleFlight'
import { RarityChip } from './RarityChip'
import { OsnCredit, OsnScoreChip } from './OsnScoreChip'
import { scoreFor, useOsnScores } from '../features/osnScores'
import { NEED_CHIP, stateChipTitle } from '../features/needVisuals'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { azimuthLabel, azimuthTitle, azimuthTo } from '../grid'
import { useEntityCentroids } from '../features/entityCentroids'
import { fmtKmTokens, useUnits } from '../units'
import { presentStates } from '../spotFilters'
import { FilterSearch, PrivilegesChip, StateChips } from './SharedFilterChips'
import { HideCallsPicker } from './HideCallsPicker'
import { CountryWantPicker } from './CountryWantPicker'
import { isCallHidden, isCallHiddenScoped, useHideCalls } from '../features/hideCalls'
import { useSessionState } from '../useSessionState'
import { useWatchMatch, watchColorStyle } from '../watchlist'

/** Defensive chip lookup — an unknown future tag renders visibly, never throws. */
function chipFor(tag: NeedTag): { label: string; cls: string; title: string } {
  // #628: the Confirm chip says this board's filter word, so a row reads as matching the chip that let it in. The
  // vocabulary's LoTW stays everywhere else: the FT Call Roster's Need cell at the comfort floor has no room for more.
  if (tag === 'Confirm') {
    return { label: t('needed.chip.confirm'), cls: NEED_CHIP.Confirm.cls, title: NEED_CHIP.Confirm.title }
  }
  return (
    NEED_CHIP[tag] ?? { label: String(tag).toUpperCase(), cls: 'confirm', title: String(tag) }
  )
}

/** Manual rotator control: live heading readout + point-at-azimuth. Rendered only
 * when a rotator is configured (same gate as the per-row ↗ buttons). */
function RotatorWidget() {
  const [az, setAz] = useState<number | null>(null)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    // Single-flight (#335): `read_rotator` takes the engine mutex and then waits on rotctld,
    // which may be down; a tick skips while the last read is still out.
    return pollSingleFlight('rotator widget', 5000, (owns) =>
      readRotator()
        .then((a) => owns() && setAz(a))
        .catch(() => {}), // best-effort — rotctld may be down; the readout just shows —
    )
  }, [])
  const point = async () => {
    // Mirrors the Go button's disabled gate — the Enter key path must never slew
    // the rotator on an empty field (Number('') is 0 → due North) or re-enter
    // while a turn is in flight.
    if (busy || input.trim() === '') return
    const deg = Number(input)
    if (!Number.isFinite(deg)) return
    const norm = ((deg % 360) + 360) % 360
    setBusy(true)
    const stands = rotorMoveAsked()
    try {
      // The station ends the tracker steering the mast (a Moon follow, a pass under way) as part of
      // the move, or it would turn it back. An armed pass waiting for AOS stays armed.
      await pointRotator(norm, undefined, true)
      pushToast(t('needed.rotator.pointed', { deg: Math.round(norm) }), 'success', 2500)
    } catch (e) {
      if (stands()) pushToast(typeof e === 'string' ? e : t('needed.rotator.failed'), 'error', 4000)
    } finally {
      setBusy(false)
    }
  }
  return (
    <span className="np-rotator" title={t('needed.rotator.title')}>
      <span className="np-rotator-az mono">{az != null ? `${Math.round(az)}°` : '—°'}</span>
      <input
        type="number"
        className="np-rotator-input mono"
        value={input}
        min={0}
        max={360}
        placeholder={t('needed.rotator.azimuth.placeholder')}
        aria-label={t('needed.rotator.azimuth.label')}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void point()
        }}
      />
      <button
        type="button"
        className="np-rotator-go"
        disabled={busy || input.trim() === ''}
        onClick={() => void point()}
        title={t('needed.rotator.go.title')}
      >
        ↗
      </button>
    </span>
  )
}

type SortKey = 'priority' | 'call' | 'band' | 'entity' | 'mode' | 'zone' | 'freq'

// Persisted filter state key. PER-SURFACE: what THIS board shows — an HF-DX board beside
// a 2 m board wanting different filters is the whole point of a second window. (Note the
// bare name: any cleanup written as a glob over `nexus.*` would miss it.) A board hosted as a
// PANE of another screen passes its own key (NeededPane), so it and the view never share one.
const FILTER_KEY = 'neededFilters'

/** `initial` is what a record that has never been written opens on: the board's defaults, or a
 *  pane's own opening modes (NeededPane `modes`). A record that exists is the operator's. */
function loadFilters(key: string, initial: NeededFilters = DEFAULT_FILTERS): NeededFilters {
  try {
    const raw = surfaceGet(key)
    if (!raw) return { ...initial }
    const parsed = JSON.parse(raw) as Partial<NeededFilters> & { needType?: unknown }
    // Need-type is now a multi-select array (empty = All). Accept the new `needTypes`
    // array, else migrate the old single `needType` string. Sanitize each entry against
    // the KNOWN buckets — drop 'all' and any stale name from an older build so the board
    // never silently empties with no chip to explain why.
    const rawTypes: unknown[] = Array.isArray(parsed.needTypes)
      ? parsed.needTypes
      : parsed.needType != null
        ? [parsed.needType]
        : []
    const needTypes = rawTypes.filter(
      (t): t is NeedTypeFilter =>
        typeof t === 'string' && t !== 'all' && NEED_TYPE_VALUES.includes(t as NeedTypeFilter),
    )
    // Modes: each class independently on/off; missing/old persisted shapes default ON so
    // the board never silently hides a mode (the old single-select 'mode' is ignored —
    // upgrading users get all modes back, which is the point of this change).
    const pm = (parsed.modes ?? {}) as Partial<ModeSet>
    const modes: ModeSet = {
      Digital: typeof pm.Digital === 'boolean' ? pm.Digital : true,
      CW: typeof pm.CW === 'boolean' ? pm.CW : true,
      Phone: typeof pm.Phone === 'boolean' ? pm.Phone : true,
      // Absent in a record older than its chip: as Phone, the voice rows the operator chose to see or not.
      RADEV2: typeof pm.RADEV2 === 'boolean' ? pm.RADEV2 : pm.Phone !== false,
    }
    return {
      needTypes,
      bands: Array.isArray(parsed.bands) ? parsed.bands.filter((b) => typeof b === 'string') : [],
      modes,
      // The Spots board's filters (spotFilters.ts): absent or malformed in an older record ⇒ OFF,
      // so an upgrade never hides a row the board showed before.
      licensedOnly: parsed.licensedOnly === true,
      states: Array.isArray(parsed.states) ? parsed.states.filter((s) => typeof s === 'string') : [],
      // #628's Hide chips: absent in an older record ⇒ nothing hidden; an unknown value is dropped.
      hiddenTypes: Array.isArray(parsed.hiddenTypes)
        ? HIDEABLE_NEED_TYPES.filter((h) => (parsed.hiddenTypes as unknown[]).includes(h))
        : [],
    }
  } catch {
    return { ...initial }
  }
}

/** The board's default filters with only `modes` switched on — a pane's first-run default. */
function openingFilters(modes: readonly ModeClass[]): NeededFilters {
  const on = Object.fromEntries(
    MODE_CHIPS.map((c) => [c, modes.includes(c === RADEV2 ? 'Phone' : c)]),
  ) as ModeSet
  return { ...DEFAULT_FILTERS, modes: on }
}

function saveFilters(key: string, f: NeededFilters): void {
  surfaceSet(key, JSON.stringify(f))
}

/** The need-type chips, in the order they are shown. Each VALUE is a persisted token. */
const NEED_TYPE_OPTS: NeedTypeFilter[] = [
  // (DXped restores the old "DXped only" toggle as a need-type chip.)
  'all',
  // Watch-list first: Wanted is the TOP tier (120) — the bucket existed
  // without a chip, so the rows it filters could be hidden but never asked for.
  'wanted',
  'atno',
  'newBand',
  'newMode',
  'newZone',
  'newGrid',
  'newState',
  'newIota',
  'newPark',
  'confirm',
  'dxped',
  'pota',
  'sota',
  'wwff',
]

/** The programmes' own names — the same letters in every language. */
const POTA_PROGRAM = 'POTA'
const SOTA_PROGRAM = 'SOTA'
const WWFF_PROGRAM = 'WWFF'
/** The awards' own names, the same three letters in every language. */
const WPX_AWARD = 'WPX'
const WAE_AWARD = 'WAE'
/** CQ's US Counties award by its own name, the same in every language. */
const USACA_AWARD = 'USA-CA'

/** The opt-in WPX and WAE chips (Settings ▸ Spots & Alerts ▸ Alerts, both off as they ship). The
 *  station sends `wpxNeed` / `waeNeed` only while its setting is on, so a board with them off renders
 *  exactly as it did before they existed. */
function awardChips(a: NeedAlert): { label: string; title: string }[] {
  const chips: { label: string; title: string }[] = []
  if (a.wpxNeed) {
    chips.push({
      label: WPX_AWARD,
      title: t('need.chip.wpx.title', { prefix: a.wpxNeed, band: a.band, mode: a.mode }),
    })
  }
  if (a.waeNeed) {
    chips.push({
      label: WAE_AWARD,
      title: t('need.chip.wae.title', { country: a.waeNeed, band: a.band, mode: a.mode }),
    })
  }
  if (a.countyNeed) {
    // `IN,Marion` on the wire (ADIF's CNTY form); `Marion, IN` to read.
    const [st, ...name] = a.countyNeed.split(',')
    chips.push({ label: USACA_AWARD, title: t('need.chip.county.title', { county: name.length ? `${name.join(',')}, ${st}` : st }) })
  }
  return chips
}

/** The chip's word. A switch rather than a table so each key is a literal at its use. */
function needTypeLabel(value: NeedTypeFilter): string {
  switch (value) {
    case 'all':
      return t('needed.filter.all')
    case 'wanted':
      return t('needed.filter.wanted')
    case 'atno':
      return t('needed.filter.atno')
    case 'newBand':
      return t('needed.filter.newBand')
    case 'newMode':
      return t('needed.filter.newMode')
    case 'newZone':
      return t('needed.filter.newZone')
    case 'newGrid':
      return t('needed.filter.newGrid')
    case 'newState':
      return t('needed.filter.newState')
    case 'newIota':
      return t('needed.filter.newIota')
    case 'newPark':
      return t('needed.filter.newPark')
    case 'confirm':
      return t('needed.filter.confirm')
    case 'dxped':
      return t('needed.filter.dxped')
    case 'pota':
      return POTA_PROGRAM
    case 'sota':
      return SOTA_PROGRAM
    case 'wwff':
      return WWFF_PROGRAM
  }
}

// Mode classes: the label IS the mode-class name, an invariant token in every language.
const MODE_OPTS: { value: ModeChip; label: string }[] = [
  { value: 'Digital', label: 'Digital' },
  { value: 'CW', label: 'CW' },
  { value: 'Phone', label: 'Phone' },
  { value: RADEV2, label: RADEV2 },
]

export interface NeededPanelProps {
  alerts: NeedAlert[]
  bandPlan: BandChannel[]
  selectedCall: string | null
  /** The operator's own square — the origin for the beam heading beside each entity.
   * A need alert never carries the station's grid, so that heading is always the
   * entity centre; omit this (or leave the grid unset) and no heading is shown. */
  myGrid?: string
  /** QSY the rig to a digital need — to the SPOT's exact frequency (DXpeditions run off the
   * standard FT8/FT4 watering hole), falling back to the band's dial only when the spot
   * carries no frequency. The spotting network's freq/band is the source of truth. */
  onQsy: (alert: NeedAlert) => void
  /** Select/highlight a station (also lit on the map). */
  onSelect: (call: string) => void
  /** Click-to-work a VOICE/CW need: QSY to the spot, open the matching cockpit, prefill
   * the log. Omitted in the popped-out window (no cross-window nav) → those rows fall
   * back to a plain band QSY. */
  onWork?: (alert: NeedAlert) => void
  /** Point the antenna rotator at this need's call (great-circle bearing). Omitted when
   * no rotator is configured → the ↗ button is hidden. */
  onPoint?: (call: string) => void
  /** Pop this board out into its own window (omit when already standalone). */
  onPopOut?: () => void
  /** Liveness of the human DX-cluster node — the SSB/phone source — plus its host, so the
   * board can say "Phone source: ve7cc.net:23 · live" right where phone needs appear. This
   * is the ONLY source of Phone needs (RBN has no phone), so an empty board reads correctly:
   * "source up, nothing I need is spotted" vs "source down". Omitted in the pop-out window. */
  phoneSource?: { status: FeedStatus; host: string | null; spotsSeen: number } | null
  /** Is the FreeDV list switched on (Settings `freedvList`)? The RADEV2 chip then waits for its first row. */
  freedvList?: boolean
  /** Open Settings at a section id (see settings/registry.ts). Omitted in the pop-out window
   * (no cross-window nav) → the phone-source line stays plain text there. */
  onOpenSettings?: (target: string) => void
  /** A contest is running (the engine's `fieldDay.running`, the one contest-active signal) — the
   *  moment the demand gate works against the operator: contesting wants everyone on the air, not
   *  only unworked needs. Shows the "all spots" bar below; absent/false, nothing changes. */
  contestActive?: boolean
  /** Surface the un-gated Spots view (all spots on the air, where SSB on the band is one chip
   *  away). Wired by the host — the view/pane switch to Spots. Shown only with `contestActive`;
   *  omit it and the bar never renders. */
  onShowAllSpots?: () => void
  /** Hosted as a PANE of another screen rather than as the Needed view or its pop-out — see
   *  NeededPane. Both of those pass none and are exactly as they were. */
  pane?: NeededPane
  /** The lead of the Needed section's board (features/sections/SectionBoard): the same board, drawn in the board's
   *  cell as a panel rather than as the window's view, its head the section's toolbar and its rows one line each. */
  section?: boolean
}

// THE ROW LAST WORKED, which stays lit until another is (#567), as the hunted row does on the POTA board.
// One per window, not per board: working a row leaves the board for a cockpit, whose Needed pane lights the
// same row, and it is still lit on the way back. Held in memory only, and matched on the row (call, band and
// mode), for a station needed on two bands is two rows.
let workedRow: string | null = null
const workedRowSubs = new Set<() => void>()
function setWorkedRow(key: string) {
  workedRow = key
  workedRowSubs.forEach((f) => f())
}
function subscribeWorkedRow(f: () => void) {
  workedRowSubs.add(f)
  return () => {
    workedRowSubs.delete(f)
  }
}

/**
 * The board as a PANE of another screen (#345: the Phone cockpit's Needed pane), its THIRD host
 * after the Needed view and the pop-out. Its filters live in a record of its own (`filterKey`, per
 * surface like the view's), so a chip in the pane and a chip on the board never move each other,
 * and that record opens on the modes the host names (`modes`; the Phone pane's are Phone needs),
 * else on the board's own defaults.
 *
 * As a pane it also leaves out what belongs to the BOARD's window: its heading (the frame's head
 * names the pane), "open at launch" (which launches the board's window, not this pane), and the
 * rotator widget (a screen that hosts this pane has its own rotor strip, and a second poll of the
 * same rotator on one screen buys nothing). Each row's ↗ stays. Its filter bar opens on the
 * funnel only, as the Spots pane's does.
 */
export interface NeededPane {
  readonly filterKey: string
  /** The mode classes it OPENS on while its record has never been written — the Phone
   *  cockpit's pane opens on Phone needs (operator, 2026-09-27: "Phone needs only — matches the
   *  Spots pane"). The chips widen it, and from the first chip on the record is the operator's.
   *  Omitted ⇒ the board's own default, every mode. */
  readonly modes?: readonly ModeClass[]
}

/** Compact phone-source descriptor for the board header: [css class, short text, tooltip].
 * The css class is a token; the other two are prose about the host, which is data. */
function phoneSourceLabel(src: { status: FeedStatus; host: string | null }): [string, string, string] {
  const host = src.host ?? 'cluster'
  switch (src.status.state) {
    case 'live':
      return ['good', t('needed.phone.live.text', { host }), t('needed.phone.live.title', { host })]
    case 'connected':
      return [
        'good',
        t('needed.phone.connected.text', { host }),
        t('needed.phone.connected.title', { host }),
      ]
    case 'connecting':
    case 'waiting':
      return [
        'weak',
        t('needed.phone.connecting.text', { host }),
        t('needed.phone.connecting.title', { host }),
      ]
    case 'reconnecting':
      return ['bad', t('needed.phone.down.text', { host }), t('needed.phone.down.title', { host })]
    case 'idle':
      return ['ok', t('needed.phone.idle.text', { host }), t('needed.phone.idle.title', { host })]
    default:
      return [
        'weak',
        t('needed.phone.unknown.text', { host, state: src.status.state }),
        t('needed.phone.unknown.title', { host, state: src.status.state }),
      ]
  }
}

export function NeededPanel({
  alerts,
  bandPlan,
  selectedCall,
  myGrid = '',
  onQsy,
  onSelect,
  onWork,
  onPoint,
  onPopOut,
  phoneSource,
  onOpenSettings,
  contestActive,
  onShowAllSpots,
  freedvList = false,
  pane,
  section,
}: NeededPanelProps) {
  // The Open Spotting Network's scores this window may show: none unless "Show scores" is on.
  const osn = useOsnScores()
  // An evidence line's distances ("heard by K9LC (EN52, 26 km)") in the operator's units.
  const units = useUnits()
  // The call menu (Best times first, then watch and hide), on a right-click or the menu key on a row.
  const callMenu = useCallMenu()
  // #634 — a watched row wears its watch entry's colour, as the Call Roster, the Stations list and Spots
  // do: the one matcher they ask, painted through the one token (`watchColorStyle` re-points
  // `--need-watch` on the row, and its WATCH chip reads it from there). A need alert carries no grid, so
  // a grid entry's row keeps the default lime.
  const watchOf = useWatchMatch()
  // What that menu's Hide puts away (#599): the FT lists' hide lists, read the same way — the call, and the
  // row's band where a hide names one. Display only; the Hide calls chip in the head is the way back.
  const hides = useHideCalls()
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({
    key: 'priority',
    dir: 'desc',
  })
  // Whose filter record: the board's own, or the hosting pane's (NeededPane).
  const filterKey = pane?.filterKey ?? FILTER_KEY
  const [filters, setFilters] = useState<NeededFilters>(() =>
    loadFilters(filterKey, pane?.modes ? openingFilters(pane.modes) : DEFAULT_FILTERS),
  )
  // The head's search: for the session only, as on the Spots board — through a view switch, gone at
  // the next launch, never in the saved record. A pane keeps its own (`<key>.<filterKey>`).
  const [query, setQuery] = useSessionState('nexus.needed.query', '', pane?.filterKey)
  // My bands: a hidden band's rows leave the board (features/myBands `hiddenBandRows`) until its note is pressed.
  const my = useMyBands()
  const [showHiddenBands, setShowHiddenBands] = useSessionState('nexus.needed.hiddenBandRows', false, pane?.filterKey)
  // The filter bar: null until the operator presses Filter, then whatever they chose (#628); see `barOpen`.
  const [filtersOpen, setFiltersOpen] = useState<boolean | null>(null)
  // Persisted launch behavior for the detached window (read by App's auto-pop).
  const [autopop, setAutopop] = useState<boolean>(() => {
    try {
      return localStorage.getItem('nexus.needed.autopop') !== 'off'
    } catch {
      return true
    }
  })

  const knownBands = useMemo(() => new Set(bandPlan.map((b) => b.band)), [bandPlan])
  // Entity centres — the only geometry a need alert can offer, since it carries no grid.
  const centroids = useEntityCentroids()


  const toggleNeedType = useCallback((value: NeedTypeFilter) => {
    setFilters((prev) => {
      // 'all' is the clear chip — it empties the multi-select. Every other value
      // toggles in/out, so several need types can be shown at once (like bands).
      const next: NeededFilters =
        value === 'all'
          ? { ...prev, needTypes: [] }
          : prev.needTypes.includes(value)
            ? { ...prev, needTypes: prev.needTypes.filter((n) => n !== value) }
            : {
                ...prev,
                needTypes: [...prev.needTypes, value],
                // A type picked is never also hidden: Hide would win and the pick would show nothing.
                hiddenTypes: prev.hiddenTypes.filter((h) => h !== value),
              }
      saveFilters(filterKey, next)
      return next
    })
  }, [filterKey])

  const toggleHidden = useCallback((value: HideableNeedType) => {
    setFilters((prev) => {
      const next: NeededFilters = prev.hiddenTypes.includes(value)
        ? { ...prev, hiddenTypes: prev.hiddenTypes.filter((h) => h !== value) }
        : {
            ...prev,
            hiddenTypes: HIDEABLE_NEED_TYPES.filter((h) => h === value || prev.hiddenTypes.includes(h)),
            // ...and a type hidden is no longer picked.
            needTypes: prev.needTypes.filter((n) => n !== value),
          }
      saveFilters(filterKey, next)
      return next
    })
  }, [filterKey])

  const toggleBand = useCallback((band: string) => {
    setFilters((prev) => {
      const next: NeededFilters = prev.bands.includes(band)
        ? { ...prev, bands: prev.bands.filter((b) => b !== band) }
        : { ...prev, bands: [...prev.bands, band] }
      saveFilters(filterKey, next)
      return next
    })
  }, [filterKey])

  const toggleMode = useCallback((mode: ModeChip) => {
    setFilters((prev) => {
      const next: NeededFilters = {
        ...prev,
        modes: { ...prev.modes, [mode]: !prev.modes[mode] },
      }
      saveFilters(filterKey, next)
      return next
    })
  }, [filterKey])

  const toggleState = useCallback((st: string) => {
    setFilters((prev) => {
      const next: NeededFilters = prev.states.includes(st)
        ? { ...prev, states: prev.states.filter((x) => x !== st) }
        : { ...prev, states: [...prev.states, st] }
      saveFilters(filterKey, next)
      return next
    })
  }, [filterKey])

  const toggleLicensed = useCallback(() => {
    setFilters((prev) => {
      const next: NeededFilters = { ...prev, licensedOnly: !prev.licensedOnly }
      saveFilters(filterKey, next)
      return next
    })
  }, [filterKey])

  // Clear takes every chip off; the search stays, as on the Spots board (it is in the head, not
  // the bar, and has its own ✕).
  const clearFilters = useCallback(() => {
    const next: NeededFilters = { ...DEFAULT_FILTERS, modes: { ...ALL_MODES_ON } }
    setFilters(next)
    saveFilters(filterKey, next)
  }, [filterKey])

  // The US states present on the board — a chip that can never match is a trap.
  const availableStates = useMemo(() => presentStates(alerts), [alerts])

  // The RADEV2 chip is there while it can match a row: the FreeDV list is on, or one is on the board.
  const modeOpts = MODE_OPTS.filter(
    (o) => o.value !== RADEV2 || freedvList || alerts.some((a) => shownMode(a) === RADEV2),
  )

  const hasActiveFilters =
    filters.needTypes.length > 0 ||
    filters.hiddenTypes.length > 0 ||
    filters.bands.length > 0 ||
    modeOpts.some((o) => !filters.modes[o.value]) ||
    filters.licensedOnly ||
    filters.states.length > 0
  // The view opens the bar for an active filter until Filter is pressed; from then on the button alone opens
  // and closes it. It used to stay open while any filter was on, so the button could not close it (#628).
  // A pane opens it on the funnel only (NeededPane).
  const barOpen = filtersOpen ?? (!pane && hasActiveFilters)

  // How many alerts each band holds for the band chips (BandFilterChips): one list in band order,
  // low to high (#506), 160 m to 6 m and 2 m always there. FACETED: every filter but the band one, so a
  // click on a chip shows exactly as many rows as it says.
  // The rows the call menu's Hide has not put away (#599), which every filter below starts from.
  const shownAlerts = useMemo(
    () => alerts.filter((a) => !(isCallHidden(a.call, hides.entries) || isCallHiddenScoped(a.call, a.band, hides.scoped, Date.now()))),
    [alerts, hides.entries, hides.scoped],
  )
  const bandCounts = useMemo(
    () => countByBand(filterAlerts(shownAlerts, { ...filters, bands: [] }, query), (a) => a.band),
    [shownAlerts, filters, query],
  )

  const { rows, onHidden } = useMemo(() => {
    const { rows: filtered, onHidden } = hiddenBandRows(filterAlerts(shownAlerts, filters, query), (a) => a.band, filters.bands, my, showHiddenBands)
    const dir = sort.dir === 'asc' ? 1 : -1
    filtered.sort((a, b) => {
      let c = 0
      switch (sort.key) {
        case 'priority':
          c = a.priority - b.priority
          break
        case 'call':
          c = a.call.localeCompare(b.call)
          break
        case 'band':
          c = a.band.localeCompare(b.band)
          break
        case 'entity':
          c = a.entity.localeCompare(b.entity)
          break
        case 'mode':
          c = shownMode(a).localeCompare(shownMode(b))
          break
        case 'zone':
          // zone 0 = unknown → keep at the end of ascending.
          c = (a.zone || 99) - (b.zone || 99)
          break
        case 'freq':
          // A missing frequency sorts LAST in ascending, the same way zone 0 does — many needs
          // are derived rather than spotted, so a band-level row is ordinary, not an error, and
          // burying it above 1.8 MHz would put the least actionable rows first.
          c = (a.freqMhz ?? Number.POSITIVE_INFINITY) - (b.freqMhz ?? Number.POSITIVE_INFINITY)
          break
      }
      if (c === 0) c = b.priority - a.priority // tiebreak: hottest first
      return c * dir
    })
    return { rows: filtered, onHidden }
  }, [shownAlerts, sort, filters, query, my, showHiddenBands])

  // Only the rows in view are drawn (useRowWindow): what each row is, and where the list has it.
  const keys = useMemo(() => {
    const listed = new Map<string, number>()
    return rows.map((a) => {
      const k = `${a.call}|${a.band}|${shownMode(a)}`
      const n = listed.get(k) ?? 0
      listed.set(k, n + 1)
      return n ? `${k}|${n}` : k // the same station listed twice is two rows
    })
  }, [rows])
  const worked = useSyncExternalStore(subscribeWorkedRow, () => workedRow)
  // Until a row is worked, the station selected elsewhere in the window (the map, a cockpit) is lit.
  const isLit = (i: number) => (worked === null ? rows[i].call === selectedCall : keys[i] === worked)
  const placeOf = useMemo(() => new Map(keys.map((k, i) => [k, i])), [keys])
  const gridRef = useRef<HTMLDivElement>(null)

  // Keyboard: arrow through rows, Enter selects + works/QSYs (same as a click).
  const shown = useScreenShown()
  const roving = useRovingList(
    rows.length,
    (i) => {
      const a = rows[i]
      if (!a) return
      setWorkedRow(keys[i])
      onSelect(a.call)
      if (onWork) onWork(a)
      else onQsy(a)
    },
    { shown, keyOf: (i) => keys[i], windowed: { indexOf: (k) => placeOf.get(k), reveal: (i) => list.reveal(i) } },
  )
  const list = useRowWindow(gridRef, keys, roving.pinned)

  const th = (key: SortKey, label: string) => (
    <button
      type="button"
      className={`np-th${sort.key === key ? ' active' : ''}`}
      // Which column this heads — what lets the narrow pane layout (styles.css `.np-board`)
      // leave one out together with its cells. Not a styling hook for the view.
      data-col={key}
      onClick={() =>
        setSort((p) =>
          p.key === key
            ? { key, dir: p.dir === 'asc' ? 'desc' : 'asc' }
            : { key, dir: key === 'priority' ? 'desc' : 'asc' },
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
  return (
    <Root className={pane ? 'np-board' : section ? 'panel needed-panel section-lead np-section needed-section' : 'layout single needed-panel'}>
      <div className="np-head">
        {!pane && <h2>{t('needed.title')}</h2>}
        {/* What this board lists, against Spots: the count's tooltip in every placement. */}
        <span className="np-count np-count-about" title={t('needed.about')}>{rows.length}</span>
        {alerts.length !== rows.length && (
          <span className="np-count np-count-filtered">
            {t('needed.countFiltered', { count: alerts.length })}
          </span>
        )}
        <HiddenBandsNote count={onHidden} shown={showHiddenBands} onToggle={() => setShowHiddenBands((v) => !v)} chipClass="np-chip" />
        {/* Not in a pane: a few inches of height, and rows that say what a click does in their
            own tooltip. */}
        {!pane && <span className="np-hint">{t('needed.hint')}</span>}
        {/* The Spots board's search box, the same control (SharedFilterChips). */}
        <FilterSearch
          query={query}
          onQuery={setQuery}
          placeholder={t('needed.search.placeholder')}
          label={t('needed.search.label')}
        />
        {/* Filter toggle button */}
        <button
          type="button"
          className={`np-filter-toggle${barOpen || hasActiveFilters ? ' active' : ''}`}
          onClick={() => setFiltersOpen(!barOpen)}
          title={t('needed.filter.toggle.title')}
          aria-expanded={barOpen}
        >
          {/* funnel icon as inline SVG */}
          <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M1 2.5A.5.5 0 0 1 1.5 2h13a.5.5 0 0 1 .354.854L10 8.707V14.5a.5.5 0 0 1-.724.447l-4-2A.5.5 0 0 1 5 12.5V8.707L1.146 2.854A.5.5 0 0 1 1 2.5z"/>
          </svg>{' '}
          {hasActiveFilters ? t('needed.filter.toggle.active') : t('needed.filter.toggle.idle')}
        </button>
        {/* Hide calls — while the row menu (or an FT list) has hidden anyone: the way back (#599). */}
        {hides.entries.length + hides.scoped.length > 0 && <HideCallsPicker chipClass="np-chip" />}
        {!pane && onPoint && <RotatorWidget />}
        {onPopOut && (
          <button
            type="button"
            className="np-popout"
            onClick={onPopOut}
            title={t('needed.popOut.title')}
          >
            {t('needed.popOut.label')}
          </button>
        )}
        {!pane && <label className="np-autopop" title={t('needed.autoPop.title')}>
          <input
            type="checkbox"
            checked={autopop}
            onChange={(e) => {
              setAutopop(e.target.checked)
              try {
                localStorage.setItem('nexus.needed.autopop', e.target.checked ? 'on' : 'off')
              } catch {
                /* storage blocked — applies this session only */
              }
            }}
          />
          <span>{t('needed.autoPop.label')}</span>
        </label>}
      </div>

      {/* CONTEST SHOW-ALL-SSB. During a contest the board's demand gate — only stations
          you still NEED surface — hides exactly what a contester is scanning for: everyone on the
          air. Rather than relax the gate here (this board only ever holds needs, not the firehose),
          this bar, shown only while a contest runs, points one click at the un-gated Spots view,
          where "Phone" is a chip. It is a visible, understandable mode, not a silent swap; outside a
          contest it does not render and the board is exactly as it was. */}
      {contestActive && onShowAllSpots && (
        <div className="np-phone-src">
          {t('needed.contest.allSpots.note')}{' '}
          <button
            type="button"
            className="np-popout"
            onClick={onShowAllSpots}
            title={t('needed.contest.allSpots.title')}
          >
            {t('needed.contest.allSpots.label')}
          </button>
        </div>
      )}

      {/* Phone-source liveness — Phone needs come ONLY from the human DX-cluster node, so a
          dead/absent source explains an empty Phone column at a glance (RBN covers CW/digital). */}
      {phoneSource &&
        (phoneSource.status.enabled ? (
          (() => {
            const [cls, text, title] = phoneSourceLabel(phoneSource)
            // Diagnostic split: SSB spots actually received vs how many became needs.
            // 0 spots → SSB isn't reaching the app; spots>0 but needs=0 → arriving, but
            // none are a need for your log (so an empty Phone column is correct, not a bug).
            const ssb = phoneSource.spotsSeen
            const phoneNeeds = alerts.filter((a) => shownMode(a) === 'Phone').length
            return (
              <div className={`np-phone-src ${cls}`} title={title}>
                {text}
                {t('needed.phone.spots', { count: ssb })}
                {t('needed.phone.needs', { count: phoneNeeds })}
              </div>
            )
          })()
        ) : (
          <div className="np-phone-src weak" title={t('needed.phone.off.title')}>
            {/* The toggle and the host field live in Integrations & Feeds; this line used to
                send the operator to "Settings ▸ Connections", which is the connectivity LOG
                (and was written as a tab, which it has never been). Now it takes them there.
                One sentence with the link as a MARKER — the button comes from here, never
                from the catalog. */}
            {onOpenSettings ? (
              <T
                k="needed.phone.off.link"
                tags={{
                  a: (
                    <button
                      type="button"
                      className="settings-linkbtn"
                      onClick={() => onOpenSettings('spot-sources')}
                    />
                  ),
                }}
              />
            ) : (
              t('needed.phone.off.plain')
            )}
          </div>
        ))}

      {/* Filter bar — see `barOpen` */}
      {barOpen && (
        <div className="np-filters" role="group" aria-label={t('needed.filters.aria')}>
          {/* Need type chips */}
          <div className="np-filter-group">
            {NEED_TYPE_OPTS.map((value) => {
              const active =
                value === 'all' ? filters.needTypes.length === 0 : filters.needTypes.includes(value)
              return (
                <button
                  key={value}
                  type="button"
                  className={`np-chip${active ? ' active' : ''}`}
                  onClick={() => toggleNeedType(value)}
                >
                  {needTypeLabel(value)}
                </button>
              )
            })}
          </div>

          {/* The countries the operator wants: the watch list's country entries, added and removed
              here as in Settings. Their stations are on the board as Watch list, first. */}
          <CountryWantPicker />

          {/* #628: Hide chips. The chips above only add rows; each of these takes every row carrying its
              tag off the board, whatever else the station needs. */}
          <div className="np-filter-group" role="group" aria-label={t('needed.filters.hide.aria')}>
            {HIDEABLE_NEED_TYPES.map((value) => {
              const on = filters.hiddenTypes.includes(value)
              const what = needTypeLabel(value)
              return (
                <button
                  key={value}
                  type="button"
                  className={`np-chip np-chip-hide${on ? ' active' : ''}`}
                  data-hide={value}
                  aria-pressed={on}
                  onClick={() => toggleHidden(value)}
                  title={on ? t('needed.filter.hide.on.title', { what }) : t('needed.filter.hide.off.title', { what })}
                >
                  {value === 'newPark' ? t('needed.filter.hide.newPark') : t('needed.filter.hide.program', { what })}
                </button>
              )
            })}
          </div>

          <div className="np-filter-sep" aria-hidden="true" />

          {/* Band multi-select chips */}
          <div className="np-filter-group np-filter-bands">
            <BandFilterChips
              counts={bandCounts}
              keep={filters.bands}
              chipClass="np-chip"
              active={(band) => filters.bands.includes(band)}
              onToggle={toggleBand}
            />
          </div>

          <div className="np-filter-sep" aria-hidden="true" />

          {/* Mode chips — multi-select: tick the modes you operate (a non-CW op hides CW).
              Independent toggles, not exclusive; an "off" mode is dimmed. */}
          <div className="np-filter-group" role="group" aria-label={t('needed.filters.modes.aria')}>
            {modeOpts.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`np-chip${filters.modes[opt.value] ? ' active' : ''}`}
                aria-pressed={filters.modes[opt.value]}
                onClick={() => toggleMode(opt.value)}
                title={
                  filters.modes[opt.value]
                    ? t('needed.filter.mode.hide.title', { mode: opt.label })
                    : t('needed.filter.mode.show.title', { mode: opt.label })
                }
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* US-state chips, as on the Spots board — only states present on the board. */}
          <StateChips
            available={availableStates}
            picked={filters.states}
            onToggle={toggleState}
            ariaLabel={t('needed.filters.states.aria')}
            titleFor={() => t('needed.filter.states.title')}
          />

          <div className="np-filter-sep" aria-hidden="true" />

          {/* "My privileges" — the Spots board's chip and rule, on the row's `licensed` flag. */}
          <PrivilegesChip
            on={filters.licensedOnly}
            onToggle={toggleLicensed}
            title={t('needed.filter.privileges.title')}
          />
          {/* "Heard on my continent" is not a switch here: every spotted row was put through
              that rule before the list reached any window — the same list lights the roster's
              chips, the map and the alerts, so it cannot be turned off for one board. Drawn as a
              fixed rule (dashed, unfilled — never a lit toggle), focusable so its reason on hover
              is reachable by keyboard too, and the two boards' bars still read alike. */}
          <span className="np-chip np-chip-fixed" tabIndex={0} title={t('needed.filter.local.title')}>
            {t('spots.filter.local.label')}
          </span>

          {hasActiveFilters && (
            <button
              type="button"
              className="np-chip np-chip-clear"
              onClick={clearFilters}
              title={t('needed.filter.clear.title')}
            >
              {t('needed.filter.clear.label')}
            </button>
          )}
        </div>
      )}

      <div
        ref={gridRef}
        className="np-grid"
        role="grid"
        aria-rowcount={rows.length + 1}
        aria-label={t('needed.grid.aria')}
        onKeyDown={roving.containerProps.onKeyDown}
      >
        <div className="np-row np-header" role="row" aria-rowindex={1}>
          {th('priority', t('needed.column.need'))}
          {th('call', t('needed.column.call'))}
          {th('entity', t('needed.column.entity'))}
          {th('band', t('needed.column.band'))}
          {th('freq', t('needed.column.freq'))}
          {th('mode', t('needed.column.mode'))}
          {th('zone', t('needed.column.zone'))}
          <span className="np-th-static">{t('needed.column.why')}</span>
        </div>
        {rows.length === 0 ? (
          <>
          <div className="np-empty">
            {onHidden > 0 ? t('myBands.rows.empty') : hasActiveFilters ? t('needed.empty.filtered') : t('needed.empty')}
          </div>
          {/* What the board lists, on a line of its own below whichever line says why it is empty
              (as on Spots). */}
          <div className="np-about">{t('needed.about')}</div>
          </>
        ) : (
          <div ref={list.boxRef} role="rowgroup" style={list.boxStyle}>
          {list.drawn.map((i) => {
            const a = rows[i]
            const placed = list.row(i)
            const canQsy = knownBands.has(a.band)
            const mode = shownMode(a)
            const isVoiceCw = a.mode === 'CW' || a.mode === 'Phone'
            // Every mode is click-to-work when the host wires onWork (main window):
            // the work path QSYs the rig AND opens the matching cockpit — a Digital
            // need must land in the FT8 cockpit, not just move the dial (the
            // "radio switched but the app didn't" bug). The pop-out has no onWork,
            // so its rows fall back to the QSY-only branch below.
            const workable = !!onWork
            const age = ageLabel(a.admittedAt)
            const evidence = a.evidence ? fmtKmTokens(a.evidence, units) : null
            const evidenceLine = evidence ? (age ? `${evidence} · ${age}` : evidence) : null
            // A whole sentence per state, never a stem plus a tail: the dial frequency lands
            // in a different place in different languages. `toFixed(3)` is the invariant
            // frequency formatter — the string it makes is passed through untouched.
            const tooltipBody = workable
              ? a.freqMhz
                ? t('needed.row.work.titleFreq', {
                    call: a.call,
                    mode,
                    band: a.band,
                    freq: a.freqMhz.toFixed(3),
                  })
                : t('needed.row.work.title', { call: a.call, mode, band: a.band })
              : isVoiceCw
                ? t('needed.row.mainWindow.title', { call: a.call, mode })
                : canQsy
                  ? a.freqMhz
                    ? t('needed.row.qsy.titleFreq', { freq: a.freqMhz.toFixed(3), call: a.call })
                    : t('needed.row.qsy.titleBand', { band: a.band, call: a.call })
                  : a.headline
            const fullTooltip = evidenceLine
              ? `${tooltipBody}\n${evidenceLine}`
              : tooltipBody
            // Always the entity centre here — a need alert carries no grid of its own.
            const az = azimuthTo(myGrid, null, a.entity, centroids)
            return (
              <div
                key={keys[i]}
                data-index={placed['data-index']}
                role="row"
                aria-rowindex={i + 2}
                aria-selected={isLit(i)}
                aria-label={
                  az
                    ? t('needed.row.ariaAzimuth', {
                        call: a.call,
                        entity: a.entity,
                        deg: az.deg,
                        band: a.band,
                        mode,
                        tags: [...a.tags, ...awardChips(a).map((c) => c.label)].join(' '),
                      })
                    : t('needed.row.aria', {
                        call: a.call,
                        entity: a.entity,
                        band: a.band,
                        mode,
                        tags: [...a.tags, ...awardChips(a).map((c) => c.label)].join(' '),
                      })
                }
                tabIndex={roving.rowProps(i).tabIndex}
                ref={roving.rowProps(i).ref as (el: HTMLDivElement | null) => void}
                onFocus={roving.rowProps(i).onFocus}
                className={`np-row${isLit(i) ? ' selected' : ''} need-${
                  a.tags[0] ? chipFor(a.tags[0]).cls : 'confirm'
                }`}
                title={fullTooltip}
                style={{ ...placed.style, ...(a.tags.includes('Wanted') ? watchColorStyle(watchOf({ call: a.call, entity: a.entity })?.color) : undefined) }}
                onClick={() => {
                  roving.setActive(i)
                  setWorkedRow(keys[i])
                  onSelect(a.call)
                  if (workable) onWork(a)
                  else if (canQsy) onQsy(a)
                }}
                {...callMenu.on(`${a.call}|${a.band}|${mode}`, a.call, { band: a.band, country: a.entity || null })}
              >
                <span className="np-need">
                  {a.tags.map((tag) => (
                    <span
                      key={tag}
                      className={`need-chip need-${chipFor(tag).cls}`}
                      title={tag === 'NewState' ? stateChipTitle(a.stateFrom) : chipFor(tag).title}
                    >
                      {chipFor(tag).label}
                    </span>
                  ))}
                  {awardChips(a).map((c) => (
                    <span key={c.label} className="need-chip" title={c.title}>
                      {c.label}
                    </span>
                  ))}
                </span>
                <span className="np-call">
                  {callMenu.at(`${a.call}|${a.band}|${mode}`)}
                  <button
                    type="button"
                    className="qrz-link-call"
                    onClick={(e) => { e.stopPropagation(); void withErrorToast(() => openQrzPage(a.call), t('callbook.qrzPage.failed', { call: a.call })) }}
                    title={t('callbook.qrzPage.title', { call: a.call })}
                  >
                    {a.call}
                  </button>
                  <RarityChip rarity={a.gridRarity} />
                  {onPoint && (
                    <button
                      type="button"
                      className="np-point"
                      title={t('needed.row.point.title', { call: a.call })}
                      onClick={(e) => {
                        e.stopPropagation()
                        onPoint(a.call)
                      }}
                    >
                      ↗
                    </button>
                  )}
                  {/* Last in the cell, after the ↗, so a long call clips the chip, never the button. Scores
                      are for FT8 and FT4 calls: a digital need only, on its own band, in the mode it
                      was heard in (a need naming no exact mode, or RTTY, PSK or JS8, has none). */}
                  {a.mode === 'Digital' && <OsnScoreChip p={scoreFor(osn, a.call, a.band, a.exactMode)} />}
                </span>
                {/* Entity, then its beam heading — the order every other logger uses.
                    Two spans, not one string: the name has to keep ellipsising in a
                    narrow column and the heading has to survive when it does. */}
                <span className="np-entity">
                  <span className="np-name">{a.entity || '—'}</span>
                  {az && (
                    <span className="np-az" title={azimuthTitle(az, a.entity)}>
                      {azimuthLabel(az)}
                    </span>
                  )}
                </span>
                <span className="np-band">{a.band}</span>
                {/* The exact spot frequency when the source carried one. Band-level-only
                    sources (many needs are derived, not spotted) get the same em-dash the zone
                    cell uses, rather than a blank that reads as a rendering fault. Three
                    decimals is the kHz an operator dials — trailing zeros kept, because a
                    ragged column is harder to scan than a wide one. */}
                <span className="np-freq" title={a.freqMhz ? t('needed.row.freq.title', { freq: a.freqMhz.toFixed(3) }) : t('needed.row.freq.none')}>
                  {a.freqMhz ? a.freqMhz.toFixed(3) : '\u2014'}
                </span>
                <span
                  className={`np-mode-col np-mode-${a.mode.toLowerCase()}`}
                  title={t('needed.row.mode.title', { mode })}
                >
                  {mode}
                </span>
                <span className="np-zone">{a.zone > 0 ? a.zone : '—'}</span>
                <span className="np-why">
                  {a.headline}
                  {evidenceLine && (
                    <span className="np-evidence">{evidenceLine}</span>
                  )}
                </span>
              </div>
            )
          })}
          </div>
        )}
      </div>
      <OsnCredit book={osn} />
    </Root>
  )
}
