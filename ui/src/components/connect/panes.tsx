// The Connect pane registry. Each PaneDef has a Basic projection (one sentence, from
// paneFormat) and an Expert render (the existing ConnectView panel JSX, copied verbatim
// with locals → c.*, so all .cs-*/.cp-*/.getout-* CSS keeps working untouched). When a
// pane has nothing live to show it either returns null → PaneFrame falls back to basic()
// (the honest loading/OFFLINE state — prop-derived panes return null on source==='offline'
// so modeled defaults never render as if live), or renders its own inline empty state
// (getout). Never render a modelled snapshot as live data.
// ⚠️ An `expert` that returns a COMPONENT hands the frame an element, never a null, so the
// fallback cannot reach it: such a component draws its box's one line itself (`.pane-basic`)
// when it has nothing — Openings Log, Chase, Chase Feed, Satellite Passes, Rotor, Amplifier and
// Contests do. PaneBody.test.tsx renders every box with nothing to show and fails on an empty body.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Each pane's NAME
// resolves through a getter, exactly as `features/needVisuals.ts` does: this registry is a
// module constant that PaneFrame reads during render, so resolving at import time would
// freeze whichever locale loaded first. The record shape is unchanged, so no consumer moved.
// What stays in the code: band, mode and octant names, MUF and spot frequencies, bearings,
// distances, SNR, CQ zones, grids, the `P.533` recommendation number, and every word the
// BACKEND sends (the advisory headline and its banners, the workability, the window text).
// No transmit control renders on any of these panes — ▶ Work moves the rig and opens a
// cockpit; it keys nothing. The Spots, POTA/SOTA and Needed boxes are the boards themselves, and
// their Work and HUNT are the boards' own (the window lends its wiring through the context).
import type { ReactNode } from 'react'
import { t } from '../../i18n'
import { useWatchMatch, watchColorStyle } from '../../watchlist'
import { T } from '../../i18n/T'
import { type PaneId, PANE_IDS } from '../../features/connectConfig'
import type { PaneContext } from './paneContext'
import type { BandOutlook, PathPrediction } from '../../types'
import { bandTiming } from '../../propViz'
import { PathWhy } from '../prop/PathWhy'
import { SpaceNowLine } from '../prop/SpaceNowLine'
import { ModelBasis } from '../prop/ModelBasis'
import { PathRoute } from '../prop/PathRoute'
import { PathDayPane, PathRegionsPane } from '../prop/PathDayStrip'
import { BestTimesPane } from '../prop/BestTimesPane'
import { radioModeOf } from '../../features/bestTimes'
import { ReachPane, reachAnswer } from '../prop/ReachPane'
import { RatePane, rateAnswer } from '../prop/RatePane'
import { AvailablePane, availableAnswer } from '../prop/AvailablePane'
import { SatTimelinePane } from '../prop/SatTimelinePane'
import { SatNextPane } from '../prop/SatNextPane'
import { SatDopplerPane } from '../prop/SatDopplerPane'
import { HeardNearPane, heardNearAnswer } from '../prop/HeardNearPane'
import { ComingPane, comingAnswer } from '../prop/ComingPane'
import { BandLadderPane, ladderAnswer } from '../prop/BandLadderPane'
import { OsnBandsPane } from '../osn/OsnBandsPane'
import { OsnDxccPane } from '../osn/OsnDxccPane'
import { OsnReachPane } from '../osn/OsnReachPane'
import { azimuthLabel, azimuthTitle, bearingDeg, gridToLatLon, haversineKm } from '../../grid'
import { SpaceWxGauges } from '../prop/SpaceWxGauges'
import { BandAdvisor } from '../prop/BandAdvisor'
import { BandTiles } from '../prop/BandTiles'
import { OpeningStrip } from '../prop/OpeningStrip'
import { LikelihoodHeatmap } from '../prop/LikelihoodHeatmap'
import { BestBandTable } from '../prop/BestBandTable'
import { ActivityMatrix } from '../prop/ActivityMatrix'
import { BeaconMonitor } from '../prop/BeaconMonitor'
import { InsightFeed } from '../prop/InsightFeed'
import { ChasePane } from '../prop/ChasePane'
import { ChaseFeedPane } from '../prop/ChaseFeedPane'
import { SatPassesPane } from '../prop/SatPassesPane'
import { OpeningsLogPane } from '../prop/OpeningsLogPane'
import { KpOutlookPane } from '../prop/KpOutlookPane'
import { SolarTrends } from '../prop/SolarTrends'
import { ClockPane } from '../prop/ClockPane'
import { RotorPane, type RotorStation } from '../prop/RotorPane'
import { AmpPane } from '../prop/AmpPane'
import { MiniSpectrum } from '../MiniSpectrum'
import { AwardProgressPane } from '../AwardProgressPane'
import { ContestCalendarPane } from '../ContestCalendarPane'
import { getAwards, getContests } from '../../api'
import { GetoutCompass } from '../prop/GetoutCompass'
import { GetoutList } from './GetoutList'
import { fmtSinceUtc, getoutSummary } from '../../features/getout'
import { setGetoutSince, startGetoutFresh } from '../../features/getoutSince'
import { fmtDistanceKm } from '../../units'
import { GreylineWindow } from '../prop/GreylineWindow'
import { ScalesAnnunciator } from '../prop/ScalesAnnunciator'
import { MeasuredMuf } from '../prop/MeasuredMuf'
import { PotaSotaView } from '../PotaSotaView'
import { SpotsBox } from './SpotsBox'
import { NeededBox } from './NeededBox'
import { OperatorsBox } from '../ContestOperators'
import { ActivationPane } from '../ActivationPane'
import {
  NEED_CHIP,
  dxpedWorkMode,
  advisoryLine,
  bandAdvisorLine,
  selectionLine,
  selectionAzimuth,
  selectionEntity,
  outlookLine,
  openingsLine,
  spaceWxLine,
  spaceWxAnswer,
  bandAnswer,
  getoutLine,
  getoutNone,
  bestbandLine,
  activityLine,
  beaconsLine,
  insightsLine,
  chaseLine,
  chaseFeedLine,
  greylineLine,
  bandHoursLine,
  esNowcastLine,
  measuredMufLine,
} from './paneFormat'

