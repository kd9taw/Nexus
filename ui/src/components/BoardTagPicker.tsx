// A BOARD'S TAGS, PICKED — the five activities a board can be for (boardSchema `BOARD_TAGS`), as tick boxes: in
// Boards ▸ Tags… and in the import dialog.
//
// WHAT IT GUARANTEES
//   · THE FIXED LIST, IN ITS ORDER, AND FOUR AT MOST (the format's limit): with four ticked the fifth cannot be. What
//     it answers is always a list the gate keeps whole.
//   · A TAG IS A LABEL. Ticking one switches nothing and sends nothing: a tagged board is OFFERED, in one line, when
//     its activity starts (features/boards/activityOffer); DX chase has no start and is a label only.
import { t } from '../i18n'
import { BOARD_TAGS, BOARD_TAGS_MAX, type BoardTag } from '../features/boards/boardSchema'

/** A tag's name. Each key written out, so the catalogue's checks can read them. */
export function tagName(tag: BoardTag): string {
  if (tag === 'contest') return t('boards.tag.contest')
  if (tag === 'activation') return t('boards.tag.activation')
  if (tag === 'satpass') return t('boards.tag.satpass')
  if (tag === 'dxchase') return t('boards.tag.dxchase')
  return t('boards.tag.fieldday')
}

/** A board's tags as one phrase for a list ("Contest, Field Day"), or null where it has none. */
export function tagWords(tags: readonly BoardTag[] | undefined): string | null {
  return tags && tags.length > 0 ? tags.map(tagName).join(', ') : null
}

export function BoardTagPicker({ value, onChange }: { value: readonly BoardTag[]; onChange: (tags: BoardTag[]) => void }) {
  const full = value.length >= BOARD_TAGS_MAX
  return (
    <fieldset className="board-tags">
      <legend>{t('boards.tags.legend')}</legend>
      {BOARD_TAGS.map((tag) => {
        const on = value.includes(tag)
        return (
          <label key={tag} className="board-tag">
            <input
              type="checkbox"
              checked={on}
              disabled={!on && full}
              // In the list's own order, whatever order they were ticked in.
              onChange={() => onChange(BOARD_TAGS.filter((x) => (x === tag ? !on : value.includes(x))))}
            />
            {tagName(tag)}
          </label>
        )
      })}
      <p className="board-import-note">{t('boards.tags.note')}</p>
    </fieldset>
  )
}
