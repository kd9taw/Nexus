// THE BOARD CONTROL — which board a place shows, in the row of board tools: the factory boards as one-click
// segments, the operator's own board last shown there beside them, and "Boards ▾" for the list and what is
// done to a board (a blank one, a duplicate, rename, delete, back to the factory board).
//
// WHAT IT GUARANTEES
//   · IT SWITCHES A BOARD, AND A BOARD IS PANELS ONLY. Nothing here keys, arms, tunes, sends or stops, and a
//     board cannot name the transmit strip or the dock (features/boards/boardSchema): whichever board is picked,
//     the frame draws its own strip and dock from code. The control stands in the tools row, never in a frame.
//   · NOT ON THE AIR, NOT UNDER A CONTEST'S LOCK. While a transmission is on the air, a switch to or from a board
//     of the operator's own and every change here is off, each saying why; a running contest locks the same
//     until it is unlocked on purpose (`locked`, the host's reading). An own board's head may be another height,
//     and the transmit strip stands right under the head, so the board under a transmission never changes.
//     The one switch that stays live is between two FACTORY boards of a screen whose factory boards share one
//     head (`factorySwitchLive`, FT's Classic and Roster): it moves nothing above the strip, and it was live
//     before there were boards.
//   · A FACTORY BOARD IS NEVER CHANGED OR DELETED. Duplicate makes a board of the operator's own from the
//     board on screen; Rename and Delete are offered for an own board only; "Restore factory board" switches
//     back to the factory board and deletes nothing.
//   · A DELETE IS PUT BACK FROM ONE LINE: the board goes at once, with Undo for ten seconds. No dialog asks.
//   · IT NEVER WRAPS THE TOOLS ROW. The row stands over the transmit strip, so a second line would move Stop TX.
//     Up to the laptop width class (xs, sm, md) the control is at its least: the factory segments where a screen
//     has them and the menu's button as its arrow alone (its word stays its accessible name); the operator's own
//     board is one pick away in the menu, with its tick. From lg the word and the own board's segment are drawn
//     (shell/shell.css, by the window's width class).
//   · "EDIT THIS BOARD" BEGINS EDIT MODE (components/boardEditSession) for the board on screen, on an operating
//     screen in a window that has the tools row. Off, with its reason, on the air and under a contest's lock; the
//     session reads the lock again itself. While a board is edited the control tells the session what its place
//     shows, and its leaving the screen ends edit mode.
//   · EVERY CHANGE GOES THROUGH THE LIBRARY'S OWN OPERATIONS (features/boards/boardLibrary) over the library
//     as it is on disk (features/widgets/boardHost): a board never changes home or frame, an id is never a
//     factory board's, and a refusal (the home is full, a newer build's library) is said in one line.
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { pushToast } from '../toast'
import { addImported, copyOf, createBlank, putBack, setBoardTags, removeBoard, renameBoard, restoreTarget, type LibraryResult, type RemovedBoard } from '../features/boards/boardLibrary'
import { BOARD_FILE_MAX_CHARS, BOARD_NAME_MAX, exportBoard, fixedItemsOf, isFactoryBoardId, type Board, type BoardTag } from '../features/boards/boardSchema'
import { BoardTagPicker, tagWords } from './BoardTagPicker'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import type { BoardLibrary } from '../features/boards/boardStore'
import { FREE_HOME_ID, type HomeId } from '../features/boards/homes'
import { boardWindowPanel } from '../features/boards/boardWindowName'
import { appVersion, openPanelWindow, saveTextAs } from '../api'
import { planBoardImport, type BoardImportPlan } from '../features/widgets/boardImport'
import { BoardImportDialog, importScreenName } from './BoardImportDialog'
import { boardLibraryState, changeBoardLibrary, showBoard, useBoardInUse, useBoardLibrary, useLastOwnBoard } from '../features/widgets/boardHost'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { placeLock, type BoardLock } from '../features/widgets/boardLocks'
import { isOperatingFrame } from '../features/boards/frames'
import { clearBoardEditHost, enterBoardEdit, setBoardEditHost, setLayoutLocked, useBoardEditSession, useCanEditBoards, useLayoutLocked, type BoardEditHost } from './boardEditSession'
import { useFocusReturn } from '../focusReturn'
import { Dialog } from './ui/Dialog'
import { Menu, type MenuEntry } from './ui/Menu'

