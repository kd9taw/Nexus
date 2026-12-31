// @vitest-environment jsdom
//
// A window on its profile's own logbook (#738) says so everywhere, and no other window says anything; what
// belongs to the station's log is not offered there and says why. The words are checked on the screens'
// own components, with the one command they read answered both ways.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AppSnapshot, OwnLogbook } from '../types'

const api = vi.hoisted(() => ({
  getOwnLogbook: vi.fn(),
  setOwnLogbook: vi.fn(),
  sharedLogOverview: vi.fn(),
  getLogCopy: vi.fn(),
  getRemoteStationStatus: vi.fn(),
}))
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<object>()), ...api }))

// The bar's fold level, as a test sets it, never past the last one the bar asks for (as the real hook is).
const fit = vi.hoisted(() => ({ level: 0 }))
vi.mock('../shell/useBarFit', async (original) => ({
  ...(await original<object>()),
  useBarFit: (_bar: unknown, _words: string, max = 6) => Math.min(fit.level, max),
}))

import { ChromeBars } from '../shell/chrome.testkit'
import { LogEntry } from '../components/LogEntry'
import { SharedLogSettings } from '../components/SharedLogSettings'
import { LogCopySettings } from '../components/SettingsLogCopy'
import { SettingsOwnLogbook } from '../components/SettingsOwnLogbook'
import { SettingsRemoteTab } from '../components/SettingsRemoteTab'
import { forgetOwnLogbook, sayWhatWaitsElsewhere } from './ownLogbook'
import { EN as CATALOGUE } from '../i18n/en'

const EN = CATALOGUE as unknown as Record<string, string>
const words = (key: string, name = 'EVENT-2026') => EN[key].replace('{{name}}', name)
const NAME = 'EVENT-2026'
const own = (over: Partial<OwnLogbook> = {}): OwnLogbook => ({
  profile: NAME, open: true, next: true, folder: '/own/logbook', stationFolder: '/station', waiting: null, stationPort: 2239, unloggedPort: null, ...over,
})

