// ZERO THE LOWER DIGITS (#647): stepping a digit of a dial also sets every digit below it to 0, so
// 14.07412 with its 1 kHz digit stepped up reads 14.07500 instead of 14.07512. Off as it ships.
//
// The setting is `settings.zeroLowerDigits`, stored with the station and mirrored to localStorage on
// settings load/save as `scaleDigits.ts` mirrors its own, so every dial (a pop-out's included) reads it
// without the settings object being handed down to it. Read when a digit is stepped, never drawn, so
// nothing here re-renders. The arithmetic is `wheelTuningPolicy.ts` `withLowerDigitsZero`.

/** localStorage key the setting is mirrored to (App writes it on load/save). */
export const ZERO_LOWER_DIGITS_KEY = 'nexus.zeroLowerDigits'

/** The operator's choice right now. */
export function zeroLowerDigits(): boolean {
  try {
    return localStorage.getItem(ZERO_LOWER_DIGITS_KEY) === '1'
  } catch {
    return false
  }
}

/** Mirror the persisted setting: only `true` turns it on. */
export function setZeroLowerDigitsMirror(setting: unknown): void {
  try {
    localStorage.setItem(ZERO_LOWER_DIGITS_KEY, setting === true ? '1' : '0')
  } catch {
    /* private mode / quota: the lower digits stay, as shipped */
  }
}
