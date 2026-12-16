// THE MESSAGE PANE of the Mail screen: the frame that holds either the message being written
// (MailCompose) or the one being read (MailReader). MailView picks which. The heaviest weight of the
// region, and the pane a narrow region scrolls to when something is opened in it (`paneRef`).
//
// It holds no state and hosts no transmit or stop control.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts).
import type { ReactNode, Ref } from 'react'
import { t } from '../../i18n'
import { CockpitPaneFrame } from '../panes/CockpitPaneFrame'

export function MailMessagePane({ paneRef, children }: { paneRef: Ref<HTMLElement>; children: ReactNode }) {
  return (
    <CockpitPaneFrame title={t('mail.pane.message')} paneId="message" weight={2} paneRef={paneRef}>
      {children}
    </CockpitPaneFrame>
  )
}
