// ⚠️ THIS FILE IS ON THE **MIGRATED** LIST (i18n/hardcoded-strings.test.ts): the meter's name
// and its tooltip are in the catalog under `meters.*`. The READING is not: `NN dB` is a
// measurement on WSJT-X's own scale and is built here, invariantly, then handed to the sentence.
import { t } from '../i18n'

interface Props {
  /** Backend RX RMS, normalized 0–1. Rendered as a dB level. */
  value: number
  /** Accessible label / tooltip prefix. */
  label?: string
  /** compact = thin inline bar (TopBar); full = taller bar with ticks. */
  variant?: 'compact' | 'full'
}

// Full-scale dB for the meter's top. Matches WSJT-X's scale (0..~90).
const DB_MAX = 90

/**
 * Convert the backend's normalized RMS (0–1) to a WSJT-X-style dB reading:
 * dB = 20·log10(rms) + 90.3, which mirrors WSJT-X's 10·log10(Σx²/N) on int16
 * audio. A healthy FT8 input reads ~30 dB, full scale ~90 dB — so the number is
 * directly comparable to WSJT-X's meter (aim for ~30; decodes fine ~15–60).
 */
export function rxLevelDb(value: number): number {
  const v = Number.isFinite(value) ? value : 0
  if (v <= 0) return 0
  return Math.max(0, Math.min(DB_MAX, 20 * Math.log10(v) + 90.3))
}

// Zone thresholds in dB: below ~15 is too quiet (raise RX Gain), ~15–70 decodes
// fine (aim ~30), above ~70 is too hot (back off gain / rig audio).
export function levelZone(db: number): 'low' | 'good' | 'hot' {
  if (db >= 70) return 'hot'
  if (db >= 15) return 'good'
  return 'low'
}

/**
 * Horizontal RX audio level meter on a WSJT-X-style dB scale. The fill colour
 * follows the zone (low / good / hot) so it's readable at a glance.
 */
// The default name is resolved as a parameter default — evaluated on every render, so it
// follows a locale change; a module-level constant would freeze the first locale loaded.
export function LevelMeter({ value, label = t('meters.rx.label'), variant = 'compact' }: Props) {
  const db = rxLevelDb(value)
  const pct = Math.round((db / DB_MAX) * 100)
  const z = levelZone(db)
  const dbLabel = `${Math.round(db)} dB`
  return (
    <div
      // A display well (styles.css DISPLAY WELLS): dark in both themes, zone fills in the dark
      // theme's inks — one family with the S-meter and the transmit meters.
      className={`level-meter well ${variant} ${z}`}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={DB_MAX}
      aria-valuenow={Math.round(db)}
      aria-valuetext={dbLabel}
      title={t('meters.rx.title', { label, level: dbLabel })}
    >
      <div className="level-fill" style={{ width: `${pct}%` }} />
      {/* target marker at ~30 dB — the WSJT-X sweet spot */}
      <span className="level-target" aria-hidden />
    </div>
  )
}
