// THE DASHBOARD RAIL — a column of Connect boxes beside the operating cockpit (default: the Clock,
// Bands for you, Space Wx and Getting Out), so the time, the bands and who hears you are in view
// while you operate, without Connect or a second window. The operator's picks and the records behind
// them are in features/dashRail.
//
// WHERE IT STANDS. In the shell's side stage (shell/SideStage, a slot after the screen inside App's `.shell`,
// so the rail is the shell's flex item beside the cockpit) — never inside a cockpit shell, so it adds no
// child to one and no id to any cockpit's ⊞ vocabulary. It renders NO transmit
// control: its boxes are Connect's (connect/panes.tsx: ▶ Work moves the rig and opens a cockpit; it
// keys nothing), and every cockpit's stop controls stay in that cockpit's header and dock. Its track is
// one flat rule in cockpit-panes.css (`.dash-rail`); its width is a stored preference fitted into the
// window on load and on every resize, and never so wide that the cockpit beside it is narrower than on
// a 1024×768 screen (features/dashRail), except that it never goes under its own floor (RAIL_MIN): on a
// 1366-class window it stands at that floor, as the operator asked for the dashboard at every size. Below
// `md` (under the supported 1366×768 floor) App does not render it: beside Phone, CW and JS8 its boxes then
// stand at the foot of the cockpit's columns (panes/CockpitBox `foldedRailBoxes`).
//
// THE FULL STAGE, FROM xxl (`full`). The same rail with a width of its own (a share of the window, stored
// apart from the narrow column's, features/dashRail `fitStageWidth`) and a choice of board in its head: the
// Dashboard (these four slots) or the Conditions boards (components/ConditionsScreen on its stage record).
// Every Conditions board is a free board, so nothing on it transmits, and it reads the rail's OWN selection
// (below), never the app's. Below xxl the column always shows the Dashboard; the stored pick waits.
// On the full stage the Dashboard's boxes stand in TWO COLUMNS (the first half, then the rest), so a box is
// a readable shape on a stage a third of a wide screen; a divider splits two boxes of one column, so the
// boundary between the two columns has none.
//
// WHAT IT IS MADE OF — nothing a second system: Connect's `PaneFrame`s and registry (every box is
// pickable in every slot), Connect's pane context built by the same code (connect/usePaneContext, the
// window's one poll of the feeds — the rail adds no request Connect or App already makes), the ⊞ Panels
// menu for its own four slots, and `PaneSeam` for the width and for the split between two boxes. A
// box's ⋯ menu offers its own text size and its manual link, as on Connect; tabs and their rotation
// are Connect's alone (the dashboard window and the TV page), so the rail offers neither.
//
// ITS RECORDS ARE APP'S, ONE PER COCKPIT (the operator's "Per cockpit", 2026-10-07): which box is in each
// slot, and which slots show with their splits and text sizes, are the cockpit's own once the operator changes
// them beside it; until then it reads the rail every cockpit shared before (features/dashRail). App owns them
// (`useDashRail`) beside the cockpits' own records and hands the rail the one beside the cockpit on screen.
//
// A CRASH IN A BOX COSTS THE RAIL, NOT THE COCKPIT: the boundary is inside the rail's own box, so the
// cockpit keeps its width and its controls, and the panel's way out turns the rail off.
//
// ⛔ A CLICK IN THE RAIL NEVER CHANGES THE STATION THE COCKPIT IS WORKING. On Connect a click on a
// station selects it app-wide (`select_peer`), and the selected station is the one a CW macro's `!`
// sends (engine `expand_cw` reads `active_peer` as the worked call). Beside a cockpit, one stray click
// on a Getting Out or Chase row mid-QSO would re-target the next macro to a different callsign — a
// change to what the rig transmits, made from a display. So the rail's boxes keep a selection of
// their OWN: it fills the rail's Selection and Outlook boxes and nothing else. ▶ Work stays — an
// explicit "work this station", the path the boards and the Pounce banner already offer beside a
// cockpit (it moves the rig and opens a cockpit; it keys nothing). The Spots, POTA/SOTA and Needed
// boxes are the boards themselves, and a row click on the Spots or the Needed board is a select AND a
// Work: the select is the rail's own here too, and the Work is the board's (the cockpit it opens then
// arms the station it was handed, as after a Work from any board).
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts).
import { Fragment, createRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import type { AmpStatus, FieldDayStatus, NeedAlert, NeedTag, PropagationSnapshot, Station } from '../types'
import type { Theme } from '../useTheme'
import type { MapIntent } from './MapView'
import { t } from '../i18n'
import { PaneFrame } from './connect/PaneFrame'
import { ConditionsScreen } from './ConditionsScreen'
import { paneById } from './connect/panes'
import { resolveSelection, usePaneContext } from './connect/usePaneContext'
import type { PaneContext } from './connect/paneContext'
import { useNeededBoard, useOtaBoard, useSpotsFeed } from '../features/selfFed/feeds'
import { PanelsMenu } from './PanelsMenu'
import { PaneSeam } from './PaneSeam'
import { ErrorBoundary } from './ErrorBoundary'
import { DASH_PANELS, MIN_SHARE, usePanelLayout } from '../features/panelState'
import {
  DASH_SLOT_IDS,
  dashRailInstance,
  fitRailWidth,
  fitStageWidth,
  loadRailWidth,
  loadStageBoard,
  loadStageWidth,
  railWidthMax,
  saveRailWidth,
  saveStageBoard,
  saveStageWidth,
  stageWidthMax,
  stepRailWidth,
  useDashSlots,
  type StageBoard,
  type DashRailSection,
  type DashSlotId,
  type DashSlotsApi,
} from '../features/dashRail'
import type { PaneId } from '../features/connectConfig'
import { RAIL_MIN } from '../features/connectRails'
import { surfaceGet, windowInstance } from '../features/windowScope'
import { effWidth } from '../usePaneWidths'
import './DashRail.css'

/** The rail width under which a box head cannot hold its title beside a worded picker, ⋯ and ✕ on one line
 *  (measured: a 175 px box at the 200 px floor wrapped every head; at 260 the four fit in every language's
 *  short titles). Under it the heads are drawn compact. */
const RAIL_COMPACT_PX = 260

/** Where each slot sits, in words — a ⊞ entry names the box AND where it comes back. */
const SLOT_WHERE: Record<DashSlotId, () => string> = {
  rail1: () => t('dashRail.slot.where.rail1'),
  rail2: () => t('dashRail.slot.where.rail2'),
  rail3: () => t('dashRail.slot.where.rail3'),
  rail4: () => t('dashRail.slot.where.rail4'),
}

const INTENTS: readonly MapIntent[] = ['dx', 'pota', 'casual', 'vhf']

/** A cockpit's rail panel record: which slots are shown, their splits and their text sizes. */
export type DashRailPanels = ReturnType<typeof usePanelLayout<DashSlotId>>

/**
 * THE RAIL'S RECORDS, as App owns them (the operator's "Per cockpit", 2026-10-07: FT's rail can differ from
 * Phone's, and each starts from today's rail): the window's placement record, whose `slotsOf` is a cockpit's
 * own slots or the shared rail's, and a panel record per cockpit, each reading the window's shared one until
 * the cockpit has its own (features/dashRail `dashRailInstance`). Owned above the rail, by App, so the cockpit
 * beside it and the rail read one record for what is on screen. One record per cockpit, all mounted, as App
 * owns each cockpit's own panel record: a cockpit switch reads the next one, it never reloads one in place.
 */
export function useDashRail(): { slots: DashSlotsApi; panels: Record<DashRailSection, DashRailPanels> } {
  const slots = useDashSlots()
  const shared = windowInstance()
  const operate = usePanelLayout(DASH_PANELS, dashRailInstance('operate'), shared)
  const phone = usePanelLayout(DASH_PANELS, dashRailInstance('phone'), shared)
  const cw = usePanelLayout(DASH_PANELS, dashRailInstance('cw'), shared)
  const rtty = usePanelLayout(DASH_PANELS, dashRailInstance('rtty'), shared)
  const psk = usePanelLayout(DASH_PANELS, dashRailInstance('psk'), shared)
  const sstv = usePanelLayout(DASH_PANELS, dashRailInstance('sstv'), shared)
  const aprs = usePanelLayout(DASH_PANELS, dashRailInstance('aprs'), shared)
  const js8 = usePanelLayout(DASH_PANELS, dashRailInstance('js8'), shared)
  return { slots, panels: { operate, phone, cw, rtty, psk, sstv, aprs, js8 } }
}

/** One cockpit's rail, from its records: what the rail draws and every change it can make. */
export interface DashRailRecords {
  /** Which box each slot shows: the record's, or, on a screen where the cockpit shows a slot's board as a
   *  pane of its own, the one App gives that slot instead (features/dashRail `railOnScreen`). */
  slots: Record<DashSlotId, PaneId>
  /** Which box each slot holds in the record, where that differs from `slots` (what ⊞ Undo puts back after
   *  a Reset). Omitted ⇒ `slots`. */
  stored?: Record<DashSlotId, PaneId>
  /** The panes on screen beside the rail, in the cockpit, which every picker marks. */
  marked?: ReadonlySet<PaneId>
  /** A slot's pick: that box in that slot. */
  assignPane: (slot: DashSlotId, pane: PaneId) => void
  /** Every slot back to its stock box (⊞ Reset). */
  resetSlots: () => void
  /** A whole placement back (⊞ Undo after a Reset). */
  restoreSlots: (slots: Record<DashSlotId, PaneId>) => void
  /** The slots' visibility, splits and text sizes. */
  panels: DashRailPanels
}

/** A cockpit's rail records (`useDashRail`), for the rail beside it. */
export function dashRailRecords(
  rail: { slots: DashSlotsApi; panels: Record<DashRailSection, DashRailPanels> },
  section: DashRailSection,
): DashRailRecords {
  return {
    slots: rail.slots.slotsOf(section),
    assignPane: (slot, pane) => rail.slots.assignPane(section, slot, pane),
    resetSlots: () => rail.slots.resetSlots(section),
    restoreSlots: (slots) => rail.slots.restoreSlots(section, slots),
    panels: rail.panels[section],
  }
}

export interface DashRailProps {
  /** The section beside it: a crashed box is retried when the operator moves to another. */
  section: string
  myGrid: string
  /** The operator's callsign, for the tag that marks their station on a map. */
  myCall: string
  /** Settings' station power and antenna gain (PaneContext `stationPowerW` / `antGainDbi`). */
  stationPowerW?: number | null
  antGainDbi?: number
  theme: Theme
  stations: Station[]
  prop: PropagationSnapshot | null
  needByCall: Map<string, NeedTag>
  needAlerts?: NeedAlert[]
  amp?: AmpStatus | null
  /** The radio's ON AIR answer, for the Amplifier box's Operate/Standby (PaneContext `radioOnAir`). */
  radioOnAir?: boolean
  rigBand?: string | null
  /** The running contest, for the Operators box (PaneContext `fieldDay`). */
  fieldDay?: FieldDayStatus | null
  /** The running activation, for the Activation box (PaneContext `activation`). */
  activation?: PaneContext['activation']
  onWorkSpot?: PaneContext['onWorkSpot']
  onPoint?: (call: string) => void
  /** The call in the log entry of the cockpit beside the rail (PaneContext `entryCall`), for the Rotor
   *  box: App reads it off the cockpit on screen. */
  entryCall?: string | null
  /** The rail beside this cockpit: its own records (`dashRailRecords`), which App owns. */
  rail: DashRailRecords
  /** Turn the rail off for this section: its ✕, and the crash panel's way out. */
  onHide: () => void
  /** The UI scale, so a zoom change re-fits the width (usePaneWidths' reason). */
  scale?: number
  /** The full stage (xxl and up, shell/SideStage): its own width and the board choice (see the header). */
  full?: boolean
}

/** The rail's width: the stored preference fitted into this window before first paint, on every
 *  resize and on every zoom change, never written back by a fit (a bigger window gets it back). The
 *  narrow column and the full stage each keep a preference of their own (features/dashRail). */
function useRailWidth(scale: number | undefined, rail: RefObject<HTMLElement | null>, full: boolean) {
  const prefs = useRef<{ narrow?: number | null; full?: number | null }>({})
  const prefOf = useCallback((f: boolean): number | null => {
    const k = f ? 'full' : 'narrow'
    if (prefs.current[k] === undefined) prefs.current[k] = f ? loadStageWidth() : loadRailWidth()
    return prefs.current[k] ?? null
  }, [])
  const fit = useCallback((f: boolean, ew: number) => (f ? fitStageWidth(prefOf(f), ew) : fitRailWidth(prefOf(f), ew)), [prefOf])
  const [view, setView] = useState(() => {
    const ew = effWidth()
    return { ew, full, px: fit(full, ew) }
  })
  useEffect(() => {
    let raf = 0
    const apply = () => {
      const ew = effWidth()
      const px = fit(full, ew)
      setView((v) => (v.ew === ew && v.px === px && v.full === full ? v : { ew, full, px }))
    }
    const onResize = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(apply)
    }
    // Deferred a frame, as useViewport is: a just-changed --ui-zoom is on <html> by then.
    raf = requestAnimationFrame(apply)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      cancelAnimationFrame(raf)
    }
  }, [scale, full, fit])
  const commit = useCallback(
    (px: number) => {
      const ew = effWidth()
      const w = full ? fitStageWidth(px, ew) : stepRailWidth(px, ew)
      prefs.current[full ? 'full' : 'narrow'] = w
      if (full) saveStageWidth(w)
      else saveRailWidth(w)
      setView({ ew, full, px: w })
    },
    [full],
  )
  const reset = useCallback(() => {
    prefs.current[full ? 'full' : 'narrow'] = null
    if (full) saveStageWidth(null)
    else saveRailWidth(null)
    const ew = effWidth()
    setView({ ew, full, px: fit(full, ew) })
  }, [full, fit])
  // A drag paints the variable on the rail itself, with no render per move; the release commits.
  const paint = useCallback((px: number) => rail.current?.style.setProperty('--dash-rail-w', `${px}px`), [rail])
  // Between a switch of stage (a window crossing xxl) and the next frame's fit, the new stage's own fit.
  const px = view.full === full ? view.px : fit(full, view.ew)
  return { px, max: full ? stageWidthMax(view.ew) : railWidthMax(view.ew), commit, reset, paint }
}

