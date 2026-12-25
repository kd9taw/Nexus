// THE DATE FORMAT FIELD (#554) — Settings ▸ Appearance ▸ Workspace, beside Language: how a date
// reads everywhere in the app (features/dateFormat.ts holds the rule). One select, display only.
// The option VALUES are persisted tokens and the three patterns are format tokens, the same in
// every language; only "Automatic", the ISO label and the hint are prose. Automatic is the
// default and changes nothing.
import { t } from '../i18n'
import { DATE_FORMAT_PATTERN, asDateFormat } from '../features/dateFormat'
import { Help, SettingsField } from './SettingsHelp'

export function SettingsDateFormat({ value, onChange }: { value: string | undefined; onChange: (v: string) => void }) {
  return (
    <SettingsField as="div">
      <label className="settings-label" htmlFor="settings-date-format">
        {t('settings.dateFormat.label')}
      </label>
      <select id="settings-date-format" className="settings-input" value={asDateFormat(value)} onChange={(e) => onChange(e.target.value)}>
        <option value="auto">{t('settings.dateFormat.auto')}</option>
        <option value="iso">{t('settings.dateFormat.iso', { pattern: DATE_FORMAT_PATTERN.iso })}</option>
        <option value="dmy">{DATE_FORMAT_PATTERN.dmy}</option>
        <option value="mdy">{DATE_FORMAT_PATTERN.mdy}</option>
      </select>
      <Help k="settings.dateFormat.hint" />
    </SettingsField>
  )
}
