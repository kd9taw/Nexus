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
//     added in place), and one level down, `capable › tab: App › dialog: Reset all settings?`. Inside
//     a dialog the same words go on, with `› step:` for a wizard's page: `capable › tab: Radio ›
//     dialog: Set up Nexus › step: 2 Your rig › dialog: Prove the transmit path?`. A surface reached
//     by two routes is one state whose counts add up, so a control one route drops changes the count
//     (inside dialogs, the first route only: see below).
//   · A crashed section never passes as a census: the run fails, naming the section and fixture.
//   · The same tree gives the same manifest: every timer is fake, the clock is fixed (CENSUS_NOW),
//     every fixture is data, the walk goes in document order, and entries are sorted on every field.
//   · The UI is held to the manifest through the moves ledger (ui/census/ledger.json; census.ledger.ts
//     states the contract and how to add a row): every entry present with at least its count, or
//     mapped by a ledger row whose targets are. MISSING is a control the operator lost and fails until
//     it is put back or given a row; NEW controls and raised counts are reported and regenerated.
//
// What it walks, and what it cuts (said again in the manifest's own `notes`):
//   · Every control on the screen at rest is pressed once, except section switches, fields and links.
//     A control that repeats by name (each row's Edit, ⋯, card button) is pressed on its first row
//     only, so a list costs what one row costs.
//   · One level below: every control a menu, disclosure, tab or in-place change shows is pressed, and
//     the surface it opens is read; what it changes in place is not. Nothing else below the second
//     level is, except inside dialogs.
//   · Inside dialogs, after the job's own walk (so nothing pressed in one can change what that walk
//     read): each dialog it opened is opened again on a fresh mount, by the first route that reached
//     it, and its controls are pressed in turn. What a press does is read: a dialog or menu it opens
//     over this one, or a dialog this one turns into (`› dialog:`, `› menu:`, walked in turn, two
//     dialogs deep: a third is read, not walked); another page of a wizard (`› step:`, the step its
//     dot row marks, read whole and walked, so every step a Next or a step dot reaches is covered); a
//     tab or disclosure (`› tab:`, `› open:`, read by what it added, and walked); or controls added in
//     place (`› after:`, read only). Each state is read once, and a dialog two routes open is walked
//     once per job. A wizard's empty boxes are typed from the fixture (CENSUS_FIELD_INPUT) where its
//     Next needs them. Not pressed: the controls that put a dialog away (Close, Cancel, Done, …), and
//     the controls that would key the transmitter in the real app (TX_DENY: the walk stops before
//     them); the api's keying guard (census.api.ts KEYING_CALLS) fails the job if a press inside a
//     dialog reaches a call that keys, so a new one is found, never pressed silently.
//   · Gestures: a surface no control opens is opened by its gesture (GESTURES: the Logbook's contact
//     card, a double-click on a row) and walked like a dialog.
//   · Not walked: pop-out windows and right-click context menus. A press that moves to another
//     section is not read (that section is its own job).
//   · CSS: vitest loads no stylesheet, so a control a stylesheet hides at a window size (a fold, a
//     `[data-viewport]` rule) is listed as present. The census is the DOM's contract; the desktop
//     probes own geometry.
//   · Shortcuts: only what `aria-keyshortcuts` declares. The app keeps no keybinding table (the
//     user guide's shortcut table is prose, not bound to code), so the keys themselves are covered by
//     the redesign's keyboard pass over the guide's table (the redesign's later steps), not by this census.
//   · A name that is only a whole number and its unit (125%, 12 dB) is kept as the control's own label
//     (census.plan.ts `normalise`), so where a fixture supplies such a label (the rig's ATT steps), editing
//     the fixture renames those entries: regenerate them with the fixture change.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { computeAccessibleName, getRole } from 'dom-accessibility-api'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { featureById, type FeatureId } from '../features/registry'
import { t } from '../i18n'
import { keyingGuard } from './census.api'
import { CENSUS_FIELD_INPUT, CENSUS_NOW, selectCensusFixture } from './census.fixtures'
import { compareCensus, readLedger } from './census.ledger'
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
  Element.prototype.scrollTo = (() => {}) as typeof Element.prototype.scrollTo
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
    // The toast module is the one the shards mock, and a mocked module outlives the reset: a toast a
    // previous job raised would still be up when this one mounts. Put every one away first.
    const toast = await import('../toast')
    let left: readonly { id: number }[] = []
    toast.subscribeToasts((l) => (left = l))()
    for (const { id } of left) toast.dismissToast(id)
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

