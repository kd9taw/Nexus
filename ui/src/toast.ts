// Tiny app-wide toast bus.
//
// Dependency-free: components subscribe to receive the current toast list and
// any code path (e.g. an api-call wrapper) can `pushToast(...)` a brief message.
// Used to surface friendly errors instead of failing silently. (Its one import puts the
// one-window radio refusal into the operator's language: `failureText`.)

import { announce } from './announce'
import { failureText } from './radioRefusal'
export { failureText }

export type ToastKind = 'error' | 'info' | 'success'

export interface Toast {
  id: number
  kind: ToastKind
  message: string
  /** Loud/attention styling (filled background + pulse) for the things worth chasing —
   * "someone is calling you", a new DXCC. Routine toasts (QSY, errors) leave it off. */
  prominent?: boolean
  /** Optional one-click action — e.g. "Work" the station this alert is about. When set,
   * the toast shows an action button that runs this then dismisses the toast — or, for an action
   * that returns a promise, once it resolves: one that rejects leaves the toast up, with the
   * rejection's message, until the operator closes it (`keepToast`). */
  action?: () => void
  /** Button label for `action` (default "Work"). */
  actionLabel?: string
  /** A second, lighter button beside `action` (the radio switch notice's "Why?"): it runs and the
   *  toast closes. Shown only with its label. */
  secondaryAction?: () => void
  secondaryLabel?: string
  /** A third, as light as the second (the plug-in message's "Never for this one"). The buttons then
   *  stand in a row of their own under the message. */
  tertiaryAction?: () => void
  tertiaryLabel?: string
  /** The same row of buttons under a long message with two: the corner then gives it room for all of it. */
  buttonRow?: boolean
  /** Why its action did not happen, shown under the message once it failed (`keepToast`). */
  note?: string
  /** An ALERT about the world — a decode, a spot, a band opening, space weather — that the app
   *  raised on its own. With pop-ups off it does not pop up (see `popsUpWhenOff`). */
  alert?: boolean
  /** Nexus is saying this aloud (a spoken alert): a screen reader is not told of it as it appears,
   *  but once the voice is over (`readToast`). */
  spoken?: boolean
  /** The operator closed it with ✕ (not its expiry, and not its action, which says what it did
   *  itself): for a notice whose dismissal is recorded, such as the engine move's. */
  onClose?: () => void
}

export interface ToastOptions {
  prominent?: boolean
  action?: () => void
  actionLabel?: string
  secondaryAction?: () => void
  secondaryLabel?: string
  tertiaryAction?: () => void
  tertiaryLabel?: string
  buttonRow?: boolean
  alert?: boolean
  spoken?: boolean
  onClose?: () => void
}

type Listener = (toasts: Toast[]) => void

const DEFAULT_TTL_MS = 4000

/** D#19: an error toast stays at least this long (or until dismissed). At the 4 s default a
 * failure was gone before an operator looking at the rig got back to the screen, and several
 * call sites asked for less than that. A call site may ask for LONGER; `0` still means sticky.
 * Info and success toasts keep whatever ttl they are given. */
export const ERROR_MIN_TTL_MS = 12_000

let nextId = 1
let toasts: Toast[] = []
const listeners = new Set<Listener>()
/** The toasts whose expiry is called off (`keepToast`): they leave only when dismissed. */
const kept = new Set<number>()
/** Each timed toast's clock: running (its timer and when it is due), or held (the time it has left). */
const clocks = new Map<number, { timer: number; due: number } | { left: number }>()
/** Whether the clocks are held (`holdToastExpiry`). */
let expiryHeld = false

function startClock(id: number, ms: number): void {
  const timer = window.setTimeout(() => {
    clocks.delete(id)
    if (!kept.has(id)) dismissToast(id)
  }, ms)
  clocks.set(id, { timer, due: Date.now() + ms })
}

/** NO NOTICE EXPIRES UNSEEN. While the pop-up column steps out of sight (Toasts.tsx: it would stand over an open menu,
 *  or a control in keyboard use, and there is no room clear of both), every timed toast's clock stops, and it runs on
 *  with the time it had left once the column is drawn again. A toast raised while they are held starts held. Sticky
 *  toasts have no clock and are unaffected. */
export function holdToastExpiry(hold: boolean): void {
  if (hold === expiryHeld) return
  expiryHeld = hold
  for (const [id, c] of clocks) {
    if (hold && 'timer' in c) {
      window.clearTimeout(c.timer)
      clocks.set(id, { left: Math.max(0, c.due - Date.now()) })
    } else if (!hold && 'left' in c) startClock(id, c.left)
  }
}

