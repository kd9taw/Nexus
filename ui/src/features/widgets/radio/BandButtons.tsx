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
//   · MY BANDS (#588). The grid is the station's own bands, in band order (features/myBands `offers`): 160 m to
//     6 m and 2 m as it ships, less any the station hid, plus any it added in Settings ▸ Station ▸ My bands
//     (70 cm, 23 cm…), so a band ticked there is a button here. The band the radio is on always shows. Hidden is not "not licensed": a band outside the licence's plan stays, dimmed, as above.
//     Every cell opens the band's own menu (components/BandHideMenu: Hide / Show all bands) on a right-click, a
//     long press, or the Menu key or Shift+F10 on a button. Its Hide refuses the last band the grid shows, and a
//     grid left with none (hidden from Settings) says "All bands hidden" with a Show all bands button.
//   · THE STOCK HEIGHT. More bands than the stock twelve never make the grid taller: it is `data-capped` then, held
//     to the stock twelve's rows (cockpit-panes.css) and scrolling inside itself, so a band added in My bands never
//     grows the head and pushes the screen's panes under its dock. The band the radio is on is scrolled into the
//     grid's view whenever it or the bands change, and whenever the grid's size does (the Strip and the Console
//     arrange it differently, and a text size changes its rows), the grid's own scroll only: the screen never moves.
//     (Not `data-squeeze`: that names a transmit surface parked over Stop TX, and a probe finds one by it.)
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { t } from '../../../i18n'
import type { BandCondition } from '../../../bandConditions'
import { CHIP_BANDS, useMyBands } from '../../myBands'
import { BAND_LABELS } from '../../../band'
import { AllBandsHidden, useBandHideMenu } from '../../../components/BandHideMenu'
import './radio.css'

/** The bands on the grid as it ships, low to high: My bands' own default (features/myBands). */
export const BAND_BUTTONS: readonly string[] = CHIP_BANDS

/** A band's number, as a band button prints it (`20m` → `20`); a centimetre band keeps its unit (`70cm`), or it
 *  would read as metres. A face of four characters or more (`2200`, `70cm`, `1.25cm`) is `data-long`, its length, and
 *  sized to its cell (radio.css), so it stands inside a cell six across at every text size. */
const label = (band: string) => (band.endsWith('cm') ? band : band.replace(/m$/, ''))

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
  const shown = BAND_LABELS.filter((band) => band === current || my.offers(band))
  const menu = useBandHideMenu(shown)
  const capped = shown.length > CHIP_BANDS.length
  const ref = useRef<HTMLDivElement>(null)
  const keepInView = useCallback(() => {
    const grid = ref.current
    const cell = grid?.querySelector<HTMLElement>('.rw-band[aria-current="true"]')
    // A grid with no box (its screen kept alive, hidden) has nothing to scroll to.
    if (!grid || !cell || !capped || grid.clientHeight === 0) return
    const g = grid.getBoundingClientRect()
    const c = cell.getBoundingClientRect()
    // Screen px to layout px: the app may be zoomed, and the grid scrolls in layout px.
    const k = g.height > 0 ? grid.offsetHeight / g.height : 1
    const top = (c.top - g.top) * k
    const bottom = (c.bottom - g.top) * k
    // Whole pixels, rounded outward: a scroll position is whole, and a fraction rounded the wrong way cut a pixel off
    // the cell's ring.
    if (top < 0) grid.scrollTop = Math.floor(grid.scrollTop + top)
    else if (bottom > grid.clientHeight) grid.scrollTop = Math.ceil(grid.scrollTop + bottom - grid.clientHeight)
  }, [capped])
  useLayoutEffect(() => keepInView(), [keepInView, current, shown.length])
  useEffect(() => {
    const grid = ref.current
    if (!grid || !capped || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => keepInView())
    ro.observe(grid)
    return () => ro.disconnect()
  }, [capped, keepInView])
  return (
    <div ref={ref} className="rw-bands" role="group" aria-label={t('radioWidgets.bands.aria')} data-capped={capped ? 'on' : undefined}>
      {shown.length === 0 && <AllBandsHidden />}
      {shown.map((band) => {
        const c = condition(band)
        const pickable = onPick != null && (canPick?.(band) ?? true)
        const props = {
          className: 'rw-band',
          'data-band': band,
          'data-cond': c.state,
          'data-off': onPick != null && !pickable ? '' : undefined,
          'data-long': label(band).length > 3 ? String(label(band).length) : undefined,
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
