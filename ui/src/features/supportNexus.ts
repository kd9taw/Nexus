// SUPPORT NEXUS: Help ▸ Support Nexus… and the same button in the Settings header. The operator's own click opens the
// donation page in this computer's browser. Nexus loads nothing from it, and never asks by itself.
import { openExternalUrl } from '../api'
import { t } from '../i18n'
import { pushToast } from '../toast'

export const DONATE_URL = 'https://www.paypal.com/donate/?hosted_button_id=XEJZ3SGVN3RWJ'

export function openDonatePage(): void {
  openExternalUrl(DONATE_URL).catch((e) => {
    pushToast(t('externalLink.failed', { detail: e instanceof Error ? e.message : String(e) }), 'error')
  })
}