/** A surface that opens from a gesture on something that is not a control (no button to press). */
interface Gesture {
  section: string
  selector: string
  name: string
}
/** The Logbook's contact card opens on a double-click on a row (or Enter on it), never from a button. */
const GESTURES: readonly Gesture[] = [{ section: 'logbook', selector: '.logbook-row:not(.head):not(.placeholder)', name: 'double-click a row' }]

/** One press on the way from the screen at rest to a surface: a control found again by its Ref, on the
 *  whole screen or in the topmost open surface, or a gesture. */
type Hop = { ref: Ref; within: 'body' | 'surface' } | { gesture: Gesture }

/** How deep the walk goes inside dialogs: the controls of a dialog are pressed, and of a dialog (or
 *  menu) one of them opens; a dialog opened from that one is read, not walked. Steps, tabs and
 *  disclosures inside a dialog do not add a level. */
const DIALOG_DEPTH = 2

/** The controls that put a surface away (pressing them shows nothing to read), as closeSurfaces knows
 *  them. */
const DISMISS = /^(close|cancel|✕|×|done|no|not now|dismiss)\b/i

/**
 * The controls inside a dialog that key the transmitter in the real app: the walk stops before them
 * and never presses one, whatever the mock would answer. Each is a (surface, control) pair, both
 * accessible names. The api guard (census.api.ts KEYING_CALLS) fails a job whose walk reaches a keying
 * call any other way, so a new keying control is found and added here, never pressed silently.
 */
const TX_DENY: readonly { surface: RegExp; control: RegExp }[] = [
  // Prove TX's consent prompt: its confirm keys a 2 s tune carrier (SetupHealth's ProveTxButton).
  { surface: /^Prove the transmit path\?$/, control: /^Prove TX$/ },
]
const keysInReality = (surface: string, el: Element) => {
  const name = clean(computeAccessibleName(el))
  return TX_DENY.some((d) => d.surface.test(surface) && d.control.test(name))
}

/** An element's text with its pieces kept apart (`02` `Your radio` reads "02 Your radio", where
 *  textContent runs them together; jsdom has no innerText). */
const textOf = (el: Element) => {
  const parts: string[] = []
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) parts.push(n.nodeValue ?? '')
  return clean(parts.join(' '))
}

/** The page a dialog is on: the step its step list marks current (`aria-current="step"`, else the
 *  app's wizard dot row, `.wizard-dot.cur`), else its first heading other than its own title. A press
 *  that changes it moved the dialog to another step. Null for a dialog with neither. */
