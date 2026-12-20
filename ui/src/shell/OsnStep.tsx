// THE OPEN SPOTTING NETWORK STEP'S PAGE — what the network is, what it gives the operator, what taking
// part sends, and the one box that says yes or no to both settings (osnRule.ts has the rule; Welcome.tsx
// draws the page in its dialog's body and the box in its foot, beside Continue, so the box is in view
// wherever the page is scrolled).
//
// ⛔ WHAT TAKING PART SENDS IS SHOWN BEFORE ANYTHING IS SENT: the points the network's guide for
// every program requires, and what the band figures ask (`OsnConsentPoints`, drawn here and in Settings ▸ App ▸ Open Spotting Network,
// the two screens that turn the network on). None may be left out: what a record carries (and, as its
// own line under it, what each test of the score publishes without the callsign, and under that, that
// the number in its place may be traced back to the operator), what goes
// once a minute, that the server sees the internet address, what is not sent, how to stop, the link to
// the full account, and how to have records removed.
//
// The box is UNTICKED as the page opens: taking part is opt-in (an operator ruling of 2026-12-06), and
// ticking it is one click on the box or its words. Nothing here writes anything: the dialog's Continue
// answers, and only a Continue with the box ticked is a yes; left unticked, nothing is sent.
//
// ABOVE THOSE POINTS, WHY (1.27's invitation, `OsnValue`): what the operator gets, where it shows in Nexus,
// that it is new, and how each station that shares makes it better, with one honest line that the scores
// are early. It never contradicts the points under it and never claims more than they do.
//
// THE BAND FIGURES PAGE (`OsnFiguresPage`) is the same kind of page for an operator already taking part:
// what asking for the figures sends, every sentence of it approved, then the same box with its own words.
//
// WHAT THE RADIO DECODES ("Share what my radio decodes") is one of the consent points, so the step's yes and
// a switch turned on in Settings from both off include it; THE DECODES PAGE (`OsnHeardPage`) asks it alone
// of an operator already sharing how their calls end, with the full account linked as on the step.
import { useCallback, useEffect, useRef } from 'react'
import { t } from '../i18n'
import { OSN_INVITE_BOXES, type OsnInviteBoxId } from './osnRule'

/** The network's own account of what is sent and kept, and how to have it removed: the one page the
 *  consent points link to. Opened in the system browser (the app-wide `_blank` interceptor,
 *  externalLinks.ts) or, on the Remote page, in a new tab. */
export const OSN_YOUR_DATA_URL = 'https://openspotting.org/your-data'
/** That address as the link shows it: a technical token, the same in every language. */
export const OSN_YOUR_DATA_SHOWN = 'openspotting.org/your-data'

/** The points the operator is shown before anything is sent, on either screen that turns the
 *  network on. `on` says where the switches are, in that screen's own words. */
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
        <li>
          {t('osn.consent.figures')} {t('osn.consent.notices')}
        </li>
        <li>{t('osn.consent.heard')}</li>
        <li>{t('osn.consent.address')}</li>
        <li>{t('osn.consent.notSent')}</li>
        <li>
          {on === 'step' ? t('osn.consent.stop.step') : t('osn.consent.stop.settings.figures')}{' '}
          {on === 'step' ? t('osn.consent.stop.heard.step') : t('osn.consent.stop.heard.settings')}
        </li>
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

/** Why take part: what you get, where it shows, that it is new, and how sharing makes it better. */
function OsnValue() {
  return (
    <div className="shell-osn-value">
      <h4 className="shell-osn-h">{t('osn.invite.value.h')}</h4>
      <p>{t('osn.invite.value')}</p>
      <h4 className="shell-osn-h">{t('osn.invite.where.h')}</h4>
      <p>{t('osn.invite.where')}</p>
      <h4 className="shell-osn-h">{t('osn.invite.new.h')}</h4>
      <p>{t('osn.invite.new')}</p>
      <h4 className="shell-osn-h">{t('osn.invite.better.h')}</h4>
      <p>{t('osn.invite.better')}</p>
      <p className="shell-osn-early">{t('osn.invite.early')}</p>
    </div>
  )
}

