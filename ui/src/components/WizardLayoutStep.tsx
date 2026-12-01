// THE SETUP WIZARD'S LAYOUT STEP — Full or Simple (features/layout), chosen by looking: each choice is a card
// with a screenshot of each operating screen (FT8, CW, Phone) as that layout draws it, so the pick needs no
// words learned first.
//
// WHAT IT GUARANTEES
//   · THE PICTURES ARE THE APP'S OWN SCREENS, captured from the real app by the probe harness at 1366×768 and
//     checked in small (assets/layout). They are pictures only: nothing in them is a control.
//   · NOTHING IS APPLIED BY LOOKING. The step holds a pick; the wizard applies it on Finish, and Skip leaves the
//     layout as it is. A new install on a small screen opens with Simple picked; any other with what is on now.
//   · IT SAYS HOW TO CHANGE IT AFTERWARDS: the switch at the right end of the top bar, and Settings.
import { t } from '../i18n'
import type { Layout } from '../features/layout'
import ftFull from '../assets/layout/ft-full.webp'
import ftSimple from '../assets/layout/ft-simple.webp'
import cwFull from '../assets/layout/cw-full.webp'
import cwSimple from '../assets/layout/cw-simple.webp'
import phoneFull from '../assets/layout/phone-full.webp'
import phoneSimple from '../assets/layout/phone-simple.webp'

/** The screens pictured, in the order they stand. Their names are mode names, the same in every language. */
const SHOTS: { mode: string; full: string; simple: string }[] = [
  { mode: 'FT8', full: ftFull, simple: ftSimple },
  { mode: 'CW', full: cwFull, simple: cwSimple },
  { mode: 'Phone', full: phoneFull, simple: phoneSimple },
]

/** The two cards, Full first. Their words are read where they are drawn, in the language on screen. */
const CARDS: readonly Layout[] = ['full', 'simple']
const labelOf = (l: Layout): string => (l === 'simple' ? t('layout.simple') : t('layout.full'))
const blurbOf = (l: Layout): string => (l === 'simple' ? t('setup.layout.simple.blurb') : t('setup.layout.full.blurb'))

export function WizardLayoutStep({ pick, suggested, onPick }: { pick: Layout; suggested: Layout; onPick: (l: Layout) => void }) {
  return (
    <>
      <h2 className="wizard-title">{t('setup.layout.title')}</h2>
      <p className="wizard-sub">{t('setup.layout.sub')}</p>
      <div className="wizard-layouts" role="group" aria-label={t('setup.layout.title')}>
        {CARDS.map((layout) => (
          <button
            key={layout}
            type="button"
            className={`wizard-mode wizard-layout${pick === layout ? ' sel' : ''}`}
            aria-pressed={pick === layout}
            data-layout-card={layout}
            onClick={() => onPick(layout)}
          >
            <span className="wizard-mode-label">
              {labelOf(layout)}
              {suggested === layout && suggested === 'simple' && <span className="wizard-layout-tag"> {t('setup.layout.suggested')}</span>}
            </span>
            <span className="wizard-mode-blurb">{blurbOf(layout)}</span>
            <span className="wizard-layout-shots">
              {SHOTS.map((s) => (
                <span key={s.mode} className="wizard-layout-shot">
                  <img src={layout === 'simple' ? s.simple : s.full} width={480} height={270} alt={t('setup.layout.shot.alt', { mode: s.mode, layout: labelOf(layout) })} loading="lazy" decoding="async" />
                  <span className="wizard-layout-cap">{s.mode}</span>
                </span>
              ))}
            </span>
          </button>
        ))}
      </div>
      <p className="wizard-license-sub">{t('setup.layout.later')}</p>
    </>
  )
}