export function DashRail(props: DashRailProps) {
  const railRef = useRef<HTMLElement>(null)
  const width = useRailWidth(props.scale, railRef, props.full === true)
  // The cockpit is not the rail's ancestor, so `--dash-rail-w` does not reach it. What sizes itself from the
  // window beside the rail (the needle TX meters, styles.css) reads this off the shell instead. Set on
  // a committed width, not per drag move: it is a layout input, and the rail's own paint is the feedback.
  useLayoutEffect(() => {
    const shell = railRef.current?.closest<HTMLElement>('.shell')
    if (!shell) return
    shell.style.setProperty('--dash-rail-taken', `${width.px}px`)
    return () => {
      shell.style.removeProperty('--dash-rail-taken')
    }
  }, [width.px])
  return (
    <section
      ref={railRef}
      className="dash-rail"
      aria-label={t('dashRail.name')}
      // At the column's narrow end every box head is one line: the picker is its arrow alone (DashRail.css).
      data-compact={width.px < RAIL_COMPACT_PX ? '' : undefined}
      style={{ '--dash-rail-w': `${width.px}px` } as CSSProperties}
    >
      {/* The rail's LEFT edge: moving it left widens the rail (grows −1). Not drawn where the window leaves the
          rail no room past its floor (1366-class, features/dashRail): a handle there could not move, and a try at
          it stored the floor over the width chosen on a bigger window. */}
      {width.max > RAIL_MIN && (
        <PaneSeam
          axis="x"
          className="dash-rail-seam"
          label={t('dashRail.width.label')}
          value={width.px}
          min={RAIL_MIN}
          max={width.max}
          grows={-1}
          onPaint={width.paint}
          onCommit={width.commit}
          onReset={width.reset}
        />
      )}
      <ErrorBoundary
        label={t('dashRail.crash.label')}
        resetKey={props.section}
        action={{ label: t('dashRail.hide.label'), onClick: props.onHide }}
      >
        <DashRailBody {...props} />
      </ErrorBoundary>
    </section>
  )
}

