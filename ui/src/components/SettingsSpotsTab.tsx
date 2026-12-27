// Settings ▸ Spots & Alerts, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import type { Settings } from '../types'
import { SettingsSection } from './SettingsSection'
import { popupCornerOf } from '../features/popupCorner'
import { canSpeak, SOUND_IDS, SOUND_TONES, SOUND_VOLUME_MAX_PCT, soundChoiceOf, soundVolumePctOf } from '../alerts'
import type { SoundChoice, SoundId } from '../alerts'
import { testOwnSound } from '../alertClips'
import { pickJs8SoundFile } from '../api'
import { js8SoundFileName } from '../features/js8Sounds'
import { t } from '../i18n'
import { SoundsOffNote } from './SoundsOffNote'
import { CONTINENT_CODES } from '../features/dxccGeo'
import { continentName } from './CountryExclude'
import type { FieldKey } from './settingsPanelShared'
import { WatchlistPanel } from './WatchlistPanel'
import { Help, SettingsField } from './SettingsHelp'

// #637, Spots & Alerts ▸ Alert sounds. Each sound is named by the label of its own on/off switch,
// in Alerts or in Accessibility, so the two places use one word for one sound.
function soundName(sound: SoundId): string {
  switch (sound) {
    case 'txState':
      return t('settings.accessibility.txRxEarcon.label')
    case 'decodeTick':
      return t('settings.accessibility.decodeTick.label')
    case 'cwTurn':
      return t('settings.accessibility.cwTurnSound.label')
    case 'logPrompt':
      return t('settings.accessibility.logPromptSound.label')
    case 'myCall':
      return t('settings.alerts.myCall.label')
    case 'newOne':
      return t('settings.alerts.newAlerts.label')
    case 'cq':
      return t('settings.alerts.cq.label')
    case 'pota':
      return t('settings.alerts.potaNewActivation.label')
  }
}
function toneName(tone: SoundChoice): string {
  switch (tone) {
    case 'standard':
      return t('settings.sounds.tone.standard')
    case 'low':
      return t('settings.sounds.tone.low')
    case 'high':
      return t('settings.sounds.tone.high')
    case 'bright':
      return t('settings.sounds.tone.bright')
    case 'buzzer':
      return t('settings.sounds.tone.buzzer')
    case 'file':
      return t('settings.sounds.tone.file')
    case 'voice':
      return t('settings.sounds.tone.voice')
  }
}
// The four alerts whose beep has a switch of its own, apart from the alert's.
const SOUND_BEEP_SWITCHES = [
  { key: 'alertMyCallSound', sound: 'myCall' },
  { key: 'alertNewSound', sound: 'newOne' },
  { key: 'alertCqSound', sound: 'cq' },
  { key: 'potaNewActivationSound', sound: 'pota' },
] as const

interface SettingsPounceProps {
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  form: Settings
  update: (key: FieldKey, raw: string) => void
}

export function SettingsPounce({
  fold,
  form,
  update,
}: SettingsPounceProps) {
  return (
    <>
          {/* ---- Alerts ---- */}
          <>
          {/* MIGRATED to the string catalog (i18n/hardcoded-strings.test.ts) with the Spots
              and alert panels this section configures, so the wording matches on both sides.
              The <select> VALUES are persisted tokens and stay here. The rest of this file is
              NOT migrated — see the guard's scope note. */}
          <SettingsSection id="pounce" {...fold('pounce')}>
            <legend>{t('settings.pounce.legend')}</legend>
            <Help k="settings.pounce.note" tags={{ em: <em /> }} note />
            <label className="settings-field">
              <span className="settings-label">{t('settings.pounce.threshold.label')}</span>
              <select
                className="settings-input"
                value={form.pounceThreshold ?? 'off'}
                onChange={(e) => update('pounceThreshold', e.target.value as never)}
              >
                <option value="off">{t('settings.pounce.threshold.off')}</option>
                <option value="atno">{t('settings.pounce.threshold.atno')}</option>
                <option value="atnoOrZone">{t('settings.pounce.threshold.atnoOrZone')}</option>
                <option value="atnoZoneOrState">{t('settings.pounce.threshold.atnoZoneOrState')}</option>
              </select>
            </label>
          </SettingsSection>

          </>
    </>
  )
}

