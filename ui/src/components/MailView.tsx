// THE MAIL SCREEN: Winlink email over the internet.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every operator-visible
// string comes from the catalog under `mail.*`. What does not: the header names and values of a
// message, its text, a reply's `Re:`, and the session log's lines, which are the protocol's own
// words.
//
// A region of panes and nothing else: the shell has a heading and one `.cockpit-panes`, every block
// is a CockpitPaneFrame, and there is no scope or dock because nothing here transmits. The transport
// is TCP. No code path from this file reaches PTT, an audio device or a frequency.
//
// **The operator's click is the only thing that connects.** Nothing opens a session on mount, on a
// timer or after a failure. The one-second tick below reads the LOCAL status of a session already
// running and stops when it ends.
//
// All state lives here rather than in the panes, because a tier flip moves a pane to another column
// and React remounts it there: half-typed mail must survive that. So each pane is a component of its
// own in `./mail/` that holds no state (Folders with its list bar, Message with its Compose and
// Reader, Account, Session), and this file owns every value, every handler and the region's columns.
//
// FOLDERS, TRASH, SEARCH AND THE SELECTION. Every action on mail (move, delete, delete for good, empty
// Trash, mark read or unread, a folder made, renamed or removed) is one backend call that the backend
// writes to its action log before doing, so a crash cannot leave it half done. After each one the
// open list, the counts and any search are read again. Only the permanent ones ask first, with the
// count: Delete for good, Empty Trash and removing a folder; and Delete in Unconfirmed, because that
// mail may have been delivered. Delete anywhere else goes to Trash and asks nothing.
//
// THE DRAFT OUTLIVES THIS SCREEN. There is one message being written. While it is worked on it is copied to
// the mailbox folder, at most KEEP_MS behind, and once more when the screen is left; it is read back when
// Mail opens, so leaving Mail loses nothing, and closing Nexus at most the last half second. Queued or
// discarded, the copy goes. Anything that would start another message asks first (`withFreeDraft`). A
// message started and not touched (a reply opened and left) is no draft yet: there is nothing in it to lose.
//
// ATTACHMENTS. A picked file is read into the draft here, so it survives a tier flip like the text. A
// picture's shrink offers arrive later and attach to the file by its id; only a click on one swaps the
// bytes. A read belongs to the draft it was picked for: one that ends after another message was started
// is dropped, and Queue waits while one is running. A file is turned away by its size before it is read.
// Forward reads the message's attachments from the backend into a new draft. Save hands the
// backend an index (or all) and the folder dialog is the backend's: no path ever comes from this side.
// A name already in the folder is replaced only after a second question.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import {
  clearWinlinkPassword,
  getCredentialsStatus,
  setWinlinkPassword,
  winlinkAttachmentReplace,
  winlinkAttachments,
  winlinkAttachmentSave,
  winlinkCancel,
  winlinkCompose,
  winlinkConnect,
  winlinkDelete,
  winlinkDisconnect,
  winlinkFolder,
  winlinkFolderCreate,
  winlinkFolderMessage,
  winlinkFolderRemove,
  winlinkFolderRename,
  winlinkFolders,
  winlinkInbox,
  winlinkMark,
  winlinkMarkRead,
  winlinkMessage,
  winlinkMove,
  winlinkSearch,
  winlinkSessionStatus,
  winlinkTrashEmpty,
  winlinkTrashPurge,
} from '../api'
import { confirmDialog } from '../confirm'
import { durableGet, durableRemove, durableSet } from '../features/durableStore'
import { t } from '../i18n'
import type { WinlinkFolder, WinlinkMessage, WinlinkRow, WinlinkSession } from '../types'
import { usePinnedScroll } from '../usePinnedScroll'
import { useRegionCols } from '../useRegionCols'
import { base64Len, base64ToBytes, hasLocation, isPicture, PICTURE_NAME, readFile, shrinkOffers, type ShrinkOffer } from './mail/attachFiles'
import { recipients } from './mail/addressBook'
import { isBlank, loadDraft, removeDraft, sameFiles, saveDraft } from './mail/draftStore'
import { MailAccountPane } from './mail/MailAccountPane'
import { MailContacts } from './mail/MailContacts'
import { useAddressBook } from './mail/useAddressBook'
import { MailCompose } from './mail/MailCompose'
import { MailFoldersPane, type Naming } from './mail/MailFoldersPane'
import { MailListBar } from './mail/MailListBar'
import { MailMessagePane } from './mail/MailMessagePane'
import { MailReader } from './mail/MailReader'
import { MailSessionPane } from './mail/MailSessionPane'
import {
  contactErrorText,
  composeErrorText,
  EMPTY_DRAFT,
  errorText,
  folderErrorText,
  folderLabel,
  isUserFolder,
  MAX_FILES_BYTES,
  MAX_FILES_MB,
  OUTBOUND,
  outcomeText,
  RADIO_WARN_KB,
  sortRows,
  type Draft,
  type DraftFile,
  type Folder,
  type SortKey,
} from './mail/mailText'

export { composeErrorText }

