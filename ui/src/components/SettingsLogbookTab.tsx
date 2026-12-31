// Settings ▸ Logbook, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import type { Settings } from '../types'
import { SettingsSection } from './SettingsSection'
import { pushToast, withErrorToast } from '../toast'
import { announceLogbookChanged } from '../features/logbookHost'
import { t } from '../i18n'
import {
  clearHamqthPassword,
  clearQrzPassword,
  setHamqthPassword,
  setQrzPassword,
  callbookRefresh,
  callbookCacheCount,
  callbookCacheClear,
  setLogbookColumns,
  fetchLotwUsers,
  fetchFccStates,
  fetchCty,
} from '../api'
import type { LotwUsersStatus, FccStatesStatus, CtyStatus } from '../api'
import { forgetLegacyMoreColumns } from '../features/logColumns'
import type { LoginGroup } from '../settings/howSaves'
import type { FieldKey } from './settingsPanelShared'
import { IotaListSettings } from './Iota'
import { LogCopySettings } from './SettingsLogCopy'
import { SettingsB4Since } from './SettingsB4Since'
import { displayUtcDay } from '../features/dateFormat'
import { Help, SettingsField } from './SettingsHelp'

interface SettingsLogbookTabProps {
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  savedRef: React.MutableRefObject<Settings | null>
  onSaved: (() => void) | undefined
  qrzPw: string
  setQrzPw: React.Dispatch<React.SetStateAction<string>>
  hamqthPw: string
  setHamqthPw: React.Dispatch<React.SetStateAction<string>>
  /** Saves the name beside a password before SET stores the password; throws where it is missing or refused. */
  /** SET beside a password: the login's name saved first, then `store` (SettingsPanel). */
  setLogin: <A>(group: LoginGroup, secret: string, store: (asked: A | undefined) => Promise<unknown>, ask?: () => Promise<A | undefined>) => Promise<void>
  refreshCall: string
  setRefreshingCall: React.Dispatch<React.SetStateAction<boolean>>
  setRefreshCall: React.Dispatch<React.SetStateAction<string>>
  setCallbookCount: React.Dispatch<React.SetStateAction<number | null>>
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  form: Settings
  callCardHover: boolean
  setCallCardHover: (on: boolean) => void
  qsyWipe: boolean
  setQsyWipe: (on: boolean) => void
  markDirty: () => void
  cards: (sectionId: string) => { "data-cards"?: "true"; }
  update: (key: FieldKey, raw: string) => void
  updateBool: (key: FieldKey, value: boolean) => void
  updateNum: (key: FieldKey, value: number) => void
  refreshingCall: boolean
  callbookCount: number | null
  locked: (key: FieldKey) => boolean
  lotwFetching: boolean
  setLotwFetching: React.Dispatch<React.SetStateAction<boolean>>
  setLotwUsers: React.Dispatch<React.SetStateAction<LotwUsersStatus | null>>
  lotwUsers: LotwUsersStatus | null
  fccFetching: boolean
  setFccFetching: React.Dispatch<React.SetStateAction<boolean>>
  setFccStates: React.Dispatch<React.SetStateAction<FccStatesStatus | null>>
  fccStates: FccStatesStatus | null
  ctyFetching: boolean
  setCtyFetching: React.Dispatch<React.SetStateAction<boolean>>
  setCtyStatus: React.Dispatch<React.SetStateAction<CtyStatus | null>>
  ctyStatus: CtyStatus | null
}

