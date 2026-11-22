// THE FILTER-SHAPE GRAPHIC — the receive passband drawn from the numbers the radio reports: its width,
// its shift and the manual notch. A small picture that makes the numbers obvious; it sets nothing.
//
// WHAT IT GUARANTEES
//   · TO SCALE. The passband is drawn on the audio band the mode uses (SSB around the voice band's
//     centre, CW around the pitch), so half the width is half as wide and a shift moves it off the
//     dashed centre line by that many hertz.
//   · ONLY WHAT IS REPORTED. No width, no passband ("not reported"); the notch only while the manual
//     notch is on; a shift only where the radio reports one.
//   · NEUTRAL INK. A shape is not a state: the passband and the notch carry no signal colour.
//   · Its words are its accessible name, so a screen reader hears the same numbers.
import { t } from '../../../i18n'
import './radio.css'

const VB_W = 200
const VB_H = 60
const TOP = 8
const FOOT = 56
/** The voice band's centre, where an SSB passband sits. */
const SSB_CENTRE_HZ = 1500
/** The pitch a CW passband sits on when the radio reports none. */
export const DEFAULT_PITCH_HZ = 600

const isCw = (mode: string) => mode.toUpperCase().startsWith('CW')

/** The passband's low and high edges, in audio hertz, for a mode, a width, a shift and a CW pitch. */
export function passbandHz(mode: string, widthHz: number, shiftHz: number, pitchHz: number): [number, number] {
  const centre = (isCw(mode) ? pitchHz : SSB_CENTRE_HZ) + shiftHz
  return [centre - widthHz / 2, centre + widthHz / 2]
}

/** A width in the words a radio uses: `2.4 kHz`, `500 Hz`. */
export function widthWords(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${Math.round(hz)} Hz`
}

export interface FilterShapeProps {
  /** The mode the radio is in (`USB`, `LSB`, `CW`, `CW-R`, `AM`, `FM`). */
  mode: string
  /** The receive filter width, or null when the radio does not report it. */
  widthHz: number | null
  /** The IF shift, or null when the radio does not report one. */
  shiftHz: number | null
  /** The manual notch's frequency while the notch is on, else null. */
  notchHz: number | null
  /** The CW pitch, for a CW passband. */
  pitchHz?: number
}

export function FilterShape({ mode, widthHz, shiftHz, notchHz, pitchHz = DEFAULT_PITCH_HZ }: FilterShapeProps) {
  const cw = isCw(mode)
  const nominal = cw ? pitchHz : SSB_CENTRE_HZ
  // The view: wide enough for the passband and its skirts, centred on where the passband belongs.
  const half = widthHz == null ? 1800 : Math.max(cw ? 500 : 1800, widthHz * (cw ? 1.5 : 0.75))
  const lo = nominal - half
  const x = (hz: number) => ((hz - lo) / (2 * half)) * VB_W
  const words: string[] = []
  let pass: string | null = null
  if (widthHz != null && widthHz > 0) {
    const [a, b] = passbandHz(mode, widthHz, shiftHz ?? 0, pitchHz)
    const skirt = Math.min(12, (x(b) - x(a)) * 0.12)
    pass = [
      [x(a) - skirt, FOOT],
      [x(a) + skirt, TOP],
      [x(b) - skirt, TOP],
      [x(b) + skirt, FOOT],
    ]
      .map(([px, py]) => `${px.toFixed(2)},${py}`)
      .join(' ')
    words.push(t('radioWidgets.filter.aria', { width: widthWords(widthHz) }))
    if (shiftHz) words.push(t('radioWidgets.filter.shift', { hz: Math.round(shiftHz) }))
  } else words.push(t('radioWidgets.filter.unknown'))
  const nx = notchHz == null ? null : x(notchHz)
  const notch = nx != null && nx >= 0 && nx <= VB_W ? nx : null
  if (notch != null && pass) words.push(t('radioWidgets.filter.notch', { hz: Math.round(notchHz!) }))
  return (
    <div className="rw-filter">
      <svg viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" role="img" aria-label={words.join(', ')}>
        <line className="rw-filter-centre" x1={x(nominal)} y1={2} x2={x(nominal)} y2={VB_H - 2} />
        {pass && <polygon className="rw-filter-pass" points={pass} />}
        {pass && notch != null && <path className="rw-filter-notch" data-x={notch.toFixed(2)} d={`M${notch - 4} ${TOP} L${notch} ${TOP + 32} L${notch + 4} ${TOP}`} />}
      </svg>
    </div>
  )
}
