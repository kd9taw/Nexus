// @vitest-environment jsdom
//
// EVERY PLACE IN NEXUS THAT SENDS THE OPERATOR TO A SPOT IN SETTINGS shows what it sent them for.
//
// "Why?" in the notice of a radio switch opened Settings with the answer folded away, because the rules between the
// radios had moved into a disclosure and the notice still named the section around it. So each place is held here to
// the control it is about, on the page and not behind anything shut; and a place pressed again, after the operator
// folded it, opens it again.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { SettingsPanel } from './SettingsPanel'
import { blockerTarget } from '../features/contestStart'
import { LOTW_SETTINGS_TARGET } from '../features/lotwSetUp'
import { settingsHomeFor } from '../settings/gear'
import { resolveTarget } from '../settings/registry'
import { FEATURES, type View } from '../features/registry'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'

// The house budget: a loaded full suite runs a case many times slower than a quiet box.
vi.setConfig({ testTimeout: 30_000 })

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

const FTDX10 = {
  id: 0,
  name: 'FTdx10',
  enabled: true,
  serialPort: 'COM3',
  baud: 38400,
  rigModel: 1042,
  rigModelName: 'Yaesu FTDX10',
  rigConn: 'serial',
  rigAddr: '',
  rigctldPort: 4532,
  rotctldPort: 4533,
  icomNativeCat: false,
  audioIn: 'in-0',
  audioOut: 'out-0',
  txLevel: 1,
  rxGain: 1,
  pttMethod: 'cat',
  pttSerialPort: '',
  dataModesPlainSsb: false,
  rotatorModel: 0,
  rotatorPort: '',
  rotatorBaud: 9600,
  rotatorHost: '',
  nativeScope: 'auto',
  bands: [],
}
const IC9700 = {
  ...FTDX10,
  id: 1,
  name: 'IC-9700',
  serialPort: 'COM7',
  rigModel: 3081,
  rigModelName: 'Icom IC-9700',
  rigctldPort: 4534,
  rotctldPort: 4535,
  audioIn: 'in-1',
  audioOut: 'out-1',
  bands: ['2m', '70cm'],
}
const FT991A = {
  ...FTDX10,
  id: 2,
  name: 'FT-991A',
  serialPort: 'COM9',
  rigModel: 1035,
  rigModelName: 'Yaesu FT-991A',
  rigctldPort: 4536,
  rotctldPort: 4537,
  audioIn: 'in-2',
  audioOut: 'out-2',
  bands: ['2m', '70cm'],
}

const features = { enabled: () => true, setEnabled: vi.fn(), all: () => [], profile: 'full', setProfile: vi.fn() } as unknown as FeaturesApi

let station: Record<string, unknown>
function panel(target?: string, seq = 0) {
  return (
    <SettingsPanel
      target={target}
      targetSeq={seq}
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
      theme={'dark' as never}
      onThemeChange={() => {}}
    />
  )
}

beforeEach(() => {
  station = {
    ...defaultSettings, ...FTDX10, mycall: 'KD9TAW', mygrid: 'EN52', activeRadio: 0, defaultRadio: 0,
    radios: [FTDX10, IC9700, FT991A], routingRules: [{ bands: ['2m'], mode: 'fm', radio: 2 }],
  }
  for (const spy of Object.values(api.spies)) spy.mockImplementation(() => Promise.resolve(null))
  for (const name of ['getRigModels', 'getAllRigModels', 'getSerialPortsDetailed', 'getBandPlan', 'getCredentialsStatus', 'getConnectionLog', 'detectRigs'])
    api.get(name).mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('appVersion').mockImplementation(() => Promise.resolve('0.0.0'))
  api.get('getSettings').mockImplementation(() => Promise.resolve(structuredClone(station)))
  Element.prototype.scrollIntoView = vi.fn() // jsdom has none
})
afterEach(cleanup)

/** What shuts `el` away: a hidden box around it, or nothing. */
const shutBy = (el: Element) => el.closest('[hidden]')
const at = (section: string) => document.getElementById(`settings-${section}`)
const foldOf = (section: string) => document.querySelector<HTMLButtonElement>(`#settings-${section} > .settings-group-toggle`)
const isOpen = (section: string) => foldOf(section)?.getAttribute('aria-expanded') === 'true'

const literals = (file: string, re: RegExp) => [...readFileSync(resolve(process.cwd(), 'src', file), 'utf8').matchAll(re)].map((m) => m[1])

