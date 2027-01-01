// Best times: the words of an answer (`get_best_times`), pure so every state is tested without a
// shack. The pane (BestTimesPane) and the card (BestTimesCard) draw the same lines through
// BestTimesAnswer.
//
// The rules the words keep, because a reader acts on them:
//   · NO PERCENTAGES, anywhere, in any language: the model's figures are relative, and a percent reads
//     as the chance of a contact. Only the words Closed, Marginal, Fair, Good and Excellent.
//   · NOTHING FINER THAN THE HOUR: the grid is hourly, so "until about 20:00 UTC".
//   · THE BASIS IS ALWAYS SAID: what the station's location rests on, and "Rough." for a country centre.
//   · NO PROMISE OF A CONTACT: the model describes the path, not whether they are on the air.
//
// ⚠️ ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts): every sentence comes from the catalog.
// Calls, grids, bands, modes, `P.533`, Kp figures, times and distances are data.
import { documentLang, getLocale, t } from '../i18n'
import type { BestChoice, BestMode, BestTimesView, BestWindow, MeteorHour, SpotRow, Workability } from '../types'
import { fmtDistanceKm, type Units } from '../units'
import { zonePair, zoneRange } from './zoneTime'

export const BEST_MODES: readonly BestMode[] = ['FT8', 'FT4', 'CW', 'SSB']
export const METEOR_BANDS = ['6m', '2m'] as const
/** Windows on the card; the pane shows all the shack sends (five at most). */
export const CARD_WINDOWS = 3
/** Below this width the pane stacks the answer above the chart. */
export const SIDE_BY_SIDE_PX = 560

/** Meteor scatter on a radio's band: 2 m from a radio on 2 m, else 6 m. */
export function meteorsOn(band: string | null | undefined): BestChoice {
  return band === '2m' ? 'Meteors 2m' : 'Meteors 6m'
}

export function isMeteors(c: BestChoice): boolean {
  return c.startsWith('Meteors')
}

/** The radio's mode as Best times names modes: FT8/FT4 from the digital tier, CW, SSB, and MSK144 as
 *  meteor scatter on its band; null for a mode it does not answer for (FM, RTTY, the keyboard modes). */
export function radioModeOf(snap: { radio: { operatingMode?: string; sideband?: string; band?: string }; link: { tier?: string } } | null | undefined): string | null {
  if (!snap) return null
  switch (snap.radio.operatingMode) {
    case 'cw':
      return 'CW'
    case 'phone':
      return snap.radio.sideband === 'FM' ? null : 'SSB'
    case 'digital':
      return snap.link.tier === 'MSK144' ? meteorsOn(snap.radio.band) : (snap.link.tier ?? null)
    default:
      return null
  }
}

/** The mode an answer starts from: the radio's, when it is one Best times knows, else FT8. */
export function startMode(radioMode: string | null | undefined): BestChoice {
  if (radioMode === 'Meteors 6m' || radioMode === 'Meteors 2m') return radioMode
  const m = (radioMode ?? '').toUpperCase()
  if (m === 'USB' || m === 'LSB' || m === 'PHONE') return 'SSB'
  return (BEST_MODES as readonly string[]).includes(m) ? (m as BestMode) : 'FT8'
}

// Literal keys in each switch, so the catalog's checks read every one of them.
export function wordText(w: Workability): string {
  switch (w) {
    case 'Closed':
      return t('bestTimes.word.closed')
    case 'Marginal':
      return t('bestTimes.word.marginal')
    case 'Fair':
      return t('bestTimes.word.fair')
    case 'Good':
      return t('bestTimes.word.good')
    case 'Excellent':
      return t('bestTimes.word.excellent')
  }
}

/** The one line a view with no answer says; null when there is an answer. */
export function stateLine(v: BestTimesView, units: Units): string | null {
  switch (v.state) {
    case 'answer':
      return null
    case 'noGrid':
      return t('bestTimes.state.noGrid')
    case 'enterCall':
      return t('bestTimes.state.enterCall')
    case 'unplaceable':
      return t('bestTimes.state.unplaceable')
    case 'sameEntity':
      return t('bestTimes.state.sameEntity', { entity: v.entity ?? v.call })
    case 'maritime':
      return t('bestTimes.state.maritime')
    case 'you':
      return t('bestTimes.state.you')
    case 'tooClose':
      return t('bestTimes.state.tooClose', { call: v.call })
    case 'meteorClose':
      return t('bestTimes.meteor.close')
    case 'meteorCentre':
      return t('bestTimes.meteor.centre')
    case 'meteorFar':
      return t('bestTimes.meteor.far', { limit: fmtDistanceKm(roundTo50(v.limitKm ?? 0, units), units) })
  }
}

