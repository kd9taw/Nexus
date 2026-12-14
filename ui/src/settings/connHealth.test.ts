// The Connections-row state machine. One case per state, plus the regression that is the
// whole reason this module exists: a stored-but-never-exercised connector must NOT read as
// working. Before this, `stored` alone painted the dot, so a revoked credential stayed
// green for as long as the secret sat in the keychain.
import { describe, it, expect } from 'vitest'
import { connState, dotClass, stateLabel, whenLabel, whenText } from './connHealth'
import type { CredStatus } from '../types'

/** A healthy uploading connector; each case overrides only what it is about. */
function cred(over: Partial<CredStatus> = {}): CredStatus {
  return {
    id: 'clublog',
    connector: 'ClubLog',
    stored: true,
    identity: 'kd9taw@example.invalid',
    uploads: true,
    enabled: true,
    lastSuccessUnix: null,
    lastFailureUnix: null,
    lastFailureDetail: null,
    paused: false,
    ...over,
  }
}

describe('connState covers every row a connector can be in', () => {
  it('no credential stored beats everything else', () => {
    // Even with a failure on record: there is nothing configured to be broken.
    expect(connState(cred({ stored: false, lastFailureUnix: 5 }))).toBe('none')
  })

  it('a locked or absent keyring is said as such, never as no credential', () => {
    // The backend could not tell whether a key is stored, so `stored` is false; reading that as
    // "no credential" is what sends an operator to enter a key that is still there.
    const locked = cred({ stored: false, keyringUnavailable: true, configured: true, lastFailureUnix: 5 })
    expect(connState(locked)).toBe('locked')
    expect(stateLabel('locked')).toBe('keyring locked or not running')
    expect(dotClass('locked')).toBe('bad')
    // A genuinely missing key still says so, with or without the field.
    expect(connState(cred({ stored: false, keyringUnavailable: false }))).toBe('none')
    expect(connState(cred({ stored: false }))).toBe('none')
  })

  it('a locked keyring turns only a service the operator set up red, and no row reads no credential', () => {
    // A service that shows no sign of being set up (RepeaterBook and Winlink never can; an upload
    // switched off) may still hold a key: grey, and never "no credential", which would send the
    // operator to enter it again. A red row the operator never configured would be noise.
    for (const quiet of [
      cred({ stored: false, keyringUnavailable: true, configured: false }),
      cred({ stored: false, keyringUnavailable: true }),
    ]) {
      const s = connState(quiet)
      expect(s).not.toBe('none')
      expect(s).toBe('lockedQuiet')
      expect(dotClass(s)).toBe('off')
      expect(stateLabel(s)).toBe('keyring locked')
    }
    expect(connState(cred({ stored: false, keyringUnavailable: true, configured: true }))).toBe('locked')
    // CONTROL: a keyring that answered with no key is still "no credential".
    expect(connState(cred({ stored: false, keyringUnavailable: false, configured: false }))).toBe('none')
  })

  it('a key the keyring refused while others read is named as unreadable, never as a locked keyring', () => {
    // On a Mac, "Deny" for one item: the Connections log says the key could not be read though
    // other keys read fine, and the row beside it must agree rather than say "keyring locked".
    const denied = cred({ stored: false, keyringUnavailable: true, keyUnreadable: true, configured: true })
    const s = connState(denied)
    expect(s).toBe('unreadable')
    expect(stateLabel(s)).toBe('key could not be read from the keyring')
    expect(stateLabel(s)).not.toMatch(/locked/)
    expect(dotClass(s)).toBe('bad')
    // An item the keyring refused exists, set up or not: still never "no credential".
    expect(connState(cred({ stored: false, keyringUnavailable: true, keyUnreadable: true }))).toBe('unreadable')
    // CONTROL: a keyring that refused every read is still locked.
    expect(connState(cred({ stored: false, keyringUnavailable: true, keyUnreadable: false, configured: true }))).toBe('locked')
  })

  it('a key Nexus stopped asking for says so, and what to do, before anything else', () => {
    // After a day of refusals the upload worker stops reading the key until the operator acts;
    // Settings does not read it either, so the row must not fall back to "keyring locked".
    for (const row of [
      cred({ stored: false, keyringUnavailable: true, keyUnreadable: true, keyNotAllowed: true, configured: true }),
      cred({ stored: false, keyringUnavailable: true, keyNotAllowed: true }),
      cred({ stored: true, keyNotAllowed: true, lastSuccessUnix: 100 }),
    ]) {
      const s = connState(row)
      expect(s).toBe('notAllowed')
      expect(stateLabel(s)).toBe('key not allowed: allow it in Settings')
      expect(dotClass(s)).toBe('bad')
    }
    // CONTROL: without it the row is what it was.
    expect(connState(cred({ stored: false, keyringUnavailable: true, keyUnreadable: true, keyNotAllowed: false }))).toBe('unreadable')
  })

  it('a keyring Nexus stopped asking says so, and what to do, before what the row read', () => {
    // After a day of asks a locked keyring is not asked again until the operator acts; the row says
    // so whatever its own read found, and only a key Nexus stopped asking for comes before it.
    for (const row of [
      cred({ stored: false, keyringUnavailable: true, configured: true, keyringNotAsked: true }),
      cred({ stored: false, keyringUnavailable: true, keyUnreadable: true, keyringNotAsked: true }),
      cred({ stored: true, keyringNotAsked: true, lastSuccessUnix: 100 }),
    ]) {
      const s = connState(row)
      expect(s).toBe('notUnlocked')
      expect(stateLabel(s)).toBe('keyring not unlocked: unlock it or save a key to try again')
      expect(dotClass(s)).toBe('bad')
    }
    expect(connState(cred({ keyNotAllowed: true, keyringNotAsked: true }))).toBe('notAllowed')
    // CONTROL: without it the row is what it was.
    expect(connState(cred({ stored: false, keyringUnavailable: true, configured: true, keyringNotAsked: false }))).toBe('locked')
  })

  it('a kill-switch beats a stale success', () => {
    expect(connState(cred({ paused: true, lastSuccessUnix: 100 }))).toBe('paused')
  })

  it('a failure NEWER than the last success is failing', () => {
    expect(connState(cred({ lastSuccessUnix: 100, lastFailureUnix: 200 }))).toBe('failing')
  })

  it('a failure OLDER than the last success is not — it recovered', () => {
    expect(connState(cred({ lastSuccessUnix: 200, lastFailureUnix: 100 }))).toBe('working')
  })

  it('a failure with no success ever is failing', () => {
    expect(connState(cred({ lastFailureUnix: 100 }))).toBe('failing')
  })

  it('a failure in the SAME SECOND as the success before it is failing', () => {
    // ⛔ The stamps are whole seconds (`now_unix`), so "newer" and "same second" are not the
    // same question, and a strict `>` answered the wrong one: an upload that succeeded and
    // then failed inside one second rendered GREEN and stayed green until the next failure.
    // Reachable, not theoretical — the auto-push worker loops with no spacing between legs
    // and a Cloudlog instance on the LAN answers in milliseconds.
    //
    // The tie resolves to `failing` because it is the honest half of an unknowable order:
    // a wrong `failing` is corrected by the next successful push, a wrong `working` is a
    // connector claiming to work at the moment it does not — the same lie in a new costume,
    // and #245's whole subject.
    expect(connState(cred({ lastSuccessUnix: 100, lastFailureUnix: 100 }))).toBe('failing')
    // The control: the reverse ordering must still recover, or "the tie is red" would be
    // satisfied by a comparison that simply always reads red.
    expect(connState(cred({ lastSuccessUnix: 101, lastFailureUnix: 100 }))).toBe('working')
  })

  it('deliberately switched off is not a problem', () => {
    expect(connState(cred({ enabled: false }))).toBe('off')
  })

  it('lookup-only connectors are never behind', () => {
    // RepeaterBook / the QRZ callbook push nothing, so "no uploads" is their normal state.
    expect(connState(cred({ id: 'repeaterbook', uploads: false, enabled: true }))).toBe('lookup')
  })

  // ⭐ THE REGRESSION. This exact row rendered green before the change.
  it('stored, on, and NEVER VERIFIED is amber — not working', () => {
    const never = cred({ lastSuccessUnix: null, lastFailureUnix: null })
    expect(connState(never)).not.toBe('working')
    expect(connState(never)).toBe('idle')
    expect(dotClass(connState(never))).toBe('warn')
    expect(stateLabel(connState(never))).toMatch(/not verified yet/)
  })

  it('a real success with nothing since is working — the positive control', () => {
    // Without this passing, a connState hard-coded to 'idle' would satisfy the case above.
    expect(connState(cred({ lastSuccessUnix: 100 }))).toBe('working')
    expect(dotClass('working')).toBe('on')
  })

  it('maps failing and paused to the same red dot, and the rest to a quiet one', () => {
    expect(dotClass('failing')).toBe('bad')
    expect(dotClass('paused')).toBe('bad')
    expect(dotClass('none')).toBe('off')
    expect(dotClass('off')).toBe('off')
    expect(dotClass('lookup')).toBe('off')
  })
})

