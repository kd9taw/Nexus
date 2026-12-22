// @vitest-environment jsdom
// Settings ▸ Remote access: no press on this card is lost without a word. The card reads the service every five
// seconds, and with a slow service that read waits for up to ten; a press made meanwhile goes out at once, and what
// the read answers afterwards never paints over what the press did.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { RemoteStation } from './RemoteStation'
import { StreamInputDispatcher } from './stream-input'
import type { AccountStatus, RemoteStationAction, RemoteStationStatus } from './types'
import { EN } from '../i18n/en'

vi.setConfig({ testTimeout: 15_000 })
const BROWSER = '10000000-0000-4000-8000-0000000000b1', ASKING = '10000000-0000-4000-8000-0000000000e1'
const HELD = '10000000-0000-4000-8000-0000000000f1', ADDED = '10000000-0000-4000-8000-0000000000c1'
const DEN_LAN = '8a1f0c2e-77d3-8b41-9c0a-5e2b6d4f1a31', PAIRING = '10000000-0000-4000-8000-0000000000d1'
const GUEST = 'k9.guest@example.test'
const key = (c: string) => c.repeat(64)
const until = Date.now() + 30 * 86400000
const account = (over: Partial<AccountStatus> = {}): AccountStatus => ({ signingIn: false, added: [], unconfirmed: {}, removals: [],
  people: [{ mailbox: GUEST, role: 'operate' }], ...over })
const station = (over: Partial<RemoteStationStatus> = {}): RemoteStationStatus => ({
  phase: 'connected', origin: 'https://remote.invalid', stationId: 'station', accountId: 'account', pairingId: null, pairingCode: null,
  expiresAt: null, error: null, account: account(),
  devices: [
    { id: BROWSER, name: 'Chrome', approved: 1, expiresAt: until, untilRemoved: 1, key: key('a'), kind: 'browser' },
    { id: ASKING, name: 'Firefox', approved: 0, expiresAt: until, key: key('d'), kind: 'browser' },
    { id: HELD, name: 'Travel laptop', approved: 1, expiresAt: until, untilRemoved: 1, key: key('e'), kind: 'computer', platform: 'macos' },
  ],
  pinnedDevices: [BROWSER, HELD], heldDevices: [HELD], stationPermissions: [BROWSER],
  lan: { on: true, devices: [{ id: DEN_LAN, name: 'Den PC', key: key('2'), operate: true, log: false }] }, ...over })
const unlinked = (over: Partial<RemoteStationStatus> = {}) => station({ phase: 'unpaired', stationId: null, accountId: null, devices: [], lan: undefined,
  account: account({ people: [] }), ...over })
const pairing = () => unlinked({ phase: 'approval', accountId: 'account', pairingId: PAIRING, pairingCode: '0123456789abcdef' })
const added = { deviceId: ADDED, name: 'DESKTOP-7Q', kind: 'computer' as const, platform: 'windows' as const, key: key('1'), role: 'operate' as const, guest: false }

/** What went to the station and has not been answered, oldest first; every action waits until it is. */
type Sent = { action: RemoteStationAction; answer: (status: RemoteStationStatus) => Promise<void>; refuse: (error: string) => Promise<void> }
let sent: Sent[] = []
const presses = () => sent.map(s => s.action).filter(a => a.type !== 'refresh')
const reads = () => sent.filter(s => s.action.type === 'refresh')
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
async function mount(status: RemoteStationStatus) {
  window.__TAURI_INTERNALS__ = { invoke: ((command: string, input?: unknown): Promise<unknown> => {
    if (command === 'get_remote_station_status') return Promise.resolve(status)
    if (command === 'get_settings') return Promise.resolve({ mycall: 'N0CALL', launchAtLogin: true })
    if (command !== 'remote_station_action') return Promise.reject(new Error('unexpectedCommand'))
    return new Promise<RemoteStationStatus>((resolve, reject) => {
      const settle = (done: () => void) => act(async () => { done(); await vi.advanceTimersByTimeAsync(0) })
      sent.push({ action: (input as { action: RemoteStationAction }).action, answer: next => settle(() => resolve(next)), refuse: error => settle(() => reject(error)) })
    })
  }) as NonNullable<Window['__TAURI_INTERNALS__']>['invoke'] }
  const view = render(<RemoteStation />)
  await tick(0)
  return view
}
/** The card with its own read waiting on a slow service. */
async function reading(status: RemoteStationStatus) {
  const view = await mount(status)
  await tick(5000)
  expect(sent.map(s => s.action)).toEqual([{ type: 'refresh' }])
  return view
}
const button = (name: string, within_: HTMLElement = document.body) => within(within_).getByRole('button', { name }) as HTMLButtonElement
const row = (name: string) => [...document.querySelectorAll('.remote-native-browser-name')].find(n => n.textContent === name)?.closest('li') as HTMLElement | undefined
const inRow = (device: string, name: string) => button(name, row(device)!)

