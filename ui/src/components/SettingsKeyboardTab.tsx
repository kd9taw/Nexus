// Settings ▸ Keyboard (RTTY, PSK), drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import type { Settings } from '../types'
import { flexClientServes } from '../features/dax'
import { t } from '../i18n'
import { T } from '../i18n/T'
import {
  SERIAL_LINE_RTS,
  RTTY_LOW_TONE_HZ_DEFAULT,
  RTTY_LOW_TONE_HZ_MAX,
  RTTY_LOW_TONE_HZ_MIN,
  validLowTone,
} from './settingsPanelShared'
import type { FieldKey } from './settingsPanelShared'

/**
 * The RTTY Auto-call timing bounds and the values the controls ship carrying (#304).
 *
 * ⚠️ **A SECOND COPY OF A NUMBER THE ENGINE ALSO HOLDS**, and the reason it is exported is that
 * a copy nothing checks is a copy that drifts. `Settings::rtty_seq_config` clamps to exactly
 * these bounds and `SeqConfig::default` is exactly these defaults;
 * `SettingsPanel.rttyauto.test.tsx` reads the Rust source and fails if the two ever disagree.
 * Widening only the input's `max` would otherwise produce a box that accepts a number the
 * sequencer silently refuses — a control that looks like it worked and did nothing.
 */
export const RTTY_AUTO_LISTEN_SECS_MIN = 5
export const RTTY_AUTO_LISTEN_SECS_MAX = 120
export const RTTY_AUTO_LISTEN_SECS_DEFAULT = 30
export const RTTY_AUTO_REPEATS_MIN = 1
export const RTTY_AUTO_REPEATS_MAX = 10
export const RTTY_AUTO_REPEATS_DEFAULT = 3

const SIDEBAND_USB = 'USB'

interface SettingsKeyboardTabProps {
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  cards: (sectionId: string) => { "data-cards"?: "true"; }
  locked: (key: FieldKey) => boolean
  form: Settings
  updateBool: (key: FieldKey, value: boolean) => void
  macroCountField: (field: 'cwMacroCount' | 'rttyMacroCount' | 'pskMacroCount') => JSX.Element | null
  update: (key: FieldKey, raw: string) => void
  setAtStation: (key: FieldKey) => JSX.Element | null
  thisRadio: () => JSX.Element | null
  updateNum: (key: FieldKey, value: number) => void
  lowToneText: string | null
  setLowToneText: React.Dispatch<React.SetStateAction<string | null>>
}