function stepOf(root: Element): string | null {
  const cur = root.querySelector('[aria-current="step"]') ?? root.querySelector('.wizard-dot.cur')
  if (cur && shown(cur)) return normalise(textOf(cur))
  const title = clean(computeAccessibleName(root))
  const h = [...root.querySelectorAll('h1, h2, h3')].filter(shown).map((el) => clean(el.textContent ?? '')).find((s) => s && s !== title)
  return h ? normalise(h) : null
}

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

  // Every dialog the walk above opened, by its state, with the presses that reach it from the screen at
  // rest (the first route that did): walked after the job's own walk, so nothing pressed inside a
  // dialog can change what the walk above reads.
  const dialogs = new Map<string, Hop[]>()
  const frameWalked = FRAME_DESCENT.has(`${job.section}|${job.fixture}`)

  const restRefs = refsOf(rest)
  touched = false
  for (const ref of firstOfEach(rest).map((el) => restRefs[rest.indexOf(el)])) {
    const el = find(ref)
    if (!el || !clickable(el)) continue
    const inFrame = el.closest(FRAME) != null
    const r = await pressAndRead(el, job.fixture)
    if (r?.kind === 'dialog' && (!inFrame || frameWalked)) {
      const state = `${job.fixture} › dialog: ${r.label}`
      if (!dialogs.has(state)) dialogs.set(state, [{ ref, within: 'body' }])
    }
    if (r && r.kind !== 'dialog' && r.els.length && (!inFrame || frameWalked)) {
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
        const opened = await pressAndRead(it, state, true)
        if (opened?.kind === 'dialog') {
          const at = `${state} › dialog: ${opened.label}`
          if (!dialogs.has(at)) dialogs.set(at, [{ ref, within: 'body' }, { ref: item, within: r.roots ? 'surface' : 'body' }])
        }
        await closeSurfaces()
      }
    }
    await restore()
  }

  // ── inside dialogs ─────────────────────────────────────────────────────────────────────────────
  for (const g of GESTURES) if (g.section === job.section) dialogs.set(`${job.fixture} › dialog: (${g.name})`, [{ gesture: g }])
  const guard = keyingGuard()

  /** The topmost open surface: the one a press inside a dialog acts on. */
  const topSurface = (): Element | null => [...document.querySelectorAll(SURFACE)].filter(shown).pop() ?? null

  /** From the screen at rest, press `route` again to reach the surface it ends on. False if a hop is
   *  not on screen any more, or a hop moved to another section. */
  const replay = async (route: Hop[]): Promise<boolean> => {
    await restore()
    for (const hop of route) {
      const section = document.title
      if ('gesture' in hop) {
        const el = document.querySelector(hop.gesture.selector)
        if (!el) return false
        await act(async () => {
          fireEvent.doubleClick(el)
        })
        await settle()
      } else {
        const el = find(hop.ref, hop.within === 'surface' ? (topSurface() ?? document.body) : document.body)
        if (!el) return false
        await press(el)
      }
      crashed(`a route to a dialog (${route.length} presses)`)
      if (document.title !== section) return false
      await fillBoxes()
    }
    return topSurface() != null
  }

  /** Type the fixture's answer (CENSUS_FIELD_INPUT) into each empty box of the topmost surface that
   *  has one, so a wizard's Next lets the walk on as it would for an operator who filled it in. */
  const fillBoxes = async (): Promise<void> => {
    const top = topSurface()
    if (!top) return
    const boxes = controls(top).filter(
      (el): el is HTMLInputElement | HTMLTextAreaElement =>
        (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.value === '' && clean(computeAccessibleName(el)) in CENSUS_FIELD_INPUT,
    )
    if (!boxes.length) return
    await act(async () => {
      for (const el of boxes) fireEvent.change(el, { target: { value: CENSUS_FIELD_INPUT[clean(computeAccessibleName(el))] } })
    })
    await settle()
  }

  /**
   * Press each control of the surface `route` ends on, in document order, and read what each press
   * opens: a dialog or menu (`› dialog:`, walked in turn while under DIALOG_DEPTH), another step of a
   * wizard (`› step:`, the dialog with a heading it did not have; the whole step is read and walked),
   * a tab or disclosure (`› tab:`, `› open:`, walked), or controls added in place (`› after:`, read
   * only). `base` is the dialog's own state: a step or tab is a state of the dialog, whichever step it
   * was reached from. Each state is read and walked once, by the first route that reaches it.
   */
  const walkSurface = async (route: Hop[], state: string, base: string, depth: number, seen: Set<string>, outer: readonly string[] = []): Promise<void> => {
    let root = topSurface()
    if (!root) return
    const surfaceName = clean(computeAccessibleName(root))
    // The page a dialog opens on is the dialog's own state, never one of its steps.
    const first = state === base ? stepOf(root) : null
    if (first) seen.add(`${base} › step: ${first}`)
    const inScope = controls(root)
    const refs = refsOf(inScope)
    const items = firstOfEach(inScope)
      .filter((el) => !DISMISS.test(clean(computeAccessibleName(el))) && !keysInReality(surfaceName, el))
      .map((el) => refs[inScope.indexOf(el)])
    // Whether the screen still shows this surface as the last press left it; a press that opened,
    // stepped or switched to something else leaves it stale, and the next item replays the route.
    let stale = false
    for (const item of items) {
      let it = !stale && root.isConnected && topSurface() === root ? find(item, root) : null
      if (!it) {
        if (!(await replay(route))) return
        root = topSurface()!
        it = find(item, root)
        stale = false
        if (!it || !clickable(it)) continue
      }
      const name = normalise(clean(computeAccessibleName(it))) || describe(it).role
      const kind = getRole(it) === 'tab' && it.getAttribute('aria-selected') !== 'true' ? 'tab' : it.getAttribute('aria-expanded') === 'false' ? 'open' : 'press'
      const before = new Set(document.querySelectorAll(SURFACE))
      const prior = controls()
      const page = stepOf(root)
      const section = document.title
      guard.calls.length = 0
      dirty = false
      await press(it)
      crashed(`${JSON.stringify(name)} in ${state}`)
      if (guard.calls.length) {
        throw new Error(
          `census: pressing ${JSON.stringify(name)} in ${job.section} · ${state} reached ${guard.calls.join(', ')}, a call that keys the transmitter in the real app. Add the control to TX_DENY (census.testkit.tsx) so the walk stops before it.`,
        )
      }
      if (document.title !== section) {
        stale = true
        continue
      }
      // A dialog opened over this one, or this one turned into another dialog in place (its title
      // changed: the contest wizard's Build your own contest replaces the wizard's contents).
      const added = [...document.querySelectorAll(SURFACE)].filter((s) => !before.has(s) && shown(s))
      const title = root.isConnected ? clean(computeAccessibleName(root)) : surfaceName
      const retitled = !added.length && normalise(title) !== normalise(surfaceName)
      const opened = retitled ? [root] : added
      // Names compared without their data. A surface named as this one or one it was opened from is
      // not a new dialog: the contact card drawn again for another contact, the builder's Back to the
      // wizard. Nothing new to read.
      const known = [surfaceName, ...outer].map(normalise)
      if (opened.length && known.includes(normalise(clean(computeAccessibleName(opened[0]))))) {
        stale = true
        continue
      }
      const hop: Hop = { ref: item, within: 'surface' }
      if (opened.length) {
        stale = true
        const role = opened[0].getAttribute('role') ?? 'dialog'
        const label = normalise(clean(computeAccessibleName(opened[0]))) || name
        const sub = `${state} › ${role === 'menu' ? 'menu' : 'dialog'}: ${label}`
        if (seen.has(sub)) continue
        seen.add(sub)
        const els = opened.flatMap((s) => controls(s))
        if (els.length) tally(job.section, sub, els, out)
        if (depth < DIALOG_DEPTH) await walkSurface([...route, hop], sub, sub, depth + 1, seen, [...outer, surfaceName])
        continue
      }
      if (!root.isConnected || !dirty) {
        stale ||= !root.isConnected
        continue
      }
      const now = stepOf(root)
      const stepped = now !== null && now !== page
      if (stepped) await fillBoxes()
      const tabbed = kind === 'tab' && it.isConnected && it.getAttribute('aria-selected') === 'true'
      const shownMore = kind === 'open' && it.isConnected && it.getAttribute('aria-expanded') === 'true'
      if (stepped || tabbed || shownMore) {
        stale = true
        const sub = stepped ? `${base} › step: ${now}` : `${base} › ${tabbed ? 'tab' : 'open'}: ${name}`
        if (seen.has(sub)) continue
        seen.add(sub)
        // A wizard's step is read whole (its Back, Next and step list are the step's controls too); a
        // tab or disclosure, like one on the screen at rest, by what it added.
        const els = stepped ? controls(root) : newControls(prior).filter((el) => root!.contains(el))
        if (els.length) tally(job.section, sub, els, out)
        await walkSurface([...route, hop], sub, base, depth, seen, outer)
        continue
      }
      const els = newControls(prior).filter((el) => root!.contains(el))
      if (els.length) tally(job.section, `${state} › after: ${name}`, els, out)
    }
  }

  guard.armed = true
  try {
    // A dialog two routes open (Set up Nexus from Settings' App tab and its Radio tab) is walked once
    // per job, under the first route's state: its insides are the same dialog's either way.
    const walked = new Set<string>()
    for (const [state, route] of dialogs) {
      const own = state.slice(state.lastIndexOf(' › dialog: '))
      if (walked.has(own)) continue
      walked.add(own)
      await mount(job, true)
      touched = false
      if (!(await replay(route))) continue
      const top = topSurface()!
      let at = state
      if ('gesture' in route[0]) {
        // A surface no control opens: it was not read above, so it is read here.
        at = `${job.fixture} › dialog: ${normalise(clean(computeAccessibleName(top))) || route[0].gesture.name}`
        tally(job.section, at, controls(top), out)
      }
      await walkSurface(route, at, at, 1, new Set([at]))
    }
  } finally {
    guard.armed = false
  }
  watch.disconnect()
  cleanup()
  return sortEntries([...out.values()])
}