beforeEach(() => { sent = []; vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers(); delete window.__TAURI_INTERNALS__ })

type Press = [name: string, status: () => RemoteStationStatus, control: () => HTMLButtonElement, action: RemoteStationAction]
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const PRESSES: Press[] = [
  ['Remove, a browser', station, () => inRow('Chrome', EN['remote.native.remove']), { type: 'device', deviceId: BROWSER, approve: false }],
  ['Remove, a computer on this network', station, () => inRow('Den PC', EN['remote.native.remove']), { type: 'lanRevoke', deviceId: DEN_LAN }],
  ['Remove, in the notice of a new device', () => station({ account: account({ added: [added] }) }),
    () => button(EN['remote.native.remove'], screen.getByText(/DESKTOP-7Q/).closest('div')!), { type: 'device', deviceId: ADDED, approve: false }],
  ['Got it', () => station({ account: account({ added: [added] }) }), () => button(EN['remote.account.gotIt']), { type: 'dismissAdded', deviceId: ADDED }],
  ['Revoke station controls', station, () => button(EN['remote.controlRevoke']), { type: 'stationPermission', deviceId: BROWSER, allow: false }],
  ['Allow station controls', () => station({ stationPermissions: [] }), () => button(EN['remote.controlAllow']), { type: 'stationPermission', deviceId: BROWSER, allow: true }],
  ['Take operating', station, () => button(EN['remote.lan.takeOperate']), { type: 'lanRole', deviceId: DEN_LAN, role: 'operate', give: false }],
  ['Give logging', station, () => button(EN['remote.lan.giveLog']), { type: 'lanRole', deviceId: DEN_LAN, role: 'log', give: true }],
  ['Take back an invitation', station, () => button(EN['remote.account.uninvite'], screen.getByRole('group', { name: GUEST })), { type: 'uninvite', email: GUEST }],
  ['Revoke station access', station, () => button(EN['remote.revokeStation']), { type: 'forget' }],
  ['Turn off Remote', station, () => button(EN['remote.disable']), { type: 'disable' }],
  ['End remote control', station, () => button(EN['remote.controlTakeOver']), { type: 'takeOverLogging' }],
  ['Turn on Remote', () => station({ phase: 'disabled' }), () => button(EN['remote.enable']), { type: 'enable' }],
  ['Approve a browser', station, () => inRow('Firefox', EN['remote.approve']), { type: 'device', deviceId: ASKING, approve: true, key: key('d'), kind: 'browser' }],
  ['Allow to transmit', station, () => button(EN['remote.account.allowTransmit']), { type: 'allowTransmit', deviceId: HELD }],
  ['Invite', station, () => { type(EN['remote.account.email'], 'n0call@example.test'); return button(EN['remote.account.invite']) }, { type: 'invite', email: 'n0call@example.test', role: 'operate' }],
  ['Sign in', unlinked, () => button(EN['remote.account.signIn']), { type: 'signIn', name: 'N0CALL' }],
  ['Cancel sign-in', () => unlinked({ account: account({ signingIn: true, people: [] }) }), () => button(EN['remote.account.cancelSignIn']), { type: 'cancel' }],
  ['Sign in again', () => station({ account: account({ reproof: true }) }), () => button(EN['remote.account.signInAgain']), { type: 'signInAgain' }],
  ['Cancel signing in again', () => station({ account: account({ signingIn: true }) }), () => button(EN['remote.account.cancelSignIn']), { type: 'cancelSignInAgain' }],
  ['Pair with a code', unlinked, () => button(EN['remote.pairStation']), { type: 'begin', name: 'N0CALL' }],
  ['Approve the pairing', pairing, () => button(EN['remote.approvePairing']), { type: 'approve', accountId: 'account', enrollmentId: PAIRING }],
  ['Cancel the pairing', pairing, () => button(EN['remote.cancelPairing']), { type: 'cancel' }],
]
for (const [name, status, control, action] of PRESSES) {
  it(`${name}, pressed while the card's own read waits, goes out at once, and once`, async () => {
    await reading(status())
    fireEvent.click(control())
    await tick(0)
    expect(presses()).toEqual([action])
    // A double click on it sends no second one while the first is out (Turn off and End remote control always go).
    if (action.type !== 'disable' && action.type !== 'takeOverLogging') {
      const again = screen.queryAllByRole('button').filter(b => !(b as HTMLButtonElement).disabled).map(b => b.textContent)
      expect(again.filter(label => label !== EN['remote.disable'] && label !== EN['remote.controlTakeOver'])).toEqual([])
    }
    // Nothing is sent again when the read ends, before or after the press is answered.
    await sent[0].answer(status())
    await sent[1].answer(status())
    await tick(1000)
    expect(presses()).toEqual([action])
  })
}
it('Refresh devices, pressed while the card\'s own read waits, goes out at once, and once', async () => {
  await reading(station())
  fireEvent.click(button(EN['remote.refreshDevices']))
  await tick(0)
  expect(reads()).toHaveLength(2)
  expect(button(EN['remote.refreshDevices']).disabled).toBe(true)
  await sent[0].answer(station()); await sent[1].answer(station())
  await tick(1000)
  expect(reads()).toHaveLength(2)
})

