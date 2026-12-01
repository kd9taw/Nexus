// The "Make Nexus yours" card: one small dialog that shows the looks Nexus has and offers the way to
// them (makeYoursRule.ts has the rule for offering it). Opened by itself once for an operator who was
// using Nexus before the setup wizard had its Look and feel step; never from a menu, because the
// gallery it points at is always in Settings ▸ Appearance.
import { Dialog } from '../components/ui/Dialog'
import { ThemeThumb, lookName } from '../components/ThemeSwitcher'
import { SKINS } from '../features/skins'
import { t } from '../i18n'

interface Props {
  open: boolean
  /** "Choose a look": closed for good, and on to the theme gallery. */
  onChoose: () => void
  /** Closed for good, the look left as it is. */
  onDismiss: () => void
}

export function MakeYours({ open, onChoose, onDismiss }: Props) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onDismiss()
      }}
      title={t('frame.look.title')}
      description={t('frame.look.intro')}
      className="shell-look"
    >
      {/* Every look as a small picture of itself, painted by the sheet (ThemeThumb): Light and Dark,
          then each built-in theme in the gallery's order. Pictures only; the gallery has the cards. At
          this size Dark, Midnight, Console and Blue VFD look alike, so each names its theme on hover. */}
      <div className="shell-look-strip" aria-hidden="true">
        <ThemeThumb base="light" title={t('theme.light.label')} />
        <ThemeThumb base="dark" title={t('theme.dark.label')} />
        {SKINS.map((s) => (
          <ThemeThumb key={s.id} base={s.base} skin={s.id} title={lookName(s.labelKey)} />
        ))}
      </div>
      <p className="shell-look-later">{t('frame.look.later')}</p>
      {/* The way on is first in the document, so the keyboard starts on it (a dialog focuses its first
          control): Enter pressed without reading opens the gallery, and never closes this for good. It
          is drawn last, on the right, where a dialog's main button is (shell.css reverses the row). */}
      <div className="shell-look-actions">
        <button type="button" className="wizard-go" onClick={onChoose}>
          {t('frame.look.open')}
        </button>
        <button type="button" className="wizard-skip" onClick={onDismiss}>
          {t('frame.look.dismiss')}
        </button>
      </div>
    </Dialog>
  )
}
