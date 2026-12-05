// The one-time UI-scale prompt on a fractionally scaled display ("Nexus fits this screen better
// at 80%. Keep it?").
//
// `useScale` decides the size; this only asks about it. It raises the notice when `fitOffer`
// first appears — the main window, never asked, sitting at a smaller auto-fit than the classic
// rule would give it (useScale.ts `scaledFitScale`) — and RECORDS THE QUESTION AS ASKED the
// moment it does, with the default answer ('scaled'). So closing the notice keeps the new size
// and it never comes back, on this launch or any later one: the same once-per-install gate the
// DPI seed uses (`capNeverChosen`), where the absence of the key is the only "not yet".
//
// Keep confirms; the second button records 'classic', and auto-fit goes back to the size it
// always gave this screen. Either answer is shown and changeable afterwards in Settings ▸
// Appearance ▸ Workspace ▸ UI scale (Auto / Off, the same `setFitRule`), and pinning a scale
// there still overrides both.
//
// AT THE LAUNCH WHERE THE WELCOME SCREEN OPENS (shell/Welcome.tsx) the same question is one of its
// lines, "Changed on this computer", with the same two answers beside it, and no pop-up line is
// raised: recorded as asked the same way, and gone with the welcome. Until AppShell has said whether
// the welcome opened, nothing is asked either way. Where the welcome is TAKEN AWAY by operating that
// began (AppShell) with the question unanswered, it is recorded as not asked after all, so the next
// launch asks it again (the answer in force this run stays the default).
import { useEffect, useRef, useState } from 'react'
import { t } from './i18n'
import { pushToast } from './toast'
import { forgetFitRuleAsked, type FitOffer, type FitRule } from './useScale'
import type { WelcomeAtLaunch } from './useZoomResetNotice'

/** The question as the welcome screen asks it: the two sizes, and the answer. */
export interface ScaleFitTold extends FitOffer {
  answer: (rule: FitRule) => void
}

export function useScaleFitNotice(offer: FitOffer | null, setFitRule: (r: FitRule) => void, welcome: WelcomeAtLaunch = 'none'): ScaleFitTold | null {
  const shown = useRef(false)
  // The question is the welcome's line at this launch.
  const [told, setTold] = useState<FitOffer | null>(null)
  useEffect(() => {
    if (!offer || shown.current || welcome === 'deciding') return
    shown.current = true
    setFitRule('scaled')
    if (welcome === 'open') {
      setTold(offer)
      return
    }
    pushToast(t('settings.workspace.scale.fit.notice', { scaled: offer.scaled }), 'info', 0, {
      action: () => setFitRule('scaled'),
      actionLabel: t('settings.workspace.scale.fit.keep', { scaled: offer.scaled }),
      secondaryAction: () => setFitRule('classic'),
      secondaryLabel: t('settings.workspace.scale.fit.classic', { classic: offer.classic }),
    })
  }, [offer, setFitRule, welcome])
  useEffect(() => {
    if (welcome !== 'taken' || !told) return
    setTold(null)
    forgetFitRuleAsked()
  }, [welcome, told])
  if (!told || welcome !== 'open') return null
  return {
    ...told,
    answer: (rule) => {
      setTold(null)
      setFitRule(rule)
    },
  }
}
