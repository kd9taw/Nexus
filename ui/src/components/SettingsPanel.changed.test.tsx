// @vitest-environment jsdom
//
// WHAT THE OPERATOR CHANGED, on screen: the dots, the counts, the page and its "Put back". What counts as changed and where
// each setting stands is whatChanged.test.ts's.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react'
import type { FeaturesApi } from '../useFeatures'
import { SettingsPanel } from './SettingsPanel'
import { SETTINGS_TABS } from '../settings/registry'
import { markLines } from './SettingsChanged'
import { pageRow } from './settingsPages.testkit'
import defaults from '../settings/defaults.json'
import { linesOf } from '../settings/whatChanged'
import { predictionGainDbi } from '../settings/antenna'
import { SETTING_PLACES } from '../settings/settingPlaces'

// THE BUDGET (2026-10-09). The slowest case here, "finds Rig & CAT by com port — a phrase absent from…", takes 0.24 s
// and 0.31 s on one core (two runs); a loaded full suite on this box has run cases up to 20 times slower than one
// core, past vitest's 5 s default. 15 s is the house budget; a test that hangs still fails, after 15 s.
vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Mock EVERY export of `../api`, derived from the real module rather than a hand-kept list.
//
// The list was the problem: a verb missing from it made the panel THROW ON MOUNT ("No export is
// defined on the mock"), which presents as a behaviour regression in whichever test happened to
// run -- not as the out-of-date mock it actually is. Reading the real module's export names makes
// that failure impossible by construction.
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const mod: Record<string, unknown> = {}
  for (const name of Object.keys(actual)) {
    mod[name] = typeof actual[name] === 'function' ? api.get(name) : actual[name]
  }
  return mod
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()),
}))

const features: FeaturesApi = {
  enabled: () => true,
  setEnabled: vi.fn(),
  all: () => [],
  profile: 'full',
  setProfile: vi.fn(),
} as unknown as FeaturesApi

