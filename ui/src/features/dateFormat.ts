// THE DATE FORMAT SETTING (#554) — how a full calendar date is DISPLAYED, app-wide.
//
// The setting is `settings.dateFormat`, stored with the station like `units`, and mirrored to
// localStorage on settings load/save exactly as `units.ts` mirrors units, so a display helper
// called from a component that never sees the settings object resolves it synchronously, and
// `useDateFormat()` re-renders a component when it changes.
//
// What this module guarantees:
//   · ONE choice: 'auto' (the default), 'iso' (YYYY-MM-DD), 'dmy' (DD-MM-YYYY) or 'mdy'
//     (MM-DD-YYYY). Anything else — an empty stored value, an older or newer build's word — is
//     'auto'.
//   · 'auto' changes nothing: every caller passes the rendering it used before the setting
//     existed and gets exactly that back, so a station that never touches the setting sees every
//     date as it always did.
//   · The three fixed formats are digits and hyphens only — invariant tokens, the same in every
//     language — computed from the date's fields in the zone the caller names (UTC for anything
//     on the air or in the log, local where the caller showed a local date). No Intl formatter is
//     involved, so the WebView's display language can never reorder them.
//   · Nothing here parses, stores or exports a date: ADIF, Cabrillo and file names keep their
//     formats whatever is chosen. The log forms' date boxes are typed in the chosen order too
//     (`readUtcDate` in features/utcLog); what they hand on is ISO.

import { useEffect, useState } from 'react'

export type DateFormat = 'auto' | 'iso' | 'dmy' | 'mdy'

/** Every choice, in the order the setting lists them. The values are persisted tokens. */
export const DATE_FORMATS: readonly DateFormat[] = ['auto', 'iso', 'dmy', 'mdy']

/** The pattern each fixed choice draws — format tokens, the same letters in every language. */
export const DATE_FORMAT_PATTERN: Readonly<Record<Exclude<DateFormat, 'auto'>, string>> = {
  iso: 'YYYY-MM-DD',
  dmy: 'DD-MM-YYYY',
  mdy: 'MM-DD-YYYY',
}

/** localStorage key the setting is mirrored to (App writes it on load/save). */
export const DATE_FORMAT_KEY = 'nexus.dateFormat'
const CHANGED = 'nexus-date-format-changed'

/** A stored value as a choice: anything unknown is Automatic. */
export function asDateFormat(v: unknown): DateFormat {
  return DATE_FORMATS.includes(v as DateFormat) ? (v as DateFormat) : 'auto'
}

// APP-GLOBAL, bare localStorage, as `units.ts`: one value every window shares.
function readKey(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(DATE_FORMAT_KEY) : null
  } catch {
    return null
  }
}

/** The operator's choice right now (for helpers outside a component). */
export function getDateFormat(): DateFormat {
  return asDateFormat(readKey())
}

/** Mirror the persisted setting so every display helper reads it synchronously. Fires a
 *  same-window event too — a `storage` event only reaches OTHER windows. */
export function setDateFormatMirror(setting: unknown): void {
  const v = asDateFormat(setting)
  const prev = readKey()
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(DATE_FORMAT_KEY, v)
  } catch {
    /* private mode / quota: the choice still holds once settings load again */
  }
  if (prev !== v && typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED))
}

/** The operator's choice, re-rendering when it changes (storage or a same-window save). */
export function useDateFormat(): DateFormat {
  const [fmt, setFmt] = useState<DateFormat>(getDateFormat)
  useEffect(() => {
    const on = () => setFmt(getDateFormat())
    window.addEventListener('storage', on)
    window.addEventListener(CHANGED, on)
    return () => {
      window.removeEventListener('storage', on)
      window.removeEventListener(CHANGED, on)
    }
  }, [])
  return fmt
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/**
 * A calendar date as the operator chose to see it. `auto` is what the call site showed before the
 * setting existed, returned untouched while the choice is Automatic. `zone` is the zone the date's
 * fields are read in. An invalid date returns `auto()`, so a bad timestamp renders as it always
 * did rather than as "NaN-NaN-NaN".
 */
export function displayDate(d: Date, zone: 'utc' | 'local', auto: () => string, fmt: DateFormat = getDateFormat()): string {
  if (fmt === 'auto' || Number.isNaN(d.getTime())) return auto()
  const utc = zone === 'utc'
  const y = pad(utc ? d.getUTCFullYear() : d.getFullYear(), 4)
  const m = pad((utc ? d.getUTCMonth() : d.getMonth()) + 1)
  const day = pad(utc ? d.getUTCDate() : d.getDate())
  return fmt === 'iso' ? `${y}-${m}-${day}` : fmt === 'dmy' ? `${day}-${m}-${y}` : `${m}-${day}-${y}`
}

/** A UTC calendar date that its call site showed as ISO (`YYYY-MM-DD`) — the log's, the lists'
 *  fetch dates — as the operator chose to see it. Automatic keeps the ISO. */
export function displayUtcDay(d: Date, fmt: DateFormat = getDateFormat()): string {
  return displayDate(d, 'utc', () => (Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)), fmt)
}

/** A LOCAL wall-clock date and time that its call site showed with `toLocaleString()`: under
 *  Automatic exactly that; otherwise the chosen date, then the locale's own time. */
export function displayLocalDateTime(d: Date, fmt: DateFormat = getDateFormat()): string {
  if (fmt === 'auto' || Number.isNaN(d.getTime())) return d.toLocaleString()
  return `${displayDate(d, 'local', () => '', fmt)} ${d.toLocaleTimeString()}`
}
