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
// - Logging to another computer's log (from its own log): the station's address and the code its
//   shack shows for logging; the pairing is Remote's, for the log role alone, and the join keeps this
//   computer's log aside and merges it in once. A refusal is said by name, with the press to make.
//
// Every press asks first (`confirmDialog`) and calls exactly one command. Nothing here touches the
// radio.
import { useCallback, useEffect, useState } from 'react'
import {
  logToStation,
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

/** An address as an operator reads one at the station: data, never translated. */
const EXAMPLE_ADDRESS = '192.168.1.20'

/** A join's refusal, in words, with the press to make where there is one. */
function joinRefusal(code: unknown): string {
  switch (code) {
    case 'badAddress':
      return t('settings.sharedLog.join.error.badAddress', { example: EXAMPLE_ADDRESS })
    case 'badCode':
      return t('settings.sharedLog.join.error.badCode')
    case 'codeForOperating':
      return t('settings.sharedLog.join.error.codeForOperating')
    case 'wrongCode':
      return t('settings.sharedLog.join.error.wrongCode')
    case 'pairingClosed':
      return t('settings.sharedLog.join.error.pairingClosed')
    case 'unreachable':
      return t('settings.sharedLog.join.error.unreachable')
    default:
      return t('settings.sharedLog.join.error.other')
  }
}

/** How a Client's lane stands, in words. */
function laneLines(o: SharedLogOverview): string[] {
  if (!o.lane) return []
  if (o.refusedBy === 'notLogging') return [t('settings.sharedLog.state.notLogging')]
  if (o.refusedBy === 'version') return [t('settings.sharedLog.state.version')]
  if (o.refusedBy === 'notHome') return [t('settings.sharedLog.state.notHome')]
  const lines: string[] = []
  if (o.copying) {
    lines.push(t('settings.sharedLog.state.copying', { done: String(o.copying[0]), of: String(o.copying[1]) }))
  } else if (o.connected) {
    lines.push(t('settings.sharedLog.state.connected'))
  } else {
    lines.push(t('settings.sharedLog.state.away'))
    if (o.fedUnix) lines.push(t('settings.sharedLog.state.asOf', { time: fmtUtc(o.fedUnix) }))
  }
  if (o.sentBack) lines.push(t('settings.sharedLog.state.sentBack', { count: o.sentBack }))
  return lines
}

export function SharedLogSettings() {
  const [overview, setOverview] = useState<SharedLogOverview | null>(null)
  const [notTaken, setNotTaken] = useState<SharedLogNotTaken[] | null>(null)
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [joinError, setJoinError] = useState<string | null>(null)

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

  const join = async () => {
    const yes = await confirmDialog({
      title: t('settings.sharedLog.join.confirm.title'),
      body: t('settings.sharedLog.join.confirm.body'),
      confirmLabel: t('settings.sharedLog.join.confirm.yes'),
    })
    if (!yes) return
    setJoinError(null)
    try {
      await logToStation(address, code)
      setCode('')
    } catch (refusal) {
      setJoinError(joinRefusal(refusal))
      return
    }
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
          <div className="settings-field">
            <span className="settings-label">{t('settings.sharedLog.join.address')}</span>
            <input
              className="settings-input"
              aria-label={t('settings.sharedLog.join.address')}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            <span className="settings-hint">{t('settings.sharedLog.join.addressHint', { example: EXAMPLE_ADDRESS })}</span>
          </div>
          <div className="settings-field">
            <span className="settings-label">{t('settings.sharedLog.join.code')}</span>
            <input
              className="settings-input mono"
              aria-label={t('settings.sharedLog.join.code')}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            <span className="settings-hint">{t('settings.sharedLog.join.codeHint')}</span>
          </div>
          <div className="rig-share-row">
            <button
              type="button"
              className="settings-linkbtn"
              disabled={!address.trim() || !code.trim()}
              onClick={() => void join()}
            >
              {t('settings.sharedLog.join')}
            </button>
          </div>
          {joinError && (
            <span className="settings-warn" role="alert">
              {joinError}
            </span>
          )}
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
          {laneLines(overview).map((line) => (
            <span key={line} className="settings-hint">
              {line}
            </span>
          ))}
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
