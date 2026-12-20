// Settings ▸ FT8/FT4: the quick replies and the working frequencies, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import { confirmDialog } from '../confirm'
import type { Settings } from '../types'
import { t } from '../i18n'
import { T } from '../i18n/T'
import { ListInput } from './SettingsListInput'
import { FREQ_BANDS } from './settingsPanelShared'
import type { FieldKey } from './settingsPanelShared'

/** One operator override of the working-frequency table. */
type WorkingFrequency = NonNullable<Settings['workingFrequencies']>[number]

const SIXTY_M_FT8_WORLDWIDE_MHZ = 5.357

/** The stock WSJT-X working-frequency table, shown read-only for reference.
 * An override replaces the matching band+mode row; no overrides = stock. */
const STOCK_WORKING_FREQUENCIES: WorkingFrequency[] = [
  { band: '160m', mode: 'FT8', mhz: 1.84 },
  { band: '80m', mode: 'FT8', mhz: 3.573 },
  { band: '60m', mode: 'FT8', mhz: 5.3715 },
  { band: '40m', mode: 'FT8', mhz: 7.074 },
  { band: '30m', mode: 'FT8', mhz: 10.136 },
  { band: '20m', mode: 'FT8', mhz: 14.074 },
  { band: '17m', mode: 'FT8', mhz: 18.1 },
  { band: '15m', mode: 'FT8', mhz: 21.074 },
  { band: '12m', mode: 'FT8', mhz: 24.915 },
  { band: '10m', mode: 'FT8', mhz: 28.074 },
  { band: '6m', mode: 'FT8', mhz: 50.313 },
  { band: '4m', mode: 'FT8', mhz: 70.154 },
  { band: '2m', mode: 'FT8', mhz: 144.174 },
  { band: '70cm', mode: 'FT8', mhz: 432.065 },
  { band: '23cm', mode: 'FT8', mhz: 1296.174 },
  { band: '80m', mode: 'FT4', mhz: 3.575 },
  { band: '40m', mode: 'FT4', mhz: 7.0475 },
  { band: '30m', mode: 'FT4', mhz: 10.14 },
  { band: '20m', mode: 'FT4', mhz: 14.08 },
  { band: '17m', mode: 'FT4', mhz: 18.104 },
  { band: '15m', mode: 'FT4', mhz: 21.14 },
  { band: '12m', mode: 'FT4', mhz: 24.919 },
  { band: '10m', mode: 'FT4', mhz: 28.18 },
  { band: '6m', mode: 'FT4', mhz: 50.318 },
  { band: '2m', mode: 'FT4', mhz: 144.17 },
]

const FREQ_MODES = ['FT8', 'FT4']

/**
 * The quick-reply macro set named for a Q-code.
 *
 * Same category as `OMNIRIG_SLOTS`: QSO is the hobby's own three letters, identical in every
 * language, so it is a token rather than a catalog entry — exactly as the CQ inside the
 * "Band / CQ" label beside it is a token inside a label whose other word is prose. It lives
 * here rather than inline because a bare word in JSX text is what the i18n guard reads as
 * un-migrated English (i18n/hardcoded-strings.test.ts).
 */
const MACRO_SET_QSO = 'QSO'

interface SettingsQuickRepliesProps {
  markDirty: () => void
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  locked: (key: FieldKey) => boolean
  form: Settings
}