export function SettingsKeyboardTab({
  fold,
  cards,
  locked,
  form,
  updateBool,
  macroCountField,
  update,
  setAtStation,
  thisRadio,
  updateNum,
  lowToneText,
  setLowToneText,
}: SettingsKeyboardTabProps) {
  // The radio's own RTTY mode on Nexus's tones: only Nexus's own Flex client, keying by CAT, can
  // set the radio's mark and check it before a key (`Settings::rtty_radio_mode`). A saved "rtty"
  // on any other radio runs, and reads here, as LSB.
  const radioRtty = flexClientServes(form) && form.pttMethod === 'cat'
  const afskSide =
    form.rttyAfskSideband === 'usb'
      ? 'usb'
      : radioRtty && form.rttyAfskSideband === 'rtty'
        ? 'rtty'
        : 'lsb'
  return (
    <>
          {/* ---- RTTY — keying backend + signal parameters (TX + RX demod both) ---- */}
          <fieldset className="settings-section" id="settings-rtty" {...fold('rtty')} {...cards('rtty')}>
            <legend>{t('settings.rtty.legend')}</legend>
            {/* The settings this section keeps outside its named groups: one card, not one per field. */}
            <div className="settings-cardrun">
            {/* RTTY was the ONLY decode mode without an auto-arm — PSK, APRS and SSTV all arm on
                entering their view, and RTTY's decoder only ever started from the Arm RX button
                inside a hideable pane. That is very likely what the "RTTY is not decoding"
                reports were. Same opt-out shape as PSK's, default ON. */}
            <div className="settings-field">
              <label className="settings-toggle">
                <span className="settings-label">{t('settings.rtty.rxAutoArm.label')}</span>
                <button disabled={locked('rttyRxAutoArm')}
                  type="button"
                  role="switch"
                  // ⚠️ `!== false`, not `!!` — the default is ON, so an absent key reads as on.
                  aria-checked={form.rttyRxAutoArm !== false}
                  className={`toggle${form.rttyRxAutoArm !== false ? ' on' : ''}`}
                  onClick={() => updateBool('rttyRxAutoArm', form.rttyRxAutoArm === false)}
                >
                  <span className="toggle-knob" />
                </button>
              </label>
              <span className="settings-hint">{t('settings.rtty.rxAutoArm.hint')}</span>
            </div>
            {macroCountField('rttyMacroCount')}
            {/* Every over on its own line — default ON, so `!== false` like the auto-arm above.
                The engine applies it (`Engine::rtty_enqueue`), for every way an over is sent. */}
            <div className="settings-field">
              <label className="settings-toggle">
                <span className="settings-label">{t('settings.rtty.overNewlines.label')}</span>
                <button disabled={locked('rttyOverNewlines')}
                  type="button"
                  role="switch"
                  aria-checked={form.rttyOverNewlines !== false}
                  className={`toggle${form.rttyOverNewlines !== false ? ' on' : ''}`}
                  onClick={() => updateBool('rttyOverNewlines', form.rttyOverNewlines === false)}
                >
                  <span className="toggle-knob" />
                </button>
              </label>
              <span className="settings-hint">{t('settings.rtty.overNewlines.hint')}</span>
            </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.rtty.keying.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.rtty.backend.label')}</span>
                <select disabled={locked('rttyBackend')} data-setting="rttyBackend"
                  className="settings-input"
                  value={form.rttyBackend ?? 'afsk'}
                  onChange={(e) => update('rttyBackend', e.target.value)}
                >
                  <option value="afsk">{t('settings.rtty.backend.afsk')}</option>
                  <option value="fsk">{t('settings.rtty.backend.fsk')}</option>
                </select>
                {setAtStation('rttyBackend')}
                {thisRadio()}
                <span className="settings-hint">
                  <T k="settings.rtty.backend.hint" tags={{ b: <strong /> }} />
                </span>
              </label>
              {form.rttyBackend !== 'fsk' && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.rtty.afskSideband.label')}</span>
                  <select
                    className="settings-input"
                    value={afskSide}
                    onChange={(e) => update('rttyAfskSideband', e.target.value)}
                  >
                    <option value="lsb">{t('settings.rtty.afskSideband.lsb')}</option>
                    <option value="usb">{SIDEBAND_USB}</option>
                    {radioRtty && <option value="rtty">{t('settings.rtty.afskSideband.radio')}</option>}
                  </select>
                  <span className="settings-hint">
                    {afskSide === 'rtty'
                      ? t('settings.rtty.afskSideband.radioHint')
                      : t('settings.rtty.afskSideband.hint')}
                  </span>
                </label>
              )}
              {form.rttyBackend === 'fsk' && (
                <>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.rtty.fskPort.label')}</span>
                    <input disabled={locked('rttyFskPort')} data-setting="rttyFskPort"
                      className="settings-input"
                      type="text"
                      value={form.rttyFskPort ?? ''}
                      placeholder={t('settings.rtty.fskPort.placeholder')}
                      onChange={(e) => update('rttyFskPort', e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {setAtStation('rttyFskPort')}
                    <span className="settings-hint">{t('settings.rtty.fskPort.hint')}</span>
                  </label>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.rtty.fskLine.label')}</span>
                    <select disabled={locked('rttyFskLine')} data-setting="rttyFskLine"
                      className="settings-input"
                      value={form.rttyFskLine ?? 'dtr'}
                      onChange={(e) => update('rttyFskLine', e.target.value)}
                    >
                      <option value="dtr">{t('settings.rtty.fskLine.dtr')}</option>
                      <option value="rts">{SERIAL_LINE_RTS}</option>
                    </select>
                    {setAtStation('rttyFskLine')}
                    <span className="settings-hint">{t('settings.rtty.fskLine.hint')}</span>
                  </label>
                </>
              )}
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.rtty.signal.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.rtty.baud.label')}</span>
                <select
                  className="settings-input"
                  value={String(form.rttyBaud ?? 45.45)}
                  onChange={(e) => updateNum('rttyBaud', Number(e.target.value))}
                >
                  <option value="45.45">{t('settings.rtty.baud.hf')}</option>
                  <option value="50">{t('settings.rtty.baud.eu')}</option>
                  <option value="75">{t('settings.rtty.baud.vhf')}</option>
                </select>
                <span className="settings-hint">{t('settings.rtty.baud.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.rtty.shift.label')}</span>
                {/* 425 and 850 are rows with nothing in them but the shift itself — no prose
                    to translate, so they stay written here. */}
                <select
                  className="settings-input"
                  value={String(form.rttyShiftHz ?? 170)}
                  onChange={(e) => updateNum('rttyShiftHz', Number(e.target.value))}
                >
                  <option value="170">{t('settings.rtty.shift.hf')}</option>
                  <option value="425">425</option>
                  <option value="850">850</option>
                </select>
                <span className="settings-hint">{t('settings.rtty.shift.hint')}</span>
              </label>
              {/* The saved tone pair, by its LOW tone: which of the two is mark swaps with the
                  sideband and Reverse, so a "mark" box would mean different tones on different
                  rigs. Offered on true FSK too — the decoder still listens on the pair. The
                  engine clamps the pair's centre into 300–3700 Hz, as a waterfall net is. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.rtty.lowTone.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min={RTTY_LOW_TONE_HZ_MIN}
                  max={RTTY_LOW_TONE_HZ_MAX}
                  step={5}
                  value={lowToneText ?? String(validLowTone(form.rttyLowToneHz ?? RTTY_LOW_TONE_HZ_DEFAULT))}
                  onChange={(e) => {
                    // Cleared, junk or out of range: shown while typing, never stored — the form
                    // keeps the last valid tone, and leaving the box shows it again.
                    const raw = e.target.value
                    setLowToneText(raw)
                    const n = Number(raw)
                    if (raw.trim() !== '' && validLowTone(n) === n) updateNum('rttyLowToneHz', n)
                  }}
                  onBlur={() => setLowToneText(null)}
                />
                <span className="settings-hint">{t('settings.rtty.lowTone.hint')}</span>
              </label>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.rtty.reverse.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.rttyReverse === true}
                    className={`toggle${form.rttyReverse === true ? ' on' : ''}`}
                    onClick={() => updateBool('rttyReverse', form.rttyReverse !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.rtty.reverse.hint')}</span>
              </div>
            </div>
            {/* AUTO CALL (#304). The reporter asked for "cq, 15s rx, cq" and the cadence
                already existed — the RTTY cockpit's Auto call button — with its listen window
                welded shut at the sequencer's 30 s default. These two are that constant, opened
                up. They are an ADJUSTMENT, not a prerequisite: the boxes ship carrying the
                behaviour Auto call already had, so an operator who never comes here loses
                nothing, which is why neither is a placeholder over an empty field.

                The ranges are the ones `Settings::rtty_seq_config` clamps to, and the clamp is
                there as well as here because this form is not the only writer — a hand-edited
                settings.json and a Remote write-back reach the sequencer without passing a
                number box. Under 5 s the machine transmits over the reply it just asked for. */}
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.rtty.autoCall.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.rtty.autoListen.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min={RTTY_AUTO_LISTEN_SECS_MIN}
                  max={RTTY_AUTO_LISTEN_SECS_MAX}
                  step={1}
                  value={String(form.rttyAutoListenSecs ?? RTTY_AUTO_LISTEN_SECS_DEFAULT)}
                  onChange={(e) => updateNum('rttyAutoListenSecs', Number(e.target.value))}
                />
                <span className="settings-hint">
                  <T k="settings.rtty.autoListen.hint" tags={{ b: <strong /> }} />
                </span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.rtty.autoRepeats.label')}</span>
                <input disabled={locked('rttyAutoRepeats')} data-setting="rttyAutoRepeats"
                  className="settings-input"
                  type="number"
                  min={RTTY_AUTO_REPEATS_MIN}
                  max={RTTY_AUTO_REPEATS_MAX}
                  step={1}
                  value={String(form.rttyAutoRepeats ?? RTTY_AUTO_REPEATS_DEFAULT)}
                  onChange={(e) => updateNum('rttyAutoRepeats', Number(e.target.value))}
                />
                {setAtStation('rttyAutoRepeats')}
                <span className="settings-hint">
                  <T k="settings.rtty.autoRepeats.hint" tags={{ b: <strong /> }} />
                </span>
              </label>
            </div>
          </fieldset>
          {/* ---- PSK — receive-only this phase (Keyboard Modes Phase 1). ONE deliberate
               setting: the auto-arm opt-out. PSK31 must work with ZERO configuration —
               open the screen, click a trace, read the text — so everything else
               (netted frequency, AFC, squelch) is cockpit/decoder state, not schema. ---- */}
          <fieldset className="settings-section" id="settings-psk" {...fold('psk')} {...cards('psk')}>
            <legend>{t('settings.psk.legend')}</legend>
            {/* The settings this section keeps outside its named groups: one card, not one per field. */}
            <div className="settings-cardrun">
            <div className="settings-field">
              <label className="settings-toggle">
                <span className="settings-label">{t('settings.psk.rxAutoArm.label')}</span>
                <button disabled={locked('pskRxAutoArm')}
                  type="button"
                  role="switch"
                  // ⚠️ `!== false`, not `!!` — the default is ON, so an absent key reads as on.
                  aria-checked={form.pskRxAutoArm !== false}
                  className={`toggle${form.pskRxAutoArm !== false ? ' on' : ''}`}
                  onClick={() => updateBool('pskRxAutoArm', form.pskRxAutoArm === false)}
                >
                  <span className="toggle-knob" />
                </button>
              </label>
              <span className="settings-hint">{t('settings.psk.rxAutoArm.hint')}</span>
            </div>
            {macroCountField('pskMacroCount')}
            {/* JTTY — WSJT-X's keyboard mode, the Keyboard section's other modem, so its one
                setting lives in this section (placed here while the Digital tab was at its section ceiling). Its F Tol
                is kept too, but by the JTTY cockpit, its one writer — never by this form. */}
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.jtty.title')}</span>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.jtty.rxAutoArm.label')}</span>
                  <button disabled={locked('jttyRxAutoArm')}
                    type="button"
                    role="switch"
                    // `!== false`, as PSK's: the default is ON, so an absent key reads as on.
                    aria-checked={form.jttyRxAutoArm !== false}
                    className={`toggle${form.jttyRxAutoArm !== false ? ' on' : ''}`}
                    onClick={() => updateBool('jttyRxAutoArm', form.jttyRxAutoArm === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.jtty.rxAutoArm.hint')}</span>
              </div>
            </div>
          </fieldset>
    </>
  )
}