/** Clamp a stored share into the range the panel record keeps on load (coercePanelLayout), so what
 *  a divider stores is what a reload shows. */
const keepShare = (v: number) => Math.min(2 - MIN_SHARE, Math.max(MIN_SHARE, v))

function DashRailBody(p: DashRailProps) {
  const { slots, assignPane, resetSlots, restoreSlots, panels } = p.rail
  // ⊞ Reset puts the stock boxes back as well as the stock visibility; the placement it replaced is
  // held for the SAME Undo press (Connect's rule), and dropped by the next change of any kind.
  const beforeReset = useRef<Record<DashSlotId, PaneId> | null>(null)
  const change = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => {
    beforeReset.current = null
    fn(...a)
  }
  // The band tiles' click focuses a band, as it does on Connect's map; here it is the box's own
  // highlight and nothing else (no rig command, like everywhere).
  const [focusBand, setFocusBand] = useState<string | null>(null)
  const toggleFocusBand = useCallback((band: string) => setFocusBand((f) => (f === band ? null : band)), [])
  // The rail's OWN selection (see the header): never the app's, whose station a CW macro sends.
  const [selectedCall, setSelectedCall] = useState<string | null>(null)
  // Connect's goal chips live on Connect; the rail reads the one this window last picked there.
  const [intent] = useState<MapIntent>(() => {
    const v = surfaceGet('nexus.connect.intent')
    return v != null && (INTENTS as readonly string[]).includes(v) ? (v as MapIntent) : 'dx'
  })
  const selection = useMemo(
    () => resolveSelection(selectedCall, p.stations, p.prop),
    [selectedCall, p.stations, p.prop],
  )
  // The Spots and Needed boards with the rail's selection in place of the app's (see the header):
  // their Work is the board's own.
  // The window's Spots board and its feed, the POTA/SOTA board's hunt wiring and the Needed board are
  // self-fed (features/selfFed/feeds), as Connect's boxes are lent them. Absent ⇒ their one line.
  const lentSpots = useSpotsFeed()
  const otaBoard = useOtaBoard()
  const lentNeeded = useNeededBoard()
  const spotsFeed = lentSpots && {
    rows: lentSpots.rows,
    board: { ...lentSpots.board, selectedCall, onSelect: setSelectedCall },
  }
  const neededBoard = lentNeeded && { ...lentNeeded, selectedCall, onSelect: setSelectedCall }
  const { ctx } = usePaneContext({
    myGrid: p.myGrid,
    stationPowerW: p.stationPowerW,
    antGainDbi: p.antGainDbi,
    theme: p.theme,
    intent,
    prop: p.prop,
    needByCall: p.needByCall,
    needAlerts: p.needAlerts,
    amp: p.amp,
    radioOnAir: p.radioOnAir,
    rigBand: p.rigBand ?? null,
    selectedCall,
    selection,
    onSelectCall: setSelectedCall,
    onWorkSpot: p.onWorkSpot,
    onPoint: p.onPoint,
    focusBand,
    toggleFocusBand,
    spotsFeed,
    otaBoard,
    neededBoard,
    fieldDay: p.fieldDay,
    activation: p.activation,
    entryCall: p.entryCall,
  })
  const frames = useMemo(
    () => Object.fromEntries(DASH_SLOT_IDS.map((s) => [s, createRef<HTMLElement>()])) as Record<DashSlotId, RefObject<HTMLElement>>,
    [],
  )
  const shown = DASH_SLOT_IDS.filter((s) => panels.stateOf(s) !== 'removed')
  // What every picker marks as on screen: the cockpit's (App's reading) and the rail's own slots, so a pick
  // of one says it moves here (once per screen across the two; within the rail the two slots swap).
  const marked = new Set<PaneId>([...(p.rail.marked ?? []), ...shown.map((s) => slots[s])])
  // THE FULL STAGE'S BOARD (see the header): the window's stored pick, shown only on the full stage.
  const [board, setBoard] = useState<StageBoard>(loadStageBoard)
  const pickBoard = (b: StageBoard) => {
    setBoard(b)
    saveStageBoard(b)
  }
  const shownBoard: StageBoard = p.full ? board : 'dashboard'
  // The full stage's two columns: the first half of the shown boxes, then the rest.
  const columns = [shown.slice(0, Math.ceil(shown.length / 2)), shown.slice(Math.ceil(shown.length / 2))].filter((c) => c.length > 0)
  const column = (col: readonly DashSlotId[]) =>
    col.map((s, i) => {
          const above = i > 0 ? col[i - 1] : null
          // A divider moves only the boundary between its two boxes: it redistributes their CURRENT
          // total (PaneSeam `scale`), so the boxes it does not touch stay exactly where they are.
          const scale = above ? (panels.shareOf(above) + panels.shareOf(s)) / 2 : 1
          return (
            <Fragment key={s}>
              {above && (
                <PaneSeam
                  above={frames[above]}
                  below={frames[s]}
                  varName="--connect-share"
                  className="in-column"
                  scale={scale}
                  label={t('dashRail.split.label', {
                    above: paneById(slots[above])?.title ?? '',
                    below: paneById(slots[s])?.title ?? '',
                  })}
                  onCommit={change((a: number, b: number) =>
                    panels.setShares({ [above]: keepShare(a * scale), [s]: keepShare(b * scale) }),
                  )}
                  onReset={change(() => panels.setShares({ [above]: null, [s]: null }))}
                />
              )}
              <PaneFrame
                slotId={s}
                slotName={SLOT_WHERE[s]()}
                paneId={slots[s]}
                ctx={ctx}
                onAssign={change(assignPane)}
                share={panels.shareOf(s)}
                onHide={change(() => panels.setPanelState(s, 'removed'))}
                frameRef={frames[s]}
                // A box's own text size (⋯ ▸ A− / A+), kept in the rail's own record as Connect keeps
                // its own: one Undo step, and the rail's Reset puts every box back at the app's size.
                textScale={panels.scaleOf(s)}
                onTextScale={change((f: number) => panels.setScale(s, f))}
                marked={marked}
              />
            </Fragment>
          )
        })
  return (
    <>
      {/* `dash-head` is the head's content hook for styles.css, which may not name the structural
          classes (the `dash-boxes` pattern below). The ⊞ and ✕ are one group, so where the head
          wraps they go under the title together. */}
      <header className="dash-rail-head dash-head">
        {p.full ? (
          <div className="stage-switch" role="group" aria-label={t('stage.boards.aria')}>
            {(['dashboard', 'conditions'] as const).map((b) => (
              <button
                key={b}
                type="button"
                className={shownBoard === b ? 'active' : ''}
                aria-pressed={shownBoard === b}
                title={b === 'dashboard' ? t('stage.board.dashboard.title') : t('stage.board.conditions.title')}
                onClick={() => pickBoard(b)}
              >
                {b === 'dashboard' ? t('dashRail.title') : t('nav.connect.label')}
              </button>
            ))}
          </div>
        ) : (
          <span className="dash-rail-title">{t('dashRail.title')}</span>
        )}
        <div className="dash-rail-acts">
          {/* The restore surface for a closed box, and Reset: always in the rail's head, so with every
              box closed the way back is still one click away. */}
          {shownBoard === 'dashboard' && <PanelsMenu
            items={DASH_SLOT_IDS.map((s) => ({
              id: s,
              label: t('connect.panels.item', { title: paneById(slots[s])?.title ?? '', where: SLOT_WHERE[s]() }),
              state: panels.stateOf(s),
            }))}
            onToggle={change((id: string, show: boolean) => panels.setPanelState(id as DashSlotId, show ? 'docked' : 'removed'))}
            onUndo={() => {
              const before = beforeReset.current
              beforeReset.current = null
              panels.undo()
              if (before) restoreSlots(before)
            }}
            canUndo={panels.canUndo}
            onReset={() => {
              beforeReset.current = p.rail.stored ?? slots
              panels.reset()
              resetSlots()
            }}
            // The rail's own menu: its ✕ is the off switch here, so it offers no "Dashboard rail" row.
            offersRail={false}
          />}
          <button
            type="button"
            className="pane-close"
            onClick={p.onHide}
            aria-label={t('dashRail.hide.label')}
            title={t('dashRail.hide.title')}
          >
            ✕
          </button>
        </div>
      </header>
      {shownBoard === 'conditions' ? (
        // The Conditions boards on the stage's own record, reading the rail's own selection and boards.
        <ConditionsScreen
          stage
          myGrid={p.myGrid}
          myCall={p.myCall}
          stationPowerW={p.stationPowerW}
          antGainDbi={p.antGainDbi}
          theme={p.theme}
          stations={p.stations}
          prop={p.prop}
          selectedCall={selectedCall}
          onSelectCall={setSelectedCall}
          needByCall={p.needByCall}
          onWorkSpot={p.onWorkSpot}
          needAlerts={p.needAlerts}
          onPoint={p.onPoint}
          amp={p.amp}
          radioOnAir={p.radioOnAir}
          fieldDay={p.fieldDay}
          activation={p.activation}
          rigBand={p.rigBand}
          spotsFeed={spotsFeed || undefined}
          otaBoard={otaBoard}
          neededBoard={neededBoard || undefined}
        />
      ) : p.full ? (
        // THE FULL STAGE: the boxes in two columns, each split by its own dividers (see the header).
        <div className="dash-rail-cols dash-boxes">
          {columns.map((col, i) => (
            <div key={i} className="dash-rail-col">
              {column(col)}
            </div>
          ))}
        </div>
      ) : (
        <div className="dash-rail-col dash-boxes">{column(shown)}</div>
      )}
    </>
  )
}
