// Platform detection for operator-facing text and modifier chords.
//
// The gesture/chord POLICY is platform-independent on purpose — Ctrl and Cmd are both
// accepted everywhere they gate an action (cheap, harmless, and it means a mac operator's
// ⌘ muscle memory and a Windows habit both work on either box). Only the LABELS branch:
// advertising "Ctrl" to a mac operator points them at the OS right-click gesture
// (Ctrl+click) or Mission Control's Spaces chords (Ctrl+digit). Module-level so every
// label site agrees; the same check SettingsPanel has used since the serial-hint work.

/** True on macOS — Tauri's WKWebView reports "Macintosh" in the user agent. */
export const IS_MAC = navigator.userAgent.includes('Mac')

/** True on Windows — Tauri's WebView2 (Chromium) reports "Windows NT" in the user agent.
 *
 * Deliberately a POSITIVE Windows test, not `!IS_MAC`: Linux is its own third case, and the one
 * caller that needs this (the one-click FlexRadio apply) is branching on whether FlexRadio's own
 * Windows-only suite — SmartSDR CAT and the DAX drivers — can exist on this machine at all. On
 * Linux it cannot, exactly as on a Mac. */
export const IS_WINDOWS = navigator.userAgent.includes('Windows')

/** True on Linux — Tauri's WebKitGTK reports "X11; Linux" in the user agent. A positive test, as
 * IS_WINDOWS is; Android's "Linux; Android" is not it. */
export const IS_LINUX = navigator.userAgent.includes('Linux') && !navigator.userAgent.includes('Android')

/** A digit/letter chord label in the platform's own vocabulary: `modChord('1')` is
 * "⌘1" on a Mac and "Ctrl+1" elsewhere. */
export function modChord(key: string | number): string {
  return IS_MAC ? `⌘${key}` : `Ctrl+${key}`
}

/** A chord with named modifiers in the platform's own vocabulary: `keyChord(['alt'], 'Q')` is "⌥Q" on a Mac
 * and "Alt+Q" elsewhere; `keyChord(['ctrl', 'shift'], 1)` is "⌃⇧1" and "Ctrl+Shift+1". */
export function keyChord(mods: readonly ('ctrl' | 'alt' | 'shift')[], key: string | number): string {
  const mac = { ctrl: '⌃', alt: '⌥', shift: '⇧' } as const
  const pc = { ctrl: 'Ctrl+', alt: 'Alt+', shift: 'Shift+' } as const
  return mods.map((m) => (IS_MAC ? mac[m] : pc[m])).join('') + key
}

/** The favourite-memory recall chord for slot `n` (features/memories `hotkeyRecallTarget`): Ctrl+Shift+n. */
export function memoryChord(n: number): string {
  return keyChord(['ctrl', 'shift'], n)
}

/** The bare primary-modifier label for gesture hints ("⌘ = both" / "Ctrl = both"). */
export const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl'

/** Where F-key bindings are advertised, the one fact a default Mac keyboard hides:
 * F1–F12 are media keys until Fn is held or the system setting flips. Appended to
 * tooltips on the Mac only — everywhere else it is noise. */
export const FN_KEY_HINT =
  'On Mac keyboards F-keys need Fn held — or enable "Use F1, F2, etc. keys as standard function keys" in System Settings ▸ Keyboard'
