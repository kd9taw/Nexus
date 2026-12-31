// Settings ▸ Services: the connections, the log programs and the confirmations, drawn by SettingsPanel.tsx.
//
// ⛔ KEEP NO STATE HERE THAT MUST OUTLIVE THE TAB. This is drawn only while its tab shows, so anything kept in it is
// forgotten on leaving the tab. Unsaved text, a running test or scan, timers and the form itself live in
// SettingsPanel and come in as props.
import { SettingsSection } from './SettingsSection'
import { isStreamInput } from '../remote-native/stream-input'
import { confirmDialog } from '../confirm'
import { askQrzSync, askUpload } from '../features/ownLogbook'
import {
  saveTextToDownloads,
  clearCloudlogKey,
  clearClublogPassword,
  clearEqslPassword,
  clearHrdlogCode,
  clearLotwPassword,
  clearQrzLogbookKey,
  downloadEqslReport,
  downloadLotwReport,
  resetLotwCursor,
  setCloudlogKey,
  setClublogPassword,
  setEqslPassword,
  setHrdlogCode,
  setWrlKey,
  clearWrlKey,
  exportGeneralLog,
  setLotwPassword,
  setQrzLogbookKey,
  uploadBacklog,
  AT_SHACK_ONLY,
  setRepeaterbookToken,
  qrzTestConnection,
  lotwTestConnection,
  eqslTestConnection,
  clublogTestConnection,
  syncQrz,
  n3fjpTestConnection,
  getCloudlogStations,
} from '../api'
import type { CloudlogStation } from '../api'
import { pushToast, withErrorToast } from '../toast'
import { t } from '../i18n'
import { T } from '../i18n/T'
import { drivesAnotherStation } from '../features/durableStore'
import { sayExportLacks } from '../features/exportLacks'
import type { RadioStatus, Settings, ConnEvent, CredStatus, AppSnapshot } from '../types'
import { connState, dotClass, stateLabel, whenText } from '../settings/connHealth'
import { cloudlogLocationMismatch } from '../settings/cloudlogLocation'
import type { LoginGroup } from '../settings/howSaves'
import type { FieldKey } from './settingsPanelShared'
import { StatusSlot } from './SettingsStatus'
import { displayLocalDateTime } from '../features/dateFormat'
import { Help, SettingsField } from './SettingsHelp'
import { ServiceLine, accountState, cloudlogState, plainHttp, programState } from './ServiceLine'

// The Connections rows with a read-only Test (beside QRZ Logbook's own), by row id. Each signs in
// with the stored credentials and reads; none uploads or changes anything on the service. Each verb
// is read when its Test runs, not when this module loads (a test that mocks `../api` with a fixed
// list of verbs would otherwise fail on import).
const SERVICE_TESTS: Record<string, () => Promise<string>> = {
  lotw: () => lotwTestConnection(),
  eqsl: () => eqslTestConnection(),
  clublog: () => clublogTestConnection(),
}

// A failed N3FJP Test, worded. The failures the backend can explain arrive as a CODE and the
// words (and what to do next) are ours, so they read in the operator's language. Any other
// failure shows the backend's own text, because an unknown failure must not be dressed up as a
// known one.
function n3fjpTestFailure(said: string): string {
  switch (said) {
    case 'n3fjpNoHost':
      return t('settings.n3fjp.test.noHost')
    case 'n3fjpRefused':
      return t('settings.n3fjp.test.refused')
    case 'n3fjpUnreachable':
      return t('settings.n3fjp.test.unreachable')
    case 'n3fjpHostNotFound':
      return t('settings.n3fjp.test.hostNotFound')
    default:
      return said
  }
}

/**
 * The Confirmations placeholders that are TOKENS rather than prose: a "localised" `rbuapp_`
 * prefix matches no token RepeaterBook issues. `lanRanges` is the address ranges the plain-http
 * note names (#378): addresses, written as an operator types them, interpolated into the prose
 * rather than left in it.
 */
const CONFIRMATION_EXAMPLES = {
  rbToken: 'rbuapp_…',
  lanRanges: '192.168.x.x, 10.x.x.x, 172.16–31.x.x, 127.x.x.x',
} as const

interface SettingsConnectionsProps {
  setQrzTest: React.Dispatch<React.SetStateAction<{ state: "idle" | "testing" | "ok" | "fail"; msg: string; }>>
  setSvcTest: React.Dispatch<React.SetStateAction<Record<string, { state: "idle" | "testing" | "ok" | "fail"; msg: string; }>>>
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  creds: CredStatus[]
  qrzTest: { state: "idle" | "testing" | "ok" | "fail"; msg: string; }
  svcTest: Record<string, { state: "idle" | "testing" | "ok" | "fail"; msg: string; }>
  connLog: ConnEvent[]
  watched: boolean
}