export type { BoardLock } from '../features/widgets/boardLocks'

/** A factory board as its segment names it. */
export interface FactoryChoice {
  id: string
  label: string
  title?: string
  /** A factory board drawn as it is stored (the Simple layout's board), not from the host's own record: it is in
   *  the list only, never a segment, and a switch to or from it is never the live one (`factorySwitchLive`), because
   *  its head need not be the head the other factory boards are drawn with in this window. */
  fixed?: boolean
  /** A fixed board that is still a segment (FT's Guided): drawn as it is, and never the live switch, but picked from
   *  the row like the factory boards beside it. */
  segment?: boolean
}

/** How long a deleted board can be put back from its line. */
const UNDO_MS = 10_000
/** The most of an own board's name its segment shows; the whole name is its tooltip. */
const SEGMENT_NAME_MAX = 18
const short = (name: string) => (name.length > SEGMENT_NAME_MAX ? `${name.slice(0, SEGMENT_NAME_MAX - 1).trimEnd()}…` : name)

export function BoardControl({
  place,
  home,
  factory,
  factorySegments = true,
  factorySwitchLive = false,
  copyName,
  current,
  locked,
  onUnlock,
  onShow,
  editFactory = false,
}: {
  /** The place whose board this picks (features/boards/boardStore `placeHome`). */
  place: string
  home: HomeId
  /** The home's factory boards, in the order their segments stand. */
  factory: readonly FactoryChoice[]
  /** False where the host draws the factory board's own picker (Phone's and CW's arrangement): the factory boards
   *  are then in the list only, and the operator's own board stands alone beside that picker. */
  factorySegments?: boolean
  /** The screen's factory boards stand under one and the same head, so a switch between two of them moves nothing
   *  above the transmit strip and stays live on the air and under a contest's lock (see the header). */
  factorySwitchLive?: boolean
  /** The name Duplicate gives a copy of a factory board, where "My <its name>" would not read (a screen with one). */
  copyName?: string
  /** The board as the screen draws it now: what Duplicate copies, and the board marked as on screen. */
  current: Board
  locked: BoardLock
  /** Unlock the boards for the contest that is running. Absent: no way offered here. */
  onUnlock?: () => void
  /** On a free place: the stock board on screen may be edited (its first change makes the operator's copy). A
   *  section's own board; not Conditions' or the stage's. */
  editFactory?: boolean
  /** A board was picked: the host's own follow-up (FT keeps its layout pick in step with a factory board). */
  onShow?: (id: string) => void
}) {
  // The place's board is read so a change of it (another window's delete) draws this again; what is ON SCREEN is
  // the host's own answer (`current`): a host may still keep its factory pick in a record of its own.
  useBoardInUse(place)
  const library = useBoardLibrary()
  const lastOwn = useLastOwnBoard(place)
  const [renaming, setRenaming] = useState<string | null>(null)
  // The lock as it is NOW, for an action pressed later than it was offered (a delete's Undo).
  const lockedLive = useRef(locked)
  lockedLive.current = locked
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => void (mounted.current = false)
  }, [])
  const own = (library.homes[home]?.boards ?? []).filter((b) => b.frame === current.frame)
  const onScreen = current.id
  const ownOnScreen = own.find((b) => b.id === onScreen) ?? null
  const lockHint = locked === 'air' ? t('boards.lock.air') : locked === 'contest' ? t('boards.lock.contest') : undefined
  const labelOf = (id: string) => factory.find((f) => f.id === id)?.label ?? id
  /** The name of the board on screen, as the operator knows it: a board of their own by its name; a factory board by
   *  the label its screen gives it, else (a screen whose stock boards are its own and hands none over, Conditions) by
   *  the board's own name. Never its id, which is not a name. */
  const shownName = isFactoryBoardId(current.id) ? (factory.find((f) => f.id === current.id)?.label ?? (current.name.trim() || labelOf(current.id))) : current.name
  // What this place shows, for edit mode (see the header): told on every render, taken away when the control goes.
  const editable = useCanEditBoards()
  const editing = useBoardEditSession()?.place === place
  // LOCK LAYOUT: this window's tick that a board of the operator's own takes no move and no edge drag outside edit
  // mode (components/boardEditSession). A preference, so it is never refused; a stock board has nothing to lock.
  const layoutIsLocked = useLayoutLocked(place)
  const arrangeBtn = useRef<HTMLButtonElement>(null)
  const menuBtn = useRef<HTMLButtonElement>(null)
  const host = useRef<BoardEditHost | null>(null)
  useEffect(() => {
    const next: BoardEditHost = { place, home, current, from: isFactoryBoardId(current.id) ? labelOf(current.id) : current.name, copyName, onShow, factoryEditable: editFactory }
    host.current = next
    setBoardEditHost(next)
  })
  useEffect(
    () => () => {
      if (host.current) clearBoardEditHost(place, host.current)
    },
    [place],
  )

  /** Whether a switch to this board is off now: locked, unless it is from one factory board to another under one head. */
  const isFixed = (id: string) => factory.some((f) => f.id === id && f.fixed)
  const lockedTo = (id: string): boolean => locked != null && !(factorySwitchLive && isFactoryBoardId(id) && isFactoryBoardId(current.id) && !isFixed(id) && !isFixed(current.id))
  const show = (id: string) => {
    if (lockedTo(id)) return
    showBoard(place, id)
    onShow?.(id)
  }
  /** Apply a library operation to the library as it is on disk; says in one line why it was refused. */
  const apply = (op: (library: BoardLibrary) => LibraryResult): Board | null => {
    if (locked) return null
    let made: Board | null = null
    let why: string | null = null
    const saved = changeBoardLibrary((l) => {
      const res = op(l)
      if (!res.ok) {
        why = res.reason
        return null
      }
      made = res.board
      return res.library
    })
    if (!saved) {
      if (boardLibraryState().newer) pushToast(t('boards.toast.newer'), 'error')
      else if (why === 'full') pushToast(t('boards.toast.full'), 'info')
      return null
    }
    return made
  }
  const newBlank = () => {
    // Blank but for the screen's own table, where the screen has one (Satellites): everything on that screen, the stop
    // of a running track included, is drawn in it, so no board of the screen is made without it.
    const b = apply((l) => createBlank(l, home, t('boards.name.blank'), factoryBoards(home), fixedItemsOf(current, WIDGET_CATALOG)))
    if (b) show(b.id)
  }
  // EXPORT: the board on screen as a file, where the operator says (the app's Save As). What goes into it is the
  // board and its portable options, nothing of the station (boardSchema `exportBoard`). The file's name is the board's,
  // held to letters and digits; cancelling the dialog saves nothing and says nothing.
  const exportShown = () => {
    const name = shownName
    const stem = name.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'board'
    void (async () => {
      try {
        const app = await appVersion().catch(() => undefined)
        const path = await saveTextAs(`${stem}.nexus-board.json`, exportBoard({ ...current, name }, app ?? undefined, WIDGET_CATALOG))
        if (path) pushToast(t('boards.toast.exported', { name, path }), 'success')
      } catch {
        pushToast(t('boards.toast.exportFailed'), 'error')
      }
    })()
  }
  // IMPORT: a file the operator picks is READ first (features/widgets/boardImport, the same gate as a stored board)
  // and shown in the import dialog; nothing is added until the dialog's button is pressed.
  const fileInput = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState<BoardImportPlan | null>(null)
  const readFile = async (file: File) => {
    // A board is a few kilobytes: a file far past the most an import reads is not read into memory at all.
    if (file.size > BOARD_FILE_MAX_CHARS * 4) return setImporting({ ok: false, reason: 'not-a-board' })
    let text: string
    try {
      text = await file.text()
    } catch {
      pushToast(t('boards.toast.importUnread'), 'error')
      return
    }
    if (mounted.current) setImporting(planBoardImport(text, home, WIDGET_CATALOG))
  }
  const [tagging, setTagging] = useState<string | null>(null)
  const addImportedBoard = (name: string, switchTo: boolean, tags: readonly BoardTag[]) => {
    const plan = importing
    if (!plan || !plan.ok) return
    // One change of the library: the board added, under the tags the dialog's picker holds (the file's own, as edited).
    const b = apply((l) => {
      const added = addImported(l, plan.home, plan.board, name, factoryBoards(plan.home))
      return added.ok ? setBoardTags(added.library, plan.home, added.board.id, tags) : added
    })
    if (!b) return
    setImporting(null)
    const screen = importScreenName(plan.home)
    pushToast(plan.here || !screen ? t('boards.toast.imported', { name: b.name }) : t('boards.toast.imported.screen', { name: b.name, screen }), 'success')
    // Shown at once only where it is this screen's board (the dialog offers the switch nowhere else).
    if (switchTo && plan.here) show(b.id)
  }
  const duplicate = () => {
    const name = isFactoryBoardId(current.id) ? (copyName ?? t('boards.name.my', { name: labelOf(current.id) })) : current.name
    const b = apply((l) => copyOf(l, home, current, name, factoryBoards(home)))
    if (b) show(b.id)
  }
  const restore = () => {
    const target = restoreTarget(ownOnScreen ?? current, factoryBoards(home))
    if (target) show(target.id)
  }
  const remove = () => {
    if (locked || !ownOnScreen) return
    let removed: RemovedBoard | null = null
    const gone = changeBoardLibrary((l) => {
      const res = removeBoard(l, home, ownOnScreen.id)
      if (!res.ok) return null
      removed = res.removed
      return res.library
    })
    if (!gone || !removed) return
    const back: RemovedBoard = removed
    const target = restoreTarget(back.board, factoryBoards(home))
    if (target) {
      showBoard(place, target.id)
      onShow?.(target.id)
    }
    pushToast(t('boards.toast.deleted', { name: back.board.name }), 'info', UNDO_MS, {
      actionLabel: t('boards.toast.undo'),
      action: () => {
        // Read when Undo is pressed: putting the board back shows it, and no board is switched on the air or under
        // a contest's lock. The place's own answer (features/widgets/boardLocks), which holds after this control has
        // left the screen; while it is still here, what its screen says too.
        const now = placeLock(place) ?? (mounted.current ? lockedLive.current : null)
        if (now) return void pushToast(now === 'air' ? t('boards.lock.air') : t('boards.lock.contest'), 'info')
        const ok = changeBoardLibrary((l) => {
          const res = putBack(l, back)
          return res.ok ? res.library : null
        })
        if (ok) {
          showBoard(place, back.board.id)
          onShow?.(back.board.id)
        }
      },
    })
  }

  const restoreTo = restoreTarget(ownOnScreen ?? current, factoryBoards(home))
  const whyNot = lockHint ?? (ownOnScreen ? undefined : t('boards.menu.factoryOnly'))
  const items: MenuEntry[] = [
    ...(locked === 'contest' && onUnlock ? [{ label: t('boards.lock.contest.unlock'), onSelect: onUnlock } satisfies MenuEntry] : []),
    ...factory.map(
      (f, i): MenuEntry => ({
        label: f.label,
        icon: onScreen === f.id ? '✓' : undefined,
        hint: lockedTo(f.id) && onScreen !== f.id ? lockHint : t('boards.menu.factory.hint'),
        onSelect: () => show(f.id),
        disabled: lockedTo(f.id),
        focusableWhenDisabled: true,
        separatorBefore: i === 0 && locked === 'contest' && onUnlock != null,
      }),
    ),
    ...own.map(
      (b, i): MenuEntry => ({
        label: b.name,
        icon: onScreen === b.id ? '✓' : undefined,
        // Where it came from, and what it is for where it is tagged.
        hint:
          lockHint && onScreen !== b.id
            ? lockHint
            : tagged(b.base && factory.some((f) => f.id === b.base) ? t('boards.menu.from', { name: labelOf(b.base) }) : t('boards.menu.own.hint'), tagWords(b.tags)),
        onSelect: () => show(b.id),
        disabled: locked != null,
        focusableWhenDisabled: true,
        separatorBefore: i === 0,
      }),
    ),
    { label: t('boards.menu.duplicate'), onSelect: duplicate, disabled: locked != null, hint: lockHint, focusableWhenDisabled: true, separatorBefore: true },
    { label: t('boards.menu.newBlank'), onSelect: newBlank, disabled: locked != null, hint: lockHint, focusableWhenDisabled: true },
    { label: t('boards.menu.rename'), onSelect: () => ownOnScreen && setRenaming(ownOnScreen.id), disabled: locked != null || !ownOnScreen, hint: whyNot, focusableWhenDisabled: true },
    { label: t('boards.menu.tags'), onSelect: () => ownOnScreen && setTagging(ownOnScreen.id), disabled: locked != null || !ownOnScreen, hint: lockHint ?? (ownOnScreen ? t('boards.menu.tags.hint') : t('boards.menu.tags.ownOnly')), focusableWhenDisabled: true },
    { label: t('boards.menu.delete'), onSelect: remove, disabled: locked != null || !ownOnScreen, hint: whyNot, danger: true, focusableWhenDisabled: true },
    // A board as a file, out and in. Export reads the board and changes nothing, so it is never locked; an import
    // adds a board, so it waits like every other change.
    { label: t('boards.menu.export', { name: shownName }), onSelect: exportShown, hint: t('boards.menu.export.hint'), separatorBefore: true },
    { label: t('boards.menu.import'), onSelect: () => fileInput.current?.click(), disabled: locked != null, hint: lockHint ?? t('boards.menu.import.hint'), focusableWhenDisabled: true },
    // (On a free place only a board of the operator's own is edited here: its stock boards are its screen's.)
    ...(editable && (isOperatingFrame(current.frame) || ownOnScreen != null || editFactory)
      ? [
          {
            label: t('boards.menu.edit'),
            onSelect: () => void enterBoardEdit(place, menuBtn.current),
            disabled: locked != null || editing,
            hint: lockHint ?? (editing ? t('boards.menu.edit.on') : t('boards.menu.edit.hint')),
            focusableWhenDisabled: true,
            separatorBefore: true,
          } satisfies MenuEntry,
          {
            label: t('boards.menu.lockLayout'),
            icon: ownOnScreen && layoutIsLocked ? '✓' : undefined,
            onSelect: () => setLayoutLocked(place, !layoutIsLocked),
            disabled: !ownOnScreen,
            hint: ownOnScreen ? t('boards.menu.lockLayout.hint') : t('boards.menu.lockLayout.stock'),
            focusableWhenDisabled: true,
          } satisfies MenuEntry,
        ]
      : []),
    // A free board of the operator's own opens in a window of its own (features/boards/boardWindowName): a window
    // with no transmit strip and no dock, whose place and size the shell keeps.
    ...(home === FREE_HOME_ID && ownOnScreen && boardWindowPanel(ownOnScreen.id) != null
      ? [{ label: t('boards.menu.openWindow'), hint: t('boards.menu.openWindow.hint'), onSelect: () => void openPanelWindow(boardWindowPanel(ownOnScreen.id)!).catch(() => pushToast(t('boards.toast.windowFailed'), 'error')) } satisfies MenuEntry]
      : []),
    {
      label: t('boards.menu.restore'),
      onSelect: restore,
      // Off too where there is no factory board to go back to (a place whose stock boards are its screen's own).
      disabled: locked != null || !ownOnScreen || restoreTo == null,
      hint: lockHint ?? (!ownOnScreen ? t('boards.menu.restore.onIt') : restoreTo == null ? t('boards.menu.restore.none') : t('boards.menu.restore.hint')),
      focusableWhenDisabled: true,
      separatorBefore: true,
    },
  ]

  return (
    <>
      {(factorySegments || lastOwn) && (
      <div className={`cockpit-layout-toggle${factorySegments ? '' : ' board-own-only'}`} role="group" aria-label={t('boards.control.aria')}>
        {(factorySegments ? factory.filter((f) => !f.fixed || f.segment) : []).map((f) => (
          <button
            key={f.id}
            type="button"
            className={`clt-opt${onScreen === f.id ? ' active' : ''}`}
            aria-pressed={onScreen === f.id}
            disabled={lockedTo(f.id) && onScreen !== f.id}
            onClick={() => show(f.id)}
            title={lockedTo(f.id) && onScreen !== f.id ? lockHint : f.title}
          >
            {f.label}
          </button>
        ))}
        {lastOwn && (
          <button
            type="button"
            className={`clt-opt board-own-seg${onScreen === lastOwn.id ? ' active' : ''}`}
            aria-pressed={onScreen === lastOwn.id}
            disabled={locked != null && onScreen !== lastOwn.id}
            onClick={() => show(lastOwn.id)}
            title={locked && onScreen !== lastOwn.id ? lockHint : t('boards.own.title', { name: lastOwn.name })}
          >
            {short(lastOwn.name)}
          </button>
        )}
      </div>
      )}
      {/* ARRANGE: edit mode in one click, beside the menu that also holds it. Shown wherever the menu's own entry is;
          while the boards are locked it says why and stays reachable, and it is gone while the board is edited (the
          edit bar's Done is then the way out). In the shell's second row it is drawn from lg up only (shell.css): the
          row stands over the transmit strip and has no room for it on a laptop-sized window. */}
      {editable && !editing && (isOperatingFrame(current.frame) || ownOnScreen != null || editFactory) ? (
        <button
          type="button"
          ref={arrangeBtn}
          className="cockpit-map-btn board-arrange-btn"
          aria-label={t('boards.arrange')}
          aria-disabled={locked != null || undefined}
          title={lockHint ?? t('boards.arrange.title')}
          onClick={() => void enterBoardEdit(place, arrangeBtn.current)}
        >
          <span aria-hidden="true">⠿</span> <span className="board-menu-word">{t('boards.arrange')}</span>
        </button>
      ) : null}
      <Menu
        trigger={
          <button type="button" ref={menuBtn} className="cockpit-map-btn board-menu-btn" title={ownOnScreen ? t('boards.own.title', { name: ownOnScreen.name }) : t('boards.menu.button.title')}>
            <span className="board-menu-word">{t('boards.menu.button')}</span> ▾
          </button>
        }
        items={items}
      />
      <input
        ref={fileInput}
        type="file"
        accept=".json"
        hidden
        tabIndex={-1}
        aria-hidden="true"
        data-board-import
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void readFile(f)
        }}
      />
      {importing != null && <BoardImportDialog plan={importing} onAdd={addImportedBoard} onClose={() => setImporting(null)} />}
      {tagging != null && (
        <BoardTagsDialog
          name={own.find((b) => b.id === tagging)?.name ?? ''}
          tags={own.find((b) => b.id === tagging)?.tags ?? []}
          onClose={() => setTagging(null)}
          onSave={(tags) => {
            apply((l) => setBoardTags(l, home, tagging, tags))
            setTagging(null)
          }}
        />
      )}
      {renaming != null && (
        <BoardNameDialog
          name={own.find((b) => b.id === renaming)?.name ?? ''}
          onClose={() => setRenaming(null)}
          onSave={(name) => {
            apply((l) => renameBoard(l, home, renaming, name))
            setRenaming(null)
          }}
        />
      )}
    </>
  )
}

