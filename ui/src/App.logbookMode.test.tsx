// @vitest-environment jsdom
//
// THE MAIN WINDOW'S LOG QSO FORM STARTS ON THE MODE NEXUS HAS THE RADIO IN. THE REAL App is mounted on Phone and taken to
// the Logbook, the radio's mode is changed by every way there is, and what is held is the contact handed to the log. The
// Logbook's own window is held to the same in DetachedPanel.logbook.test.tsx; that the status names the mode the radio is
// commanded, by the engine's own test (engine/mode_entry.rs).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { t } from './i18n'
import { pressNav } from './shell/nav.testkit'

const feed = vi.hoisted(() => ({ push: null as null | ((s: unknown) => void), saved: 'ssb' }))
vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers, APP_SNAPSHOT } = await import('./appCockpits.testkit')
  const settings = (await import('./components/__fixtures__/defaultSettings.json')).default
  return {
    ...auto,
    ...appApiAnswers(),
    subscribeSnapshot: vi.fn((cb: (s: unknown) => void) => {
      feed.push = cb
      cb(APP_SNAPSHOT)
      return () => {}
    }),
    getSettings: vi.fn(async () => ({ ...settings, mycall: 'KD9TAW', mygrid: 'EN52', phoneMode: feed.saved })),
    logQso: vi.fn(async () => APP_SNAPSHOT),
  }
})
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))

import App from './App'
import * as api from './api'
import { APP_SNAPSHOT } from './appCockpits.testkit'

vi.setConfig({ testTimeout: 30_000 })

const settle = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)) })
const radio = async (over: Record<string, unknown>) => {
  await act(async () => feed.push!({ ...APP_SNAPSHOT, radio: { ...APP_SNAPSHOT.radio, operatingMode: 'phone', ...over } }))
  await settle()
}
const field = (label: string) => within(document.querySelector<HTMLElement>('.logbook-form')!).getByLabelText(label) as HTMLInputElement
/** A mode the list does not hold, typed as an operator does: Other…, the mode, Enter. */
const typeMode = (mode: string) => {
  const label = t('logbook.field.mode.label')
  fireEvent.change(field(label), { target: { value: '__other__' } })
  fireEvent.change(field(label), { target: { value: mode } })
  fireEvent.keyDown(field(label), { key: 'Enter' })
  fireEvent.blur(field(label))
}
const MODE = t('logbook.field.mode.label')
const CALL = t('logbook.field.call.label')
const openForm = () => fireEvent.click(screen.getByRole('button', { name: t('logbook.form.open') }))
const logged = async () => {
  fireEvent.submit(document.querySelector('.logbook-form')!)
  await settle()
  const calls = vi.mocked(api.logQso).mock.calls
  expect(calls).toHaveLength(1)
  return [calls[0][0].band, calls[0][0].freqMhz, calls[0][0].mode]
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { operate: true, phone: true, cw: true, logbook: true } }))
  localStorage.setItem('nexus.connect.autopop', 'off')
  localStorage.setItem('nexus.needed.autopop', 'off')
  localStorage.setItem('nexus.windows.reopen', 'off')
  vi.mocked(api.logQso).mockClear()
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(cleanup)

/** The real App, last operated on Phone, with the Logbook on show. */
async function onTheLogbook(saved: string, on: Record<string, unknown> = { band: '2m', dialMhz: 144.2, phoneMode: 'ssb' }) {
  feed.saved = saved
  localStorage.setItem('nexus.workspace', 'dx')
  window.location.hash = '#operate'
  render(<App />)
  await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull(), { timeout: 20_000 })
  await settle()
  pressNav('Phone')
  await waitFor(() => expect(document.title, 'control: Phone is on show').toContain('Phone'), { timeout: 10_000 })
  await settle()
  await radio(on)
  pressNav('Logbook')
  await settle()
  expect(document.querySelector('.logbook')).toBeTruthy()
}

