// THE CONTROL CENSUS HARNESS: renders the real App in jsdom on every section in every census fixture,
// opens every menu, dialog, tab and disclosure it can reach, and reads out each interactive control as
// one manifest entry: { section, state, role, name, shortcut, count }.
//
// What it guarantees:
//   · Every entry is a control the operator can reach: an element that takes input (button, link,
//     field, select, ARIA widget role, or anything in the tab order) that no `hidden`, `display:none`
//     or `visibility:hidden` ancestor removes. Its role and name are the ARIA ones (what a screen
//     reader announces and what `getByRole` finds), its shortcut is `aria-keyshortcuts`.
//   · `state` is the fixture, then the surface the control lives on: `capable` for the screen at
//     rest, `capable › menu: Help`, `capable › dialog: Spot a callsign`, `capable › tab: Audio`,
//     `capable › open: More controls` (a disclosure), `capable › after: Edit G4ABC` (what a press
//     added in place), and one level down, `capable › menu: Help › dialog: Getting started`. A
//     surface reached from two triggers is one state.
//   · A crashed section never passes as a census: the run fails, naming the section and fixture.
//   · The same tree gives the same manifest: the clock is fixed (CENSUS_NOW), every fixture is data,
//     the walk goes in document order, and entries are sorted on every field.
//
// What it does NOT see (each is said again in the manifest's own `notes`): CSS. Vitest loads no
// stylesheets, so a control the stylesheet hides at a window size (a fold, a `[data-viewport]` rule)
// is listed here as present. The census is the DOM's contract; the desktop probes own geometry.
// Pop-out windows and right-click context menus are not walked, and surfaces are walked two levels
// deep: what a menu or disclosure item opens is read, what a control inside a dialog opens is not.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { computeAccessibleName, getRole } from 'dom-accessibility-api'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import App from '../App'
import { featureById, type FeatureId } from '../features/registry'
import { t } from '../i18n'
import { CENSUS_NOW, selectCensusFixture } from './census.fixtures'
import { SECTIONS, entryKey, fixtureOf, readManifest, sortEntries, type Entry, type Job } from './census.plan'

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
    name: clean(computeAccessibleName(el)),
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
  // The same surface reached twice (two triggers open one dialog) keeps its larger count.
  for (const [k, e] of local) {
    const prev = into.get(k)
    if (!prev || prev.count < e.count) into.set(k, e)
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
}

async function mount(job: Job): Promise<void> {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  const f = selectCensusFixture(job.fixture, SECTIONS)
  localStorage.setItem('nexus.workspace', job.section === 'chat' ? 'msg' : 'dx')
  localStorage.setItem('nexus.locale', 'en')
  for (const [k, v] of Object.entries(f.storage)) localStorage.setItem(k, v)
  window.location.hash = `#${job.section}`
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
/** The controls on screen now that were not on it before (by signature, so a re-rendered control
 *  that reads the same is not new). */
function newControls(before: Sigs): Element[] {
  const left = new Map(before)
  return controls().filter((el) => {
    const n = left.get(sig(el)) ?? 0
    left.set(sig(el), n - 1)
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
    return { kind: role === 'alertdialog' ? 'dialog' : role, label: clean(computeAccessibleName(opened[0])) || triggerName, roots: opened }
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
  const watch = new MutationObserver(() => {
    dirty = true
  })
  watch.observe(document.body, { childList: true, subtree: true, characterData: true })
  const crashed = (after: string) => {
    const crash = document.querySelector('.view-crash')
    if (crash) throw new Error(`census: ${job.section} crashed in the ${job.fixture} fixture after pressing ${after} — ${clean(crash.textContent ?? '').slice(0, 400)}`)
  }

  await mount(job)
  const rest = controls()
  tally(job.section, job.fixture, rest, out)
  const restText = rest.map(sig).join('\n')
  const restore = async () => {
    await closeSurfaces()
    if (dirty && restSig() !== restText) await mount(job)
    dirty = false
  }

  /** Press `el` on the screen as it is now and read what it opened into the state under `prefix`
   *  (null: only re-opening a surface already read). With `surfacesOnly`, a change in place is not
   *  read (a menu item's: the filter chip it adds is the item's effect, not a control of the menu).
   *  Returns what it opened, or null for nothing. */
  const pressAndRead = async (el: Element, prefix: string | null, surfacesOnly = false): Promise<Opened | null> => {
    const name = clean(computeAccessibleName(el)) || describe(el).role
    const kind = getRole(el) === 'tab' && el.getAttribute('aria-selected') !== 'true' ? 'tab' : el.getAttribute('aria-expanded') === 'false' ? 'disclosure' : 'press'
    const before = new Set(document.querySelectorAll(SURFACE))
    const prior = sigCounts(controls())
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

  for (const ref of refsOf(rest.filter(clickable))) {
    const el = find(ref)
    if (!el || !clickable(el)) continue
    const r = await pressAndRead(el, job.fixture)
    if ((r?.kind === 'menu' || r?.kind === 'open') && r.els.length) {
      // Each control of the menu or disclosure, the surface re-opened for each one, so a dialog an
      // item opens (a Reset layout question, a Help guide) is read too.
      const state = `${job.fixture} › ${r.kind}: ${r.label}`
      const scope = (o: Opened | null): ParentNode | null => (o?.roots ? o.roots[0] : o ? document.body : null)
      const inScope = controls(scope(r)!)
      const all = refsOf(inScope)
      const items = r.els.filter(clickable).map((el) => all[inScope.indexOf(el)])
      for (const item of items) {
        await restore()
        const trigger = find(ref)
        if (!trigger) break
        const root = scope(await pressAndRead(trigger, null))
        const it = root ? find(item, root) : null
        if (it) await pressAndRead(it, state, true)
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

/** Run one shard: in generate mode write its entries; otherwise match them to the manifest exactly. */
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
  const missing = want.filter((e) => !have.has(entryKey(e)))
  const added = got.filter((e) => !wantMap.has(entryKey(e)))
  const recount = got.filter((e) => wantMap.has(entryKey(e)) && wantMap.get(entryKey(e))!.count !== e.count)
  const problems: string[] = []
  if (missing.length) problems.push(`MISSING — in the manifest, not in the UI (${missing.length}):`, ...missing.map(show))
  if (added.length) problems.push(`NEW — in the UI, not in the manifest (${added.length}):`, ...added.map(show))
  if (recount.length)
    problems.push(
      `COUNT CHANGED (${recount.length}):`,
      ...recount.map((e) => `${show(e)} (manifest ×${wantMap.get(entryKey(e))!.count})`),
    )
  if (problems.length)
    problems.push('', 'A control that moved, was renamed or is new: regenerate with `npm run census` and commit the manifest with the change.')
  expect(problems.join('\n'), 'the UI no longer matches ui/census/manifest.json').toBe('')
}
