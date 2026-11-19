// THE CONTROL CENSUS HARNESS: renders the real App in jsdom on every section in every census fixture,
// opens every menu, dialog, tab and disclosure it can reach, and reads out each interactive control as
// one manifest entry: { section, state, role, name, shortcut, count }.
//
// What it guarantees:
//   · Every entry is a control the operator can reach: an element that takes input (button, link,
//     field, select, ARIA widget role, or anything in the tab order) that no `hidden`, `display:none`
//     or `visibility:hidden` ancestor removes. Its role and name are the ARIA ones (what a screen
//     reader announces and what `getByRole` finds), its shortcut is `aria-keyshortcuts`.
//   · Names and state labels carry no sample data: callsigns, grids, times, dates and measured
//     numbers are replaced (census.plan.ts `normalise`), so a key names the control, not the row.
//   · `state` is the fixture, then the surface the control lives on: `capable` for the screen at
//     rest, `capable › menu: Help`, `capable › dialog: Spot a callsign`, `capable › tab: Audio`,
//     `capable › open: More controls` (a disclosure), `capable › after: Edit <call>` (what a press
//     added in place), and one level down, `capable › tab: App › dialog: Reset all settings?`. A
//     surface reached by two routes is one state whose counts add up, so a control one route drops
//     changes the count.
//   · A crashed section never passes as a census: the run fails, naming the section and fixture.
//   · The same tree gives the same manifest: every timer is fake, the clock is fixed (CENSUS_NOW),
//     every fixture is data, the walk goes in document order, and entries are sorted on every field.
//   · A failure says what kind it is: MISSING is a control the operator lost (put it back; regenerate
//     only for an agreed removal), NEW and COUNT CHANGED and STATE RENAMED are regenerated. Exact
//     equality is this step's contract; from step 1 the check becomes "every entry present, or mapped
//     by a ledger row".
//
// What it walks, and what it cuts (said again in the manifest's own `notes`):
//   · Every control on the screen at rest is pressed once, except section switches, fields and links.
//     A control that repeats by name (each row's Edit, ⋯, card button) is pressed on its first row
//     only, so a list costs what one row costs.
//   · One level below: every control a menu, disclosure, tab or in-place change shows is pressed, and
//     the surface it opens is read; what it changes in place is not. A control inside a dialog is not
//     pressed, and nothing below the second level is.
//   · Not walked: pop-out windows and right-click context menus. A press that moves to another
//     section is not read (that section is its own job).
//   · CSS: vitest loads no stylesheet, so a control a stylesheet hides at a window size (a fold, a
//     `[data-viewport]` rule) is listed as present. The census is the DOM's contract; the desktop
//     probes own geometry.
//   · Shortcuts: only what `aria-keyshortcuts` declares. The app keeps no keybinding table (the
//     user guide's shortcut table is prose, not bound to code), so the keys themselves are covered by
//     the redesign's keyboard pass over the guide's table (steps 2 and 3), not by this census.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { computeAccessibleName, getRole } from 'dom-accessibility-api'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { featureById, type FeatureId } from '../features/registry'
import { t } from '../i18n'
import { CENSUS_NOW, selectCensusFixture } from './census.fixtures'
import { SECTIONS, entryKey, fixtureOf, normalise, readManifest, sortEntries, type Entry, type Job } from './census.plan'

// ── reading the controls ─────────────────────────────────────────────────────────────────────────