// What the status says for each way, and the saved phone mode as this window last read it.
const WAYS: [string, string, Record<string, unknown>, [string, number, string]][] = [
  ['SSB, nothing picked', 'ssb', { band: '2m', dialMhz: 144.3, phoneMode: 'ssb' }, ['2m', 144.3, 'SSB']],
  ['FM saved or an FM memory, by another window or Remote', 'ssb', { band: '2m', dialMhz: 145.5, phoneMode: 'fm' }, ['2m', 145.5, 'FM']],
  ['FM in the Mode panel, or by Remote', 'ssb', { band: '2m', dialMhz: 144.3, phoneMode: 'fm', sidebandOverride: 'FM' }, ['2m', 144.3, 'FM']],
  ['AM in the Mode panel, or by Remote', 'ssb', { band: '2m', dialMhz: 144.3, phoneMode: 'am', sidebandOverride: 'AM' }, ['2m', 144.3, 'AM']],
  ['USB in the Mode panel while Settings say FM', 'fm', { band: '2m', dialMhz: 144.3, phoneMode: 'ssb', sidebandOverride: 'USB' }, ['2m', 144.3, 'SSB']],
  ['a repeater, then the band changed to 20 m', 'fm', { band: '20m', dialMhz: 14.25, phoneMode: 'ssb' }, ['20m', 14.25, 'SSB']],
  ['an FM channel kept from the SSTV screen', 'ssb', { band: '2m', dialMhz: 144.5, phoneMode: 'fm', fmChannel: true }, ['2m', 144.5, 'FM']],
]

