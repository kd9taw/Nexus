import { useCallback, useMemo, useRef, useState } from 'react'
import { FEATURES, type FeatureId, type View } from './features/registry'
import {
  applyProfile as applyProfileState,
  applyProfiles as applyProfilesState,
  defaultState,
  dismissReveal as dismissRevealState,
  landingFor,
  normalizeState,
  toggleFeature,
  type FeatureState,
} from './features/state'
import type { ProfileId } from './features/profiles'
import { durableGet, durableSet } from './features/durableStore'
import { mailShown } from './features/mailDev'

const STORAGE_KEY = 'nexus.features.v1'

/** Load persisted state, or first-run default (Everything). Guarded — storage
 * access can throw in some private modes (matches the useTheme pattern). */
function readInitial(): FeatureState {
  try {
    const raw = durableGet(STORAGE_KEY)
    if (raw != null) return normalizeState(JSON.parse(raw))
  } catch {
    /* unreadable / malformed — fall through to default */
  }
  return defaultState()
}

/** Read the persisted enabled operating-mode flags WITHOUT the hook — for standalone
 * surfaces (e.g. the popped-out Needed panel) that fetch needs on their own
 * cadence and must gate CW/Phone rows the same way the docked Needed board does, and open a
 * JS8, JTTY or PSK row's own screen only while it is on. Falls back to the default state
 * (everything-except-Field-Day → all six on) if unreadable. */
export function readEnabledModes(): { cw: boolean; phone: boolean; rtty: boolean; psk: boolean; js8: boolean; jtty: boolean } {
  try {
    const raw = durableGet(STORAGE_KEY)
    const state = raw != null ? normalizeState(JSON.parse(raw)) : defaultState()
    return {
      cw: state.enabled.cw !== false,
      phone: state.enabled.phone !== false,
      rtty: state.enabled.rtty !== false,
      psk: state.enabled.psk !== false,
      js8: state.enabled.js8 !== false,
      jtty: state.enabled.jtty !== false,
    }
  } catch {
    const d = defaultState()
    return {
      cw: d.enabled.cw !== false,
      phone: d.enabled.phone !== false,
      rtty: d.enabled.rtty !== false,
      psk: d.enabled.psk !== false,
      js8: d.enabled.js8 !== false,
      jtty: d.enabled.jtty !== false,
    }
  }
}

/** Is this section on? [`readEnabledModes`]'s read for one id, for a window with no hook state of
 * its own: the Memories pop-out asking whether a memory's recorded screen can be opened. */
export function readFeatureOn(id: FeatureId): boolean {
  try {
    const raw = durableGet(STORAGE_KEY)
    return (raw != null ? normalizeState(JSON.parse(raw)) : defaultState()).enabled[id] !== false
  } catch {
    return defaultState().enabled[id] !== false
  }
}

/** A goal profile rebuilds the whole enabled-set from its bundle, and Mail is in none, so while Mail
 * is hidden (features/mailDev) a switch would save it off where the operator cannot see the switch
 * flip. Carry the saved choice over unchanged instead; with NEXUS_MAIL_DEV=1 the bundle decides. */
function keepHiddenMail(prev: FeatureState, next: FeatureState): FeatureState {
  if (mailShown() || next.enabled.mail === prev.enabled.mail) return next
  return { ...next, enabled: { ...next.enabled, mail: prev.enabled.mail } }
}

/** The features the registry marks `hidden`: the same marker gen-shipped reads to leave them out of
 *  docs/shipped.json, so the screen the app hides and the list the website reads cannot disagree. */
const HIDDEN: FeatureId[] = FEATURES.filter((f) => f.hidden).map((f) => f.id)

function persist(state: FeatureState): void {
  try {
    durableSet(STORAGE_KEY, JSON.stringify(state))
  } catch {
    /* full / unavailable — in-memory state still applies this session */
  }
}

