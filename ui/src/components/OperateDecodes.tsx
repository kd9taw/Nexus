// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every reading in this
// pane is DATA and stays in the code: the callsign, the decoded message, the SNR and dB, the
// DT in seconds, the audio offset in Hz, the UTC stamp, the band, the tier and the country.
// So do the TOKENS the pane is built out of — gathered in DECODE_TOKENS below so a translator
// can see the whole set at once. What moved is the prose around them.
import { type CSSProperties, Fragment, memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { getLocale, t } from '../i18n'
import { PaneCloseButton } from './panes/PaneCloseButton'
import { useRovingList } from '../useRovingList'
import { usePinnedScroll } from '../usePinnedScroll'
import type { DecodeRow, LateDecodes, NeedAlert, Tier } from '../types'
import { b4Last } from '../features/b4Last'
import { resolveDecodeNeeds, isAwardNeed } from '../features/decodeNeeds'
import type { NeedBandScopes } from '../features/needs'
import { NEED_VISUALS, type NeedCat } from '../features/needVisuals'
import {
  DECODE_FILTERS,
  DecodeHistory,
  eraseDecodesAfterBandChange,
  fmtUtc,
  missedBetween,
  orderEntries,
  passesFilter,
  periodStartMs,
  renderWindow,
  rowTimeMs,
  TIER_PERIOD_SECS,
  type DecodeEntry,
  type DecodeFilter,
  type DecodeSort,
} from '../decodeHistory'
import { getDecodeRefill } from '../api'
import { DECODE_HIDE_B4_EVENT, DECODE_HIDE_B4_SCOPE_EVENT, type DecodeHideB4Scope, loadDecodeFilter, loadDecodeHideB4, loadDecodeHideB4Scope, loadDecodeHideBlocked, loadDecodeHideConfirmed, loadDecodeNewestTop, saveDecodeFilter, saveDecodeHideB4, saveDecodeHideB4Scope, saveDecodeHideBlocked, saveDecodeHideConfirmed, saveDecodeNewestTop } from '../operateFilters'
import { isHiddenByCountry, useCountryExclude } from '../features/countryExclude'
import { homeEntities, isHiddenByCqDxHome, useContinentTable, useCqDxHome, useHomeEntity } from '../features/cqDxHome'
import { isCallHidden, isCallHiddenScoped, useHideCalls } from '../features/hideCalls'
import { continentName, CountryExcludePicker, CountryHiddenChip } from './CountryExclude'
import { HideCallsPicker } from './HideCallsPicker'
import { gridFromMessage, isIgnored } from '../txMessages'
import { compileTerm, searchTerms } from '../searchQuery'
import { StateBlock } from './StateBlock'
import { RarityChip } from './RarityChip'
import { azimuthLabel, azimuthTitle, azimuthTo, type LatLon } from '../grid'
import { useEntityCentroids } from '../features/entityCentroids'
import { callCardTrigger, qrzPageOf } from './CallCard'
import { CallRowMenu, isMenuKey, useMenuFocusReturn } from './CallRowMenu'
import { firstClickRow, useFirstClick } from '../useFirstClick'
import { useWatchMatch, watchColorStyle, type WatchColor } from '../watchlist'
import { useSignalOrder } from '../features/signalOrder'
import { decodeSignals, leadSignal } from '../features/needSignals'
import type { SignalId } from '../tokens/signals'
import { OsnCredit, OsnScoreChip } from './OsnScoreChip'
import { scoreFor, useOsnScores } from '../features/osnScores'
import { HeardMeMark } from './HeardMeMark'
import { heardMeWords, useHeardMe } from '../features/heardMe'

/**
 * The pane's invariant vocabulary — never translated, never locale-formatted.
 *
 * `CQ` is a Q-code; `B4` is the log shorthand for "worked before" and names the filter chip
 * an operator matches against his own log; `HARQ`/`RV` name the incremental-redundancy
 * mechanism the decoder reports; `SNR` and `DT` are WSJT-X's own column names, printed
 * verbatim in the DT tooltip; `QRZ` is the site's name (QRZ_LABEL, as in Logbook.tsx).
 */
const DECODE_TOKENS = {
  cq: 'CQ',
  b4: 'B4',
  harq: 'HARQ',
  rv: 'RV',
  snr: 'SNR',
  dt: 'DT',
  qrz: 'QRZ',
} as const

/** JTAlert UDP highlight entry — bg/fg may be null/missing. */
export interface HighlightEntry {
  call: string
  bg?: string | null
  fg?: string | null
}

/**
 * Build a case-insensitive lookup Map from a highlights array.
 * Exported so OperateCockpit (and tests) can call it in useMemo.
 */
export function buildHighlightMap(
  highlights: HighlightEntry[] | undefined,
): Map<string, HighlightEntry> {
  const m = new Map<string, HighlightEntry>()
  if (!highlights) return m
  for (const h of highlights) {
    m.set(h.call.toUpperCase(), h)
  }
  return m
}

interface Props {
  /** This slot's decodes (the live per-slot feed from the snapshot). */
  decodes: DecodeRow[]
  /** Current slot index — stamps history rows + keys the period separators. */
  slot: number
  /** Current RX audio offset (Hz), for the "On RX freq" filter. */
  rxOffsetHz: number
  /** Current band (e.g. "20m") — labels the period separators. A band change keeps the rows,
   * marked as heard on the band left and never worked from, unless the station's "Erase decodes
   * after band change" is on, which wipes them (DecodeHistory.setScope). */
  band: string
  /** Active mode/tier — sets the T/R period for separator UTC times; a tier change keeps the
   * rows, marked as a band change's are, whatever that setting says. */
  tier: Tier
  /** The live T/R period in seconds (`snap.link.periodSecs`): MSK144, FST4, Q65 and JS8 make it a
   *  setting, so the tier alone cannot date a row. Absent or 0 (a station that sends none), the
   *  tier's usual period stands in. */
  periodSecs?: number
  /** The offset (ms, positive = the computer runs fast) the station steers its slots by
   *  (`snap.radio.clockOffsetMs`). With the period it places an own over in the period it was sent
   *  in; absent, none is applied. */
  clockOffsetMs?: number | null
  /** The period a band or mode change caught while it was decoding (the snapshot's
   * `lateDecodes`): shown after the rows from before the change, as WSJT-X shows it, under the band and mode it was
   * heard on, and never worked from. */
  late?: LateDecodes | null
  /** Session count of IR-HARQ rescues (decodes recovered by combining). */
  harqRescues: number
  /** Work / answer a decoded station. `freq` = the decode's audio offset (Hz) so the
   * rig moves RX/TX onto it (WSJT-X double-click). */
  onCall: (call: string, grid?: string, message?: string, snr?: number, freq?: number) => void
  /** WSJT-X single-click SELECT: populate the Tx panel's DX Call/Grid from this
   * decode — no RF action, no TX. Grid is parsed from a trailing 4-char grid. */
  onSelectDecode?: (call: string, grid?: string, message?: string, snr?: number) => void
  /** Move RX onto a signal (Hz) WITHOUT starting a QSO — ctrl-double-click. */
  onSetRx?: (freqHz: number) => void
  /** The Tx panel's current DX call — its rows get the selected highlight. */
  selectedCall?: string | null
  /** The station the sequencer is ACTIVELY working (mid-QSO), or null. The hide filters
   *  (−B4, hide-blocked, hide-confirmed, wildcard call-hide) exempt this station and no
   *  other — NOT the selection, which lingers after a QSO ends and kept a just-worked B4
   *  station on screen under −B4 until the operator clicked elsewhere (1.10.1 report). */
  partnerCall?: string | null
  /** Session-only ignore set (Alt-double-click) — ignored calls render dimmed. */
  ignoredCalls?: ReadonlySet<string>
  /** Toggle a call in/out of the session ignore set (Alt-double-click). */
  onToggleIgnore?: (call: string) => void
  /** Force a fixed filter and hide the filter chips (e.g. the Rx-Frequency pane
   * is a Band Activity locked to the 'rx' filter). */
  lockedFilter?: DecodeFilter
  /** Compact variant: hide the filter/sort controls (for a small secondary
   * pane like Rx Frequency). Erase stays (per-pane); the HARQ chip stays too —
   * it's session status, not a control. */
  compact?: boolean
  /** THE PLACEMENT'S COMPACT FORM (features/widgets/formOption; not `compact` above, which is a pane with no chip
   *  row): ONE HEAD LINE. The title, the heard count and the head's own controls on one line; the chip row always
   *  behind its Filters button (the fold a short pane already has), and the search box inside that fold; rows at
   *  the Simple layout's size. No control is added or removed: each is one press on Filters away at most. */
  oneLine?: boolean
  /** THE PLACEMENT'S TEXT SIZE, a factor on the app's Text size (1 = the app's), and whether its messages are bold
   *  (features/widgets/palette `DECODE_OPTIONS`). They reach the list; the pane's head keeps its size. */
  textScale?: number
  bold?: boolean
  /** Header title (default "Band Activity"). */
  title?: string
  /** THE PANE'S OWN ✕ (panelHost.closeProps) — the SAME setPanelState the ⊞ Panels tick
   *  makes. This component renders TWO ⊞ panes (Band Activity and Rx Frequency) and the
   *  Tempo rail's unremovable copy, so the button is a prop rather than a fact about the
   *  component: omitted ⇒ no ✕, which is what the rail wants. */
  onRemove?: () => void
  /** What this hide ENDS. Neither decode pane ends anything (they are feeds), so it is
   *  unset today — the prop exists so the ✕ speaks the same way wherever it renders. */
  hideNote?: string
  /** This pane's ⊞ label, for the ✕'s accessible name — the pane's title is a heading the
   *  operator reads, and "Hide Rx Frequency" is what a screen reader must say. */
  paneTitle?: string
  /** The pane's id, where its cockpit arranges by drag: its head is then the grip it is dragged by
   *  (panes/PaneDrag). Absent: nothing here can be dragged. */
  grip?: string
  /**
   * The operator's own Maidenhead square — the origin every row's azimuth is
   * measured FROM. Optional and defaulting to empty: a host that doesn't pass it
   * (or an operator who has never set a grid) gets no azimuth column-side text at
   * all, which is the intended answer. There is no sensible default origin.
   */
  myGrid?: string
  /**
   * UDP callsign highlights (built by OperateCockpit via
   * buildHighlightMap). When a row's from-call matches an entry, the row's
   * backgroundColor/color are overridden with the logger's chosen colors.
   * Inline style wins intentionally — JTAlert colors must show above theme classes.
   */
  highlights?: Map<string, HighlightEntry>
  /**
   * Live NeedAlerts keyed by UPPERCASE callsign (App builds it from the gated
   * alert set). Drives the per-row need micro-icons + need-based row colour so the
   * operator sees WHY a station is needed without leaving the band-activity view.
   * Optional — the Tempo rail / detached panel pass none and tagging no-ops.
   */
  needAlertsByCall?: Map<string, NeedAlert[]>
  /**
   * The operator's per-type alert BAND SCOPES (Settings ▸ Spots & Alerts). They gate the
   * need icons the same way they gate the sound/toast — a grid scope of VHF+ must take the
   * GRID icon off an HF row, which is the operator's twice-reported complaint. Needed here
   * as well as on the alert set because a row's entity/grid icon comes from the DECODE's own
   * engine flags. Every host passes it; omitting it withholds nothing.
   */
  needScopes?: NeedBandScopes
  /**
   * The pane's Erase, when its host owns it (FT's two decode windows): a click is handed here and
   * the host empties this pane (WSJT-X's Erase on a decode window's right-click menu, which empties
   * that window alone) through `clearTick`, and tells the loggers when it is Band Activity. Absent,
   * the Erase wipes this pane itself. Only an operator's Erase calls it, never `clearTick` (no echo loop).
   */
  onErase?: () => void
  /** The Erase's tooltip, when its host names the window it empties. */
  eraseTitle?: string
  /**
   * Bumped by an inbound UDP Clear of this pane (snap.clearTick for Band Activity,
   * snap.rxFreqClearTick for Rx Frequency). When the value CHANGES (skipping mount),
   * the pane wipes its history — same as Erase, but does NOT invoke onErase (avoids
   * echoing back to the logger).
   */
  clearTick?: number
  /** Externally-owned rolling history. The cockpit passes one per pane role so the
   * decode window SURVIVES a Classic ↔ Roster layout switch — with the default
   * component-local history, the switch remounts this pane and the accumulated
   * decodes vanished ("no decodes" mid-session; operator report 2026-07-21). When
   * omitted (detached panels, other hosts) a private history is used as before. */
  history?: DecodeHistory
  /** Externally-owned sort, for the same reason. The cockpit passes Band Activity's, so the order
   * the operator picked survives the region remounting its panes (⊞ Arrange's first move, and the
   * dashboard rail's boxes folding in below `lg` and out again) instead of going back to Time. When
   * omitted, a private sort is used as before. */
  sort?: DecodeSort
  onSort?: (sort: DecodeSort) => void
  /** Externally-owned search box text, for the same reason as `sort`: a remount must not empty
   * the box mid-hunt. When omitted, a private one is used. Never persisted, by either owner — a
   * search left over from the last session would open the pane on a list that looks like a quiet
   * band. Only the pane that draws the box applies it (see `searchable`). */
  search?: string
  onSearch?: (search: string) => void
  /**
   * Apply the operator's country exclusion to this pane (default on).
   *
   * OperateCockpit passes `false` for the Rx Frequency panes, and the split is the point:
   * Band Activity answers "who is on the band that I want to work" — a chase list, and the
   * right place to thin countries out. Rx Frequency answers "what is happening on MY
   * operating frequency", which is situational awareness — an excluded-country station
   * sitting on top of us is exactly what we need to see to understand why we are being
   * covered up, and hiding it would make our own frequency read as clear when it is not.
   */
  hideExcludedCountries?: boolean
  /**
   * #618 — the operator's callsign, for "CQ DX from my country" (features/cqDxHome): the pane
   * resolves it to the operator's DXCC entity and offers the choice in the row menu. Only Band
   * Activity passes it, and only where the country exclusion applies; absent (Rx Frequency, the
   * compact rail), the pane neither offers the choice nor applies a stored one.
   */
  myCall?: string
}

/** Shared empty set so the ignore checks stay allocation-free per render. */
const NO_IGNORES: ReadonlySet<string> = new Set()

/** Shared empty map so the highlight lookups stay allocation-free per render. */
const NO_HIGHLIGHTS: Map<string, HighlightEntry> = new Map()

/** Shared empty map so need lookups stay allocation-free when no alerts are supplied. */
const NO_NEEDS: Map<string, NeedAlert[]> = new Map()

/** Shared empty set for a pane that does not apply the country exclusion. */
const NO_ENTITIES: ReadonlySet<string> = new Set()

/** Shared empty alert list, so a row with no needs keeps an equal prop and its memo holds. */
const NO_ALERTS: NeedAlert[] = []

/** Max need micro-icons shown per row before collapsing into a "+N" chip. */
const MAX_NEED_ICONS = 3

/**
 * Below this height (in the pane's own em) the filter row folds behind one "Filters" button in the
 * title row. The wrapped row is about three lines in a narrow rail, and with the status row it left
 * a short pane's list one decode row: FT's Roster rail at the 1024×768 floor gives Band Activity
 * about ten lines. At 15em and up, the unfolded head still leaves the list about three rows in the
 * narrowest rail, so every taller pane (Classic at 1024×768, any pane at 1920×1080) keeps its chips
 * on screen exactly as before. Measured in Chrome; em, so it follows the text size and the zoom.
 */
const FOLD_CHIPS_BELOW_EM = 22
// …22em since the 1080p pass (2026-11-01, was 15): FT8 Roster's rail at 1920×1040 gives Band Activity
// about 18em once it takes the rail's larger share, and unfolded, the chips' two to three wrapped lines
// took more of it than the share gave back (measured in Chrome: 8 rows before, 5 with the chips). Folded
// there, every chip is one click away on the Filters button, which says when one is lit. Classic's Band
// Activity at 1080p (~36em) and every taller pane keep their chips on screen.

/**
 * Band Activity / Rx Frequency pane with stock WSJT-X flow: oldest at the top,
 * each period's decodes APPENDED at the bottom under a dim UTC+band separator
 * bar, pane pinned to the bottom. Scrolling up (> ~40 px from the bottom)
 * pauses the auto-scroll so you can read back; scrolling back near the bottom
 * resumes it. New rows never yank the view while you're reading.
 *
 * Click model is stock WSJT-X: single-click SELECTS (populates DX Call/Grid,
 * no RF action), double-click WORKS the station, ctrl-double-click moves RX
 * onto the signal without transmitting, Alt-double-click toggles a session
 * ignore. On top of the stock flow: filter chips (All / CQ / CQ+73 / To me /
 * On RX / B4 / New), sort, and a per-pane Erase (WSJT-X term).
 */
export function OperateDecodes({
  decodes,
  slot,
  rxOffsetHz,
  band,
  tier,
  periodSecs,
  clockOffsetMs,
  late = null,
  harqRescues,
  onCall,
  onSelectDecode,
  onSetRx,
  selectedCall,
  partnerCall = null,
  ignoredCalls,
  onToggleIgnore,
  lockedFilter,
  compact = false,
  oneLine = false,
  textScale = 1,
  bold = false,
  // A DEFAULT PARAMETER, so the lookup happens on every render rather than at import — a
  // module-level constant would freeze whichever locale loaded this file first.
  title = t('operate.decodes.title'),
  onRemove,
  hideNote,
  paneTitle,
  grip,
  highlights = NO_HIGHLIGHTS,
  needAlertsByCall = NO_NEEDS,
  needScopes,
  onErase,
  eraseTitle,
  clearTick = 0,
  history,
  sort: keptSort,
  onSort,
  search: keptSearch,
  onSearch,
  hideExcludedCountries = true,
  myGrid = '',
  myCall,
}: Props) {
  // The Open Spotting Network's scores this window may show: none unless "Show scores" is on.
  const osn = useOsnScores()
  // #714 — who reported hearing me, by band and mode.
  const heardMe = useHeardMe()
  // Cockpit-owned history when provided (survives layout remounts); private otherwise.
  const localHistRef = useRef<DecodeHistory | null>(null)
  if (history == null && localHistRef.current == null) {
    localHistRef.current = new DecodeHistory()
  }
  const histRef = { current: history ?? (localHistRef.current as DecodeHistory) }
  const [, setTick] = useState(0)
  // What this render draws from: the effects below re-render only when the history has moved
  // past it, so a poll that changed nothing (most of them) costs no second render.
  const histVersion = histRef.current.version
  // Persisted per-surface (operateFilters.ts) so the chip survives a restart. Only the pane
  // that RENDERS chips can write one: the locked panes (Rx Frequency) show no filter bar, so
  // their filterState is dead — `filter` below takes lockedFilter — and 'rx' can never
  // overwrite the Band Activity chip the operator chose.
  const [filterState, setFilterState] = useState<DecodeFilter>(loadDecodeFilter)
  // ⚠️ A COMPACT PANE SHOWS EVERYTHING. The rule above — only a pane that renders chips may
  // WRITE one — has to apply to READING too, and it did not: the Tempo rail's compact Band
  // Activity hides the chip bar and still applied the shared persisted chip. So a "CQ" chip
  // left set over in Operate silently filtered Tempo's list, with nothing on screen to say
  // so and no control to clear it — the pane just looked like a quiet band. `lockedFilter`
  // still wins where a pane genuinely declares one (Rx Frequency).
  const filter = lockedFilter ?? (compact ? 'all' : filterState)
  const pickFilter = (f: DecodeFilter) => {
    saveDecodeFilter(f)
    setFilterState(f)
  }
  const [ownSort, setOwnSort] = useState<DecodeSort>('time')
  const sort = keptSort ?? ownSort
  const setSort = onSort ?? setOwnSort
  // The search box. Like the chips, it exists only on the pane that draws it: a compact or
  // locked pane (the Tempo rail, Rx Frequency) has no box, so it applies no search — a filter
  // with no control on screen is how a pane comes to look like a quiet band.
  const searchable = !compact && lockedFilter == null
  const [ownSearch, setOwnSearch] = useState('')
  const searchText = keptSearch ?? ownSearch
  const setSearchText = onSearch ?? setOwnSearch
  // Compiled once per render rather than per row (searchQuery's rule). Every term must match: the
  // line is many fields flattened, so a second word narrows, as in the Spots search.
  const searchTests = useMemo(
    () => (searchable ? searchTerms(searchText).map(compileTerm) : []),
    [searchable, searchText],
  )
  // #276 "Newest on top" — an option, OFF by default so the pane keeps the WSJT-X order. It is
  // a TIME-order statement, so another sort ignores it (reversing an SNR ranking would read as a
  // broken sort), and like the chips it applies only on the pane that renders the chip bar:
  // compact and locked panes (the Tempo rail, Rx Frequency) keep the stock order.
  const [newestTopState, setNewestTopState] = useState<boolean>(loadDecodeNewestTop)
  const newestTop = newestTopState && !compact && lockedFilter == null && sort === 'time'
  // The "hide B4" MODIFIER (field ask: "CQ only, but exclude B4") — ANDed with whichever
  // chip is lit, persisted like the chip itself. Inert while the B4 chip is active: that
  // chip's whole job is showing worked stations, and a modifier that blanked it would
  // read as a broken pane.
  const [hideB4, setHideB4] = useState<boolean>(loadDecodeHideB4)
  const pickHideB4 = (on: boolean) => {
    saveDecodeHideB4(on)
    setHideB4(on)
  }
  // #268: follow a −B4 flip made in the OTHER mounted pane, live. Without this the Rx
  // Frequency pane kept whatever it read at mount, and only a restart let go of it.
  useEffect(() => {
    const onChange = (e: Event) => setHideB4((e as CustomEvent<boolean>).detail === true)
    window.addEventListener(DECODE_HIDE_B4_EVENT, onChange)
    return () => window.removeEventListener(DECODE_HIDE_B4_EVENT, onChange)
  }, [])
  // #409: which worked stations −B4 hides — any band (as it always was) or this band only. Shared
  // by every mounted pane the same way −B4 itself is.
  const [hideB4Scope, setHideB4Scope] = useState<DecodeHideB4Scope>(loadDecodeHideB4Scope)
  useEffect(() => {
    const onChange = (e: Event) =>
      setHideB4Scope((e as CustomEvent<DecodeHideB4Scope>).detail === 'band' ? 'band' : 'any')
    window.addEventListener(DECODE_HIDE_B4_SCOPE_EVENT, onChange)
    return () => window.removeEventListener(DECODE_HIDE_B4_SCOPE_EVENT, onChange)
  }, [])
  // Beside the chip, as the Spots pane's Hide-worked window sits beside its chip. Idle while the
  // B4 chip is lit, exactly like −B4.
  const hideB4ScopeSelect = (
    <select
      className="od-b4-scope"
      value={hideB4Scope}
      disabled={filter === 'b4'}
      onChange={(e) => saveDecodeHideB4Scope(e.target.value === 'band' ? 'band' : 'any')}
      aria-label={t('operate.decodes.hideB4Scope.aria')}
      title={t('operate.decodes.hideB4Scope.title')}
    >
      {/* The <option> VALUES are the persisted scope; only the labels are prose. */}
      <option value="any">{t('operate.decodes.hideB4Scope.any')}</option>
      <option value="band">{t('operate.decodes.hideB4Scope.band')}</option>
    </select>
  )
  const hideB4Chip = (
    <button
      type="button"
      // #680: idle under B4, so not lit or pressed there either; the setting itself is kept and
      // comes back when B4 is left.
      className={`od-chip od-b4${hideB4 && filter !== 'b4' ? ' active' : ''}`}
      aria-pressed={hideB4 && filter !== 'b4'}
      disabled={filter === 'b4'}
      onClick={() => pickHideB4(!hideB4)}
      // The tooltip names the band scope, which the Rx Frequency pane applies with no menu of its own.
      title={
        filter === 'b4'
          ? t('operate.decodes.hideB4.title.idle')
          : hideB4Scope === 'band'
            ? t('operate.decodes.hideB4.title.band')
            : t('operate.decodes.hideB4.title')
      }
    >
      −{DECODE_TOKENS.b4}
    </button>
  )
  // "Hide blocked" — same modifier shape. Off (default): blocked calls keep their dimmed
  // look; on: gone from the pane. The auto-responder never answers them either way — that
  // guarantee is engine-side and does not depend on a display toggle.
  const [hideBlocked, setHideBlocked] = useState<boolean>(loadDecodeHideBlocked)
  const pickHideBlocked = (on: boolean) => {
    saveDecodeHideBlocked(on)
    setHideBlocked(on)
  }
  // "Hide confirmed on this band" (F4MQS): drop stations already award-confirmed here.
  // A still-new-on-band station always shows (confirmedBand is never set with newBand).
  const [hideConfirmed, setHideConfirmed] = useState<boolean>(loadDecodeHideConfirmed)
  const pickHideConfirmed = (on: boolean) => {
    saveDecodeHideConfirmed(on)
    setHideConfirmed(on)
  }

  // The operator's country exclusion — app-global (every window agrees) and RX-display
  // only. See features/countryExclude.ts for why it is not a Rust setting.
  const countries = useCountryExclude()
  const hideCalls = useHideCalls()
  // #299 — the watch list, live, for the colour an entry gives its station's row. Which rows are
  // watched is still the station's call (the `Wanted` need); this only says in what colour.
  const watchOf = useWatchMatch()
  // The frame's colour order, where it colours rows by the signals (FT's board frame); null elsewhere.
  const signalOrder = useSignalOrder()
  // Entity centroids for the azimuth beside the country. Most decodes carry no grid
  // (only CQ/grid messages do), so without this the heading would appear on a
  // minority of rows and read as a glitch rather than a feature.
  const centroids = useEntityCentroids()
  const hiddenEntities = hideExcludedCountries ? countries.hidden : NO_ENTITIES
  // #618 — "CQ DX from my country" (or my continent). Offered and applied together, so a pane never
  // filters by a choice it has no control for.
  const cqDxApplies = hideExcludedCountries && myCall !== undefined
  const cqDx = useCqDxHome()
  const homeEntity = useHomeEntity(cqDxApplies ? myCall : undefined)
  // The continent table, once the operator's entity is known: the menu names the continent, and the
  // continent scope expands through it.
  const continentTable = useContinentTable(cqDxApplies && homeEntity !== null)
  const homeContinent = (homeEntity && continentTable?.get(homeEntity)) || null
  const cqDxMode = cqDxApplies ? cqDx.mode : 'show'
  const cqDxScope = cqDx.scope
  const cqDxHome = useMemo(() => homeEntities(cqDxScope, homeEntity, continentTable), [cqDxScope, homeEntity, continentTable])
  // What the chip names: the entity, or the continent, the choice in force is about.
  const cqDxPlace = cqDxScope === 'continent' ? homeContinent && continentName(homeContinent) : homeEntity
  // What the open row's menu is told: one object per answer, so a row's memo holds.
  const cqDxMenu = useMemo(
    () => (cqDxApplies ? { entity: homeEntity, continent: homeContinent } : undefined),
    [cqDxApplies, homeEntity, homeContinent],
  )

  const ignores = ignoredCalls ?? NO_IGNORES
  // The period the separators, the time column and the search date rows by (see the `periodSecs` prop).
  const periodS = periodSecs && periodSecs > 0 ? periodSecs : undefined
  // Everything the chips and modifiers keep; the search box then narrows it (below). Memoised on
  // the history's version and every input the filters read, so a re-render that changed none of
  // them (a 4 Hz poll of an unchanged period) reuses the list instead of filtering and sorting
  // up to MAX_HISTORY rows again.
  const hist = histRef.current
  const kept = useMemo(
    () =>
      orderEntries(
        hist
          .entries()
          .filter((d) => passesFilter(d, filter, rxOffsetHz))
          // "Hide B4" ANDs with the chip (never with the B4 chip itself). Own rows and the
          // station mid-QSO stay — hiding your own echo or your current partner as "worked"
          // would be the same class of self-own the country exclude guards against. "Mid-QSO"
          // is `partnerCall` (the sequencer's live partner), NOT the selection: the selection
          // lingers after Done, and a finished QSO's partner is just a worked station.
          //
          // ⭐ AND A DECODE ADDRESSED TO ME IS NEVER HIDDEN (#268). The partner exemption above
          // expires ONE MESSAGE TOO EARLY: the RR73 that ends the QSO is the same event that
          // clears `partnerCall` and logs the contact, and `recent_decodes` is rebuilt from
          // scratch every snapshot (engine.rs `working_a_station_clears_the_icons_on_a_decode_
          // already_on_screen` — the retroactive refresh is an operator ruling and stays), so
          // `worked` flips true under a row already on screen and the next 4 Hz poll takes it
          // away. bitslave watched his partner's RR73 vanish out of the Rx Frequency pane while
          // he was reading it. A row losing its CHIPS when you work the station is what was
          // asked for; a row being REMOVED is not.
          // The rule, rather than a patch for the RR73 alone: −B4 declutters stations I could
          // work and already have. A station that has put MY callsign on the air is traffic for
          // me whatever the logbook says, so it stays — exactly like `!d.mine` beside it.
          .filter(
            (d) =>
              !(
                hideB4 &&
                filter !== 'b4' &&
                (hideB4Scope === 'band' ? d.workedBand === true : d.worked) &&
                !d.mine &&
                !d.directedToMe &&
                (partnerCall == null || d.from !== partnerCall)
              ),
          )
          // "Hide blocked" ANDs the same way; own rows and the station mid-QSO always stay.
          .filter(
            (d) =>
              !(
                hideBlocked &&
                isIgnored(ignores, d.from) &&
                !d.mine &&
                (partnerCall == null || d.from !== partnerCall)
              ),
          )
          // "Hide confirmed on this band" — own rows and the working partner always stay,
          // and so does anything addressed to me: the same rule as −B4 above, because the two
          // are one class (declutter what I no longer need to work) and must not disagree.
          // `confirmedBand` is per-ENTITY, so this chip hides EVERY station from a confirmed
          // entity — including the partner's RR73 the moment the QSO ends and the live-partner
          // exemption stops covering it. That is −B4's #268 defect reached through the other
          // chip; approved with it rather than left stranded.
          .filter(
            (d) =>
              !(
                hideConfirmed &&
                d.confirmedBand &&
                !d.mine &&
                !d.directedToMe &&
                (partnerCall == null || d.from !== partnerCall)
              ),
          )
          // Wildcard call-hide (VP8* etc.) and the row menu's narrower hides (#346: on the band the
          // row was heard on, for a while) — display-only; own rows and the QSO partner stay.
          .filter(
            (d) =>
              !(
                (isCallHidden(d.from, hideCalls.entries) ||
                  isCallHiddenScoped(d.from, d.heard?.band ?? band, hideCalls.scoped, Date.now())) &&
                !d.mine &&
                (partnerCall == null || d.from !== partnerCall)
              ),
          )
          // The country exclusion is ANDed with the chip, and it is the last word on what the
          // pane shows — so `list.length` (the "N heard" readout) counts what is on screen.
          .filter(
            (d) =>
              !isHiddenByCountry(
                {
                  entity: d.country,
                  call: d.from,
                  // The Tx panel's DX call: never hide the station we are working, mid-exchange.
                  qsoPartner: selectedCall,
                  addressedToMe: d.directedToMe || Boolean(d.mine),
                  // NEEDED OUTRANKS EXCLUDED, on the engine's own flags — a new entity or a new
                  // band slot still surfaces from a country the operator has switched off,
                  // unless they ticked "hide them even when they're new" (#680).
                  needed: Boolean(d.newDxcc || d.newBand),
                },
                hiddenEntities,
                countries.hideNeeded,
              ),
          )
          // #618 — hide, or keep only, CQ DX from my own entity or continent. Display only; my own
          // rows, a message to me and the station mid-QSO always stay.
          .filter((d) => !isHiddenByCqDxHome(d, cqDxMode, cqDxHome, [partnerCall, selectedCall])),
        sort,
      ),
    // `histVersion` stands for `hist.entries()`: equal versions mean equal entries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      hist, histVersion, filter, rxOffsetHz, hideB4, hideB4Scope, hideBlocked, ignores,
      partnerCall, hideConfirmed, hideCalls.entries, hideCalls.scoped, band, hiddenEntities, selectedCall, sort,
      cqDxMode, cqDxHome, countries.hideNeeded,
    ],
  )
  // The search ANDs with all of the above and is applied last, so `kept` is exactly what the box
  // is narrowing — the "N of M" count's M. Display only: a matching row is the same entry, so
  // every click, double-click and key on it does what it does unfiltered.
  const list = useMemo(
    () =>
      searchTests.length > 0
        ? kept.filter((d) => {
            const line = decodeLineText(d, tier, periodS).toUpperCase()
            return searchTests.every((test) => test(line))
          })
        : kept,
    [kept, searchTests, tier, periodS],
  )
  // What the pane DRAWS: the newest MAX_ROWS of what the filter kept. The store behind it is
  // ten times deeper (see decodeHistory's MAX_HISTORY) so a filtered pane can be scrolled back
  // through hours of its own frequency, but the row count that is actually painted — the cost
  // the 4 Hz ticker pays on a machine without GPU compositing — is exactly what it always was.
  // Everything below counts `shown`, not `list`: the "N heard" readout means what is on screen,
  // and the roving-keyboard index must address the rows that exist.
  const shown = useMemo(() => renderWindow(list), [list])
  // A new array only when the history changes one, which bumps its version (a re-render follows).
  const gaps = hist.gaps()
  // The order rows are DRAWN in. Everything that addresses a row by position (the roving index,
  // the period separators) reads `drawn`; counts read `shown`, which is the same set.
  const drawn = useMemo(() => (newestTop ? [...shown].reverse() : shown), [shown, newestTop])

  // Bottom-pinned auto-scroll (WSJT-X flow) — the shared discipline, extracted
  // to usePinnedScroll. `pinned` drives the "▲ reviewing" hint.
  // Newest on top (#276) pins the TOP instead, holding the row being read while new periods
  // arrive above it (each row carries `data-pin-key` for that). `drawn` is the content signal:
  // the pin (and the layout it reads) runs when the drawn rows change, not on every render; a
  // keep-alive host shown again re-pins through the hook's resize watch.
  // EMPTY, THERE IS NOTHING TO FOLLOW: the list holds only its "No decodes yet" block, and in a list
  // shorter than the block a pin to the bottom scrolled the heading out of view. It stands at its top
  // until the first row, and reading down the block is not "reviewing" (the scroller's `onScroll`).
  // A new text size is new content too: every row's height changes, and a list that follows goes on following.
  const ownText = textScale !== 1
  const content = useMemo(() => ({ drawn, textScale }), [drawn, textScale])
  const { ref: scrollRef, pinned, onScroll, repin } = usePinnedScroll<HTMLDivElement>(
    newestTop || shown.length === 0 ? 'top' : 'bottom',
    content,
  )
  // A list that shrinks clamps its offset, and that scroll event is what re-pins a reader. Empty, the
  // scroller takes no scroll events (above), so "reviewing" ends here instead; otherwise a filter or an
  // RX offset that hid every row would leave the first row after it unfollowed, with no scrollbar to end it.
  const listEmpty = shown.length === 0
  useEffect(() => {
    if (listEmpty) repin()
  }, [listEmpty, repin])

  // A new search follows the newest matches: the list may shrink below the pane's height, where
  // no scroll event could ever arrive to end a "reviewing" the operator left behind.
  const pickSearch = (q: string) => {
    setSearchText(q)
    repin()
  }
  const pickNewestTop = (on: boolean) => {
    saveDecodeNewestTop(on)
    setNewestTopState(on)
    // Follow the newest rows at their new edge rather than stranding the view mid-list.
    repin()
  }

  // A band/tier change marks (or, by the operator's setting, wipes) the pane's rows BEFORE this
  // poll's decodes are ingested (effect order = declaration order).
  useEffect(() => {
    if (histRef.current.setScope(band, tier, eraseDecodesAfterBandChange())) {
      repin()
      setTick((t) => t + 1)
    }
  }, [band, tier, repin])

  // Ingest this poll's decode list into the rolling history.
  useEffect(() => {
    // The period caught decoding at the change is older than anything live, so it goes first.
    if (late) histRef.current.ingestLate(late)
    // The slot clock dates an own over by its own transmit time, never by `slot`, which is the last
    // DECODED period (see DecodeHistory.ingest).
    const clock = { periodMs: (periodS ?? TIER_PERIOD_SECS[tier]) * 1000, offsetMs: clockOffsetMs ?? 0 }
    histRef.current.ingest(decodes, slot, Date.now(), clock)
    // #452: periods this pane missed (closed, or its window not painted) are filled in from the
    // station's decode history, which only READS: the alerts, sounds and the sequencer all run off
    // the live feed, which a refill never touches. A refused or failed read leaves the pane as it
    // was. Answered after a wipe, the history drops it itself (its epoch).
    const owner = histRef.current
    const ask = owner.takeRefill()
    if (ask) {
      const atOf = (s: number) => periodStartMs(s, tier, periodS)
      Promise.resolve()
        .then(() => getDecodeRefill(ask.from, ask.to))
        .then((refill) => {
          if (owner.applyRefill(ask, refill, atOf)) setTick((t) => t + 1)
        })
        .catch(() => {})
    }
    // Re-render only if the history moved past what this render drew. Not "did MY ingest change
    // it": a history the cockpit shares may already have been moved by another pane.
    if (histRef.current.version !== histVersion) setTick((t) => t + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the poll's own inputs; histVersion is read, not a trigger
  }, [decodes, slot, late, band, tier])

  // Inbound UDP Clear: when clearTick changes (skip mount), wipe without
  // calling onErase (no echo loop back to the logger).
  const clearTickSeen = useRef(clearTick)
  useEffect(() => {
    if (clearTick !== clearTickSeen.current) {
      clearTickSeen.current = clearTick
      histRef.current.erase()
      repin()
      setTick((t) => t + 1)
    }
  }, [clearTick, repin])

  // The fold (FOLD_CHIPS_BELOW_EM). The pane's height comes from its host (a rail share, a grid
  // cell, a floor), never from its head, so folding cannot feed back into the measurement. A 0 px
  // reading is a keep-alive host hiding the pane: it keeps the state it had.
  const paneRef = useRef<HTMLElement>(null)
  const [chipsFolded, setChipsFolded] = useState(false)
  const [chipsOpen, setChipsOpen] = useState(false)
  const chipsId = useId()
  useEffect(() => {
    const el = paneRef.current
    if (!el || compact || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const h = el.clientHeight
      if (h === 0) return
      const em = parseFloat(getComputedStyle(el).fontSize) || 16
      setChipsFolded(h < FOLD_CHIPS_BELOW_EM * em)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [compact])
  // What the folded button counts: the chips that hide rows and show it only by being lit. The
  // hidden-country chip and the search count already say so in the status row.
  const litFilters =
    (filter !== 'all' ? 1 : 0) +
    (hideBlocked ? 1 : 0) +
    (hideConfirmed ? 1 : 0) +
    (hideB4 && filter !== 'b4' ? 1 : 0) +
    (hideCalls.entries.length > 0 || hideCalls.scoped.length > 0 ? 1 : 0)
  // In the placement's compact form the chip row is always behind Filters, whatever the pane's height.
  const folded = chipsFolded || oneLine
  const showChips = !folded || chipsOpen

  // Wipe this pane (WSJT-X "Erase") and re-pin to the bottom, or hand the Erase to its host, which
  // wipes this pane through `clearTick`.
  const erase = () => {
    if (onErase) return onErase()
    histRef.current.erase()
    repin()
    setTick((t) => t + 1)
  }

  const selectedUp = selectedCall?.trim().toUpperCase() || null

  // A double-click acts on the row its FIRST click landed on (useFirstClick), by entry id since one
  // call can have many rows: a period's decodes landing between the two clicks moves the rows (the
  // feed follows its newest line), and the second click would otherwise act on what slid under it.
  // Only which row acts is decided here; the scrolling is usePinnedScroll's, untouched.
  const firstClick = useFirstClick((id) => drawn.find((x) => x.id === id))

  // WSJT-X double-click dispatch: Alt = toggle session ignore; Ctrl = populate
  // DX fields + move RX onto the signal (no QSO start, no TX arm); plain = work.
  const handleDouble = (e: React.MouseEvent, under: DecodeEntry) => {
    const d = firstClick.double(under.id)
    if (!d) return
    // A row heard before a band or mode change is display only: answering it here would start a
    // QSO on the band or mode it was not heard on.
    if (!d.from || d.heard) return
    if (e.altKey) {
      onToggleIgnore?.(d.from)
      return
    }
    if (e.ctrlKey || e.metaKey) {
      onSelectDecode?.(d.from, gridFromMessage(d.message), d.message, d.snr)
      onSetRx?.(d.freqHz)
      return
    }
    onCall(d.from, undefined, d.message, d.snr, d.freqHz)
  }

  // Keyboard: arrow through rows, Enter selects, Shift+Enter works the station,
  // Alt+Enter toggles ignore — the pointerless equivalent of click/double-click.
  const roving = useRovingList(drawn.length, (i, mods) => {
    const d = drawn[i]
    if (!d?.from || d.heard) return
    if (mods.alt) onToggleIgnore?.(d.from)
    else if (mods.shift) onCall(d.from, undefined, d.message, d.snr, d.freqHz)
    else onSelectDecode?.(d.from, gridFromMessage(d.message), d.message, d.snr)
  })

  // #346 — the row whose menu is open (by its entry id: one call can have many rows), and where the
  // keyboard goes back to when it closes (`useMenuFocusReturn`).
  const [menu, setMenu] = useState<{ id: string } | null>(null)
  const menuFocus = useMenuFocusReturn('.decode-row')
  const closeMenu = () => {
    menuFocus.returnFocus()
    setMenu(null)
  }

  // The row handlers read the LATEST render's values through `live`, so `rowActions` can be one
  // object for the pane's lifetime and leave the memoised rows' props alone.
  const live = useRef({ roving, handleDouble, onSelectDecode, closeMenu, menuFocus, firstClick })
  live.current = { roving, handleDouble, onSelectDecode, closeMenu, menuFocus, firstClick }
  const rowActions = useMemo<RowActions>(
    () => ({
      click: (index, d, detail) => {
        if (!live.current.firstClick.click(d.id, detail)) return
        live.current.roving.setActive(index)
        if (d.from && !d.heard)
          live.current.onSelectDecode?.(d.from, gridFromMessage(d.message), d.message, d.snr)
      },
      double: (e, d) => live.current.handleDouble(e, d),
      // A right-click, or the Menu key / Shift+F10 on the focused row. A row with no caller (a
      // free-text line) has nothing to act on.
      menu: (e, d) => {
        if ('key' in e && !isMenuKey(e)) return
        if (!d.from) return
        e.preventDefault()
        live.current.menuFocus.remember(e.currentTarget as HTMLElement)
        setMenu({ id: d.id })
      },
      closeMenu: () => live.current.closeMenu(),
      focus: (index) => live.current.roving.rowProps(index).onFocus(),
      setEl: (index, el) => live.current.roving.rowProps(index).ref(el),
    }),
    [],
  )
  // Read, not subscribed: the rows take it as a prop so a language switch redraws them.
  const locale = getLocale()

  const eraseBtn = (
    <button
      type="button"
      className="od-chip od-clear"
      onClick={erase}
      title={eraseTitle ?? t('operate.decodes.erase.title')}
    >
      {t('operate.decodes.erase.label')}
    </button>
  )

  // The search box and the status words, each drawn once: in the placement's compact form the box stands in the
  // Filters fold and the words in the title's line; otherwise the box is in the title's line and the words under it.
  const searchBox = (
    <span className="od-search">
      <input
        type="search"
        value={searchText}
        placeholder={t('operate.decodes.search.placeholder')}
        onChange={(e) => pickSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') pickSearch('')
        }}
        aria-label={t('operate.decodes.search.aria')}
        title={t('operate.decodes.search.title')}
      />
      {searchText && (
        <button
          type="button"
          className="od-search-clear"
          onClick={() => pickSearch('')}
          aria-label={t('operate.decodes.search.clear')}
          title={t('operate.decodes.search.clear')}
        >
          ✕
        </button>
      )}
    </span>
  )
  const statusBits = (
    <>
      <span className={`od-paused${!pinned ? ' on' : ''}`} aria-live="polite">
        {pinned
          ? t('operate.decodes.heard', { count: shown.length })
          : t('operate.decodes.reviewing')}
      </span>
      {/* While the box holds a search, say so with what it leaves, so a filtered list never
          reads as a quiet band — in "reviewing" too, which replaces the heard count. It counts
          `list` of `kept`, not the drawn rows: the search reaches the whole history, so a count
          capped at MAX_ROWS would read "300 of 300" while hiding hundreds of lines. */}
      {searchTests.length > 0 && (
        <span
          className="od-search-count"
          data-testid="od-search-count"
          title={t('operate.decodes.search.count.title')}
        >
          {t('operate.decodes.search.count', { shown: list.length, total: kept.length })}
        </span>
      )}
      {/* Beside the count, so a pane that is hiding rows always says so — including the
          compact panes, which render no chip bar to notice the picker in. */}
      {hideExcludedCountries && (
        <CountryHiddenChip
          count={countries.keys.size + countries.entities.size}
          continents={countries.continents.size}
          onClear={countries.clear}
          testId="od-hidden"
        />
      )}
      {/* #618 — the CQ DX choice says it is on, beside the country chip and in its shape, with the
          one-click way back. Only while it can act: with no entity (or continent) known, nothing is
          hidden. */}
      {cqDxMode !== 'show' && cqDxHome && cqDxPlace && (
        <span className="country-hidden-chip" data-testid="od-cqdx-home">
          {cqDxMode === 'hide'
            ? t('operate.decodes.cqDxHome.hidden', { country: cqDxPlace })
            : t('operate.decodes.cqDxHome.only', { country: cqDxPlace })}
          <button
            type="button"
            className="country-hidden-clear"
            aria-label={t('operate.decodes.cqDxHome.clear.aria')}
            title={t('operate.decodes.cqDxHome.clear.title')}
            onClick={() => cqDx.set('show')}
          >
            {t('hideCountries.clear.label')}
          </button>
        </span>
      )}
      {harqRescues > 0 && (
        <span
          className="harq-chip"
          title={t('operate.decodes.harq.title', { count: harqRescues })}
        >
          {DECODE_TOKENS.harq} ×{harqRescues}
        </span>
      )}
    </>
  )

  return (
    <section ref={paneRef} className={`operate-decodes${compact ? ' compact' : ''}`} data-form={oneLine ? 'compact' : undefined} data-own-text={ownText ? '' : undefined} data-bold={bold ? '' : undefined}>
      <div className="od-head" data-pane-grip={grip}>
        {/* Title + ✕ on one line, so the close button sits at the pane's top-right in BOTH
            head layouts — the full head is a flex COLUMN (title over the filter row) and a
            bare button appended to it would take a row of its own. */}
        <div className="od-titlerow">
          <h2>{title}</h2>
          {/* In the title row, not a row of its own: the box costs the feed no height. The pane
              drags by its head, and an input is never a grip (panes/PaneDrag). Esc here empties
              the box; it is ALSO the stop, heard first in the capture phase (useEscStop), as on
              every operating screen — nothing on this pane prevents or stops the key. */}
          {searchable && !oneLine && searchBox}
          {oneLine && <span className="od-status od-status-inline">{statusBits}</span>}
          {/* An .od-chip, lit while a folded chip is, so a folded row never hides that the list
              is filtered. Before the ✕, whose auto margin keeps it at the corner. */}
          {!compact && folded && (
            <button
              type="button"
              className={`od-chip od-fold${litFilters > 0 ? ' active' : ''}`}
              aria-expanded={chipsOpen}
              aria-controls={chipsId}
              onClick={() => setChipsOpen((o) => !o)}
              title={t('operate.decodes.fold.title')}
            >
              {litFilters > 0
                ? t('operate.decodes.fold.labelLit', { count: litFilters })
                : t('operate.decodes.fold.label')}
            </button>
          )}
          <PaneCloseButton title={paneTitle ?? title} onRemove={onRemove} hideNote={hideNote} />
        </div>
        {compact ? (
          // #268: a pane that LOCKS its filter (Rx Frequency) still applies −B4, so it carries
          // its own chip — a filter with no control on screen is what hid a worked station's
          // RR73 there. The Tempo rail's compact Band Activity (no lock) stays chip-less.
          lockedFilter ? (
            <div className="od-controls">
              {hideB4Chip}
              {eraseBtn}
            </div>
          ) : (
            eraseBtn
          )
        ) : showChips && (
          <div className="od-controls" id={chipsId}>
            {searchable && oneLine && searchBox}
            <div className="od-filters" role="group" aria-label={t('operate.decodes.filters.aria')}>
              {DECODE_FILTERS.map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`od-chip${filter === f ? ' active' : ''}`}
                  aria-pressed={filter === f}
                  onClick={() => pickFilter(f)}
                  title={FILTER_TITLE[f]}
                >
                  {FILTER_LABEL[f]}
                </button>
              ))}
            </div>
            {/* Outside the chip group on purpose: those chips are one-of-N (aria-pressed),
                this is an independent set that ANDs with whichever one is lit. */}
            <button
              type="button"
              className={`od-chip od-blocked${hideBlocked ? ' active' : ''}`}
              aria-pressed={hideBlocked}
              onClick={() => pickHideBlocked(!hideBlocked)}
              title={t('operate.decodes.hideBlocked.title')}
            >
              {t('operate.decodes.hideBlocked.label')}
            </button>
            <button
              type="button"
              className={`od-chip od-conf${hideConfirmed ? ' active' : ''}`}
              aria-pressed={hideConfirmed}
              onClick={() => pickHideConfirmed(!hideConfirmed)}
              title={t('operate.decodes.hideConfirmed.title')}
            >
              {t('operate.decodes.hideConfirmed.label')}
            </button>
            {hideB4Chip}
            {hideB4ScopeSelect}
            <button
              type="button"
              className={`od-chip od-newest${newestTop ? ' active' : ''}`}
              aria-pressed={newestTopState}
              disabled={sort !== 'time'}
              onClick={() => pickNewestTop(!newestTopState)}
              title={
                sort !== 'time'
                  ? t('operate.decodes.newestTop.title.idle')
                  : t('operate.decodes.newestTop.title')
              }
            >
              {t('operate.decodes.newestTop.label')}
            </button>
            <CountryExcludePicker keys={countries.keys} onToggle={countries.toggle} paused={countries.paused} onPauseChange={countries.setPaused} entities={countries.entities} onToggleEntity={countries.toggleEntity} continents={countries.continents} onToggleContinent={countries.toggleContinent} hideNeeded={countries.hideNeeded} onHideNeededChange={countries.setHideNeeded} spotsToo={countries.spotsToo} onSpotsTooChange={countries.setSpotsToo} />
            <HideCallsPicker />
            <label className="od-sort">
              <span className="od-sort-label">{t('operate.decodes.sort.label')}</span>
              {/* The <option> VALUES are stored tokens; only the labels are words, and two
                  of the four are column tokens themselves. */}
              <select value={sort} onChange={(e) => setSort(e.target.value as DecodeSort)}>
                <option value="time">{t('operate.decodes.sort.time')}</option>
                <option value="snr">{DECODE_TOKENS.snr}</option>
                <option value="freq">{t('operate.decodes.sort.freq')}</option>
                <option value="dt">{DECODE_TOKENS.dt}</option>
              </select>
            </label>
            {eraseBtn}
          </div>
        )}
      </div>

      {!oneLine && <div className="od-status">{statusBits}</div>}

      <div
        className="od-scroll"
        // Focusable from code only: where the keyboard lands when a row's menu hid the last row.
        tabIndex={-1}
        role="listbox"
        aria-label={t('operate.decodes.list.aria')}
        ref={scrollRef}
        style={ownText ? ({ '--box-text-scale': textScale } as CSSProperties) : undefined}
        onScroll={shown.length > 0 ? onScroll : undefined}
        onKeyDown={roving.containerProps.onKeyDown}
        {...firstClick.containerProps}
      >
        {shown.length === 0 &&
          // TWO different empty states, and conflating them cost a field report its
          // diagnosis: with the "To me" chip lit on a busy band this pane said
          // "No decodes yet — waiting for the next slot" while its history held
          // hundreds of rows the FILTER was hiding — which read as "decoder dead" and
          // blinded the one pane that could have answered whether decodes were
          // arriving. Say which it is.
          (histRef.current.entries().length === 0 ? (
            <StateBlock
              kind="empty"
              title={t('operate.decodes.empty.title')}
              detail={t('operate.decodes.empty.detail')}
            />
          ) : kept.length > 0 ? (
            // A third: the chips keep rows and the SEARCH hides them all.
            <StateBlock
              kind="empty"
              title={t('operate.decodes.emptyFiltered.title', { filter: searchText.trim() })}
              detail={t('operate.decodes.emptySearch.detail', { count: kept.length })}
            />
          ) : (
            <StateBlock
              kind="empty"
              title={t('operate.decodes.emptyFiltered.title', {
                filter: FILTER_LABEL[filter] ?? filter,
              })}
              detail={t('operate.decodes.emptyFiltered.detail', {
                count: histRef.current.entries().length,
              })}
            />
          ))}
        {drawn.map((d, i) => {
          // The row itself is the memoised DecodeRowView: it re-renders when what it draws
          // changes, not on every poll. Everything it draws arrives as a prop.
          const up = d.from ? d.from.toUpperCase() : null
          const selectedRow = !!up && !!selectedUp && up === selectedUp
          // #452: periods this pane missed and could no longer fill in, between this row and
          // the one drawn before it (time-sorted view only, like the separators).
          const missed = sort === 'time' && i > 0 ? missedBetween(gaps, drawn[i - 1].slot, d.slot) : 0
          // Who heard me goes by the band and mode the row was heard on too. My own line is no station's report.
          const heardMeSays = d.mine ? null : heardMeWords(heardMe, d.from, d.heard?.band ?? band, d.heard?.tier ?? d.tier)
          return (
            <Fragment key={d.id}>
              {missed > 0 && (
                <div
                  className="od-period-sep od-gap"
                  role="separator"
                  title={t('operate.decodes.gap.title')}
                >
                  <span>{t('operate.decodes.gap', { n: missed })}</span>
                </div>
              )}
              {/* WSJT-X period separator: a dim bar with the period's UTC start +
                  band, whenever the T/R period changes (time-sorted view only).
                  A decode ingested at boundary slot s carries AUDIO from slot s-1 —
                  the separator stamps the RX period the signals were ON AIR in
                  (WSJT-X labels the audio period, not the decode moment). */}
              {/* ⚠️ `drawn[i - 1]`, NEVER `list[i - 1]` — `i` indexes `drawn` (`shown` in drawing
                  order; reversed under Newest on top, where each separator heads the older period
                  below it), and `shown` is the newest MAX_ROWS of `list`, so once history passes
                  300 rows the two
                  indices point at completely different decodes. Comparing against `list`
                  matched each row's slot to one from the START of the buffer, minutes older,
                  which differs nearly every time: a separator between EVERY decode instead of
                  one per period. Reported twice (2026-08-21/22), both saying it begins "after
                  some time" — that is the buffer reaching MAX_ROWS, not elapsed time. */}
              {sort === 'time' && i > 0 && !d.heard && (d.slot !== drawn[i - 1].slot || drawn[i - 1].heard) && (
                <div
                  className="od-period-sep"
                  role="separator"
                  aria-label={t('operate.decodes.period.aria', {
                    time: fmtUtc(periodStartMs(d.slot - 1, tier, periodS)),
                  })}
                >
                  <span className="od-sep-utc">{fmtUtc(periodStartMs(d.slot - 1, tier, periodS))}</span>
                  <span className="od-sep-band">{band}</span>
                </div>
              )}
              {/* A period heard before a band or mode change heads its rows with what it was
                  received on, the first row of a freshly wiped pane included: WSJT-X's separator
                  names the band it was heard on (`m_currentBandPeriod`). */}
              {sort === 'time' && d.heard && (i === 0 || d.slot !== drawn[i - 1].slot || !drawn[i - 1].heard) && (
                <div
                  className="od-period-sep"
                  role="separator"
                  aria-label={t('operate.decodes.period.heard.aria', {
                    time: fmtUtc(d.heard.periodStartMs),
                    band: d.heard.band,
                    mode: d.heard.tier,
                  })}
                >
                  <span className="od-sep-utc">{fmtUtc(d.heard.periodStartMs)}</span>
                  <span className="od-sep-band">
                    {/* A row the pane kept across the change has no dial: the pane never knew it. */}
                    {d.heard.dialMhz != null
                      ? t('operate.decodes.period.heard', {
                          band: d.heard.band,
                          mode: d.heard.tier,
                          dial: d.heard.dialMhz.toFixed(3),
                        })
                      : `${d.heard.band} · ${d.heard.tier}`}
                  </span>
                </div>
              )}
              <DecodeRowView
                d={d}
                index={i}
                tabIndex={roving.rowProps(i).tabIndex}
                selected={selectedRow}
                ignored={isIgnored(ignores, d.from)}
                // JTAlert highlight lookup: match the from-call case-insensitively.
                hl={up ? highlights.get(up) : undefined}
                alerts={up ? (needAlertsByCall.get(up) ?? NO_ALERTS) : NO_ALERTS}
                band={band}
                tier={tier}
                periodS={periodS}
                needScopes={needScopes}
                myGrid={myGrid}
                centroids={centroids}
                locale={locale}
                ownText={ownText}
                actions={rowActions}
                watchColor={watchOf({ call: d.from, entity: d.country, grid: d.grid })?.color}
                menuOpen={menu?.id === d.id}
                cqDxHome={menu?.id === d.id ? cqDxMenu : undefined}
                signalOrder={signalOrder}
                // A late period's row is scored on the band and mode it was heard on, never the new ones.
                osnScore={scoreFor(osn, d.from, d.heard?.band ?? band, d.heard?.tier ?? d.tier)}
                heardMe={heardMeSays?.title}
                heardMeAria={heardMeSays?.aria}
              />
            </Fragment>
          )
        })}
      </div>
      <OsnCredit book={osn} />
    </section>
  )
}