const without = () => station({ devices: station().devices.filter(d => d.id !== BROWSER), pinnedDevices: [HELD], stationPermissions: [] })
for (const late of ['before', 'after'] as const) {
  it(`the read's answer, ${late} the Remove's, does not paint the removed browser back`, async () => {
    await reading(station())
    fireEvent.click(inRow('Chrome', EN['remote.native.remove']))
    await tick(0)
    const [read, remove] = sent
    if (late === 'before') { await read.answer(station({ error: 'serviceUnavailable' })); await remove.answer(without()) }
    else { await remove.answer(without()); expect(row('Chrome')).toBeUndefined(); await read.answer(station({ error: 'serviceUnavailable' })) }
    expect(row('Chrome')).toBeUndefined()
    expect(row('Travel laptop'), 'control: the list is still shown').toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    // CONTROL: the next read, asked after the Remove, is shown.
    await tick(5000)
    await reads()[1].answer(station({ devices: [], lan: undefined }))
    expect(row('Travel laptop')).toBeUndefined()
  })
  it(`the read failing ${late} the Remove's answer says nothing over it, and a Remove refused says so`, async () => {
    await reading(station())
    fireEvent.click(inRow('Chrome', EN['remote.native.remove']))
    await tick(0)
    const [read, remove] = sent
    if (late === 'before') { await read.refuse('stationRevoked'); expect(screen.queryByRole('alert')).toBeNull(); await remove.refuse('remoteBusy') }
    else { await remove.refuse('remoteBusy'); await read.refuse('stationRevoked') }
    expect(screen.getByRole('alert').textContent).toBe(EN['remote.requestFailed'])
    expect(inRow('Chrome', EN['remote.native.remove']).disabled, 'it can be pressed again').toBe(false)
  })
}

it('a press answered while the read still waits starts no second read behind it: the station holds one waiting request', async () => {
  await reading(station())
  fireEvent.click(button(EN['remote.controlRevoke']))
  await tick(0)
  await sent[1].answer(station({ stationPermissions: [] }))
  await tick(10_000)
  expect(reads()).toHaveLength(1)
  await sent[0].answer(station())
  expect(button(EN['remote.controlAllow'])).toBeTruthy()
  // CONTROL: once it has ended, the card reads again.
  await tick(5000)
  expect(reads()).toHaveLength(2)
})

it('a Remove pressed as Settings closes has gone out, and what comes back later is not missed by anything', async () => {
  const view = await reading(station())
  fireEvent.click(inRow('Chrome', EN['remote.native.remove']))
  view.unmount()
  expect(presses()).toEqual([{ type: 'device', deviceId: BROWSER, approve: false }])
  await sent[0].answer(station()); await sent[1].answer(without())
  await tick(20_000)
  expect(sent).toHaveLength(2)
})

it('while a press is out the other buttons are greyed, Cancel sign-in too, but for the two that always go', async () => {
  await mount(station({ account: account({ signingIn: true, reproof: true, added: [added] }) }))
  fireEvent.click(inRow('Chrome', EN['remote.native.remove']))
  await tick(0)
  const live = screen.getAllByRole('button').filter(b => !(b as HTMLButtonElement).disabled).map(b => b.textContent)
  expect(live).toEqual([EN['remote.disable'], EN['remote.controlTakeOver']])
  // Turn off goes out past the Remove, and the Remove's own refusal is still said.
  fireEvent.click(button(EN['remote.disable']))
  await tick(0)
  expect(presses().map(a => a.type)).toEqual(['device', 'disable'])
  await sent[1].answer(station({ phase: 'disabled' }))
  await sent[0].refuse('removeElsewhere')
  expect(screen.getByRole('alert').textContent).toBe(EN['remote.removeElsewhere'])
  expect(button(EN['remote.enable'])).toBeTruthy()
})

it('through a stream a press while the read waits is still refused and said', async () => {
  await reading(station())
  const stream = new StreamInputDispatcher(window)
  try {
    const target = inRow('Chrome', EN['remote.native.remove'])
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target })
    act(() => {
      for (const action of ['down', 'up'] as const) stream.handle({ type: 'pointer', action, x: 0.5, y: 0.5, button: 0,
        buttons: action === 'down' ? 1 : 0, modifiers: 0, pointerType: 'mouse', clicks: 1 } as Parameters<StreamInputDispatcher['handle']>[0])
    })
    await tick(0)
    expect(presses()).toEqual([])
    expect(screen.getByRole('alert').textContent).toBe(EN['remote.lan.atShackOnly'])
  } finally { stream.dispose(); delete (document as { elementFromPoint?: unknown }).elementFromPoint }
})
