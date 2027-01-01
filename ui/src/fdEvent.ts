/**
 * Field Day event LABEL helpers.
 *
 * ⚠️ NO DATE MATH LIVES HERE ANYMORE. The event window (which weekend, start
 * hour, 27 h SFD / 30 h WFD duration) is computed in Rust from the fd-rules
 * data and arrives on `FieldDayStatus.eventStartUnix/eventEndUnix` — this file
 * only turns a window into words. The deleted TS calendar walk hardcoded a
 * 24-hour duration for both events, so the banner declared WFD over with six
 * hours still on the clock and counted down a year to the next one; keeping a
 * second date computation here is how the two surfaces diverged in the first
 * place (single source of truth: FdRuleset::next_or_running).
 */

import { t } from './i18n'
import { customContest, isCustomId } from './features/customContests'
import { contestEntry } from './features/contestTable'

export type FdKind = 'arrlfd' | 'wfd'

/**
 * ⚠️ INVARIANT — the events' own names, never translated.
 *
 * These are what the ARRL and the WFDA call their events: an operator enters "ARRL Field Day",
 * submits a Cabrillo log to it and reads the same words on the sponsor's site. A translated
 * event name names nothing, exactly as a translated award name would. Shared by the header,
 * the export summary and the Settings event picker so the three cannot drift.
 */
export const FD_EVENT_NAMES: Record<FdKind, string> = {
  arrlfd: 'ARRL Field Day',
  wfd: 'Winter Field Day',
}

/** The sponsor's name for a contest by its rules-file id, as the station's rules file gives it
 *  (`features/contestTable`) — the id itself for one the rules do not name, which is a token rather
 *  than a guess. An operator-built contest is called what its operator named it (never translated). */
export function contestName(id: string | undefined): string {
  return contestEntry(id)?.name ?? customContest(id)?.def.name ?? id ?? ''
}

/** The short form of that name, for the contest view's header (every one an invariant token, never
 *  translated). An operator-built contest's short name, else its name. */
export function contestShortName(id: string | undefined): string {
  const own = customContest(id)?.def
  return contestEntry(id)?.short ?? (own ? own.short?.trim() || own.name : id) ?? ''
}

/** The name the rail's mode badge shows: the short form, but the rules file's `badge` where that has
 *  a word too wide for the rail's 88 px ("September", and "January" at the larger text sizes). */
export function contestBadgeName(id: string | undefined): string {
  return contestEntry(id)?.badge ?? contestShortName(id)
}

/** Where the sponsor takes contest `id`'s Cabrillo log, its own page or address, as the rules file
 *  gives it — blank meaning ARRL Field Day as it does everywhere else; `null` where it names none.
 *  The end-of-contest checklist SHOWS it to copy; Nexus never opens it or sends a log anywhere. */
export function contestSubmit(id: string | undefined): string | null {
  return contestEntry(id?.trim() || 'arrlfd')?.submit || null
}

/** Is this one of the two Field Day events, whose class + section Settings ▸ Contesting ▸ Field Day
 *  asks for? */
export const isFieldDay = (id: string | undefined): boolean =>
  !id || id === 'arrlfd' || id === 'wfd'

/** The letter a class ends in, for each Field Day: what its rules file's pattern has
 *  (`fdEvent.test.ts` holds the two together). */
export const FD_CLASS_LETTERS: Record<FdKind, string> = { arrlfd: 'ABCDEF', wfd: 'HIOM' }

/** Is `value` a class as sent in Field Day event `id` (`2A` in June, `1H` in winter)? Never in any
 *  other contest. Upper case, and a number of transmitters that is not 0. */
export const isFdClass = (id: string | undefined, value: string): boolean =>
  isFieldDay(id) && new RegExp(`^[1-9][0-9]?[${FD_CLASS_LETTERS[(id || 'arrlfd') as FdKind]}]$`).test(value)

/**
 * ⭐ **A contest whose screen is its contact count alone**: not Field Day, and no multiplier declared
 * (the WAE DX Contest, whose QTCs and band-weighted multipliers this build does not compute; a custom
 * contest, which scores a QSO count plus points). Everywhere else no multiplier count means Field Day,
 * whose power-and-bonus line, Sections tile and ARRL Sections board would be another contest's
 * arithmetic here. A blank event is ARRL Field Day. The engine serialises every multiplier contest's
 * count, `0` before its first contact, so an absent one is a contest that has none.
 */
export const countsOnly = (fieldDay: { event?: string; multCount?: number | null } | null | undefined): boolean =>
  !!fieldDay && (fieldDay.multCount ?? null) === null && !isFieldDay(fieldDay.event)

/** ⭐ **A count-only contest whose points ARE its score**: one the operator built. It has no
 *  multipliers by its own rules, so its points (a CW contact worth 2, say) are the whole score, shown
 *  beside the count. The WAE DX Contest's points are not its score (QTCs and multipliers are not
 *  computed), which its score note says. */
