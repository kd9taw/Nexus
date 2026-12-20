// Settings ▸ CW, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import type { Settings } from '../types'
import { t } from '../i18n'
import { T } from '../i18n/T'
import type { EsmRoleMap } from '../features/esmRoles'
import { macroCount, macroKeyCaption } from '../features/macroSets'
import { macroSlotName } from '../features/macroSlotWords'
import { cwVisibleMacros } from '../features/cwMacros'
import { SERIAL_LINE_RTS } from './settingsPanelShared'
import type { FieldKey } from './settingsPanelShared'

/** The CW F1 macro's role, which is the Q-code that key sends — same category as
 *  `MACRO_SET_QSO`, and the reason it sits beside it rather than in the catalog. */
const MACRO_SET_CQ = 'CQ'

interface SettingsCwTabProps {
  markDirty: () => void
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  cwProfiles: { name: string; macros: { key: string; label: string; text: string; }[]; esmRoles?: EsmRoleMap; }[]
  activeCwIdx: number
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  cards: (sectionId: string) => { "data-cards"?: "true"; }
  locked: (key: FieldKey) => boolean
  form: Settings
  update: (key: FieldKey, raw: string) => void
  setAtStation: (key: FieldKey) => JSX.Element | null
  thisRadio: () => JSX.Element | null
  catCwUnprovenModels: number[]
  catCwNoMorseModels: number[]
  updateNum: (key: FieldKey, value: number) => void
  updateBool: (key: FieldKey, value: boolean) => void
  macroCountField: (field: 'cwMacroCount' | 'rttyMacroCount' | 'pskMacroCount') => JSX.Element | null
  activeCwMacros: { key: string; label: string; text: string; }[]
}

