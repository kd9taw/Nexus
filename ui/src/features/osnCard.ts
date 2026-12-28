// THE OPEN SPOTTING NETWORK'S STATION REPORT CARD, as this window holds it: the shapes the station answers with,
// and how a card's dates and figures are written.
//
// ⛔ Nothing here asks anything. The one request is `askOsnCard` (api.ts), made by the operator's press in
// components/osn/ReportCardView, and the station (tempo-app `osn_card`) decides whether it is sent.
import { documentLang, getLocale } from '../i18n'

export interface OsnCardFigure {
  db: number
  /** null on a figure made between daily runs: none is measured, and none is written. */
  pm: number | null
  pairHours: number
  receivers: number | null
}
export type OsnCardMode = 'FT8' | 'FT4'
export type OsnCardPart =
  | 'sending' | 'hearing' | 'balance' | 'direction' | 'pattern' | 'dayNight' | 'worstHours' | 'reach' | 'middleHalf' | 'weekly'
export interface OsnCardWeek {
  to: number
  sending: number | null
  hearing: number | null
}
/** One mode on one band. A part that is null is not shown, and `why` may say why. */
export interface OsnCardRow {
  mode: OsnCardMode
  band: string
  /** Only on a card made between daily runs. */
  receivers: number | null
  sending: OsnCardFigure | null
  hearing: OsnCardFigure | null
  balance: { db: number; pm: number | null } | null
  direction: { db: (number | null)[] } | null
  pattern: { best: string; worst: string; spread: number } | 'no clear pattern' | null
  dayNight: { db: number } | null
  worstHours: { worst: number; swing: number } | null
  reach: { receivers: number; far: number; area: { receivers: number; far: number } } | null
  middleHalf: { sending: [number, number] | null; hearing: [number, number] | null } | null
  weekly: { weeks: OsnCardWeek[]; changed: { sending: boolean; hearing: boolean } } | null
  why: Partial<Record<OsnCardPart, string | null>>
}
export interface OsnCardReply {
  call: string
  status: 'full' | 'provisional' | 'thin' | 'withheld' | 'none'
  asOf: number
  stale: boolean
  days: number
  band: string | null
  bands: OsnCardRow[]
  limits: string[]
  attribution: string
}
export interface OsnCardRead {
  /** Unix seconds, on the station's clock. */
  readAt: number
  reply: OsnCardReply
}
/** The one card held, in the station's memory alone. */
export interface OsnCardHeld extends OsnCardRead {
  /** The callsign as it was asked for. */
  asked: string
  bands: OsnCardRead[]
}
/** What the station answers a read and a press with (tempo-app `osn_card::State`). */
export interface OsnCardState {
  asking: boolean
  outcome: 'idle' | 'card' | 'notCallsign' | 'contest' | 'wait' | 'noAnswer' | 'refused' | 'noCards' | 'unreadable' | 'driving'
  /** While the server's wait lasts: when a press may ask again, Unix seconds. */
  until: number | null
  why: string | null
  card: OsnCardHeld | null
}

/** From north, eastward: the order of `direction.db`. */
export const SECTORS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const

/** One decimal, as sent, its sign always written: "+2.1", "−0.4", "0.0". */
export function signedDb(db: number): string {
  const size = Math.abs(db).toFixed(1)
  return size === '0.0' ? size : `${db > 0 ? '+' : '−'}${size}`
}

/** Made between daily runs, so not "7 full UTC days": an early card, or a thin one whose bands count their
 *  receivers, or one that ends inside a day (a daily run ends at midnight UTC). */
export const betweenRuns = (r: OsnCardReply): boolean =>
  r.status === 'provisional' || (r.status === 'thin' && (r.asOf % 86_400 !== 0 || r.bands.some((b) => b.receivers != null)))

/** The last day that figures ending at `asOf` cover ("25 Dec"), with its year if asked. `asOf` is that day's end. */
export function lastDay(asOf: number, year: boolean): string {
  const locale = getLocale()
  return new Date((asOf - 1) * 1000).toLocaleDateString(locale === 'en' ? 'en-GB' : documentLang(locale), {
    day: 'numeric',
    month: 'short',
    ...(year && { year: 'numeric' }),
    timeZone: 'UTC',
  })
}

/** What a week's figure may say of the week before: only where both weeks have it. */
export function weekChange(weekly: NonNullable<OsnCardRow['weekly']>, side: 'sending' | 'hearing'): 'changed' | 'same' | null {
  const [before, last] = weekly.weeks.slice(-2)
  if (!last || before[side] == null || last[side] == null) return null
  return weekly.changed[side] ? 'changed' : 'same'
}
