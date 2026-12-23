// Settings ▸ Logbook ▸ Automatic log copy (#700): on or off, the folder, how the last copy went, and
// Copy now. The copy is the station's own work (crates/tempo-app/src/logcopy.rs) and its choice is kept
// beside the log, not in the settings form, so nothing here waits for Save.
//
// A refusal is said in this section, never in a pop-up. The folder is picked in the system's own dialog on
// the shack's screen: a press through the Remote stream would open it where nobody sees it, so it is
// refused, and no call here carries a path.
import { useEffect, useRef, useState } from 'react'
import { getLogCopy, logCopyNow, pickLogCopyFolder, setLogCopy } from '../api'
import type { LogCopyRefusal, LogCopyView, LogCopyWhy } from '../types'
import { t } from '../i18n'
import { failureText } from '../toast'
import { displayLocalDateTime } from '../features/dateFormat'
import { drivesAnotherStation } from '../features/durableStore'
import { isStreamInput } from '../remote-native/stream-input'
import { useOwnLogbook } from '../features/ownLogbook'

/** How often the section looks again while it is on screen: copies are made in the background. */
const LOOK_EVERY_MS = 10_000

function inWords(r: { why: LogCopyWhy; detail: string }): string {
  switch (r.why) {
    case 'noFolder': return t('settings.logCopy.why.noFolder')
    case 'folderGone': return t('settings.logCopy.why.folderGone')
    case 'nexusFolder': return t('settings.logCopy.why.nexusFolder')
    case 'readOnly': return t('settings.logCopy.why.readOnly')
    case 'full': return t('settings.logCopy.why.full')
    case 'held': return t('settings.logCopy.why.held')
    case 'logUnread': return t('settings.logCopy.why.logUnread')
    case 'busy': return t('settings.logCopy.why.busy')
    case 'other': return t('settings.logCopy.why.other', { detail: r.detail })
  }
}

/** What a refused press says: the station's reason, or what the call itself failed with. */
function refusal(err: unknown): string {
  if (err && typeof err === 'object' && 'why' in err) return inWords(err as LogCopyRefusal)
  return failureText(t('settings.logCopy.legend'), err)
}

const at = (unix: number): string => displayLocalDateTime(new Date(unix * 1000))
/** A path's file name, whichever way the station's system writes paths. */
const nameOf = (path: string): string => path.split(/[\\/]/).pop() ?? path

export function LogCopySettings() {
  const ownLogbook = useOwnLogbook()
  const [view, setView] = useState<LogCopyView | null>(null)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  /** The station cannot read its own choice: no copy is being made, whatever was shown before. */
  const [unread, setUnread] = useState<string | null>(null)
  // The newest question asked: an older look that answers after a press never puts the old state back.
  const asked = useRef(0)

  useEffect(() => {
    let gone = false
    const look = () => {
      const mine = ++asked.current
      void getLogCopy().then(
        (v) => { if (!gone && mine === asked.current && v) { setView(v); setUnread(null) } },
        (err: unknown) => {
          if (gone || mine !== asked.current || !err || typeof err !== 'object' || !('why' in err)) return
          setUnread(t('settings.logCopy.unread', { why: inWords(err as LogCopyRefusal) }))
        },
      )
    }
    look()
    const timer = setInterval(look, LOOK_EVERY_MS)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [])

  const press = (act: () => Promise<LogCopyView | null>) => {
    setBusy(true)
    setRefused(null)
    void act()
      .then(
        (v) => { asked.current++; if (v) { setView(v); setUnread(null) } },
        (err: unknown) => setRefused(refusal(err)),
      )
      .finally(() => setBusy(false))
  }
  const pick = () => {
    // Read before anything awaits, while the stream's dispatch is still running.
    if (isStreamInput() || drivesAnotherStation()) {
      setRefused(t('remote.lan.atShackOnly'))
      return
    }
    press(pickLogCopyFolder)
  }

  const on = view?.on === true
  const { last, failed, kept, missing, held = 0, folder } = view ?? {}
  return (
    <>
      {ownLogbook !== null && (
        <p className="settings-note">{t('settings.logCopy.ownLogbook', { name: ownLogbook })}</p>
      )}
      <label className="settings-field">
        <span className="settings-label">{t('settings.logCopy.label')}</span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          className={`toggle${on ? ' on' : ''}`}
          disabled={busy || !view}
          // On with no folder yet asks for one: that is what turning it on needs.
          onClick={() => (!on && !folder ? pick() : press(() => setLogCopy(!on)))}
        >
          <span className="toggle-knob" />
        </button>
        <span className="settings-hint">{t('settings.logCopy.hint')}</span>
      </label>
      <div className="settings-field">
        <span className="settings-label">{t('settings.logCopy.folder')}</span>
        <span className="settings-hint mono log-copy-path">{folder ?? t('settings.logCopy.noFolder')}</span>
        <div className="rig-share-row">
          <button type="button" className="settings-linkbtn" disabled={busy || !view} onClick={pick}>
            {t('settings.logCopy.choose')}
          </button>
          <button type="button" className="settings-linkbtn" disabled={busy || !on} onClick={() => press(logCopyNow)}>
            {busy ? t('settings.logCopy.copying') : t('settings.logCopy.now')}
          </button>
        </div>
        <span className="settings-hint log-copy-path" role="status">
          {last
            ? t('settings.logCopy.last', { when: at(last.at), count: last.contacts.toLocaleString(), file: nameOf(last.path) })
            : t('settings.logCopy.never')}
        </span>
        {refused && <span className="settings-warn" role="alert">{refused}</span>}
        {unread && <span className="settings-warn" role="status">{unread}</span>}
        {on && last && held > 0 && (
          <span className="settings-warn" role="status">{t('settings.logCopy.held', { count: held })}</span>
        )}
        {on && failed && (
          <span className="settings-warn" role="status">
            {t('settings.logCopy.failed', { when: at(failed.at), why: inWords(failed) })}
          </span>
        )}
        {missing && (
          <span className="settings-hint log-copy-path" role="status">
            {t('settings.logCopy.missing', { when: at(missing.at), file: nameOf(missing.path) })}
          </span>
        )}
        {kept && (
          <span className="settings-hint log-copy-path" role="status">
            {t('settings.logCopy.kept', {
              when: at(kept.at),
              has: kept.has.toLocaleString(),
              had: kept.had.toLocaleString(),
              file: nameOf(kept.path),
            })}
          </span>
        )}
      </div>
    </>
  )
}
