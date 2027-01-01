// Settings ▸ Radio: the rotator, the amplifier, the transmit limits and sharing, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import type { RadioStatus, Settings, FreedvState, ParsecPresence } from '../types'
import { SettingsSection } from './SettingsSection'
import { tciServerDisconnect } from '../api'
import { withErrorToast } from '../toast'
import { t } from '../i18n'
import type { MessageKey } from '../i18n'
import { T } from '../i18n/T'
import { fmtUtc } from '../features/logQuery'
import { programLabel } from '../features/logIntake'
import { parsecStatusText, parsecSwitchPlacement } from '../features/parsecPresence'
import type { FieldKey } from './settingsPanelShared'
import { TciServerSettings, TciServerTx } from './TciServerSettings'
import { IS_WINDOWS } from '../platform'
import { ampPortIsNetwork, joinAmpAddress, KPA_NET_PORT, splitAmpAddress } from '../settings/ampAddress'
import { Help, SettingsField } from './SettingsHelp'
import { SafetySave, SettledLine, Waits } from './SettingsSaving'

/**
 * ⭐ THE SAME RULE, FOR ROTATORS — and the reason a quarter of the picker could not work.
 *
 * The rotator side shipped ONE app-wide 9600 (`default_rotator_baud()`, and a tooltip that said
 * "GS-232 default 9600" to every owner of every model), and `rotctld_args` forces it onto the
 * daemon as `-s <baud>` whenever a port is set — which OVERRIDES the backend's own declared
 * rate. Five of the thirteen real-hardware entries declare a single rate that is not 9600, so
 * they were shipped unable to talk to their controller: SPID Rot2Prog 600, SPID Rot1Prog 1200,
 * Idiom Press Rotor-EZ / Hy-Gain DCU-1 / Green Heron RT-21 4800. It reads to the operator as
 * "Nexus doesn't work with my rotator" — the 2026-08-18 field report — because the wrong line
 * rate looks exactly like dead hardware.
 *
 * The basis is the rig side's, unchanged: **only `serial_rate_min == serial_rate_max` is a
 * fact; a range is not.** The rows below are DERIVED from the bundled Hamlib by
 * `scripts/gen-hamlib-rotator-speeds.mjs` into `__fixtures__/hamlibRotatorSpeeds.json`, and
 * `SettingsPanel.rotpicker.test.tsx` fails on any row that is not `min == max` there, on any
 * rate that is not that value, and on any one-rate SERIAL rotator in the library with no row.
 * A row cannot be added from a manual.
 *
 * It covers the WHOLE library rather than the curated list, because "Other Hamlib model #…"
 * lets an operator type any number and a fixed-rate backend is fixed however it was chosen.
 */
export const ROT_FIXED_BAUD = new Map<number, number>([
  // Idiom Press / Hy-Gain / Green Heron / DF9GR — the rotorez family, all 4800
  [401, 4800], // Idiom Press Rotor-EZ
  [402, 4800], // Idiom Press RotorCard
  [403, 4800], // Hy-Gain DCU-1/DCU-1X
  [404, 4800], // DF9GR ERC
  [405, 4800], // Green Heron RT-21
  [406, 4800], // Hy-Gain DCU2/DCU3/YRC-1
  // SARtek
  [501, 1200], // SARtek-1
  // SPID — the two that are one-rate; MD-01/02 (903) declares 600..460800 and is left alone
  [901, 600], // Rot2Prog
  [902, 1200], // Rot1Prog
  // M2
  [1001, 9600], // RC2800
  [1002, 9600], // RC2800_EARLY_AZ
  [1003, 9600], // RC2800_EARLY_AZEL
  // Telescope mounts pressed into rotator service
  [1401, 9600], // Celestron NexStar
  [1801, 9600], // Meade LX200/Autostar
  // Prosistel
  [1701, 9600], // D azimuth
  [1702, 9600], // D elevation
  [1703, 9600], // Combi-Track az+el
  [1704, 9600], // D elevation CBOX az
  // The rest of the one-rate serial backends
  [2101, 9600], // SatEL
  [2201, 9600], // Radant AZ-1/AZV-1
  [2501, 9600], // FLIR PTU Serial
  [2601, 57600], // Apex Shared Loop
  [2801, 9600], // Sky-Watcher
])

/**
 * The baud to apply when rotator `modelNum` is picked, or `null` to leave the setting alone —
 * the rotator twin of [`baudForRig`], and the same rule: a listed rotator has exactly one rate,
 * so it gets it; an unlisted one has no fact behind it, so it is not touched.
 */
export const baudForRotator = (modelNum: number, currentBaud: number): number | null => {
  const only = ROT_FIXED_BAUD.get(modelNum)
  if (only === undefined || only === currentBaud) return null
  return only
}

/**
 * PstRotatorAz (YO3DMU), which takes its commands over UDP rather than a serial line. The entry
 * keeps Hamlib's number for it, model 3, but Nexus talks to PstRotatorAz itself
 * (`tempo_audio::pstrotator`), because Hamlib's backend garbles the bearing and has no stop. The
 * port box takes the program's address, 12000 on this machine by default ("UDP Control" in its
 * Setup), and its replies come back on that port + 1, which Nexus must be able to listen on.
 * Not prose: the address is the program's own default, a token.
 */
const PSTROTATOR = { model: 3, address: '127.0.0.1:12000', reply: '12001' } as const

/**
 * The curated rotator list. Model numbers and the `(az)` / `(az/el)` suffixes are checked
 * against the generated caps fixture by `SettingsPanel.rotpicker.test.tsx`, so neither can be
 * typed from a manual either.
 *
 * ⚠️ REMOVED, and it must not come back: **EA4TX ARS (1101/1102) is Hamlib's PARALLEL-PORT
 * backend** (`port: "parallel"` in the fixture — it declares no serial rate at all), and it was
 * offered here with a serial-port box and a baud. It could not work as presented, and the brand
 * label steered ARS-USB owners — whose box speaks GS-232 over USB — away from the entry that
 * does work. They belong on **GS-232 (generic)**, which now says so.
 *
 * ⚠️ THE SAME TRAP, CAUGHT BEFORE IT BIT (2026-08-29): **DF9GR's Easy-Rotor-Control V4 is
 * protocol-selectable** — its Service Tool sets GS-232B, GS-232A or DCU-1, and the vendor's
 * own manual tells program users "Baudrate 9600 and Protocol GS232B". Hamlib's eponymous ERC
 * backend (404) is the DCU-1 flavour at a FIXED 4800, so an ERC V4 owner following the
 * vendor's setup who picks the entry with their board's name on it gets a rotator that never
 * answers. Both labels now say which mode they are; the vendor-recommended path is model 603.
 *
 * ⭐ THE YAESU G-5500 IS NAMED ON ITS INTERFACES' ENTRIES, NOT BESIDE THEM (2026-09-29). Hamlib
 * has no G-5500 model because the rotator has no computer port: it is driven through a GS-232B or
 * GS-232A interface, or a GS-232 clone board, so the entry that works is that interface's model.
 * The setting stores ONE number and a <select> shows the first option carrying it, so a separate
 * "G-5500" entry saving 603 would be displayed as the other 603 entry after a save — the list
 * would name something the operator did not pick. The name leads each label, with the interface
 * straight after it, so a closed select too narrow for the whole label still shows both.
 *
 * ⭐ THE ONE ENTRY THAT IS NOT A SERIAL PORT (2026-09-30, #362): PstRotatorAz, model 3. Its
 * backend is UDP, and it can still work as presented, because the port box is rotctld's `-r`,
 * which takes an address too. So it names no axes (Hamlib declares az/el, PstRotatorAz turns
 * azimuth only), and it brings its own port placeholder and hint (`PSTROTATOR`).
 */
