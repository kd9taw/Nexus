// THE BAND BUTTONS — the Phone/CW band grid, each button tinted by the forecast: green open, amber fair,
// neutral grey closed, untinted with a dashed outline for no data. Never red: red is transmit and stop.
//
// WHAT IT GUARANTEES
//   · ONE SOURCE. The condition is the band menu's own (bandConditions `useBandConditions`, over the
//     propagation advisory), so a button can never say "open" while the menu beside it says "closed";
//     unknown is never green (that module's rule).
//   · NEVER COLOUR ALONE. Each cell says its band and the forecast's word to a screen reader (visually
//     hidden text), and its title is the forecast's own words; the tint is a third carrier.
//   · THE BAND YOU ARE ON is unmistakable: the whole button is the selection's (an accent-tinted fill in a full
//     accent ring, bold full ink) in place of its tint; its forecast stays in its title and its spoken words.
//   · NO DEAD CONTROLS. Given a band handler the cells are buttons that pick the band; without one they
//     are plain cells, never buttons that do nothing. A band the host says it cannot pick (`canPick`: outside
//     the licence's plan for the mode) is a plain cell too, dimmed, with the reason as its title. Picking a
//     band moves the rig; nothing here keys.
//   · MY BANDS (#588). A band the station has hidden (features/myBands) leaves the grid; the band the radio is
//     on never does. Hidden is not "not licensed": a band outside the licence's plan stays, dimmed, as above.
//     Every cell opens the band's own menu (components/BandHideMenu: Hide / Show all bands) on a right-click, a
//     long press, or the Menu key or Shift+F10 on a button. Its Hide refuses the last band the grid shows, and a
//     grid left with none (hidden from Settings) says "All bands hidden" with a Show all bands button.
import { t } from '../../../i18n'
import type { BandCondition } from '../../../bandConditions'
import { useMyBands } from '../../myBands'
import { AllBandsHidden, useBandHideMenu } from '../../../components/BandHideMenu'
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
  /** Whether the host's pick takes this band (the licensed plan's gate). Absent: every band. */
  canPick?: (band: string) => boolean
}

export function BandButtons({ current, condition, onPick, canPick }: BandButtonsProps) {
  const my = useMyBands()
  const shown = BAND_BUTTONS.filter((band) => band === current || my.shows(band))
  const menu = useBandHideMenu(shown)
  return (
    <div className="rw-bands" role="group" aria-label={t('radioWidgets.bands.aria')}>
      {shown.length === 0 && <AllBandsHidden />}
      {shown.map((band) => {
        const c = condition(band)
        const pickable = onPick != null && (canPick?.(band) ?? true)
        const props = {
          className: 'rw-band',
          'data-band': band,
          'data-cond': c.state,
          'data-off': onPick != null && !pickable ? '' : undefined,
          title: onPick != null && !pickable ? `${c.title} · ${t('radioWidgets.bands.notLicensed')}` : c.title,
          'aria-current': band === current ? ('true' as const) : undefined,
        }
        // The number is what the eye reads; the band and its forecast word are what a screen reader says.
        const face = (
          <>
            <span className="rw-band-num" aria-hidden="true">
              {label(band)}
            </span>
            <span className="sr-only">{`${band}, ${c.word}`}</span>
            {menu.at(band)}
          </>
        )
        return pickable ? (
          <button key={band} type="button" {...props} {...menu.on(band, () => onPick?.(band))}>
            {face}
          </button>
        ) : (
          <span key={band} {...props} {...menu.on(band)}>
            {face}
          </span>
        )
      })}
    </div>
  )
}