export const scoresOwnPoints = (fieldDay: { event?: string; multCount?: number | null } | null | undefined): boolean =>
  countsOnly(fieldDay) && isCustomId(fieldDay?.event)

/** ⭐ **Does contest `id`'s exchange SEND the station's power?** — the station reads it off the
 *  ruleset's sent exchange (`list_contests` `sendsPower`), so Settings ▸ Contesting ▸ Your station
 *  data shows **Power sent** for exactly those contests. None of the shipped ones does; a value
 *  already stored is kept and is still saved. Blank means ARRL Field Day. */
export function contestSendsPower(id: string | undefined): boolean {
  return contestEntry(id?.trim() || 'arrlfd')?.sendsPower === true
}

/** The contest's part of an export's file name — `ilqp-log-<date>.cbr`, `arrlfd-summary-<date>.txt`:
 *  its rules-file id, blank meaning ARRL Field Day as it does everywhere else. Every exported file
 *  was named `fd-…` whatever the contest. An id a downloaded rules file added may carry characters
 *  no file name can (a `/` turns the name into a path, and Downloads keeps only its last part), so
 *  each run of them becomes one `-`; every shipped id passes through unchanged. */
export function contestFileStem(id: string | undefined): string {
  return (id?.trim() || 'arrlfd').replace(/[^A-Za-z0-9_-]+/g, '-')
}

/** ⭐ The name a contest's Cabrillo file `text` is saved under: `<contest>-log-<date>.cbr`, and the
 *  club's merged one (`club`) `<contest>-club-log-<date>.cbr`. Winter Field Day's, both of them, is
 *  the callsign used in the event, because its sponsor asks for that ("If your event call is K4SCO,
 *  make sure your file name is K4SCO.log or K4SCO.txt", 2027 rules). The call is read off the
 *  file's own `CALLSIGN:` line, so the name cannot disagree with the log in it. A stroke, which no
 *  Windows file name can hold, becomes a dash (K4SCO/4 is `K4SCO-4.log`), as in a park
 *  activation's file name. */
export function cabrilloFileName(event: string | undefined, text: string, stamp: string, club = false): string {
  const call = event === 'wfd' ? /^CALLSIGN: *(\S+)/m.exec(text)?.[1] : undefined
  if (call) return `${call.replace(/[^A-Za-z0-9]+/g, '-')}.log`
  return `${contestFileStem(event)}-${club ? 'club-' : ''}log-${stamp}.cbr`
}

/** ⭐ The side of a contest the operator's location puts them on, in words — never the rules
 *  data's role id, which Settings and the log strip printed ("Running as in_state", "Sending
 *  in_state 599 COOK"). In-state and out-of-state are words, and translated; `W/VE` and `DX` are
 *  the sponsors' own names for those sides ("W/VE stations", "DX stations") and invariant tokens,
 *  like the contest names above. A role id this build has no words for is shown as itself, a
 *  token rather than a guess, as `contestName` does for a contest it does not list. */
export function contestRoleWords(role: string): string {
  if (role === 'in_state') return t('contest.role.inState')
  if (role === 'out_of_state') return t('contest.role.outOfState')
  if (role === 'w_ve') return 'W/VE'
  if (role === 'dx') return 'DX'
  return role
}

/** Why club sync cannot run a contest — the four reasons the engine refuses one for
 *  (`ClubRefusal::code`). */
export type ClubSyncRefusal = 'serial' | 'transmitter' | 'unknown' | 'custom'

/**
 * ⭐ **Club sync is switched on for a contest it cannot run, so the engine refuses it** —
 * and why, or `null` when it runs (or is not switched on at all).
 *
 * Hosting the Illinois QSO Party used to build an ARRL Field Day club log in silence; the
 * club now runs whatever contest is picked, except the ones above
 * (`Engine::club_sync_refusal`). This reads the same settings the engine does, the trim
 * and the blank default (ARRL Field Day) included, so the screen saying why cannot
 * disagree with what the sockets do.
 */
export function clubSyncRefusal(
  s: { fdHostEnable?: boolean; fdJoinAddr?: string; fdEvent?: string } | null | undefined,
  preview?: { event: string } | null,
): ClubSyncRefusal | null {
  if (!s) return null
  const configured = s.fdHostEnable === true || (s.fdJoinAddr ?? '').trim() !== ''
  return configured ? contestClubRefusal(s.fdEvent, preview) : null
}

/**
 * Whether the contest rules the station LOADED carry `fdEvent` — `false` when a rules file
 * it downloaded dropped the contest, which the engine refuses club sync for
 * (`ClubRefusal::NoRuleset`, code `unknown`). Read off the station's preview of the picked
 * contest (`get_fd_ruleset`), which resolves an id its rules do not carry to the ARRL Field
 * Day that mode entry falls back to. `null` without a preview: nothing is known yet.
 *
 * ⚠️ The preview answers for the SAVED pick, so compare it with the saved pick: an unsaved
 * choice held against a preview of the last one would name the wrong contest.
 */
