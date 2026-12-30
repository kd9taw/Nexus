// @vitest-environment jsdom
//
// The help behind the "?" on the Settings pages, the switch that keeps it open, and the one-line services.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react'
import { pageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'
import { HELP_ALWAYS_KEY, setHelpAlways } from '../settings/helpAlways'

// The house budget for a panel test under a loaded suite.
vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  return { spies, get: (name: string) => (spies[name] ??= vi.fn(() => Promise.resolve(null))) }
})
// Every export of `../api`, from the real module, so a new verb can never be missing here.
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return Object.fromEntries(Object.keys(actual).map((n) => [n, typeof actual[n] === 'function' ? api.get(n) : actual[n]]))
})
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()) }))

const features = { enabled: () => true, setEnabled: vi.fn(), all: () => [], profile: 'full', setProfile: vi.fn() } as unknown as FeaturesApi

function draw(target: string) {
  return render(
    <SettingsPanel
      target={target}
      activeRadioId={0}
      scale={1 as never}
      scaleMode={'auto' as never}
      scaleCap={1 as never}
      onScaleModeChange={() => {}}
      onScaleCapChange={() => {}}
      density={'comfortable' as never}
      onDensityChange={() => {}}
      onResetLayout={() => {}}
      features={features}
    />,
  )
}

beforeEach(() => {
  localStorage.clear()
  setHelpAlways(false)
  Element.prototype.scrollIntoView = vi.fn()
  api.get('getSettings').mockImplementation(() => Promise.resolve(structuredClone(defaultSettings)))
  for (const list of ['getRigModels', 'getAllRigModels', 'getSerialPortsDetailed', 'getBandPlan', 'getCredentialsStatus', 'getConnectionLog', 'detectRigs'])
    api.get(list).mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
})
afterEach(cleanup)

/** On the page: neither it nor anything around it is `hidden` (jsdom draws nothing, so this is all it can tell). */
const shown = (el: Element) => el.closest('[hidden]') === null

const PITCH = /soundcard keyer tone and the CW scope zero-beat marker/

