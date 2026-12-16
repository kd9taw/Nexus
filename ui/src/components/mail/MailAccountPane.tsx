// THE ACCOUNT PANE of the Mail screen: the account callsign, and the password box that stores the
// password in the keychain. The keychain never answers with the password; `passwordStored` is a yes
// or a no, and the box is emptied once it is saved (MailView).
//
// It holds no state: MailView owns every value and handler. A form at its content height
// (`fit="content"`); it sends nothing on the air and hosts no transmit or stop control.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts).
import { t } from '../../i18n'
import { CockpitPaneFrame } from '../panes/CockpitPaneFrame'

export function MailAccountPane({
  callsign,
  onCallsign,
  password,
  onPassword,
  passwordStored,
  keyringLocked,
  accountError,
  onSavePassword,
  onClearPassword,
}: {
  callsign: string
  onCallsign: (next: string) => void
  password: string
  onPassword: (next: string) => void
  passwordStored: boolean
  keyringLocked: boolean
  accountError: string | null
  onSavePassword: () => void
  onClearPassword: () => void
}) {
  return (
    <CockpitPaneFrame title={t('mail.pane.account')} paneId="account" fit="content">
      <form
        className="mail-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (password !== '') onSavePassword()
        }}
      >
        <label>
          {t('mail.account.callsign')}
          <input
            className="settings-input mono"
            value={callsign}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onCallsign(e.target.value.toUpperCase())}
          />
        </label>
        <label>
          {t('mail.account.password')}
          <input
            className="settings-input"
            type="password"
            value={password}
            autoComplete="new-password"
            onChange={(e) => onPassword(e.target.value)}
          />
        </label>
        <p className="mail-note">
          {passwordStored
            ? t('mail.account.saved')
            : keyringLocked
              ? t('mail.account.keyringLocked')
              : t('mail.account.notSaved')}
        </p>
        {accountError && (
          <p className="mail-error" role="alert">
            {accountError}
          </p>
        )}
        <div className="mail-actions">
          <button type="submit" className="settings-test-btn" disabled={password === ''}>
            {t('mail.account.savePassword')}
          </button>
          {passwordStored && (
            <button type="button" className="settings-linkbtn danger" onClick={() => onClearPassword()}>
              {t('mail.account.clearPassword')}
            </button>
          )}
        </div>
        <p className="mail-note">{t('mail.account.newAccount')}</p>
      </form>
    </CockpitPaneFrame>
  )
}
