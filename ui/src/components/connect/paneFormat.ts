// Connect pane formatting — the shared helpers (moved verbatim from ConnectView) plus
// the Basic-view projections. CRITICAL: each *Line reads ONLY the same DTO fields its
// Expert render consumes, so Basic is a pure projection of the same data, never a
// second heuristic. Pure (no JSX) → node-testable.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every line here
// used to be assembled from fragments; each is ONE catalog sentence now, with the data
// interpolated. What stays in the code is the data itself — band and mode names, bearings,
// distances, MUF and beacon frequencies, octants, SFI/Kp, hours in Z — and every word the
// BACKEND supplies: the advisory headline, the workability, the dual-state word, the Kp
// impact sentence, the insight text and the getting-out direction summary. Those are values
// here and are translated in phase 3, at their source.
import { modeClassOf } from '../../features/needs'
import { t } from '../../i18n'
import { beaconsNow, beaconHeard } from '../../features/beacons'
import { isEsSeason } from '../../features/es'
import { nextTerminatorMs } from '../../mapGeo'
import {
  gridToLatLon,
  haversineKm,
  bearingDeg,
  azimuthLabel,
  azimuthTo,
  backendAzimuth,
  type Azimuth,
} from '../../grid'
import { fmtDistanceKm } from '../../units'
import { utcHourUnix, zonePair } from '../../features/zoneTime'
import { bandWordState, dualStateLabel, kpImpact, sortInsights, wxUsable } from '../../propViz'
import { buildChaseTargets, chaseSummaryLine } from '../../features/chase'
import { buildChaseFeed, chaseFeedLine as feedSummary } from '../../features/chaseFeed'
import { fmtSinceUtc, getoutSummary } from '../../features/getout'
import { standingWords } from '../../openingAlert'
import type { OpeningView, PropagationSnapshot } from '../../types'
import type { PaneContext } from './paneContext'

/** Need tag → the chip vocabulary (canonical record in features/needVisuals). */
export { NEED_CHIP } from '../../features/needVisuals'

export function provLabel(
  source: PropagationSnapshot['source'],
  asOf: number,
): { label: string; cls: string } {
  if (source === 'live') return { label: t('connect.prov.live'), cls: 'live' }
  if (source === 'partial') return { label: t('connect.prov.partial'), cls: 'partial' }
  if (source === 'cached') {
    const m = Math.max(0, Math.round((Date.now() / 1000 - asOf) / 60))
    return { label: t('connect.prov.cached', { mins: m }), cls: 'cached' }
  }
  return { label: t('connect.prov.offline'), cls: 'offline' }
}

/** A DXpedition's announced modes → its work-routing mode (CW-only → CW, voice-only →
 *  SSB, mixed/unknown → null = digital default). Mirrors MapView's rule. */
export function dxpedWorkMode(modes?: string[]): string | null {
  if (!modes || modes.length === 0) return null
  const classes = new Set(modes.map((m) => modeClassOf(m)))
  if (classes.size === 1) {
    if (classes.has('CW')) return 'CW'
    if (classes.has('Phone')) return 'SSB'
  }
  return null
}

// ---- Basic sentence projections (one plain operator line; null-safe = empty/loading) ----

export function advisoryLine(c: PaneContext): string {
  if (!c.prop) return t('connect.basic.loading')
  // offline = an honest no-live-data snapshot (no/invalid call OR feeds unreachable); the
  // remedy isn't always "set your callsign", so keep it neutral + always accurate.
  if (c.prop.source === 'offline') return t('connect.basic.offline')
  return c.prop.advisory.headline // headline IS the plain verdict
}

/** Chase — how many needed stations are being heard, and how many are workable right now. */
export function chaseLine(c: PaneContext): string {
  return chaseSummaryLine(buildChaseTargets(c.needAlerts, c.bandOutlook, Date.now()))
}

/** Chase Feed — the ranked fusion of heard needs + on-air expeditions. */
export function chaseFeedLine(c: PaneContext): string {
  return feedSummary(
    buildChaseFeed(
      c.needAlerts,
      c.bandOutlook,
      c.prop && c.prop.source !== 'offline' ? c.prop.dxpeditions : null,
      c.dxpedWindows,
      Date.now(),
    ),
  )
}