/** What a box is FOR — the groups its picker and ⋯ ▸ Add a tab list it under, in this order (the
 *  operator's pick, 2026-09-30: "Name by purpose"). They were the build tiers that added the boxes
 *  ("Panels", "B2", "B3"), which put Chase, the flagship, under "B2". */
export const PANE_CATEGORIES = ['bands', 'spaceWx', 'activity', 'station'] as const
export type PaneCategory = (typeof PANE_CATEGORIES)[number]

/** Each group's heading. Literal keys, resolved lazily at render (the registry's getter treatment). */
export const PANE_CATEGORY_LABEL: Record<PaneCategory, () => string> = {
  bands: () => t('connect.slot.group.bands'),
  spaceWx: () => t('connect.slot.group.spaceWx'),
  activity: () => t('connect.slot.group.activity'),
  station: () => t('connect.slot.group.station'),
}

/** The ITU recommendation's number — a document name, the same in every language. */
const ENGINE_P533 = 'P.533'

/** The POTA/SOTA box's name: the two programmes' own names, as the POTA/SOTA view's title prints
 *  them — tokens, never a catalog entry. */
const OTA_BOX_TITLE = 'POTA / SOTA'

/** Unit symbols printed beside a reading. A unit is a token — MHz is MHz and dB is dB in every
 * language — and the guard is told so by these constants. A distance carries its unit from
 * `fmtDistanceKm`, in the units the operator chose. */
const MHZ_UNIT = 'MHz'
const DB_UNIT = 'dB'

export interface PaneDef {
  id: PaneId
  title: string
  category: PaneCategory
  /** ONE plain sentence projected from ctx — also the empty/loading/offline hint. */
  basic: (c: PaneContext) => string
  /** Full panel: the unchanged existing JSX, reading c.*. Returns null when no data
   *  (PaneFrame then falls back to basic(), so loading/offline needs no special case). `instance` is
   *  the box's place (PaneBody), for a pane that keeps a choice of its own per box (Getting Out's sort). */
  expert: (c: PaneContext, instance?: string) => ReactNode
  /** THE ANSWER FIRST: a box whose panel is an instrument says what it means in one plain sentence
   *  above it (PaneFrame `PaneBody`). `true` = its one-line state, the same sentence it shows alone
   *  when the panel has nothing; a function = a sentence of its own, or null to say nothing (what was
   *  not measured is not answered). Left out where the panel already opens with its own sentence
   *  (the advisory's headline, Greyline, Getting Out, Chase, Best times) or is not a reading. */
  answer?: true | ((c: PaneContext) => string | null)
  /** Whether the answer was measured (heard, reported, read off an instrument) or modelled, said
   *  beside it because an operator trusts the two differently. Left out where a box mixes both or
   *  already names its engine. */
  basis?: 'measured' | 'modelled'
  /** The source a box's panel is built from and must credit under it (PaneFrame `PaneBody`):
   *  PSK Reporter's live feed is free on condition of one visible line naming it. Set on every box
   *  that shows its reports; a box with nothing to show (its one line alone) shows none. */
  credit?: 'pskReporter'
}

// ---- Expert renders: verbatim ConnectView panel JSX, locals → c.* ----

/** Per-mode "workable now" chips (P.533 only — the heuristic sends none).
 * Same Fair boundary (0.3) as everywhere; ≥0.5 reads as solidly workable. */
function ModeNowChips({ b }: { b: BandOutlook }) {
  if (!b.modeNow?.length) return null
  return (
    <span className="cp-modes">
      {b.modeNow.map((m) => {
        const cls = m.score >= 0.5 ? 'good' : m.score >= 0.3 ? 'fair' : 'closed'
        return (
          <span
            key={m.mode}
            className={`cp-mode ${cls}`}
            title={t('connect.path.modeChip.title', {
              mode: m.mode,
              pct: Math.round(m.score * 100),
            })}
          >
            {m.mode}
          </span>
        )
      })}
    </span>
  )
}

/** The selected call's need chip; a watched station's wears its watch entry's colour, as the Needed
 *  board's does (#634). A component of its own because it asks the watch list (a hook), and
 *  `renderSelection` is a plain render function. */
function SelectionNeedChip({ c, call }: { c: PaneContext; call: string }) {
  const watchOf = useWatchMatch()
  const tag = c.needByCall.get(call.toUpperCase())
  const chip = tag ? NEED_CHIP[tag] : null
  if (!chip) return null
  const style = tag === 'Wanted' ? watchColorStyle(watchOf({ call, entity: selectionEntity(c), grid: c.selStation?.grid })?.color) : undefined
  return (
    <span className={`need-chip need-${chip.cls}`} style={style}>
      {chip.label}
    </span>
  )
}