export function SettingsQuickReplies({
  markDirty,
  setForm,
  fold,
  locked,
  form,
}: SettingsQuickRepliesProps) {
  const updateMacros = (ctx: keyof Settings['macros'], raw: string) => {
    markDirty()
    const list = raw
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x.length > 0)
    setForm((prev) =>
      prev ? { ...prev, macros: { ...prev.macros, [ctx]: list } } : prev,
    )
  }

  return (
    <>
          {/* ---- Digital quick-reply macros (moved out of the old Alerts/Macros orphan) ---- */}
          <fieldset className="settings-section" id="settings-quick-reply-macros" {...fold('quick-reply-macros')}>
            <legend>{t('settings.quickReply.legend')}</legend>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.quickReply.chat.label')}</span>
                <ListInput disabled={locked('macros')}
                  className="settings-input"
                  type="text"
                  entries={form.macros.chat}
                  onText={(raw) => updateMacros('chat', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.quickReply.chat.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{MACRO_SET_QSO}</span>
                <ListInput disabled={locked('macros')}
                  className="settings-input"
                  type="text"
                  entries={form.macros.qso}
                  onText={(raw) => updateMacros('qso', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.quickReply.qso.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.quickReply.band.label')}</span>
                <ListInput disabled={locked('macros')}
                  className="settings-input"
                  type="text"
                  entries={form.macros.band}
                  onText={(raw) => updateMacros('band', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.quickReply.band.hint')}</span>
              </label>
            </div>
          </fieldset>
    </>
  )
}

interface SettingsWorkingFrequenciesProps {
  markDirty: () => void
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  setMhzDraft: React.Dispatch<React.SetStateAction<{ idx: number; text: string; } | null>>
  form: Settings
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  mhzDraft: { idx: number; text: string; } | null
}

export function SettingsWorkingFrequencies({
  markDirty,
  setForm,
  setMhzDraft,
  form,
  fold,
  mhzDraft,
}: SettingsWorkingFrequenciesProps) {
  // --- working-frequency overrides (Frequencies tab) ---
  const updateOverride = (idx: number, patch: Partial<WorkingFrequency>) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const list = [...(prev.workingFrequencies ?? [])]
      if (!list[idx]) return prev
      list[idx] = { ...list[idx], ...patch }
      return { ...prev, workingFrequencies: list }
    })
  }

  const addOverride = () => {
    markDirty()
    setForm((prev) =>
      prev
        ? {
            ...prev,
            workingFrequencies: [
              ...(prev.workingFrequencies ?? []),
              { band: '20m', mode: 'FT8', mhz: 14.074 },
            ],
          }
        : prev,
    )
  }

  const removeOverride = (idx: number) => {
    markDirty()
    setMhzDraft(null)
    setForm((prev) =>
      prev
        ? { ...prev, workingFrequencies: (prev.workingFrequencies ?? []).filter((_, i) => i !== idx) }
        : prev,
    )
  }

  const resetOverrides = async () => {
    if (
      (form?.workingFrequencies?.length ?? 0) > 0 &&
      !(await confirmDialog({
        title: t('settings.workingFreq.reset.confirm.title'),
        body: t('settings.workingFreq.reset.confirm.body'),
        confirmLabel: t('settings.workingFreq.reset.confirm.action'),
        danger: true,
      }))
    ) {
      return
    }
    markDirty()
    setMhzDraft(null)
    setForm((prev) => (prev ? { ...prev, workingFrequencies: [] } : prev))
  }

  /** Commit a typed MHz only when valid (positive, finite); otherwise keep prior. */
  const commitMhz = (idx: number, raw: string) => {
    const num = Number(raw)
    if (raw.trim() !== '' && Number.isFinite(num) && num > 0) updateOverride(idx, { mhz: num })
  }

  // Frequencies tab: last-wins override lookup for the stock table, plus
  // duplicate band+mode keys (flagged in the editor — the last row wins).
  const overrides = form.workingFrequencies ?? []
  const overrideByKey = new Map<string, number>()
  const dupKeys = new Set<string>()
  for (const o of overrides) {
    const k = `${o.band}|${o.mode}`
    if (overrideByKey.has(k)) dupKeys.add(k)
    overrideByKey.set(k, o.mhz)
  }

  return (
    <>
          {/* ---- Frequencies (working-frequency table overrides) ---- */}
          <fieldset className="settings-section" id="settings-working-frequencies" {...fold('working-frequencies')}>
            <legend>{t('settings.workingFrequencies.legend')}</legend>
            <p className="settings-note">
              <T k="settings.workingFrequencies.note" tags={{ b: <strong /> }} />
            </p>

            <div className="settings-field">
              <span className="settings-label">
                {t('settings.workingFrequencies.stock.label')}
              </span>
              {/* Every dial reading below is DATA, formatted invariantly by `toFixed(6)`; the
                  band and mode cells print the table's own tokens. Only the three column
                  headings are words. */}
              <div className="freq-table">
                <div className="freq-row head">
                  <span className="freq-cell">{t('settings.workingFrequencies.stock.band')}</span>
                  <span className="freq-cell">{t('settings.workingFrequencies.stock.mode')}</span>
                  <span className="freq-cell">{t('settings.workingFrequencies.stock.dial')}</span>
                </div>
                {STOCK_WORKING_FREQUENCIES.map((r) => {
                  const ov = overrideByKey.get(`${r.band}|${r.mode}`)
                  return (
                    <div className="freq-row" key={`${r.band}-${r.mode}`}>
                      <span className="freq-cell mono">{r.band}</span>
                      <span className="freq-cell">{r.mode}</span>
                      {ov != null ? (
                        <span
                          className="freq-cell mono freq-override"
                          title={t('settings.workingFrequencies.stock.overrideTitle', {
                            mhz: r.mhz.toFixed(6),
                          })}
                        >
                          {ov.toFixed(6)}
                          <span className="freq-override-tag">
                            {t('settings.workingFrequencies.stock.overrideTag')}
                          </span>
                        </span>
                      ) : r.band === '60m' && r.mode === 'FT8' ? (
                        // #175: the 60 m button follows the licence country — the US channel for a
                        // US callsign, the worldwide WRC-15 dial for everyone else. Say both, rather
                        // than copy the engine's callsign rule into the UI where it could drift.
                        <span className="freq-cell mono">
                          {t('settings.workingFrequencies.stock.sixtyMetres', {
                            us: r.mhz.toFixed(6),
                            world: SIXTY_M_FT8_WORLDWIDE_MHZ.toFixed(6),
                          })}
                        </span>
                      ) : (
                        <span className="freq-cell mono">{r.mhz.toFixed(6)}</span>
                      )}
                    </div>
                  )
                })}
              </div>
              <span className="settings-hint">
                {t('settings.workingFrequencies.stock.hint')}
              </span>
            </div>

            <div className="settings-field">
              <span className="settings-label">
                {t('settings.workingFrequencies.overrides.label')}
              </span>
              {overrides.length === 0 && (
                <span className="settings-hint">
                  {t('settings.workingFrequencies.overrides.none')}
                </span>
              )}
              {overrides.map((o, i) => {
                const dup = dupKeys.has(`${o.band}|${o.mode}`)
                return (
                  <div className={`freq-edit-row${dup ? ' dup' : ''}`} key={i}>
                    <select
                      className="settings-input"
                      value={o.band}
                      aria-label={t('settings.workingFrequencies.overrides.band.aria', {
                        n: i + 1,
                      })}
                      onChange={(e) => updateOverride(i, { band: e.target.value })}
                    >
                      {FREQ_BANDS.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                    <select
                      className="settings-input"
                      value={o.mode}
                      aria-label={t('settings.workingFrequencies.overrides.mode.aria', {
                        n: i + 1,
                      })}
                      onChange={(e) => updateOverride(i, { mode: e.target.value })}
                    >
                      {FREQ_MODES.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <input
                      className="settings-input"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.0001"
                      aria-label={t('settings.workingFrequencies.overrides.mhz.aria', {
                        n: i + 1,
                      })}
                      value={mhzDraft && mhzDraft.idx === i ? mhzDraft.text : o.mhz.toFixed(6)}
                      onChange={(e) => {
                        setMhzDraft({ idx: i, text: e.target.value })
                        commitMhz(i, e.target.value)
                      }}
                      onBlur={() => setMhzDraft(null)}
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={() => removeOverride(i)}
                      aria-label={t('settings.workingFrequencies.overrides.remove.aria', {
                        band: o.band,
                        mode: o.mode,
                      })}
                      title={t('settings.workingFrequencies.overrides.remove.title')}
                    >
                      ✕
                    </button>
                    {dup && (
                      <span className="freq-dup-tag">
                        {t('settings.workingFrequencies.overrides.duplicate')}
                      </span>
                    )}
                  </div>
                )
              })}
              <div className="settings-input-row freq-actions">
                <button type="button" className="settings-refresh" onClick={addOverride}>
                  {t('settings.workingFrequencies.overrides.add')}
                </button>
                <button
                  type="button"
                  className="settings-refresh"
                  onClick={resetOverrides}
                  disabled={overrides.length === 0}
                >
                  {t('settings.workingFrequencies.overrides.reset')}
                </button>
              </div>
              <span className="settings-hint">
                {t('settings.workingFrequencies.overrides.hint')}
              </span>
            </div>
          </fieldset>
    </>
  )
}