export function bandAdvisorLine(c: PaneContext): string {
  if (c.prop?.source === 'offline') return t('connect.basic.bandAdvisor.offline')
  const bands = c.prop?.advisory.bands ?? []
  // Project through the SAME dual-state word the BandAdvisor shows (modeled-open beats a
  // silent observed tier), so Basic never reads "Quiet"/"Closed" while the advisor says
  // "Open" — the false-dead-band bug the A1 dual-state work fixed.
  // A band with no model word that nobody heard is unknown, never the open one: with no band
  // known open and none known closed, the line says so rather than naming a band.
  const state = (x: (typeof bands)[number]) => bandWordState(dualStateLabel(x.modeled, x.tier).word)
  const b =
    bands.find((x) => state(x) === 'open' || state(x) === 'marginal') ?? bands.find((x) => state(x) === 'closed')
  if (!b) return bands.length ? t('connect.basic.bandAdvisor.unknown') : t('connect.basic.bandAdvisor.none')
  const word = dualStateLabel(b.modeled, b.tier).word
  // Two whole sentences: naming the region it is best TO is a different statement.
  return b.bestRegion
    ? t('connect.basic.bandAdvisor.bestRegion', {
        band: b.band,
        region: b.bestRegion.region,
        word,
      })
    : t('connect.basic.bandAdvisor.best', { band: b.band, word })
}

/** The bands a board's question is about, by the board's intent. A chase is for the award, and 60 m
 *  earns no DXCC credit; a contest is run on the contest bands (no WARC band, no 60 m); the 6 m/VHF
 *  board is about VHF. Every other board: any band. */
export function bandsOfIntent(intent: PaneContext['intent'] | undefined): (band: string) => boolean {
  if (intent === 'dx') return (b) => b !== '60m'
  if (intent === 'contest') return (b) => !['60m', '30m', '17m', '12m'].includes(b)
  if (intent === 'vhf') return (b) => ['6m', '4m', '2m', '70cm', '33cm', '23cm'].includes(b)
  return () => true
}

/** The band boxes' answer: the best band now AMONG THE BANDS THE BOARD IS ABOUT, as one whole
 *  sentence per state (open, marginal; with the region it is best to when one is known), so no
 *  English state word is glued into a translated sentence. Null with no live band data: the box
 *  then shows its instrument alone. */
export function bandAnswer(c: PaneContext): string | null {
  if (!c.prop || c.prop.source === 'offline') return null
  const mine = bandsOfIntent(c.intent)
  const bands = c.prop.advisory.bands.filter((x) => mine(x.band))
  if (bands.length === 0) return null
  const state = (x: (typeof bands)[number]) => bandWordState(dualStateLabel(x.modeled, x.tier).word)
  const b = bands.find((x) => state(x) === 'open') ?? bands.find((x) => state(x) === 'marginal')
  if (!b) return bands.every((x) => state(x) === 'unknown') ? null : t('connect.answer.band.none')
  const region = b.bestRegion?.region
  if (state(b) === 'open') return region ? t('connect.answer.band.openRegion', { band: b.band, region }) : t('connect.answer.band.open', { band: b.band })
  return region ? t('connect.answer.band.marginalRegion', { band: b.band, region }) : t('connect.answer.band.marginal', { band: b.band })
}

/** The entity name the selection headlines with — spot, then DXpedition, then the
 * heard station's country. One definition so the card and this module's text mirror
 * can never name different places (and so the heading below matches whichever it is). */
export function selectionEntity(c: PaneContext): string | null {
  return c.selSpot?.entity ?? c.selDxped?.entity ?? c.selStation?.country ?? null
}

/**
 * The beam heading for whatever is selected, or null.
 *
 * Three sources in the same precedence as the name above, because the three kinds of
 * selection know different things:
 *  · a MAP SPOT already carries resolved coordinates, and its own `approx` flag
 *    records whether they came from a real grid or from the entity centre — more
 *    accurate than re-deciding that here,
 *  · a DXPEDITION carries a bearing the backend measured from the announced grid,
 *  · a heard STATION has a grid when it sent one, else its entity's centre.
 */
