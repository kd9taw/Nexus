// THE NOTE A BOARD SHOWS WHILE MY BANDS IS KEEPING ROWS OFF IT — "6 on hidden bands", on the Needed, Spots and
// POTA/SOTA boards. A band hidden in Settings ▸ Station ▸ My bands takes its rows off those boards
// (features/myBands `hiddenBandRows`), and rows never leave silently: this counts them, where the board always
// draws (never in a filter bar that can be closed), and a press shows them on this board, another hides them
// again. The host keeps that choice for the session (useSessionState) and the hidden list itself is not touched.
//
// A toggle button: its text says how many, `aria-pressed` whether they are showing, its title what a press does.
// At zero there is no note. Display only: it keys nothing, tunes nothing and silences no alert.
//
// ⚠️ Born migrated (i18n/hardcoded-strings.test.ts).
import { t } from '../i18n'

interface Props {
  /** The rows every other filter lets through that stand on a hidden band, shown now or not. */
  count: number
  /** Whether the board is showing them. */
  shown: boolean
  onToggle: () => void
  /** The chip's class on this board (`filter-chip`, `np-chip`). */
  chipClass: string
}

export function HiddenBandsNote({ count, shown, onToggle, chipClass }: Props) {
  if (count === 0) return null
  return (
    <button
      type="button"
      className={`${chipClass} hidden-bands-note${shown ? ' active' : ''}`}
      aria-pressed={shown}
      onClick={onToggle}
      title={shown ? t('myBands.rows.hide.title') : t('myBands.rows.show.title')}
    >
      {t('myBands.rows.note', { count })}
    </button>
  )
}
