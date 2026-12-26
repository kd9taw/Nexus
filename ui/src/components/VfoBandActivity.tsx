// BAND ACTIVITY ON A VFO'S BAND DISPLAY (the Phone and CW screens) — the band-plan bar under a dial's digits, with
// the band's spotted stations drawn over it as markers at their frequencies, each in the colour the Band
// activity strip gives that station (components/BandStrip `spotFlag`: the need tiers, the dim POTA colour,
// the type and beacon badges, the contest marks, a program's spot dotted).
//
// WHAT IT GUARANTEES
//   · THE SAME CLICK. A marker calls the handler the strip's flag called, unchanged: `onWorkSpot` for a
//     cluster spot, `onTciSpot` (it only tunes) for a program's spot, never the other.
//   · THE BAR STAYS READABLE. The markers stand in a lane of their own on top of the bar, so the three
//     segments keep their tints and their printed names; the dial's caret runs through both.
//   · NEVER UNREADABLE. Stations closer together than a marker's width stand as one marker with their
//     count, in the colour of the most wanted among them; it opens a list of them, the needed ones first,
//     each working its own station. So the lane holds a bounded number of buttons however busy the band
//     is, and the list is no taller than the window (it scrolls).
//   · THE SAME PARTS ON EVERY BAND: the lane, the bar, the line under it. A band the plan table does not
//     cover (6 m, 2 m) is drawn across its own edges with its stations; off the ham bands the lane is
//     empty and the bar says so. So a band change never changes the display's height.
//   · THE KEYBOARD. The lane is one Tab stop; Left and Right (Home, End) move along the markers and Enter
//     is the click. The station under the pointer or the keyboard is spelled out in the line under the bar.
//   · VFO B's DISPLAY IS VFO B's BAND: where the rig transmits in split, when that is another band.
//   · ON CW THE DISPLAY IS THE CW SEGMENT while that dial is in it (as the CW Band activity strip was), so the
//     CW stations have the display's whole width; tuned above it, the display is the whole band again.
//     A CW station above the segment is kept and counted: it stands at the display's upper edge.
//   · NOTHING HERE TRANSMITS. A marker tunes and fills the log, as the strip's flag did.
//
// The band and mode names, the frequencies and a spot's own words are not catalogue strings (BandStrip's
// header says which and why); every other word comes from the catalogue, through keys the strip already has.
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type { AppSnapshot, FieldDayStatus, NeedTag, RadioStatus, SpotRow } from '../types'
import { bandLabelForMhz, bandRangeForLabel } from '../band'
import { useWheelTune } from '../useWheelTune'
import { wheelDialOf } from '../wheelTuningPolicy'
import { useContestSpotMarker } from '../features/contestSpotMarks'
import { usePrivilegeSpans } from '../spectrum/usePrivilegeSpans'
import { BandPlanBar } from '../features/widgets/radio/BandPlanBar'
import { bandPlanFor } from '../features/widgets/radio/bandPlan'
import { useStationPlanLines } from '../features/widgets/radio/RadioWidgets'
import { t } from '../i18n'
import { useLocale } from '../i18n/useLocale'
import { spotFlag } from './BandStrip'
import { useWatchMatch } from '../watchlist'
import { LEGEND_NEEDS, SpotLegend } from './SpotLegend'
import { Menu } from './ui/Menu'
import { clearOfStops, stopBoxes } from './ui/menuClear'
import { txOtherDialWords } from '../features/txOtherDial'

/** Stations nearer than this (px along the bar) stand as one marker with a count. */
export const MARKER_GAP_PX = 18
/** The lane's width where it cannot be measured (before the first layout; a test host). */
const UNMEASURED_PX = 320

/** The stations of one marker: one, or several too close together to tell apart. `at` is where it stands,
 *  as a fraction of the band. */
export interface MarkerGroup<T> {
  at: number
  members: T[]
}

/** The markers for `spots` (each with its place along the band, 0 to 1) on a lane `widthPx` wide: in
 *  frequency order, a station joining the marker before it while it stands within `gapPx` of that
 *  marker's first station. */
export function groupMarkers<T>(spots: readonly T[], frac: (s: T) => number, widthPx: number, gapPx = MARKER_GAP_PX): MarkerGroup<T>[] {
  const out: MarkerGroup<T>[] = []
  let first = -Infinity
  for (const s of [...spots].sort((a, b) => frac(a) - frac(b))) {
    const x = frac(s) * widthPx
    const last = out[out.length - 1]
    if (last && x - first < gapPx) last.members.push(s)
    else {
      out.push({ at: 0, members: [s] })
      first = x
    }
  }
  // One station stands at its own frequency. Several stand at the middle of the `gapPx` they were gathered
  // from, so two counted markers side by side never overlap, whatever their stations' spread (a single
  // station's pin right beside a counted marker may touch it by a pixel or two).
  for (const g of out) g.at = g.members.length === 1 || widthPx <= 0 ? frac(g.members[0]) : Math.min(1, frac(g.members[0]) + gapPx / 2 / widthPx)
  return out
}