function renderSelection(c: PaneContext): ReactNode {
  const call = c.selectedCall
  if (!call) return null
  return (
    <section className="connect-sel panel">
      <div className="cs-head">
        <b className="cs-call">{call}</b>
        <SelectionNeedChip c={c} call={call} />
        <button
          type="button"
          className="cs-close"
          onClick={() => c.onSelectCall(null)}
          title={t('connect.selection.clear.title')}
        >
          ✕
        </button>
      </div>
      <div className="cs-who">
        {c.selSpot?.entity ?? c.selDxped?.entity ?? c.selStation?.country ?? '—'}
        {(() => {
          const az = selectionAzimuth(c)
          return az ? (
            <span className="cs-az" title={azimuthTitle(az, selectionEntity(c))}>
              {' '}
              {azimuthLabel(az)}
            </span>
          ) : null
        })()}
        {c.selSpot?.cqZone != null && ` · CQ ${c.selSpot.cqZone}`}
        {c.selStation?.grid && ` · ${c.selStation.grid}`}
      </div>
      {c.selSpot && (
        <div className="cs-spot">
          {c.selSpot.band}
          {c.selSpot.skimmed || c.selSpot.mode ? ` ${c.selSpot.skimmed || c.selSpot.mode}` : ''}
          {c.selSpot.freqMhz
            ? ` · ${c.selSpot.freqMhz.toFixed(4).replace(/\.?0+$/, '')} ${MHZ_UNIT}`
            : ''}
          {' · '}
          {c.selSpot.ageSecs < 60
            ? t('connect.selection.age.secs', { secs: c.selSpot.ageSecs })
            : t('connect.selection.age.mins', { mins: Math.round(c.selSpot.ageSecs / 60) })}
          {c.selSpot.heardMe && ` · ${t('connect.selection.heardYou')}`}
          {c.selSpot.approx && ` · ${t('connect.selection.approx')}`}
        </div>
      )}
      {c.selStation && (
        <div className="cs-spot">
          {t('connect.selection.decoded')} · {c.selStation.snr} {DB_UNIT}
          {c.selStation.worked ? ` · ${t('connect.selection.workedBefore')}` : ''}
        </div>
      )}
      {c.selDxped && c.selDxpedWindow?.best && (
        <div className="cs-spot">
          {t('connect.selection.bestShot', { window: c.selDxpedWindow.best })}
          <span className="cp-engine">
            {c.selDxpedWindow.engineFallback
              ? t('prop.engine.fallback')
              : c.selDxpedWindow.engine === 'p533'
                ? ENGINE_P533
                : t('connect.engine.modelled')}
          </span>
        </div>
      )}
      {c.onWorkSpot && (c.selSpot || c.selDxped) && (
        <button
          type="button"
          className="cs-work"
          onClick={() =>
            c.selSpot
              ? c.onWorkSpot!({
                  call: c.selSpot.call,
                  band: c.selSpot.band,
                  mode: c.selSpot.mode ?? null,
                  skimmed: c.selSpot.skimmed,
                  freqMhz: c.selSpot.freqMhz ?? null,
                })
              : c.selDxped &&
                c.onWorkSpot!({
                  call: c.selDxped.call,
                  band: c.selDxped.band,
                  mode: dxpedWorkMode(c.selDxped.modes),
                  freqMhz: null,
                })
          }
          title={t('connect.selection.work.title')}
        >
          {t('connect.selection.work.label', {
            band: (c.selSpot ? c.selSpot.band : c.selDxped?.band) ?? '',
          })}
          {c.selSpot?.freqMhz ? ` @ ${c.selSpot.freqMhz.toFixed(4).replace(/\.?0+$/, '')}` : ''}
        </button>
      )}
    </section>
  )
}

/** What a P.533 answer's words mean, for the hover on each: they follow the modes a band carries,
 *  and toward DX they are what a band reaches in at least half the directions. Nothing for the
 *  heuristic, whose words are its score's. */
function wordsTitle(p: PathPrediction, ring: boolean): string | undefined {
  if (p.engine !== 'p533') return undefined
  return ring ? `${t('prop.words.p533.title')} ${t('prop.words.ring.title')}` : t('prop.words.p533.title')
}

/** Whether these answers are P.533's: the station's engine, failing over to the heuristic or not. */
export function onP533(o: PathPrediction | null | undefined): boolean {
  return o?.engine === 'p533' || o?.engineFallback === true
}

function renderPath(c: PaneContext): ReactNode {
  const p = c.pathPred
  if (!p || !c.selectedCall) return null
  return (
    <section className="connect-path panel">
      <h3>
        {t('connect.path.heading', { call: c.selectedCall })}
        {p.engine && (
          <span className="cp-engine">
            {p.engineFallback
              ? t('prop.engine.fallback')
              : p.engine === 'heuristic'
              ? t('connect.engine.modelled')
              : p.engine === 'p533'
                ? ENGINE_P533
                : p.engine}
          </span>
        )}
      </h3>
      {p.mufNow > 0 && (
        <p className="cp-muf" title={t('connect.path.muf.title')}>
          <T
            k="connect.path.muf"
            vals={{ muf: p.mufNow.toFixed(1) }}
            tags={{ b: <strong /> }}
          />
        </p>
      )}
      <ModelBasis engine={p.engine} power={p.power} storm={p.storm} />
      <PathWhy pred={p} />
      <PathRoute pred={p} focusBand={c.focusBand} className="cp-route" />
      {c.pathOpen.length === 0 ? (
        <p className="cp-none">{t('connect.path.none')}</p>
      ) : (
        <>
          <ul className="connect-path-list">
            {c.pathOpen.slice(0, 6).map((b) => (
              <li key={b.band}>
                <span className="cp-band">{b.band}</span>
                <span className={`cp-work w-${b.workability.toLowerCase()}`} title={wordsTitle(p, false)}>
                  {b.workability}
                </span>
                <span className="cp-win">
                  {b.grayline && (
                    <span className="cp-grayline" title={t('connect.path.greyline.title')}>
                      ◐{' '}
                    </span>
                  )}
                  {b.window}
                </span>
                <span className="cp-eta">{bandTiming(b.hourly, Date.now())}</span>
                <ModeNowChips b={b} />
              </li>
            ))}
          </ul>
          <LikelihoodHeatmap outlook={c.pathOpen.slice(0, 6)} />
        </>
      )}
    </section>
  )
}

