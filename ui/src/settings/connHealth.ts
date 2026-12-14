/** Settings ▸ Connections — what a connector row actually MEANS.
 *
 * The panel used to paint its dot straight off `stored`, a keychain read. That answered
 * "does a secret exist", not "are my QSOs getting out", so a revoked ClubLog app-password
 * or a rotated QRZ Logbook key stayed green indefinitely — the secret had not stopped
 * existing, which was the only thing being checked.
 *
 * The derivation lives here rather than as inline ternaries in SettingsPanel.tsx for the
 * same reason `registry.ts` does: it is a judgement call with an order that matters, and a
 * judgement call belongs somewhere it can be tested. Pure data + pure helpers — no React,
 * no api, no storage.
 */
import type { CredStatus } from '../types'
import { displayDate } from '../features/dateFormat'
import { t } from '../i18n'

/** The twelve states a connector row can be in.
 *  - `notAllowed` — the keyring refused this key for a whole day, so Nexus stopped asking for it
 *                (no read, no prompt) until the operator saves or tests it, switches the
 *                service off and on, or restarts Nexus (red)
 *  - `notUnlocked` — the keyring stayed locked through a day of asks, so the upload worker stopped
 *                asking it until the operator saves or tests a key, switches a service, or
 *                restarts Nexus (red); its uploads wait in the queue
 *  - `unreadable` — the keyring refused this one key while other keys read fine (on a Mac,
 *                "Deny" for that item) (red); never `locked`, which the Connections log beside
 *                it contradicts, and never `none`: the item is there
 *  - `locked`  — the OS keyring is locked or not running, so whether a credential is stored
 *                cannot be told, for a service the operator set up (red); never `none`, which
 *                sends the operator to re-enter it
 *  - `lockedQuiet` — the same, for a service with no sign of being set up outside the keyring
 *                (grey): it may still hold a key, so never `none` either
 *  - `none`    — no credential stored; nothing has been configured (grey)
 *  - `paused`  — a session kill-switch is holding every upload back (red)
 *  - `failing` — the last thing that happened was a failure (red)
 *  - `off`     — it uploads, but the operator turned auto-upload off (grey)
 *  - `working` — an upload got through, and nothing has failed since (green)
 *  - `lookup`  — lookup-only; it never uploads, so it cannot be behind (grey)
 *  - `idle`    — stored, enabled, and never once verified (amber) */
export type ConnState = 'notAllowed' | 'notUnlocked' | 'unreadable' | 'locked' | 'lockedQuiet' | 'none' | 'paused' | 'failing' | 'off' | 'working' | 'lookup' | 'idle'

/** Which state a row is in. The ORDER is the design:
 *
 *  0. A key Nexus stopped asking for beats everything: nothing reads it until the operator acts,
 *     and the row says what to do. Then a keyring the upload worker stopped asking, for the same
 *     reason: whatever the row's own read found, its uploads wait until the operator acts. After it, a keyring that cannot be read beats everything
 *     else: nothing below can be told, and `stored` is false only because the key could not be
 *     seen. Red for a service the operator set up;
 *     grey for one with no sign of it outside the keyring (a red row nobody configured is noise),
 *     but never `none` — RepeaterBook's token, Winlink's password or a key whose upload is off
 *     may well be there, and "no credential" would send the operator to enter it again. A key
 *     refused while others read fine is that key's own refusal, red whether set up or not: the
 *     item it refused is there.
 *  1. No credential beats everything — there is nothing to be healthy about.
 *  2. A kill-switch beats a stale success: while it is set, nothing is being sent at all.
 *  3. A failure not OLDER than the last success beats that success. ⚠️ Not older, not newer:
 *     the stamps are whole seconds, so a success and a failure inside one second compare
 *     equal, and a strict `>` rendered that tie GREEN — and green stayed until the next
 *     failure. The tie is reachable (the auto-push worker loops with no spacing between legs
 *     and a LAN Cloudlog answers in milliseconds) and it resolves red, because a wrong
 *     `failing` is corrected by the next successful push while a wrong `working` is a
 *     connector claiming to work at the moment it does not.
 *  4. Deliberately off beats "never verified" — an operator who turned it off is not
 *     looking at a problem.
 *  5. A success with nothing failing since is working.
 *  6. Lookup-only connectors never upload, so there is nothing to have gone wrong.
 *  7. Everything left is stored, on, and has never been exercised. ⚠️ THIS is the case the
 *     panel used to render GREEN, and it is the whole point of the change: honest
 *     degradation. "No news" is not good news; it is no news.
 */