/**
 * #391: WHAT STILL POPS UP WITH POP-UPS OFF. InsaneSplash, 2026-09-29: "how do I turn off the popup
 * notifications in the bottom right of the application?" Off takes two kinds of toast out of the
 * corner:
 *  · a CONFIRMATION: a `success` toast with no button that is not prominent ("Logged", "Saved",
 *    "Uploaded to QRZ", a QSY). It confirms what the operator just did; had that failed, the toast
 *    would have been an error.
 *  · an ALERT (`alert`): a decode, a spot, a band opening, space weather, the app telling the
 *    operator about the world. Each also beeps or shows where it happened, and each has its own
 *    switch in Spots & Alerts. An alert drawn in red for loudness (a storm) is still an alert.
 * Everything else still pops up, each on the safe side of a call:
 *  · every ERROR, whatever it is about: the transmit path, the rig, the log or anything else;
 *  · every NOTICE (`info`), because a notice is how a refusal or a change on the transmit path, the
 *    rig or the log is said: "TX locked", "Nothing to log", "TX was turned back on", the voice keyer
 *    stopping an over, an export that left contacts out;
 *  · a PROMINENT toast that is not an alert: the ISS auto-arm retuning the rig, the armed pass
 *    rising, a contest start about to send the wrong exchange;
 *  · a toast with a BUTTON that is not an alert's, because that button is a control: Stop a looping
 *    alarm, Undo a delete, Tune to a net the operator asked to be reminded of, Download an update.
 */
export function popsUpWhenOff(toast: Toast): boolean {
  if (toast.alert) return false
  if (toast.kind !== 'success') return true
  return toast.prominent === true || toast.action != null
}

/** Whether the corner stack shows every toast (the default, today's behaviour) or only what
 *  `popsUpWhenOff` keeps. Each window sets its own from its settings (`setPopupNotifications`). */
let popupsOn = true
const popupListeners = new Set<Listener>()
const popups = (): Toast[] => (popupsOn ? toasts : toasts.filter(popsUpWhenOff))

function emit(): void {
  for (const fn of listeners) fn(toasts)
  const shown = popups()
  for (const fn of popupListeners) fn(shown)
}

/** Every toast raised, whether or not it pops up. */
export function subscribeToasts(fn: Listener): () => void {
  listeners.add(fn)
  fn(toasts)
  return () => {
    listeners.delete(fn)
  }
}

/** The toasts the corner stack shows: every one, or with pop-ups off only what `popsUpWhenOff`
 *  keeps. */
export function subscribePopups(fn: Listener): () => void {
  popupListeners.add(fn)
  fn(popups())
  return () => {
    popupListeners.delete(fn)
  }
}

/** Pop-ups on or off (Settings ▸ Spots & Alerts ▸ Alerts). A toast already up that the switch
 *  hides leaves the stack at once; one that must still pop up stays where it is. */
export function setPopupNotifications(on: boolean): void {
  if (on === popupsOn) return
  popupsOn = on
  const shown = popups()
  for (const fn of popupListeners) fn(shown)
}

/** #321: the least time a timed pop-up stays, in ms. 0 (the default) leaves each its own ttl, as
 *  it always was. It only ever lengthens: a longer ttl, the error floor above and a sticky `0` all
 *  stand. Read when a toast is raised, so one already up keeps its timer. Each window sets its own
 *  from its settings, as it does the pop-up switch. */
let popupMinMs = 0

/** The pop-up dwell, in seconds (Settings ▸ Spots & Alerts ▸ Alerts). Anything not a positive
 *  number is 0. */
export function setPopupMinSeconds(secs: number): void {
  popupMinMs = Number.isFinite(secs) && secs > 0 ? secs * 1000 : 0
}

export function pushToast(
  message: string,
  kind: ToastKind = 'error',
  ttlMs = DEFAULT_TTL_MS,
  opts: ToastOptions = {},
): number {
  const id = nextId++
  const toast: Toast = { id, kind, message, ...opts }
  toasts = [...toasts, toast]
  if (toast.spoken && popups().includes(toast)) unread.set(id, toast)
  emit()
  if (ttlMs > 0) {
    const ttl = Math.max(kind === 'error' ? Math.max(ttlMs, ERROR_MIN_TTL_MS) : ttlMs, popupMinMs)
    if (expiryHeld) clocks.set(id, { left: ttl })
    else startClock(id, ttl)
  }
  return id
}

export function dismissToast(id: number): void {
  kept.delete(id)
  const c = clocks.get(id)
  if (c && 'timer' in c) window.clearTimeout(c.timer)
  clocks.delete(id)
  const next = toasts.filter((t) => t.id !== id)
  if (next.length !== toasts.length) {
    toasts = next
    emit()
  }
}

/** The `spoken` toasts that popped up and a screen reader has not read. Kept apart from the toasts:
 *  one can expire while its words wait for another sound to end. */
const unread = new Map<number, Toast>()

/** Have a screen reader read a `spoken` toast, now that the voice is over. */
export function readToast(id: number): void {
  const toast = unread.get(id)
  unread.delete(id)
  if (toast) announce(toast.message, { assertive: toast.prominent })
}

/** Call off a toast's expiry: it stays until dismissed — while its action is in flight, and after
 *  the action failed, when `note` says why so the operator can act on it and press again. */
export function keepToast(id: number, note?: string): void {
  if (!toasts.some((t) => t.id === id)) return
  kept.add(id)
  if (note !== undefined) {
    toasts = toasts.map((t) => (t.id === id ? { ...t, note } : t))
    emit()
  }
}

/**
 * Run an async action and surface a friendly toast if it rejects. Returns the
 * resolved value, or null on failure (so callers can branch without throwing).
 */
export async function withErrorToast<T>(
  action: () => Promise<T>,
  fallbackMessage: string,
): Promise<T | null> {
  try {
    return await action()
  } catch (err) {
    pushToast(failureText(fallbackMessage, err), 'error')
    return null
  }
}
