// The real app in real Chrome, for the redesign's probes (space, analog, perf): one server, one Chrome, a page per
// screen. Not a probe of its own.
//
// It serves the REAL app (index.html, main.tsx, App and every cockpit) with the app's own Vite config and src/api.ts
// swapped for probe/waterfalls-api.ts (with probe/aprsmap-api.ts appended), as alarmcell-probe and topbarnow-probe do: every export the stub does not
// answer answers `{}` (or `[]` on Phone and CW, whose boards read lists, and the zero of its declared type on Settings). The stub's snapshot takes a probe's own
// radio fields from `probe.radio` in storage (waterfalls-api.ts), which is how a probe puts a radio on the air.
// `server.ssrLoadModule` lets a probe read one of the app's own modules (src/analogFaces.ts) so a probe and its jsdom
// twin judge with one definition.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, createServer, preview } from 'vite'

export const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Every section turned on, so every screen draws (the features registry's ids). */
export const ALL_FEATURES = JSON.stringify({ profile: 'custom', enabled: { rtty: true, psk: true, sstv: true, js8: true, jtty: true, aprs: true, chat: true,
  fieldDay: true, connect: true, needed: true, spots: true, dxped: true, sats: true, memories: true, program: true, card: true, calendar: true, awards: true, stats: true, pota: true, mail: true } })

/** The stub that stands in for src/api.ts, as a Vite plugin (`swap`), and the file it is generated under (`STUB_API`,
 *  the caller deletes it). `tag` names that file. `stub`: a probe's own answers (exported functions, TypeScript),
 *  appended to the stub, each in place of the stub's own answer if it has one. */
export async function stubApi(tag, stub = '') {
  const REAL_API = join(UI, 'src', 'api.ts')
  const STUB_API = join(UI, 'probe', `__${tag}-api.ts`)
  const realSrc = await readFile(REAL_API, 'utf8')
  let stubSrc = await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')
  // Lists, not objects, on the screens whose readers iterate what the generated default answers (the dead-space
  // audit's harness did the same): POTA, Stats, Awards, APRS and Satellites crash on `{}`, and Mail's folder list does.
  const arrSeam = 'location.hash.match(/phone|cw/)'
  if (!stubSrc.includes(arrSeam)) throw new Error('realapp: waterfalls-api.ts no longer has the list-default seam')
  stubSrc = stubSrc.replace(arrSeam, 'location.hash.match(/phone|cw|pota|stats|awards|aprs|sats|mail/)')
  // APRS's answers, as the APRS map probe serves them (a small local net round the snapshot's grid): without them the
  // APRS screen crashes on the generated default.
  stubSrc += '\n' + (await readFile(join(UI, 'probe', 'aprsmap-api.ts'), 'utf8'))
  stubSrc += "\nexport async function resolveEntity(): Promise<any> { return 'United States' }\nexport async function qrzLookup(): Promise<any> { return null }\nexport async function getVoiceMessages(): Promise<any> { return [] }\n"
  // A launch with NEXUS_MAIL_DEV=1, the only one that shows the hidden Mail screen (src/useFeatures.ts), so the
  // probes that visit Mail (the shell's row of Stop TX) still reach it.
  stubSrc += '\nexport async function mailDev(): Promise<any> { return true }\n'
  // Satellites and Awards, which crash on the generated default and on waterfalls-api.ts's partial Journey: the hosted
  // page's captured Satellites answer (the birds and passes over its own grid), and a fresh log's whole Journey (level
  // 1, nothing climbed yet), so both screens draw.
  const journeySeam = 'export async function getJourney(): Promise<any> { return { firsts: [], feats: [], ladders: [] } }'
  if (!stubSrc.includes(journeySeam)) throw new Error('realapp: waterfalls-api.ts no longer has its partial getJourney')
  stubSrc = stubSrc.replace(journeySeam, '')
  const satellites = JSON.parse(await readFile(join(UI, 'src', 'remote-web', '__fixtures__', 'navigation-satellites.json'), 'utf8')).view
  const journey = { level: 1, xp: 0, xpIntoLevel: 0, xpForLevel: 100, totalQsos: 0, nextMilestone: null, firsts: [], ladders: [], collections: [], feats: [], bests: [],
    streak: { enabled: false, weeks: 0, activeThisWeek: false } }
  stubSrc += `\nexport async function getSatellites(): Promise<any> { return ${JSON.stringify(satellites)} }\nexport async function getJourney(): Promise<any> { return ${JSON.stringify(journey)} }\n`
  // The contests the station's rules offer and their value lists, as the station answers for the bundled rules
  // file (the fixture a Rust test holds to `list_contests`): without them no built-in contest is on any list.
  const contestTable = JSON.parse(await readFile(join(UI, 'src', 'features', '__fixtures__', 'contest-table.json'), 'utf8'))
  stubSrc += `\nexport async function listContests(): Promise<any> { return ${JSON.stringify(contestTable.contests)} }\nexport async function contestDomainLists(): Promise<any> { return ${JSON.stringify(contestTable.domains)} }\n`
  // Settings' data-file rows (the Logbook and Contests pages) format these four answers' counts and dates: `{}` crashes them.
  // The rules answer is a released (keyed) build's, so the probes that open Contesting draw its automatic-check switch.
  stubSrc += `
export async function getLotwUsersStatus(): Promise<any> { return { count: 214880, fetchedAt: 1795000000 } }
export async function getFccStatesStatus(): Promise<any> { return { count: 761204, fetchedAt: 1795000000, generated: '2026-11-18' } }
export async function getCtyStatus(): Promise<any> { return { count: 346, fetchedAt: 1795000000, generated: '2026-11-12', activeVer: 'VER20261112', installedVer: 'VER20261112' } }
export async function getFdRulesStatus(): Promise<any> { return { rulesYear: 2026, activeGenerated: '2026-05-01', installedGenerated: '2026-05-01', fetchedAt: 1795000000, keyed: true, autoCheck: true } }
`
  if (stub) {
    // A command the stub already answers (`getSatTrackStatus` → null) gives way to the probe's answer: one line, or
    // several up to the first line that is a lone `}` (the stub's own layout for a top-level function).
    for (const n of [...stub.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])) {
      const lines = stubSrc.split('\n')
      const at = lines.findIndex((l) => new RegExp(`^export (?:async )?function ${n}\\(`).test(l))
      if (at < 0) continue
      const end = lines[at].trimEnd().endsWith('}') ? at : lines.indexOf('}', at)
      if (end < 0) throw new Error(`realapp: the probe's stub answers ${n}, whose own answer in the stub has no closing line`)
      lines.splice(at, end - at + 1)
      stubSrc = lines.join('\n')
    }
    stubSrc += '\n' + stub
  }
  const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
  const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
  // A command that answers the snapshot answers the stub's, as txmeterspane-probe's stub does, so a click the probe
  // makes cannot blank the screen.
  const snapshotNames = new Set([...realSrc.matchAll(/^export (?:async )?function (\w+)\((?:(?!\nexport )[\s\S])*?\)\s*:\s*Promise<AppSnapshot>\s*\{/gm)].map((m) => m[1]))
  // On Settings, every other answer is the zero of its declared type (a list `[]`, a nullable `null`, a string `''`):
  // its Radio tab iterates the rig models and crashes on `{}`. Only there, so no other screen's probe changes. "There" is
  // the Settings route, or Settings opened from another screen (a gear, a deep link: the hash stays the screen's), which
  // the panel's own element on the page says: its first reads run once it is drawn.
  const declared = new Map([...realSrc.matchAll(/^export (?:async )?function (\w+)\((?:(?!\nexport )[\s\S])*?\)\s*:\s*Promise<((?:(?!\nexport )[^{])*?)>\s*\{/gm)].map((m) => [m[1], m[2].trim()]))
  const zeroOf = (n) => {
    const t = declared.get(n) ?? ''
    if (/\[\]$|^Array<|^ReadonlyArray</.test(t)) return '[]'
    if (/\|\s*null$|^null\s*\|/.test(t)) return 'null'
    return { string: "''", number: '0', boolean: 'false', void: 'undefined' }[t] ?? '{}'
  }
  const stubCode = stubSrc + `\nexport * from ${JSON.stringify(REAL_API)}\n` +
    names.filter((n) => !own.has(n)).map((n) => snapshotNames.has(n)
      ? `export async function ${n}(..._a: unknown[]): Promise<any> { return snapshot }`
      : `export async function ${n}(..._a: unknown[]): Promise<any> { return (globalThis as any).__DEFAULT_ARR ? [] : location.hash.startsWith('#settings') || document.querySelector('.settings-panel') ? ${zeroOf(n)} : {} }`).join('\n')
  const swap = {
    name: `${tag}-probe-api`, enforce: 'pre',
    async resolveId(source, importer, opts) {
      if (opts?.scan) return null
      if (source === STUB_API) return STUB_API
      if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
      const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
      return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
    },
    load(id) { return id === STUB_API ? stubCode : null },
  }
  await writeFile(STUB_API, `// generated by ui/probe/realapp.mjs for the ${tag} probe; deleted on exit\n`)
  return { swap, STUB_API }
}

/** Start Vite and Chrome, the app over `stubApi(tag, stub)` (deleted again by `stop`). `switches`: extra Chrome
 *  command-line switches (the manual's captures shut the network out with one). `production`: the app built and served
 *  as it ships, not by the development server, whose React runs every mount effect twice (main.tsx's strict mode): a
 *  contact kept for the log line is emptied by the second run there and kept in a shipped build. No `ssrLoadModule`.
 *  `plugins`: a probe's own Vite plugins, for a fault the app no longer makes by itself. */
export async function startApp(tag, { stub = '', switches = [], production = false, plugins = [] } = {}) {
  // Loaded here, so that a check with its own browser (ui/linux-budget) can use `stubApi` without remote/'s packages.
  const { chrome } = await import('../../remote/test/browser-runtime.mjs')
  const { swap, STUB_API } = await stubApi(tag, stub)
  const cacheDir = await mkdtemp(join(tmpdir(), `nexus-${tag}-probe-`))
  const swaps = [swap, ...plugins]
  const common = { root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn' }
  const listen = { host: '127.0.0.1', port: 0, strictPort: false }
  let server
  if (production) {
    const outDir = join(cacheDir, 'dist')
    process.chdir(UI) // the config names its pages from here
    await build({ ...common, plugins: swaps, build: { outDir, emptyOutDir: true, minify: false } })
    server = await preview({ ...common, build: { outDir }, preview: listen })
  } else {
    server = await createServer({ ...common, plugins: swaps, server: { ...listen, hmr: false } })
    await server.listen()
  }
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  const browser = await chrome(switches)

  /** A page of its own window (so its animation frames run) on `route`, at `size` (a probe/sizes.mjs entry), with
   *  fresh storage: the app's defaults plus `storage`. */
  async function openPage(route, size, storage = {}) {
    // A browser context of its own: pages run side by side (`pool`), and pages of one context share one origin's
    // storage, so one page's fresh storage would be another's mid-run.
    const { browserContextId } = await browser.call('Target.createBrowserContext', {})
    const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', newWindow: true, browserContextId })
    const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
    const call = (m, p) => browser.call(m, p, sessionId)
    const evaluate = async (expression) => {
      const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
      return r.result.value
    }
    const resize = (s) => call('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: s.scale, mobile: false })
    await resize(size)
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    // Tempo is the MSG workspace's screen; on 'dx' its route opens FT.
    const ls = { 'nexus.workspace': route === 'chat' ? 'msg' : 'dx', 'nexus.features.v1': ALL_FEATURES, 'tempo-theme': 'dark', 'nexus.locale': 'en', ...storage }
    await evaluate(`localStorage.clear(); ${Object.entries(ls).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
    await call('Page.navigate', { url: `${origin}/#${route}` })
    const close = async () => {
      await browser.call('Target.closeTarget', { targetId }).catch(() => {})
      await browser.call('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
    }
    /** The section App is showing (the view it persists for this window), or null before it has decided: a route the
     *  build does not have, or a section switched off, falls back to the landing, and a probe that measured that
     *  would be measuring the wrong screen. */
    const activeView = () => evaluate(`(() => { try { return localStorage.getItem('nexus.view') } catch { return null } })()`)
    return { call, evaluate, resize, close, activeView, sessionId }
  }

  /** `expr` evaluated until two reads ~`gapMs` apart agree (the app re-measures a frame or two after a resize), or
   *  the last read after ~`tries`. Null reads (the page not drawn yet) never count as agreeing. */
  async function settle(page, expr, tries = 80, gapMs = 150) {
    let last = null
    for (let i = 0; i < tries; i++) {
      await sleep(i < 2 ? 300 : gapMs)
      const m = await page.evaluate(expr).catch(() => null)
      if (m == null) continue
      const k = JSON.stringify(m)
      if (k === last) return m
      last = k
    }
    return last ? JSON.parse(last) : null
  }

  async function stop() {
    await browser.stop()
    await server.close()
    await rm(cacheDir, { recursive: true, force: true })
    await rm(STUB_API, { force: true })
  }
  return { origin, server, browser, openPage, settle, stop }
}

/** Run `jobs` through `n` workers: each job is an async function, results in job order. */
export async function pool(jobs, n) {
  const out = new Array(jobs.length)
  let next = 0
  const worker = async () => { for (let i = next++; i < jobs.length; i = next++) out[i] = await jobs[i]() }
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, worker))
  return out
}