const INTERACTIVE = [
  'button',
  'a[href]',
  'input:not([type=hidden])',
  'select',
  'textarea',
  'summary',
  '[contenteditable="true"]',
  '[role=button]',
  '[role=link]',
  '[role=tab]',
  '[role=radio]',
  '[role=checkbox]',
  '[role=switch]',
  '[role=slider]',
  '[role=spinbutton]',
  '[role=combobox]',
  '[role=textbox]',
  '[role=searchbox]',
  '[role=menuitem]',
  '[role=menuitemcheckbox]',
  '[role=menuitemradio]',
  '[role=option]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

/** Hidden by the `hidden` attribute or an inline display/visibility style. Vitest loads no stylesheet,
 *  so inline styles are the only styles there are (getComputedStyle would say the same, slower). */
const HIDDEN = '[hidden], [style*="display: none"], [style*="display:none"], [style*="visibility: hidden"], [style*="visibility:hidden"]'
const shown = (el: Element): boolean => !el.closest(HIDDEN)

/** The surfaces' own containers: a control inside one belongs to that surface's state. */
const SURFACE = '[role=dialog], [role=alertdialog], [role=menu], dialog[open]'

/** Every reachable control under `root`, in document order. Options of a native <select> are its
 *  value, not controls. */
function controls(root: ParentNode = document.body): Element[] {
  return [...root.querySelectorAll(INTERACTIVE)].filter((el) => !el.closest('select') && shown(el))
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
function describe(el: Element): Omit<Entry, 'section' | 'state' | 'count'> {
  return {
    role: getRole(el) ?? el.tagName.toLowerCase(),
    name: normalise(clean(computeAccessibleName(el))),
    shortcut: clean(el.getAttribute('aria-keyshortcuts') ?? ''),
  }
}
/** A cheap stand-in for a control's identity, from the attributes and text its name is computed
 *  from (computing real names for every control after every press would dominate the run). It is
 *  used only to find a trigger again and to see whether the screen came back, never in the manifest. */
const sig = (el: Element) =>
  [el.tagName, el.getAttribute('role'), el.getAttribute('aria-label'), el.getAttribute('aria-labelledby'), el.getAttribute('title'), el.textContent].join('|')

/** Tally described controls into entries for one state (identical controls fold into a count). */
function tally(section: string, state: string, els: Element[], into: Map<string, Entry>): void {
  const local = new Map<string, Entry>()
  for (const el of els) {
    const e = { section, state, ...describe(el), count: 0 }
    const k = entryKey(e)
    const got = local.get(k) ?? e
    got.count++
    local.set(k, got)
  }
  // The same surface reached by two routes (two triggers open one dialog) adds both routes' counts, so
  // a control that one route stops showing changes the count.
  for (const [k, e] of local) {
    const prev = into.get(k)
    if (prev) prev.count += e.count
    else into.set(k, e)
  }
}

// ── rendering ────────────────────────────────────────────────────────────────────────────────────

/** Let the app run `rounds` × 50 ms of its own (fake) time: answers land, timers and debounces fire.
 *  The wall clock is put back to CENSUS_NOW after each step, so time-of-day never moves; only the
 *  timers do, and they move the same way on every run, however loaded the machine is. */
const settle = async (rounds = 2) => {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    vi.setSystemTime(CENSUS_NOW)
  }
}

/** Stubs for what jsdom lacks, and the fixed clock. Call once per file, before the first mount. */
export function installCensusEnvironment(): void {
  // Every timer is fake and moves only in `settle`: what a run reads never depends on how fast the
  // machine ran it.
  vi.useFakeTimers({ now: CENSUS_NOW })
  Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: 1080, configurable: true })
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }) as unknown as MediaQueryList) as typeof window.matchMedia
  Element.prototype.scrollIntoView = () => {}
  window.open = (() => null) as typeof window.open
  // jsdom has no 2D context and says so on stderr for every canvas; it answers null either way.
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
  // jsdom lays nothing out, so a virtualised list (the Logbook's) measures its viewport as 0 and draws
  // no row. Give the Logbook's scroller a height of about five rows (the list adds its overscan) and
  // each row 43 px, as the Logbook's own tests do; every other element keeps jsdom's 0.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() {
      const cl = (this as HTMLElement).classList
      return cl?.contains('logbook-row') ? 43 : cl?.contains('log-scroll') ? 215 : 0
    },
  })
}