/** The states that invite a grid typed for the call. */
export function invitesGrid(v: BestTimesView): boolean {
  return v.state === 'unplaceable' || v.state === 'sameEntity' || v.state === 'maritime' || v.state === 'meteorCentre' || v.basis?.kind === 'entity'
}

/** The states where a callbook lookup could place the station closer. */
export function invitesLookup(v: BestTimesView): boolean {
  return (v.state === 'answer' && v.basis?.kind === 'entity') || v.state === 'sameEntity' || v.state === 'meteorCentre'
}

/** A distance that reads as the round figure it is in the operator's unit (2,200 km, 1,350 mi). */
function roundTo50(km: number, units: Units): number {
  const unitKm = units === 'imperial' ? 1.609344 : 1
  return Math.round(km / unitKm / 50) * 50 * unitKm
}

/** "Example Island · 9,840 mi · 72°": the entity, the distance and the short-path bearing. */
export function whereLine(v: BestTimesView, units: Units): string | null {
  if (v.km == null || v.bearing == null) return null
  const parts = [fmtDistanceKm(v.km, units), `${Math.round(v.bearing) % 360}°`]
  if (v.entity) parts.unshift(v.entity)
  return parts.join(' · ')
}

/** What the location rests on. Always present with an answer. */
export function basisLine(v: BestTimesView): string | null {
  const b = v.basis
  if (!b) return null
  if (b.kind === 'entity') {
    const centre = t('bestTimes.basis.entity', { entity: v.entity ?? v.call })
    return b.base ? `${centre} ${t('bestTimes.basis.homeElsewhere', { base: b.base })}` : centre
  }
  if (b.kind === 'position') return t('bestTimes.basis.position')
  // Both ends by name: a bare grid reads as either station's. `myGrid` is the grid the shack
  // worked the answer from (an answer is never given without one).
  const grid = b.grid ?? ''
  const mine = v.myGrid ?? ''
  switch (b.from) {
    case 'typed':
      return t('bestTimes.basis.typed', { grid, mine })
    case 'logForm':
      return t('bestTimes.basis.logForm', { grid, mine })
    case 'heard':
      return t('bestTimes.basis.heard', { grid, mine })
    case 'callbook':
      return t('bestTimes.basis.callbook', { grid, mine })
    case 'callbookBase':
      return t('bestTimes.basis.callbookBase', { grid, mine, base: b.base ?? v.call })
    case 'logged':
      return t('bestTimes.basis.logged', { grid, mine })
    default:
      return t('bestTimes.basis.typed', { grid, mine })
  }
}

const utcDay = (unix: number) => Math.floor(unix / 86_400)

/** "today" or "tomorrow" (UTC days) for a window's start. */
export function dayWord(unix: number, nowUnix: number): string {
  return utcDay(unix) <= utcDay(nowUnix) ? t('bestTimes.day.today') : t('bestTimes.day.tomorrow')
}

/** A UTC day's short weekday name, in the screen's language. */
export function weekdayName(dayUnix: number): string {
  return new Date(dayUnix * 1000).toLocaleDateString(documentLang(getLocale()), { weekday: 'short', timeZone: 'UTC' })
}

/** A UTC month's name, in the screen's language. */
export function monthName(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString(documentLang(getLocale()), { month: 'long', timeZone: 'UTC' })
}

