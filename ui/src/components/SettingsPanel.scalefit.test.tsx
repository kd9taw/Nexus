// @vitest-environment jsdom
//
// Settings ▸ Appearance ▸ Workspace ▸ UI scale carries the answer to the one-time prompt a
// scaled Windows display gets (useScaleFitNotice.ts): Auto (the smaller fit, 80% at 125%) or Off
// (the size Nexus used before). The prompt asks once; this is where the answer is seen and
// changed afterwards. The hook side (stored, applied live) is useScale.scaled.test.ts. The row sits
// under Shrink to fit, and shows only while it is on: without it Auto never goes below 100 %, where
// both rules agree (useScale.noshrink.test.ts).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import defaultSettings from './__fixtures__/defaultSettings.json'
import type { FeaturesApi } from '../useFeatures'
import type { FitRule, ScaleMode } from '../useScale'
import { EN } from '../i18n'

// THE BUDGET: the house 15 s, as in SettingsPanel.textsize.test.tsx (a loaded full suite on
// this box has run SettingsPanel cases up to 20 times slower than one core, past vitest's 5 s).
vi.setConfig({ testTimeout: 15_000 })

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

// Every prop under test is passed THROUGH, never defaulted here: a helper that supplied
// `scaleFitRule` would render a chosen state for the not-wired case below.
function renderPanel(props: {
  scaleMode?: ScaleMode
  scaleFitRule?: FitRule
  onScaleFitRuleChange?: (r: FitRule) => void
  scaleShrink?: boolean
  onScaleShrinkChange?: (on: boolean) => void
}) {
  const { scaleMode = 'auto', ...rest } = props
  return render(
    <SettingsPanel
      target="workspace"
      activeRadioId={0}
      scale={80}
      scaleMode={scaleMode}
      scaleCap={100}
      onScaleModeChange={() => {}}
      onScaleCapChange={() => {}}
      density="standard"
      onDensityChange={() => {}}
      onResetLayout={() => {}}
      features={features}
      {...rest}
    />,
  )
}

beforeEach(() => {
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
    Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52' } as never),
  )
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  setWidth(1024)
})

function setWidth(w: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
}

const GROUP = EN['settings.workspace.scale.fit.aria']
const CHIPS: [FitRule, string][] = [
  ['scaled', EN['settings.workspace.scale.fit.auto']],
  ['classic', EN['settings.workspace.scale.fit.off']],
]
const pressed = (g: HTMLElement) =>
  within(g)
    .getAllByRole('button')
    .filter((b) => b.getAttribute('aria-pressed') === 'true')
    .map((b) => b.textContent)

describe('Settings ▸ Workspace ▸ UI scale: the scaled-display answer', () => {
  it('shows the current answer, Auto or Off, and presses only that one', async () => {
    for (const [rule, label] of CHIPS) {
      const { unmount } = renderPanel({ scaleShrink: true, scaleFitRule: rule, onScaleFitRuleChange: () => {} })
      const g = await screen.findByRole('group', { name: GROUP })
      expect(within(g).getAllByRole('button').map((b) => b.textContent)).toEqual(CHIPS.map(([, l]) => l))
      expect(pressed(g), `answer '${rule}'`).toEqual([label])
      unmount()
    }
  })

  it('reports the answer the operator taps', async () => {
    const changed = vi.fn()
    renderPanel({ scaleShrink: true, scaleFitRule: 'scaled', onScaleFitRuleChange: changed })
    const g = await screen.findByRole('group', { name: GROUP })
    fireEvent.click(within(g).getByRole('button', { name: EN['settings.workspace.scale.fit.off'] }))
    expect(changed).toHaveBeenLastCalledWith('classic')
    fireEvent.click(within(g).getByRole('button', { name: EN['settings.workspace.scale.fit.auto'] }))
    expect(changed).toHaveBeenLastCalledWith('scaled')
  })

  it('sits inside the UI scale row, which Text size still follows', async () => {
    renderPanel({ scaleShrink: true, scaleFitRule: 'scaled', onScaleFitRuleChange: () => {} })
    const g = await screen.findByRole('group', { name: GROUP })
    const field = g.closest('.settings-field')!
    expect(field.querySelector('.settings-label')?.textContent).toBe(EN['settings.workspace.scale.label'])
  })

  it('is not offered with a pinned scale, which the rule never touches', async () => {
    renderPanel({ scaleMode: 100, scaleShrink: true, scaleFitRule: 'scaled', onScaleFitRuleChange: () => {} })
    await screen.findByRole('group', { name: EN['settings.workspace.scale.aria'] }) // positive control
    expect(screen.queryByRole('group', { name: GROUP })).toBeNull()
  })

  it('is not offered where the rule cannot apply (no answer to show) or by a host that does not wire it', async () => {
    const { unmount } = renderPanel({ scaleShrink: true, onScaleFitRuleChange: () => {} })
    await screen.findByRole('group', { name: EN['settings.workspace.scale.cap.aria'] }) // positive control
    expect(screen.queryByRole('group', { name: GROUP })).toBeNull()
    unmount()
    renderPanel({ scaleShrink: true, scaleFitRule: 'scaled' })
    await screen.findByRole('group', { name: EN['settings.workspace.scale.cap.aria'] })
    expect(screen.queryByRole('group', { name: GROUP })).toBeNull()
  })
})