let App: (typeof import('../App'))['default'] | null = null
async function mount(job: Job, fresh = false): Promise<void> {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  const f = selectCensusFixture(job.fixture, SECTIONS)
  localStorage.setItem('nexus.workspace', job.section === 'chat' ? 'msg' : 'dx')
  localStorage.setItem('nexus.locale', 'en')
  for (const [k, v] of Object.entries(f.storage)) localStorage.setItem(k, v)
  window.location.hash = `#${job.section}`
  // Every job starts from freshly imported app modules, so a module's own state (the memories store,
  // the durable-storage cache, a feed's last answer) cannot carry from one job to the next and make a
  // job's census depend on which jobs ran before it in its shard. A remount within the job keeps them.
  if (fresh || !App) {
    vi.resetModules()
    App = (await import('../App')).default
  }
  render(<App />)
  for (let i = 0; i < 100 && document.querySelector('.app.loading'); i++) await settle(1)
  if (document.querySelector('.app.loading')) throw new Error(`census: ${job.section} never finished loading in the ${job.fixture} fixture`)
  await settle(8)
  const crash = document.querySelector('.view-crash')
  if (crash) throw new Error(`census: ${job.section} crashed in the ${job.fixture} fixture — ${clean(crash.textContent ?? '').slice(0, 400)}`)
  // App names the window after the section on screen; a section that fell back to another one (it is
  // switched off, or its hash is not honoured) would otherwise be read as itself.
  const label = job.section === 'connect' ? t('features.connect.windowTitle') : featureById(job.section as FeatureId)?.label
  const title = t('shell.windowTitle', { section: label ?? job.section })
  if (document.title !== title) throw new Error(`census: #${job.section} did not open ${job.section} in the ${job.fixture} fixture (the window reads "${document.title}")`)
}

/** The screen's at-rest signature: what must come back after a surface is closed. */
const restSig = () => controls().map(sig).join('\n')

/** Elements whose click the walk does not try: section switches (each is its own job) and fields. */
function clickable(el: Element): boolean {
  if (el.closest('.mode-nav') && el.matches('.mode-btn')) return false
  if (el.matches('input, select, textarea, [contenteditable="true"], a[href]')) return false
  if (el.getAttribute('aria-disabled') === 'true' || (el as HTMLButtonElement).disabled) return false
  return true
}

async function press(el: Element): Promise<void> {
  await act(async () => {
    if (el.getAttribute('aria-haspopup') === 'menu' && el.hasAttribute('data-state')) {
      fireEvent.pointerDown(el, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    } else {
      fireEvent.click(el)
    }
  })
  await settle()
}

/** Close whatever is open: Esc on the focused element and the surface, then a Close/Cancel button. */
async function closeSurfaces(): Promise<void> {
  for (let i = 0; i < 3 && document.querySelector(SURFACE); i++) {
    const s = [...document.querySelectorAll(SURFACE)].pop()!
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? s, { key: 'Escape' })
    })
    await settle()
    if (!s.isConnected) continue
    const close = controls(s).find((c) => /^(close|cancel|✕|×|done|no|not now|dismiss)\b/i.test(clean(computeAccessibleName(c))))
    if (close) await press(close)
  }
}

type Sigs = Map<string, number>
const sigCounts = (els: Element[]): Sigs => {
  const m: Sigs = new Map()
  for (const el of els) m.set(sig(el), (m.get(sig(el)) ?? 0) + 1)
  return m
}
/** The controls on screen now that were not on it before. Compared by signature first, then, for the
 *  ones that changed, by normalised description: a row control drawn for another row (a sort or a
 *  filter brings a different contact into view) reads the same and is not new. */
function newControls(before: Element[]): Element[] {
  const left = sigCounts(before)
  const changed = controls().filter((el) => {
    const n = left.get(sig(el)) ?? 0
    left.set(sig(el), n - 1)
    return n <= 0
  })
  if (!changed.length) return []
  const key = (el: Element) => {
    const d = describe(el)
    return `${d.role}|${d.name}|${d.shortcut}`
  }
  const gone = new Map<string, number>()
  const stay = sigCounts(controls())
  for (const el of before) {
    const n = stay.get(sig(el)) ?? 0
    stay.set(sig(el), n - 1)
    if (n <= 0) gone.set(key(el), (gone.get(key(el)) ?? 0) + 1)
  }
  return changed.filter((el) => {
    const n = gone.get(key(el)) ?? 0
    gone.set(key(el), n - 1)
    return n <= 0
  })
}

