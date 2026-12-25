// Settings ▸ Station — the Operator & Radio fieldset.
//
// EXTRACTED FROM SettingsPanel.tsx (2026-08-18) as the i18n pilot. The extraction is not
// cosmetic: the guard that keeps migrated surfaces from drifting back to hardcoded English
// (`i18n/hardcoded-strings.test.ts`) works on whole files, and an 8,900-line panel with one
// migrated fieldset in it cannot be a unit of anything. The DOM this renders is byte-identical
// to what the panel rendered — same fieldset, same `id`, same class names, same order — so the
// deep-link anchor, the width guards and the registry guard all still find it.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST. Every operator-visible string here comes from the
// catalog (`i18n/en.ts`); a hardcoded one fails CI. What does NOT come from the catalog is the
// <option> values below — see the invariant-token rule in `i18n/index.ts`.

import type { ReactNode } from 'react'
import { SettingsSection } from './SettingsSection'
import { t } from '../i18n'
import type { MessageKey } from '../i18n'
import type { BandChannel, ExperienceLevel, Settings } from '../types'
import { EXPERIENCE_LEVELS } from '../settings/experience'
import { FrequencyControl } from './FrequencyControl'
import { StationProfiles } from './StationProfiles'
import { drivesAnotherStation } from '../features/durableStore'
import { SettingsMyBands } from './SettingsMyBands'
import { Help, SettingsField } from './SettingsHelp'
import { SafetySave } from './SettingsSaving'

type FieldKey = keyof Settings

interface StationField {
  key: FieldKey
  labelKey: MessageKey
  hintKey: MessageKey
  /** What an empty box says, when it says anything: words about what goes in it, never a
   *  sample value — a sample in grey reads as a value already filled in. */
  placeholderKey?: MessageKey
}

const STATION_FIELDS: StationField[] = [
  {
    key: 'mycall',
    labelKey: 'settings.station.callsign.label',
    hintKey: 'settings.station.callsign.hint',
  },
  {
    key: 'mygrid',
    labelKey: 'settings.station.grid.label',
    hintKey: 'settings.station.grid.hint',
  },
  {
    key: 'opName',
    labelKey: 'settings.station.opName.label',
    hintKey: 'settings.station.opName.hint',
  },
  // #25 — who is AT THE KEY, as opposed to whose station it is. Two different questions, and
  // ADIF has two fields because the answers differ: STATION_CALLSIGN is the callsign above,
  // OPERATOR is this. Set it and every contact you log carries it, so a two-person activation
  // can be split by operator afterwards instead of hand-edited. This setting already existed
  // but only inside the Field Day view, where a POTA pair would never find it — and it only
  // ever reached the N3FJP feed, never the operator's own log.
  {
    key: 'fdOperator',
    labelKey: 'settings.station.fdOperator.label',
    hintKey: 'settings.station.fdOperator.hint',
    placeholderKey: 'settings.station.fdOperator.placeholder',
  },
  {
    key: 'opState',
    labelKey: 'settings.station.opState.label',
    hintKey: 'settings.station.opState.hint',
  },
]

/** The persisted licence-class VALUES are tokens; only the labels are prose. */
const LICENSE_CLASSES: { value: string; labelKey: MessageKey }[] = [
  { value: 'novice', labelKey: 'settings.station.licenseClass.novice' },
  { value: 'technician', labelKey: 'settings.station.licenseClass.technician' },
  { value: 'general', labelKey: 'settings.station.licenseClass.general' },
  { value: 'advanced', labelKey: 'settings.station.licenseClass.advanced' },
  { value: 'extra', labelKey: 'settings.station.licenseClass.extra' },
  { value: 'open', labelKey: 'settings.station.licenseClass.open' },
]

/** A licence class as this page names it; a value it does not know, as it is. */
export function licenseClassName(value: string): string {
  const known = LICENSE_CLASSES.find((c) => c.value === value)
  return known ? t(known.labelKey) : value
}

interface Props {
  readOnly?: boolean
  form: Settings
  /** The panel's live save error. Drives the invalid styling on an empty callsign. */
  error: string | null
  /** Band-plan channels for the frequency control. */
  bandPlan: BandChannel[]
  onUpdate: (key: FieldKey, raw: string) => void
  onSetFreq: (dialMhz: number, band: string, mode: string) => void
  /** Units is on the Remote allow-list even though the rest of this section is not, so a
   *  browser may still change it (#248 moved it here from Digital). Undefined off Remote. */
  unitsLocked?: boolean
  /** From a computer driving the station: a setting the save from there keeps as the station has
   *  it shows read-only, and `setAtStation` says so. Absent at the station. */
  locked?: (key: FieldKey) => boolean
  setAtStation?: (key: FieldKey) => ReactNode
  /** Saves a new experience answer through its one writer (and re-picks the starting features).
   *  Absent: the select is not shown. */
  onSetExperience?: (level: ExperienceLevel) => void
  /** After a "My station" profile was saved or removed through its own writer: the panel re-reads
   *  the station's fields. Absent: the profiles are not shown. */
  onStationProfilesChanged?: () => void
  /** A run, a contact or a JS8 message is under way on a station with profiles (snapshot
   *  `stationProfileLocked`): the call stays as the station has it, so the field shows read-only
   *  and says why. */
  callWaits?: boolean
}

