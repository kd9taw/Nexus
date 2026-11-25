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
//   · It is shown to FIRE: pointed at frame chrome, the same reading finds the transmit calls it imports.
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

const SRC = resolve(process.cwd(), 'src')
const at = (rel: string) => resolve(SRC, rel)
const rel = (file: string) => file.slice(SRC.length + 1)
const API = at('api.ts')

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
    if (imp.file !== API) continue
    if (imp.whole) out.push(`takes the api module whole${imp.namespace ? ` (as ${imp.namespace})` : ''}`)
    for (const name of imp.names.filter(isTransmitCall)) out.push(`imports ${name} from the api module`)
  }
  // The backend, called without the api module: `invoke(…)` on the window's own object.
  if (info.file !== API && /\binvoke\b/.test(info.text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''))) out.push('calls the backend without the api module (invoke)')
  return out
}

const graph = reachableFrom(ROOTS, new Set([API]))

describe('the transmit seam: no placeable panel\'s code can reach a transmit command', () => {
  it('reads a graph worth reading: the registry\'s panels, their panes and the api module at its edge', () => {
    expect(graph.size, 'the walk found almost nothing: every check below would be reading nothing').toBeGreaterThan(200)
    expect(graph.has(API), 'no panel module imports the api module at all: the walk is not following imports').toBe(true)
    for (const must of ['features/widgets/cockpitWidgets.ts', 'features/widgets/ft/FtWidgets.tsx', 'features/widgets/radio/radioWidgets.ts', 'features/widgets/digital/digitalWidgets.ts', 'features/sharedPanes.ts', 'components/connect/panes.tsx']) {
      expect(graph.has(at(must)), must).toBe(true)
    }
  })

  it('no module a panel can reach imports a transmit-capable call, takes the api whole, or calls the backend by itself', () => {
    const breaches: Breach[] = []
    for (const [file, { info, via }] of graph) for (const what of breachesOf(info)) breaches.push({ file: rel(file), what, via: via.map(rel) })
    expect(breaches).toEqual([])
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

  it('the rule names every call the reviewed list holds, and the plain ones', () => {
    for (const [name] of TX_CALLS_REVIEWED) expect(isTransmitCall(name), name).toBe(true)
    for (const name of ['haltTx', 'setTxEnabled', 'setTune', 'setPtt', 'startCq', 'qsoResend', 'sendCw']) expect(isTransmitCall(name), name).toBe(true)
    for (const name of ['getSnapshot', 'setFrequency', 'workSpot', 'getTxMeters']) expect(isTransmitCall(name), name).toBe(false)
  })
})
