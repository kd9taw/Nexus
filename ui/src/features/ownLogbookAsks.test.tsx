// @vitest-environment jsdom
//
// AN UPLOAD PRESSED BY HAND IN A WINDOW ON ITS PROFILE'S OWN LOGBOOK ASKS FIRST (#738), at every button that sends:
// the question names the logbook, how many contacts and the service; a no sends nothing; a yes goes with the upload by
// the logbook's name, which the station wants (`own_logbook::upload_by_hand`). In every other window the same press
// asks nothing new and sends what it always sent. So does Sync QRZ, the other way: it asks before it copies a QRZ
// logbook in (`own_logbook::sync_by_hand`), and so does the switch that does it on a timer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import type { DiagnosticsReport, LoggedQso, OwnLogbook } from '../types'
import type { LogQuestion } from './logAnswers'
import type { FeaturesApi } from '../useFeatures'

vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  return { spies, get: (name: string) => (spies[name] ??= vi.fn(async () => null)) }
})
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return Object.fromEntries(Object.entries(actual).map(([name, it]) => [name, typeof it === 'function' ? api.get(name) : it]))
})
vi.mock('../toast', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  pushToast: vi.fn(),
  withErrorToast: vi.fn((run: () => Promise<unknown>) => run()),
}))

import { AwardsView } from '../components/AwardsView'
import { Logbook } from '../components/Logbook'
import { openLogGroup } from '../components/Logbook.testkit'
import { chooseRowAction } from '../components/Logbook.rowMenu.testkit'
import { SettingsPanel } from '../components/SettingsPanel'
import defaultSettings from '../components/__fixtures__/defaultSettings.json'
import awards from '../remote-web/__fixtures__/insights.json'
import { ConfirmHost } from '../confirm'
import { forgetOwnLogbook } from './ownLogbook'
import { t } from '../i18n'

const NAME = 'EVENT-2026'
const own: OwnLogbook = { profile: NAME, open: true, next: true, folder: '/own', stationFolder: '/station', waiting: null, stationPort: 2239, unloggedPort: null }

const contact = (n: number) =>
  ({
    id: `id-${n}`, call: `K${n}ABC`, grid: 'EN37', band: '20m', freqMhz: 14.074, mode: 'FT8', rstSent: '-10', rstRcvd: '-12',
    name: null, qth: null, comment: null, notes: null, country: 'United States', whenUnix: 1_700_000_000 + n, timeKnown: true,
    confirmed: false, awardConfirmed: false, qslRcvd: null, qslSent: null, ota: null, upload: undefined,
  }) as unknown as LoggedQso
const LOG = [contact(1), contact(2)]

const action = (id: number, kind: string) => ({ index: id, id: `id-${id}`, award: 'DXCC', status: 'actionable', reasons: [{ code: 'R3', confidence: 'high', explanation: kind, action: { kind } }] })
const report = {
  diagnoses: [action(1, 'uploadToLotw'), action(2, 'uploadToLotw')],
  buckets: [{ kind: 'uploadToLotw', count: 2, qsoIndices: [1, 2], qsoIds: ['id-1', 'id-2'] }], oneAway: [], waitingOnPartner: 0, pendingLag: 0,
}