describe('whenLabel stays readable across the range a connector actually spans', () => {
  const now = 1_754_600_000_000 // ms
  const at = (secsAgo: number) => Math.floor(now / 1000) - secsAgo

  it('says nothing for a missing or zero stamp', () => {
    expect(whenLabel(null, now)).toBe('')
    expect(whenLabel(0, now)).toBe('')
  })

  it('reads in minutes, then hours, then a date', () => {
    expect(whenLabel(at(30), now)).toBe('just now')
    expect(whenLabel(at(600), now)).toBe('10m ago')
    expect(whenLabel(at(3 * 3600), now)).toBe('3h ago')
    // The case ageLabel() could not do: a week out, "10080 min ago" is unreadable.
    const week = whenLabel(at(7 * 86400), now)
    expect(week).not.toMatch(/min|m ago|h ago/)
    expect(week).toBe(new Date(at(7 * 86400) * 1000).toLocaleDateString())
  })
})

describe('whenText says which thing happened', () => {
  const now = 1_754_600_000_000
  const at = (secsAgo: number) => Math.floor(now / 1000) - secsAgo

  it('carries the service reason on a failure', () => {
    const c = cred({ lastFailureUnix: at(600), lastFailureDetail: 'invalid app password' })
    expect(whenText(c, 'failing', now)).toBe('failed 10m ago — invalid app password')
  })

  it('reports the last success when working', () => {
    expect(whenText(cred({ lastSuccessUnix: at(600) }), 'working', now)).toBe('last upload 10m ago')
  })

  it('says lookup, not upload, for a connector that never uploads', () => {
    // #245 gave the QRZ callbook row real timestamps for the first time, and the row went
    // straight to "last upload 3m ago" — for a connector whose own `uploads` flag is false
    // and which has never uploaded anything. The line is the panel's whole explanation of
    // what the green dot means, so naming the wrong event undoes the fix it is reporting.
    const callbook = cred({ id: 'qrz-xml', uploads: false, lastSuccessUnix: at(180) })
    expect(whenText(callbook, 'working', now)).toBe('last lookup 3m ago')
    // The control: an uploading connector is unchanged.
    expect(whenText(cred({ lastSuccessUnix: at(180) }), 'working', now)).toBe('last upload 3m ago')
  })

  it('says nothing rather than something empty when there is no history', () => {
    expect(whenText(cred(), 'idle', now)).toBe('')
    expect(whenText(cred({ stored: false }), 'none', now)).toBe('')
  })
})
