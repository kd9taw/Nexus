// @vitest-environment jsdom
//
// A CHANGE OF TAB LOSES NOTHING. A tab's sections are drawn only while the tab shows, so whatever a section file kept
// in itself would be gone on leaving it: a password typed and not stored yet, a sync still running. That state is the
// panel's, and these tests are what says so from the outside; the last one holds every section file to it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { render, screen, cleanup, fireEvent, waitFor, act, within } from '@testing-library/react'
import { pageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import { PANEL_FILES } from '../settings/panelSource.testkit'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'

vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Every export of `../api`, derived from the real module (the SettingsPanel.status pattern).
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
  enabled: {},
  isOn: () => true,
  profile: 'full',
} as unknown as FeaturesApi

beforeEach(() => {
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  for (const list of ['getRigModels', 'getAllRigModels', 'getSerialPortsDetailed', 'getBandPlan', 'getCredentialsStatus', 'getConnectionLog', 'detectRigs', 'contestWindows'])
    api.get(list).mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.27.0'))
  api.get('getSettings').mockImplementation(() =>
    Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', qrzUsername: 'KD9TAW' } as never),
  )
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

async function open() {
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
    />,
  )
  await screen.findByRole('tab', { name: 'You' })
}
const go = (name: string) => fireEvent.click(pageRow(name))
const card = (id: string) => document.getElementById(`settings-${id}`)!
/** Away to another tab, where the section is not drawn, and back. */
async function awayAndBack(tab: string, id: string) {
  go('You')
  await waitFor(() => expect(document.getElementById(`settings-${id}`)).toBeNull())
  go(tab)
  await waitFor(() => expect(card(id)).not.toBeNull())
}

describe('a change of tab', () => {
  it.each([
    ['Uploads and lookups', 'callbook'],
    ['Uploads and lookups', 'confirmations'],
  ])('keeps every password typed on %s and not stored yet', async (tab, id) => {
    await open()
    go(tab)
    await waitFor(() => expect(card(id)).not.toBeNull())
    const boxes = () => [...card(id).querySelectorAll<HTMLInputElement>('input[type="password"]')]
    expect(boxes().length, 'there are password boxes here').toBeGreaterThan(1)
    boxes().forEach((_, i) => fireEvent.change(boxes()[i], { target: { value: `typed ${i}` } }))
    const typed = boxes().map((b) => b.value)
    expect(typed).toEqual(typed.map((_, i) => `typed ${i}`))
    await awayAndBack(tab, id)
    expect(boxes().map((b) => b.value)).toEqual(typed)
  })

  it('keeps a frequency half typed in the working-frequency table', async () => {
    await open()
    go('FT8 and FT4')
    await waitFor(() => expect(card('working-frequencies')).not.toBeNull())
    const text = () => card('working-frequencies').querySelector<HTMLInputElement>('input')
    if (!text()) fireEvent.click(within(card('working-frequencies')).getByRole('button', { name: 'Add override' }))
    await waitFor(() => expect(text()).not.toBeNull())
    fireEvent.change(text()!, { target: { value: '14.0' } })
    await awayAndBack('FT8 and FT4', 'working-frequencies')
    expect(text()!.value).toBe('14.0')
  })

  it('keeps a lists fetch running, and shows its answer when it lands while the tab is away', async () => {
    let land = (_: unknown) => {}
    api.get('fetchLotwUsers').mockImplementation(() => new Promise((r) => { land = r }))
    await open()
    go('Logbook')
    await waitFor(() => expect(card('lotw-users')).not.toBeNull())
    const button = () => within(card('lotw-users')).getAllByRole<HTMLButtonElement>('button')[0]
    const idle = button().textContent
    fireEvent.click(button())
    await waitFor(() => expect(button().disabled).toBe(true))
    await awayAndBack('Logbook', 'lotw-users')
    expect(button().disabled, 'still running').toBe(true)
    go('You')
    await act(async () => land({ count: 7654321, fetchedAt: 1_790_000_000 }))
    go('Logbook')
    await waitFor(() => expect(button().textContent).toBe(idle))
    expect(button().disabled).toBe(false)
    expect(card('lotw-users').textContent?.replace(/\D/g, '')).toContain('7654321')
  })
})

describe('a section file', () => {
  /** A hook called in a section file is state or a subscription that ends with the tab. Comments are not read. */
  const hooksIn = (src: string) => src.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').match(/\buse[A-Z]\w*\s*(?:<[^()]*>)?\(/g) ?? []

  /** The front page sets nothing, so there is nothing typed to forget: it draws the checks StationHealth.tsx works
   *  out while Settings is open. */
  const READS_ONLY: Record<string, string[]> = { 'components/SettingsHomeTab.tsx': ['useId(', 'useContext('] }

  it('calls no hook: what it would keep is forgotten on leaving the tab', () => {
    const files = PANEL_FILES.filter((f) => /Tab\.tsx$/.test(f))
    expect(files.length).toBeGreaterThanOrEqual(17)
    for (const f of files) expect(hooksIn(readFileSync(resolve(process.cwd(), 'src', f), 'utf8')), f).toEqual(READS_ONLY[f] ?? [])
  })

  it('control: the check sees a hook, typed or not, and not a word that only starts like one', () => {
    expect(hooksIn('const [a, setA] = useState<string | null>(null)\nuseEffect(() => {})')).toHaveLength(2)
    expect(hooksIn('useInstead.length; const used = user(1)\n  // useState(1)\n{/* the `useTheme()` one */}')).toEqual([])
  })
})