export const ROTATOR_MODELS: { model: number; label: string }[] = [
  {
    model: 603,
    label:
      'Yaesu G-5500 / G-5500DC — GS-232B interface (az/el); also any GS-232B, and ERC V4 in its recommended mode (9600)',
  },
  { model: 601, label: 'Yaesu G-5500 / G-5500DC — GS-232A interface (az/el); also any GS-232A' },
  { model: 602, label: 'GS-232 (generic, az/el) — GS-232 clone boards; also EA4TX ARS-USB, LVB, ST2' },
  { model: 605, label: 'Yaesu/Kenpro GS-23 (az/el)' },
  { model: 606, label: 'Yaesu/Kenpro GS-232 (az/el)' },
  { model: 607, label: 'AMSAT LVB Tracker (az/el)' },
  { model: 901, label: 'SPID Rot2Prog (az/el)' },
  { model: 902, label: 'SPID Rot1Prog (az)' },
  { model: 903, label: 'SPID MD-01/02, ROT2 mode (az/el)' },
  { model: 202, label: 'EasyComm II' },
  { model: 204, label: 'EasyComm III' },
  { model: 401, label: 'Idiom Press Rotor-EZ (az)' },
  { model: 403, label: 'Hy-Gain DCU-1/DCU-1X (az)' },
  { model: 406, label: 'Hy-Gain DCU2/DCU3/YRC-1 (az)' },
  { model: 404, label: 'DF9GR ERC, DCU-1 mode (az)' },
  { model: 405, label: 'Green Heron RT-21' },
  { model: 1001, label: 'M2 RC2800 (az/el)' },
  { model: 1701, label: 'Prosistel D (az)' },
  { model: 1703, label: 'Prosistel Combi-Track (az/el)' },
  { model: PSTROTATOR.model, label: 'PstRotatorAz / PstRotator (UDP)' },
  { model: 1, label: 'Dummy (testing — no hardware)' },
]

/** The FT-991/991A (Hamlib 1035, both share it): the one radio Nexus sends its power to again after a band or mode
 *  change, and only with its own switch on (`puts_old_levels_back` in tempo-audio's rigmodels.rs). */
const BRINGS_ITS_POWER_BACK = 1035

/** What the rotator does when a pass ends. The stored `value` is the token the backend reads;
 * only the LABEL is prose, so it resolves from the catalog at the call site. */
const ROT_POST_PASS: { value: string; labelKey: MessageKey }[] = [
  { value: 'stop', labelKey: 'settings.rotator.postPass.stop' },
  { value: 'park', labelKey: 'settings.rotator.postPass.park' },
  { value: 'ready', labelKey: 'settings.rotator.postPass.ready' },
]

/** What the settled rotator line says beside the connection: a rotator set to move by itself after a pass, or to go
 * past 90° of elevation. Nothing for one left as it ships, or for no rotator at all. */
function movesByItself(s: Settings): string[] {
  if (!((s.rotatorModel ?? 0) > 0 || s.rotatorHost?.trim())) return []
  const pass = (s.rotPostPass ?? '').trim().toLowerCase()
  return [
    pass === 'park' ? t('settings.rotator.settled.park') : pass === 'ready' ? t('settings.rotator.settled.ready') : '',
    s.rotAllowFlip ? t('settings.rotator.settled.flip') : '',
  ]
}

/** Pick just the per-radio CAT/audio/PTT/rotator/native fields — the flat rig form and a radio
 * profile share these exact field names, so this serves BOTH directions: build the save patch
 * from the form, and load a radio's profile into the form (`{...form, ...radioPatch(profile)}`). */
/** The amplifier TX delay a typed value stands for: whole 10 ms steps from 0 to 500, and 0 for
 * anything that is not a number, so the form can only ever hold a value the radio loop takes. */
export function ampTxDelayFromInput(raw: string): number {
  const n = Number(raw)
  if (!Number.isFinite(n)) return 0
  return Math.min(500, Math.max(0, Math.round(n / 10) * 10))
}

/**
 * Amplifier family tokens and their names.
 *
 * NOT prose. The values are the exact strings Rust stores
 * in `amp_model` ('' | 'spe' | 'kpa') and the labels are manufacturers' product names, which are
 * the same in every language — a translated "SPE Expert 1.3K-FA" names no amplifier anyone owns.
 * The one word that IS prose, "no amplifier", goes through the catalog.
 */
const AMP_FAMILIES = [
  { value: 'spe', label: 'SPE Expert 1.3K-FA / 1.5K-FA / 2K-FA' },
  { value: 'kpa', label: 'Elecraft KPA500 / KPA1500' },
] as const

interface SettingsRotatorAmpLimitsProps {
  radio: RadioStatus | undefined
  form: Settings
  markDirty: () => void
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  rotOther: boolean
  setRotOther: React.Dispatch<React.SetStateAction<boolean>>
  setRotCustom: React.Dispatch<React.SetStateAction<string>>
  rotCustom: string
  update: (key: FieldKey, raw: string) => void
  updateNum: (key: FieldKey, value: number) => void
  updateBool: (key: FieldKey, value: boolean) => void
  locked: (key: FieldKey) => boolean
  setAtStation: (key: FieldKey) => JSX.Element | null
  thisRadio: () => JSX.Element | null
  /** The model of the radio shown, as the station has it: not one picked and still waiting for Apply. */
  savedRigModel: number | undefined
  goTo: (section: string) => void
  parsecPresence: ParsecPresence | null | undefined
  freedv: FreedvState | null | undefined
}

