/**
 * POTA / SOTA hunter view — pure hunter; the activator panel is intentionally
 * absent. The operator finds activators on the air now, clicks Hunt to QSY and
 * tag the next logged QSO with the park/summit reference.
 */
import { useCallMenu } from './useCallMenu'
import { useScreenShown } from './LiveMeters'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useActivateSlot } from '../features/sections/activateSlot'
import { TreePine, Mountain, Leaf, RefreshCw, X } from 'lucide-react'
import type { AppSnapshot, OtaSpot, Activation } from '../types'
import {
  clearHuntTarget,
  getOtaSpots,
  openPanelWindow,
  setHuntTarget,
  setActivation,
  setActivationState,
  setActivationGrid,
  clearActivation,
  resumeActivation,
  getActivation,
  parksCount,
  huntedParksCount,
  downloadParks,
  importParksCsv,
  importHuntedParksCsv,
  selfSpot,
} from '../api'
import { pushToast, withErrorToast } from '../toast'
import {
  DEFAULT_SPOT_COMMENT,
  QRT_COMMENT,
  SPOT_COMMENT_MAX,
  announceSelfSpot,
  confirmSelfSpot,
  respotStep,
  respotThresholdHz,
  respotWatch,
  spotComment,
  type RespotWatch,
  type ActivationSpotReport,
} from '../selfSpot'
import { bandFromKhz, spotModeClass, type ObservedOta } from '../otaHunt'
import { countByBand, hiddenBandRows, useMyBands } from '../features/myBands'
import { BandFilterChips } from './BandFilterChips'
import { HiddenBandsNote } from './HiddenBandsNote'
import { HideCallsPicker } from './HideCallsPicker'
import { isCallHidden, isCallHiddenScoped, useHideCalls } from '../features/hideCalls'
import { bandLabelForMhz } from '../band'
import { hearVerdict, useReach } from '../features/conditions/useReach'
import { placeCode, placeLabel, placeName } from '../features/otaStates'
import { activationParks, isLegacyUsRef, mixedCallsNote, parkProgress } from '../features/potaActivation'
import { ActivationOverDialog } from './ActivationOverDialog'
import { stationProfileName } from './stationProfileName'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { sameCall } from '../callsign'
import { useSessionState } from '../useSessionState'
import { CONTINENT_CODES } from '../features/dxccGeo'
import { continentName } from './CountryExclude'
import { POTA_SPOTS, SOTA_SPOTS, WWFF_SPOTS, refreshFeed, useFeed, useFeedAsking } from '../features/connectFeeds'
import { t } from '../i18n'
import { T } from '../i18n/T'
import { upperTyped } from '../typedInput'
import { parksChanged } from '../features/parkNames'

/** 'Both' is every programme the board has, a stored value kept from when there were two: POTA,
 *  SOTA and WWFF here, POTA and SOTA on an observed station's board, whose feed carries no WWFF. */
type Program = 'POTA' | 'SOTA' | 'WWFF' | 'Both'

/**
 * ⚠️ INVARIANT TOKENS — never translated, never in the catalog.
 *
 * POTA, SOTA and WWFF are the programmes' own names, so the view's title, its tabs and the
 * activation picker's two options print them as they are (a translated programme name names
 * nothing). The sources are websites.
 * Only the every-programme tab ("All", or "Both" on an observed board) is prose, with catalog entries.
 */
export const OTA_TITLE = 'POTA / SOTA'
const ACT_PROGRAMS = ['POTA', 'SOTA'] as const
const SOURCES: Record<Program, string> = {
  POTA: 'pota.app',
  SOTA: 'SOTAwatch',
  // WWFF's own spot service (spots.wwff.co); its terms are cited in propagation::live::wwff.
  WWFF: 'WWFF Spotline',
  Both: 'pota.app + SOTAwatch + WWFF Spotline',
}

/** A spot stands on the air after a press when either target took it now or had it already. */
function spotStands(report: ActivationSpotReport): boolean {
  return report.parks.some((p) => p.pota === 'posted' || p.pota === 'throttled') || report.cluster === 'queued' || report.cluster === 'throttled'
}

/** kHz → "14.0740 MHz" display string (4 decimal places = 10 Hz resolution). */
function fmtFreq(khz: number): string {
  return `${(khz / 1000).toFixed(4)} MHz`
}

/**
 * WHOSE FILTERS: the view's own record, or the Connect box's (`pane`). Two copies for the reason
 * the Spots and Needed panes keep theirs (#345): a chip in the box and a chip on the POTA/SOTA view
 * must never move each other. Written out as literals, in one table, so storage-scope.test.ts can
 * read every key this board writes. Per surface, both: a board in a pop-out keeps its own too.
 */
const OTA_KEYS = {
  view: {
    program: 'nexus.ota.program',
    bandFilter: 'nexus.ota.bandFilter',
    modeFilter: 'nexus.ota.modeFilter',
    continentFilter: 'nexus.ota.continentFilter',
    countryFilter: 'nexus.ota.countryFilter',
    sort: 'nexus.ota.sortKey',
    sortAsc: 'nexus.ota.sortAsc',
    hideWorked: 'nexus.ota.hideWorked',
    onlyNew: 'nexus.ota.onlyNew',
  },
  box: {
    program: 'nexus.connect.ota.program',
    bandFilter: 'nexus.connect.ota.bandFilter',
    modeFilter: 'nexus.connect.ota.modeFilter',
    continentFilter: 'nexus.connect.ota.continentFilter',
    countryFilter: 'nexus.connect.ota.countryFilter',
    sort: 'nexus.connect.ota.sortKey',
    sortAsc: 'nexus.connect.ota.sortAsc',
    hideWorked: 'nexus.connect.ota.hideWorked',
    onlyNew: 'nexus.connect.ota.onlyNew',
  },
} as const

/** Stay on this board (#570): per surface, stored raw like Only new. Only the POTA/SOTA screen offers it (`stay`). */
const OTA_STAY_KEY = 'nexus.ota.stay'

/** Truncate a park/summit name to `max` chars, appending '…' when cut. */
function truncName(name: string, max = 28): string {
  if (name.length <= max) return name
  return name.slice(0, max - 1) + '…'
}

/** The list of a board on a hidden screen. */
const NO_SPOTS: OtaSpot[] = []

/** Derive a unique, stable spot key for React list rendering. */
function spotKey(s: OtaSpot): string {
  return `${s.program}|${s.reference}|${s.activator}|${s.freqKhz}`
}

/** Sort spots: bandOpen first, then newPark, then by most-recent (preserve API order). */
/** How the spot list is ordered. 'value' is the default: workable-now first (band open,
 * then a new park) — the "why should I care" ranking. The rest are plain column sorts
 * (sortable-everywhere, 2026-07-21); this list is cards, not a grid, so the control is a
 * picker rather than clickable headers. */
export type OtaSort = 'value' | 'activator' | 'reference' | 'band' | 'mode'
const OTA_SORTS: readonly OtaSort[] = ['value', 'activator', 'reference', 'band', 'mode']
function isOtaSort(v: unknown): v is OtaSort {
  return typeof v === 'string' && (OTA_SORTS as readonly string[]).includes(v)
}

export function sortSpots(spots: OtaSpot[], key: OtaSort, asc: boolean): OtaSpot[] {
  const val = (s: OtaSpot): string | number => {
    switch (key) {
      case 'activator':
        return s.activator.toUpperCase()
      case 'reference':
        return s.reference.toUpperCase()
      case 'band':
        return s.freqKhz // frequency orders bands meaningfully
      case 'mode':
        return spotDisplayMode(s.mode)
      case 'value':
        return s.bandOpen ? 2 : s.newPark ? 1 : 0
    }
  }
  return [...spots].sort((a, b) => {
    const va = val(a)
    const vb = val(b)
    const c =
      typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb))
    // Direction is uniform across keys so the arrow glyph never lies: asc -> ▲ (A→Z,
    // low→high, worst-first), desc -> ▼. 'value' reads best-first at the shipped default
    // because that default is DESCENDING (sortAsc=false), not because this key inverts.
    const primary = asc ? c : -c
    if (primary !== 0) return primary
    const av = a.bandOpen ? 2 : a.newPark ? 1 : 0
    const bv = b.bandOpen ? 2 : b.newPark ? 1 : 0
    return bv - av
  })
}

// All distinct modes present in the spot list (upper-cased for display).
const KNOWN_MODES = ['SSB', 'CW', 'FT8', 'FT4']
function spotDisplayMode(m: string): string {
  const u = m.trim().toUpperCase()
  return u || 'OTHER'
}

