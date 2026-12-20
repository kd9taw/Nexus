// Settings ▸ JS8, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import { JS8_ALL_SPEEDS_MASK, JS8_SPEED_LIST } from '../js8Vocab'
import { Js8ComposeSettings } from './Js8ComposeSettings'
import { Js8FrequencySettings } from './Js8FrequencySettings'
import type { Settings } from '../types'
import { t } from '../i18n'
import { ListInput } from './SettingsListInput'
import type { FieldKey } from './settingsPanelShared'
import { Js8ApiSettings } from './Js8ApiSettings'
import { Js8HeartbeatSettings } from './Js8HeartbeatSettings'
import { Js8ListsSettings } from './Js8ListsSettings'
import { Js8PaneStyleSettings } from './Js8PaneStyleSettings'
import { pickJs8SoundFile } from '../api'
import type { Theme } from '../useTheme'
import { upperTyped } from '../typedInput'

interface SettingsJs8TabProps {
  markDirty: () => void
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  updateNum: (key: FieldKey, value: number) => void
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  cards: (sectionId: string) => { "data-cards"?: "true"; }
  form: Settings
  updateBool: (key: FieldKey, value: boolean) => void
  locked: (key: FieldKey) => boolean
  setAtStation: (key: FieldKey) => JSX.Element | null
  update: (key: FieldKey, raw: string) => void
  audio: { input: string[]; output: string[]; }
  audioLabel: (name: string, kind: "input" | "output") => string
  paintedTheme: Theme | undefined
}