function renderPanel(target?: string, onSaved?: () => void) {
  return render(
    <SettingsPanel
      target={target}
      onSaved={onSaved}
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

/** Which tab is selected, by the rail's own aria state. */
const selectedTab = () =>
  screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')?.textContent

let station: Record<string, unknown> = {}
const openOn = async (over: Record<string, unknown>) => {
  station = { ...structuredClone(defaults), mycall: 'KD9TAW', mygrid: 'EN52', ...over }
  renderPanel()
  await screen.findByRole('tab', { name: 'You' })
}

beforeEach(() => {
  localStorage.clear()
  api.get('setSettings').mockImplementation(async (s: Record<string, unknown>) => {
    station = structuredClone(s)
    return {}
  })
  // The list-returning verbs must hand back real shapes: the panel maps over them on first
  // render, so a bare `null` from the default spy crashes FrequencyControl before a single tab
  // exists to assert on.
  api.get('getRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getAllRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getSerialPortsDetailed').mockImplementation(() => Promise.resolve([]))
  api.get('getBandPlan').mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve([]))
  api.get('getConnectionLog').mockImplementation(() => Promise.resolve([]))
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.2.6'))
  api.get('getSettings').mockImplementation(() =>
    Promise.resolve(structuredClone(station)),
  )
  // jsdom has no layout engine, so scrollIntoView is not implemented. Spy on the prototype so
  // the assertion is "the panel ASKED to scroll the right element", which is the behaviour that
  // matters — the browser owns the rest.
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const row = () => document.querySelector<HTMLElement>('.settings-changed-row')!
const page = () => document.querySelector<HTMLElement>('.settings-changed')!
const line = (name: string) => [...page().querySelectorAll('li')].find((l) => l.querySelector('.settings-label')!.textContent === name)!

describe('"What I changed"', () => {
  it('stands at the foot of the list with how many, and opens in the place of the page', async () => {
    await openOn({ popupCorner: 'top-left', cwPitchHz: 650, serialPort: '/dev/ttyUSB0' })
    expect(row().textContent).toBe('What I changed (2)')
    fireEvent.click(row())
    expect(row().getAttribute('aria-current')).toBe('page')
    expect(selectedTab()).toBeUndefined()
    expect(document.querySelector('.settings-cards')).toBeNull()
    expect([...page().querySelectorAll('h4')].map((h) => h.textContent)).toEqual(['CW', 'Spots and alerts'])
    expect(line('Pop-up corner').textContent).toContain('Default: Bottom right · Yours: Top left')
    fireEvent.click(pageRow('CW'))
    expect(page()).toBeNull()
    expect(selectedTab()).toBe('CW')
  })

  it('puts one back at a time, says what it was, and Undo brings it back', async () => {
    await openOn({ popupCorner: 'top-left', cwPitchHz: 650 })
    fireEvent.click(row())
    fireEvent.click(screen.getByRole('button', { name: 'Put Pop-up corner back to the default' }))
    await waitFor(() => expect(station.popupCorner).toBe('bottom-right'))
    expect(station.cwPitchHz).toBe(650)
    await waitFor(() => expect(row().textContent).toBe('What I changed (1)'))
    expect(line('Pop-up corner').textContent).toContain('It was: Top left')
    // The bar names the setting, never the raw value.
    expect(await screen.findByText(/Saved: Pop-up corner/)).toBeTruthy()
    expect(document.querySelector('.settings-actions')!.textContent).not.toMatch(/bottom-right|top-left/)
    fireEvent.click(screen.getByRole('button', { name: /undo/i }))
    await waitFor(() => expect(station.popupCorner).toBe('top-left'))
    await waitFor(() => expect(line('Pop-up corner').textContent).toContain('Yours: Top left'))
  })

  it('has no "Put back" on a transmit safety value, only the way to it', async () => {
    await openOn({ txWatchdogMin: 9, swrStopEnabled: !defaults.swrStopEnabled })
    fireEvent.click(row())
    expect(page().querySelectorAll('li').length).toBeGreaterThan(1)
    expect(screen.queryByRole('button', { name: /back to the default/ })).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: /^Go to / })[0])
    await waitFor(() => expect(selectedTab()).toBe('Power and safety'))
    expect(api.get('setSettings')).not.toHaveBeenCalled()
  })

  it('has none on what only the station sets, seen from another computer', async () => {
    await openOn({ popupCorner: 'top-left', cwPitchHz: 650, stationOnlySettings: ['cwPitchHz'] })
    fireEvent.click(row())
    expect(screen.getAllByRole('button', { name: /back to the default/ })).toHaveLength(1)
  })

  it('says whose a line is with two radios, and never lists what the picked one does not state', async () => {
    const one = { bands: [], rigModel: 0, rigConn: 'serial', enabled: true, txLevel: defaults.txLevel, rxGain: defaults.rxGain }
    await openOn({
      cwPitchHz: 650,
      monitorEnabled: true,
      radios: [{ ...one, id: 0, name: 'One', monitorEnabled: true }, { ...one, id: 1, name: 'Two', monitorLevel: 0.9 }],
    })
    fireEvent.click(row())
    expect(line('Play receive audio here').textContent).toContain('One, in use')
    expect(line('Sidetone pitch (Hz)').querySelector('.settings-whose')).toBeNull()
    fireEvent.click(pageRow('Radio'))
    fireEvent.click([...document.querySelectorAll('.radio-card')[1].querySelectorAll('button')].find((b) => b.textContent === 'Edit')!)
    await waitFor(() => expect(document.querySelector('.settings-whose')!.textContent).toBe('Two, not in use'))
    fireEvent.click(row())
    expect([...page().querySelectorAll('li > .settings-label')].map((l) => l.textContent)).toEqual(['Listening level', 'Sidetone pitch (Hz)'])
    expect(line('Listening level').textContent).toContain('Two, not in use')
  })

  it('one that waits for Apply is not back until it is applied: the line and the bar say the same', async () => {
    await openOn({ adifTcpPort: 5000 })
    fireEvent.click(row())
    const li = () => [...page().querySelectorAll('li')].find((l) => /5000/.test(l.textContent!))!
    const button = li().querySelector('button')!
    fireEvent.click(button)
    await waitFor(() => expect(li().textContent).toContain(`Yours: 5000 · Not applied yet: ${defaults.adifTcpPort}`))
    expect(li().textContent).not.toMatch(/Back to the default|It was/)
    expect(button.hidden).toBe(true)
    expect(document.querySelector('.settings-savebar')!.textContent).toMatch(/Not applied yet:/)
    expect(station.adifTcpPort).toBe(5000)
    // Discarded, it can be put back again; applied, it is back.
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(button.hidden).toBe(false))
    expect(li().textContent).not.toContain('Not applied yet')
    fireEvent.click(button)
    fireEvent.click(await screen.findByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(station.adifTcpPort).toBe(defaults.adifTcpPort))
    await waitFor(() => expect(li().textContent).toContain('Back to the default. It was: 5000'))
  })

  it('a refused "Put back" is not said to be done', async () => {
    await openOn({ popupCorner: 'top-left' })
    fireEvent.click(row())
    api.get('setSettings').mockRejectedValueOnce('The disk is full')
    fireEvent.click(screen.getByRole('button', { name: 'Put Pop-up corner back to the default' }))
    await screen.findByText(/^Not saved: Pop-up corner/)
    expect(line('Pop-up corner').textContent).toContain('Yours: Top left')
  })

  it.each([
    ['a typed 0 over an old RX gain is no gain', { antRxGainDbi: 6, antGainAnswered: true }, null],
    ['a typed 0 and nothing else', { antennaKind: 'loop', antGainAnswered: true }, null],
    ['the typed gain, never the old RX one beside it', { antTxGainDbi: 9, antRxGainDbi: 6, antGainAnswered: true }, '9'],
    ['the old RX gain while it stands in', { antRxGainDbi: 6 }, '6'],
    ['the usual gain filled in for a type', { antennaKind: 'dipole', antTypeGainDbi: 2.15 }, '2.15'],
  ])('lists the antenna gain in use alone: %s', async (_what, over, yours) => {
    await openOn(over)
    fireEvent.click(row())
    const gain = line('Antenna gain (dBi)')
    if (yours === null) return expect(gain).toBeUndefined()
    expect(gain.textContent).toContain(`Default: 0 · Yours: ${yours}`)
    expect(gain.textContent).not.toContain(' / ')
    // Put back, no other figure steps in.
    fireEvent.click(gain.querySelector('button')!)
    await waitFor(() => expect(gain.textContent).toContain(`It was: ${yours}`))
    expect(predictionGainDbi(station as never)).toBe(0)
  })

  it('claims no more than the difference, and shows no login', async () => {
    await openOn({ clublogApiKey: 'not-to-be-seen', qrzUsername: 'KD9TAW', popupCorner: 'top-left' })
    fireEvent.click(row())
    expect(document.body.textContent).not.toContain('not-to-be-seen')
    expect(document.body.textContent).not.toMatch(/Nexus chose this/i)
    expect(page().querySelectorAll('li')).toHaveLength(1)
  })
})

