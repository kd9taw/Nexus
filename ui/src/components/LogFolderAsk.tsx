// ---------------------------------------------------------------------------
// THE QUESTION AT THE START: the folder the log is kept in is gone, or the log in it.
//
// The whole window, and the only thing Nexus runs: the station (src-tauri/src/log_folder.rs) opens no
// log, no radio and no feed until this is answered, so nothing here can transmit, and there is no
// transmission for a Stop to stop. Every answer that opens a log starts Nexus again.
//
// "Try again" only looks again. A log that is another one, not complete or not known to be complete is
// opened by "Open this log" alone, and the title says which it is.
//
// "Start a new log" takes a second press, on a page that names the folder: an empty log in the
// place of a lifetime's is what this screen is here to prevent.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import {
  logFolderOpenThere,
  logFolderPick,
  logFolderQuestion,
  logFolderStartNew,
  logFolderTryAgain,
  logFolderUse,
  type LogFolderChose,
  type LogFolderQuestion,
} from '../api'

/** Asked once more before a new, empty log is started in `folder`: `where` it would be started, and
 *  whether the operator picked the folder for the log it was to have. */
interface NewLog {
  folder: string
  where: 'picked' | 'offered'
  lacked: boolean
}

export function LogFolderAsk() {
  const [q, setQ] = useState<LogFolderQuestion | null>(null)
  const [asking, setAsking] = useState<NewLog | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [starting, setStarting] = useState(false)
  const first = useRef<HTMLButtonElement>(null)

  // Read again while it is open: the count of contacts kept meanwhile moves.
  useEffect(() => {
    let live = true
    const read = () =>
      logFolderQuestion()
        .then((now) => live && setQ(now))
        .catch(() => {})
    void read()
    const every = setInterval(read, 2000)
    return () => {
      live = false
      clearInterval(every)
    }
  }, [])
  const known = q !== null
  useEffect(() => first.current?.focus({ preventScroll: true }), [known, asking])

  const act = useCallback(async (f: () => Promise<void>) => {
    setBusy(true)
    setSaid(null)
    try {
      await f()
    } catch (e) {
      setSaid(t('logFolder.failed', { reason: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(false)
    }
  }, [])

  const chose = (answer: LogFolderChose) => {
    if (answer.did === 'taken') setStarting(true)
    else if (answer.did === 'noLog') setAsking({ folder: answer.folder, where: 'picked', lacked: true })
    else {
      setAsking(null)
      setSaid(t('logFolder.hasLog', { folder: answer.folder }))
    }
  }

  if (!q) return null
  if (starting) {
    return (
      <main className="log-folder-ask">
        <p role="status">{t('logFolder.starting')}</p>
      </main>
    )
  }

  const says = {
    missing: () => t('logFolder.missing'),
    noLog: () => t('logFolder.noLog'),
    emptied: () => t('logFolder.emptied'),
    another: () => t('logFolder.another'),
    notWhole: () => t('logFolder.notWhole'),
    notSure: () => t('logFolder.notSure'),
    unreadable: () => t('logFolder.unreadable', { reason: q.detail ?? '' }),
    lost: () => t('logFolder.lost'),
  }[q.why]()

  // With a log in the folder, whether the drive is connected is not the question.
  const notAllThere = q.why === 'notWhole' || q.why === 'notSure'
  const aLogIsThere = q.why === 'another' || notAllThere
  const title =
    q.why === 'another'
      ? t('logFolder.title.another')
      : q.why === 'notWhole'
        ? t('logFolder.title.notWhole')
        : q.why === 'notSure'
          ? t('logFolder.title.notSure')
          : t('logFolder.title')

  const tryAgain = () =>
    act(async () => {
      const still = await logFolderTryAgain()
      if (!still) return setStarting(true)
      setQ(still)
      setSaid(still.why === 'notWhole' || still.why === 'notSure' ? t('logFolder.stillNotSure') : t('logFolder.stillGone'))
    })
  const choose = () =>
    act(async () => {
      const folder = await logFolderPick()
      if (folder) chose(await logFolderUse(folder, false))
    })
  const openThere = () =>
    act(async () => {
      await logFolderOpenThere()
      setStarting(true)
    })
  const startNew = () =>
    act(async () => {
      if (q.newLogIn) return setAsking({ folder: q.newLogIn, where: 'offered', lacked: false })
      const folder = await logFolderPick()
      if (folder) setAsking({ folder, where: 'picked', lacked: false })
    })
  const startThere = (at: NewLog) =>
    act(async () => chose(at.where === 'offered' ? await logFolderStartNew() : await logFolderUse(at.folder, true)))

  return (
    <main className="log-folder-ask">
      <div className="log-folder-ask-body">
        <h1>{title}</h1>
        {asking ? (
          <>
            <p>{asking.lacked ? t('logFolder.noLogThere') : t('logFolder.askNew')}</p>
            <p className="log-folder-path">{asking.folder}</p>
            {asking.lacked && <p>{t('logFolder.askNew')}</p>}
            <p>{t('logFolder.startNew.note', { folder: asking.folder })}</p>
            <div className="log-folder-pair">
              <button ref={first} type="button" disabled={busy} onClick={() => setAsking(null)}>
                {t('logFolder.back')}
              </button>
              <button type="button" disabled={busy} onClick={() => startThere(asking)}>
                {t('logFolder.startThere')}
              </button>
            </div>
          </>
        ) : (
          <>
            <p>{says}</p>
            {q.folder && <p className="log-folder-path">{q.folder}</p>}
            <p>{aLogIsThere ? t('logFolder.hint.logThere') : t('logFolder.hint')}</p>
            {q.watching && <p>{t('logFolder.watching')}</p>}
            {q.logInStandard && <p>{t('logFolder.inStandard', { folder: q.logInStandard })}</p>}
            {q.locked && <p>{q.locked === 'env' ? t('logFolder.byVariable') : t('logFolder.inMainWindow')}</p>}
            <div className="log-folder-answers">
              <button ref={first} type="button" className="primary" disabled={busy} onClick={tryAgain} aria-describedby="log-folder-try">
                {t('logFolder.tryAgain')}
              </button>
              <span id="log-folder-try">
                {aLogIsThere ? t('logFolder.tryAgain.notWhole') : t('logFolder.tryAgain.note')}
              </span>
              {/* Another log is the main window's to choose; the station's own, whole or not, is any window's to open. */}
              {(notAllThere || (q.why === 'another' && q.locked !== 'profile')) && (
                <>
                  <button type="button" disabled={busy} onClick={openThere} aria-describedby="log-folder-there">
                    {t('logFolder.openThere')}
                  </button>
                  <span id="log-folder-there">{t('logFolder.openThere.note')}</span>
                </>
              )}
              {q.locked === null && (
                <>
                  <button type="button" disabled={busy} onClick={choose} aria-describedby="log-folder-choose">
                    {t('logFolder.choose')}
                  </button>
                  <span id="log-folder-choose">{t('logFolder.choose.note')}</span>
                </>
              )}
              {(q.locked === null || (q.locked === 'env' && q.newLogIn)) && (
                <>
                  <button type="button" disabled={busy} onClick={startNew} aria-describedby="log-folder-new">
                    {t('logFolder.startNew')}
                  </button>
                  <span id="log-folder-new">
                    {q.newLogIn ? t('logFolder.startNew.note', { folder: q.newLogIn }) : t('logFolder.startNew.notePick')}
                  </span>
                </>
              )}
            </div>
          </>
        )}
        {said && <p role="alert">{said}</p>}
        {q.kept > 0 && <p role="status">{t('logFolder.kept', { count: q.kept })}</p>}
      </div>
    </main>
  )
}