/** A list line's hint with the board's tags after it, where it has any. */
const tagged = (hint: string, tags: string | null): string => (tags ? t('boards.menu.own.tagged', { hint, tags }) : hint)

/** What a board is for: the five tags, ticked. Save keeps them on the board; Esc and Cancel leave them as they were. */
function BoardTagsDialog({ name, tags, onClose, onSave }: { name: string; tags: readonly BoardTag[]; onClose: () => void; onSave: (tags: BoardTag[]) => void }) {
  const [value, setValue] = useState<BoardTag[]>([...tags])
  const onCloseAutoFocus = useFocusReturn(true)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t('boards.tags.title', { name })} onCloseAutoFocus={onCloseAutoFocus}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSave(value)
        }}
      >
        <BoardTagPicker value={value} onChange={setValue} />
        <div className="confirm-actions">
          <button type="button" className="settings-refresh" onClick={onClose}>
            {t('boards.rename.cancel')}
          </button>
          <button type="submit" className="settings-save">
            {t('boards.tags.save')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** The one question a rename asks: the board's new name. Enter saves, Esc and Cancel leave it as it was. */
function BoardNameDialog({ name, onClose, onSave }: { name: string; onClose: () => void; onSave: (name: string) => void }) {
  const [value, setValue] = useState(name)
  // The keyboard goes back to the control the rename was asked from (the Boards button) when it closes.
  const onCloseAutoFocus = useFocusReturn(true)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t('boards.rename.title')} onCloseAutoFocus={onCloseAutoFocus}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSave(value)
        }}
      >
        <label className="settings-field">
          <span>{t('boards.rename.label')}</span>
          <input type="text" value={value} maxLength={BOARD_NAME_MAX} onChange={(e) => setValue(e.target.value)} autoFocus />
        </label>
        <div className="confirm-actions">
          <button type="button" className="settings-refresh" onClick={onClose}>
            {t('boards.rename.cancel')}
          </button>
          <button type="submit" className="settings-save" disabled={value.trim() === ''}>
            {t('boards.rename.save')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