/** The answer for this hour: its headline and the line under it. */
export function nowLines(v: BestTimesView): { head: string; detail: string | null; notes: string[] } | null {
  const a = v.answer
  if (!a) return null
  const n = a.now
  const notes: string[] = []
  if (n.passedOver) notes.push(t('bestTimes.now.passedOver', { band: n.passedOver.band, db: n.passedOver.db }))
  if (n.absorbed) notes.push(t('bestTimes.now.absorbed', { band: n.absorbed.band, db: n.absorbed.db }))
  if (n.kind === 'notNow' || !n.band || !n.word) return { head: t('bestTimes.now.notNow'), detail: null, notes }
  if (n.kind === 'longShot') return { head: t('bestTimes.now.longShot', { band: n.band }), detail: null, notes }
  const word = wordText(n.word)
  let detail = n.allDay
    ? t('bestTimes.now.allDay', { word })
    : n.untilUnix != null
      ? t('bestTimes.now.until', { word, time: zonePair(n.untilUnix) })
      : word
  if (n.runnerUp) detail = `${detail} ${t('bestTimes.now.runnerUp', { band: n.runnerUp.band })}`
  return { head: t('bestTimes.now.try', { band: n.band }), detail, notes }
}

/** One "next best" row's parts. */
export interface WindowRow {
  key: string
  band: string
  /** "today 22:00–23:00 UTC · 17:00–18:00 local" */
  when: string
  word: string
  /** greyline, long shot, long path, a Kp forecast: short tags. */
  tags: string[]
}

export function windowRows(v: BestTimesView, nowUnix: number, cap?: number): WindowRow[] {
  const ws: BestWindow[] = v.answer?.windows ?? []
  return ws.slice(0, cap ?? ws.length).map((w) => {
    const tags: string[] = []
    if (w.longShot) tags.push(t('bestTimes.tag.longShot'))
    if (w.greyline) tags.push(t('bestTimes.tag.greyline'))
    if (w.route === 'long') tags.push(t('bestTimes.tag.longPath'))
    if (w.stormKp != null) tags.push(t('bestTimes.tag.storm', { kp: kpText(w.stormKp) }))
    return {
      key: `${w.band}-${w.fromUnix}`,
      band: w.band,
      when: t('bestTimes.next.when', { day: dayWord(w.fromUnix, nowUnix), time: zoneRange(w.fromUnix, w.toUnix) }),
      word: wordText(w.word),
      tags,
    }
  })
}

function kpText(kp: number): string {
  return Number.isInteger(kp) ? String(kp) : kp.toFixed(1)
}

/** The line under the windows when there are none. */
export function noWindowLine(v: BestTimesView): string | null {
  const a = v.answer
  if (!a || a.windows.length > 0 || a.now.kind === 'try') return null
  if (a.noTxBand) return t('bestTimes.next.noTxBand', { mode: a.mode })
  return t('bestTimes.next.none', { mode: a.mode })
}

/** "This week": one line, then a line per forecast day that reaches this path. */
export function weekLines(v: BestTimesView): string[] {
  const a = v.answer
  if (!a) return []
  const lines = [t('bestTimes.week.repeat')]
  for (const f of a.week.flags) lines.push(t('bestTimes.week.flag', { day: weekdayName(f.dayUnix), kp: kpText(f.kp) }))
  if (a.week.forecastUntilUnix == null) lines.push(t('bestTimes.week.noForecast'))
  else lines.push(t('bestTimes.week.horizon', { day: weekdayName(a.week.forecastUntilUnix) }))
  return lines
}

/** What the answer rests on besides the location: the model and its month, the mode, the antenna. */
export function modelLine(v: BestTimesView, nowUnix: number): string | null {
  const a = v.answer
  if (!a) return null
  const parts = [
    a.engine === 'p533'
      ? t('bestTimes.model.p533', { month: monthName(nowUnix) })
      : t('bestTimes.model.heuristic'),
    a.mode,
  ]
  if (!a.perMode) parts.push(t('bestTimes.model.noModes'))
  // The gain the answer itself assumed, from the shack: a view with none (an older shack) claims nothing.
  if (a.engine === 'p533' && v.antGainDbi === 0) parts.push(t('bestTimes.model.noGain'))
  return parts.join(' · ')
}

/** "Last spotted 14 min ago on 20 m": the newest Spots-board row for the call, which ranks nothing. */
export function lastSpottedLine(call: string, rows: readonly SpotRow[] | undefined): string | null {
  const key = call.toUpperCase()
  const spot = (rows ?? []).filter((s) => s.call.toUpperCase() === key).sort((a, b) => a.ageSecs - b.ageSecs)[0]
  if (!spot) return null
  const min = Math.max(0, Math.round(spot.ageSecs / 60))
  return spot.band
    ? t('bestTimes.lastSpotted', { min, band: spot.band })
    : t('bestTimes.lastSpotted.noBand', { min })
}