/** Where each place leads, and the words of a control it is about. */
const PLACES: [place: string, target: string, about: RegExp][] = [
  ['Why? after a radio switch', 'radio-routing', /When Nexus switches radio by itself/],
  ['the notice that the radio does not answer; the scope hint on CW and Phone: baud', 'rig-control', /Baud/],
  ['the scope hint on CW and Phone: native CI-V; SSTV: hold the data mode', 'rig-advanced', /Hold the data mode/],
  ['SSTV: open audio settings', 'audio', /Input Device/],
  // The picker itself, by its own name: the switch above it is off here, as in a new installation.
  ['Phone in RADEV2: choose the microphone', 'computer-microphone', /(^|\| )Microphone( \||$)/],
  ['the callsign nudge; SSTV with no callsign; the APRS grid note', 'operator-radio', /Callsign/],
  ['a spot feed that does not connect; Needed with its phone source off', 'spot-sources', /DX Cluster/],
  ['APRS-IS that does not connect; APRS: open them', 'aprs', /APRS-IS/],
  ['a callbook that refuses the login', 'callbook', /QRZ/],
  ['Awards: fix the login; Repeaters: the token; the wizard: open the services', 'confirmations', /RepeaterBook/],
  ['Logbook: set up LoTW', LOTW_SETTINGS_TARGET, /TQSL/],
  ['Getting started: the note for WSJT-X users', 'wsjtx-udp', /WSJT-X UDP API/],
  ['Contest: a Field Day exchange missing', blockerTarget({ fields: [] } as never), /Class/],
  ['Contest: station data missing', blockerTarget({} as never), /./],
  ['Contest: a Cabrillo line missing', 'contest-category', /Power/],
  ['the Rotor strip with no answer', 'rotator', /Rotator/],
  ['JS8: edit the saved messages', 'js8', /./],
  ['the welcome, the wizard: a theme', 'theme', /./],
  ['the welcome: a layout', 'workspace', /./],
]

describe('a place that leads into Settings shows what it is about', () => {
  for (const [place, target, about] of PLACES) {
    it(`${place} (${target})`, async () => {
      render(panel(target))
      const to = resolveTarget(target)!
      const id = to.group ?? to.section!
      const box = await waitFor(() => {
        const el = at(id)
        expect(el, `settings-${id} is on the page`).toBeTruthy()
        return el!
      })
      await waitFor(() => {
        expect(shutBy(box)).toBeNull()
        for (const fold of box.querySelectorAll('.service-line, .settings-settled button')) {
          expect(fold.getAttribute('aria-expanded'), `${fold.textContent} is open`).toBe('true')
        }
        if (foldOf(id)) expect(isOpen(id)).toBe(true)
        const seen = [...box.querySelectorAll('.settings-label, legend, .settings-featgroup-title, button')].filter((x) => !shutBy(x) && !x.classList.contains('settings-group-toggle'))
        expect(seen.map((x) => x.textContent).join(' | ')).toMatch(about)
      })
    })
  }

  it('no place in the source leads anywhere this list does not name', () => {
    const src = resolve(process.cwd(), 'src')
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\.|testkit|^i18n/.test(f))
    const found = files.flatMap((f) => literals(f, f.endsWith('connectionNotices.ts') ? /\bwhere: '([^']+)'/g : /(?:onOpenSettings|openSettingsAt|settingsLink)\??\.?\(\s*'([^']+)'/g))
    expect(new Set(found).size, 'the search finds the places').toBeGreaterThan(12)
    expect([...new Set(found)].filter((x) => !PLACES.some(([, target]) => target === x))).toEqual([])
  })

  // The gear of each screen, and each press on My station: the section it names is on the page and not shut away.
  const homes = FEATURES.map((f) => settingsHomeFor(f.id as View, 'FT8')).filter((x) => x !== null)
  for (const target of new Set([...homes, ...literals('settings/stationHealth.ts', /\bwhere: '([^']+)'/g)])) {
    it(`the gears and My station: ${target}`, async () => {
      render(panel(target))
      const to = resolveTarget(target)!
      const id = to.group ?? to.section!
      await waitFor(() => {
        expect(at(id), `settings-${id} is on the page`).toBeTruthy()
        expect(shutBy(at(id)!)).toBeNull()
        if (foldOf(id)) expect(isOpen(id)).toBe(true)
      })
    })
  }
})

