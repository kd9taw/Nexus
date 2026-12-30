// The words for a start on which WSJT-X was the chosen signal source and its UDP address could not be
// opened (`RadioStatus::companion_not_opened`): what happened, that Nexus decodes by itself, and the
// way back to WSJT-X. The system does not say which program has a port, so the sentence says what
// often does.
import { t } from '../i18n'
import type { CompanionNotOpened } from '../types'

/** The source button's own word, as the backend names it (RadioLine.tsx). */
const COMPANION = 'Companion'

export function companionNotOpenedMessage(n: CompanionNotOpened): string {
  const radio = t('radioLine.radio.label')
  if (n.inUse) return t('shell.source.notOpened.inUse', { addr: n.addr, companion: COMPANION, radio })
  const setting = t('settings.integrations.companionAddr.label')
  return t('shell.source.notOpened.other', { addr: n.addr, why: n.why, setting, companion: COMPANION, radio })
}