beforeEach(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 900 })
  Element.prototype.scrollIntoView = vi.fn()
  forgetOwnLogbook()
  const says = (name: string, answer: unknown) => api.get(name).mockImplementation(async () => answer)
  api.get('askLog').mockImplementation(async (q: LogQuestion) => (await import('./logAnswers.testkit')).answerAs(q, LOG))
  for (const list of ['lotwSatNames', 'logOperators', 'logActivations', 'getRigModels', 'getAllRigModels', 'getSerialPortsDetailed', 'getBandPlan', 'getConnectionLog', 'getCredentialsStatus', 'detectRigs', 'qsoHistory', 'eqslSentMarkReview']) says(list, [])
  says('lotwSatBandFixes', ['id-1', 'id-2'])
  says('getAudioDevices', { input: [], output: [] })
  says('getSettings', { ...defaultSettings, mycall: 'K2DEF', mygrid: 'EN52', eqslUsername: 'K2DEF', clublogEmail: 'k2def@example.org' })
  says('getAwards', awards.awards)
  says('getConfirmationDiagnostics', report as unknown as DiagnosticsReport)
  for (const never of ['getDxccChart', 'getWhatToQsl', 'getPotaActivator', 'getCustomAwards']) api.get(never).mockImplementation(() => new Promise(() => {}))
  for (const push of ['qrzPushQso', 'clublogPushQso', 'hrdlogPushQso']) says(push, { result: 'ok' })
  says('wrlPushQso', { result: 'accepted' })
  says('eqslPushQso', { outcome: 'accepted' })
  for (const lotw of ['uploadLotwReport', 'uploadLotwReportByIds', 'lotwFixSatBands']) says(lotw, { dispatched: 1, outcome: 'pending' })
  says('qrzCorrectPreview', { call: 'K1ABC', date: '2023-11-14', confirmation: 'Correct K1ABC at QRZ' })
  says('qrzCorrectApply', { ok: true, message: 'done', canRecover: false })
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  for (const spy of Object.values(api.spies)) spy.mockReset()
})

const show = (what: ReactElement) => render(<><ConfirmHost />{what}</>)
const logbook = async () => {
  show(<Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />)
  await waitFor(() => expect(document.querySelector('.logbook-row:not(.head):not(.placeholder)')).not.toBeNull())
}
const fromRow = (label: Parameters<typeof t>[0]) => async () => {
  await logbook()
  await chooseRowAction('K1ABC', t(label))
}
const fromAwards = (name: string, kind?: string) => async () => {
  if (kind) api.get('getConfirmationDiagnostics').mockImplementation(async () => ({ ...report, diagnoses: [action(1, kind)], buckets: [] }))
  show(<AwardsView showGamification={false} />)
  fireEvent.click((await screen.findAllByRole('button', { name }))[0])
}

/** Every button that sends the log's contacts, and what the question says of it: how to press it, the command it sends
 *  with, how many contacts, the service. */
const BUTTONS: [name: string, press: () => Promise<void>, command: string, count: number, service: string][] = [
  ['Logbook, Upload to LoTW', async () => {
    await logbook()
    fireEvent.click(await screen.findByRole('button', { name: t('logbook.lotw.upload.labelCount', { count: 2 }) }))
  }, 'uploadLotwReport', 2, 'LoTW'],
  ['Logbook, one contact to LoTW', fromRow('logbook.row.menu.lotw'), 'uploadLotwReportByIds', 1, 'LoTW'],
  ['Logbook, one contact to QRZ', fromRow('logbook.row.menu.qrz'), 'qrzPushQso', 1, 'QRZ Logbook'],
  ['Logbook, one contact to Club Log', fromRow('logbook.row.menu.clublog'), 'clublogPushQso', 1, 'Club Log'],
  ['Logbook, one contact to HRDLog', fromRow('logbook.row.menu.hrdlog'), 'hrdlogPushQso', 1, 'HRDLog'],
  ['Logbook, one contact to World Radio League', fromRow('logbook.row.menu.wrl'), 'wrlPushQso', 1, 'World Radio League'],
  ['Awards, one contact to LoTW', fromAwards(t('awards.conf.uploadToLotw')), 'uploadLotwReportByIds', 1, 'LoTW'],
  ['Awards, all of a kind to LoTW', fromAwards(t('awards.conf.bucket.upload', { count: 2 })), 'uploadLotwReportByIds', 2, 'LoTW'],
  ['Awards, QRZ', fromAwards(t('awards.conf.push', { service: 'QRZ' }), 'uploadToQrz'), 'qrzPushQso', 1, 'QRZ'],
  ['Awards, Club Log', fromAwards(t('awards.conf.push', { service: 'ClubLog' }), 'uploadToClublog'), 'clublogPushQso', 1, 'ClubLog'],
  ['Awards, eQSL', fromAwards(t('awards.conf.push', { service: 'eQSL' }), 'uploadToEqsl'), 'eqslPushQso', 1, 'eQSL'],
]
const question = (count: number, service: string) => t('ownLogbook.upload.title', { count, name: NAME, service })
const settled = () => act(async () => { await new Promise((r) => setTimeout(r, 20)) })
const button = (name: string) => screen.getByRole('button', { name })