/** A chart cell's hover: the band, the hour, the word, the route; never a figure. */
export function cellTitle(band: string, hourUnix: number, word: Workability, route: 'short' | 'long' | undefined, licensed: boolean): string {
  const parts = [wordText(word)]
  if (route === 'short') parts.push(t('bestTimes.chart.short'))
  if (route === 'long') parts.push(t('bestTimes.chart.long'))
  if (!licensed) parts.push(t('bestTimes.chart.unlicensed'))
  return t('bestTimes.chart.cell', { band, time: zonePair(hourUnix), text: parts.join(' · ') })
}

// ---- Meteor scatter. The same rules: words against the best hour of the same day, never a figure of
// how many, hours and nothing finer, and no claim that anything was heard.

export function meteorWord(w: MeteorHour['word']): string {
  switch (w) {
    case 'best':
      return t('bestTimes.meteor.word.best')
    case 'good':
      return t('bestTimes.meteor.word.good')
    case 'fair':
      return t('bestTimes.meteor.word.fair')
    case 'poor':
      return t('bestTimes.meteor.word.poor')
  }
}

/** The runs of hours that pass, in both zones, by start time; the day goes round, so a run that is on
 *  now is told whole ("06:00–18:00"). Null when no hour passes. */
function hourRuns(hours: readonly MeteorHour[], keep: (h: MeteorHour) => boolean): string | null {
  const n = hours.length
  const runs: string[] = []
  hours.forEach((h, i) => {
    if (!keep(h) || keep(hours[(i + n - 1) % n])) return
    let len = 1
    while (len < n && keep(hours[(i + len) % n])) len++
    runs.push(zoneRange(h.unix, h.unix + len * 3600))
  })
  return runs.length > 0 ? runs.join('; ') : null
}

/** A meteor answer's lines, in reading order; `card` leaves out the shower and the poor hours. */
export function meteorLines(v: BestTimesView, card: boolean): { key: string; text: string }[] {
  const m = v.meteor
  if (!m) return []
  const km = v.km ?? 0
  const now = m.hours[0]
  const bearing = Math.round(v.bearing ?? 0) % 360
  const lines: { key: string; text: string }[] = []
  const say = (key: string, text: string) => lines.push({ key, text })
  say(
    'distance',
    km < 500
      ? t('bestTimes.meteor.distance.short', { deg: m.lift })
      : km <= 1600
        ? t('bestTimes.meteor.distance.good')
        : t('bestTimes.meteor.distance.long'),
  )
  say('now', t('bestTimes.meteor.now', { word: meteorWord(now.word) }))
  const best = hourRuns(m.hours, (h) => h.word === 'best')
  if (best) say('best', t('bestTimes.meteor.best', { hours: best }))
  const poor = card ? null : hourRuns(m.hours, (h) => h.word === 'poor')
  if (poor) say('poor', t('bestTimes.meteor.poorest', { hours: poor }))
  const change = m.hours.find((h) => h.side !== now.side)
  say(
    'side',
    change
      ? t('bestTimes.meteor.side', { side: now.side, time: zonePair(change.unix) })
      : t('bestTimes.meteor.side.allDay', { side: now.side }),
  )
  say(
    'heading',
    m.turn
      ? t('bestTimes.meteor.turn', { deg: m.turn.off, side: now.side, you: m.turn.you, they: m.turn.they, bearing })
      : t('bestTimes.meteor.straight', { bearing }),
  )
  if (card) return lines
  if (!m.shower) {
    say('shower', t('bestTimes.meteor.noShower'))
    return lines
  }
  const { name, overheadUnix } = m.shower
  const its = hourRuns(m.hours, (h) => h.shower === true)
  if (!its) {
    say('shower', t('bestTimes.meteor.shower.little', { name }))
    return lines
  }
  say('shower', t('bestTimes.meteor.shower', { name, hours: its }))
  if (overheadUnix != null) say('overhead', t('bestTimes.meteor.shower.overhead', { time: zonePair(overheadUnix) }))
  say('peak', t('bestTimes.meteor.shower.peak'))
  return lines
}

/** A meteor hour's hover: the time, the word, the side; never a figure. */
export function meteorHourTitle(h: MeteorHour): string {
  return t('bestTimes.meteor.strip.cell', { time: zonePair(h.unix), word: meteorWord(h.word), side: h.side })
}