beforeEach(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  forgetOwnLogbook()
  fit.level = 0
  api.getOwnLogbook.mockResolvedValue(own())
  api.sharedLogOverview.mockResolvedValue({ role: 'own' })
  api.getLogCopy.mockResolvedValue({ on: false })
  api.getRemoteStationStatus.mockResolvedValue({ phase: 'unpaired', devices: [], error: null })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const radio = { dialMhz: 14.074, band: '20m', sideband: 'USB', rigMode: 'USB', rigConfirmed: true, nextSlotMs: 0, txEven: true, txCycleAuto: true, txEnabled: false, txAllowed: true, transmitting: false, tuning: false, qsoRecording: false, catOk: true, dtSec: 0, clockOffsetMs: 0 }
function bars() {
  const noop = () => {}
  return render(<ChromeBars mycall="K2DEF" mygrid="FN31" radio={radio as never} link={{ tier: 'FT8' } as never} bandPlan={[]}
    onSetFrequency={noop} onSetTxEnabled={noop} onSetTune={noop} onHaltTx={noop} onSetTxEven={noop} onSetTxCycleAuto={noop}
    onSetHoldTxFreq={noop} tier="FT8" onTierChange={noop} onOpenGuide={noop} />)
}
const asked = () => waitFor(() => expect(api.getOwnLogbook).toHaveBeenCalled())

describe('the LOG tag in the top bar', () => {
  it('names the profile right after the call, with the whole name for a pointer and a screen reader', async () => {
    const long = 'SPECIAL-EVENT-STATION-2026'
    api.getOwnLogbook.mockResolvedValue(own({ profile: long }))
    const { container } = bars()
    const tag = await screen.findByRole('note', { name: words('frame.ownLogbook.title', long) })
    expect(tag.textContent).toBe('LOGSPECIAL-EVENT-ST…')
    expect(tag.title).toContain(long)
    expect(container.querySelector('.mycall')?.nextElementSibling).toBe(tag)
    // The bar's fit counts its floor, never its name.
    expect(tag.hasAttribute('data-fit-floor')).toBe(true)
  })
  it.each([
    ['the main window and the radio windows', null],
    ['a named profile on the station’s logbook', own({ open: false, next: false })],
    ['one that changes only at its next start', own({ open: false, next: true })],
  ])('is not in %s', async (_, answer) => {
    api.getOwnLogbook.mockResolvedValue(answer)
    const { container } = bars()
    await asked()
    await Promise.resolve()
    expect(container.querySelector('.shell-logtag')).toBeNull()
  })
  it('is asked for again after no answer', async () => {
    api.getOwnLogbook.mockRejectedValueOnce('busy')
    const first = bars()
    await asked()
    await Promise.resolve()
    first.unmount()
    bars()
    expect(await screen.findByRole('note')).toBeTruthy()
  })
})

describe('what belongs to the station’s log', () => {
  it('is not offered on an own logbook, and says why', async () => {
    render(<><SharedLogSettings /><SettingsRemoteTab {...({ fold: () => ({}), form: {}, updateBool: () => {}, setAtStation: () => {} } as unknown as Parameters<typeof SettingsRemoteTab>[0])} /></>)
    expect(await screen.findByText(EN['settings.sharedLog.ownLogbook'])).toBeTruthy()
    expect(await screen.findByText(EN['settings.remote.ownLogbook'])).toBeTruthy()
    expect(screen.queryByRole('button', { name: EN['settings.sharedLog.share'] })).toBeNull()
    expect(document.querySelector('.remote-native')).toBeNull()
  })
  it('is offered as before in every other window', async () => {
    api.getOwnLogbook.mockResolvedValue(null)
    render(<SharedLogSettings />)
    expect(await screen.findByRole('button', { name: EN['settings.sharedLog.share'] })).toBeTruthy()
    expect(screen.queryByText(EN['settings.sharedLog.ownLogbook'])).toBeNull()
  })
  it('the log’s copy names the logbook it copies', async () => {
    render(<LogCopySettings />)
    expect(await screen.findByText(words('settings.logCopy.ownLogbook'))).toBeTruthy()
  })
})

describe('the choice in Settings', () => {
  const radioOf = (key: string) => screen.getByRole('radio', { name: EN[key] }) as HTMLInputElement
  it('is not there in the station’s own windows', async () => {
    api.getOwnLogbook.mockResolvedValue(null)
    const { container } = render(<SettingsOwnLogbook />)
    await asked()
    await Promise.resolve()
    expect(container.innerHTML).toBe('')
  })
  it('is made by one press, says it waits for the next start, and which logbook is used until then', async () => {
    api.getOwnLogbook.mockResolvedValue(own({ open: false, next: false }))
    api.setOwnLogbook.mockResolvedValue(own({ open: false, next: true }))
    render(<SettingsOwnLogbook />)
    await screen.findByText(words('settings.ownLogbook.label'))
    expect(radioOf('settings.ownLogbook.station').checked).toBe(true)
    expect(screen.getByText('/station')).toBeTruthy()
    expect(screen.getByText(EN['settings.ownLogbook.uploads'])).toBeTruthy()
    fireEvent.click(radioOf('settings.ownLogbook.own'))
    expect(await screen.findByText(EN['settings.ownLogbook.pending.own'])).toBeTruthy()
    expect(api.setOwnLogbook.mock.calls).toEqual([[true]])
    expect(radioOf('settings.ownLogbook.own').checked).toBe(true)
    expect(screen.getByText('/own/logbook')).toBeTruthy()
  })
  it('says where other programs’ contacts go, and what to do to take them here', async () => {
    const { unmount } = render(<SettingsOwnLogbook />)
    expect(await screen.findByText(EN['settings.ownLogbook.programs'].replace('{{port}}', '2239'))).toBeTruthy()
    unmount()
    api.getOwnLogbook.mockResolvedValue(own({ stationPort: null }))
    render(<SettingsOwnLogbook />)
    expect(await screen.findByText(EN['settings.ownLogbook.programs.off'])).toBeTruthy()
  })
  it.each([[true, 'station'], [false, 'own']])('says where a contact of the other logbook waits, here and once at the start (own open: %s)', async (isOpen, which) => {
    const file = '/there/pending_qso.json'
    api.getOwnLogbook.mockResolvedValue(own({ open: isOpen, next: isOpen, waiting: file }))
    render(<SettingsOwnLogbook />)
    const said = EN[`settings.ownLogbook.waiting.${which}`].replace('{{file}}', file)
    expect(await screen.findByText(said)).toBeTruthy()
    const say = vi.fn()
    await sayWhatWaitsElsewhere(say)
    expect(say.mock.calls).toEqual([[said]])
    say.mockClear()
    api.getOwnLogbook.mockResolvedValue(own())
    await sayWhatWaitsElsewhere(say)
    expect(say).not.toHaveBeenCalled()
  })
  it('says why it is refused, and stays as it was', async () => {
    api.setOwnLogbook.mockRejectedValue('A contact is waiting to be logged.')
    render(<SettingsOwnLogbook />)
    await screen.findByText(words('settings.ownLogbook.label'))
    fireEvent.click(radioOf('settings.ownLogbook.station'))
    expect((await screen.findByRole('alert')).textContent).toContain('A contact is waiting to be logged.')
    expect(radioOf('settings.ownLogbook.own').checked).toBe(true)
  })
})

describe('the words beside the Log button', () => {
  it.each([
    ['20m', 14.05, 'Logs to the logbook of EVENT-2026 as CW · 20m · 14.050 MHz', 'Logs to the shared logbook as CW · 20m · 14.050 MHz'],
    ['', 10489.55, 'Logs to the logbook of EVENT-2026 as CW · 10489.550 MHz', 'Logs to the shared logbook as CW · 10489.550 MHz'],
  ])('name the logbook the contact goes to (band %j)', async (band, dialMhz, here, station) => {
    const snap = { radio: { band, dialMhz }, hunt: null, mygrid: 'EN52' } as unknown as AppSnapshot
    const form = <LogEntry snap={snap} mode="CW" defaultRst="599" exchange="terrestrial" titled={false} />
    const { unmount } = render(form)
    await waitFor(() => expect(document.body.textContent).toContain(here))
    unmount()
    forgetOwnLogbook()
    api.getOwnLogbook.mockResolvedValue(null)
    render(form)
    await waitFor(() => expect(document.body.textContent).toContain(station))
  })
})

describe('the tag in a bar with no room left', () => {
  const cell = () => document.querySelector('.mycall')!
  it('stands on the grid’s line under the call, where it takes no width; one level sooner it does not', async () => {
    fit.level = 6
    const { unmount } = render(<ChromeBars />)
    await waitFor(() => expect(document.querySelector('.shell-bar > .shell-logtag')).toBeTruthy())
    expect(cell().querySelector('.mygrid')).toBeTruthy()
    unmount()
    fit.level = 7
    render(<ChromeBars />)
    await waitFor(() => expect(cell().querySelector('.shell-logline')?.textContent).toBe('LOG'))
    expect(cell().querySelector('[role="note"]')?.getAttribute('title')).toBe(words('frame.ownLogbook.title'))
    expect(cell().querySelector('.mygrid:not(.shell-logline)')).toBeNull()
    expect(document.querySelector('.shell-bar > .shell-logtag')).toBeNull()
  })
  it('is no level of the station’s own window: its grid stays', async () => {
    fit.level = 7
    api.getOwnLogbook.mockResolvedValue(null)
    render(<ChromeBars />)
    await waitFor(() => expect(cell().querySelector('.mygrid')).toBeTruthy())
    expect(document.querySelector('.shell-logline, .shell-logtag')).toBeNull()
  })
})