export function rulesCarry(fdEvent: string | undefined, preview: { event: string } | null | undefined): boolean | null {
  if (!preview) return null
  return preview.event === (fdEvent?.trim() || 'arrlfd')
}

/**
 * Why club sync cannot run this contest at all, switched on or not — `null` when it can.
 * The rules first, as the engine asks: a contest the loaded rules do not carry is refused
 * for that, whatever this table says of it.
 */
export function contestClubRefusal(
  fdEvent: string | undefined,
  preview?: { event: string } | null,
): ClubSyncRefusal | null {
  if (rulesCarry(fdEvent, preview) === false) return 'unknown'
  const id = fdEvent?.trim() || 'arrlfd'
  // An operator-built contest (`ClubRefusal::Custom`): every position would need the same definition.
  if (isCustomId(id)) return 'custom'
  // The station's own answer for each offered contest (`club_refusal`, read off the ruleset): a
  // serial-number exchange must run in ONE sequence for the whole entry while every position gives
  // out its own, and a transmitter column must say which transmitter made each contact, which club
  // sync does not number.
  return contestEntry(id)?.clubRefusal ?? null
}

/** The sentence a refusal shows — one place, for the surfaces that show it. */
export function clubSyncRefusalText(why: ClubSyncRefusal, contest: string): string {
  switch (why) {
    case 'serial':
      return t('fieldDay.club.refused.serial', { contest })
    case 'transmitter':
      return t('fieldDay.club.refused.transmitter', { contest })
    case 'unknown':
      return t('fieldDay.club.refused.unknown', { contest })
    case 'custom':
      return t('fieldDay.club.refused.custom', { contest })
  }
}

export interface FdEvent {
  kind: FdKind
  /** UTC start of the event (Saturday 1800 UTC for ARRL FD; 1600 UTC for WFD). */
  startUnix: number
  /** UTC end of the event (SFD: +27 h; WFD: +30 h — from the rules data). */
  endUnix: number
  /** Human label, e.g. "ARRL Field Day" or "Winter Field Day". */
  label: string
  /** Year the event is in. */
  year: number
}

/**
 * Build the [FdEvent] the label helpers below consume from the Rust-computed
 * window (`FieldDayStatus.eventStartUnix/eventEndUnix`). Null when the DTO
 * carries no window (an older backend) — the banner then shows the event name
 * without a countdown rather than inventing dates client-side.
 */
export function fdEventFromWindow(
  kind: FdKind,
  startUnix: number | undefined,
  endUnix: number | undefined,
  /** The event's name when it is not one of the two Field Days (`contestName`). */
  label?: string,
): FdEvent | null {
  if (!startUnix || !endUnix) return null
  return {
    kind,
    startUnix,
    endUnix,
    label: label ?? FD_EVENT_NAMES[kind],
    year: new Date(startUnix * 1000).getUTCFullYear(),
  }
}

/**
 * Format a countdown string like "starts in 18 days" or "in 2 hours".
 * Returns null when the event is currently running ("active").
 */
export function fdCountdownLabel(now: Date, event: FdEvent): string | null {
  const nowUnix = Math.floor(now.getTime() / 1000)
  if (nowUnix >= event.startUnix && nowUnix < event.endUnix) return null // active

  const secsUntil = event.startUnix - nowUnix
  if (secsUntil <= 0) return null

  const days = Math.floor(secsUntil / 86400)
  const hours = Math.floor((secsUntil % 86400) / 3600)

  if (days >= 2) return t('fieldDay.countdown.days', { count: days })
  if (days === 1) return t('fieldDay.countdown.tomorrow')
  if (hours >= 1) return t('fieldDay.countdown.hours', { count: hours })
  return t('fieldDay.countdown.soon')
}

/**
 * Format the event header subtitle, e.g.:
 *   "ARRL Field Day: Jun 28–29 · starts in 18 days"
 *   "Winter Field Day: Jan 24–25 · active"
 */
export function fdHeaderSubtitle(now: Date, event: FdEvent): string {
  const start = new Date(event.startUnix * 1000)
  const end = new Date(event.endUnix * 1000)

  // Month abbreviations are date formatting, not catalog prose — they stay here with the rest
  // of the date handling (the same line the DXpedition calendar draws).
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const sm = months[start.getUTCMonth()]
  const sd = start.getUTCDate()
  const em = months[end.getUTCMonth()]
  const ed = end.getUTCDate()

  const dateRange = sm === em
    ? `${sm} ${sd}–${ed}`
    : `${sm} ${sd}–${em} ${ed}`

  // ONE sentence with three slots rather than a label plus a glued-on suffix: the countdown
  // was a fragment in the middle of it, and a language that leads with the status has nowhere
  // to put a fragment.
  return t('fieldDay.subtitle', {
    event: event.label,
    dates: dateRange,
    status: fdCountdownLabel(now, event) ?? t('fieldDay.status.active'),
  })
}