function renderOutlook(c: PaneContext): ReactNode {
  const o = c.bandOutlook
  if (!o) return null
  return (
    <section className="connect-path panel">
      <h3>
        {t('connect.outlook.heading')}
        <span className="cp-engine">
          {o.engineFallback ? t('prop.engine.fallback') : t('connect.engine.outlook')}
        </span>
      </h3>
      <SpaceNowLine now={o.spaceNow} nowSec={Math.floor(Date.now() / 1000)} />
      <ModelBasis engine={o.engine} power={o.power} storm={o.storm} />
      {o.mufNow > 0 && (
        <p className="cp-muf" title={t('connect.outlook.muf.title')}>
          <T
            k="connect.path.muf"
            vals={{ muf: o.mufNow.toFixed(1) }}
            tags={{ b: <strong /> }}
          />
        </p>
      )}
      {c.outlookOpen.length === 0 ? (
        <p className="cp-none">{t('connect.outlook.none')}</p>
      ) : (
        <>
          <ul className="connect-path-list">
            {c.outlookOpen.slice(0, 8).map((b) => (
              <li key={b.band}>
                <span className="cp-band">{b.band}</span>
                <span className={`cp-work w-${b.workability.toLowerCase()}`} title={wordsTitle(o, true)}>
                  {b.workability}
                </span>
                <span className="cp-win">
                  {b.grayline && (
                    <span className="cp-grayline" title={t('connect.path.greyline.title')}>
                      ◐{' '}
                    </span>
                  )}
                  {b.window}
                </span>
                <span className="cp-eta">{bandTiming(b.hourly, Date.now())}</span>
                <ModeNowChips b={b} />
              </li>
            ))}
          </ul>
          <LikelihoodHeatmap outlook={c.outlookOpen.slice(0, 8)} />
        </>
      )}
    </section>
  )
}

function renderGetout(c: PaneContext, instance: string): ReactNode {
  const g = c.getout
  const since = c.getoutSince ?? null
  return (
    <section className="connect-getout panel">
      {/* START FRESH (features/getoutSince): count only what is heard from now on, for trying an
          antenna. The station leaves the earlier reports out of everything below, and the map's
          "hearing you" dots follow; Show all brings them back. Nothing is deleted. One button on the
          heading's line, Start fresh or Show all, so the press never adds a line to the heading; the
          "since" time is part of the count's line below. It ends by itself after 30 minutes. */}
      <div className="getout-head">
        <h3>{t('connect.getout.heading')}</h3>
        {since == null ? (
          <button
            type="button"
            className="getout-fresh"
            onClick={() => startGetoutFresh()}
            title={t('connect.getout.fresh.title')}
          >
            {t('connect.getout.fresh')}
          </button>
        ) : (
          <button
            type="button"
            className="getout-fresh"
            onClick={() => setGetoutSince(null)}
            title={t('connect.getout.showAll.title')}
          >
            {t('connect.getout.showAll')}
          </button>
        )}
      </div>
      {!g || g.count === 0 ? (
        <p className="cp-none">{getoutNone(c)}</p>
      ) : (
        <>
          <p className="getout-summary">
            <T
              k="connect.getout.summary"
              vals={{ count: g.count, dist: fmtDistanceKm(g.maxKm, c.units) }}
              tags={{ b: <strong /> }}
            />
            {since != null && (
              <span className="getout-since">{t('connect.getout.since', { time: fmtSinceUtc(since) })}</span>
            )}
          </p>
          <div className="getout-rose-wrap">
            <GetoutCompass reports={g.reports} maxKm={g.maxKm} units={c.units} />
            <p className="getout-dir">{getoutSummary(g.reports, c.units)}</p>
          </div>
          {/* THE FULL LIST: every receiver the station reports, under its sort bar (GetoutList). It
              scrolls inside the box's body; each row gains how long ago it heard you. */}
          <GetoutList reports={g.reports} units={c.units} instance={instance} onSelectCall={c.onSelectCall} />
        </>
      )}
    </section>
  )
}

