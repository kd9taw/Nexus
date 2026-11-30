// THE TRANSMIT SEAM: PANEL CODE CANNOT REACH A TRANSMIT COMMAND.
//
// Every backend call goes through one module (src/api.ts). The calls that key, arm, tune, send or stop a
// transmitter are the ones the rule in features/boards/txApi.testkit names (`isTransmitCall`: a rule over
// the whole api module plus a reviewed list, so a new `fooTx` joins it with no edit). THE SEAM: only the
// frame's own chrome (a cockpit, its strip, its dock, the shell's TX cluster, App) may import one of those
// names. No module a registered panel can reach at run time imports one.
//
// WHAT THIS FILE COMPUTES
//   · It walks the run-time import graph (features/widgets/importGraph.testkit: static imports that are not
//     type-only, re-exports, dynamic imports) from the widget registry and from the widget view, which
//     together import every placeable panel's component and every box body, and stops at the api module.
//   · It fails on any reachable module that imports a transmit-capable name from the api module, takes the
//     api module whole (a namespace import would reach every call by any name), reaches the backend without
//     the api module, or holds a dynamic import it cannot read.
//   · A SENDER GETS ITS ONE HANDLER FROM ITS OWN FRAME, AND ONLY THAT WAY. The widgets that may start a
//     transmission (features/boards/frames `FRAME_SENDERS`) are handed the handler by the context of the
//     frame they stand in (SENDER_CONTEXTS below, each named with the handler it carries), built by the
//     cockpit, which is frame chrome and is NOT reachable from here. So the contexts are on the graph, the
//     cockpits and the api's transmit calls are not, and outside its frame a sender has no handler at all.
//   · THE SETTINGS RECORD IS A TRANSMIT SURFACE TOO. It holds the transmit gate's own keys (the licence class,
//     the watchdog, the PTT method, the power limits, the beacon, the JS8 auto-reply, the macros), and
//     `setSettings` writes the whole record. So `setSettings` is transmit-capable here, the settings seam
//     (settings/patch) is a boundary like the api module, and the ONE module a panel may reach it through is
//     the panel-side writer (settings/panelSettings), which writes an allow-list of keys and no other.
//   · WHAT IS TRANSMIT-CAPABLE IS EXHAUSTIVE: every api function is classified one way or the other
//     (features/boards/txApi.classified.test.ts), so a new one cannot be on the safe side unread.
//   · THE ON-GRAPH CASES ARE NAMED, EACH WITH WHY (`REVIEWED_ON_GRAPH`): a module a panel reaches that imports
//     a transmit-capable call, read and kept, with the widgets it stands in and where those may stand. A new
//     one is red; one that is no longer there is red too.
//   · It is shown to FIRE: pointed at frame chrome, the same reading finds the transmit calls it imports, and
//     a planted import of each call a name alone would miss is caught.
//
// WHAT IT DOES NOT COMPUTE. What an element a cockpit builds and hands its board holds: those panes are
// the cockpit's own JSX, and what they DRAW is read by the render sweeps (registry.test.tsx,
// features/boards/boards.safety.test.tsx), which also hold every transmit-capable api call at zero while
// a board is drawn and pressed. This file is the static half: what panel code could call at all.
import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { TX_CALLS_REVIEWED, isTransmitCall } from '../boards/txApi.testkit'
import { reachableFrom, readModule, type ModuleInfo } from './importGraph.testkit'
import { PLACEABLE } from './placeable.manifest'
import { PANEL_TX_REVIEWED } from '../boards/txReviewed.testkit'
import { PANEL_SETTINGS_KEYS } from '../../settings/panelSettings'

const SRC = resolve(process.cwd(), 'src')
const at = (rel: string) => resolve(SRC, rel)
const rel = (file: string) => file.slice(SRC.length + 1)
const API = at('api.ts')
/** The settings seam: it writes the whole settings record. A boundary like the api module. */
const SETTINGS_SEAM = at('settings/patch.ts')
/** The one module a panel may reach the settings seam through: an allow-list of keys (see its header). */
const PANEL_SETTINGS = at('settings/panelSettings.ts')

/** Where every placeable panel's code starts: the registry (both source lists, each entry's component, the
 *  box bodies' registry) and the view every host draws a widget through. */
const ROOTS = [at('features/widgets/registry.ts'), at('features/widgets/WidgetView.tsx')]

/** The frames' sender contexts: the one way a sender is handed its handler, and the handler's name. */
const SENDER_CONTEXTS: ReadonlyArray<[file: string, carries: string]> = [
  ['features/widgets/ft/ftFrame.tsx', 'FtFrameActions.onCall: work a decoded station (FT)'],
  ['features/widgets/digital/digitalFrame.tsx', 'the cockpit\'s own element for each pane, built with its handlers (Tempo, JS8)'],
  ['features/widgets/radio/radioFrame.tsx', 'the cockpit\'s own element for each pane (Phone and CW have no sender)'],
]