/** How wanted a need is, for a marker of several stations: the legend's own order, most wanted first. */
const rank = (need: NeedTag | undefined) => {
  const i = need ? LEGEND_NEEDS.indexOf(need) : -1
  return i < 0 ? LEGEND_NEEDS.length : i
}

/** The colour key, under its button. Portaled to the document, so no panel or board cell can clip it; it
 *  re-applies the app's zoom as every portaled surface does. A press outside it, a scroll or a resize closes it.
 *  Like every menu it stands clear of the stop controls (ui/menuClear.ts): whole, past Stop TX, never over it. */
function LegendPopover({ anchor, onClose }: { anchor: HTMLElement; onClose: () => void }) {
  const el = useRef<HTMLDivElement | null>(null)
  const [at, setAt] = useState<{ top: number; right: number; maxWidth: number } | null>(null)
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect()
    const own = el.current?.getBoundingClientRect()
    const h = own?.height ?? 0
    const w = own?.width ?? 0
    // Under the button; above it where the window has no room below.
    const above = r.bottom + 4 + h > window.innerHeight - 8 && r.top - 4 - h >= 8
    const right = Math.max(8, window.innerWidth - r.right)
    // It has no scroll of its own, so it is never capped (its least is the whole of it): it moves, whole.
    const clear = clearOfStops({
      side: above ? 'top' : 'bottom', trigger: r, left: window.innerWidth - right - w, width: w, height: h, offset: 4, top: 0,
      stops: stopBoxes(el.current), win: { width: window.innerWidth, height: window.innerHeight }, floor: h, least: h,
    })
    setAt({ top: clear.top, right: window.innerWidth - clear.left - w, maxWidth: Math.max(160, window.innerWidth - 16) })
    const outside = (e: Event) => {
      if (e.target instanceof Node && (anchor.contains(e.target) || el.current?.contains(e.target))) return
      onClose()
    }
    window.addEventListener('resize', onClose)
    document.addEventListener('scroll', onClose, true)
    document.addEventListener('pointerdown', outside, true)
    return () => {
      window.removeEventListener('resize', onClose)
      document.removeEventListener('scroll', onClose, true)
      document.removeEventListener('pointerdown', outside, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor])
  return createPortal(
    <div ref={el} className="ui-menu vfo-act-legend" style={{ position: 'fixed', top: at?.top ?? 0, right: at?.right ?? 0, maxWidth: at?.maxWidth, visibility: at ? undefined : 'hidden' }}>
      <div style={{ zoom: 'var(--ui-zoom, 1)' }}>
        <SpotLegend />
      </div>
    </div>,
    document.body,
  )
}

const SSB = 'SSB'
const CW = 'CW'

interface Props {
  radio: RadioStatus
  /** Which spots are drawn: the Phone screen's voice spots (the default), or the CW screen's. */
  spotMode?: 'Phone' | 'CW'
  /** VFO B's display: the band is where the rig transmits in split, and it has no controls of its own. */
  sub?: boolean
  /** Draw the markers (the ⊞ Panels tick for Band activity, and a host that can work a spot). */
  markers: boolean
  spots: SpotRow[]
  tciSpots?: SpotRow[]
  /** ⛔ A click on a program's spot: it only tunes. Never `onWorkSpot`. */
  onTciSpot?: (s: SpotRow) => void
  needByCall?: Map<string, NeedTag>
  typeByCall?: Map<string, 'Pota' | 'Sota' | 'Dxped'>
  /** Work a spotted station: the Band activity strip's own handler. */
  onWorkSpot?: (s: SpotRow) => void
  fieldDay?: FieldDayStatus | null
  /** The band map in its own window (VFO A's display carries the button). */
  onPopOut?: () => void
  /** Wheel tuning over the display (VFO A's), as the strip had it. */
  tuneEnabled?: boolean
  stepHz?: number
  wheelSensitivity?: number
  onSnap?: (s: AppSnapshot) => void
}