export function SettingsCwTab({
  markDirty,
  setForm,
  cwProfiles,
  activeCwIdx,
  fold,
  cards,
  locked,
  form,
  update,
  setAtStation,
  thisRadio,
  catCwUnprovenModels,
  catCwNoMorseModels,
  updateNum,
  updateBool,
  macroCountField,
  activeCwMacros,
}: SettingsCwTabProps) {
  // Macros are edited as comma-separated text per context; commit on change.
  // CW F-key macro editor. Empty/unset = the cockpit's built-in defaults; "Customize"
  // seeds the editor from them so the operator tweaks rather than starts blank.
  // The Guided copilot recommends the next F-key by ROLE (CQ → answer → report → 73):
  // customization changes the TEXT each key sends, never the key's job — so the
  // recommended-key highlight and the auto call fill (!) keep working for everyone.
  // The ROLE table moved to the catalog with the CW tab's editor, as the comment
  // that stood here said it would. A role says what the key is FOR, which is prose — except
  // F1's, which is the Q-code the key sends and stays a token beside `MACRO_SET_QSO`.
  //
  // ⚠️ `CW_MACRO_DEFAULTS` DID NOT MOVE AND MUST NOT. It is SEED DATA: the moment "Customize"
  // is pressed these labels are written into `settings.json` as the operator's own macro set,
  // so a translated label is a translated PERSISTED value, stale the day the locale changes.
  // Its `text` is macro tokens ({MYCALL}, {RST}) and was never translatable in any language.
  const CW_MACRO_ROLES: Record<string, string> = {
    F1: MACRO_SET_CQ,
    F2: t('settings.cw.macros.role.answer'),
    F3: t('settings.cw.macros.role.report'),
    F4: t('settings.cw.macros.role.signOff'),
    F5: t('settings.cw.macros.role.myCall'),
    F6: t('settings.cw.macros.role.hisCall'),
    F7: t('settings.cw.macros.role.askRepeat'),
    F8: t('settings.cw.macros.role.query'),
  }
  const CW_MACRO_DEFAULTS: { key: string; label: string; text: string }[] = [
    { key: 'F1', label: 'CQ', text: 'CQ CQ DE {MYCALL} {MYCALL} K' },
    { key: 'F2', label: 'Call', text: '! DE {MYCALL} {MYCALL} K' },
    { key: 'F3', label: 'Reply', text: '! DE {MYCALL} UR {RST} {RST} NAME {NAME} {NAME} HW? KN' },
    { key: 'F4', label: '73', text: '! DE {MYCALL} TU 73 SK' },
    { key: 'F5', label: 'My Call', text: '{MYCALL}' },
    { key: 'F6', label: 'His Call', text: '! ' },
    { key: 'F7', label: 'AGN', text: 'AGN AGN' },
    { key: 'F8', label: '?', text: '? ' },
  ]

  const selectCwProfile = (i: number) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, macros: { ...prev.macros, activeCwProfile: i } } : prev))
  }
  const addCwProfile = () => {
    // The suggested name is a DISPLAY label, not seed data in the `CW_MACRO_DEFAULTS` sense:
    // profiles are keyed by index everywhere, nothing reads the name back, and the same entry
    // is what the picker falls back to for a profile with no name at all.
    const name = window
      .prompt(
        t('settings.cw.macros.profiles.addPrompt'),
        t('settings.cw.macros.profiles.unnamed', { n: cwProfiles.length + 1 }),
      )
      ?.trim()
    if (!name) return
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const list = prev.macros.cwProfiles ?? []
      const cur = list[prev.macros.activeCwProfile ?? 0]?.macros ?? []
      // Seed from the current profile's macros (a copy) so a new set starts editable, or
      // the built-in defaults when the current profile is still on the built-ins (empty).
      const seed = cur.length ? cur.map((m) => ({ ...m })) : CW_MACRO_DEFAULTS.map((m) => ({ ...m }))
      const next = [...list, { name, macros: seed }]
      return { ...prev, macros: { ...prev.macros, cwProfiles: next, activeCwProfile: next.length - 1 } }
    })
  }
  const renameCwProfile = () => {
    const cur = cwProfiles[activeCwIdx]
    if (!cur) return
    const name = window.prompt(t('settings.cw.macros.profiles.renamePrompt'), cur.name)?.trim()
    if (!name) return
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const idx = prev.macros.activeCwProfile ?? 0
      const list = (prev.macros.cwProfiles ?? []).map((p, i) => (i === idx ? { ...p, name } : p))
      return { ...prev, macros: { ...prev.macros, cwProfiles: list } }
    })
  }
  const deleteCwProfile = () => {
    if (cwProfiles.length <= 1) return // never delete the last profile
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const idx = prev.macros.activeCwProfile ?? 0
      const list = (prev.macros.cwProfiles ?? []).filter((_, i) => i !== idx)
      return {
        ...prev,
        macros: { ...prev.macros, cwProfiles: list, activeCwProfile: Math.min(idx, list.length - 1) },
      }
    })
  }
  // Seed / clear the ACTIVE profile's macros (empty list = the built-in defaults). Its ESM step
  // mapping goes with the keys it named: a profile on the built-in sets has no control for one
  // (Settings ▸ Contesting), so a mapping kept through Reset could be neither seen nor cleared.
  const setCwMacros = (macros: { key: string; label: string; text: string }[]) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const idx = prev.macros.activeCwProfile ?? 0
      const list = (prev.macros.cwProfiles ?? []).map((p, i) => {
        if (i !== idx) return p
        const { esmRoles: _was, ...rest } = p
        return { ...rest, macros }
      })
      return { ...prev, macros: { ...prev.macros, cwProfiles: list } }
    })
  }
  // By KEY, not by row: the grid shows the keys the dock shows (`cwVisibleMacros`), so a row past
  // F8 may be one the profile does not hold yet, and is added to it on the first character.
  const updateCwMacro = (key: string, field: 'label' | 'text', value: string) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const idx = prev.macros.activeCwProfile ?? 0
      const list = (prev.macros.cwProfiles ?? []).map((p, pi) => {
        if (pi !== idx) return p
        const macros = p.macros.some((m) => m.key === key)
          ? p.macros.map((m) => (m.key === key ? { ...m, [field]: value } : m))
          : [...p.macros, { key, label: '', text: '', [field]: value }]
        return { ...p, macros }
      })
      return { ...prev, macros: { ...prev.macros, cwProfiles: list } }
    })
  }

  return (
    <>
          {/* ---- CW — the standalone CW home (keyer + F-key macros) ---- */}
          <fieldset className="settings-section" id="settings-cw" {...fold('cw')} {...cards('cw')}>
            <legend>{t('settings.cw.legend')}</legend>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.cw.keyer.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.cw.keyer.label')}</span>
                <select disabled={locked('cwKeyer')} data-setting="cwKeyer"
                  className="settings-input"
                  value={form.cwKeyer ?? 'cat'}
                  onChange={(e) => update('cwKeyer', e.target.value)}
                >
                  <option value="cat">{t('settings.cw.keyer.cat')}</option>
                  <option value="serial">{t('settings.cw.keyer.serial')}</option>
                  <option value="winkeyer">{t('settings.cw.keyer.winkeyer')}</option>
                  <option value="soundcard">{t('settings.cw.keyer.soundcard')}</option>
                </select>
                {setAtStation('cwKeyer')}
                {thisRadio()}
                <span className="settings-hint">
                  <T k="settings.cw.keyer.hint" tags={{ b: <strong /> }} />
                </span>
                {/* CAT KEYING IS UNPROVEN ON THIS RADIO (field report, Yaesu FTX-1: "Try send a
                    cw, never went to tx"). The rule is the backend's — see
                    `rigmodels::cat_cw_unproven_rig_models` for the wire measurement behind it.
                    A NOTICE, not a block: the keyer stays selectable and keeps working if it
                    works. Shown only when the operator has actually CHOSEN the CAT keyer, so an
                    FTX-1 owner on a WinKeyer is never nagged about a backend he is not using. */}
                {(form.cwKeyer ?? 'cat') === 'cat' && catCwUnprovenModels.includes(form.rigModel) && (
                  <span className="settings-warn" role="status">
                    ⚠ <T k="settings.cw.keyer.unproven" tags={{ b: <strong /> }} />
                  </span>
                )}
                {/* THIS RIG MODEL'S HAMLIB CANNOT SEND MORSE (every Xiegu model, many older rigs):
                    its `b` is refused every time, so the CAT keyer can never key it. Measured from
                    the bundled Hamlib (`rigmodels::CAT_CW_NO_MORSE_RIGS`). Worded about the rig
                    MODEL, never the radio: the radio may key from another model's driver. A
                    notice, not a block, and only while the CAT keyer is the one chosen. Only on a
                    connection Hamlib's rigctld serves: on OmniRig, TCI or the Icom network client
                    the driver answering is not Hamlib's, so the sentence would not be true there
                    (the radio loop's CW error makes the same split). */}
                {(form.cwKeyer ?? 'cat') === 'cat' &&
                  !['omnirig', 'tci', 'icomlan'].includes(form.rigConn ?? 'serial') &&
                  catCwNoMorseModels.includes(form.rigModel) && (
                  <span className="settings-warn" role="status">
                    ⚠ <T k="settings.cw.keyer.noMorse" tags={{ b: <strong /> }} />
                  </span>
                )}
                {/* A FLEX OVER SMARTSDR CAT (model 2036) HAS NO DOCUMENTED CW STOP: Esc stops Nexus,
                    and the radio may finish the word it was handed (IL QSO Party). Its WinKeyer
                    port and Nexus's own Flex client both have one. Not shown when that client
                    carries the radio, which keys CW through CWX. */}
                {(form.cwKeyer ?? 'cat') === 'cat' && form.rigModel === 2036 && !form.flexNativeCat && (
                  <span className="settings-hint" role="note">
                    <T k="settings.cw.keyer.flexCatStop" tags={{ b: <strong /> }} />
                  </span>
                )}
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.cw.pitch.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min="300"
                  max="1200"
                  step="10"
                  inputMode="numeric"
                  value={form.cwPitchHz}
                  onChange={(e) => updateNum('cwPitchHz', Number(e.target.value))}
                />
                <span className="settings-hint">{t('settings.cw.pitch.hint')}</span>
              </label>
              {/* CW SPEED MATCH: its switch is also in the CW contest strip, which saves it alone;
                  this form saves it with the rest. The min/max live only here. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.cw.speedMatch.label')}</span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={!!form.cwSpeedMatch}
                    onChange={(e) => updateBool('cwSpeedMatch', e.target.checked)}
                    aria-label={t('settings.cw.speedMatch.label')}
                  />
                  <span className="settings-hint">{t('settings.cw.speedMatch.hint')}</span>
                </span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.cw.speedMatch.min.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min="5"
                  max="50"
                  inputMode="numeric"
                  value={form.cwSpeedMatchMin ?? 15}
                  onChange={(e) => updateNum('cwSpeedMatchMin', Number(e.target.value))}
                />
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.cw.speedMatch.max.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min="5"
                  max="50"
                  inputMode="numeric"
                  value={form.cwSpeedMatchMax ?? 35}
                  onChange={(e) => updateNum('cwSpeedMatchMax', Number(e.target.value))}
                />
              </label>
              {/* REVERSE CW — a preference, not a band rule (operator 2026-09-11, reversing the
                  2026-07-24 band-aware ruling). Nexus used to command CWR below 10 MHz by itself;
                  it does not any more, because CW/CWR name no sideband: Yaesu's CW-L is the LSB
                  side, but a factory-default Icom's CW-R is the UPPER side ("CW Normal Side
                  (Default: LSB)"), so the rule handed an IC-7300 the exact opposite of its intent.
                  Plain on/off with NO band term, because the operator's preference is reverse on
                  every band — a band term here would be the old ruling wearing a new name.
                  Shown for the rig-shaped keyers only: the soundcard keyer never enters the rig's
                  CW mode, so there is no BFO side for this to select. */}
              {(form.cwKeyer ?? 'cat') !== 'soundcard' && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.cw.reverse.label')}</span>
                  <span className="settings-input-row">
                    <input
                      type="checkbox"
                      checked={!!form.cwReverse}
                      onChange={(e) => updateBool('cwReverse', e.target.checked)}
                      aria-label={t('settings.cw.reverse.aria')}
                    />
                    <span className="settings-hint">
                      <T k="settings.cw.reverse.hint" tags={{ b: <strong /> }} />
                    </span>
                  </span>
                </label>
              )}
              {/* Gated on its own backend, exactly like the keyline port/line below. Shipped
                  unconditionally through 0.27, which made it the ONLY visible port box under
                  Keyer: an operator on the default `cat` backend filled it in, saved, and
                  nothing keyed — the box he could see belonged to a keyer he had not chosen. */}
              {form.cwKeyer === 'winkeyer' && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.cw.winkeyerPort.label')}</span>
                  <input disabled={locked('winkeyerPort')} data-setting="winkeyerPort"
                    className="settings-input"
                    type="text"
                    value={form.winkeyerPort}
                    placeholder={t('settings.cw.winkeyerPort.placeholder')}
                    onChange={(e) => update('winkeyerPort', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {setAtStation('winkeyerPort')}
                  <span className="settings-hint">{t('settings.cw.winkeyerPort.hint')}</span>
                </label>
              )}
              {form.cwKeyer === 'serial' && (
                <>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.cw.keyPort.label')}</span>
                    <input disabled={locked('cwKeyPort')} data-setting="cwKeyPort"
                      className="settings-input"
                      type="text"
                      value={form.cwKeyPort ?? ''}
                      placeholder={t('settings.cw.keyPort.placeholder')}
                      onChange={(e) => update('cwKeyPort', e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {setAtStation('cwKeyPort')}
                    {/* "US Navigator" was listed here as an example through 0.27. The Timewave
                        Navigator keys through a K1EL WinKey micro, which ignores DTR/RTS
                        entirely — so this hint pointed a Navigator owner at the one backend
                        that cannot drive his hardware, and CW just never keyed. */}
                    <span className="settings-hint">
                      <T k="settings.cw.keyPort.hint" tags={{ b: <strong /> }} />
                    </span>
                  </label>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.cw.keyLine.label')}</span>
                    <select disabled={locked('cwKeyLine')} data-setting="cwKeyLine"
                      className="settings-input"
                      value={form.cwKeyLine ?? 'dtr'}
                      onChange={(e) => update('cwKeyLine', e.target.value)}
                    >
                      <option value="dtr">{t('settings.cw.keyLine.dtr')}</option>
                      <option value="rts">{SERIAL_LINE_RTS}</option>
                    </select>
                    {setAtStation('cwKeyLine')}
                    <span className="settings-hint">{t('settings.cw.keyLine.hint')}</span>
                  </label>
                </>
              )}
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.cw.idAfter73.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.cwIdAfter73 === true}
                    className={`toggle${form.cwIdAfter73 === true ? ' on' : ''}`}
                    onClick={() => updateBool('cwIdAfter73', form.cwIdAfter73 !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.cw.idAfter73.hint')}</span>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.cw.macros.title')}</span>
              <div className="settings-field cw-macro-editor">
                <span className="settings-label">{t('settings.cw.macros.label')}</span>
                {/* Named macro profiles — a rotating operator switches sets here (or in one
                    click from the CW cockpit bar). The grid below edits the ACTIVE profile. */}
                <div className="cw-macro-row">
                  <select
                    className="settings-input"
                    value={activeCwIdx}
                    onChange={(e) => selectCwProfile(Number(e.target.value))}
                    aria-label={t('settings.cw.macros.profiles.aria')}
                  >
                    {cwProfiles.map((p, i) => (
                      <option key={i} value={i}>
                        {p.name || t('settings.cw.macros.profiles.unnamed', { n: i + 1 })}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="settings-refresh" onClick={addCwProfile}>
                    {t('settings.cw.macros.profiles.add')}
                  </button>
                  <button type="button" className="settings-refresh" onClick={renameCwProfile}>
                    {t('settings.cw.macros.profiles.rename')}
                  </button>
                  <button
                    type="button"
                    className="settings-refresh danger"
                    onClick={deleteCwProfile}
                    disabled={cwProfiles.length <= 1}
                    title={
                      cwProfiles.length <= 1
                        ? t('settings.cw.macros.profiles.keepOne')
                        : t('settings.cw.macros.profiles.deleteTitle')
                    }
                  >
                    {t('settings.cw.macros.profiles.delete')}
                  </button>
                </div>
                {macroCountField('cwMacroCount')}
                {!activeCwMacros.length ? (
                  <div className="cw-macro-row">
                    {/* The macro tokens live INSIDE the entry — `{MYCALL}` and friends are
                        matched literally by the expander, and the catalog interpolates on
                        `{{double}}` braces precisely so they pass through untouched. */}
                    <span className="settings-hint">{t('settings.cw.macros.builtin.hint')}</span>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={() => setCwMacros(CW_MACRO_DEFAULTS.map((m) => ({ ...m })))}
                    >
                      {t('settings.cw.macros.customize')}
                    </button>
                  </div>
                ) : (
                  <>
                    {cwVisibleMacros(activeCwMacros, macroCount(form.macros.cwMacroCount)).map((m) => (
                      <div key={m.key} className="cw-macro-row">
                        <span className="cw-macro-key" title={CW_MACRO_ROLES[m.key] ?? ''}>
                          {macroKeyCaption(m.key) || macroSlotName(m.key)}
                        </span>
                        <span className="cw-macro-role">{CW_MACRO_ROLES[m.key] ?? ''}</span>
                        <input disabled={locked('macros')}
                          className="settings-input cw-macro-label"
                          type="text"
                          value={m.label}
                          onChange={(e) => updateCwMacro(m.key, 'label', e.target.value)}
                          aria-label={t('settings.cw.macros.row.label.aria', { key: macroSlotName(m.key) })}
                          autoComplete="off"
                          spellCheck={false}
                        />
                        <input disabled={locked('macros')}
                          className="settings-input cw-macro-text"
                          type="text"
                          value={m.text}
                          onChange={(e) => updateCwMacro(m.key, 'text', e.target.value)}
                          aria-label={t('settings.cw.macros.row.text.aria', { key: macroSlotName(m.key) })}
                          autoComplete="off"
                          spellCheck={false}
                        />
                      </div>
                    ))}
                    <div className="cw-macro-row">
                      <span className="settings-hint">{t('settings.cw.macros.tokens.hint')}</span>
                      <button
                        type="button"
                        className="settings-refresh"
                        onClick={() => setCwMacros([])}
                      >
                        {t('settings.cw.macros.reset')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </fieldset>
    </>
  )
}
