// Settings ▸ Weak signal, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import type { Settings } from '../types'
import { SettingsSection } from './SettingsSection'
import { t } from '../i18n'
import { T } from '../i18n/T'
import type { FieldKey } from './settingsPanelShared'
import type { SettingsTabId } from '../settings/registry'
import { Help, SettingsField } from './SettingsHelp'

interface SettingsWeakSignalTabProps {
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  cards: (sectionId: string) => { "data-cards"?: "true"; }
  tab: SettingsTabId
  form: Settings
  updateNum: (key: FieldKey, value: number) => void
  updateBool: (key: FieldKey, value: boolean) => void
  locked: (key: FieldKey) => boolean
  setAtStation: (key: FieldKey) => JSX.Element | null
}

export function SettingsWeakSignalTab({
  fold,
  cards,
  tab,
  form,
  updateNum,
  updateBool,
  locked,
  setAtStation,
}: SettingsWeakSignalTabProps) {
  return (
    <>
          {/* ---- Weak-signal and beacons: the five rarely needed modes under one heading, each
              keeping its own legend and anchor. For a new operator the whole group folds to its
              heading; a deep link or search pick to one of the five opens it. ---- */}
          <SettingsSection id="weak-signal" {...fold('weak-signal')} {...cards('weak-signal')}>
            <legend>{t('settings.weakSignal.legend')}</legend>
            <div className="settings-subsections">
          {/* ---- JT65: its submode, and the moonbounce way of decoding, which is Q65's too. One fixed
              60 s period, unlike the others. ---- */}
          {tab === 'weaksignal' && (
          <SettingsSection id="jt65" {...fold('jt65')}>
            <legend>{t('settings.jt65.legend')}</legend>
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">{t('settings.jt65.submode.label')}</span>
                {/* The <option> VALUE is the WSJT-X submode index the settings file stores;
                    only the label is read, and the A/B/C in it is the submode's own name. */}
                <select
                  className="settings-input"
                  value={String(form.jt65Submode ?? 0)}
                  onChange={(e) => updateNum('jt65Submode', Number(e.target.value))}
                >
                  <option value="0">{t('settings.jt65.submode.a')}</option>
                  <option value="1">{t('settings.jt65.submode.b')}</option>
                  <option value="2">{t('settings.jt65.submode.c')}</option>
                </select>
                <Help k="settings.jt65.submode.hint" />
              </SettingsField>
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.jt65.vhf.label')}</span>
                  <button disabled={locked('vhfFeatures')}
                    type="button"
                    role="switch"
                    aria-checked={!!form.vhfFeatures}
                    className={`toggle${form.vhfFeatures ? ' on' : ''}`}
                    onClick={() => updateBool('vhfFeatures', !form.vhfFeatures)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.jt65.vhf.hint" />
              </SettingsField>
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.jt65.emeDelay.label')}</span>
                  <button disabled={locked('emeDelay')}
                    type="button"
                    role="switch"
                    aria-checked={!!form.emeDelay}
                    className={`toggle${form.emeDelay ? ' on' : ''}`}
                    onClick={() => updateBool('emeDelay', !form.emeDelay)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.jt65.emeDelay.hint" />
              </SettingsField>
            </div>
            <Help k="settings.jt65.hint" />
          </SettingsSection>
          )}

          {/* ---- MSK144: meteor scatter. Period is the whole setting. ---- */}
          {tab === 'weaksignal' && (
          <SettingsSection id="msk144" {...fold('msk144')}>
            <legend>{t('settings.msk144.legend')}</legend>
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">{t('settings.msk144.period.label')}</span>
                {/* "10 s" carries no prose at all — it is a period and its unit, so there is
                    nothing in it to translate and it stays written here. */}
                <select
                  className="settings-input"
                  value={String(form.msk144PeriodS ?? 15)}
                  onChange={(e) => updateNum('msk144PeriodS', Number(e.target.value))}
                >
                  <option value="5">{t('settings.msk144.period.fast')}</option>
                  <option value="10">10 s</option>
                  <option value="15">{t('settings.msk144.period.standard')}</option>
                  <option value="30">{t('settings.msk144.period.sparse')}</option>
                </select>
                <Help k="settings.msk144.period.hint" />
              </SettingsField>
            </div>
            <span className="settings-hint">{t('settings.msk144.hint')}</span>
          </SettingsSection>
          )}

          {/* ---- Beacons (WSPR / FST4W). A SEPARATE surface from the QSO modes:
               there is no exchange, only a schedule. Off by default — beaconing
               keys the radio unattended, so it is always an explicit choice. ---- */}
          {tab === 'weaksignal' && (() => {
          // Round Robin is active only with a real rotation: a slot picked AND ≥2
          // stations in it. slots=1 is degenerate (the rotation would claim every
          // interval), so the engine falls back to the transmit-% schedule (#101b).
          const rrActive = (form.beaconRrSlot ?? 0) > 0 && (form.beaconRrSlots ?? 0) >= 2
          const rrDegenerate = (form.beaconRrSlot ?? 0) > 0 && (form.beaconRrSlots ?? 0) < 2
          return (
          <SettingsSection id="beacons-wspr-fst4w" {...fold('beacons-wspr-fst4w')}>
            <legend>{t('settings.beacons.legend')}</legend>
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">{t('settings.beacons.txPercent.label')}</span>
                <input data-setting="beaconTxPercent"
                  className="settings-input"
                  type="number"
                  min={0}
                  max={100}
                  disabled={locked('beaconTxPercent') || (rrActive)}
                  title={rrActive ? t('settings.beacons.txPercent.title') : undefined}
                  value={String(form.beaconTxPercent ?? 0)}
                  onChange={(e) => updateNum('beaconTxPercent', Number(e.target.value))}
                />
                {setAtStation('beaconTxPercent')}
                <span className="settings-hint">
                  {rrActive ? (
                    <T k="settings.beacons.txPercent.hint.roundRobin" tags={{ b: <strong /> }} />
                  ) : (
                    t('settings.beacons.txPercent.hint')
                  )}
                </span>
              </SettingsField>
              <label className="settings-field">
                <span className="settings-label">{t('settings.beacons.power.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min={0}
                  max={60}
                  value={String(form.beaconPowerDbm ?? 0)}
                  onChange={(e) => updateNum('beaconPowerDbm', Number(e.target.value))}
                />
                <span className="settings-hint">
                  <T k="settings.beacons.power.hint" tags={{ b: <strong /> }} />
                </span>
              </label>
              <SettingsField>
                <span className="settings-label">{t('settings.beacons.rrSlot.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min={0}
                  max={10}
                  value={String(form.beaconRrSlot ?? 0)}
                  onChange={(e) => updateNum('beaconRrSlot', Number(e.target.value))}
                />
                <span className="settings-hint">{t('settings.beacons.rrSlot.hint')}</span>
              </SettingsField>
              <SettingsField>
                <span className="settings-label">{t('settings.beacons.rrSlots.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min={0}
                  max={10}
                  value={String(form.beaconRrSlots ?? 0)}
                  onChange={(e) => updateNum('beaconRrSlots', Number(e.target.value))}
                />
                <span className="settings-hint">
                  {rrDegenerate ? (
                    <T k="settings.beacons.rrSlots.hint.degenerate" tags={{ b: <strong /> }} />
                  ) : (
                    t('settings.beacons.rrSlots.hint')
                  )}
                </span>
              </SettingsField>
            </div>
            <span className="settings-hint">{t('settings.beacons.hint')}</span>
          </SettingsSection>
          )
          })()}

          {/* ---- FST4 / FST4W: one period setting, shared. Same decoder, same
               slot clock; the tier picks QSO vs beacon. ---- */}
          {tab === 'weaksignal' && (
          <SettingsSection id="fst4" {...fold('fst4')}>
            <legend>{t('settings.fst4.legend')}</legend>
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">{t('settings.fst4.period.label')}</span>
                {/* The five rows with no prose beside them are a period and its unit — nothing
                    in them to translate, so they stay written here. */}
                <select
                  className="settings-input"
                  value={String(form.fst4PeriodS ?? 120)}
                  onChange={(e) => updateNum('fst4PeriodS', Number(e.target.value))}
                >
                  <option value="15">15 s</option>
                  <option value="30">30 s</option>
                  <option value="60">60 s</option>
                  <option value="120">{t('settings.fst4.period.shortestBeacon')}</option>
                  <option value="300">300 s</option>
                  <option value="900">900 s</option>
                  <option value="1800">{t('settings.fst4.period.deepest')}</option>
                </select>
                <Help k="settings.fst4.period.hint" />
              </SettingsField>
            </div>
            <Help k="settings.fst4.hint" stays tags={{ b: <strong />, code: <code /> }} />
          </SettingsSection>
          )}

          {/* ---- Q65: period + submode. Both change the on-air signal AND the
               decode frame length, so they belong with the mode, not the radio. ---- */}
          {tab === 'weaksignal' && (
          <SettingsSection id="q65" {...fold('q65')}>
            <legend>{t('settings.q65.legend')}</legend>
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">{t('settings.q65.period.label')}</span>
                <select
                  className="settings-input"
                  value={String(form.q65PeriodS ?? 60)}
                  onChange={(e) => updateNum('q65PeriodS', Number(e.target.value))}
                >
                  <option value="15">{t('settings.q65.period.tropo')}</option>
                  <option value="30">{t('settings.q65.period.meteor')}</option>
                  <option value="60">{t('settings.q65.period.eme')}</option>
                  <option value="120">{t('settings.q65.period.deepEme')}</option>
                  <option value="300">{t('settings.q65.period.microwaveEme')}</option>
                </select>
                <Help k="settings.q65.period.hint" tags={{ b: <strong /> }} />
              </SettingsField>
              <SettingsField>
                <span className="settings-label">{t('settings.q65.submode.label')}</span>
                {/* The <option> VALUE is the submode index the settings file stores; only the
                    label is read, and the A…E in it is the submode's own name. */}
                <select
                  className="settings-input"
                  value={String(form.q65Submode ?? 0)}
                  onChange={(e) => updateNum('q65Submode', Number(e.target.value))}
                >
                  <option value="0">{t('settings.q65.submode.a')}</option>
                  <option value="1">{t('settings.q65.submode.b')}</option>
                  <option value="2">{t('settings.q65.submode.c')}</option>
                  <option value="3">{t('settings.q65.submode.d')}</option>
                  <option value="4">{t('settings.q65.submode.e')}</option>
                </select>
                <Help k="settings.q65.submode.hint" />
              </SettingsField>
            </div>
            <Help k="settings.q65.hint" />
          </SettingsSection>
          )}
            </div>
          </SettingsSection>
    </>
  )
}
