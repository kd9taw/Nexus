// THE WORDS THE DXPEDITIONS SCREEN'S PANELS SHARE — a need's chip, a window's line, a time, a date.
// One wording per fact, so the table, the time line and the detail panel never say one thing three ways.
//
// What it guarantees:
//   · TIMES ARE UTC AND DATES ARE THE ANNOUNCEMENT'S UTC DAYS, in every panel, written in the app's
//     own language (the one picked in Settings), never the computer's. An announced end is the
//     second AFTER the last day on the air, so the last day shown is the one before it.
//   · A NEED IS A GLYPH AND A WORD in its own colour (the status table's, statusMeta), never colour alone.
//   · A CONTACT STILL TO BE CONFIRMED IS PENDING, NOT DONE: a hollow mark in the neutral pending ink,
//     never the green tick the status table gives a confirmed one.
//   · A STATION THAT DID NOT JUDGE AN OPERATION gets no chip: unknown is not drawn as "worked".
//   · NEVER WORKED IS RED ON THIS SCREEN (#683), and only here: the app's all-time-new colour stays
//     what it is everywhere else. The red is the theme's weak-signal red, a token both themes define
//     (and one that reads at 4.5:1 on the page in each); the TX red and the critical-alert token do not
//     (the first reads under 4:1 on the dark page, the second is orange in the dark theme).
import type { NeedKind } from '../../types'
import type { NextWindow } from '../../features/dxpedBoard'
import { needMeta } from '../../propViz'
import { getLocale, t } from '../../i18n'
import { zonePair } from '../../features/zoneTime'

const DATE_FMT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', timeZone: 'UTC' }

/** A UTC day, e.g. "25 Nov", in the app's language. Date formatting, not catalogue prose. */
export function utcDate(unix: number): string {
  const d = new Date(unix * 1000)
  try {
    return d.toLocaleDateString(getLocale(), DATE_FMT)
  } catch {
    // A language tag this runtime does not know: the computer's own format, never a crash.
    return d.toLocaleDateString(undefined, DATE_FMT)
  }
}

/** The last UTC day an operation is on the air (its `endUnix` is exclusive). */
export function lastDay(endUnix: number): string {
  return utcDate(endUnix - 1)
}

/** An operation's announced days, first to last; one day alone for a one-day operation. */
export function runDates(startUnix: number, endUnix: number): string {
  const from = utcDate(startUnix)
  const to = lastDay(endUnix)
  return from === to ? from : `${from} – ${to}`
}

/** A wait, `3 h 29 m` or `45 m`: digits and unit letters, the same in every language. */
export function waitText(secs: number): string {
  const mins = Math.max(1, Math.round(secs / 60))
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h === 0 ? `${m} m` : m === 0 ? `${h} h` : `${h} h ${m} m`
}

/** What a row says of the next window, and how it is drawn. */
export function windowWords(n: NextWindow, nowUnix: number): { text: string; state: 'open' | 'soon' | 'later' | 'none' } {
  switch (n.kind) {
    case 'open':
      return {
        text: n.untilUnix == null ? t('dxped.window.openAllDay', { band: n.band }) : t('dxped.window.openUntil', { band: n.band, time: zonePair(n.untilUnix) }),
        state: 'open',
      }
    case 'opens': {
      const wait = n.atUnix - nowUnix
      // Within six hours it is a wait; further off it is an hour of the clock.
      return wait <= 6 * 3600
        ? { text: t('dxped.window.opensIn', { band: n.band, when: waitText(wait) }), state: 'soon' }
        : { text: t('dxped.window.opensAt', { band: n.band, time: zonePair(n.atUnix) }), state: 'later' }
    }
    case 'card':
      return n.open ? { text: t('dxped.window.openAllDay', { band: n.band }), state: 'open' } : { text: `${n.band} · ${n.hint}`, state: 'later' }
    case 'none':
      return { text: t('dxped.window.none'), state: 'none' }
    default:
      return { text: t('dxped.window.unknown'), state: 'none' }
  }
}

/** A need in this screen's words: what the operation is for the operator, said for someone who has
 *  not learnt the award vocabulary ("Never worked", not "ATNO"; "Not confirmed" for a contact that
 *  still wants its confirmation, which the status table's own word for that colour does not say). */
function needWord(need: NeedKind): string {
  switch (need) {
    case 'Atno':
      return t('dxped.need.atno')
    case 'NewBand':
      return t('dxped.need.newBand')
    case 'NewMode':
      return t('dxped.need.newMode')
    case 'Confirm':
      return t('dxped.need.confirm')
    default:
      return t('dxped.need.worked')
  }
}

/** A need's chip: its glyph, its word and its colour token. Null when the station did not judge it. */
export function needChip(need: NeedKind | null | undefined): { glyph: string; label: string; cssVar: string } | null {
  if (!need) return null
  const m = needMeta(need)
  if (need === 'Confirm') return { glyph: '◌', label: needWord(need), cssVar: '--state-pending' }
  if (need === 'Atno') return { glyph: m.glyph, label: needWord(need), cssVar: '--snr-weak' }
  return { glyph: m.glyph, label: needWord(need), cssVar: m.cssVar }
}
