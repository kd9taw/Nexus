// Settings ▸ APRS, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import type { Settings } from '../types'
import { t } from '../i18n'
import type { MessageKey } from '../i18n'
import { T } from '../i18n/T'
import { ListInput } from './SettingsListInput'
import type { FieldKey } from './settingsPanelShared'
// The APRS channel list and the grid→channel derivation, shared with the APRS cockpit so the
// picker's options and the derived default can never name different numbers.
import { APRS_FREQS, BEACON_SYMBOLS, NORTH_AMERICA, aprsChannelForGrid } from '../aprsBeacon'

/** The APRS SSID conventions (APRS spec appendix / the de-facto community list). Not enforced
 *  anywhere — an SSID is free-form 0..15 — but naming them is the difference between a number
 *  picker and a choice an operator can make.
 *
 *  The SSID is the stored value and is printed as it stands; what each one CONVENTIONALLY
 *  means is prose, so it is held as a catalog key and resolved when the row is rendered. */
const APRS_SSIDS: { ssid: number; labelKey: MessageKey }[] = [
  { ssid: 0, labelKey: 'settings.aprs.ssid.fixed' },
  { ssid: 1, labelKey: 'settings.aprs.ssid.genericSecondary' },
  { ssid: 2, labelKey: 'settings.aprs.ssid.generic' },
  { ssid: 3, labelKey: 'settings.aprs.ssid.generic' },
  { ssid: 4, labelKey: 'settings.aprs.ssid.generic' },
  { ssid: 5, labelKey: 'settings.aprs.ssid.phone' },
  { ssid: 6, labelKey: 'settings.aprs.ssid.satellite' },
  { ssid: 7, labelKey: 'settings.aprs.ssid.handheld' },
  { ssid: 8, labelKey: 'settings.aprs.ssid.boat' },
  { ssid: 9, labelKey: 'settings.aprs.ssid.mobile' },
  { ssid: 10, labelKey: 'settings.aprs.ssid.igate' },
  { ssid: 11, labelKey: 'settings.aprs.ssid.balloon' },
  { ssid: 12, labelKey: 'settings.aprs.ssid.tracker' },
  { ssid: 13, labelKey: 'settings.aprs.ssid.weather' },
  { ssid: 14, labelKey: 'settings.aprs.ssid.truck' },
  { ssid: 15, labelKey: 'settings.aprs.ssid.generic' },
]

/**
 * APRS's own wire formats, shown as examples or written into a frame.
 *
 * `ssid` is a callsign, `path` is a digipeater path the packet carries verbatim, and `isHost`
 * is a hostname — all three are matched literally by something outside this program, so all
 * three stay here and are interpolated into the prose beside them.
 */
const APRS_EXAMPLES = {
  ssid: 'KD9TAW-9',
  path: 'WIDE1-1, WIDE2-1',
  isHost: 'rotate.aprs2.net',
} as const

interface SettingsAprsTabProps {
  markDirty: () => void
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  cards: (sectionId: string) => { "data-cards"?: "true"; }
  form: Settings
  updateNullableNum: (key: FieldKey, raw: string, min: number) => void
  update: (key: FieldKey, raw: string) => void
  updateBool: (key: FieldKey, value: boolean) => void
  updateNum: (key: FieldKey, value: number) => void
}

