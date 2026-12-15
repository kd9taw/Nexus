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
// own in `./mail/` that holds no state (Folders, Message with its Compose and Reader, Account,
// Session), and this file owns every value, every handler and the region's columns.
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import {
  clearWinlinkPassword,
  getCredentialsStatus,
  setWinlinkPassword,
  winlinkCancel,
  winlinkCompose,
  winlinkConnect,
  winlinkDisconnect,
  winlinkFolder,
  winlinkFolderMessage,
  winlinkInbox,
  winlinkMarkRead,
  winlinkMessage,
  winlinkSessionStatus,
} from '../api'
import { durableGet, durableRemove, durableSet } from '../features/durableStore'
import { t } from '../i18n'
import type { WinlinkMessage, WinlinkRow, WinlinkSession } from '../types'
import { usePinnedScroll } from '../usePinnedScroll'
import { useRegionCols } from '../useRegionCols'
import { MailAccountPane } from './mail/MailAccountPane'
import { MailCompose } from './mail/MailCompose'
import { MailFoldersPane } from './mail/MailFoldersPane'
import { MailMessagePane } from './mail/MailMessagePane'
import { MailReader } from './mail/MailReader'
import { MailSessionPane } from './mail/MailSessionPane'
import { addresses, composeErrorText, EMPTY_DRAFT, errorText, outcomeText, type Folder } from './mail/mailText'

export { composeErrorText }

/** The account callsign when the operator has typed one, which may not be the station's own. */
const CALLSIGN_KEY = 'nexus.mail.callsign'

const NOTHING_SCROLLS_THE_WINDOW = { block: 'nearest' } as const

export function MailView() {
  const [folder, setFolder] = useState<Folder>('inbox')
  const [rows, setRows] = useState<WinlinkRow[]>([])
  const [listError, setListError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [message, setMessage] = useState<WinlinkMessage | null>(null)
  const [readerError, setReaderError] = useState<string | null>(null)

  const [composing, setComposing] = useState(false)
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const [composeError, setComposeError] = useState<string | null>(null)
  const [queuedNote, setQueuedNote] = useState(false)

  const [callsign, setCallsign] = useState(() => durableGet(CALLSIGN_KEY) ?? '')
  const [passwordStored, setPasswordStored] = useState(false)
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

  useEffect(() => {
    void loadFolder(folder)
  }, [folder, loadFolder])

  // The station's callsign and whether a password is saved. The keychain never answers with the
  // password itself; `stored` is a yes or a no.
  const loadAccount = useCallback(async () => {
    const creds = await getCredentialsStatus().catch(() => [])
    const row = creds.find((c) => c.id === 'winlink')
    setPasswordStored(row?.stored === true)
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
          if (!s.running) void loadFolder(folderRef.current)
        })
        .catch(() => {})
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [running, loadFolder])

  const open = async (mid: string) => {
    setComposing(false)
    setQueuedNote(false)
    setSelected(mid)
    setMessage(null)
    setReaderError(null)
    showMessagePane()
    try {
      setMessage(folder === 'inbox' ? await winlinkMessage(mid) : await winlinkFolderMessage(folder, mid))
      if (folder === 'inbox' && rows.find((r) => r.mid === mid)?.unread) {
        await winlinkMarkRead(mid)
        setRows((now) => now.map((r) => (r.mid === mid ? { ...r, unread: false } : r)))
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
  }

  const startCompose = (seed = EMPTY_DRAFT) => {
    setDraft(seed)
    setComposing(true)
    setComposeError(null)
    setQueuedNote(false)
    showMessagePane()
  }

  const queue = async () => {
    setComposeError(null)
    try {
      await winlinkCompose({
        callsign,
        to: addresses(draft.to),
        cc: addresses(draft.cc),
        subject: draft.subject,
        body: draft.body,
      })
      setComposing(false)
      setDraft(EMPTY_DRAFT)
      setQueuedNote(true)
      if (folder === 'outbox') void loadFolder('outbox')
    } catch (e) {
      setComposeError(composeErrorText(errorText(e)))
    }
  }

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

  const takeBack = async () => {
    if (!selected) return
    try {
      await winlinkCancel(selected)
      setSelected(null)
      setMessage(null)
      void loadFolder('outbox')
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

  const foldersPane = (
    <MailFoldersPane
      key="folders"
      folder={folder}
      rows={rows}
      listError={listError}
      selected={selected}
      onFolder={switchFolder}
      onNew={() => startCompose()}
      onOpen={(mid) => void open(mid)}
    />
  )

  const messagePane = (
    <MailMessagePane key="message" paneRef={messageFrame}>
      {composing ? (
        <MailCompose
          draft={draft}
          onDraft={setDraft}
          composeError={composeError}
          onQueue={() => void queue()}
          onDiscard={() => setComposing(false)}
        />
      ) : (
        <MailReader
          folder={folder}
          message={message}
          readerError={readerError}
          queuedNote={queuedNote}
          sessionBusy={running || claiming}
          onReply={reply}
          onTakeBack={() => void takeBack()}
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
      canConnect={passwordStored && callsign.trim() !== ''}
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
