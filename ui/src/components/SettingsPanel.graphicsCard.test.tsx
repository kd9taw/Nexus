// @vitest-environment jsdom
//
// Settings ▸ App ▸ Performance: "Use the graphics card to draw the window" (#670). Linux only: there
// Nexus has the processor paint the window unless this is ticked, and the choice is read before the
// window exists, so it takes effect at the next start. Windows and macOS draw with the graphics card
// already and get no box, and neither does a browser, which has no next start of its own to change.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import { EN } from '../i18n'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'
import defaultSettings from './__fixtures__/defaultSettings.json'

vi.setConfig({ testTimeout: 60_000 })

const host = vi.hoisted(() => ({ linux: true }))
vi.mock('../platform', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  get IS_LINUX() {
    return host.linux
  },
}))

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})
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

const features = {
  enabled: () => true,
  setEnabled: vi.fn(),
  all: () => [],
  profile: 'full',
  setProfile: vi.fn(),
} as unknown as FeaturesApi

function open() {
  return render(
    <SettingsPanel
      target="performance"
      activeRadioId={0}
      scale={100 as never}
      scaleMode={'auto' as never}
      scaleCap={100 as never}
      onScaleModeChange={() => {}}
      onScaleCapChange={() => {}}
      density="standard"
      onDensityChange={() => {}}
      onResetLayout={() => {}}
      features={features}
      motion="system"
      onMotionChange={() => {}}
    />,
  )
}

const LABEL = EN['settings.performance.graphicsCard.label']

async function performance() {
  const legend = await screen.findByText(EN['settings.performance.legend'], { selector: 'legend' })
  const s = legend.closest('fieldset') as HTMLElement
  // Positive control: the section is there, with Motion in it.
  within(s).getByRole('group', { name: EN['settings.performance.motion.label'] })
  return s
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  host.linux = true
  api.get('isTauri').mockImplementation(() => true)
  api.get('getSettings').mockImplementation(() => Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW' } as never))
  api.get('getRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getAllRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getSerialPortsDetailed').mockImplementation(() => Promise.resolve([]))
  api.get('getBandPlan').mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve([]))
  api.get('getConnectionLog').mockImplementation(() => Promise.resolve([]))
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.2.6'))
  api.get('getUseGraphicsCard').mockImplementation(() => Promise.resolve({ on: false, operatorSet: false }))
  api.get('setUseGraphicsCard').mockImplementation(() => Promise.resolve())
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Use the graphics card to draw the window (#670)', () => {
  it('on Linux it is a checkbox, off until ticked, that says it takes effect at the next start and when to use it', async () => {
    open()
    const s = await performance()
    const box = await within(s).findByRole('checkbox', { name: LABEL })
    await waitFor(() => expect(api.get('getUseGraphicsCard')).toHaveBeenCalled())
    expect((box as HTMLInputElement).checked).toBe(false)
    expect((box as HTMLInputElement).disabled).toBe(false)
    const hint = EN['settings.performance.graphicsCard.hint'].replace(
      '{{command}}',
      'WEBKIT_DISABLE_DMABUF_RENDERER=1 Nexus',
    )
    expect(within(s).getByText(hint)).not.toBeNull()
    expect(EN['settings.performance.graphicsCard.hint']).toMatch(/next time Nexus starts/)
    expect(EN['settings.performance.graphicsCard.hint']).toMatch(/slow/)
    // The way back from a blank window: close it first (a second start while it runs opens nothing),
    // and the AppImage is started by its own path, not by `Nexus`.
    expect(EN['settings.performance.graphicsCard.hint']).toMatch(/blank, close it, start Nexus/)
    expect(EN['settings.performance.graphicsCard.hint']).toMatch(/for the AppImage, its path instead of Nexus/)
  })

  it('every language names the AppImage in the way back from a blank window', () => {
    for (const cat of [DE, ES, FR, IT, JA, RU, ZH, ZH_HANT]) {
      const hint = cat['settings.performance.graphicsCard.hint']
      expect(hint).toContain('{{command}}')
      expect(hint).toContain('AppImage')
    }
  })

  it('ticking it saves the choice, and unticking saves it off', async () => {
    open()
    const s = await performance()
    const box = (await within(s).findByRole('checkbox', { name: LABEL })) as HTMLInputElement
    await waitFor(() => expect(api.get('getUseGraphicsCard')).toHaveBeenCalled())
    fireEvent.click(box)
    await waitFor(() => expect(api.get('setUseGraphicsCard')).toHaveBeenLastCalledWith(true))
    await waitFor(() => expect(box.checked).toBe(true))
    fireEvent.click(box)
    await waitFor(() => expect(api.get('setUseGraphicsCard')).toHaveBeenLastCalledWith(false))
    await waitFor(() => expect(box.checked).toBe(false))
  })

  it('shows a choice already saved as ticked', async () => {
    api.get('getUseGraphicsCard').mockImplementation(() => Promise.resolve({ on: true, operatorSet: false }))
    open()
    const s = await performance()
    const box = (await within(s).findByRole('checkbox', { name: LABEL })) as HTMLInputElement
    await waitFor(() => expect(box.checked).toBe(true))
  })

  // The variable decides this start only; the box is saved for starts without it. So it stays
  // clickable: that is how a blank window started with the variable is turned off for good, and how
  // an operator who set the variable by hand moves the choice into Settings.
  it('says the variable decides this start, and still saves a click for starts without it', async () => {
    api.get('getUseGraphicsCard').mockImplementation(() => Promise.resolve({ on: true, operatorSet: true }))
    open()
    const s = await performance()
    expect(await within(s).findByText(EN['settings.performance.graphicsCard.operatorSet'])).not.toBeNull()
    expect(EN['settings.performance.graphicsCard.operatorSet']).toMatch(/decides this start/)
    expect(EN['settings.performance.graphicsCard.operatorSet']).toMatch(/starts without it/)
    const box = within(s).getByRole('checkbox', { name: LABEL }) as HTMLInputElement
    await waitFor(() => expect(box.checked).toBe(true))
    expect(box.disabled).toBe(false)
    fireEvent.click(box)
    await waitFor(() => expect(api.get('setUseGraphicsCard')).toHaveBeenLastCalledWith(false))
    await waitFor(() => expect(box.checked).toBe(false))
  })

  it('is not offered on Windows or macOS', async () => {
    host.linux = false
    open()
    const s = await performance()
    expect(within(s).queryByRole('checkbox', { name: LABEL })).toBeNull()
    expect(api.get('getUseGraphicsCard')).not.toHaveBeenCalled()
  })

  it('is not offered in a browser, even on Linux', async () => {
    api.get('isTauri').mockImplementation(() => false)
    open()
    const s = await performance()
    expect(within(s).queryByRole('checkbox', { name: LABEL })).toBeNull()
    expect(api.get('getUseGraphicsCard')).not.toHaveBeenCalled()
  })
})