/** The parent's row handlers, through one stable object (see `rowActions`), so a memoised row
 *  never re-renders just because a handler closure was rebuilt. */
interface RowActions {
  /** `detail` is the click's count: a later click of a double-click begun on another row is ignored. */
  click: (index: number, d: DecodeEntry, detail: number) => void
  double: (e: React.MouseEvent, d: DecodeEntry) => void
  menu: (e: React.MouseEvent | React.KeyboardEvent, d: DecodeEntry) => void
  closeMenu: () => void
  focus: (index: number) => void
  setEl: (index: number, el: HTMLElement | null) => void
}

interface DecodeRowViewProps {
  d: DecodeEntry
  /** The row's position in drawing order (the roving index). */
  index: number
  tabIndex: number
  selected: boolean
  ignored: boolean
  /** The UDP highlight for this row's call, if any. */
  hl: HighlightEntry | undefined
  /** This row's live NeedAlerts (a shared empty list when none). */
  alerts: NeedAlert[]
  band: string
  tier: Tier
  periodS: number | undefined
  needScopes: NeedBandScopes | undefined
  myGrid: string
  centroids: ReadonlyMap<string, LatLon> | null
  /** The list has a text size of its own: the message is its own element, so that it can wrap (styles.css). */
  ownText: boolean
  /** Not read: a locale switch must redraw rows whose data did not change. */
  locale: string
  actions: RowActions
  /** The highlight list's colour order where the frame colours rows by the signals (features/signalOrder): the row
   *  is marked with the meaning that colours it. Null elsewhere: no mark, the row's own look. */
  signalOrder: readonly SignalId[] | null
  /** #299 — the colour the operator gave the watch entry naming this station, if any: its watch
   *  mark (row tint and WATCH chip) paints in it instead of the lime. A string, so the memo holds. */
  watchColor?: WatchColor
  /** #346 — this row's menu is open: the row draws its anchor. */
  menuOpen?: boolean
  /** #618 — what the open menu offers for "CQ DX from my country" (CallRowMenu `cqDxHome`); set
   *  only on the row whose menu is open. */
  cqDxHome?: { entity: string | null; continent: string | null }
  /** The Open Spotting Network score shown for this station on this row's band, or null: no score
   *  and a hidden one alike (features/osnScores.ts). A number, so the memo holds. */
  osnScore?: number | null
  /** #714 — what the "heard me" mark says, or null: this station reported hearing me on this row's
   *  band and mode (features/heardMe.ts); and what the row read aloud adds for it. Strings, so the
   *  memo holds. */
  heardMe?: string | null
  heardMeAria?: string
}