export function SettingsStation({ readOnly=false, form, error, bandPlan, onUpdate, onSetFreq, unitsLocked, locked, setAtStation, onSetExperience, onStationProfilesChanged, callWaits }: Props) {
  return (
    // The SECTION is never disabled; the groups inside it are. A form control inside a disabled
    // <fieldset> is disabled whatever its own `disabled` says, and a nested fieldset cannot take
    // that back — so the one control a Remote browser may write (Units) has to render OUTSIDE the
    // disabled group, not merely with `disabled={false}`. The id and class stay here so the
    // settings registry, the deep link and the generated manual still resolve the section.
    <SettingsSection id="operator-radio" data-cards="true">
      <legend>{t('settings.station.legend')}</legend>
      <fieldset disabled={readOnly} className="settings-fieldgroup">
      <div className="settings-grid">
        {STATION_FIELDS.map((f) => {
          const value = form[f.key]
          const invalid = f.key === 'mycall' && !String(value).trim()
          const waits = f.key === 'mycall' && !!callWaits
          return (
            <SettingsField key={f.key}>
              <span className="settings-label">{t(f.labelKey)}</span>
              <input
                className={`settings-input${invalid && error ? ' invalid' : ''}`}
                type="text"
                value={String(value)}
                placeholder={f.placeholderKey ? t(f.placeholderKey) : undefined}
                onChange={(e) => onUpdate(f.key, e.target.value)}
                disabled={locked?.(f.key) || waits}
                aria-invalid={invalid && !!error}
                autoComplete="off"
                spellCheck={false}
              />
              <Help k={f.hintKey} />
              {/* From afar, a field the station keeps as it has it: the call, while the station has
                  "My station" profiles (`stationOnlySettings`). */}
              {setAtStation?.(f.key)}
              {waits && <span className="settings-hint" data-call-waits>{t('settings.station.callWaits')}</span>}
            </SettingsField>
          )
        })}
        <div className="settings-field">
        <label className="settings-field-in">
          <span className="settings-label">{t('settings.station.licenseClass.label')}</span>
          <select disabled={locked?.('licenseClass')} data-setting="licenseClass"
            className="settings-input"
            value={String(form.licenseClass ?? 'open')}
            onChange={(e) => onUpdate('licenseClass', e.target.value)}
          >
            {LICENSE_CLASSES.map((c) => (
              <option key={c.value} value={c.value}>
                {licenseClassName(c.value)}
              </option>
            ))}
          </select>
          {setAtStation?.('licenseClass')}
          <span className="settings-hint">{t('settings.station.licenseClass.hint')}</span>
        </label>
        <SafetySave keys={['licenseClass']} />
        </div>
        {/* The first-run wizard's question, changeable here. Saved on change (its own writer),
            not on Save. "Not set" is offered only while it is: an existing station that updated
            has never been asked, and nothing changes until it picks one. */}
        {onSetExperience && (
          <SettingsField>
            <span className="settings-label">{t('settings.station.experience.label')}</span>
            <select
              aria-label={t('settings.station.experience.label')}
              className="settings-input"
              value={form.experienceLevel ?? ''}
              onChange={(e) => e.target.value && onSetExperience(e.target.value as ExperienceLevel)}
            >
              {!form.experienceLevel && (
                <option value="" disabled>
                  {t('settings.station.experience.notSet')}
                </option>
              )}
              {EXPERIENCE_LEVELS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
            <Help k="settings.station.experience.hint" />
          </SettingsField>
        )}
      </div>
      </fieldset>
      {/* "My station" profiles: saved as they are saved, by their own writer, so they sit outside
          the form's disabled group and take `readOnly` themselves; from a computer driving the
          station they are shown, and set at the station only. */}
      {onStationProfilesChanged && (
        <StationProfiles form={form} readOnly={readOnly || drivesAnotherStation()} onChanged={onStationProfilesChanged} />
      )}
      {/* #248: km or miles, °C or °F, for the whole app. It sat under Digital ▸ Station
          Housekeeping, where nobody looking for miles would look. The option VALUES are
          persisted tokens; only the labels are prose. A separate <label htmlFor> keeps the
          select's accessible name exactly "Units" (a wrapping label would fold the hint in).
          It renders here, between the two disabled groups, because it is the one setting in
          this section on the Remote writable allow-list: inside either group it would be dead
          however `unitsLocked` read. */}
      <div className="settings-grid settings-grid--lone">
        <SettingsField as="div">
          <label className="settings-label" htmlFor="units">
            {t('settings.digital.units.label')}
          </label>
          <select
            id="units"
            disabled={unitsLocked ?? readOnly}
            className="settings-input"
            value={form.units ?? 'auto'}
            onChange={(e) => onUpdate('units', e.target.value)}
          >
            <option value="auto">{t('settings.digital.units.auto')}</option>
            <option value="metric">{t('settings.digital.units.metric')}</option>
            <option value="imperial">{t('settings.digital.units.imperial')}</option>
          </select>
          <Help k="settings.digital.units.hint" />
        </SettingsField>
      </div>
      {/* #588: "my bands". Saved on change by its own writer (SettingsMyBands.tsx), the one the
          band's right-click menu uses, so it sits outside the form's disabled groups and takes
          `readOnly` itself; from a computer driving the station it is shown, and set at the
          station only, as the profiles above are. */}
      <SettingsMyBands readOnly={readOnly || drivesAnotherStation()} />
      <fieldset disabled={readOnly} className="settings-fieldgroup">
      {/* The band and the dial are one value: saved as this group is left, never a step at a time. */}
      <div className="settings-freq" data-saves="leave">
        <span className="settings-label">{t('settings.station.frequency.label')}</span>
        <FrequencyControl
          channels={bandPlan}
          dialMhz={form.dialMhz}
          band={form.band}
          mode={form.sideband}
          variant="full"
          onSet={onSetFreq}
        />
        <Help k="settings.station.frequency.hint" />
      </div>
      </fieldset>
    </SettingsSection>
  )
}