interface SettingsAlertsProps {
  markDirty: () => void
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  form: Settings
  updateBool: (key: FieldKey, value: boolean) => void
  updateNum: (key: FieldKey, value: number) => void
  update: (key: FieldKey, raw: string) => void
  locked: (key: FieldKey) => boolean
  setAtStation: (key: FieldKey) => React.ReactNode
  /** This computer drives a station: a file and the voice play the standard tone here (alertClips.ts). */
  driving: boolean
  alertEntityFilter: string
  setAlertEntityFilter: React.Dispatch<React.SetStateAction<string>>
  alertEntityMatches: string[]
}

export function SettingsAlerts({
  markDirty,
  setForm,
  fold,
  form,
  updateBool,
  updateNum,
  update,
  locked,
  setAtStation,
  driving,
  alertEntityFilter,
  setAlertEntityFilter,
  alertEntityMatches,
}: SettingsAlertsProps) {
  // #637: one sound's tone. The standard tone is the absence of an entry, so the stored map holds
  // only what the operator chose; an entry this build does not know (a later build's sound) is kept.
  const updateSoundTone = (sound: SoundId, tone: SoundChoice) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const soundTones = { ...(prev.soundTones ?? {}) }
      if (tone === 'standard') delete soundTones[sound]
      else soundTones[sound] = tone
      return { ...prev, soundTones }
    })
  }
  // …and its own WAV file, a path on the station's disk: chosen at the station only.
  const soundFilesHere = !locked('soundFiles')
  const firstOwnSound = SOUND_IDS.find((id) => ['file', 'voice'].includes(soundChoiceOf(id, form.soundTones?.[id])))
  const updateSoundFile = (sound: SoundId, path: string) => {
    markDirty()
    setForm((prev) => prev && { ...prev, soundFiles: { ...(prev.soundFiles ?? {}), [sound]: path } })
  }

  // The GEOGRAPHIC alert scope (#174). Both halves are plain add/remove on a list, and both
  // default EMPTY — which is "alert on everywhere", the behaviour before this setting existed.
  // There is deliberately no master toggle: the lists ARE the state, so there is no hidden
  // "armed with nothing selected" flag.
  const toggleAlertContinent = (code: string) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const cur = prev.alertContinents ?? []
      // Stored in CONTINENT_CODES order, so the saved value is stable however it was ticked.
      const next = new Set(cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code])
      return { ...prev, alertContinents: CONTINENT_CODES.filter((c) => next.has(c)) }
    })
  }

  const toggleAlertEntity = (entity: string) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const cur = prev.alertEntities ?? []
      const next = cur.includes(entity) ? cur.filter((e) => e !== entity) : [...cur, entity].sort()
      return { ...prev, alertEntities: next }
    })
  }

  return (
    <>
          <>
          {/* MIGRATED to the string catalog — see the note on the Pounce section above. The
              band-scope <option> VALUES are persisted tokens; the four labels are one shared
              vocabulary because the same four choices mean the same thing on all three. */}
          <SettingsSection id="alerts" {...fold('alerts')}>
            <legend>{t('settings.alerts.legend')}</legend>
            <div className="settings-grid">
              {/* #391: the corner's pop-ups. ON unless the file says false, so an old settings
                  file keeps them; what still pops up with them off is `popsUpWhenOff` (toast.ts). */}
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.popups.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.popupNotifications !== false}
                    className={`toggle${form.popupNotifications !== false ? ' on' : ''}`}
                    onClick={() => updateBool('popupNotifications', form.popupNotifications === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.alerts.popups.hint" />
              </SettingsField>

              {/* #321: how long a pop-up stays, at least. 0 (the default, and what an old settings
                  file reads as) is each pop-up's own time; a value only lengthens (toast.ts). */}
              <SettingsField as="div">
                <label className="settings-inline-label">
                  <span className="settings-label">{t('settings.alerts.popupDwell.label')}</span>
                  <select
                    className="settings-input"
                    value={String(form.popupMinSecs ?? 0)}
                    aria-label={t('settings.alerts.popupDwell.label')}
                    onChange={(e) => updateNum('popupMinSecs', Number(e.target.value))}
                  >
                    {/* The <option> VALUES are the persisted seconds; only the labels are prose. */}
                    <option value="0">{t('settings.alerts.popupDwell.own')}</option>
                    {[10, 20, 30, 60].map((secs) => (
                      <option key={secs} value={String(secs)}>
                        {t('settings.alerts.popupDwell.secs', { secs })}
                      </option>
                    ))}
                  </select>
                </label>
                <Help k="settings.alerts.popupDwell.hint" />
              </SettingsField>

              {/* #445: which corner they stand in. A stored corner this build does not know shows
                  (and saves) as bottom right, where they always stood (`popupCornerOf`). */}
              <SettingsField as="div">
                <label className="settings-inline-label">
                  <span className="settings-label">{t('settings.alerts.popupCorner.label')}</span>
                  <select
                    className="settings-input"
                    value={popupCornerOf(form.popupCorner)}
                    aria-label={t('settings.alerts.popupCorner.label')}
                    onChange={(e) => update('popupCorner', popupCornerOf(e.target.value))}
                  >
                    {/* The <option> VALUES are the persisted corners; only the labels are prose. */}
                    <option value="bottom-right">{t('settings.alerts.popupCorner.bottomRight')}</option>
                    <option value="bottom-left">{t('settings.alerts.popupCorner.bottomLeft')}</option>
                    <option value="top-right">{t('settings.alerts.popupCorner.topRight')}</option>
                    <option value="top-left">{t('settings.alerts.popupCorner.topLeft')}</option>
                  </select>
                </label>
                <Help k="settings.alerts.popupCorner.hint" />
              </SettingsField>

              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.myCall.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.alertMyCall}
                    className={`toggle${form.alertMyCall ? ' on' : ''}`}
                    onClick={() => updateBool('alertMyCall', !form.alertMyCall)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.alerts.myCall.hint" />
              </SettingsField>

              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.confirmTier.label')}</span>
                  <button disabled={locked('alertConfirmTier')}
                    type="button"
                    role="switch"
                    aria-checked={form.alertConfirmTier !== false}
                    className={`toggle${form.alertConfirmTier !== false ? ' on' : ''}`}
                    onClick={() => updateBool('alertConfirmTier', form.alertConfirmTier === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.alerts.confirmTier.hint" />
              </SettingsField>

              {/* What a "new mode" is, on every surface that shows one: each mode on its own, as it ships, or
                  CW / Phone / Digital as the DXCC mode awards count. */}
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.newModeByClass.label')}</span>
                  <button disabled={locked('newModeByClass')}
                    type="button"
                    role="switch"
                    aria-checked={form.newModeByClass === true}
                    className={`toggle${form.newModeByClass === true ? ' on' : ''}`}
                    onClick={() => updateBool('newModeByClass', form.newModeByClass !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.alerts.newModeByClass.hint" />
              </SettingsField>

              {/* The Needed board's opt-in WPX and WAE chips (operator ruling 2026-10-25): off as they
                  ship, since almost every station is an unworked WPX prefix. Chips only, no alert. */}
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.wpxNeeds.label')}</span>
                  <button disabled={locked('showWpxNeeds')}
                    type="button"
                    role="switch"
                    aria-checked={form.showWpxNeeds === true}
                    className={`toggle${form.showWpxNeeds === true ? ' on' : ''}`}
                    onClick={() => updateBool('showWpxNeeds', form.showWpxNeeds !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.alerts.wpxNeeds.hint" />
              </SettingsField>

              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.waeNeeds.label')}</span>
                  <button disabled={locked('showWaeNeeds')}
                    type="button"
                    role="switch"
                    aria-checked={form.showWaeNeeds === true}
                    className={`toggle${form.showWaeNeeds === true ? ' on' : ''}`}
                    onClick={() => updateBool('showWaeNeeds', form.showWaeNeeds !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.alerts.waeNeeds.hint" />
              </SettingsField>

              {/* The county chip (USA-CA), off as it ships: where a station is comes from the callbook
                  answers already kept, never a lookup made for the board. Chip only, no alert. */}
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.countyNeeds.label')}</span>
                  <button disabled={locked('showCountyNeeds')}
                    type="button"
                    role="switch"
                    aria-checked={form.showCountyNeeds === true}
                    className={`toggle${form.showCountyNeeds === true ? ' on' : ''}`}
                    onClick={() => updateBool('showCountyNeeds', form.showCountyNeeds !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.alerts.countyNeeds.hint" />
              </SettingsField>

              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.cq.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.alertCq}
                    className={`toggle${form.alertCq ? ' on' : ''}`}
                    onClick={() => updateBool('alertCq', !form.alertCq)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.alerts.cq.hint" />
              </SettingsField>

              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.alerts.potaNewActivation.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.potaNewActivationAlert === true}
                    className={`toggle${form.potaNewActivationAlert === true ? ' on' : ''}`}
                    onClick={() =>
                      updateBool('potaNewActivationAlert', form.potaNewActivationAlert !== true)
                    }
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.alerts.potaNewActivation.hint" />
              </SettingsField>

              {/* The decode alert for a new DXCC, a new grid or a rare grid: its sound and its
                  pop-up (decided at the station, `needed_alert.rs`), on the band the radio is on. Its own
                  switch, and `alertNew` is the only key it writes. */}
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.newAlerts.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.alertNew}
                    className={`toggle${form.alertNew ? ' on' : ''}`}
                    onClick={() => updateBool('alertNew', !form.alertNew)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.alerts.newAlerts.hint" />
              </SettingsField>

              {/* Per-type band scopes, one stored choice each. The Needed boards and the need
                  icons follow them, judging each need on its own band (`needScopeOk`,
                  features/needs.ts); the alert above follows them on the band the radio is on.
                  VHF+ = 6 m and up. Each menu shows and writes its own key and nothing else:
                  they once read Off while the alert was off, though the boards went on following
                  the stored choices, and picking one from there wrote Off into the other two. */}
              <SettingsField as="div">
                <label className="settings-inline-label">
                  <span className="settings-label">{t('settings.alerts.dxcc.label')}</span>
                  <select
                    className="settings-input"
                    value={form.alertDxccBands ?? 'all'}
                    aria-label={t('settings.alerts.dxcc.aria')}
                    onChange={(e) => update('alertDxccBands', e.target.value)}
                  >
                    <option value="off">{t('settings.alerts.scope.off')}</option>
                    <option value="hf">{t('settings.alerts.scope.hf')}</option>
                    <option value="vhf">{t('settings.alerts.scope.vhf')}</option>
                    <option value="all">{t('settings.alerts.scope.all')}</option>
                  </select>
                </label>
                <Help k="settings.alerts.dxcc.hint" />
              </SettingsField>

              <SettingsField as="div">
                <label className="settings-inline-label">
                  <span className="settings-label">{t('settings.alerts.grid.label')}</span>
                  <select
                    className="settings-input"
                    value={form.alertGridBands ?? 'vhf'}
                    aria-label={t('settings.alerts.grid.aria')}
                    onChange={(e) => update('alertGridBands', e.target.value)}
                  >
                    <option value="off">{t('settings.alerts.scope.off')}</option>
                    <option value="hf">{t('settings.alerts.scope.hf')}</option>
                    <option value="vhf">{t('settings.alerts.scope.vhf')}</option>
                    <option value="all">{t('settings.alerts.scope.all')}</option>
                  </select>
                </label>
                <Help k="settings.alerts.grid.hint" />
              </SettingsField>

              <SettingsField as="div">
                <label className="settings-inline-label">
                  <span className="settings-label">{t('settings.alerts.rareGrid.label')}</span>
                  <select
                    className="settings-input"
                    value={form.alertRareGridBands ?? 'vhf'}
                    aria-label={t('settings.alerts.rareGrid.aria')}
                    onChange={(e) => update('alertRareGridBands', e.target.value)}
                  >
                    <option value="off">{t('settings.alerts.scope.off')}</option>
                    <option value="hf">{t('settings.alerts.scope.hf')}</option>
                    <option value="vhf">{t('settings.alerts.scope.vhf')}</option>
                    <option value="all">{t('settings.alerts.scope.all')}</option>
                  </select>
                </label>
                <Help k="settings.alerts.rareGrid.hint" />
              </SettingsField>

              {/* WHERE, not which band (#174). Nothing ticked = every continent and every
                  country alerts, which is exactly what this panel did before the setting
                  existed — so an operator who never opens it notices nothing. */}
              <SettingsField as="div">
                <span className="settings-label">{t('settings.alerts.geo.label')}</span>
                {CONTINENT_CODES.map((code) => (
                  <label className="settings-check" key={code}>
                    <input
                      type="checkbox"
                      checked={(form.alertContinents ?? []).includes(code)}
                      onChange={() => toggleAlertContinent(code)}
                    />
                    <span>{`${continentName(code)} (${code})`}</span>
                  </label>
                ))}
                <Help k="settings.alerts.geo.hint" />
              </SettingsField>

              <SettingsField as="div">
                <label>
                  <span className="settings-label">{t('settings.alerts.geo.entities.label')}</span>
                  <input
                    className="settings-input"
                    type="text"
                    value={alertEntityFilter}
                    placeholder={t('settings.alerts.geo.entities.placeholder')}
                    onChange={(e) => setAlertEntityFilter(e.target.value)}
                  />
                </label>
                {/* Real <option>s, not a datalist — see the `alertEntityFilter` note. Choosing
                    one adds it and clears the filter, so several can be added in a row. */}
                {alertEntityFilter.trim() !== '' && (
                  <select
                    className="settings-input"
                    size={6}
                    value=""
                    aria-label={t('settings.alerts.geo.entities.aria')}
                    onChange={(e) => {
                      if (!e.target.value) return
                      toggleAlertEntity(e.target.value)
                      setAlertEntityFilter('')
                    }}
                  >
                    {alertEntityMatches.map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                )}
                {/* The chosen set, always visible and each one click from gone. A scope whose
                    members are only visible while searching is how "why am I not hearing X"
                    becomes unanswerable. Unticking removes. */}
                {(form.alertEntities ?? []).map((n) => (
                  <label className="settings-check" key={n}>
                    <input
                      type="checkbox"
                      checked
                      onChange={() => toggleAlertEntity(n)}
                    />
                    <span>{n}</span>
                  </label>
                ))}
                <Help k="settings.alerts.geo.entities.hint" />
              </SettingsField>

            </div>
            <div className="settings-watchlist-block">
              <span className="settings-label">{t('settings.alerts.watchlist.label')}</span>
              <WatchlistPanel />
            </div>
          </SettingsSection>

          {/* #637: how the alert sounds and the cues play, in one place: the volume of them all,
              whether each alert beeps with its pop-up, and a tone per sound. Whether a sound is on
              at all stays with its own switch, in Alerts above and in Accessibility. Every control
              reads a settings file without its key as the sounds always were (`setAlertSounds`). */}
          <SettingsSection id="alert-sounds" {...fold('alert-sounds')}>
            <legend>{t('settings.sounds.legend')}</legend>
            <Help k="settings.sounds.note" note />
            {/* What goes out on the air is a warning: on the page, never behind the "?". The longer one, how
                long and how often, is about a file and the voice: it comes as soon as one is chosen, right
                under that sound. Up here it would push the menu in use away and stand out of view. */}
            <p className="settings-note">{t('settings.sounds.onAir')}</p>
            <SoundsOffNote />
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">
                  {t('settings.sounds.volume.label')}{' '}
                  <span className="settings-value">{soundVolumePctOf(form.soundVolumePct)}%</span>
                </span>
                <input
                  className="settings-slider"
                  type="range"
                  min="0"
                  max={String(SOUND_VOLUME_MAX_PCT)}
                  step="5"
                  value={String(soundVolumePctOf(form.soundVolumePct))}
                  onChange={(e) => updateNum('soundVolumePct', Number(e.target.value))}
                  aria-label={t('settings.sounds.volume.aria')}
                />
                <Help k="settings.sounds.volume.hint" />
              </SettingsField>

              {SOUND_BEEP_SWITCHES.map(({ key, sound }) => (
                <div className="settings-field" key={key}>
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.sounds.beep.label', { sound: soundName(sound) })}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form[key] !== false}
                      className={`toggle${form[key] !== false ? ' on' : ''}`}
                      onClick={() => updateBool(key, form[key] === false)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                </div>
              ))}

              {/* The <option> VALUES are the persisted tones; only the labels are prose. Standard
                  is stored as no entry, so a file that never chose a tone stays as it was. A sound of
                  the operator's own shows its file, and like a spoken one can be heard with Test. */}
              {setAtStation('soundFiles')}
              {SOUND_IDS.map((sound) => {
                const name = soundName(sound)
                const label = t('settings.sounds.tone.label', { sound: name })
                const choice = soundChoiceOf(sound, form.soundTones?.[sound])
                const file = form.soundFiles?.[sound] || null
                const own: SoundChoice[] = canSpeak(sound) ? ['file', 'voice'] : ['file']
                const option = (tone: SoundChoice) => (
                  <option key={tone} value={tone} disabled={tone === 'file' && !soundFilesHere}>
                    {toneName(tone)}
                  </option>
                )
                return (
                  <div className="settings-field" key={sound}>
                    <label className="settings-inline-label">
                      <span className="settings-label">{label}</span>
                      <select
                        className="settings-input alert-sound-menu"
                        value={choice}
                        aria-label={label}
                        onChange={(e) => updateSoundTone(sound, soundChoiceOf(sound, e.target.value))}
                      >
                        {SOUND_TONES.map(option)}
                        {driving ? <optgroup label={t('settings.sounds.tone.standardHere')}>{own.map(option)}</optgroup> : own.map(option)}
                      </select>
                    </label>
                    {driving && (choice === 'file' || choice === 'voice') && (
                      <span className="settings-hint" data-standard-here="">{t('settings.sounds.tone.standardHere')}</span>
                    )}
                    {(choice === 'voice' || (choice === 'file' && soundFilesHere)) && (
                      <span className="js8-sound-file">
                        {choice === 'file' && (
                          <>
                            <span className="js8-sound-file-name" title={file ?? undefined}>
                              {file ? js8SoundFileName(file) : t('settings.sounds.file.none')}
                            </span>
                            <button
                              type="button"
                              className="settings-refresh"
                              data-setting="soundFiles"
                              onClick={() =>
                                void pickJs8SoundFile().then((path) => {
                                  if (path) updateSoundFile(sound, path)
                                })
                              }
                              aria-label={t('settings.js8.sound.file.choose.aria', { event: name })}
                              title={t('settings.js8.sound.file.choose.title')}
                            >
                              {t('settings.js8.sound.file.choose.label')}
                            </button>
                          </>
                        )}
                        {(choice === 'voice' || file) && (
                          <button
                            type="button"
                            className="settings-refresh"
                            onClick={() =>
                              void testOwnSound(sound, choice === 'file' ? file : null, soundVolumePctOf(form.soundVolumePct) / 100)
                            }
                            aria-label={t('settings.js8.sound.test.aria', { event: name })}
                            title={t('settings.js8.sound.test.title')}
                          >
                            {t('settings.js8.sound.test.label')}
                          </button>
                        )}
                      </span>
                    )}
                    {sound === firstOwnSound && <p className="settings-note">{t('settings.sounds.ownOnAir')}</p>}
                  </div>
                )
              })}
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.accessibility.txRxEarcon.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.soundTxState ?? false}
                    className={`toggle${form.soundTxState ? ' on' : ''}`}
                    onClick={() => updateBool('soundTxState', !form.soundTxState)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.accessibility.txRxEarcon.hint" />
              </SettingsField>
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.accessibility.decodeTick.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.soundDecodeTick ?? false}
                    className={`toggle${form.soundDecodeTick ? ' on' : ''}`}
                    onClick={() => updateBool('soundDecodeTick', !form.soundDecodeTick)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.accessibility.decodeTick.hint" />
              </SettingsField>
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.accessibility.cwTurnSound.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.soundCwTurn ?? false}
                    className={`toggle${form.soundCwTurn ? ' on' : ''}`}
                    onClick={() => updateBool('soundCwTurn', !form.soundCwTurn)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.accessibility.cwTurnSound.hint" />
              </SettingsField>
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.accessibility.logPromptSound.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.soundLogPrompt ?? false}
                    className={`toggle${form.soundLogPrompt ? ' on' : ''}`}
                    onClick={() => updateBool('soundLogPrompt', !form.soundLogPrompt)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.accessibility.logPromptSound.hint" />
              </SettingsField>
            </div>
          </SettingsSection>
          </>
    </>
  )
}
