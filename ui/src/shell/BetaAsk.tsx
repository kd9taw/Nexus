// "WANT TO TRY NEW FEATURES EARLY?" — the one question about beta versions (betaRule.ts has the rule for asking it).
//
// Its two buttons look the same and the keyboard starts on neither: it is on the dialog itself, so Enter pressed
// without reading does nothing. Escape and a click outside are No. It covers what is under it, Stop TX included;
// AppShell takes it away the moment a transmission begins.
import { useCallback } from 'react'
import { Dialog } from '../components/ui/Dialog'
import { useFocusReturn } from '../focusReturn'
import { t } from '../i18n'

export function BetaAsk({ open, onAnswer }: { open: boolean; onAnswer: (yes: boolean) => void }) {
  // Taken as the dialog is drawn, before it looks for its first button.
  const focusBox = useCallback((el: HTMLElement | null) => el?.closest<HTMLElement>('.ui-dialog')?.focus({ preventScroll: true }), [])
  const returnFocus = useFocusReturn(open)
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onAnswer(false)}
      title={t('frame.betas.title')}
      description={t('frame.betas.what')}
      className="shell-betas"
      onCloseAutoFocus={returnFocus}
    >
      <p className="ui-dialog-desc" ref={focusBox}>
        {t('frame.betas.where')}
      </p>
      <div className="shell-betas-acts">
        <button type="button" className="wizard-everything" onClick={() => onAnswer(true)}>
          {t('frame.betas.yes')}
        </button>
        <button type="button" className="wizard-everything" onClick={() => onAnswer(false)}>
          {t('frame.betas.no')}
        </button>
      </div>
    </Dialog>
  )
}
