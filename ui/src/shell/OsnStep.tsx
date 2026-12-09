// THE OPEN SPOTTING NETWORK STEP'S PAGE — what the network is, what it gives the operator, what taking
// part sends, and the one box that says yes or no to both settings (osnRule.ts has the rule; Welcome.tsx
// draws the page in its dialog's body and the box in its foot, beside Continue, so the box is in view
// wherever the page is scrolled).
//
// ⛔ WHAT TAKING PART SENDS IS SHOWN BEFORE ANYTHING IS SENT: the seven points the network's guide for
// every program requires (`OsnConsentPoints`, drawn here and in Settings ▸ App ▸ Open Spotting Network,
// the two screens that turn the network on). None may be left out: what a record carries (and, as its
// own line under it, what each test of the score publishes without the callsign, and under that, that
// the number in its place may be traced back to the operator), what goes
// once a minute, that the server sees the internet address, what is not sent, how to stop, the link to
// the full account, and how to have records removed.
//
// The box is UNTICKED as the page opens: taking part is opt-in (an operator ruling of 2026-12-06), and
// ticking it is one click on the box or its words. Nothing here writes anything: the dialog's Continue
// answers, and only a Continue with the box ticked is a yes; left unticked, nothing is sent.
import { useCallback, useEffect, useRef } from 'react'
import { t } from '../i18n'

/** The network's own account of what is sent and kept, and how to have it removed: the one page the
 *  consent points link to. Opened in the system browser (the app-wide `_blank` interceptor,
 *  externalLinks.ts) or, on the Remote page, in a new tab. */
export const OSN_YOUR_DATA_URL = 'https://openspotting.org/your-data'
/** That address as the link shows it: a technical token, the same in every language. */
export const OSN_YOUR_DATA_SHOWN = 'openspotting.org/your-data'

/** The seven points the operator is shown before anything is sent, on either screen that turns the
 *  network on. `on` says where the switches are, in that screen's own words (point 5). */
export function OsnConsentPoints({ on }: { on: 'step' | 'settings' }) {
  return (
    <div className="osn-consent">
      <p className="osn-consent-h">
        <strong>{t('osn.consent.heading')}</strong>
      </p>
      <ul>
        <li>{t('osn.consent.records')}</li>
        <li>{t('osn.consent.published')}</li>
        <li>{t('osn.consent.linkable')}</li>
        <li>{t('osn.consent.scores')}</li>
        <li>{t('osn.consent.address')}</li>
        <li>{t('osn.consent.notSent')}</li>
        <li>{on === 'step' ? t('osn.consent.stop.step') : t('osn.consent.stop.settings')}</li>
        <li>
          {t('osn.consent.full')}{' '}
          <a href={OSN_YOUR_DATA_URL} target="_blank" rel="noreferrer">
            {OSN_YOUR_DATA_SHOWN}
          </a>
        </li>
        <li>{t('osn.consent.removal')}</li>
      </ul>
    </div>
  )
}

/** The page: what it is, what it gives, what taking part sends. */
export function OsnStepPage({ titled }: { /** Draw the page's own heading: inside the welcome, where the dialog's title is the welcome's. */ titled: boolean }) {
  return (
    <section aria-labelledby={titled ? 'shell-osn-title' : undefined} className="shell-osn">
      {titled && (
        <h3 className="shell-welcome-h" id="shell-osn-title">
          {t('osn.step.title')}
        </h3>
      )}
      {/* On its own, the dialog's description says this. */}
      {titled && <p>{t('osn.step.what')}</p>}
      <p>{t('osn.step.scores')}</p>
      <OsnConsentPoints on="step" />
    </section>
  )
}

/** The step's one box, with its words: drawn in the dialog's foot, beside Continue. */
export function OsnJoinBox({ join, onJoin }: { join: boolean; onJoin: (join: boolean) => void }) {
  // The keyboard starts on the box, not on Continue: Enter pressed without reading turns nothing on.
  // Taken as the box is drawn, and again after the tasks already queued and a frame: a dialog that
  // closed just before this one opened (the first run's walk-through) hands the keyboard back to where
  // it was opened from in a task of its own, queued before this page was drawn, and its hand-back may
  // leave the keyboard on the page itself, which no focus trap takes back.
  const box = useRef<HTMLInputElement | null>(null)
  const first = useCallback((el: HTMLInputElement | null) => {
    box.current = el
    el?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    let frame = 0
    const task = setTimeout(() => {
      frame = requestAnimationFrame(() => box.current?.focus({ preventScroll: true }))
    }, 0)
    return () => {
      clearTimeout(task)
      cancelAnimationFrame(frame)
    }
  }, [])
  return (
    <label className="shell-osn-join">
      <input ref={first} type="checkbox" checked={join} onChange={(e) => onJoin(e.target.checked)} />
      <strong>{t('osn.step.join')}</strong>
    </label>
  )
}
