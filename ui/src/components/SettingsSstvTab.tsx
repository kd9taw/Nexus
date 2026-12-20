// Settings ▸ SSTV, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import type { Settings } from '../types'
import { t } from '../i18n'
import { T } from '../i18n/T'
import type { FieldKey } from './settingsPanelShared'
// The SSTV default-mode picker's rows. A pure module — importing them from SstvView would drag
// the cockpit's canvas/waterfall/api surface into every SettingsPanel test's `../api` mock.
import { FSK_ID_SECONDS_LABEL, SSTV_TX_MODES, TX_MODE_GROUPS } from '../sstvModes'

/**
 * The FCC rule the SSTV callsign burn-in satisfies. A citation is an address into a legal
 * text — the same in every language, and a decimal comma in it would name a different rule.
 */
const SSTV_ID_RULE = '§97.119(b)(4)'

/** The ISS SSTV downlink, in MHz. A dial reading: formatted invariantly, never written into
 *  a sentence (`i18n/index.ts`, the invariant-token rule). */
const ISS_SSTV_MHZ = 145.8
/** 20 m's SSTV calling frequency and its band, where the SSTV screen tunes on opening from an HF
 *  band with no SSTV channel (#451). Dial readings and band names, interpolated into the hint. */
const SSTV_20M_MHZ = 14.23
const SSTV_20M_BAND = '20m'

interface SettingsSstvTabProps {
  markDirty: () => void
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  cards: (sectionId: string) => { "data-cards"?: "true"; }
  locked: (key: FieldKey) => boolean
  form: Settings
  updateBool: (key: FieldKey, value: boolean) => void
  update: (key: FieldKey, raw: string) => void
}

export function SettingsSstvTab({
  markDirty,
  setForm,
  fold,
  cards,
  locked,
  form,
  updateBool,
  update,
}: SettingsSstvTabProps) {
  // SSTV drive, stored as a PERCENT (unlike the caps above, which are 0–1 fractions) because
  // the control it seeds is a percent slider. Blank = null = never touch the rig's power, which
  // is the shipped behaviour — `updateNum` cannot express that state, it would store 0.
  const updateSstvTxPower = (pct: string) => {
    markDirty()
    const t = pct.trim()
    const n = t === '' ? null : Math.min(100, Math.max(0, Math.round(Number(t))))
    setForm((prev) =>
      prev
        ? { ...prev, sstvTxPowerPct: t !== '' && !Number.isFinite(n as number) ? prev.sstvTxPowerPct : n }
        : prev,
    )
  }

  return (
    <>
          {/* ---- SSTV — what the SSTV screen starts on, and the ISS pass auto-arm. The ISS
               switch used to live in Rig & CAT, where nothing about it is a rig model, port,
               baud, framing or keying; it is here now, beside the rest of SSTV. ---- */}
          <fieldset className="settings-section" id="settings-sstv" {...fold('sstv')} {...cards('sstv')}>
            <legend>{t('settings.sstv.legend')}</legend>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.sstv.receiving.title')}</span>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.sstv.rxAutoArm.label')}</span>
                  <button disabled={locked('sstvRxAutoArm')}
                    type="button"
                    role="switch"
                    // ⚠️ `!== false`, not `!!` — the default is ON, so an absent key reads as on.
                    aria-checked={form.sstvRxAutoArm !== false}
                    className={`toggle${form.sstvRxAutoArm !== false ? ' on' : ''}`}
                    onClick={() => updateBool('sstvRxAutoArm', form.sstvRxAutoArm === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.sstv.rxAutoArm.hint')}</span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.sstv.tuneOnOpen.label')}</span>
                  <button disabled={locked('sstvTuneOnOpen')}
                    type="button"
                    role="switch"
                    aria-checked={form.sstvTuneOnOpen === true}
                    className={`toggle${form.sstvTuneOnOpen === true ? ' on' : ''}`}
                    onClick={() => updateBool('sstvTuneOnOpen', form.sstvTuneOnOpen !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.sstv.tuneOnOpen.hint', { freq: SSTV_20M_MHZ.toFixed(3), band: SSTV_20M_BAND })}</span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.sstv.issAutoArm.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.issSstvAutoArm}
                    className={`toggle${form.issSstvAutoArm ? ' on' : ''}`}
                    onClick={() => updateBool('issSstvAutoArm', !form.issSstvAutoArm)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                {/* The ISS downlink is a dial reading, so it is interpolated as a value and
                    never written inside the sentence (the invariant-token rule). */}
                <span className="settings-hint">
                  {t('settings.sstv.issAutoArm.hint', { freq: ISS_SSTV_MHZ.toFixed(3) })}
                </span>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">
                {t('settings.sstv.transmitting.title')}
              </span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.sstv.txMode.label')}</span>
                <select
                  className="settings-input"
                  value={form.sstvDefaultTxMode ?? 'auto'}
                  onChange={(e) => update('sstvDefaultTxMode', e.target.value)}
                >
                  <option value="auto">{t('settings.sstv.txMode.auto')}</option>
                  {TX_MODE_GROUPS.map((g) => (
                    <optgroup key={g} label={g}>
                      {SSTV_TX_MODES.filter((m) => m.group === g).map((m) => (
                        <option key={m.slug} value={m.slug}>
                          {m.name} · ≈{m.seconds}s · {m.width}×{m.height}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <span className="settings-hint">
                  <T k="settings.sstv.txMode.hint" tags={{ b: <strong /> }} />
                </span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.sstv.txPower.label')}</span>
                <span className="settings-input-row">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    inputMode="numeric"
                    placeholder="—"
                    value={form.sstvTxPowerPct == null ? '' : String(form.sstvTxPowerPct)}
                    onChange={(e) => updateSstvTxPower(e.target.value)}
                    aria-label={t('settings.sstv.txPower.aria')}
                  />
                  <span>%</span>
                </span>
                <span className="settings-hint">{t('settings.sstv.txPower.hint')}</span>
              </label>
              {/* The FSK callsign burst. A TRANSMIT-PATH control, and it ships OFF: it
                  adds about a second of key-down to every picture, which an operator
                  running a long mode near their TX watchdog has a right not to be given
                  by an upgrade. It does not replace the callsign burned into the
                  picture — that is what the note below this group is about — it rides
                  alongside it, for the stations whose software reads the trailer. */}
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.sstv.fskId.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    disabled={locked('sstvTxFskId')}
                    aria-checked={form.sstvTxFskId === true}
                    className={`toggle${form.sstvTxFskId === true ? ' on' : ''}`}
                    onClick={() => updateBool('sstvTxFskId', form.sstvTxFskId !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {t('settings.sstv.fskId.hint', { seconds: FSK_ID_SECONDS_LABEL })}
                </span>
              </div>
            </div>
            {/* Not a control — the answer to the question this section otherwise invites. The
                plate is drawn in Rust before encoding so no webview path can bypass it, and its
                geometry is derived from the demodulator's own window lengths, not chosen. */}
            <p className="settings-note">
              {t('settings.sstv.callsignNote', { rule: SSTV_ID_RULE })}
            </p>
          </fieldset>
    </>
  )
}