interface Opened {
  kind: string
  label: string
  /** The surface containers, or null for a change in place (a tab, a disclosure, a press's result). */
  roots: Element[] | null
  /** The controls read for it. */
  els: Element[]
}

/** What a press did: the surface it opened, the tab or disclosure it showed, or (`after`) whatever it
 *  changed in place. */
function pressResult(before: Set<Element>, trigger: Element, triggerName: string, kind: 'tab' | 'disclosure' | 'press'): Omit<Opened, 'els'> {
  const opened = [...document.querySelectorAll(SURFACE)].filter((s) => !before.has(s) && shown(s))
  if (opened.length) {
    const role = opened[0].getAttribute('role') ?? 'dialog'
    return { kind: role === 'alertdialog' ? 'dialog' : role, label: normalise(clean(computeAccessibleName(opened[0]))) || triggerName, roots: opened }
  }
  if (kind === 'disclosure' && trigger.isConnected && trigger.getAttribute('aria-expanded') === 'true') return { kind: 'open', label: triggerName, roots: null }
  if (kind === 'tab' && trigger.isConnected && trigger.getAttribute('aria-selected') === 'true') return { kind: 'tab', label: triggerName, roots: null }
  return { kind: 'after', label: triggerName, roots: null }
}

/** A control found again after a remount: its signature and which of the controls sharing it. */
interface Ref {
  s: string
  n: number
}
function refsOf(els: Element[]): Ref[] {
  const seen = new Map<string, number>()
  return els.map((el) => {
    const s = sig(el)
    const n = seen.get(s) ?? 0
    seen.set(s, n + 1)
    return { s, n }
  })
}
const find = (ref: Ref, root: ParentNode = document.body) => controls(root).filter((el) => sig(el) === ref.s)[ref.n] ?? null

/** The app frame around every section: the top bar, the NOW bar and the section rail. */
const FRAME = '.topbar, .now-bar, .nowbar, .mode-nav'
/** The jobs that walk the frame's surfaces one level down: FT for the frame a cockpit wears, Logbook
 *  for the one every other section wears. Elsewhere the frame's surfaces are read at the first level
 *  only; walking them again in every section of every fixture would double the census's cost and add
 *  nothing (stated in the manifest's notes). */
const FRAME_DESCENT = new Set(['operate|capable', 'logbook|capable'])

/**
 * One job: mount, read the screen at rest, then press each control once in document order and read
 * what the press opened or added. A menu's items are pressed in turn as well (the menu re-opened
 * each time), so a dialog a menu item opens is read too. After each press the screen is put back
 * (surfaces closed, a tab or disclosure pressed again) and, if its controls still differ from the
 * screen at rest, remounted.
 */
