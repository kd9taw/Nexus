// THE IMPORT DIALOG — what a board file is, before anything is added (Boards ▸ Import a board…).
//
// WHAT IT GUARANTEES
//   · IT SHOWS THE READING, AND ADDS NOTHING ITSELF. The file was already read through the gate
//     (features/widgets/boardImport `planBoardImport`); this draws what that answered: what the file is, where the
//     board will go, the panels on it, EVERY panel left out with its reason, what was moved or adjusted, and the
//     standing line that transmit controls are never in a board file. Adding is the caller's (`onAdd`).
//   · A FILE REFUSED WHOLE OFFERS NOTHING TO ADD: its reason, "Nothing was imported", and Close.
//   · A BOARD FOR ANOTHER SCREEN CANNOT BE SWITCHED TO FROM HERE: one button, which names where it goes. Only a
//     board for this screen offers "Add and switch to it".
//   · THE BOARD'S TAGS ARE THE FILE'S, AS EDITED HERE: the same picker as Boards ▸ Tags… (components/BoardTagPicker).
//   · NOTHING IN IT KEYS, SENDS OR STOPS. It is a dialog over the screen: Esc closes it and is still the screen's stop.
import { useState } from 'react'
import { t } from '../i18n'
import { BOARD_NAME_MAX, type BoardTag, type LeftOutReason } from '../features/boards/boardSchema'
import { BoardTagPicker } from './BoardTagPicker'
import { FREE_HOME_ID, type HomeId } from '../features/boards/homes'
import type { BoardImportPlan } from '../features/widgets/boardImport'
import { widgetById } from '../features/widgets/registry'
import { useFocusReturn } from '../focusReturn'
import { Dialog } from './ui/Dialog'

/** An operating screen's name: the mode's own, an invariant token (as the navigation carries them). */
const MODE_SCREEN: Partial<Record<HomeId, string>> = { phone: 'Phone', cw: 'CW', ft: 'FT', tempo: 'Tempo', rtty: 'RTTY', psk: 'PSK', jtty: 'JTTY', sstv: 'SSTV', aprs: 'APRS', js8: 'JS8' }
/** The screen an operating home's boards belong to, by name; null for a home that is no operating mode's. */
export const importScreenName = (home: HomeId): string | null => MODE_SCREEN[home] ?? null

/** A panel's name: its title, or, for one this build has not, the word the file used. */
const nameOf = (widget: string): string => widgetById(widget)?.title ?? widget

/** One left-out panel, said whole: its name and why. Each key written out, so the catalogue's checks can read them. */
function leftOut(widget: string, why: LeftOutReason): string {
  const name = nameOf(widget)
  if (why === 'transmits') return t('boards.import.left.transmits', { name })
  if (why === 'frame') return t('boards.import.left.frame', { name })
  if (why === 'home') return t('boards.import.left.home', { name })
  if (why === 'copy') return t('boards.import.left.copy', { name })
  return t('boards.import.left.unknown', { name })
}

export function BoardImportDialog({ plan, onAdd, onClose }: { plan: BoardImportPlan; onAdd: (name: string, switchTo: boolean, tags: readonly BoardTag[]) => void; onClose: () => void }) {
  const [name, setName] = useState(plan.ok ? plan.board.name : '')
  // The file's own tags to begin with; what is ticked when the board is added is what it carries.
  const [tags, setTags] = useState<BoardTag[]>(plan.ok ? [...(plan.board.tags ?? [])] : [])
  // The keyboard goes back to the control the import was asked from (the Boards button) when it closes.
  const onCloseAutoFocus = useFocusReturn(true)
  if (!plan.ok) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()} title={t('boards.import.title')} onCloseAutoFocus={onCloseAutoFocus} className="board-import">
        <p className="board-import-refused" role="alert">
          {plan.reason === 'tx-control' ? t('boards.import.refused.tx') : plan.reason === 'newer' ? t('boards.import.refused.newer') : t('boards.import.refused.notBoard')}
        </p>
        <p className="board-import-note">{t('boards.import.nothing')}</p>
        <div className="confirm-actions">
          <button type="button" className="settings-save" onClick={onClose} autoFocus>
            {t('boards.import.close')}
          </button>
        </div>
      </Dialog>
    )
  }
  const screen = importScreenName(plan.home)
  const where = plan.here
    ? t('boards.import.for.here')
    : plan.elsewhere === 'table'
      ? t('boards.import.for.table')
      : screen
        ? t('boards.import.for.screen', { screen })
        : t('boards.import.for.free')
  const addWords = plan.here ? t('boards.import.add') : screen ? t('boards.import.add.screen', { screen }) : plan.home === FREE_HOME_ID ? t('boards.import.add.free') : t('boards.import.add')
  const usable = name.trim() !== ''
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t('boards.import.title')} onCloseAutoFocus={onCloseAutoFocus} className="board-import">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (usable) onAdd(name, false, tags)
        }}
      >
        <p className="board-import-what">{plan.app ? t('boards.import.what.app', { app: plan.app }) : t('boards.import.what')}</p>
        <p className="board-import-where">{where}</p>
        <h3 className="board-import-head">{t('boards.import.placed')}</h3>
        {plan.placed.length > 0 ? (
          <ul className="board-import-placed">
            {plan.placed.map((w) => (
              <li key={w}>{nameOf(w)}</li>
            ))}
          </ul>
        ) : (
          <p className="board-import-note">{t('boards.import.placed.none')}</p>
        )}
        {plan.left.length > 0 && (
          <>
            <h3 className="board-import-head">{t('boards.import.left')}</h3>
            <ul className="board-import-left">
              {plan.left.map((l) => (
                <li key={l.widget}>{leftOut(l.widget, l.why)}</li>
              ))}
            </ul>
          </>
        )}
        {plan.moved.length > 0 && <p className="board-import-note">{t('boards.import.moved', { names: plan.moved.map(nameOf).join(', ') })}</p>}
        {plan.adjusted.length > 0 && <p className="board-import-note">{t('boards.import.adjusted')}</p>}
        <p className="board-import-tx">{t('boards.import.txNote')}</p>
        <label className="settings-field">
          <span>{t('boards.import.name')}</span>
          <input type="text" value={name} maxLength={BOARD_NAME_MAX} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <BoardTagPicker value={tags} onChange={setTags} />
        <div className="confirm-actions">
          <button type="button" className="settings-refresh" onClick={onClose}>
            {t('boards.rename.cancel')}
          </button>
          <button type="submit" className={plan.here ? 'settings-refresh' : 'settings-save'} disabled={!usable}>
            {addWords}
          </button>
          {plan.here && (
            <button type="button" className="settings-save" disabled={!usable} onClick={() => onAdd(name, true, tags)}>
              {t('boards.import.addSwitch')}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  )
}