const SHRINK = EN['settings.workspace.scale.shrink.label']
const SHRINK_CHIPS = [EN['settings.workspace.scale.shrink.off'], EN['settings.workspace.scale.shrink.on']]

describe('Settings ▸ Workspace ▸ UI scale: Shrink to fit', () => {
  it('shows Off and On under Auto, pressing the one in force', async () => {
    for (const [on, label] of [
      [false, SHRINK_CHIPS[0]],
      [true, SHRINK_CHIPS[1]],
    ] as const) {
      const { unmount } = renderPanel({ scaleShrink: on, onScaleShrinkChange: () => {} })
      const g = await screen.findByRole('group', { name: SHRINK })
      expect(within(g).getAllByRole('button').map((b) => b.textContent)).toEqual(SHRINK_CHIPS)
      expect(pressed(g), `shrink ${on}`).toEqual([label])
      expect(g.closest('.settings-field')?.querySelector('.settings-label')?.textContent).toBe(
        EN['settings.workspace.scale.label'],
      )
      unmount()
    }
  })

  it('the Auto hint says what Auto does in each case: lays out at 100 % when off, fits by shrinking when on', async () => {
    const offHint = EN['settings.workspace.scale.auto.hint.noShrink'].split('{{')[0]
    const { unmount } = renderPanel({ scaleShrink: false, onScaleShrinkChange: () => {} })
    await screen.findByRole('group', { name: SHRINK })
    expect(screen.getByText((c) => c.startsWith(offHint))).toBeTruthy()
    expect(screen.queryByText((c) => c.startsWith('Fits the whole interface'))).toBeNull()
    unmount()
    renderPanel({ scaleShrink: true, onScaleShrinkChange: () => {} })
    await screen.findByRole('group', { name: SHRINK })
    expect(screen.queryByText((c) => c.startsWith(offHint))).toBeNull()
    expect(screen.getByText((c) => c.startsWith('Fits the whole interface'))).toBeTruthy()
  })

  it('reports the choice the operator taps', async () => {
    const changed = vi.fn()
    renderPanel({ scaleShrink: false, onScaleShrinkChange: changed })
    const g = await screen.findByRole('group', { name: SHRINK })
    fireEvent.click(within(g).getByRole('button', { name: SHRINK_CHIPS[1] }))
    expect(changed).toHaveBeenLastCalledWith(true)
    fireEvent.click(within(g).getByRole('button', { name: SHRINK_CHIPS[0] }))
    expect(changed).toHaveBeenLastCalledWith(false)
  })

  it('hides the scaled-display answer while it is off in a window 1280 wide or more, and shows it once it is on', async () => {
    setWidth(1366)
    const base = { scaleFitRule: 'scaled' as const, onScaleFitRuleChange: () => {}, onScaleShrinkChange: () => {} }
    const { unmount } = renderPanel({ ...base, scaleShrink: false })
    await screen.findByRole('group', { name: SHRINK }) // positive control
    expect(screen.queryByRole('group', { name: GROUP })).toBeNull()
    unmount()
    renderPanel({ ...base, scaleShrink: true })
    await screen.findByRole('group', { name: GROUP })
  })

  it('shows the scaled-display answer with it off in a window under 1280 wide, where the rule is live', async () => {
    // Under 1280 wide Auto shrinks with Shrink to fit off too, so the scaled rule and its one-time
    // prompt run there: the answer must stay reachable (1200×800 at 125 % offers 80 against 85).
    setWidth(1200)
    renderPanel({ scaleShrink: false, scaleFitRule: 'scaled', onScaleFitRuleChange: () => {}, onScaleShrinkChange: () => {} })
    await screen.findByRole('group', { name: GROUP })
  })

  it('is not offered with a pinned scale, or by a host that does not wire it', async () => {
    const { unmount } = renderPanel({ scaleMode: 100, scaleShrink: false, onScaleShrinkChange: () => {} })
    await screen.findByRole('group', { name: EN['settings.workspace.scale.aria'] }) // positive control
    expect(screen.queryByRole('group', { name: SHRINK })).toBeNull()
    unmount()
    renderPanel({ scaleShrink: false })
    await screen.findByRole('group', { name: EN['settings.workspace.scale.cap.aria'] })
    expect(screen.queryByRole('group', { name: SHRINK })).toBeNull()
  })
})