/** The page: what it is, why take part, what taking part sends. */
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
      <OsnValue />
      <OsnConsentPoints on="step" />
    </section>
  )
}

/** The band figures page: what asking for them sends (the dialog's title and description say what they are). */
export function OsnFiguresPage() {
  return (
    <section className="shell-osn">
      <div className="osn-consent">
        <p className="osn-consent-h">
          <strong>{t('osn.step.figures.heading')}</strong>
        </p>
        <ul>
          <li>{t('osn.step.figures.sends')}</li>
          <li>
            {t('osn.step.figures.when')} {t('osn.consent.notices')}
          </li>
          <li>{t('osn.step.figures.kept')}</li>
          <li>{t('osn.step.figures.logbook')}</li>
          <li>{t('osn.step.figures.contest')}</li>
        </ul>
      </div>
      <p>{t('osn.step.figures.rest')}</p>
    </section>
  )
}

/** The decodes page: what sharing them sends (the dialog's title and description say what it is). */
export function OsnHeardPage() {
  return (
    <section className="shell-osn">
      <div className="osn-consent">
        <p className="osn-consent-h">
          <strong>{t('osn.step.heard.heading')}</strong>
        </p>
        <ul>
          <li>{t('osn.step.heard.sends')}</li>
          <li>{t('osn.step.heard.periods')}</li>
          <li>{t('osn.step.heard.kept')}</li>
          <li>{t('osn.step.heard.only')}</li>
          <li>{t('osn.step.heard.contest')}</li>
          <li>
            {t('osn.consent.full')}{' '}
            <a href={OSN_YOUR_DATA_URL} target="_blank" rel="noreferrer">
              {OSN_YOUR_DATA_SHOWN}
            </a>
          </li>
          <li>{t('osn.consent.removal')}</li>
        </ul>
      </div>
      <p>{t('osn.step.heard.rest')}</p>
    </section>
  )
}

/** Each invitation box's words, by its id: a box added to `OSN_INVITE_BOXES` does not compile without them. */
const INVITE_LABEL: Record<OsnInviteBoxId, () => string> = { join: () => t('osn.step.join') }

/** The invitation's boxes (`OSN_INVITE_BOXES`), in the dialog's foot beside Not now and Continue; the
 *  keyboard starts on the first. */
export function OsnInviteBoxes({ ticked, onTick }: { ticked: readonly string[]; onTick: (id: string, on: boolean) => void }) {
  return (
    <div className="shell-osn-boxes">
      {OSN_INVITE_BOXES.map((b, i) => (
        <OsnJoinBox key={b.id} join={ticked.includes(b.id)} onJoin={(on) => onTick(b.id, on)} label={INVITE_LABEL[b.id]()} focus={i === 0} />
      ))}
    </div>
  )
}

/** A box, with its words: drawn in the dialog's foot, beside Continue. */
export function OsnJoinBox({ join, onJoin, label, focus = true }: { join: boolean; onJoin: (join: boolean) => void; label: string; /** Take the keyboard as it is drawn. */ focus?: boolean }) {
  // The keyboard starts on the box, not on Continue: Enter pressed without reading turns nothing on.
  // Taken as the box is drawn, and again after the tasks already queued and a frame: a dialog that
  // closed just before this one opened (the first run's walk-through) hands the keyboard back to where
  // it was opened from in a task of its own, queued before this page was drawn, and its hand-back may
  // leave the keyboard on the page itself, which no focus trap takes back.
  const box = useRef<HTMLInputElement | null>(null)
  const first = useCallback(
    (el: HTMLInputElement | null) => {
      box.current = el
      if (focus) el?.focus({ preventScroll: true })
    },
    [focus],
  )
  useEffect(() => {
    if (!focus) return
    let frame = 0
    const task = setTimeout(() => {
      frame = requestAnimationFrame(() => box.current?.focus({ preventScroll: true }))
    }, 0)
    return () => {
      clearTimeout(task)
      cancelAnimationFrame(frame)
    }
  }, [focus])
  return (
    <label className="shell-osn-join">
      <input ref={first} type="checkbox" checked={join} onChange={(e) => onJoin(e.target.checked)} />
      <strong>{label}</strong>
    </label>
  )
}