/**
 * One decode line. MEMOISED: the pane re-renders on every snapshot poll, and up to MAX_ROWS rows
 * rebuilt each time was most of its cost. A row keeps its entry object across polls that change
 * nothing about it (DecodeHistory.ingest), so a shallow prop compare is exact.
 */
const DecodeRowView = memo(function DecodeRowView({
  d,
  index,
  tabIndex,
  selected,
  ignored,
  hl: hlEntry,
  alerts,
  band,
  tier,
  periodS,
  needScopes,
  myGrid,
  centroids,
  ownText,
  actions,
  watchColor,
  menuOpen,
  cqDxHome,
  signalOrder,
  osnScore = null,
  heardMe = null,
  heardMeAria = '',
}: DecodeRowViewProps) {
  const hlStyle = hlEntry
    ? {
        backgroundColor: hlEntry.bg ?? undefined,
        color: hlEntry.fg ?? undefined,
      }
    : undefined
  // #299 — re-points --need-watch on this row only; it repaints nothing unless the row carries a
  // watch mark. Alongside the UDP highlight, which still wins the row's own colours.
  const watchStyle = watchColorStyle(watchColor)
  const rowStyle = hlStyle || watchStyle ? { ...watchStyle, ...hlStyle } : undefined
  // Tooltip suffix for highlighted rows so the operator knows why the color appeared.
  // An appended CLAUSE carrying its own separator, interpolated whole.
  const hlTip = hlEntry ? t('operate.decodes.row.highlighted') : ''
  // Need context for this row (why is this station worth working) — icons + colour. The
  // surface's mode is the tier, the mode every row here is decoded in: a "new mode" need
  // is for one mode, so an FT4 need never marks a row on the FT8 feed.
  const needs = resolveDecodeNeeds(d, band, alerts, tier, needScopes)
  const signal = signalOrder ? leadSignal(decodeSignals(d, needs.cats), signalOrder) : null
  // Beam heading for this row: the decode's own grid when it sent one, else
  // the centre of its entity (marked `~`), else nothing at all.
  const az = azimuthTo(myGrid, d.grid, d.country, centroids)
  const azText = azimuthLabel(az)
  return (
      <div
        className={`decode-row ${rowClass(d, needs.rowNeed)}${selected ? ' selected' : ''}${ignored ? ' ignored' : ''}${d.refilled ? ' refilled' : ''}${d.heard ? ' heard' : ''}`}
        role="option"
        data-pin-key={d.id}
        data-signal={signal ?? undefined}
        {...firstClickRow(d.id)}
        aria-selected={selected}
        aria-label={
          d.from
            ? t('operate.decodes.row.aria', {
                call: d.from,
                snr: fmtSnr(d.snr),
                hz: Math.round(d.freqHz),
                message: d.message,
                // Two optional clauses, each interpolated WHOLE with its own
                // separator — never a sentence glued from fragments.
                country: d.country
                  ? t('operate.decodes.row.aria.country', { country: d.country })
                  : '',
                azimuth: az
                  ? az.approx
                    ? t('operate.decodes.row.aria.azimuth.approx', { deg: az.deg })
                    : t('operate.decodes.row.aria.azimuth', { deg: az.deg })
                  : '',
                heardMe: heardMeAria,
              })
            : d.message
        }
        tabIndex={tabIndex}
        ref={(el) => actions.setEl(index, el)}
        onFocus={() => actions.focus(index)}
        style={rowStyle}
        aria-haspopup={d.from ? 'menu' : undefined}
        onClick={(e) => actions.click(index, d, e.detail)}
        onDoubleClick={(e) => actions.double(e, d)}
        onContextMenu={(e) => actions.menu(e, d)}
        onKeyDown={(e) => actions.menu(e, d)}
        title={
          d.heard
            ? t('operate.decodes.row.heard.title', { band: d.heard.band, mode: d.heard.tier })
            : ignored
            ? t('operate.row.ignored.title')
            : d.from
              ? t('operate.decodes.row.title', { call: d.from, highlight: hlTip })
              : undefined
        }
      >
        <span
          className={`decode-tier ${d.tier.toLowerCase()}`}
          title={t('operate.decodes.tier.title', { tier: d.tier })}
        >
          {d.tier}
        </span>
        {/* The period it was heard in, as WSJT-X and ALL.TXT stamp it; when it reached
            this list goes in the tooltip. */}
        <span
          className="decode-utc"
          title={
            d.mine
              ? t('operate.decodes.utc.title')
              : d.refilled
                ? t('operate.decodes.utc.refilled.title')
                : t('operate.decodes.utc.period.title', { time: fmtUtc(d.at) })
          }
        >
          {fmtUtc(rowTimeMs(d, tier, periodS))}
        </span>
        <span className={`decode-snr ${snrClass(d.snr)}`}>{fmtSnr(d.snr)}</span>
        {/* On MSK144 dt is the ping's TIME WITHIN THE PERIOD (WSJT-X renames this
            column "T"), so it is legitimately 0..period and the FT8 clock-skew
            colouring would paint every healthy ping red. */}
        <span
          className={`decode-dt ${d.tier === 'MSK144' ? 'ok' : dtClass(d.dtSec)}`}
          title={
            d.tier === 'MSK144'
              ? t('operate.decodes.dt.title.msk144')
              : t('operate.decodes.dt.title')
          }
        >
          {fmtDt(d.dtSec)}
        </span>
        <span className="decode-freq">
          {/* Here and not in the message cell, where on a narrow pane it took its width from the country
              name and the marks after it. */}
          <HeardMeMark words={heardMe} />
          <span className="decode-hz">{Math.round(d.freqHz)}</span>
        </span>
        <span className="decode-msg" title={d.country ? `${d.message} · ${d.country}` : d.message}>
          {menuOpen && d.from && (
            <CallRowMenu call={d.from} band={d.heard?.band ?? band} country={d.country} cqDxHome={cqDxHome} onClose={actions.closeMenu} />
          )}
          {/* A kept row's message is its own element, so it can recede while the row's band · mode
              tag stands at full strength (an opacity on the row would dim the tag with it). */}
          {d.heard || ownText ? <span className="decode-msg-text">{d.message}</span> : d.message}
          {/* WSJT-X AP / low-confidence markers: dim trailing annotations.
              Both can appear on the same decode (AP-assisted but uncertain). */}
          {(d.lowConf || d.ap || d.unchecked) && (
            <span className="decode-confidence-markers">
              {d.unchecked && (
                <span
                  className="decode-marker decode-marker-unchecked"
                  title={t('operate.decodes.marker.unchecked.title')}
                >
                  ^
                </span>
              )}
              {d.lowConf && (
                <span
                  className="decode-marker decode-marker-lc"
                  title={t('operate.decodes.marker.lowConf.title')}
                >
                  ?
                </span>
              )}
              {d.ap && (
                <span
                  className="decode-marker decode-marker-ap"
                  title={t('operate.decodes.marker.ap.title')}
                >
                  a
                </span>
              )}
            </span>
          )}
          {/* A row heard before a band or mode change names its band and mode on the row too: a
              sort other than Time draws no period separator to say so. */}
          {d.heard?.band && <span className="decode-marker-heard">{`${d.heard.band} · ${d.heard.tier}`}</span>}
          {/* Need chips: WHY this station is worth working (new DXCC/zone/band/mode/
              grid, DXpedition, worked-but-unconfirmed) — the SAME labelled text chips
              the Needed panel uses, so the two views read as one. Capped, with +N. */}
          {needs.cats.length > 0 && (
            <span className="decode-needs" aria-label={t('operate.decodes.needs.aria')}>
              {needs.cats.slice(0, MAX_NEED_ICONS).map((c: NeedCat) => {
                const v = NEED_VISUALS[c]
                return (
                  <span key={c} className={`need-chip ${v.cls}`} title={v.title}>
                    {v.label}
                  </span>
                )
              })}
              {needs.cats.length > MAX_NEED_ICONS && (
                <span
                  className="decode-need-more"
                  title={needs.cats
                    .slice(MAX_NEED_ICONS)
                    .map((c) => NEED_VISUALS[c].title)
                    .join('\n')}
                >
                  +{needs.cats.length - MAX_NEED_ICONS}
                </span>
              )}
            </span>
          )}
          {d.worked && (
            <span
              className={`b4-chip${d.workedBand ? ' b4-band' : ''}`}
              title={b4Last(d) ?? (d.workedBand ? t('operate.b4.sameBand') : t('operate.b4.otherBand'))}
            >
              {DECODE_TOKENS.b4}
            </span>
          )}
          {d.isCq && !d.directedToMe && (
            <span className="decode-tag cq">{DECODE_TOKENS.cq}</span>
          )}
          {d.directedToMe && (
            <span className="decode-tag me">{t('operate.decodes.tag.you')}</span>
          )}
          {d.rv > 0 && (
            <span className="harq-chip" title={t('operate.decodes.harqRv.title', { rv: d.rv })}>
              {DECODE_TOKENS.harq}·{DECODE_TOKENS.rv}
              {d.rv}
            </span>
          )}
          <RarityChip rarity={d.gridRarity} />
          <OsnScoreChip p={osnScore} />
          {d.lotwUser && (
            <span
              className="lotw-mark"
              title={t('operate.decodes.lotw.title', {
                call: d.from ?? t('operate.decodes.lotw.thisStation'),
              })}
            >
              L
            </span>
          )}
          {d.country && <span className="decode-country">{d.country}</span>}
          {/* The heading, immediately after the country — where every other
              logger puts it, and where the tester asked for it. `.decode-country`
              already carries `margin-left:auto`, so the pair floats to the right
              of the message together and no other cell moves. */}
          {az && azText && (
            <span className="decode-az" title={azimuthTitle(az, d.country)}>
              {azText}
            </span>
          )}
        </span>
        {d.from && (
          // WSJT-X style: DOUBLE-CLICK the row to work the station (see onDoubleClick) — no
          // per-row Work button, so each decode stays a single tight line. QRZ opens the
          // callsign's page.
          // The station's card, where its QRZ button opens the page this one used to.
          <button
            type="button"
            className="qrz-link-call decode-qrz"
            {...callCardTrigger(d.from, qrzPageOf(d.from), true)}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            {DECODE_TOKENS.qrz}
          </button>
        )}
      </div>
  )
})

