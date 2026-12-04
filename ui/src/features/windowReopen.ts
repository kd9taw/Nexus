// THE WINDOWS OPEN AT THE LAST QUIT, OPENED AGAIN AT START — and the switch that turns it off.
//
// The operator pops windows out onto other monitors and leaves them there: Needed on the right, Spots and a board
// on the left, the Conditions dashboard behind. The shell keeps each window's place (one arrangement per monitor
// set-up, src-tauri window_state.rs) and which pop-outs were open when Nexus quit; this is the main window's half:
// once it is ready, open them again, one after another, each in its place.
//
// WHEN. After the first snapshot and never while the first-run setup wizard is up (#240: a window opened over the
// wizard left a new operator unable to reach it). The caller (App) makes that wait, the one the Needed board's own
// launch open has always made, and calls `reopenWindowsAtStart` once.
//
// WITHOUT TAKING THE KEYBOARD. Each window opens quiet (`openPanelWindow(name, { quiet: true })`): the shell builds it
// unfocused and focuses the main window after it (or, while the launch still holds the main window hidden behind the
// splash, leaves that to the launch, which shows and focuses it), so the main window is in front of them with the
// keyboard, and a key pressed while Nexus starts goes where it always went. Stop TX is in the main window; nothing here
// moves a control out of it.
//
// THE NEEDED BOARD keeps its own tick ("open with Nexus", on its header): on, it opens at every start, as it always
// has; off, it does not, even if it was open at the quit. That holds with the switch below on or off.
//
// THE SWITCH. Settings ▸ Appearance ▸ Windows ▸ "Reopen my windows when Nexus starts", on by default. Off, nothing
// but the Needed board's tick opens anything; places are still remembered, so a window opened by hand goes back where
// it was. APP-GLOBAL bare localStorage, the Needed tick's and the Logbook globe's classification: a standing statement
// about how this operator wants Nexus to start, read only by this window.
//
// THE NOTICE. When a window was on a monitor that is not connected, the shell put it on this screen; one line says so,
// once per start, as a toast (it takes no focus and asks nothing).
import { useEffect, useState } from 'react'
import { openPanelWindow, windowsMovedToThisScreen, windowsToReopen } from '../api'
import { t } from '../i18n'
import { pushToast } from '../toast'
import { boardOfWindowPanel } from './boards/boardWindowName'

export const REOPEN_WINDOWS_KEY = 'nexus.windows.reopen'
/** The Needed board's own "open with Nexus" tick (components/NeededPanel). */
export const NEEDED_AUTOPOP_KEY = 'nexus.needed.autopop'
const CHANGED_EVENT = 'nexus-windows-reopen-changed'

function readOn(key: string): boolean {
  try {
    return localStorage.getItem(key) !== 'off'
  } catch {
    return true // blocked storage: keep the default
  }
}

/** Turn reopening at start on or off, and tell every mounted reader in this window at once. */
export function setReopenWindows(on: boolean): void {
  try {
    localStorage.setItem(REOPEN_WINDOWS_KEY, on ? 'on' : 'off')
  } catch {
    /* blocked storage: the change still applies for this session */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<boolean>(CHANGED_EVENT, { detail: on }))
  }
}

/** The switch, re-rendering when it changes here or in another window. */
export function useReopenWindows(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState<boolean>(() => readOn(REOPEN_WINDOWS_KEY))
  useEffect(() => {
    const onChange = (e: Event) => setOn((e as CustomEvent<boolean>).detail !== false)
    const onStorage = (e: StorageEvent) => {
      if (e.key === REOPEN_WINDOWS_KEY) setOn(readOn(REOPEN_WINDOWS_KEY))
    }
    window.addEventListener(CHANGED_EVENT, onChange)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(CHANGED_EVENT, onChange)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return [on, setReopenWindows]
}

export interface StartWindows {
  /** The pop-outs open at the last quit, as the shell lists them. */
  remembered: readonly string[]
  /** Settings ▸ Appearance ▸ Windows: reopen them. */
  reopen: boolean
  /** The Needed feature is on (Settings ▸ Features). */
  neededFeature: boolean
  /** The Needed board's own "open with Nexus" tick. */
  neededTick: boolean
  /** The window names of the boards the library holds, or null when it was not read whole. */
  boards: readonly string[] | null
}

/** The windows to open at start, in order, pure: the Needed board by its own tick, then (with the switch on) every
 *  other window open at the last quit, less a board's window whose board is gone (or not known to be there). */
export function windowsToOpenAtStart(s: StartWindows): string[] {
  const out: string[] = []
  if (s.neededFeature && s.neededTick) out.push('needed')
  if (!s.reopen) return out
  for (const name of s.remembered) {
    if (name === 'needed' || out.includes(name)) continue
    if (boardOfWindowPanel(name) != null && !(s.boards ?? []).includes(name)) continue
    out.push(name)
  }
  return out
}

/** Open the start's windows one after another, quiet (the main window keeps the keyboard), then say, once, how many
 *  were moved to this screen. Every failure is swallowed: a window that cannot open is simply not there, and the main
 *  window is untouched. */
export async function reopenWindowsAtStart(s: Omit<StartWindows, 'remembered' | 'reopen' | 'neededTick'>): Promise<void> {
  const reopen = readOn(REOPEN_WINDOWS_KEY)
  let remembered: string[] = []
  if (reopen) {
    try {
      const list = await windowsToReopen()
      remembered = Array.isArray(list) ? list.filter((n) => typeof n === 'string') : []
    } catch {
      /* a browser, or the shell could not answer: nothing to reopen */
    }
  }
  const names = windowsToOpenAtStart({ ...s, remembered, reopen, neededTick: readOn(NEEDED_AUTOPOP_KEY) })
  if (names.length === 0) return
  for (const name of names) {
    await openPanelWindow(name, { quiet: true }).catch(() => {})
  }
  let moved = 0
  try {
    const n = await windowsMovedToThisScreen()
    moved = typeof n === 'number' && Number.isFinite(n) ? n : 0
  } catch {
    /* no count: no notice */
  }
  if (moved > 0) pushToast(t('windows.reopen.moved', { count: moved }), 'info')
}
