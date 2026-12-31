// Settings ▸ Licenses, in the panel header beside the build stamp: Nexus's own NOTICE, then the
// license texts of the npm packages built into this app's interface, then those of the Rust
// crates the app is built from. The desktop build emits the repository's NOTICE as NOTICE.txt,
// derives the second from its own bundle and emits it as THIRD-PARTY.txt, and emits the third,
// scripts/gen-rust-licenses.py's licenses/rust/THIRD-PARTY.txt, beside it as rust/THIRD-PARTY.txt
// (ui/vite.config.ts). The installers carry the same texts as resources/NOTICE,
// resources/ui/THIRD-PARTY.txt and resources/rust/THIRD-PARTY.txt, beside COPYING.
// Read when first opened, never at start (LicenseText.tsx). About Nexus shows the same page.
import { useState } from 'react'
import { useFocusReturn } from '../focusReturn'
import { t } from '../i18n'
import { AllNotices } from './LicenseText'
import { Dialog } from './ui/Dialog'

export function SettingsLicenses() {
  const [open, setOpen] = useState(false)
  const returnFocus = useFocusReturn(open)
  return <>
    <button type="button" className="settings-update-btn" onClick={() => setOpen(true)}>
      {t('settings.licenses.button')}
    </button>
    <Dialog open={open} onOpenChange={setOpen} title={t('settings.licenses.title')} className="licenses-dialog" onCloseAutoFocus={returnFocus}>
      <AllNotices />
    </Dialog>
  </>
}
