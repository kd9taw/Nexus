// Settings ▸ App ▸ Shared station log: the part this computer plays in a shared station log, and
// the presses that change it.
//
// - Its own log (the default): Share this log with my other computers makes it the station log's
//   Home. Who logs to it is decided in Remote over this network, which pairs each computer for
//   logging; nothing changes until one is paired.
// - Home: it holds the station log and makes every upload. Stop sharing leaves the log as it is.
// - A Client: it logs to another computer's log. What waits to be sent, the changes the station log
//   did not take (a static list in a dialog: each contact, and why), and Stop logging, which is
//   refused while changes wait unless the operator chooses to keep them only here.
//
// Every press asks first (`confirmDialog`) and calls exactly one command. Nothing here touches the
// radio. Logging to another computer's log is not offered yet: it needs the network lane, which
// comes with a later release, and a press that joined without it would empty this computer's copy
// with nowhere to fill it from.
import { useCallback, useEffect, useState } from 'react'
import {
  shareStationLog,
  sharedLogNotTaken,
  sharedLogOverview,
  stopLoggingToHome,
  stopSharingStationLog,
} from '../api'
import { confirmDialog } from '../confirm'
import { fmtUtc } from '../features/logQuery'
import { t } from '../i18n'
import { withErrorToast } from '../toast'
import type { SharedLogNotTaken, SharedLogOverview } from '../types'
import { Dialog } from './ui/Dialog'

/** Home's reason, in words. */
function whyText(why: SharedLogNotTaken['why']): string {
  switch (why) {
    case 'changed':
      return t('settings.sharedLog.notTaken.changed')
    case 'gone':
      return t('settings.sharedLog.notTaken.gone')
    case 'notAllowed':
      return t('settings.sharedLog.notTaken.notAllowed')
    case 'unreadable':
      return t('settings.sharedLog.notTaken.unreadable')
  }
}

export function SharedLogSettings() {
  const [overview, setOverview] = useState<SharedLogOverview | null>(null)
  const [notTaken, setNotTaken] = useState<SharedLogNotTaken[] | null>(null)

  const reload = useCallback(async () => {
    const seen = await withErrorToast(() => sharedLogOverview(), t('settings.sharedLog.error'))
    if (seen) setOverview(seen)
  }, [])
  useEffect(() => {
    void reload()
  }, [reload])

  const share = async () => {
    const yes = await confirmDialog({
      title: t('settings.sharedLog.share.confirm.title'),
      body: t('settings.sharedLog.share.confirm.body'),
      confirmLabel: t('settings.sharedLog.share.confirm.yes'),
    })
    if (!yes) return
    await withErrorToast(() => shareStationLog(), t('settings.sharedLog.error'))
    await reload()
  }

  const stopSharing = async () => {
    const yes = await confirmDialog({
      title: t('settings.sharedLog.stop.confirm.title'),
      body: t('settings.sharedLog.stop.confirm.body'),
      confirmLabel: t('settings.sharedLog.stop.confirm.yes'),
    })
    if (!yes) return
    await withErrorToast(() => stopSharingStationLog(), t('settings.sharedLog.error'))
    await reload()
  }

  const leave = async () => {
    const waiting = await withErrorToast(() => stopLoggingToHome(false), t('settings.sharedLog.error'))
    if (waiting) {
      const yes = await confirmDialog({
        title: t('settings.sharedLog.leave.waiting.title', { count: waiting }),
        body: t('settings.sharedLog.leave.waiting.body'),
        confirmLabel: t('settings.sharedLog.leave.keepHere'),
        danger: true,
      })
      if (!yes) return
      await withErrorToast(() => stopLoggingToHome(true), t('settings.sharedLog.error'))
    }
    await reload()
  }

  const openNotTaken = async () => {
    const list = await withErrorToast(() => sharedLogNotTaken(), t('settings.sharedLog.error'))
    if (list) setNotTaken(list)
  }

  if (!overview) return null
  if (overview.unavailable) {
    return (
      <p className="settings-warn" role="status">
        {t('settings.sharedLog.unavailable')}
      </p>
    )
  }
  return (
    <>
      {overview.role === 'own' && (
        <div className="settings-field">
          <p className="settings-note">{t('settings.sharedLog.own')}</p>
          <div className="rig-share-row">
            <button type="button" className="settings-linkbtn" onClick={() => void share()}>
              {t('settings.sharedLog.share')}
            </button>
          </div>
          <span className="settings-hint">{t('settings.sharedLog.clientLater')}</span>
        </div>
      )}
      {overview.role === 'home' && (
        <div className="settings-field">
          <p className="settings-note" role="status">
            {t('settings.sharedLog.home')}
          </p>
          <span className="settings-hint">{t('settings.sharedLog.homeHint')}</span>
          <div className="rig-share-row">
            <button type="button" className="settings-linkbtn" onClick={() => void stopSharing()}>
              {t('settings.sharedLog.stop')}
            </button>
          </div>
        </div>
      )}
      {overview.role === 'client' && (
        <div className="settings-field">
          <p className="settings-note" role="status">
            {t('settings.sharedLog.client')}
          </p>
          {overview.waiting > 0 && (
            <span className="settings-hint">{t('settings.sharedLog.waiting', { count: overview.waiting })}</span>
          )}
          <div className="rig-share-row">
            {overview.refused > 0 && (
              <button type="button" className="settings-linkbtn" onClick={() => void openNotTaken()}>
                {t('settings.sharedLog.notTaken', { count: overview.refused })}
              </button>
            )}
            <button type="button" className="settings-linkbtn" onClick={() => void leave()}>
              {t('settings.sharedLog.leave')}
            </button>
          </div>
        </div>
      )}
      {notTaken && (
        <Dialog
          open
          onOpenChange={(open) => !open && setNotTaken(null)}
          title={t('settings.sharedLog.notTaken.title')}
        >
          <ul className="shared-log-not-taken">
            {notTaken.map((item) => (
              <li key={item.n}>
                <span className="mono">
                  {item.call
                    ? `${item.call} · ${item.band} · ${fmtUtc(item.whenUnix)}`
                    : t('settings.sharedLog.notTaken.none')}
                </span>
                {' — '}
                <span>{whyText(item.why)}</span>
              </li>
            ))}
          </ul>
          <div className="confirm-actions">
            <button type="button" onClick={() => setNotTaken(null)}>
              {t('settings.sharedLog.notTaken.close')}
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}