export function VfoBandActivity({ radio, spotMode = 'Phone', sub = false, markers, spots, tciSpots, onTciSpot, needByCall, typeByCall, onWorkSpot, fieldDay, onPopOut, tuneEnabled, stepHz, wheelSensitivity, onSnap }: Props) {
  const lines = useStationPlanLines()
  const lockWords = txOtherDialWords(radio)
  const privileges = usePrivilegeSpans(radio.operatingMode, true)
  const marker = useContestSpotMarker(fieldDay)
  const watchOf = useWatchMatch()
  const splitTx = radio.splitTxMhz ?? null
  const modeLabel = spotMode === 'CW' ? CW : SSB
  // VFO B's band: where the rig transmits in split. With no split, or a transmit frequency off the band
  // plan, there is no second band to show and it is the dial's.
  const band = (sub && splitTx != null && bandLabelForMhz(splitTx)) || radio.band
  const whole = lines ? bandPlanFor(band, lines) : null
  // A band the plan table does not cover: its own edges, as the Band activity strip drew it.
  const range = whole ?? bandRangeForLabel(band)
  // CW: the band's CW segment alone while this dial is in it; the whole band otherwise.
  const here = sub && splitTx != null ? splitTx : radio.dialMhz
  const cwSeg = spotMode === 'CW' ? whole?.segments.find((s) => s.kind === 'cw' && here >= s.lo && here <= s.hi) : undefined
  const plan = range ? { lo: cwSeg?.lo ?? range.lo, hi: cwSeg?.hi ?? range.hi } : null

  const box = useRef<HTMLDivElement | null>(null)
  const lane = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = lane.current
    if (!el) return
    const read = () => setWidth(el.clientWidth)
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [markers])
  useWheelTune(box, { dialMhz: radio.dialMhz, dialOf: wheelDialOf(radio), sideband: radio.sideband || 'USB', enabled: !sub && tuneEnabled === true, stepHz: stepHz ?? 1000, sensitivity: wheelSensitivity, onSnap })

  // The station under the pointer or the keyboard, spelled out in the line under the bar.
  const [hot, setHot] = useState<string | null>(null)
  // The lane's one Tab stop: the marker the keyboard was last on (by its key), else the first.
  const [stop, setStop] = useState<string | null>(null)
  const [legend, setLegend] = useState(false)
  const legendBtn = useRef<HTMLButtonElement | null>(null)

  // Every station of this band and mode, as the strip counted them: one outside what is drawn (CW zoomed to
  // its segment, a station above it) stands at the edge it is beyond. Worked out again only when the spots or
  // what colours them changed, not on each snapshot poll that renders the dial (#611): the feed keeps twenty
  // minutes of spots, and each flag spells its tooltip out.
  const drawn = markers && plan != null
  const locale = useLocale()
  const { onBand, flags } = useMemo(() => {
    const onBand = drawn ? [...spots, ...(tciSpots ?? [])].filter((s) => s.mode === spotMode && s.band === band) : []
    return { onBand, flags: onBand.map((s) => ({ s, ...spotFlag(s, { needByCall, typeByCall, marker, watchOf }) })) }
    // `locale`: the tooltips are spelled in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawn, spots, tciSpots, spotMode, band, needByCall, typeByCall, marker, watchOf, locale])

  if (!lines) return null

  const groups = plan ? groupMarkers(flags, (f) => Math.min(1, Math.max(0, (f.s.freqMhz - plan.lo) / (plan.hi - plan.lo))), width || UNMEASURED_PX) : []
  const act = (s: SpotRow) => {
    // ⛔ A program's spot only tunes: never the Work, whatever it names.
    if (s.tci != null) onTciSpot?.(s)
    else onWorkSpot?.(s)
  }
  const keys = groups.map((g) => g.members[0].key)
  const tabStop = stop != null && keys.includes(stop) ? stop : keys[0]
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'Home' ? -Infinity : e.key === 'End' ? Infinity : 0
    if (!step) return
    const all = [...(lane.current?.querySelectorAll<HTMLButtonElement>('.vfo-act-mark') ?? [])]
    const from = all.indexOf(document.activeElement as HTMLButtonElement)
    if (from < 0) return
    e.preventDefault()
    const to = all[Math.max(0, Math.min(all.length - 1, from + step))]
    to.focus({ preventScroll: true })
    to.scrollIntoView?.({ block: 'nearest' })
  }

  const count =
    !plan ? t('bandStrip.offPlan', { band: band || '—' })
    : !markers ? ''
    : onBand.length > 0 ? t('bandStrip.count', { count: onBand.length, mode: modeLabel, band })
    : t('bandStrip.empty.none', { mode: modeLabel, band })

  return (
    <div ref={box} className="vfo-act" data-lane={markers ? '' : undefined}>
      {markers && (
        <div
          ref={lane}
          className="vfo-act-lane"
          role="group"
          aria-label={`${t('phone.pane.bandActivity.title')}: ${count}`}
          title={!plan ? undefined : !sub && tuneEnabled === true ? t('bandStrip.track.title.tunable', { band, lo: plan.lo.toFixed(3), hi: plan.hi.toFixed(3) }) : t('bandStrip.track.title', { band, lo: plan.lo.toFixed(3), hi: plan.hi.toFixed(3) })}
          onKeyDown={onKey}
        >
          {groups.map((g) => {
            const lead = g.members[0]
            const left = `${(g.at * 100).toFixed(4)}%`
            const lean = g.at > 0.75 ? ' lean-left' : g.at < 0.25 ? ' lean-right' : ''
            const focus = { tabIndex: lead.key === tabStop ? 0 : -1, onFocus: () => setStop(lead.key) }
            if (g.members.length === 1) {
              const f = lead
              const name = [f.s.call, ...f.markWords].join(' · ')
              return (
                <button
                  key={f.key}
                  type="button"
                  className={`vfo-act-mark${f.needCls}${f.dimCls}${f.program != null ? ' from-tci' : ''}${f.mark?.dupe ? ' contest-dupe' : ''}${f.multTag ? ' is-mult' : ''}${lean}`}
                  style={{ left, opacity: f.opacity, ...f.watchStyle }}
                  title={f.tip}
                  aria-label={name}
                  {...focus}
                  onFocus={() => {
                    focus.onFocus()
                    setHot(f.detail)
                  }}
                  onBlur={() => setHot(null)}
                  onMouseEnter={() => setHot(f.detail)}
                  onMouseLeave={() => setHot(null)}
                  onClick={() => act(f.s)}
                >
                  <span className="vfo-act-pin" />
                  {f.beacon && <span className={`vfo-act-type spot-type-badge ${f.beacon.cls}`}>{f.beacon.ch}</span>}
                  {f.badge && <span className={`vfo-act-type spot-type-badge ${f.badge.cls}`}>{f.badge.ch}</span>}
                  <span className="vfo-act-call mono">
                    {f.s.call}
                    {f.source && <span className="spot-type-badge type-tci">{f.source}</span>}
                  </span>
                </button>
              )
            }
            // Several stations in one marker's width: their count, in the colour of the most wanted.
            const top = [...g.members].sort((a, b) => rank(a.need) - rank(b.need))[0]
            const calls = g.members.map((m) => m.s.call).join(' · ')
            const words = `${g.members.length} · ${calls}`
            return (
              <Menu
                key={`${lead.key}+`}
                className="vfo-act-menu"
                trigger={
                  <button
                    type="button"
                    className={`vfo-act-mark is-cluster${top.needCls}${top.dimCls}${lean}`}
                    style={{ left, opacity: Math.max(...g.members.map((m) => m.opacity)), ...top.watchStyle }}
                    title={words}
                    aria-label={words}
                    {...focus}
                    onFocus={() => {
                      focus.onFocus()
                      setHot(words)
                    }}
                    onBlur={() => setHot(null)}
                    onMouseEnter={() => setHot(words)}
                    onMouseLeave={() => setHot(null)}
                  >
                    <span className="vfo-act-pin">{g.members.length}</span>
                  </button>
                }
                // The needed stations first, most wanted on top (the sort keeps the rest in frequency order), each
                // row with its need colour beside the call.
                items={[...g.members]
                  .sort((a, b) => rank(a.need) - rank(b.need))
                  .map((m) => ({ label: m.s.call, icon: <span className={`vfo-act-dot${m.needCls}${m.dimCls}`} style={m.watchStyle} />, hint: m.detail.slice(m.s.call.length).replace(/^ · /, ''), title: m.tip, onSelect: () => act(m.s) }))}
              />
            )
          })}
        </div>
      )}
      <BandPlanBar
        band={band}
        lines={lines}
        dialMhz={radio.dialMhz}
        txMhz={splitTx}
        privileges={privileges}
        view={cwSeg ? plan : null}
        range={range}
        dialBlocked={!sub && !radio.txAllowed}
        dialTitle={sub ? undefined : radio.txAllowed ? t('bandStrip.dial.title', { freq: radio.dialMhz.toFixed(3) }) : lockWords ? `${t('bandStrip.dial.title', { freq: radio.dialMhz.toFixed(3) })}\n${lockWords}` : t('bandStrip.dial.title.blocked', { freq: radio.dialMhz.toFixed(3) })}
      />
      {markers && (
        <div className="vfo-act-foot">
          <span className="vfo-act-read" data-hot={hot != null ? '' : undefined}>
            {hot ?? count}
          </span>
          {!sub && (
            <button ref={legendBtn} type="button" className={`bandstrip-legend-toggle${legend ? ' on' : ''}`} onClick={() => setLegend((v) => !v)} onKeyDown={(e) => e.key === 'Escape' && setLegend(false)} title={t('bandStrip.legend.title')} aria-pressed={legend}>
              {t('bandStrip.legend.label')}
            </button>
          )}
          {!sub && onPopOut && (
            <button type="button" className="bandstrip-popout" onClick={onPopOut} title={t('bandStrip.popout.title')}>
              {t('bandStrip.popout.label')}
            </button>
          )}
          {legend && legendBtn.current && <LegendPopover anchor={legendBtn.current} onClose={() => setLegend(false)} />}
        </div>
      )}
    </div>
  )
}
