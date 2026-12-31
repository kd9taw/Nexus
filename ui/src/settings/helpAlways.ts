// "Always show help" in Settings: every help text on the page, as it was before it went behind a "?". Off by default.
//
// ONE FOR THE STATION'S WINDOWS, plain localStorage (never surfaceGet/surfaceSet): it says how this person reads
// Settings, not what a window is shaped like. It is not part of the settings file.
import { useSyncExternalStore } from 'react'

export const HELP_ALWAYS_KEY = 'nexus.settings.helpAlways'

const listeners = new Set<() => void>()
// Where storage is refused the write is lost, so the choice still holds for this session.
let unsaved: boolean | null = null

export function helpAlways(): boolean {
  if (unsaved !== null) return unsaved
  try {
    return localStorage.getItem(HELP_ALWAYS_KEY) === 'on'
  } catch {
    return false
  }
}

export function setHelpAlways(on: boolean): void {
  try {
    localStorage.setItem(HELP_ALWAYS_KEY, on ? 'on' : 'off')
    unsaved = null
  } catch {
    unsaved = on
  }
  listeners.forEach((f) => f())
}

function subscribe(f: () => void): () => void {
  listeners.add(f)
  // Another window of the station flipped it.
  const other = (e: StorageEvent) => {
    if (e.key === HELP_ALWAYS_KEY) f()
  }
  window.addEventListener('storage', other)
  return () => {
    listeners.delete(f)
    window.removeEventListener('storage', other)
  }
}

export function useHelpAlways(): boolean {
  return useSyncExternalStore(subscribe, helpAlways, () => false)
}
