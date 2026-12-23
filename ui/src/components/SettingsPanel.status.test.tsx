// @vitest-environment jsdom
//
// THE STATUS COLUMN (the redesign's Settings step): from lg, Radio's Setup health (Test CAT, Prove TX,
// Re-run setup wizard), its receive level and Services' Connections stand in a column beside the cards;
// below lg they stay where they always were. Each is drawn exactly ONCE at every size, through one
// slot, with the same handler: Prove TX keys only through the panel's own `onProveTx`, wherever it is.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'

const proveTx = vi.fn()
vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Every export of `../api`, derived from the real module (the SettingsPanel.js8 pattern), so a verb
// missing from a hand-kept list cannot throw on mount.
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

/** The fixture with a callsign (a Save refuses without one). */
const SETTINGS = { ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52' }

beforeEach(() => {
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  api.get('getRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getAllRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getSerialPortsDetailed').mockImplementation(() => Promise.resolve([]))
  api.get('getBandPlan').mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve([]))
  api.get('getConnectionLog').mockImplementation(() => Promise.resolve([]))
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('0.21.2'))
  api.get('getSettings').mockImplementation(() => Promise.resolve(SETTINGS as never))
})
afterEach(cleanup)

async function openTab(name: string, fieldset: string) {
  render(
    <SettingsPanel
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
      onProveTx={proveTx}
    />,
  )
  fireEvent.click(await findPageRow(name))
  await waitFor(() => expect(document.getElementById(fieldset)).not.toBeNull())
}


const at = (tier: string) => document.documentElement.setAttribute('data-viewport', tier)
afterEach(() => document.documentElement.removeAttribute('data-viewport'))
Element.prototype.scrollIntoView = Element.prototype.scrollIntoView ?? (() => {})

describe('the status column', () => {
  it.each(['md', 'lg', 'xl'])('at %s, Setup health is drawn once, in the column from lg, and the receive level once, on Sound', async (tier) => {
    at(tier)
    await openTab('Radio', 'settings-radios')
    const pane = document.querySelector('.settings-status')
    if (tier === 'md') expect(pane, 'no column below lg').toBeNull()
    else expect(pane, 'the column from lg').not.toBeNull()
    const health = document.querySelectorAll('.setup-health')
    expect(health).toHaveLength(1)
    expect(!!health[0].closest('.settings-status'), tier).toBe(tier !== 'md')
    // The receive level is Sound's, in its place among the sound cards.
    expect(screen.queryByText('RX Level', { exact: false, selector: '.settings-label' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Sound' }))
    const level = await screen.findAllByText('RX Level', { exact: false, selector: '.settings-label' })
    expect(level).toHaveLength(1)
    expect(level[0].closest('#settings-audio')).not.toBeNull()
  })

  it.each(['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl'])('at %s, Radio draws Prove TX exactly once', async (tier) => {
    at(tier)
    await openTab('Radio', 'settings-radios')
    expect(screen.getAllByRole('button', { name: /prove tx/i }), tier).toHaveLength(1)
  })

  it.each(['md', 'lg'])('at %s, Prove TX is there once, and a press with no yes keys nothing', async (tier) => {
    at(tier)
    proveTx.mockClear()
    await openTab('Radio', 'settings-radios')
    const prove = screen.getAllByRole('button', { name: /prove tx/i })
    expect(prove, tier).toHaveLength(1)
    // Its consent prompt has no host here, so it answers no: fail-closed wherever it is drawn.
    fireEvent.click(prove[0])
    await new Promise((r) => setTimeout(r, 50))
    expect(proveTx).not.toHaveBeenCalled()
  })

  it('Connections stands in the column on Uploads and lookups from lg, once, its anchor kept for deep links', async () => {
    at('lg')
    await openTab('Uploads and lookups', 'settings-confirmations')
    const conn = document.querySelectorAll('#settings-connections')
    expect(conn).toHaveLength(1)
    expect(conn[0].closest('.settings-status')).not.toBeNull()
    // The section list still links to it, where it is drawn now.
    const list = await screen.findByRole('navigation', { name: 'Sections of this tab' })
    await waitFor(() => expect([...list.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toContain('#settings-connections'))
  })

  it('draws no column on Station: Setup health is Radio\'s', async () => {
    at('lg')
    await openTab('You', 'settings-operator-radio')
    expect(document.querySelector('.settings-status')).toBeNull()
    expect(document.querySelector('.setup-health')).toBeNull()
  })

  it('draws no column on a tab with no read-outs', async () => {
    at('xl')
    await openTab('JS8', 'settings-js8')
    expect(document.querySelector('.settings-status')).toBeNull()
  })
})
