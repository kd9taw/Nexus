// @vitest-environment jsdom
//
// The help behind the "?" on the Settings pages, the switch that keeps it open, and the one-line services.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react'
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
    fireEvent.click(screen.getByRole('tab', { name: 'SSTV' }))
    expect(screen.getByRole('switch', { name: 'Always show help' }).getAttribute('aria-checked')).toBe('true')
    expect(document.querySelector('.settings-scroll [data-help-name][hidden]')).toBeNull()
  })

  it('is found by a search for its words, and shown', async () => {
    draw('cw')
    await screen.findByText(PITCH)
    fireEvent.change(screen.getByRole('combobox', { name: 'Find a setting' }), { target: { value: 'mast rests' } })
    fireEvent.pointerDown(document.querySelector('[data-help-hit]')!)
    await waitFor(() => expect(shown(screen.getByText(/wherever your mast rests/))).toBe(true))
    expect(screen.getByRole('tab', { name: 'Radio' }).getAttribute('aria-selected')).toBe('true')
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
    expect(line('N3FJP Integration \\(club master log\\)').getAttribute('aria-expanded')).toBe('false')
    cleanup()
    draw('cw')
    await screen.findByText(PITCH)
    fireEvent.change(screen.getByRole('combobox', { name: 'Find a setting' }), { target: { value: 'gridtracker' } })
    fireEvent.pointerDown(screen.getAllByRole('button', { name: /^Integrations & Feeds/ })[0])
    await waitFor(() => expect(line('WSJT-X').getAttribute('aria-expanded')).toBe('true'))
    expect(line('LoTW').getAttribute('aria-expanded')).toBe('false')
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
    expect(line('LoTW').getAttribute('aria-expanded')).toBe('false')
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
