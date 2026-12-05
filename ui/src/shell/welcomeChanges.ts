// CHANGED ON THIS COMPUTER — the lines of the welcome screen's second block (Welcome.tsx), built from
// what each one-time rule told at this launch. A rule that has nothing to say gives no line, so the
// block is often empty and then is not drawn.
//
// Each line is its own rule's, word for word, with that rule's own answers beside it:
//   · the UI scale reset (useZoomResetNotice): a line per setting put back, and Keep my old settings;
//   · the dark default: said only where Nexus used to follow the computer and no theme was ever
//     chosen, with the way to the gallery;
//   · the Simple layout offer on a small screen (useLayoutOffer), with Try Simple;
//   · the scaled-display question (useScaleFitNotice), with its two sizes.
import { t } from '../i18n'
import type { ScaleResetTold } from '../useZoomResetNotice'
import type { ScaleFitTold } from '../useScaleFitNotice'
import type { WelcomeChange } from './Welcome'

export function welcomeChanges(o: {
  scale: ScaleResetTold | null
  /** Nexus opens Dark here where it used to follow the computer, and no theme was ever chosen. */
  darkDefault: boolean
  /** The theme gallery; the welcome closes for it. */
  onChooseTheme: () => void
  simple: { pick: () => void } | null
  fit: ScaleFitTold | null
}): WelcomeChange[] {
  const out: WelcomeChange[] = []
  if (o.scale) out.push({ id: 'scale', lines: o.scale.lines, actions: [{ label: t('settings.workspace.scale.reset.keep'), run: o.scale.keep }] })
  if (o.darkDefault) {
    out.push({
      id: 'dark',
      lines: [t('frame.welcome.changed.dark', { dark: t('theme.dark.label') })],
      actions: [{ label: t('frame.look.open'), run: o.onChooseTheme, closes: true }],
    })
  }
  if (o.simple) out.push({ id: 'simple', lines: [t('layout.offer.notice')], actions: [{ label: t('layout.offer.try'), run: o.simple.pick }] })
  if (o.fit) {
    const { scaled, classic, answer } = o.fit
    out.push({
      id: 'fit',
      lines: [t('settings.workspace.scale.fit.notice', { scaled })],
      actions: [
        { label: t('settings.workspace.scale.fit.keep', { scaled }), run: () => answer('scaled') },
        { label: t('settings.workspace.scale.fit.classic', { classic }), run: () => answer('classic') },
      ],
    })
  }
  return out
}