export function selectionAzimuth(c: PaneContext): Azimuth | null {
  if (c.selSpot) {
    const me = gridToLatLon(c.myGrid)
    if (!me) return null
    return {
      deg: bearingDeg(me, { lat: c.selSpot.lat, lon: c.selSpot.lon }),
      approx: c.selSpot.approx,
    }
  }
  if (c.selDxped) return backendAzimuth(c.selDxped.bearingDeg, c.selDxped.distanceKm)
  if (c.selStation)
    return azimuthTo(c.myGrid, c.selStation.grid, c.selStation.country, c.entityCentroids)
  return null
}

export function selectionLine(c: PaneContext): string {
  if (!c.selectedCall) return t('connect.basic.selection.none')
  const who = selectionEntity(c) ?? '—'
  const azLabel = azimuthLabel(selectionAzimuth(c))
  const bandLabel = c.selSpot?.band ?? c.selDxped?.band ?? null
  // The heading and the band are known only sometimes, so each is a whole optional clause
  // carrying its own separator; "and is hearing you" changes what the sentence SAYS, so it
  // is inside the message rather than glued after it.
  const az = azLabel ? t('connect.basic.selection.az', { az: azLabel }) : ''
  const band = bandLabel ? t('connect.basic.selection.band', { band: bandLabel }) : ''
  const vals = { call: c.selectedCall, who, az, band }
  return c.selSpot?.heardMe
    ? t('connect.basic.selection.hearing', vals)
    : t('connect.basic.selection', vals)
}

export function outlookLine(c: PaneContext): string {
  const open = c.selectedCall ? c.pathOpen : c.outlookOpen
  const top = open[0]
  if (!top) {
    return c.selectedCall
      ? t('connect.basic.outlook.none.call', { call: c.selectedCall })
      : t('connect.basic.outlook.none.dx')
  }
  return c.selectedCall
    ? t('connect.basic.outlook.path', {
        band: top.band,
        call: c.selectedCall,
        window: top.window,
      })
    : t('connect.basic.outlook.best', {
        band: top.band,
        workability: top.workability.toLowerCase(),
      })
}

/** An opening's line, and for a band that is only listed as open what is known of it. */
function withStanding(o: OpeningView, line: string): string {
  const standing = standingWords(o)
  return standing ? t('connect.basic.openings.standing', { line, standing }) : line
}

export function openingsLine(c: PaneContext): string {
  const o = c.prop?.openings[0]
  // Formatted as the OpeningStrip Expert formats it ("~N mi" / "~N km") — same field, same units.
  return o
    ? withStanding(o, t('connect.basic.openings', {
        band: o.band,
        octant: o.octant,
        dist: fmtDistanceKm(o.maxKm, c.units),
        stations: o.stations,
      }))
    : t('connect.basic.openings.none')
}

export function spaceWxLine(c: PaneContext): string {
  const w = c.prop?.spaceWx
  if (!w || c.prop?.source === 'offline') return t('connect.basic.spaceWx.unavailable')
  // The line states SFI and Kp as readings and reads an impact off Kp, so both must be measured
  // and fresh (propViz `wxUsable`): a partial snapshot's stand-ins are no line at all.
  const now = Date.now()
  if (!wxUsable(w, 'sfi', now) || !wxUsable(w, 'kp', now)) return t('connect.basic.spaceWx.unavailable')
  // Round (matches the gauges' toFixed(0)) and derive the geomag descriptor from the SAME
  // kpImpact bucketing the SpaceWx Kp gauge uses (no divergent threshold ladder). Append
  // the live SWPC R-scale (radio blackout) when active — it's the "so what" for HF.
  // Four whole sentences, one per combination: a flare and a blackout are each a statement
  // of their own, and a clause glued on cannot be placed by a translation.
  const blackout = c.scales && c.scales.r >= 1
  const vals = {
    sfi: w.sfi.toFixed(0),
    kp: w.kp.toFixed(0),
    impact: kpImpact(w.kp).text,
    xray: w.xrayClass,
    scale: c.scales?.r ?? 0,
  }
  const flare = w.flare && wxUsable(w, 'xray', now)
  if (flare && blackout) return t('connect.basic.spaceWx.flareBlackout', vals)
  if (flare) return t('connect.basic.spaceWx.flare', vals)
  if (blackout) return t('connect.basic.spaceWx.blackout', vals)
  return t('connect.basic.spaceWx', vals)
}