// The chip vocabulary. THE WORDS RESOLVE LAZILY, through getters (the registry rule, batch 3):
// these are module constants a render reads, so looking them up at import would freeze
// whichever locale loaded this file first and no re-render could move it. The record SHAPE is
// unchanged, so every consumer — including the empty-state message that quotes the active
// chip — reads them exactly as before. `CQ`, `CQ+73` and `B4` are Q-code / log tokens and are
// not words at all.
const FILTER_LABEL: Record<DecodeFilter, string> = {
  get all() {
    return t('operate.decodes.filter.all')
  },
  cq: DECODE_TOKENS.cq,
  cq73: `${DECODE_TOKENS.cq}+73`,
  get me() {
    return t('operate.decodes.filter.me')
  },
  get rx() {
    return t('operate.decodes.filter.rx')
  },
  b4: DECODE_TOKENS.b4,
  get new() {
    return t('operate.decodes.filter.new')
  },
}
const FILTER_TITLE: Record<DecodeFilter, string> = {
  get all() {
    return t('operate.decodes.filter.title.all')
  },
  get cq() {
    return t('operate.decodes.filter.title.cq')
  },
  get cq73() {
    return t('operate.decodes.filter.title.cq73')
  },
  get me() {
    return t('operate.decodes.filter.title.me')
  },
  get rx() {
    return t('operate.decodes.filter.title.rx')
  },
  get b4() {
    return t('operate.decodes.filter.title.b4')
  },
  get new() {
    return t('operate.decodes.filter.title.new')
  },
}

