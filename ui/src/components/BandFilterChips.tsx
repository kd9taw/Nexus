// THE BAND CHIPS OF A BOARD'S FILTER ROW — one row rule for the POTA/SOTA, Spots and Needed boards.
//
// A row used to offer only the bands with a spot on them right now (POTA/SOTA), so at night 12 m,
// 10 m and 6 m vanished and the row looked broken. Now every board's row is the same
// (features/myBands `bandChipRow`): 160 m to 6 m and 2 m, and every band added in My bands, ALWAYS, in band order, each chip with how many rows
// the board's other filters let through on that band (faceted, so a click shows exactly that many);
// a band with none is DIMMED (a dashed outline and faint ink, so it is not colour alone) and still
// pickable. A picked band always has its chip.
//
// The host keeps what is its own: the row's wrapper and label, what "picked" means, and what a click
// does. This draws the chips, and gives each the band's menu (BandHideMenu: Hide / Show all bands, on
// a right-click, a long press, the Menu key or Shift+F10). A band the station has hidden leaves the
// row unless it is the radio's band or one of `keep`; a row left with no band says "All bands
// hidden" with a Show all bands button (BandHideMenu `AllBandsHidden`).
//
// A chip's accessible NAME and its text are the band alone, as they always were; the count is
// `data-count`, drawn after the band by the sheet (`.band-chip-counted::after`) and said by the title.
//
// ⚠️ Born migrated (i18n/hardcoded-strings.test.ts): band names are invariant tokens.
import { bandChipRow, useMyBands } from '../features/myBands'
import { AllBandsHidden, useBandHideMenu } from './BandHideMenu'
import { t } from '../i18n'

interface Props {
  /** How many rows each band holds with every filter of the board's but the band one applied
   *  (features/myBands `countByBand`): a click on a chip then shows exactly that many. */
  counts: ReadonlyMap<string, number>
  /** Bands that have a chip whatever else is true: the picked ones, the band a pane follows. */
  keep: readonly string[]
  /** The chip's class on this board (`filter-chip`, `np-chip`); a lit chip also takes `active`. */
  chipClass: string
  active: (band: string) => boolean
  onToggle: (band: string) => void
  /** A board's own words for a chip, said before the count (the Spots pane's follow chip). */
  title?: (band: string) => string | undefined
}

export function BandFilterChips({ counts, keep, chipClass, active, onToggle, title }: Props) {
  const my = useMyBands()
  const row = bandChipRow(counts, keep, my)
  const menu = useBandHideMenu(row.map((c) => c.band))
  if (row.length === 0) return <AllBandsHidden />
  return (
    <>
      {row.map(({ band, count }) => {
        const lit = active(band)
        const says = count > 0 ? t('myBands.chip.count', { band, count }) : t('myBands.chip.empty', { band })
        const own = title?.(band)
        return (
          <button
            key={band}
            type="button"
            className={`${chipClass} band-chip-counted${lit ? ' active' : ''}`}
            aria-label={band}
            aria-pressed={lit}
            data-band={band}
            data-count={count}
            data-empty={count === 0 ? '' : undefined}
            title={own ? `${own}\n${says}` : says}
            {...menu.on(band, () => onToggle(band))}
          >
            {band}
            {menu.at(band)}
          </button>
        )
      })}
    </>
  )
}