describe('in a window on its own logbook', () => {
  beforeEach(() => api.get('getOwnLogbook').mockImplementation(async () => own))

  it('the question names the logbook, how many and the service', () => {
    expect(question(2, 'LoTW')).toBe('Upload 2 contacts from the logbook of EVENT-2026 to LoTW?')
  })

  it.each(BUTTONS)('%s: asks, and a no sends nothing', async (_name, press, command, count, service) => {
    await press()
    expect(await screen.findByRole('dialog', { name: question(count, service) })).toBeTruthy()
    expect(api.get(command)).not.toHaveBeenCalled()
    fireEvent.click(button(t('logbook.lotw.noCall.cancel')))
    await settled()
    expect(api.get(command)).not.toHaveBeenCalled()
  })

  it.each(BUTTONS)('%s: a yes sends, with the logbook’s name', async (_name, press, command, count, service) => {
    await press()
    await screen.findByRole('dialog', { name: question(count, service) })
    fireEvent.click(button(t('ownLogbook.upload.send')))
    await waitFor(() => expect(api.get(command)).toHaveBeenCalledTimes(1))
    expect(api.get(command).mock.calls[0].slice(-1)).toEqual([NAME])
  })

  it('the satellite bands: the question it always asked takes the logbook in', async () => {
    await logbook()
    await openLogGroup('Sync')
    const press = async () => {
      fireEvent.click(await screen.findByRole('button', { name: t('logbook.lotw.satFix.label', { count: 2 }) }))
      const dialog = await screen.findByRole('dialog', { name: question(2, 'LoTW') })
      expect(dialog.textContent).toContain(t('logbook.lotw.satFix.confirm.body', { count: 2 }))
    }
    await press()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await settled()
    expect(api.get('lotwFixSatBands')).not.toHaveBeenCalled()
    await press()
    fireEvent.click(button(t('logbook.lotw.satFix.confirm.label')))
    await waitFor(() => expect(api.get('lotwFixSatBands').mock.calls).toEqual([[['id-1', 'id-2'], undefined, NAME]]))
  })

  it('correcting a contact at QRZ: its own question names the logbook', async () => {
    await fromRow('logbook.row.menu.qrzCorrect')()
    await screen.findByText(question(1, 'QRZ Logbook'))
    expect(api.get('qrzCorrectApply')).not.toHaveBeenCalled()
    fireEvent.click(button(t('logbook.qrzCorrect.confirm')))
    await waitFor(() => expect(api.get('qrzCorrectApply').mock.calls[0].slice(1)).toEqual([1, NAME]))
  })

  it('LoTW’s own question about contacts with no call comes after it, and its answer carries the yes too', async () => {
    const noCall = { count: 1, operators: 0, call: 'K2DEF', grid: 'EN52', ids: ['id-1'] }
    api.get('uploadLotwReport').mockImplementationOnce(async () => ({ dispatched: 0, outcome: 'askCall', noCall }))
    await BUTTONS[0][1]()
    await screen.findByRole('dialog', { name: question(2, 'LoTW') })
    fireEvent.click(button(t('ownLogbook.upload.send')))
    fireEvent.click(await screen.findByRole('button', { name: t('logbook.lotw.noCall.leave') }))
    await waitFor(() => expect(api.get('uploadLotwReport').mock.calls).toEqual([[undefined, NAME], [{ ...noCall, send: false }, NAME]]))
  })
})