/** A row's line as the pane draws it, flattened for the search box: the mode, UTC, SNR, DT and
 *  Hz columns, the message (callsigns, grid, report, any CQ modifier) and the country. The chips
 *  drawn after the message (B4, need tags, LoTW) are left out: each has a filter of its own. */
function decodeLineText(d: DecodeEntry, tier: Tier, periodS?: number): string {
  return `${d.tier} ${fmtUtc(rowTimeMs(d, tier, periodS))} ${fmtSnr(d.snr)} ${fmtDt(d.dtSec)} ${Math.round(d.freqHz)} ${d.message} ${d.country ?? ''}`
}

/** DT (time offset, s) with sign; flags large skew. */
function fmtDt(dt: number): string {
  return `${dt >= 0 ? '+' : ''}${dt.toFixed(1)}`
}
function dtClass(dt: number): string {
  return Math.abs(dt) > 1.0 ? 'bad' : Math.abs(dt) > 0.5 ? 'warn' : 'ok'
}

/** Row highlight priority — a superset of stock WSJT-X: own TX (yellow) > directed to
 * me (pink) > award-grade need (new DXCC/zone/band/mode/grid — the chase outranks a
 * plain CQ) > CQ (green) > worked-but-unconfirmed (grey) > worked-before B4 (dimmed) >
 * new. `rowNeed` is the resolved need colour class (or null); `dxped/pota/sota` are
 * icon-only and never reach here. Falls back to the decode's own flags when no
 * NeedAlerts are supplied (Tempo rail / detached panel). */
function rowClass(d: DecodeRow, rowNeed: string | null): string {
  if (d.mine) return 'mine own-tx' // our own transmitted message — WSJT-X yellow
  if (d.directedToMe) return 'directed'
  if (isAwardNeed(rowNeed)) return rowNeed as string // need-entity/zone/band/mode/grid
  if (d.isCq) return 'cq'
  if (rowNeed === 'need-confirm') return 'need-confirm' // worked, needs a QSL
  if (d.worked) return 'worked'
  return 'new'
}

function fmtSnr(snr: number): string {
  return `${snr > 0 ? '+' : ''}${snr}`
}

function snrClass(snr: number): string {
  if (snr >= -10) return 'good'
  if (snr >= -18) return 'ok'
  return 'weak'
}
