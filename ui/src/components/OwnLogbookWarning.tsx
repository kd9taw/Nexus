// The strip a window on its profile's own logbook shows while the contacts other programs send to the station's port are
// logged nowhere (#738): it never takes them, and no window that does is open. Which port, if any, is the station's
// answer (`unlogged_port`, src-tauri own_logbook.rs), asked every few seconds because the windows of the station come
// and go; so it comes and goes by itself. Its one button hides it until Nexus is started again, whatever the windows of
// the station do meanwhile. In every other window it is asked nothing and draws nothing.
//
// An in-flow strip, a child of `.app` like the client banner: it takes its own height from the shell below and covers
// nothing, so no control of any cockpit, Stop included, is ever under it.
import { useEffect, useState } from 'react'
import { getOwnLogbook } from '../api'
import { useOwnLogbook } from '../features/ownLogbook'
import { t } from '../i18n'

/** How often it asks. */
export const UNLOGGED_EVERY_MS = 5_000

/** The operator hid it: for this run of Nexus, and written nowhere. */
let hiddenNow = false

export function OwnLogbookWarning() {
  const own = useOwnLogbook() !== null
  const [port, setPort] = useState<number | null>(null)
  const [hidden, setHidden] = useState(hiddenNow)
  useEffect(() => {
    if (!own || hidden) return
    let gone = false
    const ask = () => {
      // No answer leaves what it says; the next one is a few seconds away.
      getOwnLogbook().then((now) => { if (!gone) setPort(now?.unloggedPort ?? null) }, () => {})
    }
    ask()
    const every = window.setInterval(ask, UNLOGGED_EVERY_MS)
    return () => {
      gone = true
      window.clearInterval(every)
    }
  }, [own, hidden])
  if (port === null || hidden) return null
  const hide = () => {
    hiddenNow = true
    setHidden(true)
  }
  return (
    <div className="own-log-warning">
      <span role="status">{t('ownLogbook.unlogged', { port })}</span>
      <button type="button" onClick={hide}>{t('ownLogbook.unlogged.hide')}</button>
    </div>
  )
}
