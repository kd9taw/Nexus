// The self-update prompt.
//
// Quiet on purpose. A new build is not urgent and never interrupts operating: this sits at the
// bottom of the window, does not steal focus, and can be dismissed for the session. Contrast
// with PounceBanner, which is loud and top-of-screen because a rare DX spot IS urgent — the two
// exist at deliberately different volumes.
//
// The Install button never installs by surprise. It refuses while the radio is busy and says
// why, because installing restarts the app and a restart mid-QSO loses the contact.
//
// While this computer drives a station it offers no Install at all: the station takes only its
// own build, so installing here ends remote operation until the station runs the same version.
// It says that, with both versions, and its "Install anyway" waits for the warning's checkbox.
//
// Where Nexus updates itself this is the ONLY update prompt (2026-09-29): the old "update
// available" notice with its Download button speaks only where the self-updater cannot.

//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). The version string and
// the download percentage are invariant technical values — they are interpolated, never
// formatted. `blockReason` and `error` arrive already-worded from the update hook, and are shown as
// they come. One reason is shown in the operator's language: Nexus does not know yet that the radio
// stopped transmitting (the backend's UPDATE_UNKEY_OWED), known by its English. It is too long for
// the button, so the button asks it in a few words, no longer than its Install label, and the
// sentence is a sticky notice, which keeps off every stop control (Toasts.tsx). ⛔ Not a line of this
// banner's: a taller or wider banner covers more of what is under it, while the radio may still be on
// the air. Nothing here keeps the banner off a stop control: at 1366×768 it covers the RTTY, PSK, JTTY
// and SSTV docks' Stop with its Install label too, and shorter words do not cure that. Stop TX in the
// TX strip stays clear.

import { useEffect, useState } from 'react'
import type { SelfUpdate } from '../useSelfUpdate'
import { EN, t } from '../i18n'
import { dismissToast, pushToast } from '../toast'

function pct(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
}

export function UpdateBanner({ update }: { update: SelfUpdate }) {
  const { phase, version, blockReason, progress, error, install, installAnyway, held, dismiss, downloadInstead } = update
  const [confirmed, setConfirmed] = useState(false)
  const unkeyOwed = blockReason === EN['update.unkeyOwed']
  const why = unkeyOwed ? t('update.unkeyOwed') : blockReason
  const whyLabel = unkeyOwed ? t('update.mayBeOnAir') : blockReason
  const notice = phase === 'ready' && unkeyOwed ? why : null
  useEffect(() => {
    if (!notice) return
    const id = pushToast(notice, 'info', 0)
    return () => dismissToast(id)
  }, [notice])
  // 'available'/'downloading' stay silent: nothing is asked of the operator until it is ready to
  // go, and a progress bar for something they did not request is just noise.
  if (phase !== 'ready' && phase !== 'installing' && phase !== 'error') return null

  return (
    <div className="update-banner" role="status" aria-live="polite">
      {phase === 'error' ? (
        <>
          <span className="update-what">{t('update.failed')}</span>
          <span className="update-detail" title={error ?? ''}>
            {error ? error.slice(0, 120) : t('update.unknownError')}
          </span>
          {/* Where Nexus updates itself this banner is the only update prompt, so a failed
              install must not end here: the way out is the download page, as the old notice's
              Download button was. It wears the banner's primary style: it is the next step. */}
          <button
            type="button"
            className="update-install"
            onClick={downloadInstead}
            title={t('update.downloadInstead.title')}
          >
            {t('update.download')}
          </button>
          <button
            type="button"
            className="update-close"
            onClick={dismiss}
            aria-label={t('common.dismiss')}
          >
            ✕
          </button>
        </>
      ) : phase === 'installing' ? (
        <span className="update-what">{t('update.installing', { version: version ?? '' })}</span>
      ) : held ? (
        <>
          <span className="update-what">
            {held.stationBuild != null
              ? t('update.held', { version: version ?? '', station: held.stationBuild })
              : t('update.held.unknown', { version: version ?? '' })}
          </span>
          <label className="update-confirm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            {t('update.held.confirm')}
          </label>
          <button
            type="button"
            className="update-install"
            onClick={installAnyway}
            disabled={!confirmed || !!blockReason}
            title={why ?? t('update.held.anyway.title')}
          >
            {whyLabel ?? t('update.held.anyway.label')}
          </button>
          <button
            type="button"
            className="update-close"
            onClick={dismiss}
            aria-label={t('update.notNow.label')}
            title={t('update.notNow.title')}
          >
            ✕
          </button>
        </>
      ) : (
        <>
          {/* Two whole sentences, not one plus an appended fragment: a language may want the
              download percentage somewhere else entirely. */}
          <span className="update-what">
            {progress && progress.total > 0
              ? t('update.readyDownloaded', {
                  version: version ?? '',
                  percent: pct(progress.done, progress.total),
                })
              : t('update.ready', { version: version ?? '' })}
          </span>
          <button
            type="button"
            className="update-install"
            onClick={install}
            disabled={!!blockReason}
            title={why ?? t('update.install.title')}
          >
            {whyLabel ?? t('update.install.label')}
          </button>
          <button
            type="button"
            className="update-close"
            onClick={dismiss}
            aria-label={t('update.notNow.label')}
            title={t('update.notNow.title')}
          >
            ✕
          </button>
        </>
      )}
    </div>
  )
}