/** Frame chrome: the modules that key, arm, tune, send and stop. None may be on a panel's graph. */
const FRAME_CHROME = [
  'App.tsx',
  'components/OperateCockpit.tsx',
  'components/PhoneCockpit.tsx',
  'components/CwCockpit.tsx',
  'components/RttyCockpit.tsx',
  'components/PskCockpit.tsx',
  'components/JttyCockpit.tsx',
  'components/Js8Cockpit.tsx',
  'components/AprsCockpit.tsx',
  'components/SstvView.tsx',
  'components/TxPanel.tsx',
  'components/FtDock.tsx',
  'components/VoiceKeyer.tsx',
  'components/CockpitTxStrip.tsx',
]

/** Reachable modules that read the window's backend object without the api module, each reviewed: none calls it. */
const BACKEND_READS_REVIEWED: ReadonlyArray<[file: string, why: string]> = [
  ['useScale.ts', 'asks only whether this is the desktop app (to pick a zoom rule)'],
  ['useTheme.ts', 'asks only whether this is the desktop app on Windows (the title bar\'s colour)'],
  ['features/iotaGroups.ts', 'listens for the island list\'s refresh event'],
  ['remote-native/stream-input.ts', 'listens for the watched-stream event'],
]

/** The on-graph cases, read and kept (features/boards/txReviewed.testkit: the list the safety tests share). */
const REVIEWED_ON_GRAPH = PANEL_TX_REVIEWED.map((r) => ({ ...r, imports: r.calls }))

interface Breach {
  file: string
  what: string
  via: string[]
}

/** What one module takes that could transmit: the reading the sweep and its control share. */
function breachesOf(info: ModuleInfo): string[] {
  const out: string[] = []
  for (const imp of info.imports) {
    if (imp.spec === '') out.push('a dynamic import whose target cannot be read')
    // The settings seam, from anywhere but the panel-side writer: the whole settings record.
    if (imp.file === SETTINGS_SEAM && info.file !== PANEL_SETTINGS) out.push('imports the settings seam (settings/patch), which writes the whole settings record')
    if (imp.file !== API) continue
    if (imp.whole) out.push(`takes the api module whole${imp.namespace ? ` (as ${imp.namespace})` : ''}`)
    for (const name of imp.names.filter(isTransmitCall)) out.push(`imports ${name} from the api module`)
  }
  // The backend, called without the api module: `invoke(…)` on the window's own object.
  if (info.file !== API && /\binvoke\b/.test(info.text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''))) out.push('calls the backend without the api module (invoke)')
  return out
}

const graph = reachableFrom(ROOTS, new Set([API, SETTINGS_SEAM]))
/** The boundaries themselves are not panel code: they are what the walk stops at. */
const BOUNDARY = new Set([API, SETTINGS_SEAM])
const reviewed = (file: string, what: string) => REVIEWED_ON_GRAPH.some((r) => r.file === file && r.imports.some((n) => what === `imports ${n} from the api module`))

describe('the transmit seam: no placeable panel\'s code can reach a transmit command', () => {
  it('reads a graph worth reading: the registry\'s panels, their panes and the api module at its edge', () => {
    expect(graph.size, 'the walk found almost nothing: every check below would be reading nothing').toBeGreaterThan(200)
    expect(graph.has(API), 'no panel module imports the api module at all: the walk is not following imports').toBe(true)
    for (const must of ['features/widgets/cockpitWidgets.ts', 'features/widgets/ft/FtWidgets.tsx', 'features/widgets/radio/radioWidgetEntries.ts', 'features/widgets/digital/digitalWidgets.ts', 'features/sharedPanes.ts', 'components/connect/panes.tsx']) {
      expect(graph.has(at(must)), must).toBe(true)
    }
  })

  it('no module a panel can reach imports a transmit-capable call, takes the api whole, or calls the backend by itself', () => {
    const breaches: Breach[] = []
    for (const [file, { info, via }] of graph) {
      if (BOUNDARY.has(file)) continue
      for (const what of breachesOf(info)) if (!reviewed(rel(file), what)) breaches.push({ file: rel(file), what, via: via.map(rel) })
    }
    expect(breaches).toEqual([])
  })

  it('the reviewed on-graph cases are exactly the ones on the graph: each still imports what it names, and nothing more', () => {
    for (const r of REVIEWED_ON_GRAPH) {
      expect(graph.has(at(r.file)), `${r.file} is no longer reachable from a panel: take it off the list`).toBe(true)
      const found = breachesOf(readModule(at(r.file)))
      expect(found.sort(), r.file).toEqual(r.imports.map((n) => `imports ${n} from the api module`).sort())
      expect(r.why.length, r.file).toBeGreaterThan(40)
      for (const w of r.widgets) {
        const line = PLACEABLE.find((e) => e.id === w)
        expect(line, `${r.file}: "${w}" is not a placeable panel`).toBeDefined()
        expect(line!.transmits, `${w} is a sender`).toBe('never')
        if (r.neverFree) expect(line!.frames !== 'any' && !line!.frames.includes('free'), `${w} may stand on a free board`).toBe(true)
      }
    }
  })

  it('a panel reaches the settings only through the panel-side writer and its allow-list', () => {
    const importers = [...graph.values()].filter(({ info }) => info.imports.some((i) => i.file === SETTINGS_SEAM)).map(({ info }) => rel(info.file))
    expect(importers).toEqual(['settings/panelSettings.ts'])
    // …and no reachable module takes `setSettings` or `getSettings`' writing twin from the api module itself.
    const writers = [...graph.values()].filter(({ info }) => !BOUNDARY.has(info.file) && info.imports.some((i) => i.file === API && i.names.some((n) => ['setSettings', 'resetSettings', 'importSettingsBundle'].includes(n)))).map(({ info }) => rel(info.file))
    expect(writers).toEqual([])
    expect(PANEL_SETTINGS_KEYS.length).toBeGreaterThan(0)
  })

  it('no frame chrome is on a panel\'s graph: a panel cannot import a cockpit, a strip or a dock', () => {
    // Each named file exists (a renamed one would otherwise pass by not being found).
    expect(FRAME_CHROME.filter((f) => !existsSync(at(f)))).toEqual([])
    expect(FRAME_CHROME.filter((f) => graph.has(at(f)))).toEqual([])
  })

  it('a sender is handed its handler by its own frame\'s context, which is on the graph and carries no command itself', () => {
    for (const [file, carries] of SENDER_CONTEXTS) {
      expect(graph.has(at(file)), `${file} (${carries})`).toBe(true)
      expect(breachesOf(readModule(at(file))), file).toEqual([])
      // A context module is data and a provider: it imports no component that could carry a call for it.
      expect(readModule(at(file)).imports.filter((i) => i.file === API), file).toEqual([])
    }
  })

  it('the modules that read the window\'s backend object are the reviewed ones, and none calls it', () => {
    const reads = [...graph.keys()].filter((f) => f !== API && /__TAURI/.test(graph.get(f)!.info.text)).map(rel).sort()
    expect(reads).toEqual(BACKEND_READS_REVIEWED.map(([f]) => f).sort())
  })
})