export function SettingsJs8Tab({
  markDirty,
  setForm,
  updateNum,
  fold,
  cards,
  form,
  updateBool,
  locked,
  setAtStation,
  update,
  audio,
  audioLabel,
  paintedTheme,
}: SettingsJs8TabProps) {
  // JS8 @GROUP memberships, edited as one comma-separated field like the APRS-IS budlist
  // above. Normalised on the way in — upper-case, one leading '@' — so the operator may type
  // either form; js8::proto::callsign::GROUPS (the wire) is the authority on which names exist,
  // and the engine's compose refuses an unknown one with a reason.
  const setJs8Groups = (groups: string[]) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, js8Groups: groups } : prev))
  }
  // JS8Call's allow/deny lists, one comma-separated field each, upper-cased as JS8Call's
  // `splitWords` reads them (Configuration.cpp:2416-2428).
  const setJs8CallList = (
    key: 'js8AutoreplyAllow' | 'js8AutoreplyDeny' | 'js8HbAckDeny' | 'js8SpotNever',
    raw: string,
  ) => {
    markDirty()
    const calls = raw
      .split(',')
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean)
    setForm((prev) => (prev ? { ...prev, [key]: calls } : prev))
  }
  // The JS8 lists, marks and sounds (Js8ListsSettings): each list as it parses, each mark as typed.
  const setJs8Words = (key: 'js8RxBlocklist' | 'js8HighlightPrimary' | 'js8HighlightSecondary', list: string[]) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, [key]: list } : prev))
  }
  const setJs8Mark = (key: 'js8Eot' | 'js8Mfi', value: string) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev))
  }
  const setJs8Sounds = (events: string[]) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, js8Sounds: events } : prev))
  }
  // A JS8 sound's WAV file (Js8ListsSettings): null goes back to the built-in tone.
  const setJs8SoundFile = (event: string, path: string | null) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const files = { ...(prev.js8SoundFiles ?? {}) }
      if (path) files[event] = path
      else delete files[event]
      return { ...prev, js8SoundFiles: files }
    })
  }
  const parseJs8Groups = (raw: string): string[] =>
    raw
      .split(',')
      .map((g) => g.trim().toUpperCase().replace(/^@+/, ''))
      .filter(Boolean)
      .map((g) => `@${g}`)
  // Whole non-negative minutes, up to `max`; junk leaves the stored value alone (never coerces
  // to 0).
  const updateMinutes = (
    key:
      | 'js8HbIntervalMin'
      | 'js8CqIntervalMin'
      | 'js8IdleWatchdogMin'
      | 'js8CallsignAgingMin'
      | 'js8ActivityAgingMin',
    raw: string,
    max = Infinity,
  ) => {
    const n = Number(raw)
    if (raw.trim() === '' || Number.isNaN(n)) return
    updateNum(key, Math.min(max, Math.max(0, Math.floor(n))))
  }

  return (
    <>
          {/* ---- JS8 — the JS8Call-compatible keyboard mode (2026-09). What is here is what
               JS8Call keeps in its settings and Nexus cannot infer: the transmit speed, which
               speeds to decode at once, the heartbeat interval, the three automatic-origin
               switches (each is the SECOND act — nothing keys without the session TX latch
               too), the idle watchdog, and the INFO / STATUS / group texts. HB on/off is
               deliberately NOT here: it is session-only (the cockpit's HB chip) and never
               persists (spec G3). Speed names are the mode's own vocabulary (js8Vocab). ---- */}
          <fieldset className="settings-section" id="settings-js8" {...fold('js8')} {...cards('js8')}>
            <legend>{t('settings.js8.legend')}</legend>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.js8.receiving.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.speed.label')}</span>
                <select
                  className="settings-input"
                  value={String(form.js8Speed ?? 1)}
                  onChange={(e) => updateNum('js8Speed', Number(e.target.value))}
                >
                  {JS8_SPEED_LIST.map((s) => (
                    <option key={s.key} value={s.idx} title={s.alias ?? undefined}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <span className="settings-hint">{t('settings.js8.speed.hint')}</span>
              </label>
              <div className="settings-field">
                <span className="settings-label">{t('settings.js8.rxSpeeds.label')}</span>
                <div className="js8-rx-speeds">
                  {JS8_SPEED_LIST.map((s) => {
                    const bit = 1 << s.idx
                    const mask = form.js8RxSpeeds ?? JS8_ALL_SPEEDS_MASK
                    const on = (mask & bit) !== 0
                    return (
                      <label key={s.key} className="settings-toggle" title={s.alias ?? undefined}>
                        <span className="settings-label">{s.label}</span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={on}
                          aria-label={s.label}
                          className={`toggle${on ? ' on' : ''}`}
                          onClick={() => updateNum('js8RxSpeeds', on ? mask & ~bit : mask | bit)}
                        >
                          <span className="toggle-knob" />
                        </button>
                      </label>
                    )
                  })}
                </div>
                <span className="settings-hint">{t('settings.js8.rxSpeeds.hint')}</span>
              </div>
              {/* JS8Call's "Remove callsigns from call activity after" (CallsignAging): 0,
                  "Disabled", to 1440 minutes (Configuration.ui:464-490). */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.callsignAgingMin.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={1440}
                  value={String(form.js8CallsignAgingMin ?? 0)}
                  placeholder="0"
                  onChange={(e) => updateMinutes('js8CallsignAgingMin', e.target.value, 1440)}
                  autoComplete="off"
                />
                <span className="settings-hint">{t('settings.js8.callsignAgingMin.hint')}</span>
              </label>
              {/* JS8Call's "Remove messages from band activity after" (ActivityAging): 0,
                  "Disabled", to 1440 minutes, 2 by default (Configuration.ui:506-531). */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.activityAgingMin.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={1440}
                  value={String(form.js8ActivityAgingMin ?? 2)}
                  placeholder="2"
                  onChange={(e) => updateMinutes('js8ActivityAgingMin', e.target.value, 1440)}
                  autoComplete="off"
                />
                <span className="settings-hint">{t('settings.js8.activityAgingMin.hint')}</span>
              </label>
            </div>

            {/* JS8Call's Settings ▸ Frequencies: the operator's own list, returning to the last
                frequency, and the band schedule (its own file). */}
            <Js8FrequencySettings
              form={form}
              onChange={(patch) => {
                markDirty()
                setForm((prev) => (prev ? { ...prev, ...patch } : prev))
              }}
            />

            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.js8.automatic.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.hbIntervalMin.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={String(form.js8HbIntervalMin ?? 0)}
                  placeholder="0"
                  onChange={(e) => updateMinutes('js8HbIntervalMin', e.target.value)}
                  autoComplete="off"
                />
                <span className="settings-hint">{t('settings.js8.hbIntervalMin.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.cqIntervalMin.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={String(form.js8CqIntervalMin ?? 0)}
                  placeholder="0"
                  onChange={(e) => updateMinutes('js8CqIntervalMin', e.target.value)}
                  autoComplete="off"
                />
                <span className="settings-hint">{t('settings.js8.cqIntervalMin.hint')}</span>
              </label>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.hbAck.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.js8HbAck === true}
                    className={`toggle${form.js8HbAck === true ? ' on' : ''}`}
                    onClick={() => updateBool('js8HbAck', form.js8HbAck !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.hbAck.hint')}</span>
              </div>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.hbAckDeny.label')}</span>
                <ListInput
                  className="settings-input"
                  entries={form.js8HbAckDeny ?? []}
                  onText={(raw) => setJs8CallList('js8HbAckDeny', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.hbAckDeny.hint')}</span>
              </label>
              <Js8HeartbeatSettings form={form} update={updateBool} />
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.autoreply.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    // ⚠️ `!== false`, not `!!` — the default is ON (G3), so an absent key reads as on.
                    aria-checked={form.js8Autoreply !== false}
                    className={`toggle${form.js8Autoreply !== false ? ' on' : ''}`}
                    onClick={() => updateBool('js8Autoreply', form.js8Autoreply === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.autoreply.hint')}</span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.autoreplyConfirmation.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    // `!== false`: on by default, as JS8Call ships AutoreplyConfirmation.
                    aria-checked={form.js8AutoreplyConfirmation !== false}
                    className={`toggle${form.js8AutoreplyConfirmation !== false ? ' on' : ''}`}
                    onClick={() => updateBool('js8AutoreplyConfirmation', form.js8AutoreplyConfirmation === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.autoreplyConfirmation.hint')}</span>
              </div>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.autoreplyAllow.label')}</span>
                <ListInput
                  className="settings-input"
                  entries={form.js8AutoreplyAllow ?? []}
                  onText={(raw) => setJs8CallList('js8AutoreplyAllow', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.autoreplyAllow.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.autoreplyDeny.label')}</span>
                <ListInput
                  className="settings-input"
                  entries={form.js8AutoreplyDeny ?? []}
                  onText={(raw) => setJs8CallList('js8AutoreplyDeny', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.autoreplyDeny.hint')}</span>
              </label>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.relay.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    // ⚠️ `!== false` — default ON (G3).
                    aria-checked={form.js8Relay !== false}
                    className={`toggle${form.js8Relay !== false ? ' on' : ''}`}
                    onClick={() => updateBool('js8Relay', form.js8Relay === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.relay.hint')}</span>
              </div>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.idleWatchdogMin.label')}</span>
                <input disabled={locked('js8IdleWatchdogMin')} data-setting="js8IdleWatchdogMin"
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={String(form.js8IdleWatchdogMin ?? 60)}
                  placeholder="60"
                  onChange={(e) => updateMinutes('js8IdleWatchdogMin', e.target.value)}
                  autoComplete="off"
                />
                {setAtStation('js8IdleWatchdogMin')}
                <span className="settings-hint">{t('settings.js8.idleWatchdogMin.hint')}</span>
              </label>
            </div>

            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.js8.station.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.info.label')}</span>
                <input
                  className="settings-input"
                  value={form.js8Info ?? ''}
                  onChange={(e) => update('js8Info', upperTyped(e.target))}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.info.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.status.label')}</span>
                <input
                  className="settings-input"
                  value={form.js8Status ?? ''}
                  onChange={(e) => update('js8Status', upperTyped(e.target))}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.status.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.groups.label')}</span>
                <ListInput
                  className="settings-input"
                  entries={form.js8Groups ?? []}
                  onText={(raw) => setJs8Groups(parseJs8Groups(raw))}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.groups.hint')}</span>
              </label>
            </div>

            {/* Sending: two of JS8Call's transmit options, both off by default as there. */}
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.js8.sending.title')}</span>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.holdPtt.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.js8HoldPtt === true}
                    className={`toggle${form.js8HoldPtt === true ? ' on' : ''}`}
                    onClick={() => updateBool('js8HoldPtt', form.js8HoldPtt !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.holdPtt.hint')}</span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.txOffsetWhileSending.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.js8TxOffsetWhileSending === true}
                    className={`toggle${form.js8TxOffsetWhileSending === true ? ' on' : ''}`}
                    onClick={() => updateBool('js8TxOffsetWhileSending', form.js8TxOffsetWhileSending !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.txOffsetWhileSending.hint')}</span>
              </div>
              {/* JS8Call's Tx delay: its spin box's 0.1 to 0.5 s, 0.2 s by default. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.txDelay.label')}</span>
                <select
                  className="settings-input"
                  value={String(form.js8TxDelayMs ?? 200)}
                  onChange={(e) => updateNum('js8TxDelayMs', Number(e.target.value))}
                >
                  {[100, 200, 300, 400, 500].map((ms) => (
                    <option key={ms} value={String(ms)}>
                      {t('settings.js8.txDelay.option', { s: (ms / 1000).toFixed(1) })}
                    </option>
                  ))}
                </select>
                <span className="settings-hint">{t('settings.js8.txDelay.hint')}</span>
              </label>
            </div>
            <Js8ComposeSettings
              form={form}
              onChange={(patch) => {
                markDirty()
                setForm((prev) => (prev ? { ...prev, ...patch } : prev))
              }}
            />

            {/* JS8Call's SPOT block: spotting rides the PSK Reporter switch, as JS8Call's SPOT
                carries PSK Reporter and JS8NET together; these are the @APRSIS gateway, the
                inbound APRS-IS relay (it keys unattended, so it ships off) and the never-spot
                list. */}
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.js8.spotting.title')}</span>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.spotAprs.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    // Off by default, though JS8Call ships it on: an absent key reads as off.
                    aria-checked={form.js8SpotAprs === true}
                    className={`toggle${form.js8SpotAprs === true ? ' on' : ''}`}
                    onClick={() => updateBool('js8SpotAprs', form.js8SpotAprs !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.spotAprs.hint')}</span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.aprsRelay.label')}</span>
                  <button disabled={locked('js8AprsRelay')} data-setting="js8AprsRelay"
                    type="button"
                    role="switch"
                    aria-checked={form.js8AprsRelay === true}
                    className={`toggle${form.js8AprsRelay === true ? ' on' : ''}`}
                    onClick={() => updateBool('js8AprsRelay', form.js8AprsRelay !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                {setAtStation('js8AprsRelay')}
                <span className="settings-hint">{t('settings.js8.aprsRelay.hint')}</span>
              </div>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.spotNever.label')}</span>
                <ListInput
                  className="settings-input"
                  entries={form.js8SpotNever ?? []}
                  onText={(raw) => setJs8CallList('js8SpotNever', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.spotNever.hint')}</span>
              </label>
            </div>
            <Js8ListsSettings
              form={form}
              setList={setJs8Words}
              setMark={setJs8Mark}
              setSounds={setJs8Sounds}
              setReset={(on) => updateBool('js8ResetActivity', on)}
              pickSoundFile={pickJs8SoundFile}
              setSoundFile={setJs8SoundFile}
              outputs={audio.output}
              outputLabel={(d) => audioLabel(d, 'output')}
              setSoundDevice={(d) => update('js8SoundDevice', d)}
              locked={locked}
              setAtStation={setAtStation}
            />
            <Js8PaneStyleSettings
              form={form}
              theme={paintedTheme === 'light' ? 'light' : 'dark'}
              onChange={(js8PaneStyle) => {
                markDirty()
                setForm((prev) => (prev ? { ...prev, js8PaneStyle } : prev))
              }}
            />

            {/* JS8Call's API for programs on this computer: read-only, 127.0.0.1 only, both
                sides off by default (its own file says what keeps each promise). Never on the
                Remote page: the keys are withheld from Remote's settings projection, so the page
                could only show a guess. */}
            <Js8ApiSettings form={form} onSwitch={updateBool} onPort={updateNum} locked={locked} setAtStation={setAtStation} />
          </fieldset>
    </>
  )
}
