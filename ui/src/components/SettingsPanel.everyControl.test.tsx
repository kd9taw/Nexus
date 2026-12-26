// @vitest-environment jsdom
//
// EVERY CONTROL IN SETTINGS, CHANGED BY ITSELF, IS SEEN AS THE OPERATOR'S CHANGE. The page saves what differs from the
// station only once its own control said an operator changed it (`markDirty`): one that puts its value in the form and
// says nothing shows the new value, saves nothing and names nothing as Settings closes. Two halves: a walk that opens
// every page and uses each list, switch and box on it, those that only then appear too; and, for what one made-up
// station never draws, every place in the source that changes the form.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { findPageRow } from './settingsPages.testkit'
import { openSettled } from './settingsSave.testkit'
import { SettingsPanel } from './SettingsPanel'
import { pushToast } from '../toast'
import { SETTINGS_TABS } from '../settings/registry'
import type { FeaturesApi } from '../useFeatures'
import type { Settings } from '../types'
import defaultSettings from './__fixtures__/defaultSettings.json'

vi.setConfig({ testTimeout: 60_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => (spies[name] ??= vi.fn(() => Promise.resolve(null)))
  return { spies, get }
})
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return Object.fromEntries(Object.keys(actual).map((n) => [n, typeof actual[n] === 'function' ? api.get(n) : actual[n]]))
})
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()) }))

// The page's form, the copy the station has, and whether an operator changed it, as the real rule is handed them.
type Args = { formRef: { current: Settings | null }; baseline: { current: Settings | null }; edited: { current: boolean } }
const page = vi.hoisted(() => ({ args: null as unknown }))
vi.mock('../settings/useSaving', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../settings/useSaving')>()
  return { ...actual, useSaving: (args: never) => ((page.args = args), actual.useSaving(args)) }
})

const RADIO = {
  id: 0, name: 'FTDX10', enabled: true, serialPort: 'COM3', baud: 38400, rigModel: 1042, rigModelName: 'Yaesu FTDX10',
  rigConn: 'serial', rigAddr: '', rigctldPort: 4532, rotctldPort: 4533, icomNativeCat: false, audioIn: 'in-0', audioOut: 'out-0',
  txLevel: 1, rxGain: 1, pttMethod: 'cat', rotatorModel: 0, rotatorPort: '', rotatorBaud: 9600, rotatorHost: '',
  nativeScope: 'auto', bands: [], flexRadioIp: '', flexNativePan: false, flexNativeAudio: false,
}
let station: Record<string, unknown> = {}
const features = { enabled: () => true, setEnabled: vi.fn(), all: () => [], profile: 'full', setProfile: vi.fn(), applyProfiles: vi.fn(), toggle: vi.fn(), applyProfile: vi.fn() } as unknown as FeaturesApi

function openOn(held: Partial<Settings> = {}) {
  station = structuredClone({ ...defaultSettings, ...RADIO, mycall: 'KD9TAW', mygrid: 'EN52', activeRadio: 0, radios: [RADIO], band: '20m', dialMhz: 14.074, ...held })
  return render(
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
}
Element.prototype.scrollIntoView = () => {}

beforeEach(() => {
  localStorage.clear()
  vi.mocked(pushToast).mockClear()
  for (const spy of Object.values(api.spies)) {
    spy.mockReset()
    spy.mockResolvedValue(null)
  }
  for (const name of ['getRigModels', 'getAllRigModels', 'getSerialPorts', 'getSerialPortsDetailed', 'getBandPlan', 'getPortlessRigModels', 'contestWindows', 'getCredentialsStatus', 'getConnectionLog', 'detectRigs', 'getAssistanceJournal', 'getCatCwUnprovenRigModels', 'getCatCwNoMorseRigModels', 'getPttMicDataRigModels', 'getDxccEntityNames']) {
    api.get(name).mockResolvedValue([])
  }
  api.get('appVersion').mockResolvedValue('1.27.0')
  api.get('getAudioDevices').mockResolvedValue({ input: ['in-0', 'in-1'].map((name) => ({ name, label: name })), output: ['out-0', 'out-1'].map((name) => ({ name, label: name })) })
  api.get('getSettings').mockImplementation(async () => structuredClone(station))
  api.get('setSettings').mockImplementation(async (s: Record<string, unknown>) => {
    station = structuredClone(s)
    return {}
  })
})
afterEach(cleanup)

const rest = () => act(() => new Promise((r) => setTimeout(r, 30)))
const openTab = async (id: string) => {
  fireEvent.click(await findPageRow(SETTINGS_TABS.find((x) => x.id === id)!.label))
  await rest()
}

describe('the CTCSS tone, changed and nothing else', () => {
  const tone = () => [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === '88.5'))!
  it('is saved, and Undo puts the old one back', async () => {
    openOn({ phoneMode: 'fm', ctcssToneHz: 100 })
    await openTab('phone')
    fireEvent.change(tone(), { target: { value: '88.5' } })
    await rest()
    expect(station.ctcssToneHz).toBe(88.5)
    expect(document.querySelector('.settings-saveline')!.textContent).toContain('88.5')
    fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Undo')!)
    await rest()
    expect(station.ctcssToneHz).toBe(100)
  })
  it('refused by the station, it is named as Settings closes', async () => {
    const { unmount } = openOn({ phoneMode: 'fm', ctcssToneHz: 100 })
    await openTab('phone')
    api.get('setSettings').mockRejectedValue('the disk is full')
    fireEvent.change(tone(), { target: { value: '88.5' } })
    await rest()
    unmount()
    await rest()
    expect(vi.mocked(pushToast).mock.calls.join('\n')).toMatch(/CTCSS/)
  })
})