describe('pressed again after the operator folded it', () => {
  it('Why? opens the rules again, and they start folded where nothing asked for them', async () => {
    const { rerender } = render(panel())
    fireEvent.click(await screen.findByRole('tab', { name: 'Radio' }))
    await waitFor(() => expect(foldOf('radio-routing')).toBeTruthy())
    expect(isOpen('radio-routing')).toBe(false)

    for (let seq = 1; seq <= 3; seq++) {
      rerender(panel('radio-routing', seq))
      await waitFor(() => expect(isOpen('radio-routing'), `press ${seq}`).toBe(true))
      fireEvent.click(foldOf('radio-routing')!)
      expect(isOpen('radio-routing'), 'folded by hand').toBe(false)
    }
  })

  it('a row of the section list opens its disclosure again', async () => {
    render(panel())
    fireEvent.click(await screen.findByRole('tab', { name: 'Radio' }))
    const row = await waitFor(() => {
      const a = document.querySelector<HTMLElement>('a[href="#settings-radio-routing"]')
      expect(a).toBeTruthy()
      return a!
    })
    for (let n = 1; n <= 2; n++) {
      fireEvent.click(row)
      await waitFor(() => expect(isOpen('radio-routing'), `press ${n}`).toBe(true))
      fireEvent.click(foldOf('radio-routing')!)
    }
  })

  for (const [what, words] of [['a section', 'Which radio for which band'], ['a help text', 'first match wins']] as const) {
    it(`a search that finds ${what} in a disclosure opens it again`, async () => {
      render(panel('radios'))
      await waitFor(() => expect(foldOf('radio-routing')).toBeTruthy())
      const box = document.querySelector<HTMLInputElement>('.settings-search-input')!
      for (let n = 1; n <= 2; n++) {
        fireEvent.focus(box)
        fireEvent.change(box, { target: { value: words } })
        const hit = await waitFor(() => {
          const h = document.querySelector('.settings-search-hit')
          expect(h).toBeTruthy()
          return h!
        })
        fireEvent.pointerDown(hit)
        await waitFor(() => expect(isOpen('radio-routing'), `pick ${n}`).toBe(true))
        fireEvent.click(foldOf('radio-routing')!)
      }
    })
  }

  it('a link inside Settings opens the settled radio connection again', async () => {
    station = { ...station, rigConn: 'tci', tciHost: '127.0.0.1', tciPort: 40001, radios: [{ ...FTDX10, rigConn: 'tci' }] }
    render(panel('audio'))
    const link = await waitFor(() => within(document.querySelector<HTMLElement>('[data-tci-audio-note]')!).getByRole('button'))
    const change = () => document.querySelector<HTMLButtonElement>('#settings-rig-control .settings-settled button')!
    for (let n = 1; n <= 2; n++) {
      fireEvent.click(link)
      await waitFor(() => expect(change().getAttribute('aria-expanded'), `press ${n}`).toBe('true'))
      fireEvent.click(change())
      expect(change().getAttribute('aria-expanded'), 'Done').toBe('false')
    }
  })

  it('a link inside Settings opens its disclosure again', async () => {
    const flex = { rigModel: 2036, rigConn: 'network', rigAddr: '192.0.2.1:4992', flexRadioIp: '192.0.2.1', flexNativeCat: true, flexNativeAudio: false }
    station = { ...station, ...flex, radios: [{ ...FTDX10, ...flex }] }
    render(panel('audio'))
    const link = await waitFor(() => {
      const b = [...at('audio')!.querySelectorAll<HTMLElement>('.settings-hint .settings-linkbtn')].find((x) => /Flex native DAX audio/.test(x.textContent!))
      expect(b).toBeTruthy()
      return b!
    })
    for (let n = 1; n <= 2; n++) {
      fireEvent.click(link)
      await waitFor(() => expect(isOpen('rig-advanced'), `press ${n}`).toBe(true))
      fireEvent.click(foldOf('rig-advanced')!)
    }
  })
})

describe('a press that only goes there leaves the service lines shut', () => {
  const lines = () => [...at('confirmations')!.querySelectorAll('.service-line')]
  const open = () => lines().filter((l) => l.getAttribute('aria-expanded') === 'true')

  it('a row of the section list opens none, each time it is pressed', async () => {
    render(panel())
    fireEvent.click(await screen.findByRole('tab', { name: 'Uploads and lookups' }))
    const row = await waitFor(() => {
      const a = document.querySelector<HTMLElement>('a[href="#settings-confirmations"]')
      expect(a).toBeTruthy()
      return a!
    })
    for (let n = 1; n <= 2; n++) {
      fireEvent.click(row)
      await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(n))
      expect(lines().length).toBeGreaterThan(3)
      expect(open()).toEqual([])
    }
  })

  it('a search that finds one help text opens the line it stands behind and no other', async () => {
    render(panel())
    await screen.findByRole('tab', { name: 'Radio' })
    const box = document.querySelector<HTMLInputElement>('.settings-search-input')!
    fireEvent.focus(box)
    fireEvent.change(box, { target: { value: 'more than one QTH profile at eQSL' } })
    fireEvent.pointerDown(await waitFor(() => {
      const h = document.querySelector('.settings-search-hit')
      expect(h).toBeTruthy()
      return h!
    }))
    await waitFor(() => expect(open()).toHaveLength(1))
  })
})
