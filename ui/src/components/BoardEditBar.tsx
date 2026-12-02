// THE EDIT BAR — what stands where the section tabs stood while a board is being edited: which board, that it is
// this window size's arrangement being changed (and a button to use it at every size), Undo and Redo, Revert and
// Done, and the one line that says editing is paused on the air. (The size is not named or given in px: a size
// class is of the window's width at the app's own zoom, which is not the number an operator knows their window by.)
//
// WHAT IT GUARANTEES
//   · IT ADDS NO ROW AND MOVES NOTHING. It is drawn over the section tabs' own box (shell/ShellNav `SectionNav`),
//     which keeps its tabs in place, unseen, for exactly that: the row is the same height and the tools right of it
//     are at the same pixels in both states, so the transmit strip under the row does not move when edit mode begins
//     or ends. What does not fit the box is cut from the words' part (the size first, then the
//     one-arrangement button, then the name); Undo, Redo, Revert and Done are always there.
//   · WHERE THE WINDOW IS TOO NARROW FOR THE ARRANGEMENT'S OWN COLUMNS it says so, in the size's place, and offers
//     "Arrange for this size": what is on screen becomes this size's own arrangement, so every handle then works on
//     what the operator sees (at a high zoom this is the usual state). The button stands with Undo and Done, outside
//     the part that is cut, because without it nothing on a merged board can be widened.
//   · IT TRANSMITS NOTHING AND STOPS NOTHING, and it is not in the row's transmit cluster.
//   · EVERY BUTTON ASKS THE SESSION (components/boardEditSession), which reads the lock when the button is pressed.
//     While editing is paused the change buttons say why and stay reachable; Done always leaves.
//   · IT TAKES NO KEY. Its buttons are buttons; Esc is not handled here (it halts, as everywhere).
//   · ANNOUNCEMENTS ARE POLITE: one live region, never assertive, so nothing talks over a transmit alarm.
import { useLayoutEffect, useRef } from 'react'
import { t } from '../i18n'
import { isOperatingFrame } from '../features/boards/frames'
import { arrangeForThisSize, leaveBoardEdit, redoBoardEdit, revertBoardEdits, setBoardPalette, undoBoardEdit, useArrangementEverywhere, useBoardEditSession } from './boardEditSession'
import { lockedReason } from './boardActions'

/** `inline`: drawn in the flow of a bar of its own (Conditions' board bar, the side stage's head), not over the shell's
 *  section tabs: a free place has no transmit strip under it whose place the bar could move. `place`: drawn only while
 *  it is this place's board that is edited. */
export function BoardEditBar({ inline = false, place }: { inline?: boolean; place?: string } = {}) {
  const session = useBoardEditSession()
  // (With no place named it is the shell row's bar: an operating screen's board, or a section's.)
  const s = session && (place == null ? isOperatingFrame(session.frame) || session.place.startsWith('section-') : session.place === place) ? session : null
  // THE KEYBOARD GOES BACK TO ＋ Add panel WHEN THE PALETTE CLOSES (Esc, its ✕, a lock): the drawer is gone, and what
  // had the focus in it with it. Only where the focus was in the drawer or has been dropped to the page: a panel just
  // added keeps the keyboard it was given.
  const add = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  const open = s?.palette === true
  useLayoutEffect(() => {
    if (wasOpen.current && !open) {
      const at = document.activeElement
      if (at == null || at === document.body || !at.isConnected || at.closest('.board-palette')) add.current?.focus({ preventScroll: true })
    }
    wasOpen.current = open
  }, [open])
  if (!s) return null
  const paused = s.lock != null
  const why = s.lock ? (s.lock === 'air' ? t('boardEdit.paused.air') : lockedReason(s.lock)) : undefined
  const canUndo = s.history.past.length > 0
  const canRedo = s.history.future.length > 0
  const changed = canUndo && JSON.stringify(s.history.present) !== JSON.stringify(s.history.entry)
  const off = (disabled: boolean) => ({ 'aria-disabled': disabled || paused || undefined, title: why })
  return (
    <div className={inline ? 'shell-edit shell-edit-inline' : 'shell-edit'} role="toolbar" aria-label={t('boardEdit.bar.aria')} data-paused={paused ? '' : undefined}>
      <div className="shell-edit-words">
        <span className="shell-edit-badge">{t('boardEdit.bar.badge')}</span>
        <span className="shell-edit-name" title={s.name}>
          {s.name}
        </span>
        {paused ? <span className="shell-edit-paused">{why}</span> : s.narrowed ? <span className="shell-edit-size shell-edit-narrow">{t('boardEdit.bar.narrow')}</span> : s.tier ? <span className="shell-edit-size">{t('boardEdit.bar.size')}</span> : null}
        {/* With the words, so it gives way with them: on a full row it is cut before Undo, Revert or Done are. */}
        <button type="button" className="theme-chip shell-edit-every" {...off(s.tier == null)} title={why ?? t('boardEdit.bar.everySize.title')} onClick={useArrangementEverywhere}>
          {t('boardEdit.bar.everySize')}
        </button>
      </div>
      {s.narrowed ? (
        <button type="button" className="theme-chip shell-edit-arrange" {...off(false)} title={why ?? t('boardEdit.bar.arrangeHere.title')} onClick={arrangeForThisSize}>
          {t('boardEdit.bar.arrangeHere')}
        </button>
      ) : null}
      <button type="button" ref={add} className="theme-chip shell-edit-add" {...off(false)} aria-expanded={s.palette} title={why ?? t('boardEdit.bar.add.title')} onClick={() => setBoardPalette(!s.palette)}>
        {t('boardEdit.bar.add')}
      </button>
      <button type="button" className="theme-chip shell-edit-btn" {...off(!canUndo)} aria-label={t('boardEdit.bar.undo')} title={why ?? t('boardEdit.bar.undo')} onClick={undoBoardEdit}>
        ↶
      </button>
      <button type="button" className="theme-chip shell-edit-btn" {...off(!canRedo)} aria-label={t('boardEdit.bar.redo')} title={why ?? t('boardEdit.bar.redo')} onClick={redoBoardEdit}>
        ↷
      </button>
      <button type="button" className="theme-chip" {...off(!changed)} title={why ?? t('boardEdit.bar.revert.title')} onClick={revertBoardEdits}>
        {t('boardEdit.bar.revert')}
      </button>
      <button type="button" className="theme-chip active shell-edit-done" title={t('boardEdit.bar.done.title')} onClick={leaveBoardEdit}>
        {t('boardEdit.bar.done')}
      </button>
      <span className="sr-only" role="status" aria-live="polite" key={s.said.n}>
        {s.said.text}
      </span>
    </div>
  )
}
