// How far back the worked-before (B4) marks look: all time, this year, or from a UTC day. One
// string, `b4Since`, which the station reads (`Settings::b4_cutoff`): '' | 'year' | 'YYYY-MM-DD'.
// A date is stored once it is whole; until then the box holds the text and the setting stays, and
// leaving the box puts the stored day back. A stored value that is none of the three is all time,
// as the station reads it.
import { useState } from 'react'
import { t } from '../i18n'
import { parseUtcDate } from '../features/utcLog'
import { Help, SettingsField } from './SettingsHelp'
import { UtcDateInput } from './UtcDateInput'

export function SettingsB4Since({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (v: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null)
  const choice = parseUtcDate(value) ? 'date' : value === 'year' ? 'year' : ''
  return (
    <SettingsField as="div">
      <label className="settings-label" htmlFor="settings-b4-since">{t('settings.b4.since.label')}</label>
      <div className="settings-input-row">
        <select
          id="settings-b4-since"
          className="settings-input"
          disabled={disabled}
          value={choice}
          onChange={(e) => {
            setTyped(null)
            // A date starts at January 1 of this year: from today, every mark would go until one is typed.
            onChange(e.target.value === 'date' ? `${new Date().getUTCFullYear()}-01-01` : e.target.value)
          }}
        >
          <option value="">{t('settings.b4.since.all')}</option>
          <option value="year">{t('settings.b4.since.year')}</option>
          <option value="date">{t('settings.b4.since.date')}</option>
        </select>
        {choice === 'date' && (
          <UtcDateInput
            className="settings-input mono"
            aria-label={t('settings.b4.since.date')}
            aria-invalid={typed !== null}
            disabled={disabled}
            value={typed ?? value}
            onChange={(v) => {
              const day = parseUtcDate(v) !== null
              setTyped(day ? null : v)
              if (day) onChange(v)
            }}
            onBlur={() => setTyped(null)}
          />
        )}
      </div>
      <Help k="settings.b4.since.hint" />
    </SettingsField>
  )
}
