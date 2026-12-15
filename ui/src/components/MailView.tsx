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
// and React remounts it there: half-typed mail must survive that.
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
import { CockpitPaneFrame } from './panes/CockpitPaneFrame'

type Folder = 'inbox' | 'outbox' | 'unconfirmed' | 'sent' | 'declined'

const FOLDERS: Folder[] = ['inbox', 'outbox', 'unconfirmed', 'sent', 'declined']

function folderLabel(folder: Folder): string {
  switch (folder) {
    case 'inbox':
      return t('mail.folder.inbox')
    case 'outbox':
      return t('mail.folder.outbox')
    case 'unconfirmed':
      return t('mail.folder.unconfirmed')
    case 'sent':
      return t('mail.folder.sent')
    case 'declined':
      return t('mail.folder.declined')
  }
}

/** The sentence for a rejection from `winlink_compose`. MailView.test.tsx holds the cases to
 *  `COMPOSE_ERROR_TOKENS` in compose.rs. Anything else is a failure with its own words. */
export function composeErrorText(why: string): string {
  switch (why) {
    case 'badFrom':
      return t('mail.compose.error.badFrom')
    case 'noRecipient':
      return t('mail.compose.error.noRecipient')
    case 'badAddress':
      return t('mail.compose.error.badAddress')
    case 'noSubject':
      return t('mail.compose.error.noSubject')
    case 'longSubject':
      return t('mail.compose.error.longSubject')
    case 'subjectNotAscii':
      return t('mail.compose.error.subjectNotAscii')
    case 'noBody':
      return t('mail.compose.error.noBody')
    case 'bodyNotAscii':
      return t('mail.compose.error.bodyNotAscii')
    case 'outboxWrite':
      return t('mail.compose.error.outboxWrite')
    default:
      return t('mail.compose.error.other', { why })
  }
}

function outcomeText(outcome: NonNullable<WinlinkSession['outcome']>): string {
  switch (outcome) {
    case 'complete':
      return t('mail.session.outcome.complete')
    case 'stopped':
      return t('mail.session.outcome.stopped')
    case 'peerClosed':
      return t('mail.session.outcome.peerClosed')
    case 'io':
      return t('mail.session.outcome.io')
  }
}

/** The account callsign when the operator has typed one, which may not be the station's own. */
const CALLSIGN_KEY = 'nexus.mail.callsign'

const NOTHING_SCROLLS_THE_WINDOW = { block: 'nearest' } as const

const EMPTY_DRAFT = { to: '', cc: '', subject: '', body: '' }