export function SettingsLogbookTab({
  setForm,
  savedRef,
  onSaved,
  qrzPw,
  setQrzPw,
  hamqthPw,
  setHamqthPw,
  setLogin,
  refreshCall,
  setRefreshingCall,
  setRefreshCall,
  setCallbookCount,
  fold,
  form,
  callCardHover,
  setCallCardHover,
  qsyWipe,
  setQsyWipe,
  markDirty,
  cards,
  update,
  updateBool,
  updateNum,
  refreshingCall,
  callbookCount,
  locked,
  lotwFetching,
  setLotwFetching,
  setLotwUsers,
  lotwUsers,
  fccFetching,
  setFccFetching,
  setFccStates,
  fccStates,
  ctyFetching,
  setCtyFetching,
  setCtyStatus,
  ctyStatus,
}: SettingsLogbookTabProps) {
  // AD1C's `=VER` dates are `yyyymmdd`; show them as ISO dates.
  const ctyVerDate = (v: string) =>
    v.length === 8 ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6)}` : v

  // --- App updates: the beta-channel opt-in. A LIVE verb like the roster and routing rules
  // above, and for the sharpest version of the same reason. `set_settings` payloads no longer
  // carry this field at all (the backend keeps the live value), because a payload is a snapshot
  // from whenever its sender last read the settings and some senders hold theirs for the life of
  // the window. Reverting this one is invisible — no error, no toast, no log line; the betas
  // just stop arriving — so it gets the writer that a stale form cannot reach. Optimistic, then
  // reconciled from the backend, so the switch does not lag a round-trip; `savedRef` moves with
  // it because this is already persisted and must not read as an unsaved edit.
  // The Logbook's column choice back to the default table, through its one writer. The Logbook
  // makes the choice; this is the way back to the defaults from where settings are looked for.
  const resetLogbookColumns = () => {
    forgetLegacyMoreColumns()
    setForm((prev) => (prev ? { ...prev, logbookColumns: null } : prev))
    if (savedRef.current) savedRef.current = { ...savedRef.current, logbookColumns: null }
    void withErrorToast(() => setLogbookColumns(null).then(announceLogbookChanged), t('logbook.columns.saveFailed')).then(() => onSaved?.())
  }

  const onSaveQrzPassword = async () => {
    if (!qrzPw) return
    const ok = await withErrorToast(async () => {
      await setLogin('qrz', qrzPw, () => setQrzPassword(qrzPw))
      return true
    }, t('settings.connections.qrz.password.saveFailed'))
    if (ok) {
      setQrzPw((now) => (now === qrzPw ? '' : now))
      pushToast(t('settings.connections.qrz.password.saved'), 'success')
    }
  }

  const onForgetQrzPassword = async () => {
    const ok = await withErrorToast(async () => {
      await clearQrzPassword()
      return true
    }, t('settings.connections.qrz.password.clearFailed'))
    if (ok) {
      setQrzPw('')
      pushToast(t('settings.connections.qrz.password.cleared'), 'success')
    }
  }

  const onSaveHamqthPassword = async () => {
    if (!hamqthPw) return
    const ok = await withErrorToast(async () => {
      await setLogin('hamqth', hamqthPw, () => setHamqthPassword(hamqthPw))
      return true
    }, t('settings.connections.hamqth.password.saveFailed'))
    if (ok) {
      setHamqthPw((now) => (now === hamqthPw ? '' : now))
      pushToast(t('settings.connections.hamqth.password.saved'), 'success')
    }
  }

  const onForgetHamqthPassword = async () => {
    const ok = await withErrorToast(async () => {
      await clearHamqthPassword()
      return true
    }, t('settings.connections.hamqth.password.clearFailed'))
    if (ok) {
      setHamqthPw('')
      pushToast(t('settings.connections.hamqth.password.cleared'), 'success')
    }
  }

  const onRefreshCallbookCall = async () => {
    const call = refreshCall.trim().toUpperCase()
    if (!call) return
    setRefreshingCall(true)
    const ok = await withErrorToast(async () => {
      await callbookRefresh(call)
      return true
    }, t('settings.confirmations.callbookCache.refresh.failed'))
    setRefreshingCall(false)
    if (ok) {
      setRefreshCall('')
      pushToast(t('settings.confirmations.callbookCache.refresh.done', { call }), 'success')
      callbookCacheCount()
        .then((n) => setCallbookCount(typeof n === 'number' ? n : null))
        .catch(() => {})
    }
  }

  const onClearCallbookCache = async () => {
    const ok = await withErrorToast(async () => {
      await callbookCacheClear()
      return true
    }, t('settings.confirmations.callbookCache.clear.failed'))
    if (ok) {
      setCallbookCount(0)
      pushToast(t('settings.confirmations.callbookCache.clear.done'), 'success')
    }
  }

  return (
    <>
          {/* ---- Logbook: the logbook's own settings (operator, 2026-10-25) ----
              Every control here kept its setting when it moved, so a stored choice is untouched:
              the display rows came from Appearance, the deleted-contact retention from Config ▸
              Data & log folder, the callbook lookups out of Confirmations, and worked-before and the
              three reference lists from Logging & Connectors. */}
          <>
          <SettingsSection id="logbook-display" {...fold('logbook-display')}>
            <legend>{t('settings.logbookDisplay.legend')}</legend>
            <div className="settings-grid settings-grid--lone">
              <SettingsField as="div">
                <span className="settings-label">{t('settings.workspace.logbookColumns.label')}</span>
                <span className="settings-input-row">
                  <button
                    type="button"
                    className="settings-test-btn"
                    onClick={resetLogbookColumns}
                    disabled={!form.logbookColumns}
                  >
                    {t('settings.workspace.logbookColumns.reset')}
                  </button>
                  <Help k="settings.workspace.logbookColumns.hint" />
                </span>
              </SettingsField>
              {/* The station card on hover (features/callCardHover): off by default, per operator,
                  in every window. A click or Enter on a call opens the card either way. */}
              <SettingsField>
                <span className="settings-label">{t('settings.workspace.callCardHover.label')}</span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={callCardHover}
                    onChange={(e) => setCallCardHover(e.target.checked)}
                    aria-label={t('settings.workspace.callCardHover.aria')}
                  />
                  <Help k="settings.workspace.callCardHover.hint" />
                </span>
              </SettingsField>
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.integrations.logSpaceWeather.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.logSpaceWeather}
                    className={`toggle${form.logSpaceWeather ? ' on' : ''}`}
                    onClick={() => updateBool('logSpaceWeather', !form.logSpaceWeather)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.integrations.logSpaceWeather.hint" />
              </SettingsField>
            </div>
          </SettingsSection>
          <SettingsSection id="log-line" {...fold('log-line')}>
            <legend>{t('settings.logLine.legend')}</legend>
            {/* The QSY wipe (features/qsyWipe): off by default, per operator, in every window. */}
            <SettingsField>
              <span className="settings-label">{t('settings.logLine.qsyWipe.label')}</span>
              <span className="settings-input-row">
                <input
                  type="checkbox"
                  checked={qsyWipe}
                  onChange={(e) => setQsyWipe(e.target.checked)}
                  aria-label={t('settings.logLine.qsyWipe.aria')}
                />
                <Help k="settings.logLine.qsyWipe.hint" />
              </span>
            </SettingsField>
          </SettingsSection>
          <SettingsSection id="logbook-history" {...fold('logbook-history')}>
            <legend>{t('settings.logbookHistory.legend')}</legend>
            {/* How long the Logbook's history keeps a deleted contact whole (Recently deleted, the Undo
                of a delete, an import or a purge). Edits are kept for good. */}
            <label className="settings-field">
              <span className="settings-label">{t('settings.dataFolder.snapshots.label')}</span>
              <input
                className="settings-input"
                type="number"
                inputMode="numeric"
                min={0}
                value={form.historySnapshotDays ?? 90}
                onChange={(e) => {
                  // '' is back to the 90-day default; a typed value is whole days, never negative.
                  markDirty()
                  const n = e.target.value === '' ? 90 : Math.max(0, Math.trunc(Number(e.target.value)) || 0)
                  setForm((prev) => (prev ? { ...prev, historySnapshotDays: n } : prev))
                }}
                autoComplete="off"
              />
              <span className="settings-hint">{t('settings.dataFolder.snapshots.hint')}</span>
            </label>
          </SettingsSection>
          <SettingsSection id="log-copy" {...fold('log-copy')}>
            <legend>{t('settings.logCopy.legend')}</legend>
            <LogCopySettings />
          </SettingsSection>
          <SettingsSection id="callbook" {...fold('callbook')} {...cards('callbook')}>
            <legend>{t('settings.callbook.legend')}</legend>
            <div className="settings-featgroup">
              {/* ⚠️ Every featgroup title here is a service's own name and nothing else — invariant,
                  like a callsign. QRZ's callbook sign-in is here; its Logbook API key uploads, and
                  stays with the uploads in Services ▸ Confirmations. */}
              <span className="settings-featgroup-title">QRZ</span>
              <div className="settings-grid">
                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.qrz.username.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.qrzUsername}
                    placeholder={t('settings.confirmations.qrz.username.placeholder')}
                    onChange={(e) => update('qrzUsername', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Help k="settings.confirmations.qrz.username.hint" />
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.qrz.password.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={qrzPw}
                      placeholder={t('settings.confirmations.qrz.password.placeholder')}
                      onChange={(e) => setQrzPw(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveQrzPassword}
                      disabled={!qrzPw}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetQrzPassword}
                      title={t('settings.confirmations.credential.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.qrz.password.hint" stays tags={{ b: <strong /> }} />
                </SettingsField>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">HamQTH</span>
              <div className="settings-grid">
                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.hamqth.username.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.hamqthUsername}
                    placeholder={t('settings.confirmations.hamqth.username.placeholder')}
                    onChange={(e) => update('hamqthUsername', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Help k="settings.confirmations.hamqth.username.hint" tags={{ b: <strong /> }} />
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.hamqth.password.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={hamqthPw}
                      placeholder={t('settings.confirmations.hamqth.password.placeholder')}
                      onChange={(e) => setHamqthPw(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveHamqthPassword}
                      disabled={!hamqthPw}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetHamqthPassword}
                      title={t('settings.confirmations.credential.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.hamqth.password.hint" stays />
                </SettingsField>
              </div>
              <p className="settings-hint">{t('settings.confirmations.hamqth.credit')}</p>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">
                {t('settings.confirmations.callbookCache.title')}
              </span>
              <div className="settings-grid">
                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.callbookCache.callook.label')}
                  </span>
                  <span className="settings-input-row">
                    <input
                      type="checkbox"
                      checked={form.callookLookup ?? true}
                      onChange={(e) => updateBool('callookLookup', e.target.checked)}
                    />
                    <Help k="settings.confirmations.callbookCache.callook.hint" stays />
                  </span>
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.callbookCache.days.label')}
                  </span>
                  <input
                    className="settings-input mono"
                    type="number"
                    min={1}
                    max={3650}
                    value={form.callbookCacheDays ?? 30}
                    onChange={(e) =>
                      updateNum(
                        'callbookCacheDays',
                        Math.min(3650, Math.max(1, Math.round(Number(e.target.value)) || 30)),
                      )
                    }
                  />
                  <Help k="settings.confirmations.callbookCache.days.hint" />
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.callbookCache.pace.label')}
                  </span>
                  <input
                    className="settings-input mono"
                    type="number"
                    min={1}
                    max={60}
                    value={form.callbookUpdatePaceSecs ?? 2}
                    onChange={(e) =>
                      updateNum(
                        'callbookUpdatePaceSecs',
                        Math.min(60, Math.max(1, Math.round(Number(e.target.value)) || 2)),
                      )
                    }
                  />
                  <Help k="settings.confirmations.callbookCache.pace.hint" />
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.callbookCache.cap.label')}
                  </span>
                  <input
                    className="settings-input mono"
                    type="number"
                    min={1}
                    max={10000}
                    value={form.callbookUpdateDailyCap ?? 250}
                    onChange={(e) =>
                      updateNum(
                        'callbookUpdateDailyCap',
                        Math.min(10000, Math.max(1, Math.round(Number(e.target.value)) || 250)),
                      )
                    }
                  />
                  <Help k="settings.confirmations.callbookCache.cap.hint" />
                </SettingsField>

                <div className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.callbookCache.refresh.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input mono"
                      type="text"
                      value={refreshCall}
                      placeholder={t('settings.confirmations.callbookCache.refresh.placeholder')}
                      aria-label={t('settings.confirmations.callbookCache.refresh.label')}
                      onChange={(e) => setRefreshCall(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onRefreshCallbookCall}
                      disabled={!refreshCall.trim() || refreshingCall}
                    >
                      {t('settings.confirmations.callbookCache.refresh.action')}
                    </button>
                  </div>
                </div>

                <div className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.callbookCache.clear.label')}
                  </span>
                  <div className="settings-input-row">
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onClearCallbookCache}
                    >
                      {t('settings.confirmations.callbookCache.clear.action')}
                    </button>
                    {callbookCount !== null && (
                      <span className="settings-hint">
                        {t('settings.confirmations.callbookCache.count', { count: callbookCount })}
                      </span>
                    )}
                  </div>
                  <span className="settings-hint">
                    {t('settings.confirmations.callbookCache.clear.hint')}
                  </span>
                </div>
              </div>
            </div>
          </SettingsSection>
          <SettingsSection id="connections-b4" {...fold('connections-b4')}>
            <legend>{t('settings.b4.legend')}</legend>
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">{t('settings.b4.matchMode.label')}</span>
                <button disabled={locked('b4MatchMode')}
                  type="button"
                  role="switch"
                  aria-checked={form.b4MatchMode ?? false}
                  className={`toggle${form.b4MatchMode ? ' on' : ''}`}
                  onClick={() => updateBool('b4MatchMode', !form.b4MatchMode)}
                >
                  <span className="toggle-knob" />
                </button>
                <Help k="settings.b4.matchMode.hint" />
              </SettingsField>
              <SettingsB4Since value={form.b4Since ?? ''} disabled={locked('b4Since')} onChange={(v) => update('b4Since', v)} />
            </div>
          </SettingsSection>
          <SettingsSection id="lotw-users" {...fold('lotw-users')}>
            <legend>{t('settings.lotwUsers.legend')}</legend>
            <SettingsField as="div">
              <div className="lotw-users-row">
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={lotwFetching}
                  onClick={() => {
                    setLotwFetching(true)
                    fetchLotwUsers()
                      .then((st) => {
                        setLotwUsers(st)
                        // The grouping is this call site's, not the catalog's — `t()` has no
                        // locale-aware number path (see the invariant-token rule).
                        pushToast(
                          t('settings.lotwUsers.fetch.done', {
                            count: st.count.toLocaleString(),
                          }),
                          'success',
                          5000,
                        )
                      })
                      .catch((e) =>
                        pushToast(
                          t('settings.lotwUsers.fetch.failed', {
                            detail: e instanceof Error ? e.message : String(e),
                          }),
                          'error',
                        ),
                      )
                      .finally(() => setLotwFetching(false))
                  }}
                >
                  {lotwFetching
                    ? t('settings.lotwUsers.fetch.busy')
                    : t('settings.lotwUsers.fetch.action')}
                </button>
                <span className="settings-hint">
                  {lotwUsers && lotwUsers.count > 0
                    ? t('settings.lotwUsers.status', {
                        count: lotwUsers.count.toLocaleString(),
                        date: displayUtcDay(new Date(lotwUsers.fetchedAt * 1000)),
                      })
                    : t('settings.lotwUsers.empty')}
                </span>
              </div>
              <label className="settings-label" htmlFor="lotw-max-age" style={{ marginTop: 8 }}>
                {t('settings.lotwUsers.maxAge.label')}
              </label>
              <input
                id="lotw-max-age"
                className="settings-input"
                type="number"
                min="30"
                max="3650"
                step="1"
                style={{ width: '7em' }}
                value={form.lotwMaxAgeDays ?? 365}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (!Number.isNaN(n)) updateNum('lotwMaxAgeDays', n)
                }}
              />
              <Help k="settings.lotwUsers.maxAge.hint" />
            </SettingsField>
          </SettingsSection>

          <SettingsSection id="callsign-state" {...fold('callsign-state')}>
            <legend>{t('settings.callsignState.legend')}</legend>
            <SettingsField as="div">
              <div className="lotw-users-row">
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={fccFetching}
                  onClick={() => {
                    setFccFetching(true)
                    fetchFccStates()
                      .then((st) => {
                        setFccStates(st)
                        pushToast(
                          t('settings.callsignState.update.done', {
                            count: st.count.toLocaleString(),
                          }),
                          'success',
                          5000,
                        )
                      })
                      .catch((e) =>
                        pushToast(
                          t('settings.callsignState.update.failed', {
                            detail: e instanceof Error ? e.message : String(e),
                          }),
                          'error',
                        ),
                      )
                      .finally(() => setFccFetching(false))
                  }}
                >
                  {fccFetching
                    ? t('settings.callsignState.update.busy')
                    : t('settings.callsignState.update.action')}
                </button>
                <span className="settings-hint">
                  {fccStates && fccStates.count > 0
                    ? t('settings.callsignState.status', {
                        count: fccStates.count.toLocaleString(),
                        date: displayUtcDay(new Date(fccStates.fetchedAt * 1000)),
                      })
                    : t('settings.callsignState.empty')}
                </span>
              </div>
              <Help k="settings.callsignState.hint" />
            </SettingsField>
          </SettingsSection>

          <SettingsSection id="country-file" {...fold('country-file')}>
            <legend>{t('settings.countryFile.legend')}</legend>
            <SettingsField as="div">
              <div className="lotw-users-row">
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={ctyFetching}
                  onClick={() => {
                    setCtyFetching(true)
                    fetchCty()
                      .then((st) => {
                        setCtyStatus(st)
                        const pending =
                          st.installedVer !== '' && st.installedVer > st.activeVer
                        pushToast(
                          pending
                            ? t('settings.countryFile.update.done', {
                                ver: ctyVerDate(st.installedVer),
                              })
                            : t('settings.countryFile.update.current', {
                                ver: ctyVerDate(st.activeVer),
                              }),
                          'success',
                          5000,
                        )
                      })
                      .catch((e) =>
                        pushToast(
                          t('settings.countryFile.update.failed', {
                            detail: e instanceof Error ? e.message : String(e),
                          }),
                          'error',
                        ),
                      )
                      .finally(() => setCtyFetching(false))
                  }}
                >
                  {ctyFetching
                    ? t('settings.countryFile.update.busy')
                    : t('settings.countryFile.update.action')}
                </button>
                <span className="settings-hint">
                  {ctyStatus === null
                    ? t('settings.countryFile.empty')
                    : ctyStatus.fetchedAt > 0
                      ? t('settings.countryFile.status', {
                          count: ctyStatus.count.toLocaleString(),
                          ver: ctyVerDate(ctyStatus.activeVer),
                          date: displayUtcDay(new Date(ctyStatus.fetchedAt * 1000)),
                        })
                      : t('settings.countryFile.statusBuiltIn', {
                          count: ctyStatus.count.toLocaleString(),
                          ver: ctyVerDate(ctyStatus.activeVer),
                        })}
                </span>
              </div>
              {ctyStatus !== null &&
                ctyStatus.installedVer !== '' &&
                ctyStatus.installedVer > ctyStatus.activeVer && (
                  <span className="settings-hint">
                    {t('settings.countryFile.pending', {
                      ver: ctyVerDate(ctyStatus.installedVer),
                    })}
                  </span>
                )}
              <Help k="settings.countryFile.hint" />
            </SettingsField>
          </SettingsSection>
          {/* The IOTA island-group list: IOTA Ltd's, downloaded only with the operator's yes. */}
          <SettingsSection id="iota-list">
            <legend>{t('settings.iotaList.legend')}</legend>
            <IotaListSettings />
          </SettingsSection>
          </>
    </>
  )
}
