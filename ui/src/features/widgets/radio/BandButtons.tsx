// THE BAND BUTTONS — the Phone/CW band grid, each button tinted by the forecast: green open, amber fair,
// neutral grey closed, untinted with a dashed outline for no data. Never red: red is transmit and stop.
//
// WHAT IT GUARANTEES
//   · ONE SOURCE. The condition is the band menu's own (bandConditions `useBandConditions`, over the
//     propagation advisory), so a button can never say "open" while the menu beside it says "closed";
//     unknown is never green (that module's rule).
//   · NEVER COLOUR ALONE. Each button's title is the forecast's own words; the tint is a second carrier.
//   · THE BAND YOU ARE ON carries the calm selection look (full ink, thin accent underline) over its tint.
//   · NO DEAD CONTROLS. Given a band handler the cells are buttons that pick the band; without one they
//     are plain cells, never buttons that do nothing. Picking a band moves the rig; nothing here keys.
import { t } from '../../../i18n'
import type { BandCondition } from '../../../bandConditions'
import './radio.css'

/** The bands on the grid, low to high. */
export const BAND_BUTTONS = ['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '2m'] as const

/** A band's number, as a band button prints it (`20m` → `20`). */
const label = (band: string) => band.replace(/m$/, '')

export interface BandButtonsProps {
  /** The band the radio is on. */
  current: string | null
  /** The forecast for a band (bandConditions `useBandConditions`). */
  condition: (band: string) => BandCondition
  /** Pick a band, where the host can move the rig; absent, the cells are plain. */
  onPick?: (band: string) => void
}

export function BandButtons({ current, condition, onPick }: BandButtonsProps) {
  return (
    <div className="rw-bands" role="group" aria-label={t('radioWidgets.bands.aria')}>
      {BAND_BUTTONS.map((band) => {
        const c = condition(band)
        const props = {
          className: 'rw-band',
          'data-band': band,
          'data-cond': c.state,
          title: c.title,
          'aria-current': band === current ? ('true' as const) : undefined,
        }
        return onPick ? (
          <button key={band} type="button" {...props} onClick={() => onPick(band)}>
            {label(band)}
          </button>
        ) : (
          <span key={band} {...props}>
            {label(band)}
          </span>
        )
      })}
    </div>
  )
}
