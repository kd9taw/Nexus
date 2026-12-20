// Settings ▸ Satellites, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
// SAT_VFO_MAPS moved to features/satVfo.ts — the Satellites readiness rail
// mirrors this setting live, and the two surfaces must share ONE label list.
import { SAT_VFO_MAPS } from '../features/satVfo'
import { confirmSatUplink, fetchTlesNow, importTles } from '../api'
import type { TleStatus } from '../api'
import type { Settings } from '../types'
import { pushToast } from '../toast'
import { t } from '../i18n'
import { T } from '../i18n/T'
import { tleRefreshMessage } from '../features/tleMessages'
import { elementBandParts } from '../features/elementBands'
import type { FieldKey } from './settingsPanelShared'

interface SettingsSatellitesTabProps {
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  form: Settings
  updateBool: (key: FieldKey, value: boolean) => void
  editingRadioId: number | undefined
  activeRadioId: number | undefined
  updateNum: (key: FieldKey, value: number) => void
  tleFetching: boolean
  setTleFetching: React.Dispatch<React.SetStateAction<boolean>>
  setTleStatus: React.Dispatch<React.SetStateAction<TleStatus | null>>
  tleImporting: boolean
  tleFileRef: React.RefObject<HTMLInputElement>
  setTleImporting: React.Dispatch<React.SetStateAction<boolean>>
  tleStatus: TleStatus | null
}

