// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). The card WORDS come
// from the catalog; the theme and built-in theme ids are the persisted tokens and stay here.
import { useId, type CSSProperties, type ReactNode } from 'react'
import { t, type MessageKey } from '../i18n'
import { SKINS, type SkinFamily, type SkinId } from '../features/skins'
import type { Theme, ThemeChoice } from '../useTheme'

interface Props {
  /** The operator's pick, 'system' included — not the resolved theme the page paints. */
  theme: ThemeChoice
  /** The built-in theme painting now (useSkin), null for a standard one. */
  skin?: SkinId | null
  onChange: (t: ThemeChoice) => void
  /** Pick a built-in theme, or null for a standard one. Without it the gallery is the three
   *  standard cards alone. */
  onSkinChange?: (id: SkinId | null) => void
  /** The setup wizard's gallery (WizardLook.tsx): each card leads with a picture of its theme, and
   *  Light, Dark and System are a named group like the two after them. */
  preview?: boolean
  /** A fixed base for the cards' ids, for a gallery that is the only one of its kind on screen (the
   *  wizard's: there is one wizard). Without it the base is generated, so two galleries can stand in
   *  one document (Settings ▸ Appearance behind the wizard). A fixed base is the same on every mount,
   *  which a generated one is not: the control census finds a card again by the ids its name is read
   *  from. */
  idBase?: string
}

/** The dial in a picture: digits, not prose, so they are the same in every language. */
const THUMB_DIAL = '14.074'

/** A PICTURE OF A THEME, PAINTED BY THE SHEET ITSELF: a little screen (the page, the dial's digits in
 *  the readout colour, a panel with two lines of text and one lit key) that carries the theme's own
 *  `data-theme`, and `data-skin` for a built-in one. Those are the attributes the palette blocks in
 *  styles.css select on, on any element, so every colour in the picture is the cascade's own value
 *  for that theme by day and none is written here. It reads nothing from the document, so it is the
 *  only place outside <html> that carries them (useTheme and useSkin stay the page's one writer). */
export function ThemeThumb({ base, skin, title }: { base: Theme; skin?: SkinId; title?: string }) {
  return (
    <span className="theme-thumb" data-theme={base} data-skin={skin} title={title} aria-hidden="true">
      <span className="theme-thumb-dial">{THUMB_DIAL}</span>
      <span className="theme-thumb-panel">
        <span className="theme-thumb-text" />
        <span className="theme-thumb-text dim" />
        <span className="theme-thumb-key" />
      </span>
    </span>
  )
}

/** System's picture: Light and Dark side by side, the two it chooses between. */
function SystemThumb() {
  return (
    <span className="theme-thumb-pair" aria-hidden="true">
      <ThemeThumb base="light" />
      <ThemeThumb base="dark" />
    </span>
  )
}

// The id is the VALUE (persisted, matched in CSS); the label, line and tooltip are prose and
// resolve when they are read — see `features/needVisuals.ts` for why a module-level table
// must not look its words up at import time.
const OPTIONS: { id: ThemeChoice; labelKey: MessageKey; lineKey: MessageKey; titleKey: MessageKey }[] = [
  { id: 'light', labelKey: 'theme.light.label', lineKey: 'theme.light.line', titleKey: 'theme.light.title' },
  { id: 'dark', labelKey: 'theme.dark.label', lineKey: 'theme.dark.line', titleKey: 'theme.dark.title' },
  { id: 'system', labelKey: 'theme.system.label', lineKey: 'theme.system.line', titleKey: 'theme.system.title' },
]

interface CardProps {
  /** Unique within the document: the name and line are referenced by id. */
  uid: string
  labelKey: MessageKey
  lineKey: MessageKey
  titleKey?: MessageKey
  /** A built-in theme's page, panel, accent and readout. */
  swatch?: readonly string[]
  /** The card's picture (the wizard's gallery), in place of the swatch. */
  thumb?: ReactNode
  pressed: boolean
  onPick: () => void
}

