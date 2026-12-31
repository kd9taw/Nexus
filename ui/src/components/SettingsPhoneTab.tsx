// Settings ▸ Phone, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import type { Settings } from '../types'
import { SettingsSection } from './SettingsSection'
import { t } from '../i18n'
import type { FieldKey } from './settingsPanelShared'
import { Help, SettingsField } from './SettingsHelp'

// Standard EIA CTCSS (PL) tones, Hz — for the FM repeater-access tone picker.
const CTCSS_TONES = [
  67.0, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4, 100.0, 103.5, 107.2,
  110.9, 114.8, 118.8, 123.0, 127.3, 131.8, 136.5, 141.3, 146.2, 151.4, 156.7, 162.2,
  167.9, 173.8, 179.9, 186.2, 192.8, 203.5, 210.7, 218.1, 225.7, 233.6, 241.8, 250.3,
]

const UNIT_HZ = 'Hz'

interface SettingsPhoneTabProps {
  form: Settings
  audio: { input: string[]; output: string[]; }
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  cards: (sectionId: string) => { "data-cards"?: "true"; }
  update: (key: FieldKey, raw: string) => void
  updateBool: (key: FieldKey, value: boolean) => void
  audioLabel: (name: string, kind: "input" | "output") => string
}

export function SettingsPhoneTab({
  form,
  audio,
  fold,
  cards,
  update,
  updateBool,
  audioLabel,
}: SettingsPhoneTabProps) {
  // Voice-mic device picker: the enumerated INPUT list (it's a microphone), keeping the
  // saved selection visible even if it's since disappeared.
  const voiceMicOptions = form.voiceMicDevice && !audio.input.includes(form.voiceMicDevice)
    ? [form.voiceMicDevice, ...audio.input]
    : audio.input

  return (
    <>
          {/* ---- Phone (SSB / FM) ----
               MIGRATED to the string catalog (i18n/hardcoded-strings.test.ts) with the CW tab
               and the rest of the per-mode sections. The <select> VALUES are persisted tokens
               and stay here, as do the CTCSS tones and their unit. */}
          <SettingsSection id="phone" {...fold('phone')} {...cards('phone')}>
            <legend>{t('settings.phone.legend')}</legend>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.phone.mode.title')}</span>
              <SettingsField>
                <span className="settings-label">{t('settings.phone.mode.label')}</span>
                <select
                  className="settings-input"
                  value={form.phoneMode}
                  onChange={(e) => update('phoneMode', e.target.value)}
                >
                  <option value="ssb">{t('settings.phone.mode.ssb')}</option>
                  <option value="fm">{t('settings.phone.mode.fm')}</option>
                </select>
                <Help k="settings.phone.mode.hint" />
              </SettingsField>

              {form.phoneMode === 'fm' && (
                <>
                  <SettingsField>
                    <span className="settings-label">{t('settings.phone.shift.label')}</span>
                    <select
                      className="settings-input"
                      value={form.rptrShift}
                      onChange={(e) => update('rptrShift', e.target.value)}
                    >
                      <option value="simplex">{t('settings.phone.shift.simplex')}</option>
                      <option value="plus">{t('settings.phone.shift.plus')}</option>
                      <option value="minus">{t('settings.phone.shift.minus')}</option>
                    </select>
                    <Help k="settings.phone.shift.hint" />
                  </SettingsField>

                  <SettingsField>
                    <span className="settings-label">{t('settings.phone.ctcss.label')}</span>
                    <select
                      className="settings-input"
                      value={String(form.ctcssToneHz)}
                      onChange={(e) => update('ctcssToneHz', e.target.value)}
                    >
                      <option value="0">{t('settings.phone.ctcss.off')}</option>
                      {CTCSS_TONES.map((tone) => (
                        <option key={tone} value={String(tone)}>
                          {tone.toFixed(1)} {UNIT_HZ}
                        </option>
                      ))}
                    </select>
                    <Help k="settings.phone.ctcss.hint" />
                  </SettingsField>
                </>
              )}
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.phone.mic.title')}</span>
              <SettingsField>
                <span className="settings-label">{t('settings.phone.voiceMic.label')}</span>
                <select
                  className="settings-input"
                  value={form.voiceMicDevice ?? ''}
                  onChange={(e) => update('voiceMicDevice', e.target.value)}
                >
                  <option value="">{t('settings.phone.voiceMic.default')}</option>
                  {voiceMicOptions.map((d) => (
                    <option key={d} value={d}>
                      {audioLabel(d, 'input')}
                    </option>
                  ))}
                </select>
                <Help k="settings.phone.voiceMic.hint" />
              </SettingsField>
              <SettingsField>
                <span className="settings-label">{t('settings.phone.radev2Level.label')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.radev2MicLevel ?? true}
                  className={`toggle${(form.radev2MicLevel ?? true) ? ' on' : ''}`}
                  onClick={() => updateBool('radev2MicLevel', !(form.radev2MicLevel ?? true))}
                  aria-label={t('settings.phone.radev2Level.label')}
                >
                  <span className="toggle-knob" />
                </button>
                <Help k="settings.phone.radev2Level.hint" />
              </SettingsField>
              <Help k="settings.phone.mic.hint" />
            </div>
          </SettingsSection>
    </>
  )
}