export function SettingsAprsTab({
  markDirty,
  setForm,
  fold,
  cards,
  form,
  updateNullableNum,
  update,
  updateBool,
  updateNum,
}: SettingsAprsTabProps) {
  // The APRS-IS budlist. Edited as one comma-separated field rather than a row editor: it is a
  // short list of callsigns, and typing them is faster than adding rows one at a time.
  const setWatchCalls = (calls: string[]) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, aprsIsWatchCalls: calls } : prev))
  }

  // The RF digipeater path, edited as one comma-separated field for the same reason as the
  // budlist above. An EMPTY list is a real value here — "direct, no digipeaters" — so this
  // must never coerce empty to a default.
  const setAprsPath = (hops: string[]) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, aprsPath: hops } : prev))
  }

  return (
    <>
          {/* ---- APRS — the internet feed (APRS-IS) + the receive-only iGate. Lives HERE, beside
               the other per-mode settings, because that is where operators look for it: the first
               person to go hunting for these went to APRS, not to Integrations & Feeds. ---- */}
          <fieldset className="settings-section" id="settings-aprs" {...fold('aprs')} {...cards('aprs')}>
            <legend>{t('settings.aprs.legend')}</legend>
            {/* The RF side. ⚠️ NOTHING HERE MAY CARRY `disabled={!form.aprsIsEnabled}` — that is
                the internet feed's gate, and copying it down would put RF APRS behind an
                internet connection it does not need. */}
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.aprs.rf.title')}</span>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.channel.label')}</span>
                  <select
                    className="settings-input"
                    value={form.aprsChannelMhz == null ? '' : String(form.aprsChannelMhz)}
                    onChange={(e) => updateNullableNum('aprsChannelMhz', e.target.value, 0)}
                  >
                    {/* Naming the derived number is the whole mitigation for a table of
                        approximate bounding boxes: a wrong guess is visible, not silent. Both
                        readings are interpolated — a channel is a dial frequency and never
                        belongs inside a translatable sentence. */}
                    <option value="">
                      {form.mygrid
                        ? t('settings.aprs.channel.derived', {
                            freq: aprsChannelForGrid(form.mygrid).toFixed(3),
                          })
                        : t('settings.aprs.channel.default', {
                            freq: NORTH_AMERICA.toFixed(3),
                          })}
                    </option>
                    {APRS_FREQS.map(([f, region]) => (
                      <option key={f} value={String(f)}>
                        {f.toFixed(3)} · {region}
                      </option>
                    ))}
                    {/* A stored channel outside the list is kept as its own option rather than
                        silently dropped — the STANDARD_BAUDS precedent. */}
                    {form.aprsChannelMhz != null &&
                      !APRS_FREQS.some(([f]) => f === form.aprsChannelMhz) && (
                        <option value={String(form.aprsChannelMhz)}>
                          {t('settings.aprs.channel.custom', {
                            freq: form.aprsChannelMhz.toFixed(3),
                          })}
                        </option>
                      )}
                  </select>
                  <span className="settings-hint">
                    <T k="settings.aprs.channel.hint" tags={{ b: <strong /> }} />
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.symbol.label')}</span>
                  <select
                    className="settings-input"
                    value={`${form.aprsSymbolTable ?? '/'}${form.aprsSymbolCode ?? '>'}`}
                    onChange={(e) => {
                      const v = e.target.value
                      update('aprsSymbolTable', v[0])
                      update('aprsSymbolCode', v[1])
                    }}
                  >
                    {BEACON_SYMBOLS.map(([table, code, label]) => (
                      <option key={`${table}${code}`} value={`${table}${code}`}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <span className="settings-hint">{t('settings.aprs.symbol.hint')}</span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.comment.label')}</span>
                  <input
                    className="settings-input"
                    type="text"
                    maxLength={43}
                    value={form.aprsComment ?? ''}
                    onChange={(e) => update('aprsComment', e.target.value)}
                    autoComplete="off"
                  />
                  <span className="settings-hint">{t('settings.aprs.comment.hint')}</span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.path.label')}</span>
                  <ListInput
                    className="settings-input"
                    type="text"
                    entries={form.aprsPath ?? []}
                    onText={(raw) =>
                      setAprsPath(
                        raw
                          .split(',')
                          .map((s) => s.trim().toUpperCase())
                          .filter(Boolean),
                      )
                    }
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">
                    <T
                      k="settings.aprs.path.hint"
                      tags={{ code: <code /> }}
                      vals={{ path: APRS_EXAMPLES.path }}
                    />
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.ssid.label')}</span>
                  <select
                    className="settings-input"
                    value={form.aprsSsid == null ? '' : String(form.aprsSsid)}
                    onChange={(e) => updateNullableNum('aprsSsid', e.target.value, 0)}
                  >
                    {/* '' = null = follow the callsign, exactly like the channel picker above.
                        NOT `updateNum` — a plain number cannot express "I have not chosen", and
                        writing 0 unconditionally would demote a station whose call is KD9TAW-9. */}
                    <option value="">{t('settings.aprs.ssid.fromCallsign')}</option>
                    {APRS_SSIDS.map(({ ssid, labelKey }) => (
                      <option key={ssid} value={String(ssid)}>
                        {ssid} — {t(labelKey)}
                      </option>
                    ))}
                  </select>
                  <span className="settings-hint">
                    <T
                      k="settings.aprs.ssid.hint"
                      tags={{ b: <strong />, code: <code /> }}
                      vals={{ example: APRS_EXAMPLES.ssid }}
                    />
                  </span>
                </label>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.aprs.is.title')}</span>
              <div className="settings-grid">
                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.aprs.is.enabled.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!!form.aprsIsEnabled}
                      className={`toggle${form.aprsIsEnabled ? ' on' : ''}`}
                      onClick={() => updateBool('aprsIsEnabled', !form.aprsIsEnabled)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.aprs.is.enabled.hint')}</span>
                </div>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.is.host.label')}</span>
                  <input
                    className="settings-input"
                    value={form.aprsIsHost ?? ''}
                    onChange={(e) => update('aprsIsHost', e.target.value)}
                    placeholder={APRS_EXAMPLES.isHost}
                    spellCheck={false}
                    disabled={!form.aprsIsEnabled}
                  />
                  <span className="settings-hint">
                    <T
                      k="settings.aprs.is.host.hint"
                      tags={{ code: <code /> }}
                      vals={{ host: APRS_EXAMPLES.isHost }}
                    />
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.is.port.label')}</span>
                  <input
                    className="settings-input"
                    type="number"
                    min={1}
                    max={65535}
                    value={form.aprsIsPort ?? 14580}
                    onChange={(e) => updateNum('aprsIsPort', Number(e.target.value))}
                    disabled={!form.aprsIsEnabled}
                  />
                  <span className="settings-hint">{t('settings.aprs.is.port.hint')}</span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.is.radius.label')}</span>
                  <input
                    className="settings-input"
                    type="number"
                    min={0}
                    max={5000}
                    value={form.aprsIsRadiusKm ?? 150}
                    onChange={(e) => updateNum('aprsIsRadiusKm', Number(e.target.value))}
                    disabled={!form.aprsIsEnabled}
                  />
                  <span className="settings-hint">{t('settings.aprs.is.radius.hint')}</span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.is.watchCalls.label')}</span>
                  <ListInput
                    className="settings-input"
                    entries={form.aprsIsWatchCalls ?? []}
                    onText={(raw) =>
                      setWatchCalls(
                        raw
                          .split(',')
                          .map((c) => c.trim().toUpperCase())
                          .filter(Boolean),
                      )
                    }
                    spellCheck={false}
                    disabled={!form.aprsIsEnabled}
                  />
                  <span className="settings-hint">{t('settings.aprs.is.watchCalls.hint')}</span>
                </label>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.aprs.is.weather.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.aprsIsWeather !== false}
                      className={`toggle${form.aprsIsWeather !== false ? ' on' : ''}`}
                      onClick={() => updateBool('aprsIsWeather', form.aprsIsWeather === false)}
                      disabled={!form.aprsIsEnabled}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.aprs.is.weather.hint')}</span>
                </div>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.aprs.is.objects.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.aprsIsObjects !== false}
                      className={`toggle${form.aprsIsObjects !== false ? ' on' : ''}`}
                      onClick={() => updateBool('aprsIsObjects', form.aprsIsObjects === false)}
                      disabled={!form.aprsIsEnabled}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.aprs.is.objects.hint')}</span>
                </div>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.aprs.is.messages.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.aprsIsMessages !== false}
                      className={`toggle${form.aprsIsMessages !== false ? ' on' : ''}`}
                      onClick={() => updateBool('aprsIsMessages', form.aprsIsMessages === false)}
                      disabled={!form.aprsIsEnabled}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.aprs.is.messages.hint')}</span>
                </div>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.stationTtl.label')}</span>
                  <input
                    className="settings-input"
                    type="number"
                    min={0}
                    max={1440}
                    value={form.aprsStationTtlMin ?? 60}
                    onChange={(e) => updateNum('aprsStationTtlMin', Number(e.target.value))}
                  />
                  <span className="settings-hint">{t('settings.aprs.stationTtl.hint')}</span>
                </label>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.aprs.is.uplink.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!!form.aprsIsUplink}
                      className={`toggle${form.aprsIsUplink ? ' on' : ''}`}
                      onClick={() => updateBool('aprsIsUplink', !form.aprsIsUplink)}
                      disabled={!form.aprsIsEnabled}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  {/* Two WHOLE sentences, not a stem and two tails: "Publishes under KD9TAW"
                      and "Publishes under your callsign" are different statements, and a
                      language that orders them differently cannot be served by a glued tail. */}
                  <span className="settings-hint">
                    {form.mycall ? (
                      <T
                        k="settings.aprs.is.uplink.hint.call"
                        tags={{ b: <strong /> }}
                        vals={{ call: form.mycall.toUpperCase() }}
                      />
                    ) : (
                      <T k="settings.aprs.is.uplink.hint.noCall" tags={{ b: <strong /> }} />
                    )}
                  </span>
                </div>
              </div>
            </div>
          </fieldset>
    </>
  )
}