describe('the main window’s Log QSO form', () => {
  it.each(WAYS.flatMap(([way, saved, over, want]) => (['on Phone, then the Logbook', 'with the form open', 'then the form opened'] as const).map((when) => ({ way, saved, over, want, when }))))(
    '$way, $when: logged as the radio is',
    async ({ saved, over, want, when }) => {
      await onTheLogbook(saved, when === 'on Phone, then the Logbook' ? over : undefined)
      if (when === 'with the form open') openForm()
      if (when !== 'on Phone, then the Logbook') await radio(over)
      if (when !== 'with the form open') openForm()
      expect(field(MODE).value).toBe(want[2])
      fireEvent.change(field(CALL), { target: { value: 'K1ABC' } })
      expect(await logged()).toEqual(want)
    },
  )

  // The Repeaters, Satellites and APRS screens enter no section, so the section is the one operated before them.
  it.each([
    ['FT8', null, 'digital', 'FT8'],
    ['CW', 'CW', 'cw', 'CW'],
  ].flatMap(([after, nav, section, own]) => [['fm', 'FM'], ['ssb', 'SSB']].map(([held, want]) => ({ after, nav, section, own, held, want }))))(
    'after $after, held in $held by a repeater, a bird or APRS: logged as $want, and $after again when it ends',
    async ({ nav, section, own, held, want }) => {
      feed.saved = 'ssb'
      localStorage.setItem('nexus.workspace', 'dx')
      window.location.hash = '#operate'
      render(<App />)
      await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull(), { timeout: 20_000 })
      await settle()
      if (nav) pressNav(nav)
      await settle()
      pressNav('Logbook')
      await settle()
      openForm()
      await radio({ operatingMode: section, band: '20m', dialMhz: 14.074, phoneMode: 'ssb', heldLogMode: '' })
      expect(field(MODE).value, 'control: nothing held').toBe(own)
      await radio({ operatingMode: section, band: '2m', dialMhz: 146.94, phoneMode: 'ssb', heldLogMode: held })
      expect(field(MODE).value).toBe(want)
      await radio({ operatingMode: section, band: '20m', dialMhz: 14.074, phoneMode: 'ssb', heldLogMode: '' })
      expect(field(MODE).value, 'the hold ended').toBe(own)
      await radio({ operatingMode: section, band: '2m', dialMhz: 146.94, phoneMode: 'ssb', heldLogMode: held })
      fireEvent.change(field(CALL), { target: { value: 'K1ABC' } })
      expect(await logged()).toEqual(['2m', 146.94, want])
    },
  )

  // The mark, as the RTTY screen's log line logs it; the status gives its distance from the dial only on RTTY.
  it('on RTTY: logged on the mark, and on the dial again when a repeater holds the radio or RTTY is left', async () => {
    localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { operate: true, phone: true, cw: true, rtty: true, logbook: true } }))
    localStorage.setItem('nexus.workspace', 'dx')
    window.location.hash = '#operate'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull(), { timeout: 20_000 })
    await settle()
    pressNav('RTTY')
    await waitFor(() => expect(document.title, 'control: RTTY is on show').toContain('RTTY'), { timeout: 10_000 })
    await settle()
    const rtty = { operatingMode: 'rtty', band: '20m', dialMhz: 14.085125, rttyMarkOffsetHz: -2125, heldLogMode: '' }
    await radio(rtty)
    pressNav('Logbook')
    await settle()
    openForm()
    const shown = () => [field(t('logbook.field.freq.label')).value, field(MODE).value]
    expect(shown()).toEqual(['14.0830', 'RTTY'])
    await radio({ ...rtty, band: '2m', dialMhz: 146.94, heldLogMode: 'fm' })
    expect(shown()).toEqual(['146.9400', 'FM'])
    await radio({ operatingMode: 'phone', band: '20m', dialMhz: 14.25, phoneMode: 'ssb', heldLogMode: '' })
    expect(shown()).toEqual(['14.2500', 'SSB'])
    await radio(rtty)
    fireEvent.change(field(CALL), { target: { value: 'K1ABC' } })
    expect(await logged()).toEqual(['20m', 14.083, 'RTTY'])
  })

  it.each([['fm', 'FM'], ['ssb', 'SSB'], ['cw', 'CW']])('a call typed with the radio held in %s, then the hold ends: %s', async (held, want) => {
    await onTheLogbook('ssb')
    openForm()
    await radio({ operatingMode: 'digital', band: '70cm', dialMhz: 436.795, heldLogMode: held })
    fireEvent.change(field(CALL), { target: { value: 'K1ABC' } })
    await radio({ operatingMode: 'digital', band: '20m', dialMhz: 14.074, heldLogMode: '' })
    expect(await logged()).toEqual(['70cm', 436.795, want])
  })

  // FT8, then a channel picked on the SSTV screen (the station enters Phone, this window no section), then Repeaters.
  it.each([['fm', 'FM', 146.94], ['ssb', 'SSB', 144.23]])('the station in Phone, this window last on FT8, the radio on %s: %s', async (phoneMode, want, dialMhz) => {
    localStorage.setItem('nexus.workspace', 'dx')
    window.location.hash = '#operate'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull(), { timeout: 20_000 })
    await settle()
    pressNav('Logbook')
    await settle()
    await radio({ operatingMode: 'phone', band: '2m', dialMhz, phoneMode, heldLogMode: '' })
    openForm()
    expect(field(MODE).value).toBe(want)
  })

  it('a mode typed in the Mode box is never written over, whatever the radio does', async () => {
    await onTheLogbook('ssb')
    openForm()
    typeMode('DIGITALVOICE')
    await radio({ band: '2m', dialMhz: 144.3, phoneMode: 'fm', sidebandOverride: 'FM' })
    await radio({ band: '20m', dialMhz: 14.25, phoneMode: 'am', sidebandOverride: 'AM' })
    fireEvent.change(field(CALL), { target: { value: 'K1ABC' } })
    expect((await logged())[2]).toBe('DIGITALVOICE')
  })

  it.each([['fm', 'FM'], ['ssb', 'SSB']])('a station too old to say it in the status: the saved mode, %s', async (saved, mode) => {
    await onTheLogbook(saved)
    await radio({ band: '2m', dialMhz: 145.5 })
    openForm()
    expect(field(MODE).value).toBe(mode)
  })
})
