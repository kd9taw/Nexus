// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts) — born migrated. Its words
// come from the catalog; the sample dial, calls and reports in the picture are on-air tokens, the
// same in every language, and sit in LOOK_SAMPLE.
//
// LOOK AND FEEL — the setup wizard's step for how Nexus looks (operator, 2026-11-30: "a clear section
// that allows the operator to select their color profile and look and feel"; a new operator who was
// shown one look could not know there were others).
//
// What it guarantees:
//   · EVERY LOOK IS HERE: Light, Dark and System and every built-in theme (features/skins.ts), each a
//     card with a picture of itself, its name and its one-line personality (ThemeSwitcher's gallery,
//     the same cards and the same picks as Settings ▸ Appearance ▸ Theme), and Text size beside them.
//   · A PICK IS LIVE AND IS THE PICK: the card calls the app's own setters (useTheme, useSkin,
//     useTextSize, handed down from App), so the whole window repaints at once, the wizard included,
//     and the choice is stored exactly as a pick in Settings is. There is nothing to apply on Finish
//     and nothing to undo on Skip: skipping the wizard keeps the look that was picked.
//   · THE PICTURE UNDER THE TITLE IS THE LOOK ON SCREEN NOW, drawn with the page's own tokens (the
//     dial in a display well, a scope trace, three decodes, the mode keys), so it follows the pick,
//     Text size and every readability mode with the rest of the window. It is a picture: nothing in
//     it can be pressed, a screen reader is not shown it, and it holds no transmit control.
//   · THE COLUMN ON THE LEFT IS WORDS AND THE PICTURE, AND NOTHING THERE CAN BE PRESSED; EVERY CHOICE
//     (Text size, the cards, the way to Settings) IS ON THE RIGHT. Stop TX stays clickable above every
//     dialog, at its own place (components/StopLayer.tsx), and over the FT screen a first run opens
//     on, that place is this box's left side. The left column is at least as wide as it takes for the
//     right one to begin past Stop TX (styles.css .wizard-look-side), and the two never wrap, so at
//     every scroll position Stop TX may lie over the words or the picture, never over a choice. The
//     first-run probe scrolls the step end to end and holds it.
//   · THE FINER OPTIONS STAY IN SETTINGS (motion, contrast, Night, the colour roles): this step says
//     where, and on a re-run from Settings its last line is the way there.
import { t } from '../i18n'
import type { SkinId } from '../features/skins'
import type { ThemeChoice } from '../useTheme'
import type { TextSize } from '../useTextSize'
import { ThemeSwitcher } from './ThemeSwitcher'

export interface WizardLookProps {
  /** The operator's pick, 'system' included, and the built-in theme painting now (App's hooks). */
  theme: ThemeChoice
  skin: SkinId | null
  onTheme: (t: ThemeChoice) => void
  onSkin: (id: SkinId | null) => void
  textSize: TextSize
  onTextSize: (s: TextSize) => void
  /** Leave the wizard for Settings ▸ Appearance. Given on a re-run from Settings only: on the first
   *  run the same words are plain text, because a link there would abandon the setup. */
  onOpenAppearance?: () => void
}

// The id is the stored value; the word beside it is Settings ▸ Appearance ▸ Workspace's own, read
// when it is drawn.
const TEXT_SIZES: { id: TextSize; label: () => string }[] = [
  { id: 'normal', label: () => t('settings.workspace.textSize.normal') },
  { id: 'large', label: () => t('settings.workspace.textSize.large') },
  { id: 'larger', label: () => t('settings.workspace.textSize.larger') },
]

/** What the picture shows: a dial, the mode keys and three decodes. On-air tokens, never translated. */
const LOOK_SAMPLE = {
  dial: '14.074.000',
  modes: ['FT8', 'CW', 'SSB'],
  rows: [
    { snr: '+04', level: 'strong', text: 'CQ DX K1ABC FN42' },
    { snr: '-09', level: 'marginal', text: 'W9XYZ JA1ZZZ PM95' },
    { snr: '-17', level: 'weak', text: 'CQ POTA VE3AAA FN03' },
  ],
  // A scope trace: a noise floor with three signals on it.
  trace: '0,20 10,19 18,20 24,8 30,19 44,20 52,18 58,3 64,19 78,20 90,19 96,12 102,20 120,19',
} as const

/** The look on screen now, as a small cockpit. */
function LookPreview() {
  return (
    <div className="look-preview" aria-hidden="true">
      <div className="look-preview-top">
        <span className="look-preview-dial well">{LOOK_SAMPLE.dial}</span>
        <span className="look-preview-modes">
          {LOOK_SAMPLE.modes.map((m, i) => (
            <span key={m} className={`theme-chip${i === 0 ? ' active' : ''}`}>
              {m}
            </span>
          ))}
        </span>
      </div>
      <div className="look-preview-scope well">
        <svg viewBox="0 0 120 22" preserveAspectRatio="none" focusable="false">
          <polyline points={LOOK_SAMPLE.trace} />
        </svg>
      </div>
      <div className="look-preview-rows">
        {LOOK_SAMPLE.rows.map((r) => (
          <span key={r.text} className="look-preview-row">
            <span className={`look-preview-snr ${r.level}`}>{r.snr}</span>
            <span className="look-preview-msg">{r.text}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

export function WizardLook({ theme, skin, onTheme, onSkin, textSize, onTextSize, onOpenAppearance }: WizardLookProps) {
  return (
    <div className="wizard-look">
      <div className="wizard-look-side">
        <h2 className="wizard-title">{t('setup.look.title')}</h2>
        <p className="wizard-sub">{t('setup.look.sub')}</p>
        <LookPreview />
      </div>
      <div className="wizard-look-main">
        <div className="wizard-look-size">
          <span className="wizard-look-size-label" id="wizard-look-size">
            {t('settings.workspace.textSize.label')}
          </span>
          <div className="theme-switcher" role="group" aria-labelledby="wizard-look-size">
            {TEXT_SIZES.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`theme-chip${textSize === s.id ? ' active' : ''}`}
                aria-pressed={textSize === s.id}
                onClick={() => onTextSize(s.id)}
              >
                {s.label()}
              </button>
            ))}
          </div>
        </div>
        <ThemeSwitcher theme={theme} skin={skin} onChange={onTheme} onSkinChange={onSkin} preview idBase="wizard-look" />
        <p className="wizard-license-sub wizard-look-more">
          {t('setup.look.more.hint')}{' '}
          {onOpenAppearance ? (
            <button type="button" className="wizard-look-link" onClick={onOpenAppearance}>
              {t('setup.look.more')}
            </button>
          ) : (
            <span className="wizard-look-where">{t('setup.look.more')}</span>
          )}
        </p>
      </div>
    </div>
  )
}