export function SettingsSatellitesTab({
  setForm,
  fold,
  form,
  updateBool,
  editingRadioId,
  activeRadioId,
  updateNum,
  tleFetching,
  setTleFetching,
  setTleStatus,
  tleImporting,
  tleFileRef,
  setTleImporting,
  tleStatus,
}: SettingsSatellitesTabProps) {
  /** Choosing a VFO mapping IS confirming it — for the OPERATING (active)
   * radio, resolved by the BACKEND at write time: the pick invokes the
   * `confirmSatUplink` verb with no radio id, so a form snapshot that went
   * stale while the panel sat open (the active radio can change elsewhere)
   * can never record consent for the wrong rig. Write-through, not
   * form-buffered — the consent pair is engine-owned live state that the
   * Save payload cannot carry, which is what keeps a stale snapshot from
   * resurrecting a pruned consent. The select still disables itself in the
   * per-radio Edit flow: a live pick there would confirm the operating
   * radio while the panel shows another rig's card. A second radio is
   * confirmed on the pass rail. */
  const setSatVfoMap = (m: NonNullable<Settings['satVfoMap']>) => {
    // Mirror into the form for display only — the backend owns the value.
    setForm((prev) => (prev ? { ...prev, satVfoMap: m } : prev))
    void confirmSatUplink(m).catch(() =>
      pushToast(t('settings.satellites.vfoMap.failed'), 'error'),
    )
  }

  return (
    <>
          {/* ---- Satellites (the 2026-10 regroup: its own tab) ---- */}
          <>
          {/* ---- Satellite Doppler + rotator manners (Phase 1 sat station) ---- */}
          <fieldset className="settings-section" id="settings-satellite-doppler" {...fold('satellite-doppler')}>
            <legend>{t('settings.satelliteDoppler.legend')}</legend>
            <p className="settings-note">{t('settings.satelliteDoppler.note')}</p>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.satelliteDoppler.enable.label')}
                </span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={!form.satDopplerOff}
                    onChange={(e) => updateBool('satDopplerOff', !e.target.checked)}
                    aria-label={t('settings.satelliteDoppler.enable.aria')}
                  />
                  <span className="settings-hint">
                    {t('settings.satelliteDoppler.enable.hint')}
                  </span>
                </span>
              </label>

              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.satelliteDoppler.vfoMap.label')}
                </span>
                {/* DISABLED while the panel is editing a radio that is not the
                    operating one: the mapping is a flat (station-level) field
                    whose pick is a LIVE write confirming the uplink for the
                    OPERATING radio (the backend resolves it at write time) —
                    in the per-radio Edit flow that would confirm the active
                    rig while the panel shows another radio's card. A control
                    that consents a radio the operator is not looking at,
                    under a hint naming the wrong one, is how a wrong-uplink
                    consent gets minted — refuse with the reason instead.
                    The guard keys on the LIVE activeRadioId prop — the same
                    live state the verb resolves against — never the form
                    snapshot's activeRadio, which goes stale while the panel
                    sits open and would disable the select for the very radio
                    the operator is operating (round 4). */}
                <select
                  className="settings-input"
                  value={form.satVfoMap ?? 'off'}
                  disabled={editingRadioId != null && editingRadioId !== (activeRadioId ?? form.activeRadio)}
                  title={
                    editingRadioId != null && editingRadioId !== (activeRadioId ?? form.activeRadio)
                      ? t('settings.satelliteDoppler.vfoMap.otherRadio', {
                          name:
                            form.radios?.find((r) => r.id === editingRadioId)?.name ??
                            t('settings.radios.anotherRadio'),
                        })
                      : undefined
                  }
                  onChange={(e) => setSatVfoMap(e.target.value as NonNullable<Settings['satVfoMap']>)}
                  aria-label={t('settings.satelliteDoppler.vfoMap.aria')}
                >
                  {SAT_VFO_MAPS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <span className="settings-hint">
                  <T k="settings.satelliteDoppler.vfoMap.hint" tags={{ b: <strong /> }} />
                </span>
              </label>

              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.satelliteDoppler.minShift.label')}
                </span>
                <input
                  className="settings-input"
                  type="number"
                  min="0"
                  inputMode="numeric"
                  value={form.satMinShiftHz ?? 20}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    if (!Number.isNaN(n)) updateNum('satMinShiftHz', n)
                  }}
                  aria-label={t('settings.satelliteDoppler.minShift.aria')}
                />
                <span className="settings-hint">
                  {t('settings.satelliteDoppler.minShift.hint')}
                </span>
              </label>

              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.satelliteDoppler.interval.label')}
                </span>
                <input
                  className="settings-input"
                  type="number"
                  min="0"
                  inputMode="numeric"
                  value={form.satUpdateMs ?? 1000}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    if (!Number.isNaN(n)) updateNum('satUpdateMs', n)
                  }}
                  aria-label={t('settings.satelliteDoppler.interval.aria')}
                />
                <span className="settings-hint">
                  {t('settings.satelliteDoppler.interval.hint')}
                </span>
              </label>

              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.satelliteDoppler.passSounds.label')}
                </span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={!form.satPassAlertSoundOff}
                    onChange={(e) => updateBool('satPassAlertSoundOff', !e.target.checked)}
                    aria-label={t('settings.satelliteDoppler.passSounds.aria')}
                  />
                  <span className="settings-hint">
                    {t('settings.satelliteDoppler.passSounds.hint')}
                  </span>
                </span>
              </label>
            </div>
          </fieldset>

          {/* ---- Orbital elements (the TLE currency pipeline's operator surface;
                  cloned from the FCC callsign→state fieldset) ---- */}
          <fieldset className="settings-section" id="settings-orbital-elements" {...fold('orbital-elements')}>
            <legend>{t('settings.orbitalElements.legend')}</legend>
            <div className="settings-field">
              <div className="lotw-users-row">
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={tleFetching}
                  onClick={() => {
                    setTleFetching(true)
                    fetchTlesNow()
                      .then((st) => {
                        // A failed ATTEMPT resolves too — the composer turns
                        // the typed outcome into the one operator-voiced
                        // result (raw error stays tooltip material).
                        setTleStatus(st)
                        const m = tleRefreshMessage(st)
                        pushToast(m.text, m.kind, m.kind === 'success' ? 5000 : 8000)
                      })
                      .catch((e) =>
                        // Only "couldn't attempt at all" rejects (a refresh
                        // already in flight) — already operator words.
                        pushToast(`${e instanceof Error ? e.message : e}`, 'error'),
                      )
                      .finally(() => setTleFetching(false))
                  }}
                >
                  {tleFetching
                    ? t('settings.orbitalElements.update.busy')
                    : t('settings.orbitalElements.update.action')}
                </button>
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={tleImporting}
                  onClick={() => tleFileRef.current?.click()}
                  title={t('settings.orbitalElements.import.title')}
                >
                  {tleImporting
                    ? t('settings.orbitalElements.import.busy')
                    : t('settings.orbitalElements.import.action')}
                </button>
                <input
                  ref={tleFileRef}
                  type="file"
                  accept=".txt,.tle"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (!f) return
                    setTleImporting(true)
                    f.text()
                      .then((text) => importTles(text))
                      .then((st) => {
                        setTleStatus(st)
                        pushToast(
                          t('settings.orbitalElements.import.ok', {
                            imported: st.importedCount,
                            total: st.count,
                          }),
                          'success',
                          5000,
                        )
                      })
                      .catch((err) =>
                        pushToast(
                          t('settings.orbitalElements.import.failed', {
                            error: `${err instanceof Error ? err.message : err}`,
                          }),
                          'error',
                        ),
                      )
                      .finally(() => setTleImporting(false))
                  }}
                />
                {/* The birds the ceiling holds back, and the ones drifting
                    toward it, ride the line that is ALWAYS here — not the
                    "Last refresh" line below, which renders only while a
                    refresh has failed. A count an operator can read only
                    during an error is not a count. */}
                <span className="settings-hint">
                  {tleStatus && tleStatus.count > 0
                    ? // A LIST of independent chips, not a sentence — the shape
                      // `elementBandSummary` already uses, so its parts drop straight in.
                      // `source` is the backend's one-word provenance and stays a token.
                      [
                        t('settings.orbitalElements.status.birds', { count: tleStatus.count }),
                        ...elementBandParts(tleStatus),
                        tleStatus.fetchedAt > 0
                          ? t('settings.orbitalElements.status.fetched', {
                              date: new Date(tleStatus.fetchedAt * 1000)
                                .toISOString()
                                .slice(0, 10),
                            })
                          : t('settings.orbitalElements.status.neverFetched'),
                        tleStatus.source,
                        ...(tleStatus.importedCount > 0
                          ? [
                              t('settings.orbitalElements.status.imported', {
                                count: tleStatus.importedCount,
                              }),
                            ]
                          : []),
                      ].join(' · ')
                    : t('settings.orbitalElements.status.empty')}
                </span>
              </div>
              <span className="settings-hint">{t('settings.orbitalElements.hint')}</span>
              {tleStatus?.lastError && (
                // Operator words in the line, the raw error in the tooltip —
                // during the pre-launch window the mirror 404s by design,
                // and "HTTP 404" is not a thing to hand an operator.
                <span className="settings-hint" title={tleRefreshMessage(tleStatus).raw}>
                  {t('settings.orbitalElements.lastRefresh', {
                    detail: tleRefreshMessage(tleStatus).text,
                  })}
                </span>
              )}
            </div>
          </fieldset>
          </>
    </>
  )
}