// ── the contract ─────────────────────────────────────────────────────────────────────────────────

/** Where the generator collects each shard's entries (set by census/generate.mjs). */
const OUT_DIR = process.env.NEXUS_CENSUS_OUT
/** A regeneration from scratch (NEXUS_CENSUS_REBASE=drops:<n>, checked by the generator): only when
 *  the census itself changes how it reads the UI (census.ledger.ts says when). */
const REBASE = OUT_DIR != null && /^drops:\d+$/.test(process.env.NEXUS_CENSUS_REBASE ?? '')

/** Run one shard: hold its entries to the manifest through the ledger (census.ledger.ts states the
 *  contract). In generate mode the same check runs first, and the shard writes the entries the
 *  manifest is to hold only if the UI meets it, so a regeneration can add a control, never lose one.
 *  In a rebase the losses are printed and counted instead of failed (the generator refuses the
 *  rebase unless its count is exact); every other failure still fails. */
export async function runShard(shard: number, jobs: Job[]): Promise<void> {
  const got: Entry[] = []
  for (const job of jobs) got.push(...(await censusJob(job)))
  const mine = new Set(jobs.map((j) => `${j.section}|${j.fixture}`))
  const manifest = readManifest().entries
  const want = manifest.filter((e) => mine.has(`${e.section}|${fixtureOf(e.state)}`))
  // The census fakes the clock; an approval's date is bounded by the real one.
  const today = new Date(vi.getRealSystemTime()).toISOString().slice(0, 10)
  const v = compareCensus(want, got, manifest, readLedger(manifest, today), mine, { rebase: REBASE })
  if (v.notices.length) console.log(`census shard ${shard}:\n${v.notices.join('\n')}`)
  if (REBASE && v.lost) console.log(`census shard ${shard}: this rebase drops or lowers ${v.lost} manifest entr${v.lost === 1 ? 'y' : 'ies'}:\n${v.losses.join('\n')}`)
  const failures = REBASE ? v.problems : [...v.losses, ...v.problems]
  expect(failures.join('\n'), 'the UI does not meet ui/census/manifest.json and ui/census/ledger.json').toBe('')
  if (OUT_DIR) {
    mkdirSync(OUT_DIR, { recursive: true })
    writeFileSync(join(OUT_DIR, `shard-${shard}.json`), JSON.stringify({ entries: v.manifest, lost: v.lost, jobs: [...mine] }))
  }
}