/** Space Wx's answer: what the readings do to a path, said before the readings (the gauges under it
 *  have the numbers). One whole sentence for the field, from the Kp gauge's own thresholds (propViz
 *  `kpImpact`), then one for what the sun is doing to the daylight side: NOAA's radio-blackout scale
 *  when it is raised, else a flare in progress. Null when Kp is not a measured, fresh reading: a
 *  stand-in is no consequence at all. */
export function spaceWxAnswer(c: PaneContext): string | null {
  const w = c.prop?.spaceWx
  if (!w || c.prop?.source === 'offline') return null
  const now = Date.now()
  if (!wxUsable(w, 'kp', now)) return null
  const field = w.kp >= 5 ? t('connect.answer.spaceWx.storm') : w.kp >= 4 ? t('connect.answer.spaceWx.unsettled') : t('connect.answer.spaceWx.quiet')
  const sun =
    c.scales && c.scales.r >= 1
      ? t('connect.answer.spaceWx.blackout', { scale: c.scales.r })
      : w.flare && wxUsable(w, 'xray', now)
        ? t('connect.answer.spaceWx.flare', { xray: w.xrayClass })
        : null
  return sun ? `${field} ${sun}` : field
}

/** No reception reports: since a Start fresh time when one is set, and on 6 m and up on the 6m/VHF board,
 *  which counts only those (features/conditions/vhfOnly), so HF reports it left out never read as none. */
export function getoutNone(c: Pick<PaneContext, 'getoutSince' | 'getoutSixUp'>): string {
  const time = c.getoutSince != null ? fmtSinceUtc(c.getoutSince) : null
  if (c.getoutSixUp) return time != null ? t('connect.getout.none.vhf.since', { time }) : t('connect.getout.none.vhf')
  return time != null ? t('connect.getout.none.since', { time }) : t('connect.getout.none')
}

/** A Start fresh time narrows the count, so the sentence names it whenever one is set. */
export function getoutLine(c: PaneContext): string {
  const g = c.getout
  const time = c.getoutSince != null ? fmtSinceUtc(c.getoutSince) : null
  if (!g || g.count === 0) return getoutNone(c)
  const dir = getoutSummary(g.reports, c.units)
  const dist = fmtDistanceKm(g.maxKm, c.units)
  if (time != null)
    return dir
      ? t('connect.basic.getout.dir.since', { count: g.count, time, dir })
      : t('connect.basic.getout.furthest.since', { count: g.count, time, dist })
  return dir
    ? t('connect.basic.getout.dir', { count: g.count, dir })
    : t('connect.basic.getout.furthest', { count: g.count, dist })
}

// ---- B2 Tier-1 pane projections ----

export function bestbandLine(c: PaneContext): string {
  if (!c.prop) return t('connect.basic.loading') // loading, not a settled negative
  if (c.prop.source === 'offline') return t('connect.basic.offline')
  const r = c.prop.bestToRegion?.[0]
  if (!r) return t('connect.basic.bestband.none')
  const word = dualStateLabel(r.modeled, r.tier).word
  // No model word and nobody heard: the band is named, its state is not guessed.
  if (bandWordState(word) === 'unknown') return t('connect.basic.bestband.noWord', { region: r.region, band: r.band })
  return t('connect.basic.bestband', { region: r.region, band: r.band, word })
}

export function activityLine(c: PaneContext): string {
  if (!c.prop) return t('connect.basic.loading')
  if (c.prop.source === 'offline') return t('connect.basic.activity.offline')
  const top = [...(c.prop.regionBand ?? [])].sort((a, b) => b.stations - a.stations)[0]
  if (!top) return t('connect.basic.activity.none')
  // `{{count}}` picks the form — the old `stn`/`stns` ternary is unwritable in most languages.
  return t('connect.basic.activity.top', {
    band: top.band,
    region: top.region,
    count: top.stations,
  })
}

export function beaconsLine(c: PaneContext): string {
  // Clock-derived (not prop-derived) — valid even offline; only the heard half degrades.
  // The list is callsigns and band names, built here and interpolated as one token run.
  const slots = beaconsNow(Date.now() / 1000)
  const heard = slots.filter((s) => beaconHeard(s.call, c.prop?.spots))
  if (heard.length) {
    return t('connect.basic.beacons.heard', {
      list: heard.map((h) => `${h.call} (${h.band})`).join(', '),
    })
  }
  return t('connect.basic.beacons.now', {
    list: slots.map((s) => `${s.call} ${s.band}`).join(' · '),
  })
}