export function connState(c: CredStatus): ConnState {
  if (c.keyNotAllowed) return 'notAllowed'
  if (c.keyringNotAsked) return 'notUnlocked'
  if (c.keyringUnavailable) return c.keyUnreadable ? 'unreadable' : c.configured ? 'locked' : 'lockedQuiet'
  if (!c.stored) return 'none'
  if (c.paused) return 'paused'
  if (
    c.lastFailureUnix != null &&
    (c.lastSuccessUnix == null || c.lastFailureUnix >= c.lastSuccessUnix)
  )
    return 'failing'
  if (c.uploads && !c.enabled) return 'off'
  if (c.lastSuccessUnix != null) return 'working'
  if (!c.uploads) return 'lookup'
  return 'idle'
}

/** The `.conn-dot` / `.conn-state` modifier for a state. Four colours, not seven: the
 *  phrase beside the dot carries the distinction, the dot only has to say good/bad/unsure. */
export function dotClass(s: ConnState): 'on' | 'bad' | 'warn' | 'off' {
  switch (s) {
    case 'working':
      return 'on'
    case 'notAllowed':
    case 'notUnlocked':
    case 'unreadable':
    case 'locked':
    case 'failing':
    case 'paused':
      return 'bad'
    case 'idle':
      return 'warn'
    default:
      return 'off'
  }
}

/** The words beside the dot. Plain, and each says what to DO where there is something. */
export function stateLabel(s: ConnState): string {
  switch (s) {
    case 'notAllowed':
      return 'key not allowed: allow it in Settings'
    case 'notUnlocked':
      return t('settings.connState.keyringNotUnlocked')
    case 'unreadable':
      return 'key could not be read from the keyring'
    case 'locked':
      return 'keyring locked or not running'
    case 'lockedQuiet':
      return 'keyring locked'
    case 'none':
      return 'no credential'
    case 'paused':
      return 'paused — auth failed, fix credentials'
    case 'failing':
      return 'failing'
    case 'off':
      return 'auto-upload off'
    case 'working':
      return 'working'
    case 'lookup':
      return 'lookup only'
    case 'idle':
      return 'stored — not verified yet'
  }
}

/** Compact "how long ago" for a row.
 *
 *  `neededFilters.ts`'s `ageLabel` caps at minutes and would print "10080 min ago" for a
 *  week, which is exactly the range this panel lives in — a connector can easily go a
 *  fortnight between uploads. So: minutes, then hours, then an actual date past ~48 h,
 *  because "312h ago" is not something anyone reads as a fortnight. */
export function whenLabel(unix: number | null | undefined, now = Date.now()): string {
  if (unix == null || unix <= 0) return ''
  const secs = Math.max(0, Math.floor(now / 1000 - unix))
  if (secs < 90) return 'just now'
  const m = Math.floor(secs / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h ago`
  const d = new Date(unix * 1000)
  return displayDate(d, 'local', () => d.toLocaleDateString())
}

/** The second line of a row: when it last worked, or when and why it last failed. Empty
 *  when there is nothing honest to say — an empty string renders as no line at all.
 *
 *  A success names the event that actually happened. #245 gave the QRZ callbook row real
 *  timestamps for the first time, and it went straight to "last upload 3m ago" — for a
 *  connector whose `uploads` flag is false and which has never uploaded anything in its life.
 *  This line is the panel's whole explanation of what the green dot means, so naming the wrong
 *  event undoes the fix that produced it. */
export function whenText(c: CredStatus, s: ConnState, now = Date.now()): string {
  if (s === 'failing' || s === 'paused') {
    const when = whenLabel(c.lastFailureUnix, now)
    const why = c.lastFailureDetail?.trim()
    if (!when && !why) return ''
    // NOT the service's own words. Every producer of this field hands over one of Nexus's
    // own sentences — an upload stamp's failure CLASS, or a `ConnDetail` literal off the
    // conn-health allow-list — so it is safe to render verbatim. It said "the service's own
    // words, sanitized upstream" until round 5 replaced the prose with a class, and a
    // comment promising a scrub that no longer exists is how the next scrub gets skipped.
    return `failed ${when}${why ? ` — ${why}` : ''}`.trim()
  }
  const when = whenLabel(c.lastSuccessUnix, now)
  return when ? `last ${c.uploads ? 'upload' : 'lookup'} ${when}` : ''
}