describe('in every other window', () => {
  it.each(BUTTONS)('%s: asks nothing new and sends as before', async (_name, press, command) => {
    await press()
    await waitFor(() => expect(api.get(command)).toHaveBeenCalledTimes(1))
    expect(api.get(command).mock.calls[0]).not.toContain(NAME)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('the satellite bands ask what they asked before', async () => {
    await logbook()
    await openLogGroup('Sync')
    fireEvent.click(await screen.findByRole('button', { name: t('logbook.lotw.satFix.label', { count: 2 }) }))
    await screen.findByRole('dialog', { name: t('logbook.lotw.satFix.confirm.title') })
    fireEvent.click(button(t('logbook.lotw.satFix.confirm.label')))
    await waitFor(() => expect(api.get('lotwFixSatBands').mock.calls).toEqual([[['id-1', 'id-2']]]))
  })
})

const settings = () => {
  const features = { enabled: () => true, setEnabled: vi.fn(), all: () => [], profile: 'full', setProfile: vi.fn() } as unknown as FeaturesApi
  show(<SettingsPanel target="confirmations" activeRadioId={0} scale={1 as never} scaleMode={'auto' as never} scaleCap={1 as never}
    onScaleModeChange={() => {}} onScaleCapChange={() => {}} density={'comfortable' as never} onDensityChange={() => {}} onResetLayout={() => {}} features={features} />)
}

/** Every button that copies the QRZ logbook into the log. */
describe.each<[string, () => Promise<void>]>([
  ['Logbook, Sync QRZ', async () => {
    await logbook()
    await openLogGroup('Sync')
    fireEvent.click(await screen.findByRole('button', { name: t('logbook.qrzSync.label') }))
  }],
  ['Settings, Sync from QRZ now', async () => {
    settings()
    fireEvent.click(await screen.findByRole('button', { name: t('settings.confirmations.qrz.sync.action') }))
  }],
])('%s', (_name, press) => {
  const asks = () => screen.findByRole('dialog', { name: t('ownLogbook.qrzSync.title', { name: NAME }) })
  beforeEach(() => {
    api.get('syncQrz').mockImplementation(async () => ({ added: 1, newlyConfirmedAny: 0, orphans: [] }))
  })

  it('names both logbooks on an own one, and a no copies nothing', async () => {
    api.get('getOwnLogbook').mockImplementation(async () => own)
    expect(t('ownLogbook.qrzSync.title', { name: NAME })).toBe('Copy the contacts in your QRZ logbook into the logbook of EVENT-2026?')
    await press()
    expect((await asks()).textContent).toContain(t('ownLogbook.qrzSync.body'))
    fireEvent.click(button(t('logbook.lotw.noCall.cancel')))
    await settled()
    expect(api.get('syncQrz')).not.toHaveBeenCalled()
  })
  it('a yes copies, with the logbook’s name', async () => {
    api.get('getOwnLogbook').mockImplementation(async () => own)
    await press()
    await asks()
    expect(api.get('syncQrz')).not.toHaveBeenCalled()
    fireEvent.click(button(t('ownLogbook.qrzSync.copy')))
    await waitFor(() => expect(api.get('syncQrz').mock.calls).toEqual([[NAME]]))
  })
  it('asks nothing in every other window', async () => {
    await press()
    await waitFor(() => expect(api.get('syncQrz').mock.calls).toEqual([[]]))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

// Turned on, the timer copies the same contacts in by itself: the switch asks the same question, once, when it is turned on.
describe('Settings, Pull confirmations automatically', () => {
  /** Also behind the question, which hides the page under it. */
  const theSwitch = () => screen.findByRole('switch', { name: t('settings.confirmations.qrz.autoSync.label'), hidden: true })
  const isOn = async () => (await theSwitch()).getAttribute('aria-checked') === 'true'
  const asks = () => screen.findByRole('dialog', { name: t('ownLogbook.qrzSync.title', { name: NAME }) })
  const saved = () => api.get('setSettings').mock.calls.map(([s]) => (s as { qrzAutoSync: boolean }).qrzAutoSync)
  /** Longer than a change on this page takes to be saved. */
  const saveTime = () => act(async () => { await new Promise((r) => setTimeout(r, 1500)) })
  const press = async (on = false) => {
    const stored = { ...defaultSettings, mycall: 'K2DEF', mygrid: 'EN52', qrzAutoSync: on }
    api.get('getSettings').mockImplementation(async () => stored)
    settings()
    expect(await isOn()).toBe(on)
    fireEvent.click(await theSwitch())
  }

  describe('in a window on its own logbook', () => {
    beforeEach(() => api.get('getOwnLogbook').mockImplementation(async () => own))

    it.each<[string, () => void]>([
      ['Cancel', () => fireEvent.click(button(t('logbook.lotw.noCall.cancel')))],
      ['Escape', () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })],
      ['no answer yet', () => {}],
    ])('%s: asks what Sync QRZ asks, and it stays off', async (name, answer) => {
      await press()
      expect((await asks()).textContent).toContain(t('ownLogbook.qrzSync.body'))
      answer()
      await saveTime()
      expect(await isOn()).toBe(false)
      expect(saved()).not.toContain(true)
      expect(api.get('syncQrz')).not.toHaveBeenCalled()
      expect(screen.queryAllByRole('dialog')).toHaveLength(name === 'no answer yet' ? 1 : 0)
    })
    it('a yes turns it on', async () => {
      await press()
      await asks()
      fireEvent.click(button(t('ownLogbook.qrzSync.copy')))
      await waitFor(() => expect(saved()).toEqual([true]), { timeout: 5000 })
      expect(await isOn()).toBe(true)
    })
    it('already on, it stays on and is turned off without a question', async () => {
      await press(true)
      await waitFor(() => expect(saved()).toEqual([false]), { timeout: 5000 })
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(await isOn()).toBe(false)
    })
  })
  it('asks nothing in every other window', async () => {
    await press()
    await waitFor(() => expect(saved()).toEqual([true]), { timeout: 5000 })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await isOn()).toBe(true)
  })
})

// A login saved for the first time asks about the contacts never sent there; on an own logbook the question says whose
// they are. The station counts them there even when the login is stored already (`backlog_question`).
describe('a login saved in Settings', () => {
  const LOGINS = [
    ['QRZ Logbook', 'settings.confirmations.qrz.apiKey.placeholder', 'setQrzLogbookKey'],
    ['ClubLog', 'settings.confirmations.clublog.password.placeholder', 'setClublogPassword'],
    ['eQSL', 'settings.confirmations.eqsl.password.placeholder', 'setEqslPassword'],
  ] as const
  const save = async (placeholder: (typeof LOGINS)[number][1]) => {
    api.get('uploadBacklog').mockImplementation(async () => 12)
    settings()
    const field = await screen.findByPlaceholderText(t(placeholder))
    fireEvent.change(field, { target: { value: 'FAKE-LOGIN' } })
    fireEvent.click(field.parentElement!.querySelector('button')!)
  }
  it.each(LOGINS)('%s: names the logbook on an own one', async (service, placeholder, setter) => {
    api.get('getOwnLogbook').mockImplementation(async () => own)
    await save(placeholder)
    const dialog = await screen.findByRole('dialog', { name: question(12, service) })
    expect(dialog.textContent).toContain(t('settings.connections.backlog.body', { service }))
    expect(api.get(setter)).not.toHaveBeenCalled()
    fireEvent.click(button(t('settings.connections.backlog.fromNow')))
    await waitFor(() => expect(api.get(setter).mock.calls).toEqual([['FAKE-LOGIN', false]]))
  })
  it.each(LOGINS)('%s: asks as before in every other window', async (service, placeholder) => {
    await save(placeholder)
    await screen.findByRole('dialog', { name: t('settings.connections.backlog.title', { count: 12, service }) })
  })
})
