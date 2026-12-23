// The self-update prompt.
//
// Quiet on purpose. A new build is not urgent and never interrupts operating: this sits at the
// bottom of the window, clear of every transmit control, does not steal focus, and can be dismissed for
// the session. Contrast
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
// banner's: a taller or wider banner covers more of the cockpit under it.
//
// ⛔ IT NEVER LIES OVER A TRANSMIT CONTROL (`useClearOfTransmit`). Pinned to the corner it covered the
// RTTY, PSK, JTTY and SSTV docks' Stop at 1366×768 with its Install label too, and shorter words did not
// cure that: a click on Stop landed on the banner. It moves; no transmit control does.

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { SelfUpdate } from '../useSelfUpdate'
import { EN, t } from '../i18n'
import { dismissToast, pushToast } from '../toast'
import { scrollReach, toastRoom, type Box } from '../features/toastRoom'
import { TX_AVOID } from '../features/txSurfaces'
import { scrollersOf } from './Toasts'

function pct(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
}

/** Stand the banner in the lowest stretch of the window's right side that holds it whole and touches no transmit surface
 *  (`TX_AVOID`, the pop-ups' list: every stop control, the TX strips and the docks), as `--update-inset` on the banner
 *  (styles.css). Where nothing is in the way that is the corner itself. The rule and the reading are the pop-up column's
 *  (Toasts.tsx `useToastRoom`): in the banner's own CSS px, and with each surface counted everywhere its scrollers can
 *  bring it.
 *
 *  NO STRETCH TALL ENOUGH: the banner is not drawn (`data-no-room`) until there is one, on a larger window or another
 *  screen (Settings has room at every size). It never covers a stop control to be seen: an update can wait.
 *
 *  Placed again whenever the answer may have changed: the banner's own size (its words, the language), the size of any
 *  surface in the window, the window, a scroll, and any change in the app's tree (another screen, a dock that opens or
 *  folds), at most once a frame. A placing writes only what changed. */
function useClearOfTransmit(banner: RefObject<HTMLDivElement | null>, shown: boolean) {
  useLayoutEffect(() => {
    const el = banner.current
    if (!el || !shown) return
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => place()) : null
    const place = () => {
      const r = el.getBoundingClientRect()
      if (r.width <= 0 || r.height <= 0) return
      const zoom = el.offsetWidth > 0 ? r.width / el.offsetWidth : 1
      const avoid: Box[] = []
      for (const s of document.querySelectorAll(TX_AVOID)) {
        ro?.observe(s)
        const b = s.getBoundingClientRect()
        if (b.width > 0 && b.height > 0) avoid.push(scrollReach({ left: b.left, top: b.top, right: b.right, bottom: b.bottom }, scrollersOf(s)))
      }
      const gap = Math.max(0, window.innerWidth - r.right)
      const room = toastRoom('bottom-right', { w: window.innerWidth, h: window.innerHeight }, r.width, avoid, gap, r.height)
      const fits = room !== null && room.maxHeight >= r.height
      const inset = fits ? `${room.inset / zoom}px` : ''
      if (el.style.getPropertyValue('--update-inset') !== inset) el.style.setProperty('--update-inset', inset)
      if (el.hasAttribute('data-no-room') === fits) el.toggleAttribute('data-no-room', !fits)
    }
    let frame = 0
    const later = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        place()
      })
    }
    place()
    ro?.observe(el)
    const mo =
      typeof MutationObserver === 'function'
        ? new MutationObserver((records) => {
            if (records.some((m) => !el.contains(m.target))) later()
          })
        : null
    mo?.observe(el.closest('.app') ?? document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'style', 'class'],
    })
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      ro?.disconnect()
      mo?.disconnect()
      if (frame) window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [banner, shown])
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
  const shown = phase === 'ready' || phase === 'installing' || phase === 'error'
  const banner = useRef<HTMLDivElement>(null)
  useClearOfTransmit(banner, shown)
  if (!shown) return null

  return (
    <div ref={banner} className="update-banner" role="status" aria-live="polite">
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