/** A look's name, read from its table entry: the card's name, and the hover title of its picture in the
 *  "Make Nexus yours" strip (shell/MakeYours.tsx), so both read one key in one place. */
export function lookName(labelKey: MessageKey): string {
  return t(labelKey)
}

/** One card: the name, and under it a one-line personality. A card's accessible name is the name
 *  alone and its line is its description, so a screen reader says "Dark, toggle button, pressed"
 *  and then the line, not one run-on string. A built-in theme's card also shows a swatch of its
 *  colours, which says nothing a reader needs (it is hidden from one). */
function Card({ uid, labelKey, lineKey, titleKey, swatch, thumb, pressed, onPick }: CardProps) {
  return (
    <button
      type="button"
      title={titleKey && t(titleKey)}
      aria-pressed={pressed}
      aria-labelledby={`${uid}-name`}
      aria-describedby={`${uid}-line`}
      className={`theme-card${pressed ? ' active' : ''}`}
      onClick={onPick}
    >
      {thumb}
      <span className="theme-card-name" id={`${uid}-name`}>
        {lookName(labelKey)}
      </span>
      <span className="theme-card-line" id={`${uid}-line`}>
        {t(lineKey)}
      </span>
      {swatch && (
        <span className="theme-card-swatch" aria-hidden="true">
          {swatch.map((c, i) => (
            <span key={i} style={{ '--chip': c } as CSSProperties} />
          ))}
        </span>
      )}
    </button>
  )
}

/** The theme as CARDS (Settings ▸ Appearance ▸ Theme): Light, Dark and System, then the built-in
 *  themes (features/skins.ts) in two groups, "Rig looks" and "Modern". Exactly one card is
 *  pressed: the built-in theme on screen, or else the standard pick. A built-in theme is picked
 *  with its base, so every light- or dark-theme rule still applies under it; Light, Dark and
 *  System clear it. */
export function ThemeSwitcher({ theme, skin = null, onChange, onSkinChange, preview = false, idBase }: Props) {
  const generated = useId()
  const id = idBase ?? generated
  const standard = (
    <div className="theme-cards" role="group" aria-label={t('theme.aria')}>
      {OPTIONS.map((o) => (
        <Card
          key={o.id}
          uid={`${id}-${o.id}`}
          labelKey={o.labelKey}
          lineKey={o.lineKey}
          titleKey={o.titleKey}
          thumb={preview ? o.id === 'system' ? <SystemThumb /> : <ThemeThumb base={o.id} /> : undefined}
          pressed={!skin && theme === o.id}
          onPick={() => {
            onChange(o.id)
            onSkinChange?.(null)
          }}
        />
      ))}
    </div>
  )
  if (!onSkinChange) return standard
  const family = (f: SkinFamily, name: string) => (
    <div className={`theme-family theme-family-${f}`}>
      <span className="theme-family-name" id={`${id}-${f}`}>
        {name}
      </span>
      <div className="theme-cards" role="group" aria-labelledby={`${id}-${f}`}>
        {SKINS.filter((s) => s.family === f).map((s) => (
          <Card
            key={s.id}
            uid={`${id}-${s.id}`}
            labelKey={s.labelKey}
            lineKey={s.lineKey}
            swatch={preview ? undefined : [s.day['--bg'], s.day['--panel'], s.day['--accent'], s.day['--readout']]}
            thumb={preview ? <ThemeThumb base={s.base} skin={s.id} /> : undefined}
            pressed={skin === s.id}
            onPick={() => {
              onChange(s.base)
              onSkinChange(s.id)
            }}
          />
        ))}
      </div>
    </div>
  )
  return (
    <div className={`theme-gallery${preview ? ' theme-gallery-big' : ''}`}>
      {preview ? (
        <div className="theme-family theme-family-standard">
          <span className="theme-family-name">{t('theme.family.standard')}</span>
          {standard}
        </div>
      ) : (
        standard
      )}
      {family('rig', t('theme.family.rig'))}
      {family('modern', t('theme.family.modern'))}
    </div>
  )
}