export interface FeaturesApi {
  /** The active profile (or 'custom' after a manual tweak). */
  profile: FeatureState['profile']
  /** Resolved enabled-set across all feature ids. */
  enabled: Record<FeatureId, boolean>
  /** Is a feature on? (core always true.) */
  isOn: (id: FeatureId) => boolean
  /** Flip one feature (no-op for core); cascades deps/dependents. */
  toggle: (id: FeatureId) => void
  /** Switch to a goal profile (re-applies its bundle). */
  applyProfile: (id: ProfileId) => void
  /** Apply a UNION of profiles (wizard multi-select), plus `extraOn` features to
   * force-enable regardless of the profiles (the wizard's CW/Phone mode choice). */
  applyProfiles: (ids: ProfileId[], extraOn?: FeatureId[]) => void
  /** The active profile's landing view (custom → operate). */
  landing: View
  /** True when there was no persisted feature state at startup (a fresh install
   * — gates the first-run wizard so existing users aren't shown it). */
  firstRun: boolean
  /** Reveal nudges the operator has dismissed (by triggering achievement id). */
  dismissedReveals: string[]
  /** Permanently dismiss the reveal nudge for an achievement id. */
  dismissReveal: (achievementId: string) => void
  /** This launch was started with `NEXUS_MAIL_DEV=1`: the only way Mail is shown (features/mailDev). */
  mailDev: boolean
}

/**
 * The modular-features hook: persisted enabled-set + profile, with dependency-safe
 * toggles and profile switching. Pure transitions live in `features/state.ts`;
 * this just adds React state + localStorage. Call once at the app root.
 */
export function useFeatures(): FeaturesApi {
  const [state, setState] = useState<FeatureState>(readInitial)
  // Captured once on first render, before any persist() — true only for a
  // genuinely fresh install. Lazy so the storage read happens exactly once.
  const firstRunRef = useRef<boolean | null>(null)
  if (firstRunRef.current === null) {
    // ⚠️ THROUGH THE DURABLE LAYER, not localStorage directly. Once this key became durable
    // its whole purpose is to survive a localStorage wipe — and an operator who has just
    // survived one would otherwise be told they are a fresh install and shown the first-run
    // wizard, which is a worse version of the bug this promotion fixes.
    try {
      firstRunRef.current = durableGet(STORAGE_KEY) == null
    } catch {
      firstRunRef.current = false
    }
  }

  const toggle = useCallback(
    (id: FeatureId) => setState((s) => {
      const next = toggleFeature(s, id)
      persist(next)
      return next
    }),
    [],
  )

  const applyProfile = useCallback(
    // Preserve prior reveal dismissals across a profile switch.
    (id: ProfileId) => setState((s) => {
      const next = keepHiddenMail(s, applyProfileState(id, s.dismissedReveals))
      persist(next)
      return next
    }),
    [],
  )

  const applyProfiles = useCallback(
    (ids: ProfileId[], extraOn: FeatureId[] = []) => setState((s) => {
      const next = keepHiddenMail(s, applyProfilesState(ids, s.dismissedReveals, extraOn))
      persist(next)
      return next
    }),
    [],
  )

  const dismissReveal = useCallback(
    (achievementId: string) => setState((s) => {
      const next = dismissRevealState(s, achievementId)
      persist(next)
      return next
    }),
    [],
  )

  // A feature the registry marks `hidden` (Mail, hidden until it works: features/mailDev) reads as
  // off whatever the saved features say. Only what is READ is masked; the saved choice is left as it
  // was, so a station that had Mail on finds it on again the day it returns.
  const mailDev = mailShown()
  const enabled = useMemo(() => {
    if (mailDev || !HIDDEN.some((id) => state.enabled[id])) return state.enabled
    const out = { ...state.enabled }
    for (const id of HIDDEN) out[id] = false
    return out
  }, [state.enabled, mailDev])

  const isOn = useCallback((id: FeatureId) => enabled[id] !== false, [enabled])

  const landing = useMemo(() => landingFor(state), [state])

  return {
    profile: state.profile,
    enabled,
    isOn,
    toggle,
    applyProfile,
    applyProfiles,
    landing,
    firstRun: firstRunRef.current ?? false,
    dismissedReveals: state.dismissedReveals,
    dismissReveal,
    mailDev,
  }
}