export const PANES: PaneDef[] = [
  {
    id: 'advisory',
    get title() {
      return t('connect.pane.advisory.title')
    },
    category: 'bands',
    basic: advisoryLine,
    // Offline → null → Basic's honest "No live propagation data" (never the modelled
    // headline/banners as if live). Ternary, not &&, so offline yields null not false.
    expert: (c) =>
      c.prop && c.prop.source !== 'offline' ? (
        <>
          <div className="connect-hero-row">
            <div className="connect-hero">{c.prop.advisory.headline}</div>
            {c.prov && (
              <span className={`prop-prov prov-${c.prov.cls}`} title={t('connect.prov.title')}>
                {c.prov.label}
              </span>
            )}
          </div>
          {c.prop.advisory.banners.map((b, i) => (
            <div key={i} className="prop-banner warn">
              {b}
            </div>
          ))}
        </>
      ) : null,
  },
  {
    id: 'bandAdvisor',
    credit: 'pskReporter',
    get title() {
      return t('connect.pane.bandAdvisor.title')
    },
    category: 'bands',
    basic: bandAdvisorLine,
    answer: bandAnswer,
    expert: (c) =>
      c.prop && c.prop.source !== 'offline' ? (
        <BandAdvisor
          simpleModelNote={onP533(c.bandOutlook)}
          bands={c.prop.advisory.bands}
          worldwideBands={c.prop.worldwide?.bands ?? null}
          onBandClick={c.toggleFocusBand}
          activeBand={c.focusBand}
        />
      ) : null,
  },
  {
    // BANDS FOR YOU — the band advice as tiles, one per band, in the Band Advisor's default slot.
    // With a snapshot it always draws: offline or stale data gives hollow neutral tiles, never green
    // (features/bandTiles). Before the first snapshot it returns null, and Basic says so.
    id: 'bandTiles',
    credit: 'pskReporter',
    get title() {
      return t('connect.pane.bandTiles.title')
    },
    category: 'bands',
    basic: bandAdvisorLine,
    answer: bandAnswer,
    expert: (c) =>
      c.prop ? (
        <BandTiles
          simpleModelNote={onP533(c.bandOutlook)}
          prop={c.prop}
          outlook={c.bandOutlook?.bands}
          rigBand={c.rigBand}
          focusBand={c.focusBand}
          onBandClick={c.toggleFocusBand}
        />
      ) : null,
  },
  {
    id: 'selection',
    get title() {
      return t('connect.pane.selection.title')
    },
    category: 'activity',
    basic: selectionLine,
    expert: (c) => renderSelection(c),
  },
  {
    id: 'outlook',
    get title() {
      return t('connect.pane.outlook.title')
    },
    category: 'bands',
    basic: outlookLine,
    answer: true,
    // Selection-aware: path-to-the-selected-call, else band-outlook-to-DX (same JSX shape).
    expert: (c) => (c.selectedCall ? renderPath(c) : renderOutlook(c)),
  },
  {
    id: 'openings',
    credit: 'pskReporter',
    get title() {
      return t('connect.pane.openings.title')
    },
    category: 'bands',
    basic: openingsLine,
    answer: true,
    basis: 'measured',
    // No openings → null, so the frame falls back to the Basic "no openings" line: OpeningStrip draws
    // nothing for an empty list, and handed that element the box's body was empty.
    expert: (c) =>
      c.prop && c.prop.source !== 'offline' && c.prop.openings.length ? (
        <OpeningStrip openings={c.prop.openings} onBandClick={c.toggleFocusBand} />
      ) : null,
  },
  {
    id: 'openingsLog',
    get title() {
      return t('connect.pane.openingsLog.title')
    },
    category: 'bands',
    // Self-fetching pane (get_openings_log) — the Basic line stays a static
    // honest hint because the history lives inside the component, which draws it.
    basic: () => t('connect.pane.openingsLog.basic'),
    // The 6m/VHF board's log holds only its own bands' openings.
    expert: (c) => <OpeningsLogPane vhfOnly={c.intent === 'vhf'} />,
  },
  {
    id: 'kpOutlook',
    get title() {
      return t('connect.pane.kpOutlook.title')
    },
    category: 'spaceWx',
    // Self-fetching (get_kp_forecast, cached 15 min server-side), so the Basic line
    // is a static honest hint rather than a value this context does not carry.
    basic: () => t('connect.pane.kpOutlook.basic'),
    expert: () => <KpOutlookPane />,
  },
  {
    id: 'spacewx',
    get title() {
      return t('connect.pane.spacewx.title')
    },
    category: 'spaceWx',
    basic: spaceWxLine,
    answer: spaceWxAnswer,
    basis: 'measured',
    expert: (c) =>
      c.prop && c.prop.source !== 'offline' ? (
        <>
          <SpaceWxGauges wx={c.prop.spaceWx} gloss={false} />
          {/* Self-fetching (get_solar_indices, cached an hour server-side): SSN and the 30-day
              SFI/SSN lines, stale-honest by the file's own dates. */}
          <SolarTrends />
          <ScalesAnnunciator scales={c.scales} alerts={c.alerts} />
        </>
      ) : null,
  },
  {
    id: 'getout',
    credit: 'pskReporter',
    get title() {
      return t('connect.pane.getout.title')
    },
    category: 'activity',
    basic: getoutLine,
    // The box's place keys its sort choice; a host that names none shares one record ('pane').
    expert: (c, instance) => renderGetout(c, instance ?? 'pane'),
  },
  // ---- B2 Tier-1 panes (pickable; DEFAULT_SLOTS keeps the approved core layout) ----
  {
    id: 'bestband',
    get title() {
      return t('connect.pane.bestband.title')
    },
    category: 'bands',
    basic: bestbandLine,
    answer: true,
    expert: (c) => {
      const rows = c.prop && c.prop.source !== 'offline' ? c.prop.bestToRegion : undefined
      return rows?.length ? (
        <BestBandTable rows={rows} onBandClick={c.toggleFocusBand} activeBand={c.focusBand} />
      ) : null
    },
  },
  {
    id: 'activity',
    get title() {
      return t('connect.pane.activity.title')
    },
    category: 'activity',
    basic: activityLine,
    answer: true,
    basis: 'measured',
    expert: (c) => {
      const cells = c.prop && c.prop.source !== 'offline' ? c.prop.regionBand : undefined
      return cells?.length ? (
        <ActivityMatrix cells={cells} onBandClick={c.toggleFocusBand} activeBand={c.focusBand} />
      ) : null
    },
  },
  {
    id: 'beacons',
    get title() {
      return t('connect.pane.beacons.title')
    },
    category: 'bands',
    basic: beaconsLine,
    answer: true,
    // Clock-derived — never gates on offline; only the heard badges need spots.
    expert: (c) => <BeaconMonitor spots={c.prop?.spots ?? null} />,
  },
  {
    id: 'insights',
    get title() {
      return t('connect.pane.insights.title')
    },
    category: 'spaceWx',
    basic: insightsLine,
    expert: (c) => {
      const ins = c.prop && c.prop.source !== 'offline' ? c.prop.insights : undefined
      return ins?.length ? (
        <InsightFeed insights={ins} onBandClick={c.toggleFocusBand} />
      ) : null
    },
  },
  {
    id: 'chase',
    get title() {
      return t('connect.pane.chase.title')
    },
    category: 'activity',
    basic: chaseLine,
    // "Work THIS now": needed stations fused with band openness + window. When nothing's
    // needed-and-heard the pane draws this Basic line itself (the same sentence).
    expert: (c) => <ChasePane ctx={c} />,
  },
  // ---- B3 Tier-2 no-network panes (pickable; reuse existing snapshot data) ----
  {
    id: 'greyline',
    get title() {
      return t('connect.pane.greyline.title')
    },
    category: 'spaceWx',
    basic: greylineLine,
    // Clock-derived; GreylineWindow handles the no-grid case itself (never null).
    expert: (c) => <GreylineWindow ctx={c} />,
  },
  {
    id: 'bandHours',
    get title() {
      return t('connect.pane.bandHours.title')
    },
    category: 'bands',
    basic: bandHoursLine,
    answer: true,
    basis: 'modelled',
    expert: (c) =>
      c.bandOutlook?.bands.length ? <LikelihoodHeatmap outlook={c.bandOutlook.bands} /> : null,
  },
  {
    id: 'esNowcast',
    credit: 'pskReporter',
    get title() {
      return t('connect.pane.esNowcast.title')
    },
    category: 'bands',
    basic: esNowcastLine,
    answer: true,
    basis: 'measured',
    expert: (c) => {
      // VHF openings → the cards; otherwise null so PaneFrame falls back to the (identical)
      // Basic season line — no duplicated empty state.
      const vhf = (c.prop?.openings ?? []).filter((o) =>
        ['6m', '4m', '2m', '70cm', '33cm', '23cm'].includes(o.band),
      )
      return vhf.length ? <OpeningStrip openings={vhf} onBandClick={c.toggleFocusBand} /> : null
    },
  },
  {
    id: 'measuredMuf',
    get title() {
      return t('connect.pane.measuredMuf.title')
    },
    category: 'spaceWx',
    basic: measuredMufLine,
    answer: true,
    basis: 'measured',
    expert: (c) => {
      const m = c.muf ?? []
      return m.length ? <MeasuredMuf stations={m} /> : null
    },
  },
  {
    id: 'chaseFeed',
    get title() {
      return t('connect.pane.chaseFeed.title')
    },
    category: 'activity',
    basic: chaseFeedLine,
    // The ranked "chase tonight" board: heard needs + on-air expeditions fused and
    // scored (need × openness × rarity × time-remaining). Basic = top-3 plain rows;
    // Expert = the full table. Nothing chase-worthy → the pane draws this basic() line.
    expert: (c) => <ChaseFeedPane ctx={c} />,
  },
  {
    id: 'satPasses',
    get title() {
      return t('connect.pane.satPasses.title')
    },
    category: 'activity',
    // Self-fetching pane (get_satellites) — the Basic line stays a static honest
    // hint because the data lives inside the component, not PaneContext; the component draws it.
    basic: () => t('connect.pane.satPasses.basic'),
    expert: () => <SatPassesPane />,
  },
  {
    id: 'rotor',
    get title() {
      return t('connect.pane.rotor.title')
    },
    category: 'station',
    basic: () => t('connect.pane.rotor.basic'),
    // Self-contained control surface — polls read_rotator while mounted and draws only this
    // Basic hint itself when NO rotator is configured. A configured rotator that cannot
    // report its position keeps the pane and its STOP button; the hint used to name the
    // ADVANCED external-rotctld field, which is not where a rotator is set up. Beside a cockpit it
    // also shows the call in that cockpit's log entry, its bearing and a Point (`entryCall`).
    expert: (c) => <RotorPane entryCall={c.entryCall} station={rotorStation(c)} />,
  },
  {
    id: 'amp',
    get title() {
      return t('connect.pane.amp.title')
    },
    category: 'station',
    // Station-device readout, the rotor's site-for-site shape. The Basic hint is
    // STATIC and names where the amplifier is configured, because the pane draws it (and no
    // readout) only when none is — a configured amplifier that has gone quiet keeps the pane, with '—'.
    //
    // ⛔ Its one control, Operate/Standby, stops nothing: an amplifier in standby does not
    // stop an over (the exciter keeps keying and the drive passes straight through). This pane
    // must never appear in any cockpit vocabulary or any sweep's `stopControls`. The button locks
    // on the radio's ON AIR answer (`radioOnAir`) as the cockpit header's strip does.
    basic: () => t('connect.pane.amp.basic'),
    expert: (c) => <AmpPane amp={c.amp} radioOnAir={c.radioOnAir} />,
  },
  {
    id: 'scope',
    get title() {
      return t('connect.pane.scope.title')
    },
    category: 'station',
    basic: () => t('connect.pane.scope.basic'),
    expert: () => (
      <MiniSpectrum
        height={120}
        idleHint={t('connect.pane.scope.idle')}
      />
    ),
  },
  {
    id: 'contests',
    get title() {
      return t('connect.pane.contests.title')
    },
    category: 'activity',
    // Self-fetching (get_contests) — Basic stays a static hint since the data
    // lives in the component, not PaneContext, which draws it (same pattern as Satellite Passes).
    basic: () => t('connect.pane.contests.basic'),
    expert: () => <ContestCalendarPane load={getContests} />,
  },
  {
    // AWARD PROGRESS — the Awards page's headline standings (DXCC, the Challenge, 5-Band DXCC, WAZ, WAS) as a
    // read-only box (AwardProgressPane). Self-fetching like Contests; it reads again when the log changes, in a
    // window that lends the log's tick.
    id: 'awards',
    get title() {
      return t('connect.pane.awards.title')
    },
    category: 'station',
    basic: () => t('connect.pane.awards.basic'),
    expert: (c) => <AwardProgressPane load={getAwards} tick={c.activation?.logTick} />,
  },
  {
    id: 'clock',
    get title() {
      return t('connect.pane.clock.title')
    },
    category: 'station',
    // Clock-derived, like the beacons: never gates on a feed and never returns null, so the
    // Basic line is only a description.
    basic: () => t('connect.pane.clock.basic'),
    expert: (c) => <ClockPane myGrid={c.myGrid} />,
  },
  {
    // THE SPOTS BOX — the Spots board itself, with the window's own Spots wiring (SpotsBox). A
    // window with no Spots board to lend (the wall display) gets the Basic line, and no Work.
    id: 'spots',
    get title() {
      return t('connect.pane.spots.title')
    },
    category: 'activity',
    basic: () => t('connect.pane.spots.basic'),
    expert: (c) => (c.spotsFeed ? <SpotsBox feed={c.spotsFeed} /> : null),
  },
  {
    // THE POTA/SOTA BOX — the POTA/SOTA board itself as a box (`pane`): its list, filters, sort and
    // HUNT, with the window's own hunt wiring. Self-fetching, as the view is. No wiring ⇒ Basic.
    id: 'pota',
    title: OTA_BOX_TITLE,
    category: 'activity',
    basic: () => t('connect.pane.pota.basic'),
    expert: (c) =>
      c.otaBoard ? (
        <PotaSotaView snap={c.otaBoard.snap} onHunt={c.otaBoard.onHunt} onSnap={c.otaBoard.onSnap} pane />
      ) : null,
  },
  {
    // THE NEEDED BOX — the Needed board itself, with the window's own Needed wiring (NeededBox). In the
    // Spots and POTA/SOTA boxes' group. A window with none to lend gets the Basic line, and no Work.
    id: 'needed',
    get title() {
      return t('connect.pane.needed.title')
    },
    category: 'activity',
    basic: () => t('connect.pane.needed.basic'),
    expert: (c) => (c.neededBoard ? <NeededBox board={c.neededBoard} /> : null),
  },
  {
    // THE OPERATORS BOX — who is at the key and each operator's contacts, points and last hour, off the
    // running contest (ContestOperators). With no contest running, its one line says so.
    id: 'operators',
    get title() {
      return t('connect.pane.operators.title')
    },
    category: 'activity',
    basic: () => t('connect.pane.operators.basic'),
    expert: (c) => (c.fieldDay ? <OperatorsBox fieldDay={c.fieldDay} /> : null),
  },
  {
    // THE ACTIVATION BOX — the activator's pane (ActivationPane): each park's count today, park to
    // park, the rate and this activation's contacts. With none running, its one line says so. A window
    // with no activation to lend (the TV page, the hosted page) gets the Basic line.
    id: 'activation',
    get title() {
      return t('connect.pane.activation.title')
    },
    category: 'activity',
    basic: () => t('connect.pane.activation.basic'),
    expert: (c) => (c.activation ? <ActivationPane act={c.activation.act} logTick={c.activation.logTick} /> : null),
  },
  {
    // PATH OVER THE DAY — the selected station's band × UTC-hour strip, both routes, the route the
    // model favours each hour, the MUF ceiling and the Kp ribbon (PathDayStrip). Its hours scrub the
    // map. No selection, or no day from the shack, and it draws its one line.
    id: 'pathDay',
    get title() {
      return t('connect.pane.pathDay.title')
    },
    category: 'bands',
    basic: () => t('connect.pane.pathDay.basic'),
    expert: (c) => (
      <PathDayPane pred={c.selectedCall ? c.pathPred : null} scrub={c.dayScrub?.hour ?? null} onScrub={c.onDayScrub} />
    ),
  },
  {
    // PATHS TO THE REGIONS — the same strip for the fixed DX regions (self-fetching get_path_regions,
    // which the shack keeps six hours), ordered by the operator's needs and contacts there.
    id: 'pathRegions',
    get title() {
      return t('connect.pane.pathRegions.title')
    },
    category: 'bands',
    basic: () => t('connect.pane.pathRegions.basic'),
    expert: (c) => (
      <PathRegionsPane
        needs={c.needAlerts}
        scrub={c.dayScrub?.hour ?? null}
        onScrub={c.onDayScrub}
        myGrid={c.myGrid}
        engine={c.bandOutlook?.engine}
        stationPowerW={c.stationPowerW}
        antGainDbi={c.antGainDbi}
      />
    ),
  },
  {
    // BEST TIMES — a call box and the answer for that call: now, the next best windows over the day,
    // the week's Kp warnings, what it rests on, and a band × UTC-hour chart (BestTimesPane, which
    // asks get_best_times itself). It follows its own box and a call menu's Best times item, never the
    // selection. Nothing on it transmits, tunes or works the station.
    id: 'bestTimes',
    get title() {
      return t('connect.pane.bestTimes.title')
    },
    category: 'bands',
    basic: () => t('connect.pane.bestTimes.basic'),
    expert: (c) => (
      <BestTimesPane units={c.units} spots={c.spotsFeed?.rows} radioMode={radioModeOf(c.otaBoard?.snap)} />
    ),
  },
  {
    // REACH BY BAND — where the first hop from the grid lands on each band and the skip zone it passes
    // over (features/conditions/reach), the panel behind the map's Reach from here rings. With no grid
    // or no sounder it says so itself. A band's name focuses that band, as a band tile does.
    id: 'reach',
    get title() {
      return t('connect.pane.reach.title')
    },
    category: 'bands',
    basic: () => t('connect.pane.reach.basic'),
    answer: reachAnswer,
    basis: 'modelled',
    expert: (c) => <ReachPane ctx={c} />,
  },
  {
    // THE RATE BOX — the running contest's rate: is it holding, the contest strip's own score line, the
    // scoreboard's readings and the last two hours in ten-minute bars (RatePane). With no contest running, or
    // in a window with none to lend, it returns no panel and the frame draws its one line.
    id: 'contestRate',
    get title() {
      return t('connect.pane.contestRate.title')
    },
    category: 'activity',
    basic: () => t('connect.pane.contestRate.basic'),
    answer: (c) => rateAnswer(c),
    basis: 'measured',
    expert: (c) => (c.fieldDay ? <RatePane fieldDay={c.fieldDay} /> : null),
  },
  {
    // AVAILABLE NOW — what the spots would add to the running contest: per band the stations not yet worked
    // and the multipliers they would give, the richest band marked, and the stations that would add a
    // multiplier (AvailablePane). It tunes and works nothing. With no contest running, or in a window with no
    // spot list to lend, it returns no panel and the frame draws its one line.
    id: 'contestMults',
    get title() {
      return t('connect.pane.contestMults.title')
    },
    category: 'activity',
    basic: () => t('connect.pane.contestMults.basic'),
    answer: availableAnswer,
    basis: 'measured',
    expert: (c) => (c.fieldDay && c.spotsFeed ? <AvailablePane ctx={c} /> : null),
  },
  {
    // THE PASS TIME LINE — every pass of the next eight hours as a bar on one line of time, the next pass said
    // first (SatTimelinePane). Self-fetching like Satellite Passes, so its one line is a static description,
    // which the component draws itself when it has nothing. It holds no control.
    id: 'satTimeline',
    get title() {
      return t('connect.pane.satTimeline.title')
    },
    category: 'activity',
    basic: () => t('connect.pane.satTimeline.basic'),
    expert: () => <SatTimelinePane />,
  },
  {
    // THE NEXT PASS — the pass time line's first row: its countdown, how high it gets, where it rises and sets,
    // and its track across the sky (SatNextPane). Self-fetching, so its one line is a static description the
    // component draws itself when nothing is coming. It holds no control.
    id: 'satNext',
    get title() {
      return t('connect.pane.satNext.title')
    },
    category: 'activity',
    basic: () => t('connect.pane.satNext.basic'),
    expert: () => <SatNextPane />,
  },
  {
    // COMING UP — each band's next opening or closing in the band model's forecast, soonest first, the next
    // change said first (ComingPane). The 24h Band×Hour box's own forecast, so it is marked modelled. With no
    // forecast from the station yet it returns no panel and the frame draws its one line.
    id: 'coming',
    get title() {
      return t('connect.pane.coming.title')
    },
    category: 'bands',
    basic: () => t('connect.pane.coming.basic'),
    answer: comingAnswer,
    basis: 'modelled',
    expert: (c) => (c.bandOutlook?.bands.length ? <ComingPane ctx={c} /> : null),
  },
  {
    // THE BAND LADDER — 10 m, 6 m, 2 m and 70 cm against the five ways a VHF band opens, each cell saying what
    // it rests on (BandLadderPane). It mixes what was heard with the season, the model and the calendar, so it
    // carries no measured/modelled mark: each cell says which it is. No live snapshot: its one line.
    id: 'bandLadder',
    get title() {
      return t('connect.pane.bandLadder.title')
    },
    category: 'bands',
    basic: () => t('connect.pane.bandLadder.basic'),
    answer: ladderAnswer,
    expert: (c) => (c.prop && c.prop.source !== 'offline' ? <BandLadderPane ctx={c} /> : null),
  },
  {
    // FREQUENCIES WITH DOPPLER — for the next pass, where to listen and transmit at its rise, its closest
    // approach and its set (SatDopplerPane). Self-fetching, so its one line is a static description the
    // component draws itself when it has nothing. It tunes nothing and holds no control.
    id: 'satDoppler',
    get title() {
      return t('connect.pane.satDoppler.title')
    },
    category: 'activity',
    basic: () => t('connect.pane.satDoppler.basic'),
    expert: () => <SatDopplerPane />,
  },
  {
    // HEARD NEAR YOU — the stations a receiver close to the grid is copying, each with who has it and how far
    // that receiver is (HeardNearPane; the list is the station's, on the snapshot). A call selects that
    // station; nothing on it tunes or works one. No live snapshot, no grid or no feed: its one line.
    id: 'heardNear',
    credit: 'pskReporter',
    get title() {
      return t('connect.pane.heardNear.title')
    },
    category: 'activity',
    basic: () => t('connect.pane.heardNear.basic'),
    answer: heardNearAnswer,
    basis: 'measured',
    expert: (c) => (heardNearAnswer(c) != null ? <HeardNearPane ctx={c} /> : null),
  },
  {
    // NEXT HOUR BY AREA — the Open Spotting Network's measured chance that each band is open between the
    // operator's area and each far one (OsnBandsPane). Self-fetching, as the next two are, so each draws its
    // own one line when it has no figures, and the credit under the figures is the server's own.
    id: 'osnBands',
    get title() {
      return t('connect.pane.osnBands.title')
    },
    category: 'bands',
    basic: () => t('osn.bands.basic'),
    expert: (c) => <OsnBandsPane ctx={c} />,
  },
  {
    // ENTITIES HEARD HERE — the DXCC entities receivers in the operator's area are hearing (OsnDxccPane),
    // marked against the log on this computer. It names no station and works none.
    id: 'osnDxcc',
    get title() {
      return t('connect.pane.osnDxcc.title')
    },
    category: 'activity',
    basic: () => t('osn.dxcc.basic'),
    expert: (c) => <OsnDxccPane ctx={c} />,
  },
  {
    // WHO MAY HEAR ME — the forecast beside Getting Out's measurement (OsnReachPane), for the band on screen.
    id: 'osnReach',
    get title() {
      return t('connect.pane.osnReach.title')
    },
    category: 'activity',
    basic: () => t('osn.reach.basic'),
    expert: (c) => <OsnReachPane ctx={c} />,
  },
]

export const PANE_BY_ID = new Map<PaneId, PaneDef>(PANES.map((p) => [p.id, p]))
export function paneById(id: PaneId): PaneDef | undefined {
  return PANE_BY_ID.get(id)
}

/** Structural invariants (exercised by panes.test.ts so a malformed registry fails CI). */
export function validatePaneRegistry(): string[] {
  const errs: string[] = []
  const seen = new Set<PaneId>()
  for (const p of PANES) {
    if (seen.has(p.id)) errs.push(`duplicate pane ${p.id}`)
    seen.add(p.id)
  }
  for (const id of PANE_IDS) if (!seen.has(id)) errs.push(`PANE_IDS has ${id} but PANES does not`)
  return errs
}

/** The selected station as the Rotor box's bearing-only face draws it: its call, the short-path bearing and the
 *  distance from your grid to its grid. Null without both grids. */
function rotorStation(c: PaneContext): RotorStation | null {
  const call = c.selectedCall
  const me = gridToLatLon(c.myGrid)
  const there = c.selGrid ? gridToLatLon(c.selGrid) : null
  if (!call || !me || !there) return null
  return { call, deg: bearingDeg(me, there), km: haversineKm(me, there), grid: c.selGrid }
}