export function SettingsRotatorAmpLimits({
  radio,
  form,
  markDirty,
  setForm,
  fold,
  rotOther,
  setRotOther,
  setRotCustom,
  rotCustom,
  update,
  updateNum,
  updateBool,
  locked,
  setAtStation,
  thisRadio,
  savedRigModel,
  goTo,
  parsecPresence,
  freedv,
}: SettingsRotatorAmpLimitsProps) {
  /** On Other programs, whether the programs that share the radio may key it: that switch is on Power and safety. */
  const mayKey = (on: boolean, label: string) => {
    const link = <button type="button" className="settings-linkbtn" onClick={() => goTo('who-may-transmit')} />
    return (
      <span className="settings-hint">
        {on ? (
          <T k="settings.group.mayKey.on" vals={{ name: label }} tags={{ link }} />
        ) : (
          <T k="settings.group.mayKey.off" vals={{ name: label }} tags={{ link }} />
        )}
      </span>
    )
  }

  // #165: where sharing really is — the station's answer while it serves, else the setting.
  const sharePort = radio?.catSharePort ?? (form?.catBrokerPort || 4532)

  // Per-mode RF-power ceiling: shown as a PERCENT (0–100), stored as a 0–1 fraction; empty = no
  // cap (null). Clamped 0–100 so a fat-finger can't store a >100% "cap"; junk input is ignored.
  const updatePowerCap = (key: 'maxPowerPhone' | 'maxPowerCw' | 'maxPowerDigital', pct: string) => {
    markDirty()
    const t = pct.trim()
    const frac = t === '' ? null : Math.min(100, Math.max(0, Number(t))) / 100
    setForm((prev) =>
      prev
        ? { ...prev, [key]: t !== '' && !Number.isFinite(frac as number) ? prev[key] : frac }
        : prev,
    )
  }
  const capPct = (v: number | null | undefined): string => (v == null ? '' : String(Math.round(v * 100)))

  // The high-SWR cutoff's threshold. NOT nullable — blank means "the operator is mid-edit",
  // not "no cutoff", and the switch beside it is what turns the feature off. So a blank or a
  // junk entry KEEPS the previous value rather than storing 0, which would be a cutoff that
  // fires on the first reading of every transmission. (Rust clamps again on read; this is the
  // near guard, not the only one.)
  const updateSwrThreshold = (raw: string) => {
    markDirty()
    const n = Number(raw.trim())
    if (raw.trim() === '' || !Number.isFinite(n)) return
    setForm((prev) => (prev ? { ...prev, swrStopThreshold: Math.min(99, Math.max(1, n)) } : prev))
  }

  // The rotator twin, and it exists because the rotator picker did NOT have one: picking a
  // model wrote `rotatorModel` and nothing else, so a SPID or a Green Heron kept the app-wide
  // 9600 that its backend does not run at. Same rule, same shape — see `ROT_FIXED_BAUD`.
  const selectRotator = (modelNum: number) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const baud = baudForRotator(modelNum, prev.rotatorBaud ?? 9600)
      return { ...prev, rotatorModel: modelNum, ...(baud ? { rotatorBaud: baud } : {}) }
    })
  }

  return (
    <>
          <>
          <SettingsSection id="rotator" {...fold('rotator')}>
            <legend>{t('settings.rotator.legend')}</legend>
            <Help k="settings.rotator.note" note />
            <div className="settings-grid">
              {/* THE MODEL AND ITS PORT LIVE HERE NOW. They were inside Rig &amp; CAT, which
                  meant the one affordance the app has for a silent rotator — the cockpit's
                  "Rotator not answering" chip, whose whole job is the model/port — deep-linked
                  to a section that contained neither, and a Settings search for "rotator"
                  landed on the pointing manners alone (rotor review 2026-08-18, findings
                  26/32/42/50). The registry says where a setting lives; this is where the
                  registry always said the rotator lived. */}
              <SettledLine
                group="rotator"
                values={(inUse) => [
                  (inUse.rotatorModel ?? 0) > 0
                    ? (ROTATOR_MODELS.find((r) => r.model === inUse.rotatorModel)?.label.split(' — ')[0] ?? String(inUse.rotatorModel))
                    : '',
                  (inUse.rotatorModel ?? 0) > 1 ? inUse.rotatorPort : '',
                  (inUse.rotatorModel ?? 0) > 1 && inUse.rotatorBaud ? String(inUse.rotatorBaud) : '',
                  inUse.rotatorHost,
                  ...movesByItself(inUse),
                ]}
              />
              <Waits group="rotator">
              <SettingsField as="div">
                <span className="settings-label">{t('settings.rotator.model.label')}</span>
                {(() => {
                  const model = form.rotatorModel ?? 0
                  const curated = new Set(['0', ...ROTATOR_MODELS.map((r) => String(r.model))])
                  const modelStr = String(model)
                  const isOther = rotOther || !curated.has(modelStr)
                  return (
                    <>
                      <select
                        className="settings-input"
                        value={isOther ? 'other' : modelStr}
                        onChange={(e) => {
                          const v = e.target.value
                          if (v === 'other') {
                            setRotOther(true)
                            setRotCustom(model > 0 ? String(model) : '')
                          } else {
                            setRotOther(false)
                            selectRotator(Number(v))
                          }
                        }}
                        aria-label={t('settings.rotator.model.label')}
                      >
                        <option value="0">{t('settings.rotator.model.none')}</option>
                        {ROTATOR_MODELS.map((r) => (
                          <option key={r.model} value={r.model}>
                            {r.label}
                          </option>
                        ))}
                        <option value="other">{t('settings.rotator.model.other')}</option>
                      </select>
                      {isOther && (
                        <input
                          className="settings-input"
                          type="number"
                          min="1"
                          placeholder={t('settings.rotator.model.number.placeholder')}
                          // Falls back to the CONFIGURED model rather than staying blank: the
                          // box is local state seeded only when the operator picks "Other" by
                          // hand, so re-opening Settings — or switching radios — used to render
                          // an empty field over a perfectly good saved model number.
                          value={rotCustom || (model > 0 ? String(model) : '')}
                          onChange={(e) => {
                            setRotCustom(e.target.value)
                            const n = Number(e.target.value)
                            // Only ever commit a REAL model; an incomplete
                            // entry leaves the last valid value in the form.
                            if (Number.isInteger(n) && n > 0) selectRotator(n)
                          }}
                          aria-label={t('settings.rotator.model.number.aria')}
                        />
                      )}
                    </>
                  )
                })()}
                <Help k="settings.rotator.model.hint" />
              </SettingsField>

              {(form.rotatorModel ?? 0) > 1 && (
                <SettingsField as="div">
                  <span className="settings-label">{t('settings.rotator.port.label')}</span>
                  <div className="settings-inline-pair">
                    <input
                      className="settings-input"
                      type="text"
                      value={form.rotatorPort ?? ''}
                      placeholder={
                        (form.rotatorModel ?? 0) === PSTROTATOR.model ? PSTROTATOR.address : undefined
                      }
                      onChange={(e) => update('rotatorPort', e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                      aria-label={t('settings.rotator.port.aria')}
                    />
                    <input
                      className="settings-input"
                      type="number"
                      value={form.rotatorBaud ?? 9600}
                      onChange={(e) => {
                        const n = Number(e.target.value)
                        if (!Number.isNaN(n)) updateNum('rotatorBaud', n)
                      }}
                      aria-label={t('settings.rotator.baud.aria')}
                      title={t('settings.rotator.baud.title')}
                    />
                  </div>
                  {/* The old hint here said "GS-232 default 9600" to EVERY model, which is how
                      a SPID owner (600 baud) was told the number that kills his rotator was
                      right. It now names THIS model's own declared rate, and says so loudly
                      when the saved value cannot work. */}
                  {(() => {
                    // PstRotatorAz has no line rate to match: its hint says where it listens,
                    // and where Nexus listens for its replies.
                    if ((form.rotatorModel ?? 0) === PSTROTATOR.model) {
                      return (
                        <Help k="settings.rotator.port.hint.pstRotator" vals={{
                            address: PSTROTATOR.address,
                            reply: PSTROTATOR.reply,
                          }} />
                      )
                    }
                    const only = ROT_FIXED_BAUD.get(form.rotatorModel ?? 0)
                    const set = form.rotatorBaud ?? 9600
                    if (only === undefined) {
                      return (
                        <Help k="settings.rotator.baud.hint.any" />
                      )
                    }
                    // ⚠️ THE RATES GO IN AS ALREADY-FORMATTED STRINGS. `toLocaleString()` on a
                    // baud rate is the defect the Rig & CAT baud picker has (a German install
                    // reads "9.600"), and it is NOT fixed here: passing the numbers would let
                    // `invariantNumber` render "9600" and change visible English, which this
                    // batch may not do. Both fix together, in their own change.
                    if (only === set) {
                      return (
                        <span className="settings-hint">
                          {t('settings.rotator.baud.hint.fixed', { rate: only.toLocaleString() })}
                        </span>
                      )
                    }
                    return (
                      <span className="settings-hint settings-warn">
                        <T
                          k="settings.rotator.baud.hint.wrong"
                          tags={{ b: <strong /> }}
                          vals={{ rate: only.toLocaleString(), set: set.toLocaleString() }}
                        />
                      </span>
                    )
                  })()}
                </SettingsField>
              )}

              <SettingsField as="div">
                <span className="settings-label">{t('settings.rotator.external.label')}</span>
                <input
                  className="settings-input"
                  type="text"
                  value={form.rotatorHost}
                  placeholder={t('settings.rotator.external.placeholder')}
                  onChange={(e) => update('rotatorHost', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={t('settings.rotator.external.aria')}
                />
                <Help k="settings.rotator.external.hint" />
              </SettingsField>

              <SettingsField as="div">
                <span className="settings-label">{t('settings.rotator.park.label')}</span>
                <div className="settings-inline-pair">
                  <input
                    className="settings-input"
                    type="number"
                    inputMode="decimal"
                    value={form.rotParkAz ?? 0}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n)) updateNum('rotParkAz', n)
                    }}
                    aria-label={t('settings.rotator.park.az.aria')}
                  />
                  <input
                    className="settings-input"
                    type="number"
                    inputMode="decimal"
                    value={form.rotParkEl ?? 0}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n)) updateNum('rotParkEl', n)
                    }}
                    aria-label={t('settings.rotator.park.el.aria')}
                  />
                </div>
                <Help k="settings.rotator.park.hint" />
              </SettingsField>

              <SettingsField as="div">
                <span className="settings-label">{t('settings.rotator.ready.label')}</span>
                <div className="settings-inline-pair">
                  <input
                    className="settings-input"
                    type="number"
                    inputMode="decimal"
                    value={form.rotReadyAz ?? 0}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n)) updateNum('rotReadyAz', n)
                    }}
                    aria-label={t('settings.rotator.ready.az.aria')}
                  />
                  <input
                    className="settings-input"
                    type="number"
                    inputMode="decimal"
                    value={form.rotReadyEl ?? 0}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n)) updateNum('rotReadyEl', n)
                    }}
                    aria-label={t('settings.rotator.ready.el.aria')}
                  />
                </div>
                <Help k="settings.rotator.ready.hint" />
              </SettingsField>

              <label className="settings-field">
                <span className="settings-label">{t('settings.rotator.postPass.label')}</span>
                <select
                  className="settings-input"
                  value={form.rotPostPass ?? 'stop'}
                  onChange={(e) => update('rotPostPass', e.target.value)}
                  aria-label={t('settings.rotator.postPass.aria')}
                >
                  {ROT_POST_PASS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t(o.labelKey)}
                    </option>
                  ))}
                </select>
                <span className="settings-hint">{t('settings.rotator.postPass.hint')}</span>
              </label>

              {/* In the four boxes below, an empty box or a lone "-" is NaN, never 0: a 0 written back into the box takes
                  the minus away from the number being typed. `required` keeps an empty one from being saved. */}
              <SettingsField as="div">
                <span className="settings-label">{t('settings.rotator.tolerance.label')}</span>
                <div className="settings-inline-pair">
                  <input
                    className="settings-input"
                    type="number"
                    min="0"
                    step="any"
                    required
                    inputMode="decimal"
                    value={Number.isNaN(form.rotTolAzDeg) ? '' : form.rotTolAzDeg ?? 2}
                    onChange={(e) => updateNum('rotTolAzDeg', e.target.valueAsNumber)}
                    aria-label={t('settings.rotator.tolerance.az.aria')}
                  />
                  <input
                    className="settings-input"
                    type="number"
                    min="0"
                    step="any"
                    required
                    inputMode="decimal"
                    value={Number.isNaN(form.rotTolElDeg) ? '' : form.rotTolElDeg ?? 2}
                    onChange={(e) => updateNum('rotTolElDeg', e.target.valueAsNumber)}
                    aria-label={t('settings.rotator.tolerance.el.aria')}
                  />
                </div>
                <Help k="settings.rotator.tolerance.hint" />
              </SettingsField>

              <SettingsField as="div">
                <span className="settings-label">{t('settings.rotator.calibration.label')}</span>
                <div className="settings-inline-pair">
                  <input
                    className="settings-input"
                    type="number"
                    step="any"
                    required
                    inputMode="decimal"
                    value={Number.isNaN(form.rotCalAzDeg) ? '' : form.rotCalAzDeg ?? 0}
                    onChange={(e) => updateNum('rotCalAzDeg', e.target.valueAsNumber)}
                    aria-label={t('settings.rotator.calibration.az.aria')}
                  />
                  <input
                    className="settings-input"
                    type="number"
                    step="any"
                    required
                    inputMode="decimal"
                    value={Number.isNaN(form.rotCalElDeg) ? '' : form.rotCalElDeg ?? 0}
                    onChange={(e) => updateNum('rotCalElDeg', e.target.valueAsNumber)}
                    aria-label={t('settings.rotator.calibration.el.aria')}
                  />
                </div>
                <Help k="settings.rotator.calibration.hint" />
              </SettingsField>

              <label className="settings-field">
                <span className="settings-label">{t('settings.rotator.flip.label')}</span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={!!form.rotAllowFlip}
                    onChange={(e) => updateBool('rotAllowFlip', e.target.checked)}
                    aria-label={t('settings.rotator.flip.aria')}
                  />
                  <span className="settings-hint">
                    <T k="settings.rotator.flip.hint" tags={{ b: <strong /> }} />
                  </span>
                </span>
              </label>
              </Waits>
            </div>
          </SettingsSection>

          {/* Amplifier configuration belongs to the active radio profile. Remote
              can save only the follow-band choice here; model and port remain
              local settings. Guarded operate and band steps live in AmpStrip. */}
          <SettingsSection id="amplifier" {...fold('amplifier')}>
            <legend>{t('settings.amplifier.legend')}</legend>
            <Help k="settings.amplifier.note" note />
            <div className="settings-grid">
              <SettingsField as="div">
                <span className="settings-label">{t('settings.amplifier.model.label')}</span>
                <select
                  className="settings-input"
                  value={form.ampModel ?? ''}
                  onChange={(e) => {
                    update('ampModel', e.target.value)
                    // Only a KPA1500 has a network port; any other family goes back to serial.
                    if (e.target.value !== 'kpa' && ampPortIsNetwork(form.ampPort ?? '')) {
                      update('ampPort', '')
                    }
                  }}
                  aria-label={t('settings.amplifier.model.label')}
                >
                  <option value="">{t('settings.amplifier.model.none')}</option>
                  {AMP_FAMILIES.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <Help k="settings.amplifier.model.hint" />
              </SettingsField>

              {/* The port field appears only once a family is picked — the rotator's pattern,
                  and the reason is the same: an empty port box under "no amplifier" invites an
                  operator to fill it in and then wonder why nothing happened. */}
              {/* A KPA1500 can also be reached over the network. The choice is not stored on its
                  own: an address of the form host:port IS the network (ui/src/settings/
                  ampAddress.ts), so a radio profile carries it in the existing port field. */}
              {(form.ampModel ?? '') === 'kpa' && (
                <SettingsField as="div">
                  <span className="settings-label">{t('settings.amplifier.link.label')}</span>
                  <select
                    className="settings-input"
                    value={ampPortIsNetwork(form.ampPort ?? '') ? 'network' : 'serial'}
                    onChange={(e) =>
                      update('ampPort', e.target.value === 'network' ? joinAmpAddress('', KPA_NET_PORT) : '')
                    }
                    aria-label={t('settings.amplifier.link.label')}
                  >
                    <option value="serial">{t('settings.amplifier.link.serial')}</option>
                    <option value="network">{t('settings.amplifier.link.network')}</option>
                  </select>
                  <Help k="settings.amplifier.link.hint" />
                </SettingsField>
              )}
              {(form.ampModel ?? '') === 'kpa' && ampPortIsNetwork(form.ampPort ?? '') && (
                <SettingsField as="div">
                  <span className="settings-label">{t('settings.amplifier.host.label')}</span>
                  <input
                    className="settings-input"
                    type="text"
                    value={splitAmpAddress(form.ampPort ?? '').host}
                    onChange={(e) =>
                      update('ampPort', joinAmpAddress(e.target.value, splitAmpAddress(form.ampPort ?? '').port))
                    }
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={t('settings.amplifier.host.label')}
                  />
                  <Help k="settings.amplifier.host.hint" />
                </SettingsField>
              )}
              {(form.ampModel ?? '') === 'kpa' && ampPortIsNetwork(form.ampPort ?? '') && (
                <SettingsField as="div">
                  <span className="settings-label">{t('settings.amplifier.netPort.label')}</span>
                  <input
                    className="settings-input"
                    type="number"
                    min={1}
                    max={65535}
                    value={splitAmpAddress(form.ampPort ?? '').port}
                    onChange={(e) =>
                      update('ampPort', joinAmpAddress(splitAmpAddress(form.ampPort ?? '').host, Number(e.target.value)))
                    }
                    aria-label={t('settings.amplifier.netPort.label')}
                  />
                  <Help k="settings.amplifier.netPort.hint" />
                </SettingsField>
              )}
              {(form.ampModel ?? '') !== '' && !((form.ampModel ?? '') === 'kpa' && ampPortIsNetwork(form.ampPort ?? '')) && (
                <SettingsField as="div">
                  <span className="settings-label">{t('settings.amplifier.port.label')}</span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.ampPort ?? ''}
                    onChange={(e) => update('ampPort', e.target.value)}
                    autoComplete="off"
                    aria-label={t('settings.amplifier.port.label')}
                  />
                  <Help k="settings.amplifier.port.hint" />
                </SettingsField>
              )}
              {/* Band-follow. Shown only once a port is set, because until then there is no
                  amplifier to follow anything and the switch would be a promise about nothing.
                  OFF by default and deliberately so: this is the one amplifier control that
                  acts without the operator's hand on it. */}
              {(form.ampModel ?? '') !== '' && (form.ampPort ?? '') !== '' && (
                <div className="settings-field">
                  <label className="settings-check">
                    <input
                      type="checkbox"
                      checked={form.ampFollowBand ?? false}
                      onChange={(e) => updateBool('ampFollowBand', e.target.checked)}
                    />
                    <span>{t('settings.amplifier.follow.label')}</span>
                  </label>
                  <span className="settings-hint">{t('settings.amplifier.follow.hint')}</span>
                </div>
              )}
              {/* The amplifier TX delay: how long after the key the radio loop holds Nexus's audio
                  back, so an amplifier keyed from the radio switches before RF reaches it. Shown
                  whatever the model above: an amplifier keyed from the radio's TX/linear jack needs
                  no amplifier control in Nexus. 0 to 500 in steps of 10 (Rust holds it to 500 on
                  read too); set at the station only. */}
              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.amplifier.txDelay.label')}{' '}
                  <span className="settings-value">
                    {t('settings.amplifier.txDelay.value', { ms: form.ampTxDelayMs ?? 0 })}
                  </span>
                </span>
                <input disabled={locked('ampTxDelayMs')} data-setting="ampTxDelayMs"
                  className="settings-slider"
                  type="range"
                  min="0"
                  max="500"
                  step="10"
                  value={String(form.ampTxDelayMs ?? 0)}
                  onChange={(e) => updateNum('ampTxDelayMs', ampTxDelayFromInput(e.target.value))}
                  aria-label={t('settings.amplifier.txDelay.label')}
                />
                {setAtStation('ampTxDelayMs')}
                <span className="settings-hint">{t('settings.amplifier.txDelay.hint')}</span>
              </label>
              {/* The placeholder below is a POWER in watts — a token, so it stays written
                  here exactly as the example addresses and device names in Rig & CAT do. */}
              <SettingsField as="div">
                <label className="settings-label" htmlFor="station-power">
                  {t('settings.digital.stationPower.label')}
                </label>
                <input
                  id="station-power"
                  className="settings-input"
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={form.stationPowerW ?? ''}
                  onChange={(e) => {
                    markDirty()
                    const raw = e.target.value.trim()
                    const num = raw === '' ? null : Number(raw)
                    setForm((prev) =>
                      prev
                        ? {
                            ...prev,
                            stationPowerW:
                              num !== null && Number.isNaN(num) ? prev.stationPowerW : num,
                          }
                        : prev,
                    )
                  }}
                />
                <Help k="settings.digital.stationPower.hint" />
              </SettingsField>
              {/* #534, #817. Beside Station power because it logs that figure. Per radio (it rides the
                  radio patch); LOGGING ONLY — nothing here touches RF power or keying. */}
              <SettingsField>
                <span className="settings-label">{t('settings.digital.stationPowerWithAmp.label')}</span>
                <select
                  className="settings-input"
                  value={form.logStationPowerWithAmp ? 'station' : 'measured'}
                  onChange={(e) => updateBool('logStationPowerWithAmp', e.target.value === 'station')}
                  aria-label={t('settings.digital.stationPowerWithAmp.label')}
                >
                  <option value="measured">{t('settings.digital.loggedPower.measured')}</option>
                  <option value="station">{t('settings.digital.loggedPower.station')}</option>
                </select>
                {/* With no Station power the engine logs the measured figure (`log_power_now`). Its place is kept
                    while it does not show, so picking an entry moves nothing on the page. */}
                <span
                  className="settings-hint"
                  style={{ visibility: form.logStationPowerWithAmp && !((form.stationPowerW ?? 0) > 0) ? undefined : 'hidden' }}
                >
                  {t('settings.digital.loggedPower.noStation')}
                </span>
                <Help k="settings.digital.stationPowerWithAmp.hint" />
              </SettingsField>
            </div>
          </SettingsSection>

          {/* Everything Rig Control accepted because its NAME had no exclusion criterion. A
              subsystem heading in a radio app admits anything rig-adjacent, so "Rig Control"
              had grown to hold the rotator, band-edge tones, per-mode power caps, the setup
              backup, rig sharing and foreign-PTT permission — 1,011 lines, most of which an
              operator hunting a COM port had to scroll past. These are real settings and they
              keep working exactly as before; they are transmit POLICY and station plumbing, not
              the CAT link, so they get a heading that says so and stop burying it. */}
          <SettingsSection id="power" {...fold('power')}>
            <legend>{t('settings.group.power')}</legend>
            <div className="settings-grid">
              {/* ⭐ THE RIG'S RATED OUTPUT — full scale for the Phone cockpit's analog PO arc.
                  PER-RADIO, which is why it sits in the rig form rather than with the power
                  CAPS in Transmit limits: a station with a QRP set and a 100 W rig has two
                  different meters, and one station-wide number would be wrong for one of them
                  on every radio switch. It is also a different KIND of number from the cap —
                  the cap is a fraction of this — so pairing them would invite reading one as
                  the other. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.rigControl.ratedWatts.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min={1}
                  max={2000}
                  step={1}
                  inputMode="numeric"
                  value={String(form.ratedWatts ?? 100)}
                  onChange={(e) => {
                    updateNum('ratedWatts', Number(e.target.value))
                    // Typed by the operator, so a rating of 100 W counts as entered too.
                    setForm((prev) => (prev ? { ...prev, ratedWattsTyped: true } : prev))
                  }}
                />
                <span className="settings-hint">{t('settings.rigControl.ratedWatts.hint')}</span>
              </label>

              {/* TUNE POWER (#, the MFJ-loop report). The one control in these two sub-groups
                  whose strings come from the CATALOG, and deliberately: the English-only rule
                  above exists because MOVING the FT-mode TX/timing wording risks WSJT-X parity
                  that CI cannot check. Nothing is being moved here — this control is new, WSJT-X
                  has no equivalent, and it is on no cockpit's stop-line census. Its hint carries
                  a correctness warning (it can only turn the rig DOWN) that a German, Spanish or
                  French operator needs exactly as much as an English one.

                  ⚠️ `Option<u8>`: EMPTY MEANS null, not 0. `None` is load-bearing — the radio
                  loop declines to touch the power at all rather than guess, because leaving a
                  rig at 10 W for the rest of a session is a worse bug than the one this fixes.
                  A 0 here would read as "tune at zero power". */}
              <div className="settings-field">
                <label>
                  <span className="settings-label">{t('settings.digital.tunePower.label')}</span>
                  <input
                    className="settings-input"
                    type="number"
                    min={1}
                    max={100}
                    value={form.tunePowerPct ?? ''}
                    onChange={(e) => {
                      markDirty()
                      const raw = e.target.value
                      const pct =
                        raw === '' ? null : Math.min(100, Math.max(1, Number(raw) || 1))
                      setForm((prev) => (prev ? { ...prev, tunePowerPct: pct } : prev))
                    }}
                  />
                </label>
                <span className="settings-hint">{t('settings.digital.tunePower.hint')}</span>
                {/* On the Flex native client with Tune as the radio's own carrier, the radio's
                    tune power is used and Nexus writes none: the row says so, with the value. */}
                {radio?.flexTune && (
                  <span className="settings-hint">
                    {radio.flexTune.powerPct != null
                      ? t('settings.digital.tunePower.flexHint', { pct: radio.flexTune.powerPct })
                      : t('settings.digital.tunePower.flexHintNoValue')}
                  </span>
                )}
              </div>

              {/* #707. By the model the station has saved: a radio given another model starts with this off, so
                  a yes to a model still waiting for Apply would be lost at that Apply. */}
              {savedRigModel === BRINGS_ITS_POWER_BACK && (
                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.power.keepSet.label')}</span>
                    <button disabled={locked('keepSetPower')} data-setting="keepSetPower"
                      type="button"
                      role="switch"
                      aria-checked={form.keepSetPower === true}
                      className={`toggle${form.keepSetPower === true ? ' on' : ''}`}
                      onClick={() => updateBool('keepSetPower', form.keepSetPower !== true)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  {setAtStation('keepSetPower')}
                  <span className="settings-hint">{t('settings.power.keepSet.hint')}</span>
                  <span className="settings-hint settings-warn">{t('settings.power.keepSet.amplifier')}</span>
                </div>
              )}
            </div>
          </SettingsSection>

          <SettingsSection id="transmit-limits" {...fold('transmit-limits')}>
            <legend>{t('settings.transmit.legend')}</legend>
            {/* Band-edge tones live with the RIG, not with Digital: useBandEdgeTones is
                called at App top level off snap.radio.txAllowed (App.tsx:739), so the cue
                fires on phone and CW exactly as it does on FT8. It was only ever filed
                under Digital by accident. */}
            <SettingsField as="div">
              <label className="settings-toggle">
                <span className="settings-label">{t('settings.transmit.bandEdgeTones.label')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.bandEdgeTones !== false}
                  className={`toggle${form.bandEdgeTones !== false ? ' on' : ''}`}
                  onClick={() => updateBool('bandEdgeTones', form.bandEdgeTones === false)}
                >
                  <span className="toggle-knob" />
                </button>
              </label>
              <Help k="settings.transmit.bandEdgeTones.hint" />
            </SettingsField>

            <div className="settings-field">
              <span className="settings-label">{t('settings.transmit.powerCaps.label')}</span>
              <div className="settings-power-caps">
                {/* The three names are MODE names — tokens, exactly as they are everywhere else
                    in this panel — and the cap itself is a percentage. Only the prose moved. */}
                {(
                  [
                    ['Phone', 'maxPowerPhone'],
                    ['CW', 'maxPowerCw'],
                    ['Digital', 'maxPowerDigital'],
                  ] as const
                ).map(([label, key]) => (
                  <label key={key} className="settings-power-cap">
                    <span>{label}</span>
                    <input disabled={locked(key)} data-setting={key}
                      type="number"
                      min={0}
                      max={100}
                      inputMode="numeric"
                      placeholder="—"
                      value={capPct(form[key])}
                      onChange={(e) => updatePowerCap(key, e.target.value)}
                    />
                    <span className="settings-power-cap-unit">%</span>
                  </label>
                ))}
              </div>
              <SafetySave keys={['maxPowerPhone', 'maxPowerCw', 'maxPowerDigital']} />
              {setAtStation('maxPowerPhone')}
              {thisRadio()}
              <span className="settings-hint">{t('settings.transmit.powerCaps.hint')}</span>
            </div>

            {/* The high-SWR cutoff. Off by default, and DISABLED outright on a radio whose SWR
                scale Nexus cannot stand behind — `radio.swrScaleVerified` comes from the
                engine (native Icom CI-V, or a Flex's own VITA meters), and #292 is why: a
                Xiegu reads 1.2:1 on its own meter and reports 6:1 here, so a cutoff there
                would unkey that operator's transmitter on every over. Absent `radio` (the
                setup wizard, the Remote projection) reads as unverified, which is the safe
                direction for a control that stops transmissions. The engine refuses it
                independently — this is the explanation, not the guard.

                ⚠️ AND A THIRD STATE, which is the one that was lying (2026-09-20). A Flex's
                scale IS on the allow-list, but the only thing that PRODUCES it is the native
                VITA meter worker, which runs only under the native panadapter — off by
                default. So the stock Flex station read "verified" while nothing was
                measuring. `radio.flexMeterStream` is that worker, observed from the object
                rather than from `flexNativePan` (the toggle stands with no radio address, or
                with a start that failed).

                LEFT ENABLED, NOT DISABLED, deliberately. Disabled here means "this radio can
                never do this" (#292, a bench fact the operator cannot change); this is
                temporary and self-serviceable, and greying the control out would hide it at
                the moment they are trying to make it work, while the stored preference stays
                live in the engine and would take effect the instant the worker came up. The
                warning REPLACES the reassuring text rather than sitting beside it, so the
                false all-clear is gone either way, and it names the control that fixes it —
                which a disabled toggle cannot. */}
            <div className="settings-field">
              <label className="settings-toggle">
                <span className="settings-label">{t('settings.transmit.swrStop.label')}</span>
                <button disabled={locked('swrStopEnabled') || !radio?.swrScaleVerified} data-setting="swrStopEnabled"
                  type="button"
                  role="switch"
                  aria-checked={form.swrStopEnabled === true}
                  className={`toggle${form.swrStopEnabled === true ? ' on' : ''}`}
                  onClick={() => updateBool('swrStopEnabled', form.swrStopEnabled !== true)}
                >
                  <span className="toggle-knob" />
                </button>
              </label>
              <label className="settings-power-cap">
                <span>{t('settings.transmit.swrStop.threshold')}</span>
                <input disabled={locked('swrStopThreshold') || !radio?.swrScaleVerified || form.swrStopEnabled !== true}
                  data-setting="swrStopThreshold"
                  type="number"
                  min={1}
                  max={99}
                  step={0.1}
                  inputMode="decimal"
                  value={form.swrStopThreshold ?? 2.5}
                  onChange={(e) => updateSwrThreshold(e.target.value)}
                />
                <span className="settings-power-cap-unit">:1</span>
              </label>
              <SafetySave keys={['swrStopThreshold']} />
              {setAtStation('swrStopEnabled')}
              {/* ⚠️ THE MODEL COMES FROM THE ACTIVE RADIO, NOT FROM `form`. `form` mirrors
                  `editingRadioId`, which is decoupled from `activeRadioId` (see :1464) — while
                  `radio` is always the ACTIVE radio's live state. Reading the two together asked
                  ONE question of TWO different radios, and both directions were wrong on a
                  dual-radio station: opening a non-Flex profile while a Flex operates restored
                  `hint`, the reassuring line about a cutoff that cannot fire — the exact false
                  all-clear this branch exists to delete; and opening the Flex profile while a
                  verified radio operates warned that a LIVE cutoff was dead, which teaches the
                  operator to distrust a warning that is usually right.
                  This file already forbids the same mistake for `test_cat` at :2452 — "a green
                  tick earned by the OTHER radio … it's what hid the CAT-flip bug through a whole
                  review." Found by the operator review of the pushed range, 2026-09-21. */}
              <span className="settings-hint">
                {!radio?.swrScaleVerified
                  ? t('settings.transmit.swrStop.unverified')
                  : [2036, 23005].includes(
                        form.radios?.find((r) => r.id === form.activeRadio)?.rigModel ??
                          form.rigModel,
                      ) && radio?.flexMeterStream !== true
                    ? t('settings.transmit.swrStop.noMeterStream')
                    : t('settings.transmit.swrStop.hint')}
              </span>
            </div>

            <div className="settings-field">
            <label className="settings-field-in">
              <span className="settings-label">{t('settings.transmit.txWatchdog.label')}</span>
              <input disabled={locked('txWatchdogMin')} data-setting="txWatchdogMin"
                className="settings-input"
                type="number"
                inputMode="numeric"
                min="0"
                value={String(form.txWatchdogMin)}
                placeholder="6"
                onChange={(e) => update('txWatchdogMin', e.target.value)}
                autoComplete="off"
              />
              {setAtStation('txWatchdogMin')}
              <span className="settings-hint">{t('settings.transmit.txWatchdog.hint')}</span>
            </label>
            <SafetySave keys={['txWatchdogMin']} />
            </div>

            {/* THE TUNE TIMEOUT (#487): the auto-release on a key-down tune carrier. It applies to
                Tune on every screen, so it sits with the transmit limits, beside the SWR cutoff,
                rather than in the FT8 group it used to be in. Same key, same save rule. */}
            <div className="settings-field">
              <label>
                <span className="settings-label">{t('settings.transmit.tuneTimeout.label')}</span>
                <input disabled={locked('tuneTimeoutSecs')} data-setting="tuneTimeoutSecs"
                  className="settings-input"
                  type="number"
                  min={1}
                  max={120}
                  value={form.tuneTimeoutSecs || 12}
                  onChange={(e) => {
                    // '' must mean "back to the 12 s default" — the generic
                    // numeric coercion turned a cleared field into a saved 0.
                    markDirty()
                    const n = e.target.value === '' ? 12 : Math.max(1, Number(e.target.value) || 12)
                    setForm((prev) => (prev ? { ...prev, tuneTimeoutSecs: n } : prev))
                  }}
                />
                {setAtStation('tuneTimeoutSecs')}
              </label>
              <SafetySave keys={['tuneTimeoutSecs']} />
              <span className="settings-hint">{t('settings.transmit.tuneTimeout.hint')}</span>
            </div>

            {/* PARSEC PRESENCE MODE (operator sign-off 2026-09-27 — a transmit-path feature, scoped
                exactly): when the operator's Parsec session drops, the station stops a latched PTT,
                continuous RTTY/PSK and Tune through their own stop paths. Stop-only and OFF by
                default; the engine is the guard (engine/parsec_presence.rs) and this is the switch
                and its explanation. Offered where the watcher runs — a Windows station, the Parsec
                host — explained as unavailable elsewhere, and never on the Remote page: the key is
                withheld from Remote's settings projection and that page's surface is frozen. The
                readout is what the station last found in Parsec's log, shown only while the switch
                AND the station both say the mode is on, so an unsaved flip never shows a status
                that belongs to the other setting. */}
            {parsecSwitchPlacement(IS_WINDOWS) === 'offered' && (
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.transmit.parsecStop.label')}</span>
                  <button disabled={locked('parsecPresenceStop')} data-setting="parsecPresenceStop"
                    type="button"
                    role="switch"
                    aria-checked={form.parsecPresenceStop === true}
                    className={`toggle${form.parsecPresenceStop === true ? ' on' : ''}`}
                    onClick={() => updateBool('parsecPresenceStop', form.parsecPresenceStop !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                {setAtStation('parsecPresenceStop')}
                <span className="settings-hint">{t('settings.transmit.parsecStop.hint')}</span>
                {form.parsecPresenceStop === true && parsecPresence && (
                  <span className="settings-hint" role="status">
                    {parsecStatusText(parsecPresence.status)}
                  </span>
                )}
              </div>
            )}
            {parsecSwitchPlacement(IS_WINDOWS) === 'unavailable' && (
              <div className="settings-field">
                <span className="settings-label">{t('settings.transmit.parsecStop.label')}</span>
                <span className="settings-hint">{t('settings.transmit.parsecStop.unavailable')}</span>
              </div>
            )}

            <Help k="settings.transmit.note" note>
              <T
                k="settings.transmit.note"
                tags={{ b: <strong />, code: <code />, em: <em /> }}
              />
            </Help>

          </SettingsSection>

          <SettingsSection id="rig-sharing" {...fold('rig-sharing')}>
            <legend>{t('settings.group.rigSharing')}</legend>
            {/* Sharing the rig with another program (#48, rogerloxton). A serial port is
                exclusive-open, so while Nexus holds it nothing else can — which is why VarAC
                and FreeDV cannot reach the radio and why the answer looks like "quit Nexus".
                But Nexus does not hoard the rig: it drives it through Hamlib's rigctld, which
                is a SERVER, and VarAC, FreeDV, WSJT-X, JS8Call, N1MM and fldigi all speak that
                protocol as "Hamlib NET rigctl". Pointing them here shares the radio live, both
                programs at once, no swapping cables and nothing to release.

                The address existed all along — `rigctld_port` is per-radio and validated
                unique — and was simply never shown to anyone. That is the whole defect. */}

            {/* THE share affordance (#53) — one block, and it advertises the CAT BROKER, not the
                Hamlib daemon's port. The daemon is torn down by Test CAT and every CAT-config
                save (eleven trigger fields), and rogerloxton's VarAC log shows what a shared
                client sees when its server restarts or stalls behind our serial polling: empty
                reads and doubled replies. The broker is Nexus itself answering from live state —
                microseconds, and it survives every reconfiguration. The Advanced broker toggle
                that used to live separately is merged here: two share affordances meant neither
                told the whole story. */}
            <SettingsField as="div">
              <span className="settings-label" id="settings-label-catBroker">{t('settings.transmit.share.label')}</span>
              <div className="rig-share-row">
                <button disabled={locked('catBroker')} data-setting="catBroker"
                  type="button"
                  role="switch"
                  aria-labelledby="settings-label-catBroker"
                  aria-checked={form.catBroker}
                  className={`toggle${form.catBroker ? ' on' : ''}`}
                  onClick={() => updateBool('catBroker', !form.catBroker)}
                >
                  <span className="toggle-knob" />
                </button>
                {setAtStation('catBroker')}
                {/* #165: WITH THE BIND REFUSED, THE ADDRESS IS NOT A FACT. The reporter runs
                    their own rigctld on 4532, so Nexus's broker asks for a port that is gone
                    — and this block printed `127.0.0.1:4532` regardless, an address to paste
                    into WSJT-X that nothing was listening on, beside a Copy button offering to
                    hand it over. The refusal had a sentence written for it from the first day;
                    it went to the connection log, which is not where anyone looks.

                    So the address and its Copy button are replaced, not annotated: an address
                    that is wrong is worse than no address, and the sentence in its place names
                    the switch directly above it as the way out. The engine writes this lane on
                    every broker decision in both directions, so a collision the operator fixes
                    clears it with no save and no restart. */}
                {form.catBroker && radio?.catShareError && (
                  <span className="rig-share-fault" role="alert">
                    {radio.catShareError}
                  </span>
                )}
                {/* #165: the port sharing REALLY serves on. When another program already holds
                    the port in Settings, the broker leaves it alone and moves to the next free
                    one, so the address to paste is the station's answer, not the setting. */}
                {form.catBroker && !radio?.catShareError && (
                  <>
                    <code className="rig-share-addr mono">
                      127.0.0.1:{sharePort}
                    </code>
                    <button
                      type="button"
                      className="settings-linkbtn"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(`127.0.0.1:${sharePort}`)
                          .catch(() => {})
                      }}
                      title={t('settings.transmit.share.copy.title')}
                    >
                      {t('settings.transmit.share.copy.action')}
                    </button>
                  </>
                )}
              </div>
              {form.catBroker && !radio?.catShareError && sharePort !== (form.catBrokerPort || 4532) && (
                <span className="settings-hint rig-share-moved" role="status">
                  {t('settings.transmit.share.moved', { wanted: form.catBrokerPort || 4532, port: sharePort })}
                </span>
              )}
              {/* The PROGRAM NAMES (VarAC, FreeDV, WSJT-X, JS8Call, fldigi) and the rig-model
                  name `Hamlib NET rigctl` are the other software's own, so they are written in
                  the sentence and emphasised by the markers this call site supplies. */}
              {form.catBroker ? (
                <Help k="settings.transmit.share.hint.on" stays tags={{ b: <strong />, em: <em /> }} />
              ) : (
                <Help k="settings.transmit.share.hint.off" stays tags={{ em: <em /> }} />
              )}
              {form.catBroker && mayKey(form.catBrokerPtt === true, t('settings.transmit.foreignPtt.label'))}
              {form.catBroker && (form.radios?.length ?? 0) > 1 && (
                <Help k="settings.transmit.share.hint.direct">
                  <T
                    k="settings.transmit.share.hint.direct"
                    tags={{
                      em: <em />,
                      code: <code className="rig-share-direct mono" />,
                    }}
                    vals={{ address: `127.0.0.1:${form.rigctldPort || 4534}` }}
                  />
                </Help>
              )}
            </SettingsField>

            <SettingsField>
              <span className="settings-label">
                {t('settings.rigControl.rigctldPort.label')}
              </span>
              <input
                className="settings-input"
                type="number"
                inputMode="numeric"
                value={String(form.rigctldPort)}
                placeholder="4534"
                onChange={(e) => update('rigctldPort', e.target.value)}
                autoComplete="off"
              />
              <Help k="settings.rigControl.rigctldPort.hint" />
            </SettingsField>
            {/* The CAT-broker toggle/port/PTT that lived here moved into the "Share this
                radio with other programs" block below (#53) — ONE share affordance. The
                port stays editable here for the rare collision, nothing else. */}
            {form.catBroker && (
              <SettingsField>
                <span className="settings-label">{t('settings.rigControl.sharingPort.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  value={String(form.catBrokerPort)}
                  placeholder="4532"
                  onChange={(e) => update('catBrokerPort', e.target.value)}
                  autoComplete="off"
                />
                <Help k="settings.rigControl.sharingPort.hint" />
              </SettingsField>
            )}
          </SettingsSection>

          <SettingsSection id="who-may-transmit" {...fold('who-may-transmit')}>
            <legend>{t('settings.group.whoMayTransmit')}</legend>
            {!form.catBroker && form.tciServer !== true && (
              <p className="settings-note">{t('settings.group.whoMayTransmit.none')}</p>
            )}
            {/* The third road to TX, whatever the two switches say (`Engine::answer_udp_reply` and its free text). */}
            {form.wsjtxUdp && (
              <p className="settings-note">
                {t('settings.group.whoMayTransmit.udp')}
                {form.wsjtxUdpAcceptOtherComputers === true &&
                  ` ${t('settings.group.whoMayTransmit.udpOthers', { name: t('settings.integrations.wsjtxUdpAccept.label') })}`}
              </p>
            )}
            {/* Shown where Other programs shows the address: that road never meets the switch below. */}
            {form.catBroker && (form.radios?.length ?? 0) > 1 && (
              <p className="settings-note">{t('settings.group.whoMayTransmit.direct')}</p>
            )}
            {form.catBroker && (
              <div className="settings-field">
                <span className="settings-label" id="settings-label-catBrokerPtt">{t('settings.transmit.foreignPtt.label')}</span>
                <button disabled={locked('catBrokerPtt')} data-setting="catBrokerPtt"
                  type="button"
                  role="switch"
                  aria-labelledby="settings-label-catBrokerPtt"
                  aria-checked={form.catBrokerPtt ?? false}
                  className={`toggle${form.catBrokerPtt ? ' on' : ''}`}
                  onClick={() => updateBool('catBrokerPtt', !form.catBrokerPtt)}
                >
                  <span className="toggle-knob" />
                </button>
                {setAtStation('catBrokerPtt')}
                <span className="settings-hint">{t('settings.transmit.foreignPtt.hint')}</span>
              </div>
            )}
            {form.tciServer === true && (
              <TciServerTx form={form} onSwitch={updateBool} locked={locked} />
            )}
          </SettingsSection>

          <SettingsSection id="tci-share" {...fold('tci-share')}>
            <legend>{t('settings.group.tciShare')}</legend>
            {form.tciServer === true && mayKey(form.tciServerTx === true, t('settings.transmit.tciServer.tx.label'))}
            {/* "Share by TCI": the other way to share this radio, for programs that speak TCI. Its
                own switch beside the CAT broker's; both may be on. */}
            <TciServerSettings
              form={form}
              status={radio?.tciServer}
              onSwitch={updateBool}
              onPort={(port) => updateNum('tciServerPort', port)}
              onDisconnect={(id) => {
                void withErrorToast(
                  () => tciServerDisconnect(id),
                  t('settings.transmit.tciServer.disconnect.failed'),
                )
              }}
              locked={locked}
              setAtStation={setAtStation}
            />
          </SettingsSection>

          <SettingsSection id="other-logs" {...fold('other-logs')}>
            <legend>{t('settings.group.otherLogs')}</legend>
            {/* FreeDV's own app beside Nexus, RECEIVE ONLY (`tempo_app::freedv`): the contacts it
                logs land in the log, and the calls it hears are listed in the Phone FreeDV pane.
                Its rig control is the share block above; these are its two hand-offs back. The
                address and port numbers are invariant tokens. Like the share block, a bind the
                system refused replaces the address with the sentence saying why. */}
            <SettingsField as="div" data-testid="freedv-settings">
              <span className="settings-label">{t('settings.transmit.freedv.log.label')}</span>
              <div className="rig-share-row">
                <button disabled={locked('freedvLog')} data-setting="freedvLog"
                  type="button"
                  role="switch"
                  aria-checked={form.freedvLog ?? true}
                  aria-label={t('settings.transmit.freedv.log.label')}
                  className={`toggle${(form.freedvLog ?? true) ? ' on' : ''}`}
                  onClick={() => updateBool('freedvLog', !(form.freedvLog ?? true))}
                >
                  <span className="toggle-knob" />
                </button>
                {(form.freedvLog ?? true) && freedv?.logError && (
                  <span className="rig-share-fault" role="alert">{freedv.logError}</span>
                )}
                {/* Port 0 is the listener switched off (the backend binds nothing): no address. */}
                {(form.freedvLog ?? true) && !freedv?.logError && (form.freedvLogPort ?? 2239) === 0 && (
                  <span className="settings-hint">{t('settings.transmit.freedv.logPort.off')}</span>
                )}
                {(form.freedvLog ?? true) && !freedv?.logError && (form.freedvLogPort ?? 2239) !== 0 && (
                  <code className="rig-share-addr mono">{form.logIntakeLan ? '0.0.0.0' : '127.0.0.1'}:{form.freedvLogPort ?? 2239}</code>
                )}
              </div>
              {setAtStation('freedvLog')}
              <Help k="settings.transmit.freedv.log.hint" />
              {(form.freedvLog ?? true) && freedv?.intakeProgram && freedv.intakeUnix != null && (
                <span className="settings-hint" role="status" data-testid="intake-last">
                  {t('settings.transmit.freedv.last', {
                    program: programLabel(freedv.intakeProgram),
                    call: freedv.intakeCall ?? '',
                    time: fmtUtc(freedv.intakeUnix),
                  })}
                </span>
              )}
              {(form.freedvLog ?? true) && freedv?.notice && (
                <span className="settings-hint" role="status">{freedv.notice}</span>
              )}
              {(form.freedvLog ?? true) && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.transmit.freedv.logPort.label')}</span>
                  <input disabled={locked('freedvLogPort')} data-setting="freedvLogPort"
                    className="settings-input"
                    type="number"
                    inputMode="numeric"
                    value={String(form.freedvLogPort ?? 2239)}
                    placeholder="2239"
                    onChange={(e) => update('freedvLogPort', e.target.value)}
                    autoComplete="off"
                  />
                  {setAtStation('freedvLogPort')}
                </label>
              )}
              {/* Off by default: the port is this computer's alone until the operator lets in the
                  devices on their own network (private addresses only, `tempo_app::log_intake`). */}
              {(form.freedvLog ?? true) && (
                <>
                  <span className="settings-label">{t('settings.transmit.freedv.lan.label')}</span>
                  <div className="rig-share-row">
                    <button disabled={locked('logIntakeLan')} data-setting="logIntakeLan"
                      type="button"
                      role="switch"
                      aria-checked={form.logIntakeLan ?? false}
                      aria-label={t('settings.transmit.freedv.lan.label')}
                      className={`toggle${form.logIntakeLan ? ' on' : ''}`}
                      onClick={() => updateBool('logIntakeLan', !form.logIntakeLan)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </div>
                  {setAtStation('logIntakeLan')}
                  <span className="settings-hint">{t('settings.transmit.freedv.lan.hint')}</span>
                  {form.logIntakeLan && (
                    <label className="settings-field">
                      <span className="settings-label">{t('settings.transmit.freedv.peer.label')}</span>
                      <input disabled={locked('logIntakePeer')} data-setting="logIntakePeer"
                        className="settings-input mono"
                        type="text"
                        value={form.logIntakePeer ?? ''}
                        placeholder="192.168.1.40"
                        onChange={(e) => update('logIntakePeer', e.target.value)}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      {setAtStation('logIntakePeer')}
                      <span className="settings-hint">{t('settings.transmit.freedv.peer.hint')}</span>
                    </label>
                  )}
                </>
              )}
              <span className="settings-label">{t('settings.transmit.freedv.heard.label')}</span>
              <div className="rig-share-row">
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.freedvHeard ?? false}
                  aria-label={t('settings.transmit.freedv.heard.label')}
                  className={`toggle${form.freedvHeard ? ' on' : ''}`}
                  onClick={() => updateBool('freedvHeard', !form.freedvHeard)}
                >
                  <span className="toggle-knob" />
                </button>
                {form.freedvHeard && freedv?.heardError && (
                  <span className="rig-share-fault" role="alert">{freedv.heardError}</span>
                )}
              </div>
              <Help k="settings.transmit.freedv.heard.hint" />
            </SettingsField>
          </SettingsSection>
          </>
    </>
  )
}