/** The account callsign when the operator has typed one, which may not be the station's own. */
const CALLSIGN_KEY = 'nexus.mail.callsign'
/** The operator's radio warning figure, kB. */
const RADIO_WARN_KEY = 'nexus.mail.radioWarnKb'

/** The longest the kept draft is behind the one on screen. */
const KEEP_MS = 500

/** A shrunk picture's name: the same, as a JPEG. */
const asJpeg = (name: string) => `${name.replace(/\.[^.]*$/, '')}.jpg`

const NOTHING_SCROLLS_THE_WINDOW = { block: 'nearest' } as const

export function MailView() {
  const [folder, setFolder] = useState<Folder>('inbox')
  const [rows, setRows] = useState<WinlinkRow[]>([])
  const [listError, setListError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  /** The folder of the message being read: a search across every folder can open one elsewhere. */
  const [openFolder, setOpenFolder] = useState<Folder>('inbox')
  const [message, setMessage] = useState<WinlinkMessage | null>(null)
  /** A message has been opened to read. */
  const reads = useRef(false)
  reads.current = selected !== null

  const [folders, setFolders] = useState<WinlinkFolder[]>([])
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [everywhere, setEverywhere] = useState(false)
  const [found, setFound] = useState<WinlinkRow[] | null>(null)
  const [searchNonce, setSearchNonce] = useState(0)
  const [sortKey, setSortKey] = useState<SortKey>('date')
  const [desc, setDesc] = useState(true)
  const [moveTo, setMoveTo] = useState<Folder>('inbox')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [naming, setNaming] = useState<Naming | null>(null)
  const [readerError, setReaderError] = useState<string | null>(null)

  const [composing, setComposing] = useState(false)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const draftNow = useRef(draft)
  draftNow.current = draft
  // An edit makes a new object: a draft that is not the one it was started as has been worked on, and one
  // that is not `kept` is ahead of the copy on disk. `keptFiles` is null when that copy's files are not known.
  const startedAs = useRef(draft)
  const kept = useRef(draft)
  const keptFiles = useRef<readonly DraftFile[] | null>(null)
  const keepTimer = useRef(0)
  /** What decides whether there is a draft, while it is under way: reading the kept one, or queueing it. */
  const draftSettles = useRef<Promise<void> | null>(null)
  /** The kept draft could not be read: one may be there, so nothing is written over it unasked. */
  const notRead = useRef(false)
  /** The address book is in the Message pane, in place of the reader. */
  const [bookOpen, setBookOpen] = useState(false)
  const addressBook = useAddressBook()
  /** Addresses written to before. */
  const [past, setPast] = useState<string[]>([])
  const [draftNotes, setDraftNotes] = useState<string[]>([])
  const [draftError, setDraftError] = useState<string | null>(null)
  const unfinished = (d: Draft) => d !== startedAs.current && !isBlank(d)
  const [composeError, setComposeError] = useState<string | null>(null)
  const [attachErrors, setAttachErrors] = useState<string[]>([])
  /** Counts the drafts started, so what was begun for one draft can tell it is still the open one. */
  const openDraft = useRef(0)
  const [reading, setReading] = useState(false)
  const [queueing, setQueueing] = useState(false)
  const [radioWarn, setRadioWarn] = useState(() => durableGet(RADIO_WARN_KEY) ?? String(RADIO_WARN_KB))
  const radioWarnKb = Number(radioWarn) > 0 ? Number(radioWarn) : RADIO_WARN_KB
  const nextFileId = useRef(0)
  const [saveNotes, setSaveNotes] = useState<string[]>([])
  const [queuedNote, setQueuedNote] = useState(false)

  const [callsign, setCallsign] = useState(() => durableGet(CALLSIGN_KEY) ?? '')
  const [passwordStored, setPasswordStored] = useState(false)
  // The keyring is locked or not running, so whether a password is saved cannot be told. Connect
  // stays open then: the connect reads the keyring itself and says why it could not.
  const [keyringLocked, setKeyringLocked] = useState(false)
  const [password, setPassword] = useState('')
  const [accountError, setAccountError] = useState<string | null>(null)

  const [session, setSession] = useState<WinlinkSession | null>(null)
  const [claiming, setClaiming] = useState(false)
  const [connectError, setConnectError] = useState<string | null>(null)

  const logPin = usePinnedScroll<HTMLPreElement>()
  // A narrow region stacks the panes, so what the operator just opened can be below the fold.
  const messageFrame = useRef<HTMLElement>(null)
  const showMessagePane = () => {
    window.requestAnimationFrame(() => messageFrame.current?.scrollIntoView?.(NOTHING_SCROLLS_THE_WINDOW))
  }

  const loadFolder = useCallback(async (which: Folder) => {
    try {
      const list = which === 'inbox' ? await winlinkInbox() : await winlinkFolder(which)
      setRows(list)
      setListError(null)
    } catch (e) {
      setRows([])
      setListError(errorText(e))
    }
  }, [])

  // The folder list and its counts. Without them the built-in tabs still show, uncounted.
  const loadFolders = useCallback(async () => {
    const list = await winlinkFolders().catch(() => null)
    setFolders(Array.isArray(list) ? list : [])
  }, [])

  useEffect(() => {
    void loadFolder(folder)
  }, [folder, loadFolder])

  useEffect(() => {
    void loadFolders()
  }, [loadFolders])

  // Search, a moment after the typing stops: the open folder, or every folder with the tick.
  useEffect(() => {
    const q = query.trim()
    if (q === '') {
      setFound(null)
      return
    }
    let live = true
    const timer = window.setTimeout(() => {
      winlinkSearch(q, everywhere ? null : folder).then(
        (hits) => {
          if (!live) return
          setFound(hits)
          setListError(null)
        },
        (e) => {
          if (!live) return
          setFound([])
          setListError(errorText(e))
        },
      )
    }, 250)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [query, everywhere, folder, searchNonce])

  // The station's callsign and whether a password is saved. The keychain never answers with the
  // password itself; `stored` is a yes or a no, and `keyringUnavailable` says it could not tell.
  const loadAccount = useCallback(async () => {
    const creds = await getCredentialsStatus().catch(() => [])
    const row = creds.find((c) => c.id === 'winlink')
    setPasswordStored(row?.stored === true)
    setKeyringLocked(row?.keyringUnavailable === true)
    if (row?.identity) setCallsign((now) => (now === '' ? row.identity : now))
  }, [])

  useEffect(() => {
    void loadAccount()
    void winlinkSessionStatus()
      .then(setSession)
      .catch(() => {})
  }, [loadAccount])

  // While a session runs, read its local status. This is the only timer here, and it reaches no
  // further than this computer. The folders are reloaded when the session ends, because that is
  // when the outbox and inbox have changed.
  const running = session?.running === true
  const folderRef = useRef(folder)
  folderRef.current = folder
  useEffect(() => {
    if (!running) return
    let live = true
    const tick = () => {
      void winlinkSessionStatus()
        .then((s) => {
          if (!live) return
          setSession(s)
          if (!s.running) {
            void loadFolder(folderRef.current)
            void loadFolders()
          }
        })
        .catch(() => {})
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [running, loadFolder, loadFolders])

  const rowFolder = useCallback((r: WinlinkRow): Folder => r.folder ?? folder, [folder])
  const shown = useMemo(
    () => sortRows(found ?? rows, sortKey, desc, (r) => OUTBOUND.has(rowFolder(r))),
    [found, rows, sortKey, desc, rowFolder],
  )

  const open = async (row: WinlinkRow) => {
    const { mid } = row
    const where = rowFolder(row)
    setComposing(false)
    setBookOpen(false)
    setQueuedNote(false)
    setSaveNotes([])
    setSelected(mid)
    setOpenFolder(where)
    setMessage(null)
    setReaderError(null)
    showMessagePane()
    try {
      setMessage(where === 'inbox' ? await winlinkMessage(mid) : await winlinkFolderMessage(where, mid))
      if (row.unread && !OUTBOUND.has(where)) {
        if (where === 'inbox') await winlinkMarkRead(mid)
        else await winlinkMark(where, [mid], true)
        const seen = (list: WinlinkRow[]) => list.map((r) => (r.mid === mid ? { ...r, unread: false } : r))
        setRows(seen)
        setFound((now) => (now ? seen(now) : now))
        void loadFolders()
      }
    } catch (e) {
      setReaderError(errorText(e))
    }
  }

  const switchFolder = (next: Folder) => {
    setQueuedNote(false)
    setFolder(next)
    setSelected(null)
    setMessage(null)
    setReaderError(null)
    setPicked(new Set())
    setAnchor(null)
    setActionError(null)
    setNaming(null)
  }

  // ── the selection ─────────────────────────────────────────────────────────────────────────────
  /** Every row from the last one picked to this one, in the order shown. */
  const range = (to: string): string[] => {
    const at = (mid: string | null) => shown.findIndex((r) => r.mid === mid)
    const [a, b] = [at(anchor), at(to)]
    if (a < 0 || b < 0) return [to]
    return shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.mid)
  }

  const tickRow = (row: WinlinkRow, shift: boolean) => {
    if (shift && anchor) {
      setPicked((now) => new Set([...now, ...range(row.mid)]))
      return
    }
    setPicked((now) => {
      const next = new Set(now)
      if (next.has(row.mid)) next.delete(row.mid)
      else next.add(row.mid)
      return next
    })
    setAnchor(row.mid)
  }

  const clickRow = (row: WinlinkRow, how: { shift: boolean; toggle: boolean }) => {
    if (how.shift && anchor) {
      setPicked(new Set(range(row.mid)))
      return
    }
    if (how.toggle) {
      tickRow(row, false)
      return
    }
    // Opening is not selecting: the reader has its own Take back, and a bar that repeated it for the
    // open message would put two of the same button on screen.
    setPicked(new Set())
    setAnchor(row.mid)
    void open(row)
  }

  const pickedRows = shown.filter((r) => picked.has(r.mid))
  const sources = new Set(pickedRows.map(rowFolder))
  const only = (f: Folder) => sources.size > 0 && [...sources].every((s) => s === f)
  // The Outbox is left only by Take back, and Unconfirmed only by Delete (after a warning): neither
  // may be filed elsewhere. Trash is left by Move (back out) or Delete for good.
  const actions = {
    move: !sources.has('outbox') && !sources.has('unconfirmed'),
    delete: !sources.has('outbox') && !sources.has('trash'),
    takeBack: only('outbox'),
    purge: only('trash'),
    mark: [...sources].every((s) => !OUTBOUND.has(s)),
  }
  const targets = ['inbox', ...folders.filter((f) => isUserFolder(f.key)).map((f) => f.key)]
    .filter((k) => !only(k))
    .map((key) => ({ key, label: folderLabel(key, folders) }))
  const target = targets.some((x) => x.key === moveTo) ? moveTo : (targets[0]?.key ?? 'inbox')

  /** The selection by the folder each row is in: a search across every folder can mix them. */
  const groups = (): [Folder, string[]][] => {
    const by = new Map<Folder, string[]>()
    for (const r of pickedRows) by.set(rowFolder(r), [...(by.get(rowFolder(r)) ?? []), r.mid])
    return [...by]
  }

  const refresh = () => {
    void loadFolder(folder)
    void loadFolders()
    setSearchNonce((n) => n + 1)
  }

  /** Runs one action, then reads everything again. A message that left its folder closes. Says
   *  whether the action was done; when it was not, the reason is on screen. */
  const act = async (work: () => Promise<unknown>, gone: string[] = []): Promise<boolean> => {
    setBusy(true)
    setActionError(null)
    try {
      await work()
      if (selected && gone.includes(selected)) {
        setSelected(null)
        setMessage(null)
      }
      setPicked(new Set())
      setAnchor(null)
      return true
    } catch (e) {
      const why = errorText(e)
      // A session the screen had not seen yet holds this mail: read its status to show it.
      if (why === 'sessionRunning') void winlinkSessionStatus().then(setSession, () => {})
      setActionError(folderErrorText(why))
      return false
    } finally {
      setBusy(false)
      refresh()
    }
  }

  const ask = (title: string, body: string, yes: string) =>
    confirmDialog({ title, body, confirmLabel: yes, cancelLabel: t('mail.confirm.keep'), danger: true })

  const moveSelection = () => {
    const work = groups().filter(([from]) => from !== target)
    void act(
      async () => {
        for (const [from, mids] of work) await winlinkMove(from, target, mids)
      },
      work.flatMap(([, mids]) => mids),
    )
  }

  const deleteSelection = async () => {
    const work = groups()
    const unconfirmed = pickedRows.filter((r) => rowFolder(r) === 'unconfirmed').length
    if (unconfirmed > 0) {
      const title = t('mail.confirm.unconfirmed.title')
      const body = t('mail.confirm.unconfirmed.body', { count: unconfirmed })
      if (!(await ask(title, body, t('mail.confirm.unconfirmed.yes')))) return
    }
    void act(
      async () => {
        for (const [from, mids] of work) await winlinkDelete(from, mids)
      },
      work.flatMap(([, mids]) => mids),
    )
  }

  const purgeSelection = async () => {
    const mids = pickedRows.map((r) => r.mid)
    const body = t('mail.confirm.purge.body', { count: mids.length })
    if (!(await ask(t('mail.confirm.purge.title'), body, t('mail.action.deleteForever')))) return
    void act(() => winlinkTrashPurge(mids), mids)
  }

  const emptyTrash = async () => {
    const count = folders.find((f) => f.key === 'trash')?.total ?? rows.length
    const body = t('mail.confirm.empty.body', { count })
    if (!(await ask(t('mail.confirm.empty.title'), body, t('mail.action.emptyTrash')))) return
    void act(
      () => winlinkTrashEmpty(),
      rows.map((r) => r.mid),
    )
  }

  const takeBackSelection = () => {
    const mids = pickedRows.map((r) => r.mid)
    void act(async () => {
      for (const mid of mids) await winlinkCancel(mid)
    }, mids)
  }

  const markSelection = (read: boolean) => {
    const work = groups()
    void act(async () => {
      for (const [where, mids] of work) await winlinkMark(where, mids, read)
    })
  }

  // ── the operator's own folders ────────────────────────────────────────────────────────────────
  const startNaming = (mode: Naming['mode']) =>
    setNaming({ mode, name: mode === 'rename' ? folderLabel(folder, folders) : '', error: null })

  const saveNaming = async () => {
    if (!naming) return
    setBusy(true)
    try {
      if (naming.mode === 'create') await winlinkFolderCreate(naming.name)
      else await winlinkFolderRename(folder, naming.name)
      setNaming(null)
    } catch (e) {
      setNaming({ ...naming, error: folderErrorText(errorText(e)) })
    } finally {
      setBusy(false)
      void loadFolders()
    }
  }

  const removeFolder = async () => {
    const count = folders.find((f) => f.key === folder)?.total ?? rows.length
    const title = t('mail.folders.removeConfirm.title', { name: folderLabel(folder, folders) })
    const body = t('mail.folders.removeConfirm.body', { count })
    if (!(await ask(title, body, t('mail.folders.removeConfirm.yes')))) return
    const gone = folder
    // Only a folder that is gone leaves the screen: switching clears the reason a removal failed.
    if (await act(() => winlinkFolderRemove(gone))) switchFolder('inbox')
  }

  // ── the message being written, and its copy on disk ───────────────────────────────────────────
  /** Brings the copy on disk up to the draft on screen. */
  const keep = useCallback(() => {
    window.clearTimeout(keepTimer.current)
    keepTimer.current = 0
    const now = draftNow.current
    if (now === kept.current) return
    const mine = openDraft.current
    const files = sameFiles(now.attachments, keptFiles.current) ? undefined : now.attachments
    kept.current = now
    keptFiles.current = now.attachments
    void (isBlank(now) ? removeDraft() : saveDraft(now, files)).then(
      () => {
        if (files && openDraft.current === mine) keptFiles.current ??= files
        // Text saved after a file that was not: the file is still missing, and stays named.
        if (keptFiles.current || draftNow.current.attachments.length === 0) setDraftError(null)
      },
      (e) => {
        // Not written after all: the next edit, or leaving, tries again, with the files.
        if (openDraft.current === mine) {
          kept.current = EMPTY_DRAFT
          keptFiles.current = null
        }
        const names = (files ?? []).map((f) => f.name).join(', ')
        setDraftError(t('mail.draft.diskFailed', { why: names ? `${names}: ${errorText(e)}` : errorText(e) }))
      },
    )
  }, [])

  // A timer already running is left to run out, so steady typing cannot put a save off for ever.
  useEffect(() => {
    if (draft !== kept.current && keepTimer.current === 0) keepTimer.current = window.setTimeout(keep, KEEP_MS)
  }, [draft, keep])
  useEffect(() => keep, [keep])

  /** Makes `next` the draft, as something nobody has worked on yet: it is not written. */
  const setOut = useCallback((next: Draft) => {
    window.clearTimeout(keepTimer.current)
    keepTimer.current = 0
    openDraft.current += 1
    draftNow.current = startedAs.current = kept.current = next
    keptFiles.current = null
    setReading(false)
    setDraft(next)
    setComposeError(null)
    setAttachErrors([])
    setDraftError(null)
  }, [])

  /** The draft is done with: queued, or discarded. */
  const forgetDraft = () => {
    setOut(EMPTY_DRAFT)
    removeDraft().catch((e) => setDraftError(t('mail.draft.diskFailed', { why: errorText(e) })))
  }

  const showDraft = () => {
    setComposing(true)
    setBookOpen(false)
    setQueuedNote(false)
    showMessagePane()
  }

  const startCompose = (seed: Draft = EMPTY_DRAFT) => {
    keep() // a text erased a moment ago is erased on disk too
    setOut(seed)
    showDraft()
  }

  /** Runs `start`, which begins another message: at once when no message is unfinished, and otherwise
   *  only once the operator has said to discard that one. Anything else goes back to it. A message on its
   *  way into the Outbox is waited for: it is only unfinished if it does not get there. A kept draft that
   *  could not be read is read again, and asked about if that fails too. */
  const withFreeDraft = (start: () => void) => {
    if (notRead.current) readKept()
    if (!draftSettles.current && !unfinished(draftNow.current)) {
      start()
      return
    }
    void (async () => {
      await draftSettles.current
      if (notRead.current || unfinished(draftNow.current)) {
        const discard = await confirmDialog({
          title: t('mail.draft.ask.title'),
          body: t('mail.draft.ask.body'),
          confirmLabel: t('mail.draft.ask.discard'),
          cancelLabel: t('mail.draft.ask.continue'),
          danger: true,
        })
        if (!discard) {
          // One that was not read cannot be shown, and an empty composer would be written over it.
          if (!notRead.current) showDraft()
          return
        }
        notRead.current = false
        forgetDraft()
      }
      start()
    })()
  }

  /** Files as the backend hands them over, as files on a draft. */
  const asDraftFiles = useCallback(
    (files: { name: string; data: string }[]): DraftFile[] =>
      files.map((f) => ({
        id: ++nextFileId.current,
        name: f.name,
        data: f.data,
        size: base64Len(f.data),
        location: hasLocation(base64ToBytes(f.data)),
      })),
    [],
  )

  /** Offers a picture's smaller sizes on the file it was made from, when they are ready. */
  const offerSmaller = useCallback((id: number, picture: Blob) => {
    void shrinkOffers(picture).then(
      (offers) => {
        if (offers.length === 0) return
        setDraft((d) =>
          d.attachments.some((f) => f.id === id)
            ? { ...d, attachments: d.attachments.map((f) => (f.id === id ? { ...f, offers } : f)) }
            : d,
        )
      },
      () => {},
    )
  }, [])

  // The draft a last visit, or a last launch, left. It comes up as it was, unless a message has been
  // opened to read by then: the button beside New goes back to it.
  const readKept = useCallback(() => {
    notRead.current = false
    const read: Promise<void> = loadDraft()
      .then(
        (got) => {
          if (draftSettles.current !== read) return
          setDraftNotes(got?.damaged?.length > 0 ? [t('mail.file.damaged', { names: got.damaged.join(', ') })] : [])
          if (!got?.draft) return
          const attachments = asDraftFiles(got.files)
          setOut({ ...got.draft, attachments })
          startedAs.current = EMPTY_DRAFT
          keptFiles.current = attachments
          if (!reads.current) setComposing(true)
          for (const f of attachments) {
            if (PICTURE_NAME.test(f.name)) offerSmaller(f.id, new Blob([base64ToBytes(f.data)]))
          }
        },
        (e) => {
          if (draftSettles.current !== read) return
          notRead.current = true
          setDraftNotes([t('mail.draft.loadFailed', { why: errorText(e) })])
        },
      )
      .finally(() => {
        if (draftSettles.current === read) draftSettles.current = null
      })
    draftSettles.current = read
  }, [setOut, asDraftFiles, offerSmaller])
  useEffect(() => {
    readKept()
    return () => {
      draftSettles.current = null
    }
  }, [readKept])

  const queue = () => {
    if (reading || queueing) return
    draftSettles.current = putInOutbox().finally(() => {
      draftSettles.current = null
    })
  }

  const putInOutbox = async () => {
    const mine = openDraft.current
    setComposeError(null)
    setQueueing(true)
    try {
      const { to, cc, empty } = recipients(await addressBook.whenRead(), draft)
      if (empty.length > 0) {
        setComposeError(contactErrorText('groupEmpty'))
        return
      }
      await winlinkCompose({
        callsign,
        to,
        cc,
        subject: draft.subject,
        body: draft.body,
        attachments:
          draft.attachments.length > 0 ? draft.attachments.map(({ name, data }) => ({ name, data })) : undefined,
      })
      if (openDraft.current === mine) {
        forgetDraft()
        setComposing(false)
        setQueuedNote(true)
      }
      if (folder === 'outbox') void loadFolder('outbox')
    } catch (e) {
      setComposeError(composeErrorText(errorText(e)))
    } finally {
      setQueueing(false)
    }
  }

  // The addresses in the outbound lists, newest first, for finishing one being typed. Read when somebody
  // may type one; without them the boxes only offer less.
  const typesAddresses = composing || bookOpen
  useEffect(() => {
    if (!typesAddresses) return
    let live = true
    void Promise.all((['outbox', 'sent'] as const).map((f) => winlinkFolder(f))).then(
      (lists) => {
        if (live) setPast(lists.flatMap((rows) => (Array.isArray(rows) ? rows : []).flatMap((row) => row.to)))
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [typesAddresses])

  const reply = () => {
    if (!message) return
    const header = (name: string) =>
      message.headers.find(([n]) => n.toLowerCase() === name)?.[1] ?? ''
    const subject = header('subject')
    startCompose({
      ...EMPTY_DRAFT,
      to: header('from'),
      // On the wire and ASCII-only, so it is not a word for the catalog.
      subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
    })
  }

  const forward = async () => {
    if (!message) return
    const header = (name: string) =>
      message.headers.find(([n]) => n.toLowerCase() === name)?.[1] ?? ''
    const subject = header('subject')
    const mine = openDraft.current
    let files: { name: string; data: string }[]
    try {
      files = await winlinkAttachments(openFolder, message.mid)
    } catch (e) {
      setReaderError(errorText(e))
      return
    }
    // A message started while the files were being read is not replaced by this one.
    if (openDraft.current !== mine) return
    startCompose({
      ...EMPTY_DRAFT,
      // On the wire and ASCII-only, as a reply's `Re:`. The original's headers and text follow.
      subject: /^fw:/i.test(subject) ? subject : `Fw: ${subject}`,
      body: `\n\n${message.headers.map(([n, v]) => `${n}: ${v}`).join('\n')}\n\n${message.body}`,
      attachments: asDraftFiles(files),
    })
    if (message.attachmentsTotal > files.length) {
      setAttachErrors([t('mail.reader.tooMany', { total: message.attachmentsTotal, shown: files.length })])
    }
  }

  const addFiles = async (files: File[]) => {
    const mine = openDraft.current
    // By size alone, before anything is read: a file that does not fit never reaches memory.
    let room = MAX_FILES_BYTES - draft.attachments.reduce((sum, f) => sum + f.size, 0)
    const fit: File[] = []
    const tooBig: string[] = []
    for (const file of files) {
      if (file.size > room) {
        tooBig.push(file.name)
        continue
      }
      room -= file.size
      fit.push(file)
    }
    setAttachErrors(
      tooBig.length > 0 ? [t('mail.attach.tooBig', { names: tooBig.join(', '), limit: MAX_FILES_MB })] : [],
    )
    if (fit.length === 0) return
    setReading(true)
    for (const file of fit) {
      const id = ++nextFileId.current
      const read = await readFile(file).catch((e: unknown) => ({ why: errorText(e) }))
      if (openDraft.current !== mine) return
      if ('why' in read) {
        const line = t('mail.attach.readFailed', { name: file.name, why: read.why })
        setAttachErrors((now) => [...now, line])
        continue
      }
      setDraft((d) => ({ ...d, attachments: [...d.attachments, { id, name: file.name, size: file.size, ...read }] }))
      if (isPicture(file)) offerSmaller(id, file)
    }
    setReading(false)
  }

  /** The operator's click on an offer: the picture becomes that JPEG, at the size the offer stated. */
  const shrink = (id: number, offer: ShrinkOffer) =>
    setDraft((d) => ({
      ...d,
      attachments: d.attachments.map((f) =>
        f.id === id ? { id, name: asJpeg(f.name), data: offer.data, size: offer.size } : f,
      ),
    }))

  const removeFile = (id: number) =>
    setDraft((d) => ({ ...d, attachments: d.attachments.filter((f) => f.id !== id) }))

  const changeRadioWarn = (text: string) => {
    setRadioWarn(text)
    if (Number(text) > 0) durableSet(RADIO_WARN_KEY, text)
  }

  const save = async (index: number | null) => {
    if (!message) return
    const where = openFolder
    const { mid } = message
    setSaveNotes([])
    try {
      const first = await winlinkAttachmentSave(where, mid, index)
      if (!first) return
      const saved = [...first.saved]
      const failed = [...first.failed]
      let why = first.why
      let kept = 0
      if (first.exists.length > 0) {
        const count = first.exists.length
        const body = t('mail.confirm.replace.body', { count, names: first.exists.join(', ') })
        if (await ask(t('mail.confirm.replace.title'), body, t('mail.confirm.replace.yes'))) {
          // A replace that fails outright still leaves the files the first step saved to be named.
          const again = await winlinkAttachmentReplace(where, mid, first.exists).catch((e: unknown) => ({
            saved: [],
            failed: first.exists,
            why: errorText(e),
          }))
          saved.push(...again.saved)
          failed.push(...again.failed)
          why ??= again.why
        } else {
          kept = count
        }
      }
      setSaveNotes([
        ...(failed.length > 0 ? [t('mail.reader.notSaved', { names: failed.join(', '), why: why ?? '' })] : []),
        ...(saved.length > 0
          ? [
              failed.length > 0
                ? t('mail.reader.savedNames', { names: saved.join(', '), dir: first.dir })
                : t('mail.reader.saved', { count: saved.length, dir: first.dir }),
            ]
          : []),
        ...(kept > 0 ? [t('mail.reader.kept', { count: kept })] : []),
      ])
    } catch (e) {
      setSaveNotes([t('mail.reader.saveFailed', { why: errorText(e) })])
    }
  }

  const takeBack = async () => {
    if (!selected) return
    try {
      await winlinkCancel(selected)
      setSelected(null)
      setMessage(null)
      void loadFolder('outbox')
      void loadFolders()
    } catch (e) {
      // A session the UI had not seen yet (another window, a remote client) holds the outbox.
      // Reading its status brings the disabled button and the reason with it.
      if (errorText(e) === 'sessionRunning') void winlinkSessionStatus().then(setSession, () => {})
      else setReaderError(errorText(e))
    }
  }

  const changeCallsign = (next: string) => {
    setCallsign(next)
    if (next.trim() === '') durableRemove(CALLSIGN_KEY)
    else durableSet(CALLSIGN_KEY, next)
  }

  const savePassword = async () => {
    setAccountError(null)
    try {
      await setWinlinkPassword(password)
      setPassword('')
      await loadAccount()
    } catch (e) {
      setAccountError(t('mail.account.saveFailed', { why: errorText(e) }))
    }
  }

  const removePassword = async () => {
    setAccountError(null)
    try {
      await clearWinlinkPassword()
      await loadAccount()
    } catch (e) {
      setAccountError(t('mail.account.saveFailed', { why: errorText(e) }))
    }
  }

  const connect = async () => {
    setConnectError(null)
    setQueuedNote(false)
    setClaiming(true)
    try {
      await winlinkConnect(callsign)
      setSession(await winlinkSessionStatus())
    } catch (e) {
      setConnectError(t('mail.session.connectFailed', { why: errorText(e) }))
    } finally {
      setClaiming(false)
    }
  }

  const sessionLine = (): string => {
    if (session?.loggedIn) return t('mail.session.loggedIn')
    if (running || claiming) return t('mail.session.connecting')
    if (session?.outcome) return outcomeText(session.outcome)
    return t('mail.session.idle')
  }

  const listBar = (
    <>
      <MailListBar
        query={query}
        onQuery={setQuery}
        everywhere={everywhere}
        onEverywhere={setEverywhere}
        sortKey={sortKey}
        onSortKey={setSortKey}
        desc={desc}
        onDesc={setDesc}
        outbound={OUTBOUND.has(folder) && !(everywhere && found)}
        shown={shown.length}
        picked={pickedRows.length}
        onPickAll={(all) => setPicked(new Set(all ? shown.map((r) => r.mid) : []))}
        actions={actions}
        targets={targets}
        moveTo={target}
        onMoveTo={setMoveTo}
        busy={busy}
        sessionBusy={running || claiming}
        onMove={moveSelection}
        onDelete={() => void deleteSelection()}
        onTakeBack={takeBackSelection}
        onPurge={() => void purgeSelection()}
        onMark={markSelection}
      />
      {actionError && (
        <p className="mail-error mail-tabs" role="alert">
          {actionError}
        </p>
      )}
    </>
  )

  const foldersPane = (
    <MailFoldersPane
      key="folders"
      folder={folder}
      folders={folders}
      rows={shown}
      listError={listError}
      searching={found !== null}
      everywhere={everywhere}
      selected={selected}
      picked={picked}
      bar={listBar}
      naming={naming}
      busy={busy}
      onFolder={switchFolder}
      onNew={() => withFreeDraft(() => startCompose())}
      onContinue={!composing && unfinished(draft) ? showDraft : null}
      onBook={() => {
        setComposing(false)
        setBookOpen(true)
        showMessagePane()
      }}
      onRow={clickRow}
      onTick={tickRow}
      onStartNaming={startNaming}
      onNaming={(name) => setNaming((now) => (now ? { ...now, name, error: null } : now))}
      onSaveNaming={() => void saveNaming()}
      onCancelNaming={() => setNaming(null)}
      onRemoveFolder={() => void removeFolder()}
      onEmptyTrash={() => void emptyTrash()}
    />
  )

  const messagePane = (
    <MailMessagePane key="message" paneRef={messageFrame}>
      {[...draftNotes, addressBook.bookNote, draftError].filter((note) => note !== null).map((note) => (
        <p className="mail-error mail-session-state" role="alert" key={note}>
          {note}
        </p>
      ))}
      {composing ? (
        <MailCompose
          draft={draft}
          onDraft={setDraft}
          book={addressBook.book}
          past={past}
          composeError={composeError}
          onQueue={queue}
          onDiscard={() => {
            forgetDraft()
            setComposing(false)
          }}
          onAddFiles={(files) => void addFiles(files)}
          onRemoveFile={removeFile}
          onShrink={shrink}
          attachErrors={attachErrors}
          reading={reading}
          queueing={queueing}
          radioWarn={radioWarn}
          radioWarnKb={radioWarnKb}
          onRadioWarn={changeRadioWarn}
        />
      ) : bookOpen ? (
        <MailContacts state={addressBook} past={past} onClose={() => setBookOpen(false)} />
      ) : (
        <MailReader
          folder={openFolder}
          message={message}
          readerError={readerError}
          queuedNote={queuedNote}
          sessionBusy={running || claiming}
          onReply={() => withFreeDraft(reply)}
          onForward={() => withFreeDraft(() => void forward())}
          onTakeBack={() => void takeBack()}
          onSave={(index) => void save(index)}
          saveNotes={saveNotes}
        />
      )}
    </MailMessagePane>
  )

  const accountPane = (
    <MailAccountPane
      key="account"
      callsign={callsign}
      onCallsign={changeCallsign}
      password={password}
      onPassword={setPassword}
      passwordStored={passwordStored}
      keyringLocked={keyringLocked}
      accountError={accountError}
      onSavePassword={() => void savePassword()}
      onClearPassword={() => void removePassword()}
    />
  )

  const sessionPane = (
    <MailSessionPane
      key="session"
      session={session}
      running={running}
      claiming={claiming}
      canConnect={(passwordStored || keyringLocked) && callsign.trim() !== ''}
      statusLine={sessionLine()}
      connectError={connectError}
      logRef={logPin.ref}
      onConnect={() => void connect()}
      onDisconnect={() => void winlinkDisconnect()}
    />
  )

  // Three tracks on a wide region and two below that. A narrow region is ONE column, not the same two
  // stacked: each would be its own scroller sharing the height, and Message would get a sliver of it.
  // KEYED, as every region's columns are.
  const { ref: panesRef, cols } = useRegionCols<HTMLDivElement>(3)
  const tracks: Array<[key: string, panes: ReactElement[]]> =
    cols === 3
      ? [
          ['folders', [foldersPane]],
          ['message', [messagePane]],
          ['side', [accountPane, sessionPane]],
        ]
      : cols === 2
        ? [
            ['folders', [foldersPane, messagePane]],
            ['side', [accountPane, sessionPane]],
          ]
        : [['folders', [foldersPane, messagePane, accountPane, sessionPane]]]

  return (
    <main className="layout single mail-view">
      <div className="mail-head">
        <h2>{t('mail.title')}</h2>
        <p className="mail-note mail-note-warn">{t('mail.note.untested')}</p>
        <p className="mail-note">
          {t('mail.note.unaffiliated')} {t('mail.note.internet')}
        </p>
      </div>
      <div className="cockpit-panes" ref={panesRef}>
        {tracks.map(([key, panes]) => (
          <div className="cockpit-col" key={key}>
            {panes}
          </div>
        ))}
      </div>
    </main>
  )
}
