// Settings ▸ Phone, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import type { Settings } from '../types'
import { t } from '../i18n'
import type { FieldKey } from './settingsPanelShared'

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
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  audioLabel: (name: string, kind: "input" | "output") => string
}

export function SettingsPhoneTab({
  form,
  audio,
  fold,
  cards,
  update,
  setForm,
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
          <fieldset className="settings-section" id="settings-phone" {...fold('phone')} {...cards('phone')}>
            <legend>{t('settings.phone.legend')}</legend>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.phone.mode.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.phone.mode.label')}</span>
                <select
                  className="settings-input"
                  value={form.phoneMode}
                  onChange={(e) => update('phoneMode', e.target.value)}
                >
                  <option value="ssb">{t('settings.phone.mode.ssb')}</option>
                  <option value="fm">{t('settings.phone.mode.fm')}</option>
                </select>
                <span className="settings-hint">{t('settings.phone.mode.hint')}</span>
              </label>

              {form.phoneMode === 'fm' && (
                <>
                  <label className="settings-field">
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
                    <span className="settings-hint">{t('settings.phone.shift.hint')}</span>
                  </label>

                  <label className="settings-field">
                    <span className="settings-label">{t('settings.phone.ctcss.label')}</span>
                    <select
                      className="settings-input"
                      value={String(form.ctcssToneHz)}
                      onChange={(e) =>
                        setForm((p) => (p ? { ...p, ctcssToneHz: Number(e.target.value) } : p))
                      }
                    >
                      <option value="0">{t('settings.phone.ctcss.off')}</option>
                      {CTCSS_TONES.map((tone) => (
                        <option key={tone} value={String(tone)}>
                          {tone.toFixed(1)} {UNIT_HZ}
                        </option>
                      ))}
                    </select>
                    <span className="settings-hint">{t('settings.phone.ctcss.hint')}</span>
                  </label>
                </>
              )}
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.phone.mic.title')}</span>
              <label className="settings-field">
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
                <span className="settings-hint">{t('settings.phone.voiceMic.hint')}</span>
              </label>
              <span className="settings-hint">{t('settings.phone.mic.hint')}</span>
            </div>
          </fieldset>
    </>
  )
}
