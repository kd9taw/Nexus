// THE ANTENNA AND POWER FIELDS, one component for the two places that ask: the setup wizard's first page and
// Settings ▸ Antenna and rotator. What an answer does to the others is in settings/antenna.ts. Every field may
// stay blank. The power is the station's, for the predictions and the log: nothing here reaches the radio.
//
// ⚠️ ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts): every operator-visible string is in the catalog.
import { useState, type ReactNode } from 'react'
import { t } from '../i18n'
import type { Settings } from '../types'
import { ANTENNA_KINDS, pickAntennaKind, predictionGainDbi, typeAntennaGain } from '../settings/antenna'
import { Help, SettingsField } from './SettingsHelp'

export type AntennaPower = Pick<
  Settings,
  'antennaKind' | 'antTxGainDbi' | 'antTypeGainDbi' | 'antRxGainDbi' | 'stationPowerW'
>

/** A number that may be blank. It keeps what is being typed ("0", on the way to "0.5") until the box is left. */
function NumberBox({
  value,
  onChange,
  className,
  ...rest
}: {
  value: number | null
  onChange: (value: number | null) => void
  className?: string
  min: string
  max?: string
  'aria-label': string
  'aria-describedby'?: string
}) {
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <input
      {...rest}
      className={className}
      type="number"
      step="any"
      inputMode="decimal"
      value={typed ?? value ?? ''}
      onChange={(e) => {
        const raw = e.target.value.trim()
        setTyped(e.target.value)
        onChange(raw === '' || Number.isNaN(Number(raw)) ? null : Number(raw))
      }}
      onBlur={() => setTyped(null)}
    />
  )
}

/** What stands under the gain: whose figure it is, or why there is none. */
function gainNote(v: AntennaPower): string | null {
  if (v.antTxGainDbi) return null
  if (v.antTypeGainDbi) return t('antenna.gain.usual')
  if (v.antennaKind === 'yagi') return t('antenna.gain.yagi')
  return v.antennaKind ? t('antenna.gain.none') : null
}

export function AntennaFields({
  value,
  onChange,
  inSettings = false,
}: {
  value: AntennaPower
  onChange: (patch: Partial<AntennaPower>) => void
  /** Drawn as Settings' rows, with the RX gain and the help; else as the wizard's boxes. */
  inSettings?: boolean
}) {
  const box = inSettings ? 'settings-input' : undefined
  const kind = (
    <select
      className={box}
      aria-label={t('settings.stationProfiles.antennaKind')}
      value={value.antennaKind ?? ''}
      onChange={(e) => onChange(pickAntennaKind(value, e.target.value))}
    >
      <option value="">{t('antenna.kind.notSure')}</option>
      {ANTENNA_KINDS.map((k) => (
        <option key={k.kind} value={k.kind}>
          {k.label()}
        </option>
      ))}
    </select>
  )
  const note = gainNote(value)
  const gain = (
    <NumberBox
      className={box}
      min="-10"
      max="30"
      aria-label={inSettings ? t('settings.antennaGain.tx.aria') : t('antenna.gain.label')}
      value={predictionGainDbi(value) || null}
      onChange={(n) => onChange(typeAntennaGain(value, n))}
    />
  )
  const power = (
    <NumberBox
      className={box}
      min="0"
      aria-label={t('settings.digital.stationPower.label')}
      value={value.stationPowerW ?? null}
      onChange={(stationPowerW) => onChange({ stationPowerW })}
    />
  )
  if (!inSettings) {
    const field = (label: string, control: ReactNode) => (
      <label className="wizard-field">
        <span>{label}</span>
        {control}
      </label>
    )
    return (
      <>
        <div className="wizard-fields wizard-antenna">
          {field(t('settings.stationProfiles.antennaKind'), kind)}
          {field(t('antenna.gain.label'), gain)}
          {field(t('settings.digital.stationPower.label'), power)}
        </div>
        <p className="wizard-field-hint" role="status">
          {note}
        </p>
      </>
    )
  }
  return (
    <>
      <SettingsField as="div">
        <span className="settings-label">{t('settings.stationProfiles.antennaKind')}</span>
        {kind}
        <Help k="settings.antennaKind.hint" />
      </SettingsField>
      <SettingsField as="div">
        <span className="settings-label">{t('settings.antennaGain.label')}</span>
        <div className="settings-inline-pair">
          {gain}
          <NumberBox
            className={box}
            min="-10"
            max="30"
            aria-label={t('settings.antennaGain.rx.aria')}
            value={value.antRxGainDbi || null}
            onChange={(n) => onChange({ antRxGainDbi: n ?? 0 })}
          />
        </div>
        <span className="settings-hint">
          {note ? `${note} ` : ''}
          {t('settings.antennaGain.rxOnly')}
        </span>
        <Help k="settings.antennaGain.hint" />
      </SettingsField>
      <SettingsField as="div">
        <span className="settings-label">{t('settings.digital.stationPower.label')}</span>
        {power}
        <Help k="settings.digital.stationPower.hint" />
      </SettingsField>
    </>
  )
}