/** Settings kept by a command of their own as the control is used, so the page has nothing to save: not a change of
 *  the form's. */
const OWN: string[] = ['satVfoMap']

/** Use every control of the open page; answers what was used, and each setting changed with nobody told. */
function walk(): { used: string[]; silent: string[] } {
  const form = document.querySelector('form.settings-form')!
  const used: string[] = []
  const silent = new Set<string>()
  const seen = new Set<string>()
  const idOf = (el: Element) => {
    const at = el.closest('.settings-field')?.querySelector('.settings-label')?.textContent ?? el.getAttribute('aria-label') ?? el.closest('label')?.textContent ?? ''
    const all = [...(el.closest('.settings-field') ?? form).querySelectorAll(el.tagName)]
    return `${el.closest('.settings-section')?.id ?? ''} · ${at.trim()} · ${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') ?? el.textContent!.slice(0, 20)} ${all.indexOf(el)}`
  }
  const CONTROLS = 'select, input:not([type=file]):not([type=password]), textarea, button[role=switch], button[role=radio], button[aria-pressed]'
  const fresh = () => [...form.querySelectorAll<HTMLInputElement>(CONTROLS)].filter((el) => !el.disabled && !el.closest('.settings-tabs') && !seen.has(idOf(el)))
  const use = (id: string, doIt: () => void) => {
    const args = page.args as Args
    const was = { ...args.formRef.current } as Record<string, unknown>
    args.edited.current = false
    doIt()
    const now = args.formRef.current as unknown as Record<string, unknown>
    const saved = args.baseline.current as unknown as Record<string, unknown>
    if (args.edited.current) return
    const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)
    for (const k of Object.keys(now)) if (differs(now[k], was[k]) && differs(now[k], saved[k]) && !OWN.includes(k)) silent.add(`${k}: ${id}`)
  }
  const visit = (depth: number) => {
    for (const el of fresh()) {
      const id = idOf(el)
      if (seen.has(id) || !el.isConnected) continue
      seen.add(id)
      used.push(id)
      const deeper = () => depth < 3 && visit(depth + 1)
      if (el instanceof HTMLSelectElement) {
        const first = (el as HTMLSelectElement).value
        for (const { value } of [...(el as HTMLSelectElement).options].filter((o) => o.value !== first && !o.disabled)) {
          if (!el.isConnected) break
          use(id, () => fireEvent.change(el, { target: { value } }))
          deeper()
        }
        if (el.isConnected) use(id, () => fireEvent.change(el, { target: { value: first } }))
      } else if (el.matches('button, [type=checkbox], [type=radio]')) {
        use(id, () => fireEvent.click(el))
        deeper()
        if (el.isConnected) use(id, () => fireEvent.click(el))
      } else {
        const first = el.value
        const next = el.type === 'color' ? '#123456' : el.type === 'date' ? '2026-01-02' : el.type === 'time' ? '01:02' : /^(number|range)$/.test(el.type) ? String(Number(first || el.min || 0) + (Number(el.step) || 1) * (first !== '' && first === el.max ? -1 : 1)) : `${first}7`
        // Typed, and left: a box that keeps its letters to itself hands them over as it is left.
        use(id, () => {
          fireEvent.focus(el)
          fireEvent.change(el, { target: { value: next } })
          fireEvent.keyUp(el, { key: '7' })
          fireEvent.blur(el)
        })
        deeper()
      }
    }
  }
  visit(0)
  return { used, silent: [...silent] }
}

describe('every control on every page', () => {
  it.each(SETTINGS_TABS.map((x) => x.id))('%s', async (id) => {
    openOn()
    await openTab(id)
    openSettled()
    document.querySelectorAll<HTMLElement>('.service-line[aria-expanded=false]').forEach((x) => fireEvent.click(x))
    await rest()
    const { used, silent } = walk()
    expect(document.querySelector('form.settings-form')).not.toBeNull()
    // Not a walk of an empty page: the smallest, My station, has one.
    expect(used.length).toBeGreaterThan(id === 'home' ? 0 : 2)
    expect(silent).toEqual([])
  })
})

