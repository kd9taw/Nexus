// THE SCALE DIGITS SIZE (#586) — how big the numbers on the frequency scale under every waterfall
// and scope are (`freqScale.ts`), on top of the size UI scale already gives them.
//
// A tester with poor eyesight needed bigger scale digits without the whole screen growing, which is
// what UI scale does. This is one factor, 80 to 160 % with 100 % as it ships, multiplied into the
// scale strip's text scale only: the digits, the room kept between labels, and the strip's height
// (which follows its text). Every other piece of text on the picture — the markers, the plates, the
// paused chip — keeps the UI scale alone.
//
// The setting is `settings.scaleDigitsPct`, stored with the station like the date format, and
// mirrored to localStorage on settings load/save exactly as `dateFormat.ts` mirrors that one, so a
// canvas loop that never sees the settings object reads it synchronously, and every window (a
// torn-off waterfall included) picks up a change.
//
// What this module guarantees:
//   · ANY stored value is read inside 80-160: a number out of range is clamped, anything that is
//     not a number is 100.
//   · 100 % is a factor of exactly 1, so a station that never touches the setting draws every scale
//     byte for byte as it did before the setting existed.

import { useEffect, useState } from 'react'

export const SCALE_DIGITS_MIN = 80
export const SCALE_DIGITS_MAX = 160
export const SCALE_DIGITS_DEFAULT = 100
/** The choices Settings offers, in percent. */
export const SCALE_DIGITS_STEPS: readonly number[] = [80, 90, 100, 120, 140, 160]

/** localStorage key the setting is mirrored to (App writes it on load/save). */
export const SCALE_DIGITS_KEY = 'nexus.scaleDigitsPct'
const CHANGED = 'nexus-scale-digits-changed'

/** A stored value as a percent inside the range: clamped, rounded, and 100 for a non-number. */
export function asScaleDigitsPct(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n)) return SCALE_DIGITS_DEFAULT
  return Math.min(SCALE_DIGITS_MAX, Math.max(SCALE_DIGITS_MIN, Math.round(n)))
}

// APP-GLOBAL, bare localStorage, as `dateFormat.ts`: one value every window shares. Cached, because
// the canvas loops read it every frame; a `storage` event (another window) or a save here drops it.
let cached: number | null = null
function readKey(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(SCALE_DIGITS_KEY) : null
  } catch {
    return null
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === SCALE_DIGITS_KEY || e.key === null) cached = null
  })
}

/** The operator's choice right now, in percent. */
export function getScaleDigitsPct(): number {
  return (cached ??= asScaleDigitsPct(readKey()))
}

/** The factor the scale strip's text scale is multiplied by: 1 at 100 %. */
export function scaleDigitsFactor(): number {
  return getScaleDigitsPct() / 100
}

/** Mirror the persisted setting so every canvas reads it synchronously. Fires a same-window event
 *  too — a `storage` event only reaches OTHER windows. */
export function setScaleDigitsMirror(setting: unknown): void {
  const v = asScaleDigitsPct(setting)
  const prev = getScaleDigitsPct()
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(SCALE_DIGITS_KEY, String(v))
  } catch {
    /* private mode / quota: the choice still holds for this window, and again once settings load */
  }
  cached = v
  if (prev !== v && typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED))
}

/** The factor, re-rendering when it changes (another window, or a save in this one). */
export function useScaleDigitsFactor(): number {
  const [f, setF] = useState(scaleDigitsFactor)
  useEffect(() => {
    // The module's own `storage` listener, added first, has already dropped the cache.
    const on = () => setF(scaleDigitsFactor())
    window.addEventListener('storage', on)
    window.addEventListener(CHANGED, on)
    return () => {
      window.removeEventListener('storage', on)
      window.removeEventListener(CHANGED, on)
    }
  }, [])
  return f
}