/** A comma-separated box as the list the command takes. */
function addresses(text: string): string[] {
  return text
    .split(',')
    .map((a) => a.trim())
    .filter((a) => a !== '')
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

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

  useEffect(() => {
    void loadFolder(folder)
  }, [folder, loadFolder])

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
    <CockpitPaneFrame key="folders" title={t('mail.pane.folders')} paneId="folders">
      <div className="mail-tabs" role="tablist" aria-label={t('mail.folder.aria')}>
        {FOLDERS.map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={folder === f}
            className="settings-test-btn mail-tab"
            onClick={() => switchFolder(f)}
          >
            {folderLabel(f)}
          </button>
        ))}
        <button type="button" className="settings-test-btn" onClick={() => startCompose()}>
          {t('mail.compose.new')}
        </button>
      </div>
      <div className="mail-rows">
        {folder === 'unconfirmed' && <p className="mail-note">{t('mail.folder.unconfirmedHint')}</p>}
        {folder === 'declined' && <p className="mail-note">{t('mail.folder.declinedHint')}</p>}
        {listError && (
          <p className="mail-error" role="alert">
            {t('mail.folder.loadFailed', { why: listError })}
          </p>
        )}
        {!listError && rows.length === 0 && <p className="mail-note">{t('mail.folder.empty')}</p>}
        {rows.map((r) => (
          <button
            key={r.mid}
            type="button"
            className="mail-row"
            aria-current={selected === r.mid}
            data-unread={folder === 'inbox' && r.unread}
            onClick={() => void open(r.mid)}
          >
            <span className="mail-row-subject">
              {r.parsed ? r.subject || t('mail.row.noSubject') : t('mail.row.unreadable')}
            </span>
            <span className="mail-row-meta">
              {folder === 'inbox' ? r.from : r.to.join(', ')} · {r.date}
              {folder === 'inbox' && r.unread ? ` · ${t('mail.row.unread')}` : ''}
            </span>
          </button>
        ))}
      </div>
    </CockpitPaneFrame>
  )

  const composeForm = (
    <form
      className="mail-form mail-compose"
      onSubmit={(e) => {
        e.preventDefault()
        void queue()
      }}
    >
      <label>
        {t('mail.compose.to')}
        <input
          className="settings-input"
          value={draft.to}
          onChange={(e) => setDraft({ ...draft, to: e.target.value })}
        />
      </label>
      <label>
        {t('mail.compose.cc')}
        <input
          className="settings-input"
          value={draft.cc}
          onChange={(e) => setDraft({ ...draft, cc: e.target.value })}
        />
      </label>
      <p className="mail-note">{t('mail.compose.addressHint')}</p>
      <label>
        {t('mail.compose.subject')}
        <input
          className="settings-input"
          value={draft.subject}
          onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
        />
      </label>
      <label className="mail-compose-body">
        {t('mail.compose.body')}
        <textarea
          className="settings-input"
          value={draft.body}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
        />
      </label>
      {composeError && (
        <p className="mail-error" role="alert">
          {composeError}
        </p>
      )}
      <div className="mail-actions">
        <button type="submit" className="settings-test-btn">
          {t('mail.compose.queue')}
        </button>
        <button type="button" className="settings-linkbtn" onClick={() => setComposing(false)}>
          {t('mail.compose.discard')}
        </button>
        <span className="mail-note">
          {t('mail.compose.size', { bytes: new TextEncoder().encode(draft.body).length })}
        </span>
      </div>
    </form>
  )

  const reader = (
    <>
      {message && (
        <>
          <div className="mail-tabs">
            {folder === 'inbox' && (
              <button type="button" className="settings-test-btn" onClick={reply}>
                {t('mail.reader.reply')}
              </button>
            )}
            {folder === 'outbox' && (
              <button
                type="button"
                className="settings-test-btn"
                disabled={running || claiming}
                onClick={() => void takeBack()}
              >
                {t('mail.reader.cancel')}
              </button>
            )}
          </div>
          {/* A running session read the outbox when it started and sends what it read, so taking a
              message back now would not stop it going. The backend refuses it too. */}
          {folder === 'outbox' && (running || claiming) && (
            <p className="mail-note mail-session-state">{t('mail.reader.cancelWhileSession')}</p>
          )}
          <dl className="mail-headers">
            {message.headers.map(([name, value], i) => (
              <div key={`${name}-${i}`} className="mail-header-row">
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <pre className="mail-body">{message.body}</pre>
          {message.attachments.map((a, i) => (
            <p className="mail-note mail-session-state" key={`${i}-${a.name}`}>
              {t('mail.reader.attachment', { name: a.name, bytes: a.len })}
            </p>
          ))}
        </>
      )}
      {readerError && (
        <p className="mail-error mail-session-state" role="alert">
          {t('mail.reader.loadFailed', { why: readerError })}
        </p>
      )}
      {!message && !readerError && (
        <p className="mail-note mail-session-state">
          {queuedNote ? t('mail.compose.queued') : t('mail.reader.empty')}
        </p>
      )}
    </>
  )

  const messagePane = (
    <CockpitPaneFrame key="message" title={t('mail.pane.message')} paneId="message" weight={2} paneRef={messageFrame}>
      {composing ? composeForm : reader}
    </CockpitPaneFrame>
  )

  const accountPane = (
    <CockpitPaneFrame key="account" title={t('mail.pane.account')} paneId="account" fit="content">
      <form
        className="mail-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (password !== '') void savePassword()
        }}
      >
        <label>
          {t('mail.account.callsign')}
          <input
            className="settings-input mono"
            value={callsign}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => changeCallsign(e.target.value.toUpperCase())}
          />
        </label>
        <label>
          {t('mail.account.password')}
          <input
            className="settings-input"
            type="password"
            value={password}
            autoComplete="new-password"
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <p className="mail-note">
          {passwordStored
            ? t('mail.account.saved')
            : keyringLocked
              ? t('mail.account.keyringLocked')
              : t('mail.account.notSaved')}
        </p>
        {accountError && (
          <p className="mail-error" role="alert">
            {accountError}
          </p>
        )}
        <div className="mail-actions">
          <button type="submit" className="settings-test-btn" disabled={password === ''}>
            {t('mail.account.savePassword')}
          </button>
          {passwordStored && (
            <button type="button" className="settings-linkbtn danger" onClick={() => void removePassword()}>
              {t('mail.account.clearPassword')}
            </button>
          )}
        </div>
        <p className="mail-note">{t('mail.account.newAccount')}</p>
      </form>
    </CockpitPaneFrame>
  )

  const sessionPane = (
    <CockpitPaneFrame key="session" title={t('mail.pane.session')} paneId="session">
      <div className="mail-session">
      <div className="mail-form">
        <div className="mail-actions">
          {running ? (
            <button type="button" className="settings-test-btn" onClick={() => void winlinkDisconnect()}>
              {t('mail.session.disconnect')}
            </button>
          ) : (
            <button
              type="button"
              className="settings-test-btn"
              disabled={claiming || !(passwordStored || keyringLocked) || callsign.trim() === ''}
              onClick={() => void connect()}
            >
              {t('mail.session.connect')}
            </button>
          )}
        </div>
        <p className="mail-note" role="status">
          {sessionLine()}
        </p>
        {connectError && (
          <p className="mail-error" role="alert">
            {connectError}
          </p>
        )}
        {(session?.unconfirmed ?? 0) > 0 && session?.running === false && (
          <p className="mail-note mail-note-warn" role="status">
            {t('mail.session.unconfirmedNote')}
          </p>
        )}
        {session?.failed && (
          <p className="mail-error" role="alert">
            {session.failed}
          </p>
        )}
        {session && (session.loggedIn || session.outcome != null) && (
          <p className="mail-note">
            {t('mail.session.counts', {
              received: session.received.length,
              sent: session.sent,
              declined: session.declined,
            })}{' '}
            · {t('mail.session.bytes', { in: session.bytesIn, out: session.bytesOut })}
          </p>
        )}
      </div>
      <pre className="mail-log" ref={logPin.ref} aria-label={t('mail.session.log')} tabIndex={0}>
        {(session?.traces ?? []).join('\n')}
      </pre>
      </div>
    </CockpitPaneFrame>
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