describe('the help behind the "?"', () => {
  it('is shut, opens on its button and says so', async () => {
    draw('cw')
    const help = await screen.findByText(PITCH)
    expect(shown(help)).toBe(false)
    const field = help.closest<HTMLElement>('.settings-field')!
    const ask = within(field).getByRole('button', { name: /^Help: / })
    expect(ask.getAttribute('aria-expanded')).toBe('false')
    expect(ask.getAttribute('aria-controls')).toBe(help.id)
    // Beside the label, never in it: the control keeps the setting's own name, and the label its control.
    expect(ask.closest('label')).toBeNull()
    fireEvent.click(ask)
    expect(shown(help)).toBe(true)
    expect(ask.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(ask)
    expect(shown(help)).toBe(false)
  })

  it('leaves a warning on the page', async () => {
    draw('transmit-limits')
    const cap = await screen.findByText(/protects your finals/)
    expect(shown(cap)).toBe(true)
    expect(shown(screen.getByText(/never leave a key-down unattended/))).toBe(true)
  })

  it('is all open with "Always show help", remembered, from any page', async () => {
    draw('cw')
    await screen.findByText(PITCH)
    fireEvent.click(screen.getByRole('switch', { name: 'Always show help' }))
    expect(shown(screen.getByText(PITCH))).toBe(true)
    expect(document.querySelector('.settings-help-btn')).toBeNull()
    expect(localStorage.getItem(HELP_ALWAYS_KEY)).toBe('on')
    fireEvent.click(pageRow('SSTV'))
    expect(screen.getByRole('switch', { name: 'Always show help' }).getAttribute('aria-checked')).toBe('true')
    expect(document.querySelector('.settings-scroll [data-help-name][hidden]')).toBeNull()
  })

  it('is found by a search for its words, and shown', async () => {
    draw('cw')
    await screen.findByText(PITCH)
    fireEvent.change(screen.getByRole('combobox', { name: 'Find a setting' }), { target: { value: 'mast rests' } })
    fireEvent.pointerDown(document.querySelector('[data-help-hit]')!)
    await waitFor(() => expect(shown(screen.getByText(/wherever your mast rests/))).toBe(true))
    expect(screen.getByRole('tab', { name: 'Antenna and rotator' }).getAttribute('aria-selected')).toBe('true')
  })
})

describe('the one-line services', () => {
  const line = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}: `) })

  it('say their state, and open to their settings', async () => {
    draw('cw')
    fireEvent.click(await screen.findByRole('tab', { name: 'Uploads and lookups' }))
    await screen.findByText('LoTW')
    const lotw = line('LoTW')
    expect(lotw.getAttribute('aria-expanded')).toBe('false')
    const body = document.getElementById(lotw.getAttribute('aria-controls')!)!
    expect(shown(body)).toBe(false)
    fireEvent.click(lotw)
    expect(shown(body)).toBe(true)
    // The others stay shut.
    expect(line('eQSL').getAttribute('aria-expanded')).toBe('false')
  })

  it('open for a link or a search that names them', async () => {
    draw('Services ▸ Confirmations ▸ ClubLog')
    await waitFor(() => expect(line('ClubLog').getAttribute('aria-expanded')).toBe('true'))
    expect(line('LoTW').getAttribute('aria-expanded')).toBe('false')
  })

  it('all open for a link or a search that lands on their whole section: what it was for is on the page', async () => {
    draw('confirmations')
    await waitFor(() => expect(line('LoTW').getAttribute('aria-expanded')).toBe('true'))
    expect(line('Cloudlog / Wavelog').getAttribute('aria-expanded')).toBe('true')
    cleanup()
    draw('cw')
    await screen.findByText(PITCH)
    fireEvent.change(screen.getByRole('combobox', { name: 'Find a setting' }), { target: { value: 'gridtracker' } })
    fireEvent.pointerDown(screen.getAllByRole('button', { name: /^WSJT-X and programs/ })[0])
    await waitFor(() => expect(line('WSJT-X').getAttribute('aria-expanded')).toBe('true'))
    expect(line('N3FJP Integration \\(club master log\\)').getAttribute('aria-expanded')).toBe('false')
  })

  it('open for a help text found inside one', async () => {
    draw('cw')
    await screen.findByText(PITCH)
    fireEvent.change(screen.getByRole('combobox', { name: 'Find a setting' }), { target: { value: 'more than one QTH profile' } })
    fireEvent.pointerDown(document.querySelector('[data-help-hit]')!)
    await waitFor(() => expect(shown(screen.getByText(/more than one QTH profile/))).toBe(true))
    expect(line('eQSL').getAttribute('aria-expanded')).toBe('true')
  })

  it('open for a help text found inside one that shares its card', async () => {
    draw('cw')
    await screen.findByText(PITCH)
    fireEvent.change(screen.getByRole('combobox', { name: 'Find a setting' }), { target: { value: 'for JTAlert' } })
    fireEvent.pointerDown(document.querySelector('[data-help-hit]')!)
    await waitFor(() => expect(shown(screen.getByText(/^for JTAlert/))).toBe(true))
    expect(line('WSJT-X').getAttribute('aria-expanded')).toBe('true')
    expect(line('N3FJP Integration \\(club master log\\)').getAttribute('aria-expanded')).toBe('false')
  })

  it('open for a box a Save finds out of range', async () => {
    draw('n3fjp')
    await waitFor(() => expect(line('N3FJP Integration \\(club master log\\)').getAttribute('aria-expanded')).toBe('true'))
    fireEvent.click(line('N3FJP Integration \\(club master log\\)'))
    const body = document.getElementById(line('N3FJP Integration \\(club master log\\)').getAttribute('aria-controls')!)!
    expect(shown(body)).toBe(false)
    fireEvent.invalid(body.querySelector('input[type=number]')!)
    expect(shown(body)).toBe(true)
  })
})

/** The station's settings with `over` on top, for the one radio too. */
function station(over: object) {
  const s = structuredClone(defaultSettings) as Record<string, unknown> & { radios?: Record<string, unknown>[] }
  Object.assign(s, over)
  s.radios?.forEach((r) => Object.assign(r, over))
  api.get('getSettings').mockImplementation(() => Promise.resolve(structuredClone(s)))
}
const helpShut = () => document.querySelector('.settings-scroll [data-help-name][hidden]') !== null

// Each is asked whether it is SHOWN: the text of a shut help is in the page as well.
describe('what is read without a press', () => {
  const NATIVE = { rigModel: 3078, icomNativeCat: true }
  it.each<[string, string, object, RegExp]>([
    // Why a control is off or locked, and how things stand.
    ['native CI-V over the network', 'rig-advanced', { ...NATIVE, rigConn: 'network' }, /^Not available on a network connection/],
    ['native CI-V through OmniRig', 'rig-advanced', { ...NATIVE, rigConn: 'omnirig' }, /^Not available through OmniRig/],
    ['native CI-V over the Icom network', 'rig-advanced', { ...NATIVE, rigConn: 'icomlan' }, /^Always on over the Icom network connection/],
    ['no scope rate yet', 'rig-advanced', { ...NATIVE, rigConn: 'serial' }, /^Measured while the radio's own scope streams/],
    ['OmniRig off Windows', 'rig-control', {}, /It is grayed out here because OmniRig is a Windows program/],
    ['the sizes a window is too small for', 'workspace', {}, /this window allows up to|This window fits up to|This window maxes out/],
    ['the built-in contest steps', 'contest-keys', {}, /^This profile uses the built-in sets/],
    ['the join address of a host', 'field-day-club', { fdHostEnable: true }, /^Hosting — this position joins its own event/],
    ['a scoreboard with no host here', 'field-day-club', { fdHostEnable: false, fdScoreboard: true }, /^When this station is a position, its TV/],
    ['the last QRZ pull', 'confirmations', { qrzLastSyncUnix: 1_700_000_000 }, /^Last pull: /],
    ['N1MM packets, contest only', 'n1mm', { n1mmUpload: false }, /^An address alone sends only/],
    ['N1MM packets, all', 'n1mm', { n1mmUpload: true, n1mmAddr: '127.0.0.1:12060' }, /^Sending for every logged QSO/],
    ['whether Nexus transmits FST4 and FST4W', 'fst4', {}, /Nexus receives and transmits both/],
    // Who else may command the radio.
    ['sharing the radio, on', 'rig-sharing', { catBroker: true }, /Both programs can command the rig/],
    ['sharing the radio, off', 'rig-sharing', { catBroker: false }, /other programs cannot use the radio/],
    ['spots on an SDR program', 'rig-control', { rigConn: 'tci' }, /Clicking one there tunes Nexus/],
    // What is sent, and to whom.
    ['callook', 'callbook', {}, /Only the callsign is sent/],
    ['DXKeeper', 'dxkeeper', {}, /^Pushes each logged QSO into/],
    ['a logger over TCP', 'adif-tcp', {}, /^Sends each contact, as you log it/],
    ['N3FJP', 'n3fjp', {}, /reaches the club's master N3FJP log/],
    ['N3FJP, the band', 'n3fjp', {}, /^Tell N3FJP which band/],
    ['N3FJP, every contact', 'n3fjp', {}, /logged QSO \(not just contest contacts\) to N3FJP/],
    ['N1MM, every contact', 'n1mm', {}, /^Send the contact packet for/],
    ['HRD Logbook', 'hrd-logging', {}, /^push each QSO to HRD Logbook/],
    // Where a password or a key is kept.
    ['the QRZ password', 'callbook', {}, /this is what powers callbook lookups/],
    ['the HamQTH password', 'callbook', {}, /^Stored in the OS keychain, never on disk\.$/],
    ['the LoTW password', 'confirmations', {}, /not your TQSL certificate password/],
    ['the LoTW certificate', 'confirmations', {}, /No certificate or password is stored by Nexus/],
    ['the eQSL password', 'confirmations', {}, /^Stored in the OS keychain, never on disk; not shown again/],
    ['the ClubLog password', 'confirmations', {}, /not your main password\. Stored in the OS keychain/],
    ['the HRDLog code', 'confirmations', {}, /^The upload code from your HRDLog\.net account/],
    ['the World Radio League key', 'confirmations', {}, /stored write-only in the OS keychain/],
    ['the RepeaterBook token', 'confirmations', {}, /under your own account\. Stored in the OS keychain/],
    ['the Cloudlog key', 'confirmations', {}, /a key with read\/write\. Stored in the OS keychain/],
  ])('%s', async (_, target, over, words) => {
    station(over)
    draw(target)
    const said = await waitFor(() => {
      const el = [...document.querySelectorAll('.settings-hint, .settings-note')].find((e) => words.test(e.textContent!.trim()))
      expect(el).toBeDefined()
      return el!
    })
    expect(shown(said)).toBe(true)
    // The page is not simply all open.
    expect(helpShut()).toBe(true)
  })

  it('is short where nothing is off: ordinary help stays behind its "?"', async () => {
    station({ ...NATIVE, rigConn: 'serial' })
    draw('rig-advanced')
    expect(shown(await screen.findByText(/^Nexus drives this Icom's CI-V directly/))).toBe(false)
  })
})

describe('a shut service line with something wrong behind it', () => {
  const cred = (over: object) => ({
    id: 'cloudlog', label: 'Cloudlog', stored: true, uploads: true, enabled: true, paused: false, configured: true,
    lastSuccessUnix: 1_700_000_000, lastFailureUnix: null, lastFailureDetail: null, ...over,
  })
  const cloudlog = async (settings: object, over: object = {}) => {
    station(settings)
    api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve([cred(over)]))
    draw('cw')
    fireEvent.click(await screen.findByRole('tab', { name: 'Uploads and lookups' }))
    const line = await waitFor(() => {
      const b = screen.getByRole('button', { name: /^Cloudlog \/ Wavelog: (?!Not known)/ })
      return b
    })
    expect(line.getAttribute('aria-expanded')).toBe('false')
    return { words: line.querySelector('.service-line-state')!.textContent!, dot: line.querySelector('.conn-dot')!.className, name: line.getAttribute('aria-label')! }
  }

  it('says a failed upload in words', async () => {
    const line = await cloudlog({ cloudlogUrl: 'https://log.example' }, { lastFailureUnix: 1_700_000_100, lastFailureDetail: 'login refused' })
    expect(line.words).toMatch(/^failing .*login refused/)
    expect(line.dot).toContain('bad')
  })

  it('says the key goes unencrypted to a plain http address, and keeps its state', async () => {
    const line = await cloudlog({ cloudlogUrl: ' HTTP://192.168.1.5/log' })
    expect(line.words).toMatch(/^working .*key not encrypted/)
    expect(line.name).toContain('key not encrypted')
    expect(line.dot).toContain('warn')
  })

  it('a failure outranks it', async () => {
    const line = await cloudlog({ cloudlogUrl: 'http://192.168.1.5' }, { lastFailureUnix: 1_700_000_100 })
    expect(line.words).toMatch(/^failing .*key not encrypted/)
    expect(line.dot).toContain('bad')
  })

  it('says nothing of it for https', async () => {
    const line = await cloudlog({ cloudlogUrl: 'https://log.example' })
    expect(line.words).not.toContain('encrypted')
    expect(line.dot).toMatch(/ on$/)
  })
})