// THE SOURCE. A control drawn only for one radio, one computer or one answer of the station is not on the pages above.
// Every place that changes the form either says the operator did (`markDirty`, or `update…`, which does) in the same
// function, or stands here with the reason there is nothing to save.
const SAVED = 'a command of its own saves it: the form only shows it'
const STATION = 'what the station has, taken onto the page: no change of the operator\'s'
const BACK = 'put back as the station has it'
const SENT = 'its own press saves it, with everything it changed'
const SILENT: Record<string, string> = {
  'SettingsAppTab.tsx toggleBetaUpdates ×2': SAVED,
  'SettingsAppTab.tsx toggleLaunchAtLogin': SAVED,
  'SettingsContestingTab.tsx <CustomContestActions onDeleted>': BACK,
  'SettingsContestingTab.tsx joinFoundEvent': SAVED,
  'SettingsLogbookTab.tsx resetLogbookColumns': SAVED,
  // The typed value said so already (`onValue`); this only keeps the low edge under the high one.
  'SettingsPanel.tsx <DraftNumberInput onBlur> ×2': 'the box said so as it was typed in',
  'SettingsPanel.tsx <RadioSetupWizard onFinished>': SAVED,
  // The calls the auto-responder never answers.
  'SettingsPanel.tsx <input onBlur>': SAVED,
  'SettingsPanel.tsx adoptSaved': SAVED,
  'SettingsPanel.tsx adoptStoredRadioFields': STATION,
  'SettingsPanel.tsx checked': BACK,
  'SettingsPanel.tsx handleAutoTestPorts': SENT,
  'SettingsPanel.tsx handleSetExperience': SAVED,
  'SettingsPanel.tsx handleSetSwitchPolicy ×2': SAVED,
  'SettingsPanel.tsx osnStaysOn': BACK,
  'SettingsPanel.tsx persistRadioForm': STATION,
  'SettingsPanel.tsx putBack': BACK,
  'SettingsPanel.tsx reloadRadios': STATION,
  'SettingsPanel.tsx sendList': SAVED,
  'SettingsPanel.tsx takePage': STATION,
  'SettingsPanel.tsx turnOffWithChecklist': SENT,
  // The load, the live Drive, and the contest that runs.
  'SettingsPanel.tsx useEffect ×3': STATION,
  'SettingsSatellitesTab.tsx setSatVfoMap': SAVED,
}
const MARKS = /^(markDirty|update|updateNum|updateBool|updateNullableNum)$/

/** Each function that changes the form and does not say so: `<file> <function>`, with how often where it is not once. */
function silentWriters(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const out: string[] = []
  /** The function it stands in: the named one of the page, or the control's own handler. */
  const owner = (n: ts.Node): [string, ts.Node] => {
    for (let at = n.parent; at; at = at.parent) {
      if (ts.isFunctionDeclaration(at)) break
      if (!ts.isArrowFunction(at) && !ts.isFunctionExpression(at)) continue
      if (ts.isVariableDeclaration(at.parent)) return [at.parent.name.getText(), at]
      if (ts.isJsxExpression(at.parent) && ts.isJsxAttribute(at.parent.parent)) {
        const tag = at.parent.parent.parent.parent as ts.JsxOpeningLikeElement
        return [`<${tag.tagName.getText()} ${at.parent.parent.name.getText()}>`, at]
      }
      if (ts.isCallExpression(at.parent) && at.parent.expression.getText() === 'useEffect') return ['useEffect', at]
    }
    return ['?', n]
  }
  const walkSource = (n: ts.Node) => {
    if (ts.isCallExpression(n) && n.expression.getText() === 'setForm') {
      const [name, fn] = owner(n)
      let says = false
      const look = (m: ts.Node) => {
        if (ts.isCallExpression(m) && MARKS.test(m.expression.getText())) says = true
        ts.forEachChild(m, look)
      }
      look(fn)
      if (!says) out.push(`${file} ${name}`)
    }
    ts.forEachChild(n, walkSource)
  }
  walkSource(source)
  return [...new Set(out)].map((w) => {
    const n = out.filter((x) => x === w).length
    return n > 1 ? `${w} ×${n}` : w
  })
}

describe('every place in the source that changes the form', () => {
  const dir = resolve(__dirname)
  const files = readdirSync(dir).filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
  it('says an operator changed it, or is listed here with the reason', () => {
    const texts = files.map((f) => [f, readFileSync(resolve(dir, f), 'utf8')] as const).filter(([, x]) => /\bsetForm\(/.test(x) && /Settings \| null/.test(x))
    expect(texts.length).toBeGreaterThan(10)
    expect(texts.flatMap(([f, x]) => silentWriters(f, x)).sort()).toEqual(Object.keys(SILENT).sort())
  })
  it('CONTROL: a control that says nothing is seen, and one that does is not', () => {
    const planted = (handler: string) => silentWriters('New.tsx', `export function New() { return <select onChange={(e) => { ${handler} }} /> }`)
    expect(planted('setForm((p) => ({ ...p, tone: 1 }))')).toEqual(['New.tsx <select onChange>'])
    expect(planted('markDirty(); setForm((p) => ({ ...p, tone: 1 }))')).toEqual([])
  })
})
