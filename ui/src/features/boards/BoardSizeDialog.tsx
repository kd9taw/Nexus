// A PANEL'S SIZE, WITH NUMBERS — the Size… dialog of a panel in edit mode: its width in guide units and its share of
// the height it trades with its neighbour (or the height set for FT's callsign card, against its usual one), each with a − and a + button, and the width typed. For an operator who
// cannot, or would rather not, hit an edge with a pointer (low vision at a high zoom, an unsteady hand).
//
// WHAT IT GUARANTEES
//   · EVERY CHANGE IS A REQUEST TO THE OWNER (features/boards/boardEditMode `widen`, `heighten`): the same edits the
//     keyboard's Shift and arrows ask for, through the same one way a board changes in edit mode, which reads the
//     on-air and contest lock when the button is pressed. Nothing here changes a board.
//   · IT SAYS WHAT CANNOT BE DONE IN WORDS: the narrowest and the widest the panel can be here (each asked of the
//     engine as a dry run), a strip's fixed height, a feed with nothing to trade height with. A button at its end is
//     off (and says so to assistive technology); while edits are paused every step is off, and the edit bar behind
//     the dialog says why, in its one line.
//   · IT IS THE APP'S DIALOG (components/ui/Dialog), like every dialog. It takes no key of its own: Esc closes it and
//     still halts.
import { useState } from 'react'
import { t } from '../../i18n'
import { Dialog } from '../../components/ui/Dialog'
import { GUIDE_UNITS } from './boardEdit'
import type { BoardEditApi, BoardEditAt } from './boardEditMode'

/** How far a panel's width can go each way from where it stands, in guide units: each step asked of the engine. */
export function widthRange(api: Pick<BoardEditApi, 'resize' | 'sizeOf'>, key: string, at: BoardEditAt): { min: number; max: number } | null {
  const size = api.sizeOf(key, at)
  if (!size) return null
  // The edge the keyboard's step moves: the right one, else the left (a step wider there is a step to the left).
  const edge = size.right ? 'right' : size.left ? 'left' : null
  if (!edge) return { min: size.units, max: size.units }
  const reach = (dir: 1 | -1) => {
    let got = size.units
    for (let n = 1; n < GUIDE_UNITS; n++) {
      const out = api.resize(key, { [edge]: edge === 'right' ? dir * n : -dir * n }, at, { dry: true })
      if (!out) break
      got = out.size.units
    }
    return got
  }
  return { min: reach(-1), max: reach(1) }
}

export function BoardSizeDialog({ api, at, panel, name, gear, onClose }: { api: BoardEditApi; at: BoardEditAt; panel: string; name: string; /** The panel has a ⚙ with a size of its own. */ gear: boolean; onClose: () => void }) {
  const size = api.sizeOf(panel, at)
  const [typed, setTyped] = useState<string | null>(null)
  if (!size) return null
  const range = widthRange(api, panel, at) ?? { min: size.units, max: size.units }
  const off = api.paused
  const setWidth = (units: number) => {
    const to = Math.min(range.max, Math.max(range.min, Math.round(units)))
    if (to !== size.units) api.widen(panel, to - size.units, at)
    setTyped(null)
  }
  const pct = Math.round((size.units / GUIDE_UNITS) * 100)
  const tall = size.top || size.bottom
  // A strip whose height is set asks the engine how far it can go; a feed's share ends at one twelfth each way.
  const can = (dir: 1 | -1) => (size.tall != null ? api.resize(panel, size.bottom ? { bottom: dir } : { top: -dir }, at, { dry: true }) != null : (size.twelfths ?? 0) + dir >= 1 && (size.twelfths ?? 0) + dir <= 11)
  const height = size.tall != null ? t('boardEdit.size.tallValue', { pct: Math.round(size.tall * 100) }) : size.twelfths != null ? t('boardEdit.size.heightValue', { n: size.twelfths, pct: Math.round((size.twelfths / 12) * 100) }) : null
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t('boardEdit.size.title', { name })} description={t('boardEdit.size.about')} className="board-size-dialog">
      <div className="be-size-row" role="group" aria-label={t('boardEdit.size.width')}>
        <span className="be-size-label">{t('boardEdit.size.width')}</span>
        <button type="button" className="theme-chip be-size-step" aria-label={t('boardEdit.size.narrower')} title={t('boardEdit.size.narrower')} aria-disabled={off || size.units <= range.min || undefined} onClick={() => !off && size.units > range.min && api.widen(panel, -1, at)}>
          −
        </button>
        <input
          className="be-size-input"
          type="number"
          inputMode="numeric"
          min={range.min}
          max={range.max}
          step={1}
          aria-label={t('boardEdit.size.widthUnits', { of: GUIDE_UNITS })}
          value={typed ?? String(size.units)}
          disabled={off || range.min === range.max}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() => typed != null && (Number.isFinite(Number(typed)) && typed.trim() !== '' ? setWidth(Number(typed)) : setTyped(null))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && typed != null && Number.isFinite(Number(typed)) && typed.trim() !== '') {
              e.preventDefault()
              setWidth(Number(typed))
            }
          }}
        />
        <button type="button" className="theme-chip be-size-step" aria-label={t('boardEdit.size.wider')} title={t('boardEdit.size.wider')} aria-disabled={off || size.units >= range.max || undefined} onClick={() => !off && size.units < range.max && api.widen(panel, 1, at)}>
          +
        </button>
        <span className="be-size-now" data-size-width="">
          {t('boardEdit.size.widthValue', { units: size.units, of: GUIDE_UNITS, pct })}
        </span>
      </div>
      <p className="be-size-note">{range.min === range.max ? t('boardEdit.size.widthFixed') : t('boardEdit.size.range', { min: range.min, max: range.max, of: GUIDE_UNITS })}</p>
      <div className="be-size-row" role="group" aria-label={t('boardEdit.size.height')}>
        <span className="be-size-label">{t('boardEdit.size.height')}</span>
        {size.strip || !tall || height == null ? (
          <span className="be-size-now" data-size-height="">
            {size.strip ? (gear ? t('boardEdit.size.fixedGear') : t('boardEdit.size.fixed')) : t('boardEdit.size.noShare')}
          </span>
        ) : (
          <>
            <button type="button" className="theme-chip be-size-step" aria-label={t('boardEdit.size.shorter')} title={t('boardEdit.size.shorter')} aria-disabled={off || !can(-1) || undefined} onClick={() => !off && api.heighten(panel, -1, at)}>
              −
            </button>
            <span className="be-size-now" data-size-height="">
              {height}
            </span>
            <button type="button" className="theme-chip be-size-step" aria-label={t('boardEdit.size.taller')} title={t('boardEdit.size.taller')} aria-disabled={off || !can(1) || undefined} onClick={() => !off && api.heighten(panel, 1, at)}>
              +
            </button>
          </>
        )}
      </div>
      <div className="be-size-foot">
        <button type="button" className="theme-chip active" onClick={onClose}>
          {t('boardEdit.size.done')}
        </button>
      </div>
    </Dialog>
  )
}