export function SettingsConnections({
  setQrzTest,
  setSvcTest,
  fold,
  creds,
  qrzTest,
  svcTest,
  connLog,
  watched,
}: SettingsConnectionsProps) {
  const runQrzTest = () => {
    setQrzTest({ state: 'testing', msg: t('settings.connections.test.testing') })
    qrzTestConnection()
      .then((msg) => setQrzTest({ state: 'ok', msg }))
      .catch((e) => setQrzTest({ state: 'fail', msg: String(e) }))
  }

  const runSvcTest = (id: string) => {
    const test = SERVICE_TESTS[id]
    if (!test) return
    setSvcTest((p) => ({ ...p, [id]: { state: 'testing', msg: t('settings.connections.test.testing') } }))
    test()
      .then((msg) => setSvcTest((p) => ({ ...p, [id]: { state: 'ok', msg } })))
      .catch((e) => setSvcTest((p) => ({ ...p, [id]: { state: 'fail', msg: String(e) } })))
  }

  return (
    <>
          {/* ---- Connections (connector status + log) — moved from Logbook & QSL ---- */}
          {/* Connections: in the status column from lg, first on the tab below it. Its anchor goes with it. */}
          <StatusSlot>
          <SettingsSection id="connections" {...fold('connections')}>
            <legend>{t('settings.connections.legend')}</legend>
            <div className="conn-status-grid">
              {creds.map((c) => {
                // The dot comes from the last ROUND TRIP, not from `stored` — see
                // settings/connHealth.ts. A stored secret proves only that a save took.
                // ⚠️ The state word and the "failed 10m ago …" line are that module's prose
                // and move with it; the connector name and identity are data.
                const state = connState(c)
                const dot = dotClass(state)
                const when = whenText(c, state)
                return (
                <div key={c.id} className="conn-status-row">
                  <span className={`conn-dot ${dot}`} aria-hidden="true" />
                  <span className="conn-name">{c.connector}</span>
                  <span className="conn-id">{c.identity || '—'}</span>
                  <span className={`conn-state ${dot}`}>{stateLabel(state)}</span>
                  {/* Before the Test button, which takes margin-left:auto — a span after it
                      would be shoved to the far edge of the row. */}
                  {when && (
                    <span className="conn-when" title={c.lastFailureDetail ?? ''}>
                      {when}
                    </span>
                  )}
                  {c.id === 'qrz-logbook' && (
                    <button
                      type="button"
                      className="settings-test-btn"
                      onClick={runQrzTest}
                      disabled={qrzTest.state === 'testing'}
                      title={t('settings.connections.qrz.test.title')}
                    >
                      {qrzTest.state === 'testing'
                        ? t('settings.connections.test.busy')
                        : t('settings.connections.qrz.test.action')}
                    </button>
                  )}
                  {SERVICE_TESTS[c.id] && (
                    <button
                      type="button"
                      className="settings-test-btn"
                      onClick={() => runSvcTest(c.id)}
                      disabled={svcTest[c.id]?.state === 'testing'}
                      title={t('settings.connections.service.test.title', { service: c.connector })}
                    >
                      {svcTest[c.id]?.state === 'testing'
                        ? t('settings.connections.test.busy')
                        : t('settings.connections.service.test.action')}
                    </button>
                  )}
                </div>
                )
              })}
            </div>
            {qrzTest.state !== 'idle' && qrzTest.state !== 'testing' && (
              <p className={`conn-test-result ${qrzTest.state}`}>
                {qrzTest.state === 'ok' ? (
                  t('settings.connections.qrz.test.ok', { detail: qrzTest.msg })
                ) : (
                  <T
                    k="settings.connections.qrz.test.fail"
                    tags={{ b: <strong /> }}
                    vals={{ detail: qrzTest.msg }}
                  />
                )}
              </p>
            )}
            {creds.map((c) => {
              const r = svcTest[c.id]
              if (!SERVICE_TESTS[c.id] || !r || r.state === 'idle' || r.state === 'testing') return null
              return (
                <p key={c.id} className={`conn-test-result ${r.state}`}>
                  {r.state === 'ok'
                    ? t('settings.connections.service.test.ok', { service: c.connector, detail: r.msg })
                    : t('settings.connections.service.test.fail', { service: c.connector, detail: r.msg })}
                </p>
              )
            })}
            <div className="conn-log">
              <div className="conn-log-head">
                <span>{t('settings.connections.log.title')}</span>
                <span className="settings-hint">{t('settings.connections.log.hint')}</span>
              </div>
              {connLog.length === 0 ? (
                // From a computer driving a station the log is never read (it stays at the station),
                // so empty there is not "no events yet".
                <p className="conn-log-empty">
                  {drivesAnotherStation()
                    ? t('settings.connections.log.atStation')
                    : watched
                      ? t('settings.connections.log.watched')
                      : t('settings.connections.log.empty')}
                </p>
              ) : (
                <ul className="conn-log-list">
                  {connLog.slice(0, 40).map((e, i) => (
                    <li key={`${e.tsUnix}-${i}`} className={`conn-ev ${e.level}`}>
                      <span className="conn-ev-time">
                        {new Date(e.tsUnix * 1000).toLocaleTimeString([], { hour12: false })}
                      </span>
                      <span className="conn-ev-name">{e.connector}</span>
                      <span className="conn-ev-msg">{e.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </SettingsSection>
          </StatusSlot>
    </>
  )
}

interface SettingsLogProgramsProps {
  creds: CredStatus[]
  setN3fjpTest: React.Dispatch<React.SetStateAction<{ state: "idle" | "testing" | "ok" | "fail"; msg: string; }>>
  form: Settings
  lotwSyncing: boolean
  eqslSyncing: boolean
  cloudlogPicked: CloudlogStation | null
  setCloudlogStationsBusy: React.Dispatch<React.SetStateAction<boolean>>
  setCloudlogStationsError: React.Dispatch<React.SetStateAction<string | null>>
  setCloudlogStations: React.Dispatch<React.SetStateAction<CloudlogStation[] | null>>
  setCloudlogPicked: React.Dispatch<React.SetStateAction<CloudlogStation | null>>
  lotwPw: string
  setLotwPw: React.Dispatch<React.SetStateAction<string>>
  setLotwSyncing: React.Dispatch<React.SetStateAction<boolean>>
  saveLogin: (payload: Settings, group: 'lotw' | 'eqsl') => Promise<AppSnapshot>
  /** Saves the name beside a password before SET stores the password; throws where it is missing or refused. */
  /** SET beside a password: the login's name saved first, then `store` (SettingsPanel). */
  setLogin: <A>(group: LoginGroup, secret: string, store: (asked: A | undefined) => Promise<unknown>, ask?: () => Promise<A | undefined>) => Promise<void>
  /** A key with no name beside it, being Set (SettingsPanel). */
  answering: <R>(keys: readonly string[], secret: string, job: () => Promise<R>) => Promise<R>
  withActiveRadioConfig: (next: NonNullable<Settings | null>) => Settings
  onSaved: (() => void) | undefined
  eqslPw: string
  setEqslPw: React.Dispatch<React.SetStateAction<string>>
  updateBool: (key: FieldKey, value: boolean) => void
  setEqslSyncing: React.Dispatch<React.SetStateAction<boolean>>
  qrzKey: string
  setQrzKey: React.Dispatch<React.SetStateAction<string>>
  setQrzSyncing: React.Dispatch<React.SetStateAction<boolean>>
  clublogPw: string
  setClublogPw: React.Dispatch<React.SetStateAction<string>>
  hrdlogCode: string
  setHrdlogCodeField: React.Dispatch<React.SetStateAction<string>>
  wrlKey: string
  setWrlKeyField: React.Dispatch<React.SetStateAction<string>>
  rbToken: string
  setRbTokenField: React.Dispatch<React.SetStateAction<string>>
  cloudlogKey: string
  setCloudlogKeyField: React.Dispatch<React.SetStateAction<string>>
  fold: (sectionId: string) => { "data-folded"?: "true"; }
  update: (key: FieldKey, raw: string) => void
  updateNum: (key: FieldKey, value: number) => void
  radio: RadioStatus | undefined
  markDirty: () => void
  setForm: React.Dispatch<React.SetStateAction<Settings | null>>
  n3fjpTest: { state: "idle" | "testing" | "ok" | "fail"; msg: string; }
  cards: (sectionId: string) => { "data-cards"?: "true"; }
  locked: (key: FieldKey) => boolean
  setAtStation: (key: FieldKey) => JSX.Element | null
  qrzSyncing: boolean
  watched: boolean
  clublogKeyShown: boolean
  setClublogKeyShown: React.Dispatch<React.SetStateAction<boolean>>
  cloudlogStationsBusy: boolean
  cloudlogStationsError: string | null
  cloudlogStations: CloudlogStation[] | null
}

export function SettingsLogPrograms({
  creds,
  setN3fjpTest,
  form,
  lotwSyncing,
  eqslSyncing,
  cloudlogPicked,
  setCloudlogStationsBusy,
  setCloudlogStationsError,
  setCloudlogStations,
  setCloudlogPicked,
  lotwPw,
  setLotwPw,
  setLotwSyncing,
  saveLogin,
  setLogin,
  answering,
  withActiveRadioConfig,
  onSaved,
  eqslPw,
  setEqslPw,
  updateBool,
  setEqslSyncing,
  qrzKey,
  setQrzKey,
  setQrzSyncing,
  clublogPw,
  setClublogPw,
  hrdlogCode,
  setHrdlogCodeField,
  wrlKey,
  setWrlKeyField,
  rbToken,
  setRbTokenField,
  cloudlogKey,
  setCloudlogKeyField,
  fold,
  update,
  updateNum,
  radio,
  markDirty,
  setForm,
  n3fjpTest,
  cards,
  locked,
  setAtStation,
  qrzSyncing,
  watched,
  clublogKeyShown,
  setClublogKeyShown,
  cloudlogStationsBusy,
  cloudlogStationsError,
  cloudlogStations,
}: SettingsLogProgramsProps) {
  const runN3fjpTest = () => {
    setN3fjpTest({ state: 'testing', msg: t('settings.connections.test.testing') })
    // The host and port as the form shows them, saved or not: the Test saves nothing.
    n3fjpTestConnection((form?.n3fjpHost ?? '').trim(), form?.n3fjpPort ?? 1100)
      .then((msg) => setN3fjpTest({ state: 'ok', msg }))
      .catch((e) => setN3fjpTest({ state: 'fail', msg: n3fjpTestFailure(String(e)) }))
  }

  // One confirmation download at a time, as on the Logbook: while LoTW's runs, eQSL's waits, and
  // the other way round.
  const downloading = lotwSyncing || eqslSyncing

  const cloudlogChosen =
    form !== null &&
    cloudlogPicked !== null &&
    cloudlogPicked.stationId === (form.cloudlogStationId ?? '').trim()
      ? cloudlogPicked
      : null
  const cloudlogMismatch =
    form !== null && cloudlogChosen !== null
      ? cloudlogLocationMismatch(cloudlogChosen, form.mycall, form.mygrid)
      : null
  const findCloudlogStations = async () => {
    setCloudlogStationsBusy(true)
    setCloudlogStationsError(null)
    try {
      const list = await getCloudlogStations()
      setCloudlogStations(list)
      const chosen = (form?.cloudlogStationId ?? '').trim()
      setCloudlogPicked(list.find((st) => st.stationId === chosen) ?? null)
    } catch (e) {
      // The backend's sentence is Nexus's own or a redacted category — never the URL, which
      // carries the key (see cloudlog_station_info).
      setCloudlogStations(null)
      setCloudlogStationsError(e instanceof Error ? e.message : String(e))
    } finally {
      setCloudlogStationsBusy(false)
    }
  }

  const onSaveLotwPassword = async () => {
    if (!lotwPw) return
    const ok = await withErrorToast(async () => {
      await setLogin('lotw', lotwPw, () => setLotwPassword(lotwPw))
      return true
    }, t('settings.connections.lotw.password.saveFailed'))
    if (ok) {
      setLotwPw((now) => (now === lotwPw ? '' : now))
      pushToast(t('settings.connections.lotw.password.saved'), 'success')
    }
  }

  const onForgetLotwPassword = async () => {
    const ok = await withErrorToast(async () => {
      await clearLotwPassword()
      return true
    }, t('settings.connections.lotw.password.clearFailed'))
    if (ok) {
      setLotwPw('')
      pushToast(t('settings.connections.lotw.password.cleared'), 'success')
    }
  }

  // `fromScratch`: Download everything again has just emptied the sync cursor, and this form
  // still holds the one it loaded. A save that sends the whole form (the active radio changed
  // elsewhere since it loaded) would put that cursor back before the download read it, so the
  // save carries the empty one. Resolves to whether the download finished.
  const onSyncLotw = async (fromScratch = false): Promise<boolean> => {
    if (!form || downloading) return false
    setLotwSyncing(true)
    // Persist the form first so the download runs against the username the user
    // sees — the backend reads SAVED settings, not the in-form draft (and a
    // username change resets the sync cursor). Mirrors how Test CAT saves first.
    // This is a station-wide save, so it must not carry the rig form's radio fields.
    const r = await withErrorToast(async () => {
      await saveLogin({
        ...withActiveRadioConfig(form),
        mycall: form.mycall.trim().toUpperCase(),
        ...(fromScratch ? { lotwLastQsl: '' } : {}),
      }, 'lotw')
      return downloadLotwReport()
    }, t('settings.connections.lotw.sync.failed'))
    setLotwSyncing(false)
    if (r) {
      // ONE sentence with its two optional clauses interpolated whole — each clause is its own
      // catalog entry, so neither is a fragment a translator has to reassemble.
      const orphans = r.orphans.length
        ? t('settings.connections.sync.unmatched', { count: r.orphans.length })
        : ''
      const promoted = r.promoted
        ? t('settings.connections.lotw.sync.promoted', { count: r.promoted })
        : ''
      pushToast(
        t('settings.connections.lotw.sync.done', {
          confirmed: r.newlyConfirmed,
          credited: r.newlyCredited,
          promoted,
          unmatched: orphans,
        }),
        r.orphans.length ? 'info' : 'success',
      )
      onSaved?.()
    }
    return !!r
  }

  // Download everything again: for confirmations an earlier download never brought (a first
  // download that asked LoTW for too little, after which the cursor went on from there). It
  // empties only the sync cursor, then starts the download Download confirmations runs, which
  // asks for the whole history once. A download that cannot start or fails leaves the cursor
  // empty, so the next one still asks for everything, and the toast says so.
  const onRedownloadLotw = async () => {
    if (downloading) return
    const yes = await confirmDialog({
      title: t('settings.confirmations.lotw.redownload.confirm.title'),
      body: t('settings.confirmations.lotw.redownload.confirm.body'),
      confirmLabel: t('settings.confirmations.lotw.redownload.action'),
    })
    if (!yes) return
    const ok = await withErrorToast(async () => {
      await resetLotwCursor()
      return true
    }, t('settings.connections.lotw.redownload.failed'))
    if (!ok) return
    if (!(await onSyncLotw(true))) {
      pushToast(t('settings.connections.lotw.redownload.pending'), 'info')
    }
  }

  // The FIRST login saved for QRZ Logbook, ClubLog or eQSL turns its upload on, and its catch-up
  // would send every contact never sent there — an imported log included, since an import marks
  // nothing as sent. So it asks first, and the default (the button that has the focus, and what
  // Escape, a click outside or a dialog that cannot open all answer) is "Only contacts made from
  // now on". `true` sends them, as a save did before. A login saved over a stored one, or one whose
  // upload switch is already on, asks nothing (`undefined`: the backend changes nothing either).
  // With nothing waiting there is nothing to ask, and the answer is "from now on", so a log
  // imported later is not sent by the next save. A count that cannot be read is no answer, and no
  // question asked: the backend then saves as it always did, with no start point.
  const askSendOld = async (
    service: 'qrz' | 'clublog' | 'eqsl',
    name: string,
  ): Promise<boolean | undefined> => {
    let owed: number | null
    try {
      owed = await uploadBacklog(service)
    } catch (err) {
      // Refused through a stream: the save stops here. It would go out after this await, when the
      // stream's press is over and nothing is left to refuse it by. Matched by its code.
      if ((err as { code?: unknown } | null)?.code === AT_SHACK_ONLY) throw err
      return undefined
    }
    if (owed == null) return undefined
    if (owed === 0) return false
    const yes = await askUpload(name, owed, {
      title: t('settings.connections.backlog.title', { count: owed, service: name }),
      body: t('settings.connections.backlog.body', { service: name }),
      confirmLabel: t('settings.connections.backlog.send'),
      cancelLabel: t('settings.connections.backlog.fromNow'),
    })
    return yes !== null
  }

  const onSaveEqslPassword = async () => {
    if (!eqslPw) return
    const ok = await withErrorToast(async () => {
      await setLogin('eqsl', eqslPw, (sendOld?: boolean) => setEqslPassword(eqslPw, sendOld), () => askSendOld('eqsl', 'eQSL'))
      return true
    }, t('settings.connections.eqsl.password.saveFailed'))
    if (ok) {
      setEqslPw((now) => (now === eqslPw ? '' : now))
      updateBool('eqslUpload', true)
      pushToast(t('settings.connections.eqsl.password.saved'), 'success')
    }
  }

  const onForgetEqslPassword = async () => {
    const ok = await withErrorToast(async () => {
      await clearEqslPassword()
      return true
    }, t('settings.connections.eqsl.password.clearFailed'))
    if (ok) {
      setEqslPw('')
      updateBool('eqslUpload', false)
      pushToast(t('settings.connections.eqsl.password.cleared'), 'success')
    }
  }

  const onSyncEqsl = async () => {
    if (!form || downloading) return
    setEqslSyncing(true)
    // Save the form first so the download uses the username the user sees (the
    // backend reads SAVED settings; a username change resets the cursor).
    // Station-wide save: must not carry the rig form's radio fields (see onSyncLotw).
    const r = await withErrorToast(async () => {
      await saveLogin({
        ...withActiveRadioConfig(form),
        mycall: form.mycall.trim().toUpperCase(),
      }, 'eqsl')
      return downloadEqslReport()
    }, t('settings.connections.eqsl.sync.failed'))
    setEqslSyncing(false)
    if (r) {
      const orphans = r.orphans.length
        ? t('settings.connections.sync.unmatched', { count: r.orphans.length })
        : ''
      // eQSL is non-award-grade, so report newlyConfirmedAny (newlyConfirmed is
      // award-only and always 0 for eQSL).
      pushToast(
        t('settings.connections.eqsl.sync.done', {
          confirmed: r.newlyConfirmedAny,
          unmatched: orphans,
        }),
        r.orphans.length ? 'info' : 'success',
      )
      onSaved?.()
    }
  }

  const onSaveQrzLogbookKey = async () => {
    if (!qrzKey) return
    const ok = await withErrorToast(async () => {
      await answering([], qrzKey, async () => setQrzLogbookKey(qrzKey, await askSendOld('qrz', 'QRZ Logbook')))
      return true
    }, t('settings.connections.qrz.key.saveFailed'))
    if (ok) {
      setQrzKey((now) => (now === qrzKey ? '' : now))
      updateBool('qrzLogbookUpload', true)
      pushToast(t('settings.connections.qrz.key.saved'), 'success')
    }
  }

  const onForgetQrzLogbookKey = async () => {
    const ok = await withErrorToast(async () => {
      await clearQrzLogbookKey()
      return true
    }, t('settings.connections.qrz.key.clearFailed'))
    if (ok) {
      setQrzKey('')
      updateBool('qrzLogbookUpload', false)
      pushToast(t('settings.connections.qrz.key.cleared'), 'success')
    }
  }

  // Turned on, the timer copies the QRZ logbook in as Sync from QRZ now does: the same question first (#738).
  const onQrzAutoSync = async () => {
    if (form.qrzAutoSync || (await askQrzSync())) updateBool('qrzAutoSync', !form.qrzAutoSync)
  }

  const onSyncQrz = async () => {
    const yes = await askQrzSync()
    if (!yes) return
    setQrzSyncing(true)
    // Two-way pull: FETCH the online QRZ logbook and merge it in (new QSOs +
    // confirmations). Uses the saved Logbook API key, so no form save is needed.
    const r = await withErrorToast(() => syncQrz(...yes), t('settings.connections.qrz.sync.failed'))
    setQrzSyncing(false)
    if (r) {
      const added = r.added ?? 0
      const orphans = r.orphans.length
        ? t('settings.connections.sync.unmatched', { count: r.orphans.length })
        : ''
      // QRZ-native confirmations are non-award-grade, so report newlyConfirmedAny.
      // `count` is the added QSOs — it picks the plural form as well as filling the slot.
      pushToast(
        t('settings.connections.qrz.sync.done', {
          count: added,
          confirmed: r.newlyConfirmedAny,
          unmatched: orphans,
        }),
        'success',
      )
      onSaved?.()
    }
  }

  const onSaveClublogPassword = async () => {
    if (!clublogPw) return
    const ok = await withErrorToast(async () => {
      await setLogin('clublog', clublogPw, (sendOld?: boolean) => setClublogPassword(clublogPw, sendOld), () => askSendOld('clublog', 'ClubLog'))
      return true
    }, t('settings.connections.clublog.password.saveFailed'))
    if (ok) {
      setClublogPw((now) => (now === clublogPw ? '' : now))
      updateBool('clublogUpload', true)
      pushToast(t('settings.connections.clublog.password.saved'), 'success')
    }
  }

  const onForgetClublogPassword = async () => {
    const ok = await withErrorToast(async () => {
      await clearClublogPassword()
      return true
    }, t('settings.connections.clublog.password.clearFailed'))
    if (ok) {
      setClublogPw('')
      updateBool('clublogUpload', false)
      pushToast(t('settings.connections.clublog.password.cleared'), 'success')
    }
  }

  const onSaveHrdlogCode = async () => {
    if (!hrdlogCode) return
    const ok = await withErrorToast(async () => {
      await answering([], hrdlogCode, () => setHrdlogCode(hrdlogCode))
      return true
    }, t('settings.connections.hrdlog.code.saveFailed'))
    if (ok) {
      setHrdlogCodeField((now) => (now === hrdlogCode ? '' : now))
      updateBool('hrdlogUpload', true)
      pushToast(t('settings.connections.hrdlog.code.saved'), 'success')
    }
  }

  const onForgetHrdlogCode = async () => {
    const ok = await withErrorToast(async () => {
      await clearHrdlogCode()
      return true
    }, t('settings.connections.hrdlog.code.clearFailed'))
    if (ok) {
      setHrdlogCodeField('')
      updateBool('hrdlogUpload', false)
      pushToast(t('settings.connections.hrdlog.code.cleared'), 'success')
    }
  }

  const onSaveWrlKey = async () => {
    if (!wrlKey) return
    // set_wrl_key VALIDATES against the live service and resolves the destination
    // logbook before saving — a bad key fails here with a real message, not on the
    // first QSO.
    await withErrorToast(async () => {
      await answering([], wrlKey, () => setWrlKey(wrlKey))
      setWrlKeyField((now) => (now === wrlKey ? '' : now))
      updateBool('wrlUpload', true)
      pushToast(t('settings.confirmations.wrl.key.saved'), 'success')
    }, t('settings.confirmations.wrl.key.saveFailed'))
  }
  const onForgetWrlKey = async () => {
    await withErrorToast(async () => {
      await clearWrlKey()
      updateBool('wrlUpload', false)
      pushToast(t('settings.confirmations.wrl.key.cleared'), 'info')
    }, t('settings.confirmations.wrl.key.clearFailed'))
  }
  // First-time WRL users arrive with an existing log (the operator: 11k QSOs). WRL's
  // API takes ONE contact per call and caps writes at 5,000/day — their own docs say
  // bulk history belongs in their ADIF import, so the affordance here is the file,
  // not a three-day API drip.
  const onExportForWrl = async () => {
    await withErrorToast(async () => {
      const exported = await exportGeneralLog('adif')
      const path = await saveTextToDownloads('nexus-log-for-wrl.adi', exported.text)
      pushToast(t('settings.confirmations.wrl.export.done', { path }), 'success', 8000)
      sayExportLacks([exported])
    }, t('settings.confirmations.wrl.export.failed'))
  }

  const onSaveRbToken = async () => {
    if (!rbToken) return
    const ok = await withErrorToast(async () => {
      await answering([], rbToken, () => setRepeaterbookToken(rbToken))
      return true
    }, t('settings.connections.repeaterbook.token.saveFailed'))
    if (ok) {
      setRbTokenField((now) => (now === rbToken ? '' : now))
      pushToast(t('settings.connections.repeaterbook.token.saved'), 'success')
    }
  }

  const onForgetRbToken = async () => {
    const ok = await withErrorToast(async () => {
      await setRepeaterbookToken('')
      return true
    }, t('settings.connections.repeaterbook.token.clearFailed'))
    if (ok) {
      setRbTokenField('')
      pushToast(t('settings.connections.repeaterbook.token.cleared'), 'success')
    }
  }

  const onSaveCloudlogKey = async () => {
    if (!cloudlogKey) return
    const ok = await withErrorToast(async () => {
      await setLogin('cloudlog', cloudlogKey, () => setCloudlogKey(cloudlogKey))
      return true
    }, t('settings.connections.cloudlog.key.saveFailed'))
    if (ok) {
      setCloudlogKeyField((now) => (now === cloudlogKey ? '' : now))
      pushToast(t('settings.connections.cloudlog.key.saved'), 'success')
    }
  }

  const onForgetCloudlogKey = async () => {
    const ok = await withErrorToast(async () => {
      await clearCloudlogKey()
      return true
    }, t('settings.connections.cloudlog.key.clearFailed'))
    if (ok) {
      setCloudlogKeyField('')
      pushToast(t('settings.connections.cloudlog.key.cleared'), 'success')
    }
  }

  return (
    <>
          {/* ---- N3FJP + N1MM loggers (moved from Field Day — they serve everyday club logging) ---- */}
          <>
          <SettingsSection id="dxkeeper" {...fold('dxkeeper')}>
            {/* ⚠️ The legend is two product names and nothing else — invariant, and it stays
                here for the same reason the mode-name tab labels do. */}
            <legend>DXKeeper (DXLab Suite)</legend>
<ServiceLine name="DXKeeper (DXLab Suite)" target="dxkeeper" state={programState((form.dxkeeperHost ?? '').trim() !== '')}>
            <Help k="settings.dxkeeper.note" stays tags={{ b: <strong />, em: <em /> }} note />
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">{t('settings.dxkeeper.host.label')}</span>
                <input
                  className="settings-input"
                  type="text"
                  value={form.dxkeeperHost ?? ''}
                  placeholder={t('settings.dxkeeper.host.placeholder')}
                  onChange={(e) => update('dxkeeperHost', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <Help k="settings.dxkeeper.host.hint" />
              </SettingsField>

              <SettingsField>
                {/* ⚠️ NOT a catalog entry: this label names a control in DXKeeper's OWN
                    English interface — see the note below the input — and a translated one
                    sends the operator looking for a field that is not there. */}
                <span className="settings-label">DXLab Base Port</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  value={form.dxkeeperBasePort ?? 52000}
                  placeholder="52000"
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    updateNum('dxkeeperBasePort', Number.isFinite(n) ? n : 52000)
                  }}
                />
                {/* Deliberately labelled "Base Port", matching DXKeeper's own config panel.
                    DXKeeper listens on base + 1; nothing listens on the base itself, and
                    operators reliably report "52000" because that is the number their screen
                    shows them. Asking for the base and adding 1 ourselves means the value
                    they read off DXKeeper is the value that works. */}
                <Help k="settings.dxkeeper.basePort.hint">
                  <T
                    k="settings.dxkeeper.basePort.hint"
                    tags={{ em: <em />, b: <strong /> }}
                    vals={{ port: (form.dxkeeperBasePort ?? 52000) + 1 }}
                  />
                </Help>
              </SettingsField>

              <label className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.dxkeeper.uploads.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.dxkeeperUploads === true}
                    className={`toggle${form.dxkeeperUploads === true ? ' on' : ''}`}
                    onClick={() => updateBool('dxkeeperUploads', form.dxkeeperUploads !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  <T k="settings.dxkeeper.uploads.hint" tags={{ em: <em /> }} />
                </span>
              </label>
            </div>
          </ServiceLine>
</SettingsSection>

          <SettingsSection id="adif-tcp" {...fold('adif-tcp')}>
            <legend>{t('settings.adifTcp.legend')}</legend>
<ServiceLine name={t('settings.adifTcp.legend')} target="adif-tcp" state={programState((form.adifTcpHost ?? '').trim() !== '', radio?.adifTcpLinkUp)}>
            <Help k="settings.adifTcp.note" stays note />
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">{t('settings.adifTcp.host.label')}</span>
                <input
                  className="settings-input"
                  type="text"
                  value={form.adifTcpHost ?? ''}
                  placeholder={t('settings.adifTcp.host.placeholder')}
                  onChange={(e) => update('adifTcpHost', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <Help k="settings.adifTcp.host.hint" />
                {(form.adifTcpHost ?? '').trim() !== '' && radio?.adifTcpLinkUp != null && (
                  <span
                    className={`settings-hint ${radio.adifTcpLinkUp ? 'ok' : 'warn'}`}
                    role="status"
                    style={{ color: radio.adifTcpLinkUp ? 'var(--state-good)' : 'var(--state-weak)' }}
                  >
                    {radio.adifTcpLinkUp
                      ? t('settings.adifTcp.linkUp')
                      : t('settings.adifTcp.linkDown', { queued: radio.adifTcpQueued ?? 0 })}
                  </span>
                )}
              </SettingsField>

              <SettingsField>
                <span className="settings-label">{t('settings.adifTcp.port.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={65535}
                  value={form.adifTcpPort ?? 52001}
                  placeholder="52001"
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    updateNum('adifTcpPort', Number.isInteger(n) && n >= 1 && n <= 65535 ? n : 52001)
                  }}
                />
                <Help k="settings.adifTcp.port.hint" />
              </SettingsField>
            </div>
          </ServiceLine>
</SettingsSection>

          <SettingsSection id="n3fjp" {...fold('n3fjp')}>
            <legend>{t('settings.n3fjp.legend')}</legend>
<ServiceLine name={t('settings.n3fjp.legend')} target="n3fjp" state={programState((form.n3fjpHost ?? '').trim() !== '', n3fjpTest.state === 'ok' ? true : n3fjpTest.state === 'fail' ? false : null)}>
            <Help k="settings.n3fjp.note" stays tags={{ b: <strong /> }} note />
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">{t('settings.n3fjp.host.label')}</span>
                <input
                  className="settings-input"
                  type="text"
                  value={form.n3fjpHost ?? ''}
                  placeholder={t('settings.n3fjp.host.placeholder')}
                  onChange={(e) => update('n3fjpHost', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <Help k="settings.n3fjp.host.hint" />
              </SettingsField>

              <SettingsField>
                <span className="settings-label">{t('settings.n3fjp.port.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  value={form.n3fjpPort ?? 1100}
                  placeholder="1100"
                  onChange={(e) => {
                    markDirty()
                    setForm((prev) => prev ? { ...prev, n3fjpPort: Number(e.target.value) || 1100 } : prev)
                  }}
                  autoComplete="off"
                />
                <Help k="settings.n3fjp.port.hint" />
              </SettingsField>

              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.n3fjp.useEnter.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.n3fjpUseEnter ?? true}
                    className={`toggle${(form.n3fjpUseEnter ?? true) ? ' on' : ''}`}
                    onClick={() => updateBool('n3fjpUseEnter', !(form.n3fjpUseEnter ?? true))}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.n3fjp.useEnter.hint" tags={{ b: <strong />, code: <code /> }} />
              </SettingsField>

              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.n3fjp.reportBand.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.n3fjpReportBand ?? false}
                    className={`toggle${form.n3fjpReportBand ? ' on' : ''}`}
                    onClick={() => updateBool('n3fjpReportBand', !form.n3fjpReportBand)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.n3fjp.reportBand.hint" stays />
              </SettingsField>

              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.n3fjp.forwardAll.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.n3fjpUpload ?? false}
                    className={`toggle${form.n3fjpUpload ? ' on' : ''}`}
                    onClick={() => updateBool('n3fjpUpload', !form.n3fjpUpload)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.n3fjp.forwardAll.hint" stays tags={{ b: <strong /> }} />
              </SettingsField>

              <SettingsField as="div">
                <span className="settings-label">{t('settings.n3fjp.test.label')}</span>
                <div className="settings-input-row">
                  <button
                    type="button"
                    className="settings-refresh"
                    onClick={runN3fjpTest}
                    disabled={n3fjpTest.state === 'testing' || !form.n3fjpHost?.trim()}
                    title={t('settings.n3fjp.test.title')}
                  >
                    {n3fjpTest.state === 'testing'
                      ? t('settings.connections.test.busy')
                      : t('settings.n3fjp.test.action')}
                  </button>
                </div>
                {n3fjpTest.state !== 'idle' && n3fjpTest.state !== 'testing' && (
                  // A pass/fail glyph and the answer the connection itself gave. Only the
                  // failures the backend names by a code are this panel's prose, from the
                  // catalog (n3fjpTestFailure).
                  <span className={`cat-result ${n3fjpTest.state}`} role="status">
                    {n3fjpTest.state === 'ok' ? '✓ ' : '✗ '}{n3fjpTest.msg}
                  </span>
                )}
                <Help k="settings.n3fjp.test.hint" />
              </SettingsField>
            </div>
          </ServiceLine>
</SettingsSection>

          <SettingsSection id="n1mm" {...fold('n1mm')}>
            <legend>{t('settings.n1mm.legend')}</legend>
<ServiceLine name={t('settings.n1mm.legend')} target="n1mm" state={programState((form.n1mmAddr ?? '').trim() !== '')}>
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">{t('settings.n1mm.addr.label')}</span>
                <input
                  className="settings-input"
                  type="text"
                  value={form.n1mmAddr ?? ''}
                  placeholder={t('settings.n1mm.addr.placeholder')}
                  onChange={(e) => update('n1mmAddr', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <strong className="settings-hint">
                  {form.n1mmUpload ? t('settings.n1mm.addr.sending') : t('settings.n1mm.addr.idle')}
                </strong>
                <Help k="settings.n1mm.addr.hint" />
              </SettingsField>

              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.n1mm.broadcastAll.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.n1mmUpload ?? false}
                    className={`toggle${form.n1mmUpload ? ' on' : ''}`}
                    onClick={() => {
                      const on = !form.n1mmUpload
                      updateBool('n1mmUpload', on)
                      // A toggle with nowhere to send is a dead switch the operator
                      // cannot diagnose. Turning it on with a blank address fills in
                      // the standard local target — visible in the field above and
                      // editable, not a hidden default.
                      if (on && !form.n1mmAddr?.trim()) update('n1mmAddr', '127.0.0.1:12060')
                    }}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.n1mm.broadcastAll.hint" stays>
                  <T
                    k="settings.n1mm.broadcastAll.hint"
                    tags={{ b: <strong />, em: <em /> }}
                  />
                </Help>
              </SettingsField>
            </div>
          </ServiceLine>
</SettingsSection>
          </>
          {/* ---- Confirmations (LoTW / eQSL / QRZ / ClubLog accounts) ---- */}
          <>
          <SettingsSection id="confirmations" {...fold('confirmations')} {...cards('confirmations')}>
            <legend>{t('settings.confirmations.legend')}</legend>
            <div className="settings-featgroup">
              {/* ⚠️ Every featgroup title in this fieldset is a service's own name and nothing
                  else — invariant, like a callsign, and it stays here. */}
              <span className="settings-featgroup-title service-name">LoTW</span>
<ServiceLine name="LoTW" target="confirmations--lotw" state={accountState(creds, 'lotw')}>
              <div className="settings-grid">
                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.lotw.username.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.lotwUsername}
                    placeholder={t('settings.confirmations.lotw.username.placeholder')}
                    onChange={(e) => update('lotwUsername', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Help k="settings.confirmations.lotw.username.hint" />
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.lotw.password.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={lotwPw}
                      placeholder={t('settings.confirmations.lotw.password.placeholder')}
                      onChange={(e) => setLotwPw(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveLotwPassword}
                      disabled={!lotwPw}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetLotwPassword}
                      title={t('settings.confirmations.credential.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.lotw.password.hint" stays tags={{ b: <strong /> }} />
                </SettingsField>

                <SettingsField as="div">
                  <span className="settings-label">
                    {t('settings.confirmations.lotw.sync.label')}
                  </span>
                  <div className="settings-input-row settings-input-row--wrap">
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={() => onSyncLotw()}
                      disabled={downloading || !form.lotwUsername.trim()}
                    >
                      {lotwSyncing
                        ? t('settings.confirmations.lotw.sync.busy')
                        : t('settings.confirmations.lotw.sync.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onRedownloadLotw}
                      disabled={downloading || !form.lotwUsername.trim()}
                      title={t('settings.confirmations.lotw.redownload.title')}
                    >
                      {t('settings.confirmations.lotw.redownload.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.lotw.sync.hint">
                    <T
                      k="settings.confirmations.lotw.sync.hint"
                      tags={{ b: <strong />, em: <em /> }}
                    />
                  </Help>
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.lotw.stationLocation.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.lotwStationLocation}
                    placeholder={t('settings.confirmations.lotw.stationLocation.placeholder')}
                    onChange={(e) => update('lotwStationLocation', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Help k="settings.confirmations.lotw.stationLocation.hint" stays>
                    <T
                      k="settings.confirmations.lotw.stationLocation.hint"
                      tags={{ b: <strong /> }}
                    />
                  </Help>
                </SettingsField>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.lotw.adifLocation.label')}
                  </span>
                  <span className="settings-input-row">
                    <input
                      type="checkbox"
                      checked={!!form.lotwUseAdifLocation}
                      onChange={(e) => {
                        updateBool('lotwUseAdifLocation', e.target.checked)
                        // The two can never be true at once, so turning traveler mode ON
                        // turns the timer OFF rather than leaving a switch that is checked
                        // and silently refused. The backend gate is the one that holds.
                        if (e.target.checked) updateBool('lotwAutoUpload', false)
                      }}
                      aria-label={t('settings.confirmations.lotw.adifLocation.aria')}
                    />
                    <span className="settings-hint">
                      <T
                        k="settings.confirmations.lotw.adifLocation.hint"
                        tags={{ b: <strong />, em: <em />, code: <code /> }}
                      />
                    </span>
                  </span>
                </label>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.lotw.tqslPath.label')}
                  </span>
                  <input disabled={locked('tqslPath')} data-setting="tqslPath"
                    className="settings-input"
                    type="text"
                    value={form.tqslPath}
                    placeholder={t('settings.confirmations.lotw.tqslPath.placeholder')}
                    onChange={(e) => update('tqslPath', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {setAtStation('tqslPath')}
                  <Help k="settings.confirmations.lotw.tqslPath.hint" />
                </SettingsField>

                {/* Deliberately NOT worded like the sibling "Auto-upload QSOs to …" switches:
                    those push one QSO over HTTP as you log it, this hands a whole batch to
                    TQSL on a timer. Promising push-as-you-log would be a lie about a path
                    that cannot do it. Disabled in traveler mode, with the reason on screen —
                    a dead control that does not say why reads as a bug. */}
                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.lotw.autoUpload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!!form.lotwAutoUpload}
                      disabled={!!form.lotwUseAdifLocation}
                      className={`toggle${form.lotwAutoUpload ? ' on' : ''}`}
                      onClick={() => updateBool('lotwAutoUpload', !form.lotwAutoUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">
                    <T k="settings.confirmations.lotw.autoUpload.hint" tags={{ b: <strong /> }} />
                    {form.lotwUseAdifLocation && (
                      <>
                        {' '}
                        <strong>{t('settings.confirmations.lotw.autoUpload.blocked')}</strong>
                      </>
                    )}
                    {!!form.lotwLastAutoUploadUnix && form.lotwLastAutoUploadUnix > 0 && (
                      <>
                        {' '}
                        {/* The stamp is a LOCAL wall-clock time the panel formats itself, exactly
                            as the LoTW-users count does — `t()` has no locale formatter. */}
                        {t('settings.confirmations.lotw.autoUpload.lastRun', {
                          when: displayLocalDateTime(new Date(form.lotwLastAutoUploadUnix * 1000)),
                        })}
                      </>
                    )}
                  </span>
                </SettingsField>
              </div>
            </ServiceLine>
</div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title service-name">eQSL</span>
<ServiceLine name="eQSL" target="confirmations--eqsl" state={accountState(creds, 'eqsl')}>
              <div className="settings-grid">
                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.eqsl.username.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.eqslUsername}
                    placeholder={t('settings.confirmations.eqsl.username.placeholder')}
                    onChange={(e) => update('eqslUsername', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Help k="settings.confirmations.eqsl.username.hint" />
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.eqsl.qthNickname.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.eqslQthNickname ?? ''}
                    onChange={(e) => update('eqslQthNickname', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Help k="settings.confirmations.eqsl.qthNickname.hint" />
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.eqsl.password.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={eqslPw}
                      placeholder={t('settings.confirmations.eqsl.password.placeholder')}
                      onChange={(e) => setEqslPw(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveEqslPassword}
                      disabled={!eqslPw}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetEqslPassword}
                      title={t('settings.confirmations.credential.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.eqsl.password.hint" stays />
                </SettingsField>

                <SettingsField as="div">
                  <span className="settings-label">
                    {t('settings.confirmations.eqsl.sync.label')}
                  </span>
                  <div className="settings-input-row">
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSyncEqsl}
                      disabled={downloading || !form.eqslUsername.trim()}
                    >
                      {eqslSyncing
                        ? t('settings.confirmations.eqsl.sync.busy')
                        : t('settings.confirmations.eqsl.sync.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.eqsl.sync.hint" tags={{ b: <strong /> }} />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.eqsl.upload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.eqslUpload}
                      className={`toggle${form.eqslUpload ? ' on' : ''}`}
                      onClick={() => updateBool('eqslUpload', !form.eqslUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.confirmations.eqsl.upload.hint')}</span>
                </SettingsField>
              </div>
            </ServiceLine>
</div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title service-name">QRZ</span>
<ServiceLine name="QRZ" target="confirmations--qrz" state={accountState(creds, 'qrz-logbook')}>
              <div className="settings-grid">
                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.qrz.apiKey.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={qrzKey}
                      placeholder={t('settings.confirmations.qrz.apiKey.placeholder')}
                      onChange={(e) => setQrzKey(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveQrzLogbookKey}
                      disabled={!qrzKey}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetQrzLogbookKey}
                      title={t('settings.confirmations.qrz.apiKey.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.qrz.apiKey.hint" tags={{ b: <strong /> }} />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.qrz.upload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.qrzLogbookUpload}
                      className={`toggle${form.qrzLogbookUpload ? ' on' : ''}`}
                      onClick={() => updateBool('qrzLogbookUpload', !form.qrzLogbookUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.confirmations.qrz.upload.hint')}</span>
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.qrz.autoSync.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.qrzAutoSync}
                      className={`toggle${form.qrzAutoSync ? ' on' : ''}`}
                      onClick={onQrzAutoSync}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.confirmations.qrz.autoSync.hint" />
                  {form.qrzLastSyncUnix > 0 && (
                    <span className="settings-hint">
                      {/* Local wall-clock time, formatted by the panel — see the LoTW stamp. */}
                      {t('settings.confirmations.qrz.autoSync.lastPull', {
                        when: displayLocalDateTime(new Date(form.qrzLastSyncUnix * 1000)),
                      })}
                    </span>
                  )}
                </SettingsField>

                <SettingsField as="div">
                  <span className="settings-label">
                    {t('settings.confirmations.qrz.sync.label')}
                  </span>
                  <div className="settings-input-row">
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSyncQrz}
                      disabled={qrzSyncing}
                      title={t('settings.confirmations.qrz.sync.title')}
                    >
                      {qrzSyncing
                        ? t('settings.confirmations.qrz.sync.busy')
                        : t('settings.confirmations.qrz.sync.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.qrz.sync.hint" tags={{ b: <strong /> }} />
                </SettingsField>
              </div>
            </ServiceLine>
</div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title service-name">ClubLog</span>
<ServiceLine name="ClubLog" target="confirmations--clublog" state={accountState(creds, 'clublog')}>
              <div className="settings-grid">
                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.clublog.email.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.clublogEmail}
                    placeholder={t('settings.confirmations.clublog.email.placeholder')}
                    onChange={(e) => update('clublogEmail', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Help k="settings.confirmations.clublog.email.hint" />
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.clublog.callsign.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.clublogCallsign}
                    placeholder={t('settings.confirmations.clublog.callsign.placeholder')}
                    onChange={(e) => update('clublogCallsign', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Help k="settings.confirmations.clublog.callsign.hint" />
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.clublog.password.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={clublogPw}
                      placeholder={t('settings.confirmations.clublog.password.placeholder')}
                      onChange={(e) => setClublogPw(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveClublogPassword}
                      disabled={!clublogPw}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetClublogPassword}
                      title={t('settings.confirmations.clublog.password.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.clublog.password.hint" stays tags={{ b: <strong /> }} />
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.clublog.apiKey.label')}
                  </span>
                  {/* From afar the station sends no key, only whether it has one saved; and at the
                      station a stream may neither change it nor reveal it. */}
                  <div className="settings-input-row">
                    <input disabled={locked('clublogApiKey') || form.secretsSavedAtStation !== undefined || watched}
                      data-setting="clublogApiKey"
                      className="settings-input"
                      type={clublogKeyShown ? 'text' : 'password'}
                      value={watched ? '' : form.clublogApiKey}
                      placeholder={watched
                        ? t('settings.confirmations.clublog.apiKey.watched')
                        : form.secretsSavedAtStation === undefined
                        ? t('settings.confirmations.clublog.apiKey.placeholder')
                        : form.secretsSavedAtStation.clublogApiKey
                          ? t('settings.confirmations.clublog.apiKey.savedAtStation')
                          : t('settings.confirmations.clublog.apiKey.notSavedAtStation')}
                      onChange={(e) => {
                        // Read before anything else, while the stream's dispatch is still running.
                        if (isStreamInput()) {
                          pushToast(t('remote.lan.atShackOnly'), 'error')
                          return
                        }
                        update('clublogApiKey', e.target.value)
                      }}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {(form.secretsSavedAtStation === undefined || watched) && (
                      <button
                        type="button"
                        className="settings-refresh"
                        aria-pressed={clublogKeyShown}
                        disabled={watched}
                        title={watched ? t('settings.confirmations.clublog.apiKey.watched') : undefined}
                        onClick={() => {
                          if (isStreamInput()) {
                            pushToast(t('remote.lan.atShackOnly'), 'error')
                            return
                          }
                          setClublogKeyShown((shown) => !shown)
                        }}
                      >
                        {clublogKeyShown
                          ? t('settings.confirmations.clublog.apiKey.hide')
                          : t('settings.confirmations.clublog.apiKey.reveal')}
                      </button>
                    )}
                  </div>
                  {setAtStation('clublogApiKey')}
                  <Help k="settings.confirmations.clublog.apiKey.hint" tags={{ b: <strong /> }} />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.clublog.upload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.clublogUpload}
                      className={`toggle${form.clublogUpload ? ' on' : ''}`}
                      onClick={() => updateBool('clublogUpload', !form.clublogUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.confirmations.clublog.upload.hint')}</span>
                </SettingsField>
              </div>
            </ServiceLine>
</div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title service-name">HRDLog</span>
<ServiceLine name="HRDLog" target="confirmations--hrdlog" state={accountState(creds, 'hrdlog')}>
              <div className="settings-grid">
                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.hrdlog.code.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={hrdlogCode}
                      placeholder={t('settings.confirmations.hrdlog.code.placeholder')}
                      onChange={(e) => setHrdlogCodeField(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveHrdlogCode}
                      disabled={!hrdlogCode}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetHrdlogCode}
                      title={t('settings.confirmations.hrdlog.code.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.hrdlog.code.hint" stays />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.hrdlog.upload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.hrdlogUpload}
                      className={`toggle${form.hrdlogUpload ? ' on' : ''}`}
                      onClick={() => updateBool('hrdlogUpload', !form.hrdlogUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">
                    <T k="settings.confirmations.hrdlog.upload.hint" tags={{ b: <strong /> }} />
                  </span>
                </SettingsField>
              </div>
            </ServiceLine>
</div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title service-name">World Radio League</span>
<ServiceLine name="World Radio League" target="confirmations--world-radio-league" state={accountState(creds, 'wrl')}>
              <div className="settings-grid">
                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.wrl.key.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={wrlKey}
                      placeholder={t('settings.confirmations.wrl.key.placeholder')}
                      onChange={(e) => setWrlKeyField(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveWrlKey}
                      disabled={!wrlKey}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetWrlKey}
                      title={t('settings.confirmations.wrl.key.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.wrl.key.hint" stays />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.wrl.upload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!!form.wrlUpload}
                      className={`toggle${form.wrlUpload ? ' on' : ''}`}
                      onClick={() => updateBool('wrlUpload', !form.wrlUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.confirmations.wrl.upload.hint')}</span>
                </SettingsField>

                <SettingsField as="div">
                  <span className="settings-label">
                    {t('settings.confirmations.wrl.export.label')}
                  </span>
                  <button type="button" className="settings-refresh" onClick={onExportForWrl}>
                    {t('settings.confirmations.wrl.export.action')}
                  </button>
                  <Help k="settings.confirmations.wrl.export.hint" />
                </SettingsField>
              </div>
            </ServiceLine>
</div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title service-name">RepeaterBook</span>
<ServiceLine name="RepeaterBook" target="confirmations--repeaterbook" state={accountState(creds, 'repeaterbook')}>
              <div className="settings-grid">
                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.repeaterbook.token.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={rbToken}
                      placeholder={CONFIRMATION_EXAMPLES.rbToken}
                      onChange={(e) => setRbTokenField(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveRbToken}
                      disabled={!rbToken}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetRbToken}
                      title={t('settings.confirmations.repeaterbook.token.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.repeaterbook.token.hint" stays>
                    <T
                      k="settings.confirmations.repeaterbook.token.hint"
                      tags={{ b: <strong /> }}
                    />
                  </Help>
                </SettingsField>
              </div>
            </ServiceLine>
</div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title service-name">Cloudlog / Wavelog</span>
<ServiceLine name="Cloudlog / Wavelog" target="confirmations--cloudlog-wavelog" state={cloudlogState(creds, form.cloudlogUrl)}>
              <p className="settings-note">
                <T k="settings.confirmations.cloudlog.note" tags={{ b: <strong /> }} />
              </p>
              <div className="settings-grid">
                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.cloudlog.url.label')}
                  </span>
                  <input disabled={locked('cloudlogUrl')} data-setting="cloudlogUrl"
                    className="settings-input"
                    type="text"
                    value={form.cloudlogUrl ?? ''}
                    onChange={(e) => update('cloudlogUrl', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {setAtStation('cloudlogUrl')}
                  <Help k="settings.confirmations.cloudlog.url.hint" />
                  {/* #378: plain http:// is accepted for an address on the operator's own network
                      only, and the API key then travels unencrypted, so say so as it is typed. */}
                  {plainHttp(form.cloudlogUrl) && (
                    <span className="settings-note" role="note">
                      {t('settings.confirmations.cloudlog.url.plainHttp', {
                        ranges: CONFIRMATION_EXAMPLES.lanRanges,
                      })}
                    </span>
                  )}
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.cloudlog.stationId.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    inputMode="numeric"
                    value={form.cloudlogStationId ?? ''}
                    onChange={(e) => update('cloudlogStationId', e.target.value)}
                    autoComplete="off"
                  />
                  <Help k="settings.confirmations.cloudlog.stationId.hint" />
                  {/* #226: Wavelog wants the location NUMBER. A callsign here is answered with
                      HTTP 401 on every contact, and the upload refuses to send it. */}
                  {(form.cloudlogStationId ?? '').trim() !== '' &&
                    !/^\d+$/.test((form.cloudlogStationId ?? '').trim()) && (
                      <span className="settings-note" role="note">
                        {t('settings.confirmations.cloudlog.stationId.notNumber')}
                      </span>
                    )}
                  {/* Wavelog files every QSO under the location's callsign and grid, and refuses
                      one whose STATION_CALLSIGN is not the location's — which Nexus stamps on every
                      contact. So a location that is not the operator is said where it is chosen. */}
                  {cloudlogChosen && cloudlogMismatch?.callsign && (
                    <span className="settings-note" role="note">
                      {t('settings.confirmations.cloudlog.stations.callMismatch', {
                        location: cloudlogChosen.callsign.trim(),
                        call: form.mycall.trim().toUpperCase(),
                      })}
                    </span>
                  )}
                  {cloudlogChosen && cloudlogMismatch?.grid && (
                    <span className="settings-note" role="note">
                      {t('settings.confirmations.cloudlog.stations.gridMismatch', {
                        location: cloudlogChosen.gridsquare.trim(),
                        grid: form.mygrid.trim().toUpperCase(),
                      })}
                    </span>
                  )}
                  {/* #226: ask the instance rather than making the operator go and look. The
                      request carries the API key, so it fires on this press and nowhere else. */}
                  <div className="settings-input-row">
                    <button disabled={cloudlogStationsBusy}
                      type="button"
                      className="settings-refresh"
                      onClick={() => void findCloudlogStations()}
                      title={t('settings.confirmations.cloudlog.stations.title')}
                    >
                      {cloudlogStationsBusy
                        ? t('settings.confirmations.cloudlog.stations.busy')
                        : t('settings.confirmations.cloudlog.stations.find')}
                    </button>
                  </div>
                  {cloudlogStationsError && (
                    <span className="settings-error" role="alert">{cloudlogStationsError}</span>
                  )}
                  {cloudlogStations !== null && cloudlogStations.length === 0 && (
                    <span className="settings-note">
                      {t('settings.confirmations.cloudlog.stations.none')}
                    </span>
                  )}
                  {cloudlogStations !== null && cloudlogStations.length > 0 && (
                    <div className="settings-note cloudlog-stations">
                      {cloudlogStations.map((st) => (
                        <button
                          key={st.stationId}
                          type="button"
                          className="log-filter-chip"
                          onClick={() => {
                            update('cloudlogStationId', st.stationId)
                            setCloudlogPicked(st)
                            setCloudlogStations(null)
                          }}
                        >
                          {`${st.stationId} · ${st.profileName} · ${st.callsign}${
                            st.gridsquare ? ` (${st.gridsquare})` : ''
                          }${st.active ? ' ✓' : ''}`}
                        </button>
                      ))}
                    </div>
                  )}
                </SettingsField>

                <SettingsField>
                  <span className="settings-label">
                    {t('settings.confirmations.cloudlog.apiKey.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={cloudlogKey}
                      placeholder={t('settings.confirmations.cloudlog.apiKey.placeholder')}
                      onChange={(e) => setCloudlogKeyField(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveCloudlogKey}
                      disabled={!cloudlogKey}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetCloudlogKey}
                      title={t('settings.confirmations.cloudlog.apiKey.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <Help k="settings.confirmations.cloudlog.apiKey.hint" stays />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.cloudlog.upload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.cloudlogUpload ?? false}
                      className={`toggle${form.cloudlogUpload ? ' on' : ''}`}
                      onClick={() => updateBool('cloudlogUpload', !form.cloudlogUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.confirmations.cloudlog.upload.hint')}</span>
                </SettingsField>
              </div>
            </ServiceLine>
</div>
          </SettingsSection>
          </>
    </>
  )
}