export interface OtaSpotClickArg {
  /** Activator callsign. */
  call: string
  /** Dial frequency in MHz. */
  freqMhz: number
  /** Band label (e.g. "20m"). */
  band: string
  /** Mode class — routes to the right cockpit. */
  modeClass: 'CW' | 'Phone' | 'Digital'
  /** The program ("POTA" | "SOTA") and reference for hunt-tagging. */
  program: string
  reference: string
  /** Tune to it and leave the board on show (Stay on this board). */
  stay?: boolean
}

/** What Stay on this board needs of its host, which opens the cockpits. */
export interface OtaStay {
  /** The spot a HUNT that stayed tuned the radio to, and the cockpit it is worked in; null when there is none. */
  on: { call: string; screen: string } | null
  /** Open that cockpit with the call and the park filled in, tuning nothing. */
  onOpen: () => void
}

interface Props {
  /** The current app snapshot — provides snap.hunt for the hunting banner. */
  snap: AppSnapshot
  /** Called when the operator clicks HUNT on a spot row.
   * App.tsx wires this to setHuntTarget + the same QSY path as handleWorkNeeded. */
  onHunt?: (arg: OtaSpotClickArg) => void
  /** Called after clearHuntTarget completes so App can apply the fresh snapshot. */
  onSnap?: (s: AppSnapshot) => void
  /** True in the torn-off window — hides the pop-out button there (the
   *  FieldDayScoreboard shape: the view opens its own window directly, so the
   *  docked and detached mounts stay one component). */
  detached?: boolean
  /** Ephemeral station data; native loaders and all station/file actions are disabled. */
  observation?: ObservedOta
  /** Station actions for an observed view, each present only while the station offers it. The
   *  view never tunes: a hunt hands the spot on once the station has tagged it. */
  remote?: OtaRemote
  /** Hosted as a BOX of Connect rather than as the view: the hunter's list and nothing else. The
   *  list, its filters, its sort and HUNT are the view's own — the same component, the same
   *  `handleHunt` — with the box's own copy of the filters (OTA_KEYS.box). What a box leaves out:
   *  the heading and pop-out (the frame's head names it), the activation strip and the park
   *  directory (the activator's side and a one-time setup, both a click away on the view), and the
   *  source line. Its band, mode and sort rows open on a Filter button, as the Spots pane's bar
   *  does: a box is a few inches tall. */
  pane?: boolean
  /** The lead of the POTA/SOTA section's board (features/sections/SectionBoard): the same view, drawn in the
   *  board's cell, its spots one line each. */
  section?: boolean
  /** Offers Stay on this board. The POTA/SOTA screen's alone: the pop-out stays as it is (the main window opens the
   *  cockpit), and a box can stand on a screen that draws no Stop TX. */
  stay?: OtaStay
}

export type OtaRemote = {
  hunt?: (arg: OtaSpotClickArg) => void
  clearHunt?: () => void
  startActivation?: (program: string, reference: string) => void
  stopActivation?: () => void
  /** "Still activating" for an activation the station took up paused at launch. */
  resumeActivation?: () => void
  /** Public: the parent confirms on every click before anything is sent. */
  selfSpot?: () => void
}