describe('the marks', () => {
  it('a changed setting has the dot, says so to a screen reader, and loses both once it is as it was', async () => {
    await openOn({ cwPitchHz: 650 })
    fireEvent.click(pageRow('CW'))
    await waitFor(() => expect(document.querySelectorAll('.settings-scroll [data-changed]')).toHaveLength(1))
    const label = document.querySelector('.settings-scroll [data-changed]')!
    expect(label.textContent).toMatch(/pitch/i)
    const box = label.closest('.settings-field')!.querySelector<HTMLInputElement>('input')!
    expect(box.getAttribute('aria-description')).toBe('Changed: not as Nexus starts out')
    fireEvent.change(box, { target: { value: String(defaults.cwPitchHz) } })
    fireEvent.blur(box)
    await waitFor(() => expect(document.querySelector('[data-changed]')).toBeNull())
    expect(box.hasAttribute('aria-description')).toBe(false)
  })

  it('a fold and a service say how many of theirs are changed, and keep their names', async () => {
    await openOn({ tqslPath: '/x', lotwAutoUpload: !defaults.lotwAutoUpload, wheelTuneSensitivity: 2 })
    fireEvent.click(pageRow('Uploads and lookups'))
    const service = [...document.querySelectorAll('.service-line')].find((l) => /LoTW/.test(l.getAttribute('aria-label')!))!
    expect(service.querySelector('.settings-changed-n')!.textContent).toBe('1 changed')
    expect(document.querySelectorAll('.service-line .settings-changed-n')).toHaveLength(1)
  })
})

// ⛔ The table of places is written by hand and the pages are not made from it: this finds every setting of it on its page, by
// the very search the dot uses, over the radios and choices that show it.
describe('every setting stands where the table says', () => {
  const two = { bands: [], rigModel: 0, rigConn: 'serial' }
  const shown: Record<string, unknown>[] = [
    {},
    { rigModel: 3073, rigConn: 'icomlan', phoneMode: 'fm', cwKeyer: 'winkeyer', rttyBackend: 'fsk', tciServer: true, scopeSource: 'sdrconnect', pcMic: true, ampModel: 'spe', fdScoreboard: true, connectWeb: true, remoteStream: true, dxkeeperHost: '127.0.0.1', radios: [{ ...two, id: 0, name: 'One' }, { ...two, id: 1, name: 'Two' }] },
    { rigModel: 2036, rigConn: 'network', flexRadioIp: '192.0.2.1', cwKeyer: 'serial', ampModel: 'spe', ampPort: 'COM9', flexNativePan: true, flexNativeCat: true, fdHostEnable: true, fdActive: true, fdEvent: 'arrlfd' },
    { rigConn: 'tci', rigModel: 0, fdActive: true, fdEvent: 'ilqp' },
    { rigModel: 1049, rigConn: 'serial' },
    { rigModel: 1035, rigConn: 'serial' },
  ]
  it('finds them all', async () => {
    const left = new Set(linesOf(Object.keys(SETTING_PLACES)).map((l) => l.id))
    for (const over of shown) {
      await openOn(over)
      fireEvent.click(document.querySelector('.settings-help-always button')!)
      for (const p of SETTINGS_TABS) {
        const here = linesOf(Object.keys(SETTING_PLACES)).filter((l) => l.tab === p.id && left.has(l.id))
        if (here.length === 0) continue
        fireEvent.click(pageRow(p.label))
        document.querySelectorAll('.settings-scroll .settings-group-toggle[aria-expanded="false"]').forEach((b) => fireEvent.click(b))
        markLines(document.querySelector('.settings-frame')!, here).forEach((l) => left.delete(l.id))
      }
      cleanup()
    }
    // Drawn on Windows only.
    expect([...left]).toEqual(['remote-access Use less data when a stream goes through the relay'])
  }, 60_000)
})