export async function censusJob(job: Job): Promise<Entry[]> {
  const out = new Map<string, Entry>()
  // Whether the DOM's structure or text changed since the last press: a press that changed neither
  // left the screen as it was, and the comparison is skipped.
  let dirty = false
  // Whether anything changed since the screen was last known to be at rest.
  let touched = false
  const watch = new MutationObserver(() => {
    dirty = true
    touched = true
  })
  watch.observe(document.body, { childList: true, subtree: true, characterData: true })
  const crashed = (after: string) => {
    const crash = document.querySelector('.view-crash')
    if (crash) throw new Error(`census: ${job.section} crashed in the ${job.fixture} fixture after pressing ${after} — ${clean(crash.textContent ?? '').slice(0, 400)}`)
  }

  await mount(job, true)
  const rest = controls()
  tally(job.section, job.fixture, rest, out)
  const restText = rest.map(sig).join('\n')
  const restore = async () => {
    await closeSurfaces()
    if (touched && restSig() !== restText) await mount(job)
    dirty = false
    touched = false
  }

  /** Press `el` on the screen as it is now and read what it opened into the state under `prefix`
   *  (null: only re-opening a surface already read). With `surfacesOnly`, a change in place is not
   *  read (an item's: the filter chip a menu item adds is the item's effect, not a control of the
   *  menu). Returns what it opened, or null for nothing. */
  const pressAndRead = async (el: Element, prefix: string | null, surfacesOnly = false): Promise<Opened | null> => {
    const name = normalise(clean(computeAccessibleName(el))) || describe(el).role
    const kind = getRole(el) === 'tab' && el.getAttribute('aria-selected') !== 'true' ? 'tab' : el.getAttribute('aria-expanded') === 'false' ? 'disclosure' : 'press'
    const before = new Set(document.querySelectorAll(SURFACE))
    const prior = controls()
    const section = document.title
    dirty = false
    await press(el)
    crashed(JSON.stringify(name))
    // A press that took the operator to another section (Hunt, Work this contest in CW, Open in
    // Settings) added that section's screen, which is that section's own job: nothing to read here.
    if (document.title !== section) return null
    const r = pressResult(before, el, name, kind)
    const els = r.roots ? r.roots.flatMap((root) => controls(root)) : dirty && !surfacesOnly ? newControls(prior) : []
    if (els.length && prefix !== null) tally(job.section, `${prefix} › ${r.kind}: ${r.label}`, els, out)
    return els.length || r.roots ? { ...r, els } : null
  }

  /** The controls to press of `els`: the clickable ones, one per name (a repeated row's controls are
   *  pressed on its first row only, so a 40-row list costs what one row costs). */
  const firstOfEach = (els: Element[], seen = new Set<string>()) =>
    els.filter((el) => {
      if (!clickable(el)) return false
      const d = describe(el)
      const k = `${d.role}|${d.name}|${d.shortcut}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })

  const restRefs = refsOf(rest)
  touched = false
  for (const ref of firstOfEach(rest).map((el) => restRefs[rest.indexOf(el)])) {
    const el = find(ref)
    if (!el || !clickable(el)) continue
    const inFrame = el.closest(FRAME) != null
    const r = await pressAndRead(el, job.fixture)
    if (r && r.kind !== 'dialog' && r.els.length && (!inFrame || FRAME_DESCENT.has(`${job.section}|${job.fixture}`))) {
      // One level down: each control the menu, disclosure, tab or in-place change showed is pressed
      // in turn, so a dialog it opens (Reset all in a Settings tab, Getting started in Help, what
      // FT's Classic layout's Tx buttons do) is read too; what an item changes in place is not.
      const state = `${job.fixture} › ${r.kind}: ${r.label}`
      let root: Element = r.roots ? r.roots[0] : document.body
      const inScope = controls(root)
      const all = refsOf(inScope)
      const items = firstOfEach(r.els).map((el) => all[inScope.indexOf(el)])
      // The surface is re-opened only when the next item cannot be found on screen any more (a menu
      // closes on a choice; a press moved away). Otherwise the items are pressed one after another,
      // the screen as the last press left it: a toggle's new state does not hide its neighbours.
      const reopen = async (): Promise<boolean> => {
        await restore()
        const trigger = find(ref)
        const again = trigger ? await pressAndRead(trigger, null) : null
        if (!again) return false
        root = again.roots ? again.roots[0] : document.body
        return true
      }
      for (const item of items) {
        let it = root.isConnected ? find(item, root) : null
        if (!it) {
          if (!(await reopen())) break
          it = find(item, root)
          if (!it) continue
        }
        await pressAndRead(it, state, true)
        await closeSurfaces()
      }
    }
    await restore()
  }
  watch.disconnect()
  cleanup()
  return sortEntries([...out.values()])
}

// ── the contract ─────────────────────────────────────────────────────────────────────────────────

/** Where the generator collects each shard's entries (set by census/generate.mjs). */
const OUT_DIR = process.env.NEXUS_CENSUS_OUT

/** A state that is entirely missing while another state of the same section is entirely new, with the
 *  same controls in it: one rename of the trigger or surface that names the state, reported as one
 *  line instead of one MISSING and one NEW line per control. */
function statesRenamed(missing: Entry[], added: Entry[], want: Entry[], got: Entry[]) {
  const group = (es: Entry[]) => {
    const m = new Map<string, Entry[]>()
    for (const e of es) m.set(`${e.section}\u241f${e.state}`, [...(m.get(`${e.section}\u241f${e.state}`) ?? []), e])
    return m
  }
  const body = (es: Entry[]) => es.map((e) => `${e.role}|${e.name}|${e.shortcut}|${e.count}`).sort().join('\n')
  const wantStates = group(want)
  const gotStates = group(got)
  const gone = [...group(missing)].filter(([k, es]) => wantStates.get(k)!.length === es.length)
  const fresh = [...group(added)].filter(([k, es]) => gotStates.get(k)!.length === es.length)
  const out: { section: string; from: string; to: string; entries: number }[] = []
  const used = new Set<string>()
  for (const [k, es] of gone) {
    const match = fresh.find(([k2, es2]) => !used.has(k2) && es2[0].section === es[0].section && body(es2) === body(es))
    if (!match) continue
    used.add(match[0])
    out.push({ section: es[0].section, from: k.split('\u241f')[1], to: match[0].split('\u241f')[1], entries: es.length })
  }
  return out
}

/** Run one shard: in generate mode write its entries; otherwise match them to the manifest exactly.
 *  Exact equality is this step's contract; from the redesign's step 1 the check becomes "every entry
 *  present, or mapped by a ledger row" (moved, renamed, merged, folded; a removal only with a recorded
 *  yes), keyed by `entryKey`. */
export async function runShard(shard: number, jobs: Job[]): Promise<void> {
  const got: Entry[] = []
  for (const job of jobs) got.push(...(await censusJob(job)))
  if (OUT_DIR) {
    mkdirSync(OUT_DIR, { recursive: true })
    writeFileSync(join(OUT_DIR, `shard-${shard}.json`), JSON.stringify(got))
    return
  }
  const mine = new Set(jobs.map((j) => `${j.section}|${j.fixture}`))
  const want = readManifest().entries.filter((e) => mine.has(`${e.section}|${fixtureOf(e.state)}`))
  const have = new Map(got.map((e) => [entryKey(e), e]))
  const wantMap = new Map(want.map((e) => [entryKey(e), e]))
  const show = (e: Entry) => `  ${e.section} · ${e.state} · ${e.role} "${e.name}"${e.shortcut ? ` [${e.shortcut}]` : ''} ×${e.count}`
  let missing = want.filter((e) => !have.has(entryKey(e)))
  let added = got.filter((e) => !wantMap.has(entryKey(e)))
  const recount = got.filter((e) => wantMap.has(entryKey(e)) && wantMap.get(entryKey(e))!.count !== e.count)
  const renamed = statesRenamed(missing, added, want, got)
  for (const r of renamed) {
    missing = missing.filter((e) => !(e.section === r.section && e.state === r.from))
    added = added.filter((e) => !(e.section === r.section && e.state === r.to))
  }
  const problems: string[] = []
  if (missing.length)
    problems.push(
      `MISSING — in the manifest, not in the UI (${missing.length}). A control the operator has lost: put it back,`,
      `or, only if its removal is intended and agreed, regenerate the manifest with the change.`,
      ...missing.map(show),
    )
  if (renamed.length)
    problems.push(
      `STATE RENAMED — the same controls, under a renamed trigger or surface (${renamed.length}); regenerate:`,
      ...renamed.map((r) => `  ${r.section} · "${r.from}" → "${r.to}" (${r.entries} entries)`),
    )
  if (added.length) problems.push(`NEW — in the UI, not in the manifest (${added.length}); regenerate with \`npm run census\`:`, ...added.map(show))
  if (recount.length)
    problems.push(
      `COUNT CHANGED (${recount.length}); a lower count is a control lost from a row or a route, a higher one is new; regenerate when intended:`,
      ...recount.map((e) => `${show(e)} (manifest ×${wantMap.get(entryKey(e))!.count})`),
    )
  expect(problems.join('\n'), 'the UI no longer matches ui/census/manifest.json').toBe('')
}