export function PotaSotaView({ snap, onHunt, onSnap, detached = false, observation, remote, pane = false, section = false, stay }: Props) {
  const observed = observation !== undefined
  const keys = pane ? OTA_KEYS.box : OTA_KEYS.view
  // The call menu (Best times first, then watch and hide), on a right-click or the menu key on a row.
  const callMenu = useCallMenu()
  // What that menu's Hide puts away (#599): the FT lists' hide lists, read the same way — the call, and the
  // spot's band where a hide names one. Display only; the Hide calls chip below is the way back.
  const hides = useHideCalls()
  // CAN I HEAR THEM: each activator's place against its band's first-hop ring round the operator's grid
  // (features/conditions/reach). Modelled, and said so on the chip; nothing is shown where there is no ring.
  const reach = useReach(snap.mygrid)
  // Program + band filter persist for the same reason the sort and mode do: the operator
  // filed "leaving and returning resets all filters" as a bug. A stale/hand-edited value
  // falls back to the default rather than throwing.
  // PER-SURFACE, all of them: program, filters and sort describe what THIS board is
  // showing. A POTA board beside a SOTA board is the multi-window payoff.
  const [program, setProgram] = useState<Program>(() => {
    const raw = surfaceGet(keys.program)
    // An observed station's board has no WWFF tab (its feed carries none).
    return raw === 'POTA' || raw === 'SOTA' || raw === 'Both' || (raw === 'WWFF' && !observed) ? raw : 'POTA'
  })
  // THE PROGRAMMES' LISTS ARE WINDOW FEEDS (features/connectFeeds): every board in this window
  // that shows a programme shares its poll — the view, a Conditions box and the rail's box ask once a
  // minute between them, not once each, and show the same answer. Each answer carries its own time.
  const wantPota = !observed && (program === 'POTA' || program === 'Both')
  const wantSota = !observed && (program === 'SOTA' || program === 'Both')
  const wantWwff = !observed && (program === 'WWFF' || program === 'Both')
  const pota = useFeed(POTA_SPOTS, wantPota).value
  const sota = useFeed(SOTA_SPOTS, wantSota).value
  const wwff = useFeed(WWFF_SPOTS, wantWwff).value
  const potaAsking = useFeedAsking(wantPota ? POTA_SPOTS : null)
  const sotaAsking = useFeedAsking(wantSota ? SOTA_SPOTS : null)
  const wwffAsking = useFeedAsking(wantWwff ? WWFF_SPOTS : null)
  const fetched = useMemo(
    () => [...(pota?.spots ?? []), ...(sota?.spots ?? []), ...(wwff?.spots ?? [])],
    [pota, sota, wwff],
  )
  // A log change re-reads THIS board's rows from the station's cache (below), over the answer it was
  // read against; the next answer replaces it.
  const [reread, setReread] = useState<{ over: OtaSpot[]; spots: OtaSpot[] } | null>(null)
  // A box on a kept-alive screen that is hidden lists nothing until the screen is back (#670).
  const shown = useScreenShown()
  const spots = !shown ? NO_SPOTS : observation
    ? observation.feeds.flatMap(f => f.spots)
    : reread && reread.over === fetched
      ? reread.spots
      : fetched
  const loading = potaAsking || sotaAsking || wwffAsking
  // SOTAwatch has retired the address the station asks: said in a line of its own, so a SOTA board
  // does not read as "nobody on a summit" and a Both board says which rows it lacks.
  const sotaRetired = wantSota && sota?.retired === true
  const answeredAt = Math.max(pota?.at ?? 0, sota?.at ?? 0, wwff?.at ?? 0)
  const lastUpdated = answeredAt > 0 ? new Date(answeredAt) : null
  // Band filter — set of band strings; empty = All.
  const [bandFilter, setBandFilter] = useState<string[]>(() => {
    try {
      const raw = surfaceGet(keys.bandFilter)
      const v: unknown = raw == null ? null : JSON.parse(raw)
      return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : []
    } catch {
      return []
    }
  })
  // My bands: a hidden band's activators leave the board (features/myBands `hiddenBandRows`) until its note is
  // pressed. For the session, the box and the view each their own.
  const my = useMyBands()
  const [showHiddenBands, setShowHiddenBands] = useSessionState('nexus.ota.hiddenBandRows', false, pane ? 'connect' : undefined)
  // Mode filter — a display-mode string or 'All'. Defaults to 'All' so phone/SSB
  // hunters (the POTA majority) see every spot out of the box, and REMEMBERS the
  // operator's last choice across reloads — so a CW hunter sets 'CW' once and it
  // sticks, without hiding SSB activity from everyone else on first run.
  // Sort choice survives leaving the view — same remount-state-loss class the operator
  // filed against the Spots panel. Stored raw like modeFilter below (no JSON) so a
  // hand-edited or stale value simply falls back to the default.
  const [sortKey, setSortKey] = useState<OtaSort>(() => {
    const raw = surfaceGet(keys.sort)
    return isOtaSort(raw) ? raw : 'value'
  })
  const [sortAsc, setSortAsc] = useState(() => surfaceGet(keys.sortAsc) === '1')
  // Hide worked today (operator decision 2026-09-17): an activator already logged AT THIS PARK
  // since 0000Z is an activation you have; the board is for the ones you still need today.
  // DEFAULT ON, per-surface like every other filter here, stored raw ('1'/'0') in the sortAsc
  // shape so a stale or hand-edited value falls back to on rather than to a silent off.
  const [hideWorked, setHideWorked] = useState(() => surfaceGet(keys.hideWorked) !== '0')
  useEffect(() => {
    surfaceSet(keys.hideWorked, hideWorked ? '1' : '0')
  }, [keys, hideWorked])
  // Only new: the references this operator has never logged (`newPark` — parks, summits and WWFF
  // references alike, one index on the station). DEFAULT OFF — it hides most of the board — and
  // per-surface, stored raw like Hide worked, so a stale value falls back to off.
  const [onlyNew, setOnlyNew] = useState(() => surfaceGet(keys.onlyNew) === '1')
  useEffect(() => {
    surfaceSet(keys.onlyNew, onlyNew ? '1' : '0')
  }, [keys, onlyNew])
  // Stay on this board (#570): HUNT tunes and the board stays. DEFAULT OFF — HUNT opens the cockpit.
  const [stayOn, setStayOn] = useState(() => surfaceGet(OTA_STAY_KEY) === '1')
  const toggleStay = () => {
    surfaceSet(OTA_STAY_KEY, stayOn ? '0' : '1')
    setStayOn(!stayOn)
  }
  useEffect(() => {
    surfaceSet(keys.sort, sortKey)
  }, [keys, sortKey])
  useEffect(() => {
    surfaceSet(keys.sortAsc, sortAsc ? '1' : '0')
  }, [keys, sortAsc])
  useEffect(() => {
    surfaceSet(keys.program, program)
  }, [keys, program])
  useEffect(() => {
    surfaceSet(keys.bandFilter, JSON.stringify(bandFilter))
  }, [keys, bandFilter])
  const [modeFilter, setModeFilter] = useState<string>(
    () => surfaceGet(keys.modeFilter) ?? 'All',
  )
  useEffect(() => {
    surfaceSet(keys.modeFilter, modeFilter)
  }, [keys, modeFilter])
  // Where the activator is — a continent code or 'All', and a country (cty.dat's entity name) or
  // 'All' — so a low-power station lists only what it can reach. Both default to All, and are
  // stored raw like the mode. A continent code that names no continent falls back to All; a
  // remembered place nobody is in right now is kept, its control shows it, and the empty board
  // says so with the way back (below).
  const [continentFilter, setContinentFilter] = useState<string>(() => {
    const raw = surfaceGet(keys.continentFilter)
    return raw != null && CONTINENT_CODES.includes(raw) ? raw : 'All'
  })
  useEffect(() => {
    surfaceSet(keys.continentFilter, continentFilter)
  }, [keys, continentFilter])
  const [countryFilter, setCountryFilter] = useState<string>(() => surfaceGet(keys.countryFilter) || 'All')
  useEffect(() => {
    surfaceSet(keys.countryFilter, countryFilter)
  }, [keys, countryFilter])
  // A box's band, mode, place and sort rows open on its Filter button (the `pane` note above), and
  // the button says "Filtered" while a band, a mode or a place is hiding rows, so a short list
  // explains itself.
  const [filtersOpen, setFiltersOpen] = useState(false)
  // The place filters apply only when the rows can answer: a station that sends no place (an
  // older one, observed) has no row of them, and a board that cannot tell hides nothing.
  const canPlace = spots.some((s) => s.country !== undefined || s.continent !== undefined)
  const continentOn = canPlace && continentFilter !== 'All'
  const countryOn = canPlace && countryFilter !== 'All'
  const narrowed = bandFilter.length > 0 || modeFilter !== 'All' || continentOn || countryOn

  // Fetch now — the Refresh button, and the worked parks an import just changed: each programme this
  // board shows, shared with every board that shows it.
  const refresh = () => {
    if (wantPota) void refreshFeed(POTA_SPOTS)
    if (wantSota) void refreshFeed(SOTA_SPOTS)
    if (wantWwff) void refreshFeed(WWFF_SPOTS)
  }

  // Re-derive what the LOG says over the rows already fetched, when the log changes. A contact
  // just logged has to drop its activator off the board now, not up to 60 s later — but
  // `logTick` moves on every upload stamp as well as every contact, several times per QSO, so
  // this reads the shared cache and can reach no feed (`getOtaSpots(p, true)`). Nothing cached
  // yet (the first moments after launch, or a fetch that failed) leaves the board as it is: the
  // next poll fetches anyway, and a blank board would be a worse answer than a stale one.
  const logTick = snap.logTick
  const lastLogTick = useRef(logTick)
  useEffect(() => {
    if (observed || logTick === lastLogTick.current) return
    lastLogTick.current = logTick
    const over = fetched
    const programs: Program[] = program === 'Both' ? ['POTA', 'SOTA', 'WWFF'] : [program]
    Promise.all(programs.map((x) => getOtaSpots(x, true))).then(
      (parts) => {
        if (parts.every(Array.isArray)) setReread({ over, spots: parts.flat() })
      },
      () => {
        /* nothing cached for this programme — keep what the board shows */
      },
    )
  }, [logTick, program, observed, fetched])

  // Derive the set of distinct modes in the current spot list.
  const availableModes = (() => {
    const seen = new Set<string>()
    for (const s of spots) seen.add(spotDisplayMode(s.mode))
    // Preferred order first, then append any others.
    const result: string[] = []
    for (const m of KNOWN_MODES) if (seen.has(m)) result.push(m)
    for (const m of seen) if (!KNOWN_MODES.includes(m)) result.push(m)
    return result
  })()

  // The continents on the list, in the fixed NA → OC order, and the countries on it (on the chosen
  // continent only), alphabetically. A picked one keeps its option whether or not anyone is there
  // now, as a picked band keeps its chip: a remembered filter with nothing to show it empties the
  // board with no way to see why.
  const availableContinents = CONTINENT_CODES.filter(
    (c) => c === continentFilter || spots.some((s) => s.continent === c),
  )
  const availableCountries = (() => {
    const seen = new Set<string>()
    for (const s of spots) {
      if (s.country && (continentFilter === 'All' || s.continent === continentFilter)) seen.add(s.country)
    }
    if (countryFilter !== 'All') seen.add(countryFilter)
    return [...seen].sort((a, b) => a.localeCompare(b))
  })()
  const atPlace = (s: OtaSpot) =>
    (!continentOn || s.continent === continentFilter) && (!countryOn || s.country === countryFilter)
  // Nobody at the picked place is on this programme's list at all: the place, not a band or a mode,
  // is what empties the board, and the empty board names it.
  const placeEmpty =
    (continentOn || countryOn) &&
    !spots.some((s) => (program === 'Both' || s.program === program) && atPlace(s))
  const placeShown = countryOn ? countryFilter : continentName(continentFilter)
  const resetPlace = () => {
    setContinentFilter('All')
    setCountryFilter('All')
  }

  // Filter + sort. `unbanded` is every filter of these but the band one, for the band chips' counts.
  const unbanded = spots.filter((s) => {
    // Always honor the selected program — guards against stale spots lingering from the
    // previous program during an in-flight re-fetch (the "I'm on SOTA but still see POTA"
    // bug), and any mixed array. 'Both' shows everything.
    if (program !== 'Both' && s.program !== program) return false
    if (modeFilter !== 'All' && spotDisplayMode(s.mode) !== modeFilter) return false
    if (!atPlace(s)) return false
    const band = bandFromKhz(s.freqKhz)
    if (isCallHidden(s.activator, hides.entries) || isCallHiddenScoped(s.activator, band === '?' ? null : band, hides.scoped, Date.now())) return false
    return true
  })
  const onBand =
    bandFilter.length > 0 ? unbanded.filter((s) => bandFilter.includes(bandFromKhz(s.freqKhz))) : unbanded
  // My bands goes by the full band plan (a 70 cm spot has no chip here, and can still be hidden). The note counts
  // what Hide worked and Only new would let through too, so it says what a press brings back.
  const bandPlanned = (s: OtaSpot) => bandLabelForMhz(s.freqKhz / 1000)
  const myBandsOf = (list: OtaSpot[]) => hiddenBandRows(list, bandPlanned, bandFilter, my, showHiddenBands)
  const inScope = myBandsOf(onBand).rows
  // The chip renders only when the rows can ANSWER: an observed station's feed carries no flag,
  // and a board that cannot tell hides nothing rather than guessing.
  const canHideWorked = spots.some((s) => typeof s.huntedToday === 'boolean')
  // Counted after the other filters, so the number on the chip is exactly what one click brings
  // back — the locality chip's bargain on the Spots panel, made here too.
  const workedHidden = hideWorked ? inScope.filter((s) => s.huntedToday === true).length : 0
  const unworked = hideWorked ? inScope.filter((s) => s.huntedToday !== true) : inScope
  // Only new, the same bargain: offered only when the rows carry the flag (an observed station's
  // feed may not), and counted after every other filter, Hide worked included. A board that cannot
  // tell applies nothing, whatever was remembered. Per row the same: only `newPark === false` is
  // "already logged" — a row without the flag (a mixed feed) cannot tell, so it stays.
  const canOnlyNew = spots.some((s) => typeof s.newPark === 'boolean')
  const applyOnlyNew = onlyNew && canOnlyNew
  const passesLog = (s: OtaSpot) => !(hideWorked && s.huntedToday === true) && !(applyOnlyNew && s.newPark === false)
  const { onHidden } = myBandsOf(onBand.filter(passesLog))
  const notNewHidden = applyOnlyNew ? unworked.filter((s) => s.newPark === false).length : 0
  const filtered = sortSpots(
    applyOnlyNew ? unworked.filter((s) => s.newPark !== false) : unworked,
    sortKey,
    sortAsc,
  )
  // How many each band holds for the band chips (BandFilterChips): every band from 160 m to 6 m and 2 m
  // always has one, dimmed while nobody is on it. FACETED: every filter above but the band one
  // (programme, mode, place, Hide worked, Only new), so a click on a chip shows exactly as many
  // rows as it says.
  const bandCounts = countByBand(
    unbanded.filter(passesLog),
    (s) => {
      const b = bandFromKhz(s.freqKhz)
      return b === '?' ? null : b
    },
  )

  const hunt = (observation ? observation.hunt : snap.hunt) ?? null

  // The row the hunt target names, so the board marks where the operator is — scrolling a long
  // list otherwise loses it, and the banner says WHO without saying WHERE. A render of `hunt`,
  // never a second copy of it: Clear hunt target and logging the QSO both consume the target,
  // and the mark goes with it rather than drifting out of step.
  // ⚠️ MATCHED ON THE PAIR, call AND reference. One activator legitimately works two references
  // at once (a two-fer) and appears on two rows; a call-only match would mark both and point at
  // the wrong park.
  const huntedSpot = hunt
    ? (filtered.find((s) => s.activator === hunt.call && s.reference === hunt.reference) ?? null)
    : null

  // Keep that row on screen. Keyed on WHAT THE OPERATOR IS HUNTING — the station and the
  // reference, nothing else — so this fires when the target changes or when its row first
  // arrives, and stays silent otherwise. Everything else the board does to that row is the
  // board's business, not a new place to be: the 60 s poll and the log re-read hand back fresh
  // objects for the same spot, and a QSY rewrites the row's frequency. Keying on the whole spot
  // re-scrolled on all three, under the operator's hands, mid-scroll.
  // 'nearest' so a row already visible moves nothing at all. (jsdom has no scrollIntoView, hence
  // the optional call — the useRovingList idiom.)
  const huntedRowRef = useRef<HTMLLIElement | null>(null)
  const huntedRowKey = huntedSpot ? `${huntedSpot.activator}|${huntedSpot.reference}` : null
  // Nor is the screen coming back a new target: its rows are drawn again with it (`shown`), and that run only
  // takes note that the board is back.
  const wasAway = useRef(!shown)
  useEffect(() => {
    const back = wasAway.current
    wasAway.current = !shown
    if (!shown || back || !huntedRowKey) return
    huntedRowRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [huntedRowKey, shown])

  // My-side activation: the backend stamps my park ref onto every QSO I log while active. The
  // snapshot carries it live (today's counts move as contacts are logged, and roll at 0000Z), so
  // it wins whenever the station sends it; the command answers stand in for a station that
  // does not.
  const [nativeAct, setAct] = useState<Activation | null>(null)
  const act = observation ? observation.activation : snap.activation !== undefined ? snap.activation : nativeAct
  const [actRef, setActRef] = useState('')
  const [actProg, setActProg] = useState('POTA')
  useEffect(() => {
    if (observed) return
    void getActivation()
      .then(setAct)
      .catch(() => {})
  }, [observed])
  const activating = act != null && act.reference != null
  // Taken up at launch and not yet confirmed: PAUSED, nothing tagged, keyed or spotted, until
  // "Still activating".
  const paused = activating && act?.restored === true
  const handleResumeActivation = async () => {
    if (observed) {
      remote?.resumeActivation?.()
      return
    }
    const a = await withErrorToast(() => resumeActivation(), t('ota.activation.resumeFailed'))
    if (a) setAct(a)
  }

  const handleStartActivation = async () => {
    const ref = actRef.trim().toUpperCase()
    if (!ref) return
    if (observed) {
      remote?.startActivation?.(actProg, ref)
      return
    }
    const a = await withErrorToast(
      () => setActivation(actProg, ref),
      t('ota.activation.startFailed'),
    )
    if (a) {
      setAct(a)
      pushToast(
        // Both are non-null on a started activation; `?? ''` only keeps the types honest.
        t('ota.activation.started', { program: a.program ?? '', reference: a.reference ?? '' }),
        'success',
      )
      // A K- park is accepted: whether POTA's upload still takes the pre-2024 prefix is not
      // known, so it is said, never refused or rewritten.
      for (const park of activationParks(a).filter(isLegacyUsRef)) {
        pushToast(t('ota.activation.legacyRef', { reference: park }), 'info', 12_000)
      }
    }
  }
  // The grid the contacts carry as MY_GRIDSQUARE while activating: the park's, or a more precise
  // one typed here. Never Settings'. Sent on Enter or when the box is left, only when changed.
  const [gridDraft, setGridDraft] = useState<string | null>(null)
  const gridNoteId = useId()
  // With no grid known the contacts carry none (never the home one), so the strip says so.
  const gridMissing = !act?.grid
  const handleGrid = async () => {
    if (gridDraft == null) return
    const typed = gridDraft.trim().toUpperCase()
    setGridDraft(null)
    if (typed === (act?.grid ?? '')) return
    const a = await withErrorToast(() => setActivationGrid(typed), t('ota.activation.grid.failed'))
    if (a) setAct(a)
  }
  // The state you are activating from, of a park on a state line: never guessed, so asked.
  const handlePickState = async (code: string) => {
    const a = await withErrorToast(() => setActivationState(code), t('ota.activation.state.failed'))
    if (a) setAct(a)
  }
  // The spot's comment (QRV when blank), and where this activation was last spotted from here (null:
  // not spotted), which the checklist's QRT offer goes on: the dial, and the posted frequency's
  // distance from it, RTTY's mark (0 in every other mode).
  const [spotText, setSpotText] = useState(DEFAULT_SPOT_COMMENT)
  const [spotted, setSpotted] = useState<{ dialHz: number; markHz: number } | null>(null)
  useEffect(() => {
    setSpotted(null)
    setSpotText(DEFAULT_SPOT_COMMENT)
  }, [act?.reference])
  // Stop opens the "Activation over?" checklist (ActivationOverDialog); it ends the activation.
  const [overOpen, setOverOpen] = useState(false)
  const handleStopActivation = () => {
    if (observed) {
      remote?.stopActivation?.()
      return
    }
    setOverOpen(true)
  }
  const endActivation = async ({ qrt }: { qrt: boolean }) => {
    setOverOpen(false)
    // Ticked, the QRT goes first — the station posts only for an activation still running — and
    // through Spot me's own confirm, on the frequency the spot it ends stands on. Declined or
    // refused, the activation still ends.
    if (qrt) await handleSelfSpot(QRT_COMMENT, spotted)
    const a = await withErrorToast(() => clearActivation(), t('ota.activation.stopFailed'))
    if (a) {
      setAct(a)
      setActRef('')
      pushToast(t('ota.activation.ended'), 'info', 2000)
      // Stop could not take the station back to its profile (a run or contact under way): say
      // once which one to pick in the top bar.
      const back = a.stationProfileBack
      if (back) pushToast(t('ota.activation.profileStays', { profile: stationProfileName(back), call: back.call }), 'info')
    }
  }
  // "Spot me" — pota.app and the DX cluster, only on this press. Sends the park, dial and comment
  // the confirm showed; the backend refuses if the park or dial has moved. Read through refs, so
  // the re-spot prompt's button, pressed later, sends what is current then.
  const radioRef = useRef(snap.radio)
  radioRef.current = snap.radio
  const spotNow = () => ({
    dialHz: Math.round(radioRef.current.dialMhz * 1e6),
    markHz: Math.round(radioRef.current.rttyMarkOffsetHz ?? 0),
  })
  // `at`: where the QRT goes, the last spot's; every other spot goes where the station is now. The
  // station is sent the dial, which it checks, and adds the mark's distance itself.
  const handleSelfSpot = async (comment: string = spotText, at: typeof spotted = null) => {
    if (observed) {
      remote?.selfSpot?.()
      return
    }
    const reference = act?.reference
    if (!reference) return
    const qrt = spotComment(comment) === QRT_COMMENT
    let where = at ?? spotNow()
    // A typed QRT on the spotted dial ends that spot too, where the station posts it.
    if (qrt && spotted?.dialHz === where.dialHz) where = spotted
    if (!(await confirmSelfSpot(reference, where.dialHz + where.markHz, comment))) return
    try {
      const report = await selfSpot(reference, where.dialHz, comment)
      announceSelfSpot(report)
      if (spotStands(report)) setSpotted(qrt ? null : where)
    } catch (e) {
      pushToast(
        e === 'contextChanged'
          ? t('ota.selfSpot.moved')
          : e === 'spotRfOnly'
            ? t('ota.selfSpot.rfOnly')
            : e === 'invalidComment'
              ? t('ota.selfSpot.badComment', { max: SPOT_COMMENT_MAX })
              : t('ota.selfSpot.failed'),
        'error',
        6000,
      )
    }
  }
  const respotRef = useRef(handleSelfSpot)
  respotRef.current = handleSelfSpot
  // THE QSY PROMPT: once the dial has settled off the spotted frequency, one button that is Spot
  // me. It never posts by itself. Looked at each second, so a dial that sits still is seen too.
  const modeRef = useRef(snap.radio.operatingMode)
  modeRef.current = snap.radio.operatingMode
  useEffect(() => {
    if (observed || spotted === null) return
    let watch: RespotWatch = respotWatch(spotted.dialHz + spotted.markHz)
    const id = window.setInterval(() => {
      const now = spotNow()
      const freqHz = now.dialHz + now.markHz
      const step = respotStep(watch, freqHz, Date.now(), respotThresholdHz(modeRef.current))
      watch = step.watch
      if (step.prompt) {
        pushToast(t('ota.respot.prompt', { freq: (freqHz / 1e6).toFixed(3) }), 'info', 30_000, {
          action: () => void respotRef.current(),
          actionLabel: t('ota.respot.button'),
        })
      }
    }, 1000)
    return () => window.clearInterval(id)
  }, [observed, spotted])

  // Local park directory — download once / import a CSV, then search it offline in the log form.
  const [nativeParkN, setParkN] = useState(0)
  const [parkBusy, setParkBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  // Imported "Hunted Parks.CSV" — marks parks worked so new-park flags are right on CW hunts.
  const [nativeHuntedN, setHuntedN] = useState(0)
  const parkN = observation ? observation.parkCount : nativeParkN
  const huntedN = observation ? observation.huntedCount : nativeHuntedN
  const huntedFileRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (observed) return
    void parksCount()
      .then(setParkN)
      .catch(() => {})
    // Re-hydrate the imported-hunted-parks count so the button reflects a prior import after a
    // restart (the worked-set itself is reloaded from cache on the Rust side at startup).
    void huntedParksCount()
      .then(setHuntedN)
      .catch(() => {})
  }, [observed])
  const handleDownloadParks = async () => {
    if (observed) return
    setParkBusy(true)
    const n = await withErrorToast(() => downloadParks(), t('ota.parks.downloadFailed'))
    setParkBusy(false)
    if (n != null) {
      // The Logbook's Park name column reads its names from this list.
      parksChanged()
      setParkN(n)
      // The count is grouped for display HERE, as it always was — `t()` never formats a
      // number (see the invariant-token rule in i18n/index.ts).
      pushToast(t('ota.parks.downloaded', { formatted: n.toLocaleString() }), 'success')
    }
  }
  const handleImportFile = async (file: File) => {
    if (observed) return
    setParkBusy(true)
    try {
      const csv = await file.text()
      const n = await importParksCsv(csv)
      parksChanged()
      setParkN(n)
      pushToast(t('ota.parks.imported', { formatted: n.toLocaleString() }), 'success')
    } catch (e) {
      pushToast(t('ota.parks.importFailed', { detail: String(e) }), 'error')
    } finally {
      setParkBusy(false)
    }
  }

  const handleImportHuntedFile = async (file: File) => {
    if (observed) return
    setParkBusy(true)
    try {
      const csv = await file.text()
      const n = await importHuntedParksCsv(csv)
      setHuntedN(n)
      pushToast(t('ota.hunted.imported', { formatted: n.toLocaleString() }), 'success')
      refresh() // NEW PARK badges against the new worked-set
    } catch (e) {
      pushToast(t('ota.hunted.importFailed', { detail: String(e) }), 'error')
    } finally {
      setParkBusy(false)
    }
  }

  const handleClearHunt = async () => {
    if (observed || !onSnap) return
    const s = await withErrorToast(() => clearHuntTarget(), t('ota.hunt.clearFailed'))
    if (s) {
      onSnap(s)
      pushToast(t('ota.hunt.cleared'), 'info', 2000)
    }
  }

  const handleHunt = async (s: OtaSpot) => {
    const freqMhz = s.freqKhz / 1000
    const band = bandFromKhz(s.freqKhz)
    const modeClass = spotModeClass(s.mode)
    if (observed) {
      remote?.hunt?.({ call: s.activator, freqMhz, band, modeClass, program: s.program, reference: s.reference })
      return
    }
    if (!onHunt || !onSnap) return

    // Tag the next QSO with this activator's park/summit.
    const snap2 = await withErrorToast(
      () => setHuntTarget(s.activator, s.program, s.reference),
      t('ota.hunt.setFailed', { call: s.activator }),
    )
    if (snap2) onSnap(snap2)

    // QSY + open the matching cockpit — same path as handleWorkNeeded. Staying, the cockpit waits for Open.
    onHunt({ call: s.activator, freqMhz, band, modeClass, program: s.program, reference: s.reference, ...(stay && stayOn ? { stay: true } : {}) })
  }

  const progIcon = (p: Program) => {
    if (p === 'SOTA') return <Mountain size={13} aria-hidden="true" />
    if (p === 'WWFF') return <Leaf size={13} aria-hidden="true" />
    if (p === 'Both') return <><TreePine size={13} aria-hidden="true" /><Mountain size={13} aria-hidden="true" /></>
    return <TreePine size={13} aria-hidden="true" />
  }

  const activationStrip = (
    <>
      {/* My activation — while active, every QSO I log is stamped with MY park (my_ref). */}
      {!pane && (!observed || activating || remote?.startActivation) && <div className={`pota-activation${activating ? ' active' : ''}`}>
        {activating ? (
          <>
            <span className="pota-act-text">
              {paused ? t('ota.activation.paused', { reference: activationParks(act).join(', ') }) : <T
                k="ota.activation.active"
                tags={{ b: <strong />, note: <span className="pota-act-sub" /> }}
                vals={{
                  program: act?.program ?? '',
                  // A two-fer's parks, as an operator writes them: "US-1234, US-5678".
                  reference: activationParks(act).join(', '),
                }}
              />}
            </span>
            {/* Today's count per park, POTA's way: each call, band, mode and their park once,
                since 0000Z. A two-fer shows each park; ten in one UTC day is valid. */}
            {(act?.parks ?? []).map((p) => {
              const g = parkProgress(p.count)
              return (
                <span
                  key={p.reference}
                  className={`pota-act-progress${g.valid ? ' valid' : ''}`}
                  title={t('ota.activation.progress.title', { reference: p.reference })}
                >
                  {t('ota.activation.progress', { reference: p.reference, count: p.count })}
                  {' · '}
                  {g.valid ? t('ota.activation.valid') : t('ota.activation.toGo', { count: g.toGo })}
                </span>
              )
            })}
            {/* A park's day under more than one call: POTA counts each call's file on its own. */}
            {(act?.parks ?? []).map((p) => {
              const note = mixedCallsNote(p)
              return note ? (
                <span key={`calls-${p.reference}`} className="pota-act-calls">
                  {note}
                </span>
              ) : null
            })}
            {/* Park to park, each park's: each of YOUR parks of a two-fer; a hunter's two-fer is one contact. */}
            {(act?.parks ?? []).some((p) => p.p2p > 0) && (
              <span className="pota-act-progress p2p" title={t('ota.activation.p2p.title')}>
                {(act?.parks?.length ?? 0) > 1
                  ? t('ota.activation.p2p.parks', {
                      parks: (act?.parks ?? []).map((p) => `${p.reference} ${p.p2p}`).join(' · '),
                    })
                  : t('ota.activation.p2p', { count: act?.parks?.[0]?.p2p ?? 0 })}
              </span>
            )}
            {!observed && (
              <label className="pota-act-grid" title={t('ota.activation.grid.title')}>
                <span>{t('ota.activation.grid.label')}</span>
                <input
                  className="settings-input mono pota-act-grid-input"
                  aria-describedby={gridMissing ? gridNoteId : undefined}
                  value={gridDraft ?? act?.grid ?? ''}
                  onChange={(e) => setGridDraft(e.target.value.toUpperCase())}
                  onBlur={() => void handleGrid()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleGrid()
                  }}
                  maxLength={6}
                  size={6}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )}
            {!observed && gridMissing && (
              <span id={gridNoteId} className="pota-act-grid-none">
                {act?.program === 'SOTA' ? t('ota.activation.grid.noSummit') : t('ota.activation.grid.noPark')}
              </span>
            )}
            {/* The state your contacts carry as MY_STATE: the park's own, or, on a state line,
                the one you pick here. Never guessed. LoTW credits the state of the TQSL Station
                Location you sign with, which the tooltip says. */}
            {!observed && act?.myState && (
              <span className="pota-act-state" title={t('ota.activation.state.lotw')}>
                {t('ota.activation.state.mine', { state: act.myState })}
              </span>
            )}
            {!observed && !act?.myState && (act?.states?.length ?? 0) > 1 && (
              <span className="pota-act-state ask" role="group" aria-label={t('ota.activation.state.ask')}>
                <span>{t('ota.activation.state.ask')}</span>
                {act?.states?.map((place) => (
                  <button
                    key={place}
                    type="button"
                    className="pota-act-state-pick"
                    title={placeName(place)}
                    onClick={() => void handlePickState(placeCode(place))}
                  >
                    {placeCode(place)}
                  </button>
                ))}
              </span>
            )}
            {paused && (!observed || remote?.resumeActivation) && (
              <button type="button" className="pota-hunt-clear" onClick={() => void handleResumeActivation()} title={t('ota.activation.resume.title')}>
                {t('ota.activation.resume.label')}
              </button>
            )}
            {!paused && (!observed || remote?.selfSpot) && <button type="button" className="pota-hunt-clear" onClick={() => void handleSelfSpot()}>
              {t('ota.selfSpot.button')}
            </button>}
            {!observed && !paused && (
              <input
                className="settings-input mono pota-spot-comment"
                value={spotText}
                maxLength={SPOT_COMMENT_MAX}
                onChange={(e) => setSpotText(e.target.value.toUpperCase())}
                placeholder={DEFAULT_SPOT_COMMENT}
                aria-label={t('ota.selfSpot.comment.label')}
                title={t('ota.selfSpot.comment.label')}
                autoComplete="off"
                spellCheck={false}
              />
            )}
            {/* The Activation pane in a window of its own (DetachedPanel `activation`). */}
            {!observed && (
              <button
                type="button"
                className="pota-hunt-clear"
                onClick={() => void openPanelWindow('activation').catch(() => {})}
                title={t('activation.window.title')}
              >
                {t('activation.window.label')}
              </button>
            )}
            {/* Ends the ACTIVATION — the park stamp on what you log — never a transmission. */}
            {(!observed || remote?.stopActivation) && <button type="button" className="pota-hunt-clear" onClick={handleStopActivation} title={t('ota.activation.stop.title')}>
              <X size={13} aria-hidden="true" /> {t('ota.activation.stop.label')}
            </button>}
          </>
        ) : (
          <>
            <span className="pota-act-label">{t('ota.activation.label')}</span>
            <select className="settings-input pota-act-prog" value={actProg} onChange={(e) => setActProg(e.target.value)}>
              {ACT_PROGRAMS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <input
              className="settings-input mono pota-act-ref"
              value={actRef}
              onChange={(e) => setActRef(upperTyped(e.target))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleStartActivation()
              }}
              autoComplete="off"
              spellCheck={false}
            />
            <button type="button" className="pota-act-start pota-parklist-import" onClick={() => void handleStartActivation()} disabled={!actRef.trim()}>
              {t('ota.activation.start')}
            </button>
          </>
        )}
      </div>}
    </>
  )
  const activateSlot = useActivateSlot()
  const sectionRoot = section ? { className: 'panel pota-view pota-hunter section-lead pota-section' } : {}
  const lastUpdatedLabel = lastUpdated
    ? t('ota.lastUpdated', {
        time: lastUpdated.toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      })
    : ''

  return (
    // The box is marked by an ATTRIBUTE, never a class on this list: layout-single-deficit.test
    // reasons about this exact class list, and `[data-ota-box] x` keeps every box rule at (0,2,0),
    // below Touch density's `:root[data-touch] .filter-chip`.
    // On the section's board the same root also carries the lead's classes (`sectionRoot`, after the view's own list,
    // which the single-view shell's deficit test reads as written here).
    <section className="panel pota-view pota-hunter" {...sectionRoot} data-ota-box={pane ? '' : undefined}>
      {!pane && <div className="panel-header">
        <h2>{OTA_TITLE}</h2>
        <span className="awards-sub">{t('ota.subtitle')}</span>
        {/* Multi-monitor tear-off — the pop-out the per-surface filter records were
            built for: a POTA board beside a SOTA board, each keeping its own
            program/filter/sort. Hidden in the already-torn-off window. */}
        {!detached && !observed && (
          <button
            type="button"
            className="pota-popout"
            onClick={() => void openPanelWindow('pota')}
            title={t('ota.popOut.title')}
          >
            {t('ota.popOut.label')}
          </button>
        )}
      </div>}

      {/* Hunting banner — shown when a hunt target is active */}
      {hunt && (
        <div className="pota-hunt-banner" role="status" aria-live="polite">
          <span className="pota-hunt-icon" aria-hidden="true">{progIcon(hunt.program as Program)}</span>
          <span className="pota-hunt-text">
            <T
              k="ota.hunt.banner"
              tags={{ b: <strong />, note: <span className="pota-hunt-sub" /> }}
              vals={{ reference: hunt.reference, call: hunt.call }}
            />
          </span>
          {stay?.on && sameCall(stay.on.call, hunt.call) && (
            <button type="button" className="pota-hunt-btn" onClick={stay.onOpen}>
              {t('ota.stay.open', { screen: stay.on.screen })}
            </button>
          )}
          {(!observed || remote?.clearHunt) && <button
            type="button"
            className="pota-hunt-clear"
            onClick={() => (observed ? remote?.clearHunt?.() : void handleClearHunt())}
            title={t('ota.hunt.clear')}
            aria-label={t('ota.hunt.clear')}
          >
            <X size={13} aria-hidden="true" />
          </button>}
        </div>
      )}

      {/* On the section's board the strip stands at the head of the Activation column (features/sections/activateSlot);
          anywhere else, or while the board names no place for it, here, as it always has. */}
      {section && activateSlot ? createPortal(activationStrip, activateSlot) : activationStrip}

      {/* Local park directory — download/import once, then search offline in the log form. */}
      {!pane && <div className="pota-parklist">
        <span className="pota-parklist-status">
          {parkN > 0
            ? t('ota.parks.have', { formatted: parkN.toLocaleString() })
            : t('ota.parks.none')}
        </span>
        {observed && <span className="pota-parklist-status">{t('ota.hunted.have', { formatted: huntedN.toLocaleString() })}</span>}
        {!observed && <>
        <button type="button" className="pota-act-start pota-parklist-import" onClick={() => void handleDownloadParks()} disabled={parkBusy}>
          {parkBusy ? '…' : parkN > 0 ? t('ota.parks.update') : t('ota.parks.download')}
        </button>
        <button type="button" className="pota-parklist-import" onClick={() => fileRef.current?.click()} disabled={parkBusy}>
          {t('ota.parks.import')}
        </button>
        <button
          type="button"
          className="pota-parklist-import"
          onClick={() => huntedFileRef.current?.click()}
          disabled={parkBusy}
          title={t('ota.hunted.title')}
        >
          {huntedN > 0
            ? t('ota.hunted.have', { formatted: huntedN.toLocaleString() })
            : t('ota.hunted.import')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void handleImportFile(f)
            e.target.value = ''
          }}
        />
        <input
          ref={huntedFileRef}
          type="file"
          accept=".csv"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void handleImportHuntedFile(f)
            e.target.value = ''
          }}
        />
        </>}
      </div>}

      {/* Program toggle + band/mode filters + refresh */}
      <div className="pota-controls">
        <div className="pota-controls-row">
          {/* Program tabs */}
          <div className="filter-row" role="tablist" aria-label={t('ota.program.aria')}>
            {((observed ? ['POTA', 'SOTA', 'Both'] : ['POTA', 'SOTA', 'WWFF', 'Both']) as Program[]).map((p) => (
              <button
                key={p}
                type="button"
                role="tab"
                aria-selected={program === p}
                className={`filter-chip${program === p ? ' active' : ''}`}
                onClick={() => setProgram(p)}
              >
                {/* The tab VALUE is the programme (or 'Both'); only 'Both' is a word: "Both" of an
                    observed board's two, "All" of this board's three. */}
                {p === 'Both' ? (observed ? t('ota.program.both') : t('ota.program.all')) : p}
              </button>
            ))}
          </div>

          {/* Hide worked today — the count of what it hides rides ON the chip, so "where did
              that activator go" is answered on screen rather than in a support thread. */}
          {canHideWorked && (
            <button
              type="button"
              className={`filter-chip${hideWorked ? ' active' : ''}`}
              aria-pressed={hideWorked}
              onClick={() => setHideWorked((v) => !v)}
              title={t('ota.filter.hideWorked.title')}
            >
              {hideWorked && workedHidden > 0
                ? t('ota.filter.hideWorked.hidden', { count: workedHidden })
                : t('ota.filter.hideWorked.label')}
            </button>
          )}

          {/* Only new — the references never logged; its count rides on the chip too. */}
          {canOnlyNew && (
            <button
              type="button"
              className={`filter-chip${onlyNew ? ' active' : ''}`}
              aria-pressed={onlyNew}
              onClick={() => setOnlyNew((v) => !v)}
              title={t('ota.filter.onlyNew.title')}
            >
              {onlyNew && notNewHidden > 0
                ? t('ota.filter.onlyNew.hidden', { count: notNewHidden })
                : t('ota.filter.onlyNew.label')}
            </button>
          )}

          {/* Stay on this board: listen from spot to spot, and open the cockpit from the Hunting line. */}
          {stay && (
            <button
              type="button"
              className={`filter-chip${stayOn ? ' active' : ''}`}
              aria-pressed={stayOn}
              onClick={toggleStay}
              title={t('ota.stay.title')}
            >
              {t('ota.stay.label')}
            </button>
          )}

          {/* What My bands keeps off the board, and the press that brings it back. */}
          <HiddenBandsNote count={onHidden} shown={showHiddenBands} onToggle={() => setShowHiddenBands((v) => !v)} chipClass="filter-chip" />

          {/* Hide calls — while the row menu (or an FT list) has hidden anyone: the way back (#599). */}
          {hides.entries.length + hides.scoped.length > 0 && <HideCallsPicker chipClass="filter-chip" />}

          {/* Refresh + timestamp */}
          {!observed && <div className="pota-refresh-row">
            <button
              type="button"
              className="filter-chip pota-refresh-btn"
              onClick={refresh}
              disabled={loading}
              title={t('ota.refresh.title')}
              aria-label={t('ota.refresh.title')}
            >
              <RefreshCw size={12} className={loading ? 'spin' : ''} aria-hidden="true" />
              {/* A box keeps its one control row to one line where it can: the icon alone (its
                  name is the button's aria-label), and no time line — the list re-reads every
                  minute on its own, and a failed read says so in a toast. */}
              {!pane && t('ota.refresh.label')}
            </button>
            {lastUpdatedLabel && !pane && (
              <span className="pota-last-updated">{lastUpdatedLabel}</span>
            )}
          </div>}
          {/* A box's Filter button: the three rows below open on it (the `pane` note). */}
          {pane && (
            <button
              type="button"
              className={`filter-chip${filtersOpen || narrowed ? ' active' : ''}`}
              onClick={() => setFiltersOpen((v) => !v)}
              aria-expanded={filtersOpen}
              title={t('ota.filter.toggle.title')}
            >
              {narrowed ? t('spots.filter.toggle.active') : t('spots.filter.toggle.idle')}
            </button>
          )}
        </div>

        {(!pane || filtersOpen) && <>
        {/* Band filter chips */}
        <div className="pota-filter-row" role="group" aria-label={t('ota.filter.band.aria')}>
          <span className="pota-filter-label">{t('ota.filter.band.label')}</span>
          <button
            type="button"
            className={`filter-chip${bandFilter.length === 0 ? ' active' : ''}`}
            onClick={() => setBandFilter([])}
          >
            {t('ota.filter.all')}
          </button>
          {/* A picked band always has its chip, lit, whether or not anyone is on it now or the
              station has hidden it: the filter is remembered, and one with no chip empties the
              board with no way to see why or undo it. */}
          <BandFilterChips
            counts={bandCounts}
            keep={bandFilter}
            chipClass="filter-chip"
            active={(b) => bandFilter.includes(b)}
            onToggle={(b) => setBandFilter((prev) => (prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]))}
          />
        </div>

        {/* Mode filter chips */}
        {availableModes.length > 0 && (
          <div className="pota-filter-row" role="group" aria-label={t('ota.filter.mode.aria')}>
            <span className="pota-filter-label">{t('ota.filter.mode.label')}</span>
            <button
              type="button"
              className={`filter-chip${modeFilter === 'All' ? ' active' : ''}`}
              onClick={() => setModeFilter('All')}
            >
              {t('ota.filter.all')}
            </button>
            {availableModes.map((m) => (
              <button
                key={m}
                type="button"
                className={`filter-chip${modeFilter === m ? ' active' : ''}`}
                onClick={() => setModeFilter(m)}
              >
                {m}
              </button>
            ))}
          </div>
        )}

        {/* Sort (sortable-everywhere). Cards, not a column grid — so a picker rather
            than clickable headers; the arrow flips direction. With the place pickers in it, the
            group is named for both, so they are not announced as sort choices. */}
        <div className="pota-filter-row" role="group" aria-label={canPlace ? t('ota.sortPlace.aria') : t('ota.sort.aria')}>
          <span className="pota-filter-label">{t('ota.sort.label')}</span>
          <select
            className="pota-sort-pick"
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as OtaSort)}
            title={t('ota.sort.title')}
          >
            {/* The <option> VALUES are the persisted sort keys; only the labels are prose. */}
            <option value="value">{t('ota.sort.value')}</option>
            <option value="activator">{t('ota.sort.activator')}</option>
            <option value="reference">{t('ota.sort.reference')}</option>
            <option value="band">{t('ota.sort.band')}</option>
            <option value="mode">{t('ota.sort.mode')}</option>
          </select>
          <button
            type="button"
            className="filter-chip"
            onClick={() => setSortAsc((v) => !v)}
            title={sortAsc ? t('ota.sort.asc.title') : t('ota.sort.desc.title')}
            aria-label={sortAsc ? t('ota.sort.asc.aria') : t('ota.sort.desc.aria')}
          >
            {sortAsc ? '▲' : '▼'}
          </button>
          {/* Where the activator is: two pickers in this row rather than a row of their own, so at
              a narrow window they cost at most one wrapped line of the feed's height. */}
          {canPlace && <>
            <span className="pota-filter-label">{t('ota.filter.continent.label')}</span>
            <select
              className="pota-sort-pick"
              value={continentFilter}
              onChange={(e) => {
                const c = e.target.value
                setContinentFilter(c)
                // A country elsewhere would empty the board the moment a continent is picked.
                if (c !== 'All' && !spots.some((s) => s.country === countryFilter && s.continent === c)) setCountryFilter('All')
              }}
              aria-label={t('ota.filter.continent.aria')}
            >
              {/* The <option> VALUES are the persisted continent codes; only the labels are prose. */}
              <option value="All">{t('ota.filter.all')}</option>
              {availableContinents.map((c) => (
                <option key={c} value={c}>
                  {continentName(c)}
                </option>
              ))}
            </select>
            <span className="pota-filter-label">{t('ota.filter.country.label')}</span>
            <select
              className="pota-sort-pick pota-country-pick"
              value={countryFilter}
              onChange={(e) => setCountryFilter(e.target.value)}
              aria-label={t('ota.filter.country.aria')}
            >
              {/* The <option> VALUES are the persisted filter; a country is named as cty.dat names it. */}
              <option value="All">{t('ota.filter.all')}</option>
              {availableCountries.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </>}
        </div>
        </>}
      </div>

      {sotaRetired && (
        <p className="aw-empty pota-empty" role="status">
          {t('ota.sota.retired')}
        </p>
      )}

      {/* Spot list */}
      {filtered.length === 0 ? (
        sotaRetired && program === 'SOTA' && !loading ? null : <p className="aw-empty pota-empty">
          {loading
            ? t('ota.loading')
            : observation && observation.feeds.some(f => (program === 'Both' || f.program === program) && f.status !== 'ready')
              ? t('remote.collectionUnavailable')
            : notNewHidden > 0
              ? t('ota.empty.notNew', { count: notNewHidden })
            : workedHidden > 0
              ? t('ota.empty.worked', { count: workedHidden })
            : onHidden > 0
              ? t('myBands.rows.empty')
            : placeEmpty
              ? <>
                  {t('ota.empty.place', { place: placeShown })}{' '}
                  <button type="button" className="filter-chip" onClick={resetPlace}>
                    {t('ota.empty.place.reset')}
                  </button>
                </>
            : narrowed
              ? t('ota.empty.filtered')
              : t('ota.empty', {
                  program: program !== 'Both' ? program : observed ? t('ota.programs.both') : t('ota.programs.all'),
                })}
        </p>
      ) : (
        <ul className="pota-spot-list" role="list">
          {filtered.map((s) => {
            const band = bandFromKhz(s.freqKhz)
            const displayMode = spotDisplayMode(s.mode)
            const fullName = s.name || '—'
            // The state the activator is in, and whether Worked All States still needs it: the
            // station's answers. Said in words here (the tooltip, and so the row's accessible
            // name) because a lit label is a colour: where the activator is, what a park on a
            // state line means for the contact, and each state the log still needs on this band.
            const states = s.states ?? []
            const needed = (s.neededStates ?? []).filter((c) => states.includes(c))
            const stateLines: string[] = []
            if (states.length === 1) stateLines.push(t('ota.spot.state.in', { state: placeName(states[0]) }))
            else if (states.length > 1)
              stateLines.push(t('ota.spot.state.spans', { states: states.map(placeName).join(', ') }))
            for (const c of needed)
              stateLines.push(
                t('ota.spot.state.needed', { state: placeName(c), band: bandLabelForMhz(s.freqKhz / 1000) || band }),
              )
            const tooltipParts: string[] = [
              `${s.program} ${s.reference} — ${fullName}`,
              ...stateLines,
              `${fmtFreq(s.freqKhz)} · ${displayMode} · ${band}`,
            ]
            if (s.spotter) tooltipParts.push(t('ota.spot.spottedBy', { spotter: s.spotter }))
            if (s.comment) tooltipParts.push(s.comment)
            if (s.bandOpen) tooltipParts.push(t('ota.spot.bandOpen.tooltip'))
            const tooltip = tooltipParts.join('\n')
            // CAN I HEAR THIS PARK is read off its band's ring at the park's own distance and bearing. BAND OPEN
            // only says the operator is heard somewhere on the band, so it stands (chip and row mark) only where
            // there is no ring to read: a park in the skip zone of an open band is still in the skip zone.
            const hear = hearVerdict(reach.rings, reach.me, s, s.freqKhz / 1000, reach.closed)
            const bandOpenShown = !!s.bandOpen && hear === 'unknown'

            // Identity, because `huntedSpot` was found in this very array — the pair match is
            // made once, not re-derived per row.
            const hunted = s === huntedSpot
            return (
              <li
                key={spotKey(s)}
                ref={hunted ? huntedRowRef : null}
                // aria-current, NOT aria-selected: these rows are `listitem`, a role that does
                // not support aria-selected (ARIA 1.2 allows it on gridcell/option/row/tab/
                // treeitem), so a reader would drop it. aria-current is global and reads as
                // "current item" — the mark is never colour alone.
                aria-current={hunted ? 'true' : undefined}
                className={`pota-spot pota-spot-v2${hunted ? ' selected' : ''}${bandOpenShown ? ' pota-spot-open' : ''}${s.newPark ? ' pota-spot-new' : ''}`}
                title={tooltip}
                {...callMenu.on(spotKey(s), s.activator)}
              >
                <div className="pota-spot-main">
                  <div className="pota-spot-line1">
                    {callMenu.at(spotKey(s))}
                    <span className="pota-spot-call">{s.activator}</span>
                    <span className="pota-spot-ref" title={`${s.program} ${s.reference}`}>
                      {s.reference}
                    </span>
                    {/* Badges */}
                    <span className="pota-spot-badges">
                      {s.newPark && (
                        <span
                          className="pota-badge pota-badge-new"
                          title={t('ota.badge.newPark.title')}
                        >
                          {t('ota.badge.newPark')}
                        </span>
                      )}
                      {/* While you activate, every POTA activator on the board is a park-to-park
                          contact: both parks go on it (the hunt tags theirs, the activation
                          yours). */}
                      {activating && act?.program === 'POTA' && s.program === 'POTA' && (
                        <span className="pota-badge pota-badge-p2p" title={t('ota.badge.p2p.title')}>
                          {t('ota.badge.p2p')}
                        </span>
                      )}
                      {bandOpenShown && (
                        <span
                          className="pota-badge pota-badge-open"
                          title={t('ota.badge.bandOpen.title')}
                        >
                          {t('ota.badge.bandOpen')}
                        </span>
                      )}
                      {(() => {
                        if (hear === 'reach')
                          return (
                            <span className="pota-badge pota-badge-hear" data-hear="reach" title={t('ota.badge.reach.title')}>
                              {t('ota.badge.reach')}
                            </span>
                          )
                        if (hear === 'skip')
                          return (
                            <span className="pota-badge pota-badge-hear" data-hear="skip" title={t('ota.badge.skip.title')}>
                              {t('ota.badge.skip')}
                            </span>
                          )
                        if (hear === 'far')
                          return (
                            <span className="pota-badge pota-badge-hear" data-hear="far" title={t('ota.badge.far.title')}>
                              {t('ota.badge.far')}
                            </span>
                          )
                        if (hear === 'none')
                          return (
                            <span className="pota-badge pota-badge-hear" data-hear="none" title={t('ota.badge.noPath.title')}>
                              {t('ota.badge.noPath')}
                            </span>
                          )
                        return null
                      })()}
                      {/* Only reachable with the chip OFF — it says what Hide worked would have
                          dropped, so bringing the rows back explains itself. */}
                      {s.huntedToday && (
                        <span
                          className="pota-badge pota-badge-worked"
                          title={t('ota.badge.workedToday.title')}
                        >
                          {t('ota.badge.workedToday')}
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="pota-spot-line2">
                    <span className="pota-spot-name" title={fullName}>
                      {/* The state: its code shown, its name read, lit in the WAS colour when the log
                          still needs one of its states on this band. It leads the park's name, the
                          one part of a row that already gives way (an ellipsis inside its capped
                          width), so it never widens a row or wraps a line, however narrow the box;
                          and the states of a long list line up in one column. */}
                      {states.length > 0 && (
                        <span
                          className={`pota-spot-state${needed.length > 0 ? ' need-state' : ''}`}
                          title={stateLines.join('\n')}
                        >
                          <span aria-hidden="true">{placeLabel(states, needed)}</span>
                          <span className="sr-only">
                            {states
                              .map((c) =>
                                needed.includes(c) ? t('ota.spot.state.needed.sr', { state: placeName(c) }) : placeName(c),
                              )
                              .join(', ')}
                          </span>
                        </span>
                      )}
                      {truncName(fullName)}
                    </span>
                    <span className="pota-spot-meta">
                      {fmtFreq(s.freqKhz)}
                      <span className="pota-spot-band">{band}</span>
                      <span className="pota-spot-mode">{displayMode}</span>
                      {program === 'Both' && (
                        <span className="pota-spot-prog">{s.program}</span>
                      )}
                    </span>
                  </div>
                </div>
                {(!observed || remote?.hunt) && <button
                  type="button"
                  className="pota-hunt-btn"
                  onClick={() => void handleHunt(s)}
                  title={t('ota.hunt.button.title', {
                    call: s.activator,
                    reference: s.reference,
                    freq: fmtFreq(s.freqKhz),
                  })}
                  aria-label={t('ota.hunt.button.aria', { call: s.activator })}
                >
                  {t('ota.hunt.label')}
                </button>}
              </li>
            )
          })}
        </ul>
      )}

      {!observed && !pane && <p className="settings-hint pota-source-hint">
        {t('ota.source.hint', { source: SOURCES[program] })}
      </p>}
      {!observed && (
        <ActivationOverDialog
          act={overOpen && activating ? act : null}
          canQrt={!paused && spotted !== null}
          onKeep={() => setOverOpen(false)}
          onEnd={endActivation}
        />
      )}
    </section>
  )
}