describe('the reading fires on frame chrome (control)', () => {
  it('finds the transmit calls the FT cockpit, the Phone cockpit and the pop-out window import', () => {
    const found = (f: string) => breachesOf(readModule(at(f))).join(' | ')
    expect(found('components/OperateCockpit.tsx')).toMatch(/imports \w+ from the api module/)
    expect(found('components/PhoneCockpit.tsx')).toMatch(/imports \w+ from the api module/)
    expect(found('DetachedPanel.tsx')).toMatch(/imports haltTx from the api module/)
    expect(found('DetachedPanel.tsx')).toMatch(/imports callStation from the api module/)
  })

  it('walking from frame chrome reaches what a panel must not: the same walk, pointed the other way', () => {
    const chrome = reachableFrom([at('DetachedPanel.tsx')], new Set([API]))
    const names = new Set<string>()
    for (const { info } of chrome.values()) for (const imp of info.imports) if (imp.file === API) for (const n of imp.names.filter(isTransmitCall)) names.add(n)
    for (const n of ['haltTx', 'setTxEnabled', 'setTune', 'callStation', 'overrideNextTx']) expect(names.has(n), n).toBe(true)
  })

  it('FIRES: a planted import of each call a name alone would miss is caught, and so is the settings seam', () => {
    const planted = (spec: string, file: string, names: string[]): ModuleInfo => ({ file: at('features/widgets/ft/Planted.tsx'), text: '', imports: [{ file, spec, names, whole: false }] })
    for (const n of ['setRfPower', 'setRigFunc', 'js8AnswerReply', 'setBothOffsets', 'rttySetAuto', 'confirmSatUplink', 'ampCommand', 'rttySetLatched', 'pskSetLatched', 'setSettings', 'setLicenseClass', 'haltTx']) {
      expect(breachesOf(planted('../../../api', API, [n])), n).toEqual([`imports ${n} from the api module`])
    }
    expect(breachesOf(planted('../../../settings/patch', SETTINGS_SEAM, ['patchSettings']))).toEqual(['imports the settings seam (settings/patch), which writes the whole settings record'])
    // A read, and moving the rig, are not caught.
    expect(breachesOf(planted('../../../api', API, ['getSettings', 'setFrequency', 'workSpot']))).toEqual([])
    // A reviewed case covers its own file and its own call, and no other.
    expect(reviewed('components/SplitControl.tsx', 'imports setSplit from the api module')).toBe(true)
    expect(reviewed('components/SplitControl.tsx', 'imports haltTx from the api module')).toBe(false)
    expect(reviewed('features/widgets/ft/RadioLine.tsx', 'imports setSplit from the api module')).toBe(false)
  })

  it('the rule names every call the reviewed list holds, and the plain ones', () => {
    for (const [name] of TX_CALLS_REVIEWED) expect(isTransmitCall(name), name).toBe(true)
    for (const name of ['haltTx', 'setTxEnabled', 'setTune', 'setPtt', 'startCq', 'qsoResend', 'sendCw']) expect(isTransmitCall(name), name).toBe(true)
    for (const name of ['getSnapshot', 'setFrequency', 'workSpot', 'getTxMeters']) expect(isTransmitCall(name), name).toBe(false)
  })
})