export function insightsLine(c: PaneContext): string {
  if (!c.prop) return t('connect.basic.loading')
  if (c.prop.source === 'offline') return t('connect.basic.offline')
  return sortInsights(c.prop.insights ?? [])[0]?.plain ?? t('connect.basic.insights.none')
}

// ---- B3 Tier-2 pane projections (no-network panes) ----

export function greylineLine(c: PaneContext): string {
  // Clock-derived from the operator grid — valid even when prop is null (like beacons).
  const ll = c.myGrid ? gridToLatLon(c.myGrid) : null
  if (!ll) return t('connect.basic.greyline.noGrid')
  const now = Date.now()
  const next = nextTerminatorMs(ll.lat, ll.lon, now)
  const mins = Math.max(0, Math.round((next.atMs - now) / 60000))
  const when =
    mins >= 60
      ? t('connect.basic.greyline.in.hours', { hours: Math.floor(mins / 60), mins: mins % 60 })
      : t('connect.basic.greyline.in.mins', { mins })
  // Sunrise and sunset are two whole sentences: which one it is, is the point of the line.
  return next.kind === 'rise'
    ? t('connect.basic.greyline.sunrise', { when })
    : t('connect.basic.greyline.sunset', { when })
}

export function bandHoursLine(c: PaneContext): string {
  const bo = c.bandOutlook
  if (!bo) return t('connect.basic.loading')
  // Peak (band, hour) over the SAME 24h reliability grid the LikelihoodHeatmap renders —
  // a strict subset of the Expert view (which shows bands[].hourly, not mufHourly).
  let best = { band: '', hour: 0, p: 0 }
  for (const b of bo.bands) {
    ;(b.hourly ?? []).forEach((p, h) => {
      if (p > best.p) best = { band: b.band, hour: h, p }
    })
  }
  if (!best.band) return t('connect.basic.bandHours.none')
  return t('connect.basic.bandHours.peak', {
    band: best.band,
    hour: zonePair(utcHourUnix(best.hour, Math.floor(Date.now() / 1000))),
    pct: Math.round(best.p * 100),
  })
}

export function measuredMufLine(c: PaneContext): string {
  const sts = c.muf ?? []
  // No stations = no live feed; a grid only RANKS existing stations, so don't nudge to
  // "set your grid" here (that wouldn't make ionosonde data appear).
  if (!sts.length) return t('connect.basic.muf.noData')
  const ll = c.myGrid ? gridToLatLon(c.myGrid) : null
  // Nearest station that actually reported a MUF.
  let best = sts.find((s) => s.mufMhz != null)
  if (ll) {
    let bestD = Infinity
    for (const s of sts) {
      if (s.mufMhz == null) continue
      const d = haversineKm(ll, { lat: s.lat, lon: s.lon })
      if (d < bestD) {
        bestD = d
        best = s
      }
    }
  }
  if (!best || best.mufMhz == null) return t('connect.basic.muf.noneNearby')
  return t('connect.basic.muf.nearby', {
    mhz: Math.round(best.mufMhz),
    mins: Math.round(best.ageSecs / 60),
  })
}

const ES_BANDS = new Set(['6m', '4m', '2m'])

/** The 6 m Es calling frequency — a dial reading, so it lives here and is interpolated. */
const ES_CALLING_MHZ = '50.313'

export function esNowcastLine(c: PaneContext): string {
  // Real status from the spot-evidenced VHF openings; season is only a soft pre-opening
  // prior (never declares an opening on its own).
  const top = (c.prop?.openings ?? []).find((o) => ES_BANDS.has(o.band))
  if (top) {
    return withStanding(top, t('connect.basic.es.open', {
      band: top.band,
      octant: top.octant,
      dist: fmtDistanceKm(top.maxKm, c.units),
      mode: top.mode,
      count: top.stations,
    }))
  }
  if (isEsSeason(Date.now(), c.myGrid)) return t('connect.basic.es.season', { freq: ES_CALLING_MHZ })
  return t('connect.basic.es.quiet')
}
