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
//     added in place), `capable › area: Log` (the section buttons the shell's second row shows once
//     that area of the global bar is pressed: the sections of the other areas are one press away on
//     every screen), and one level down, `capable › tab: App › dialog: Reset all settings?`. Inside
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
//     only, so a list costs what one row costs; one whose surface differs by the row's kind (the
//     memory editor: ROW_VARIED) is pressed once per kind, and its surfaces' counts add up.
//   · One level below: every control a menu, disclosure, tab or in-place change shows is pressed, and
//     the surface it opens is read; what it changes in place is not, except a collapsed disclosure's
//     (a Settings tab's Advanced group: `› open:`, read, not walked). Nothing else below the second
//     level is, except inside dialogs.
//   · Inside dialogs, after the job's own walk (so nothing pressed in one can change what that walk
//     read): each dialog it opened is opened again on a fresh mount, by the first route that reached
//     it, and its controls are pressed in turn. What a press does is read: a dialog or menu it opens
//     over this one, or a dialog this one turns into (`› dialog:`, `› menu:`, walked in turn, two
//     dialogs deep: a third is read, not walked); another page of a wizard (`› step:`, the step its
//     dot row marks, read whole and walked, so every step a Next or a step dot reaches is covered); a
//     tab or disclosure (`› tab:`, `› open:`, read by what it added, and walked); or controls added in
//     place (`› after:`, read only). Each state is read once, and a dialog two routes open is walked
//     once per job; two dialogs that share a title but show different controls are both walked. A
//     wizard's empty boxes are typed from the fixture (CENSUS_FIELD_INPUT) where its Next needs them.
//     Not pressed: a control whose name is exactly one that puts a dialog away (Close, Cancel, Done,
//     No, Not now, ×). What the walk could not reach again (a route that no longer replays, a control
//     not found after one) is listed in the manifest's notes by the generator.
//   · Transmit: the census never presses a control that would key the transmitter, anywhere. A
//     control whose name, title or id says transmit in words is refused before the press (the
//     transmit rule, TRANSMIT_WORDS), and is read, never pressed. Every api command is classed in
//     census.commands.ts; the mock throws on a transmit command, and the job fails, named, if one is
//     reached at any point (a press with an innocent name, a mount, a gesture, typing). Commands that
//     drive hardware or reach outward are pressed only against the mock, which every shard proves
//     answers every export before its first press.
//   · Gestures: a surface no control opens is opened by its gesture (GESTURES: the Logbook's contact
//     card, a double-click on a row) and walked like a dialog.
//   · Not walked: pop-out windows and right-click context menus. A press that moves to another
//     section is not read (that section is its own job), with one exception: an area of the global
//     bar opens a section of that area, and the section buttons its row then shows are read as that
//     area's state, so every section's button is held to be one area press from every screen.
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
import { areaLabel, areas } from '../shell/areas'
import { CENSUS_MOCK, transmitGuard } from './census.api'
import { CENSUS_FIELD_INPUT, CENSUS_NOW, selectCensusFixture } from './census.fixtures'
import { compareCensus, readLedger } from './census.ledger'
import { SECTIONS, entryKey, fixtureOf, normalise, readManifest, sortEntries, type Entry, type Job } from './census.plan'

// ── reading the controls ─────────────────────────────────────────────────────────────────────────

export const INTERACTIVE = [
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
const shown = (el: Element): boolean => (el.isConnected ? reading().shown(el) : !el.closest(HIDDEN))

/** The surfaces' own containers: a control inside one belongs to that surface's state. */
export const SURFACE = '[role=dialog], [role=alertdialog], [role=menu], dialog[open]'
/** SURFACE, tested by hand on one element (as `interactive` is INTERACTIVE, and held to it the same way). */
export function isSurface(el: Element): boolean {
  const role = el.getAttribute('role')
  return role === 'dialog' || role === 'alertdialog' || role === 'menu' || (el.localName === 'dialog' && el.hasAttribute('open'))
}

/** What the census reads of the screen (the body), worked out in one walk of it. The census asks the same
 *  questions of the same tree many times between one change and the next (is a surface open, which controls
 *  are on screen, what labels this field), and asking each afresh was a third of a job's time, profiled. */
interface Reading {
  /** Every control on screen (`controls`), in document order. */
  controls: Element[]
  /** Every open surface (SURFACE), hidden ones included, in document order. */
  surfaces: Element[]
  /** The section's crash card, if it is up. */
  crash: Element | null
  /** Each field's <label>s, in document order: what its own `labels` says. */
  labels: Map<Element, Element[]>
  shown: (el: Element) => boolean
  /** Each control's signature (`sig`), filled in as it is asked for. */
  sigs: Map<Element, string>
}
let last: Reading | null = null
/** Drops the reading on ANY change of the document: an element, a text or an attribute, which is all a
 *  reading is made of. `takeRecords` hands over the changes made since, at once, so a reading asked for in
 *  the same breath as a change is never the old one. */
const changes = new MutationObserver(() => (last = null))
changes.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
function reading(): Reading {
  if (changes.takeRecords().length) last = null
  return (last ??= readDocument())
}
function readDocument(): Reading {
  const r: Reading = { controls: [], surfaces: [], crash: null, labels: new Map(), shown: shownIn(), sigs: new Map() }
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
  for (let n = walk.nextNode() as Element | null; n; n = walk.nextNode() as Element | null) {
    if (interactive(n) && isControl(n, r.shown)) r.controls.push(n)
    if (isSurface(n)) r.surfaces.push(n)
    if (n.localName === 'label') {
      const field = (n as HTMLLabelElement).control
      if (field) r.labels.set(field, [...(r.labels.get(field) ?? []), n])
    }
    if (r.crash === null && /(?:^|\s)view-crash(?:\s|$)/.test(n.getAttribute('class') ?? '')) r.crash = n
  }
  return r
}
/** The surfaces open now: `querySelectorAll(SURFACE)` on the document. */
const surfaces = (): Element[] => reading().surfaces
/** The section's crash card, if it is up: `querySelector('.view-crash')`. */
const crashCard = (): Element | null => reading().crash

/** Every reachable control under `root`, in document order. A native <select> is one control; its
 *  options are its value, not controls. A DISABLED field inside an aria-hidden subtree is not one: a
 *  drawn sample (JS8's compose-box preview) is a picture no one can reach, by mouse, keyboard or
 *  screen reader. Anything else inside aria-hidden is still counted: a control a mouse can use is
 *  one the operator can lose, whatever a screen reader is told. Exported for its own test. */
export function controls(root: Element = document.body): Element[] {
  if (root.isConnected) {
    const all = reading().controls
    return root === document.body ? [...all] : all.filter((el) => el !== root && root.contains(el))
  }
  // A surface that has left the screen (its press put it away) is still read as it was.
  const shownHere = shownIn()
  const found: Element[] = []
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (interactive(n as Element) && isControl(n as Element, shownHere)) found.push(n as Element)
  return found
}
/** What makes an interactive element a control the operator can reach (`controls`). */
const isControl = (el: Element, shownHere: (el: Element) => boolean) => !el.parentElement?.closest('select') && !inertSample(el) && shownHere(el)
/** INTERACTIVE, tested by hand on one element: `querySelectorAll(INTERACTIVE)` (jsdom's selector
 *  engine, 23 selectors against every element) was most of what reading the controls cost, and the
 *  census reads them after every press. census.testkit.test.ts holds the two to the same answer. */
const INTERACTIVE_ROLES = new Set(['button', 'link', 'tab', 'radio', 'checkbox', 'switch', 'slider', 'spinbutton', 'combobox', 'textbox', 'searchbox', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option'])
export function interactive(el: Element): boolean {
  switch (el.localName) {
    case 'button':
    case 'select':
    case 'textarea':
    case 'summary':
      return true
    case 'a':
      if (el.hasAttribute('href')) return true
      break
    case 'input':
      if (el.getAttribute('type')?.toLowerCase() !== 'hidden') return true
      break
  }
  if (el.getAttribute('contenteditable') === 'true') return true
  const role = el.getAttribute('role')
  if (role !== null && INTERACTIVE_ROLES.has(role)) return true
  const tabindex = el.getAttribute('tabindex')
  return tabindex !== null && tabindex !== '-1'
}
/** `shown`, for the elements of one reading of the tree: each ancestor's answer is worked out once and
 *  remembered, where `closest(HIDDEN)` matched five attribute selectors against every ancestor of
 *  every control (over half of a census job's time, profiled). The same test as HIDDEN, by hand; the
 *  tree does not change during one reading. */
function shownIn(): (el: Element) => boolean {
  const memo = new Map<Element, boolean>()
  const hiddenHere = (e: Element) => {
    if (e.hasAttribute('hidden')) return true
    const style = e.getAttribute('style')
    return style != null && /display: ?none|visibility: ?hidden/.test(style)
  }
  const check = (el: Element): boolean => {
    const known = memo.get(el)
    if (known !== undefined) return known
    const parent = el.parentElement
    const r = !hiddenHere(el) && (parent == null || check(parent))
    memo.set(el, r)
    return r
  }
  return check
}
const inertSample = (el: Element) =>
  (el as HTMLInputElement).disabled === true && el.closest('[aria-hidden="true"]') != null

const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
function describe(el: Element): Omit<Entry, 'section' | 'state' | 'count'> {
  return {
    role: getRole(el) ?? el.tagName.toLowerCase(),
    name: normalise(clean(computeAccessibleName(el))),
    shortcut: clean(el.getAttribute('aria-keyshortcuts') ?? ''),
  }
}
/** The text of what names `el` from outside it: a <label> around it or pointing at it, and the
 *  elements its aria-labelledby names. A checkbox or a field has no text of its own, so without this
 *  every one of them would share one signature. */
const labelText = (el: Element) => {
  const labels: (Element | null)[] = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? [...(el.isConnected ? (reading().labels.get(el) ?? []) : (el.labels ?? []))] : []
  for (const id of (el.getAttribute('aria-labelledby') ?? '').split(/\s+/)) if (id) labels.push(el.ownerDocument.getElementById(id))
  return labels.map((l) => l?.textContent ?? '').join(' ')
}
/** The attributes and text a control's name is computed from. */
const sigFields = (el: Element) => [
  el.tagName,
  el.getAttribute('role') ?? '',
  el.getAttribute('aria-label') ?? '',
  el.getAttribute('aria-labelledby') ?? '',
  el.getAttribute('title') ?? '',
  el.getAttribute('placeholder') ?? '',
  el.textContent ?? '',
  labelText(el),
]
/** A cheap stand-in for a control's identity, from the attributes and text its name is computed
 *  from (computing real names for every control after every press would dominate the run). It is
 *  used only to find a trigger again and to see whether the screen came back, never in the manifest. */
export const sig = (el: Element): string => {
  if (!el.isConnected) return sigFields(el).join('|')
  const { sigs } = reading()
  const known = sigs.get(el)
  if (known !== undefined) return known
  const s = sigFields(el).join('|')
  sigs.set(el, s)
  return s
}
/** The same, with the fixture's data taken out of each part as a name's is (`normalise`): a row
 *  control drawn for another row reads the same. */
const dataFreeSig = (el: Element) => sigFields(el).map(normalise).join('|')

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
    checkTransmit()
  }
}

/** What the census is doing now (the job, and the press, mount, gesture or typing in hand), so a
 *  transmit command reached at any point is named with what reached it. */
let jobNow = ''
let doing = ''

/** Fails the job if a transmit command was reached since the last check (census.api.ts records each
 *  call and throws). Checked after every settle, so a call made at any point (a mount, a press, a
 *  route replayed to a dialog, a gesture, typing a wizard's boxes) fails the job, named; the record
 *  is never emptied without this check. */
function checkTransmit(): void {
  const g = transmitGuard()
  if (!g.calls.length) return
  const calls = [...new Set(g.calls)].join(', ')
  g.calls.length = 0
  throw new Error(
    `census: ${jobNow} — ${doing} reached ${calls}, a transmit command (census.commands.ts). The census never presses a control that keys the transmitter: name the control in TRANSMIT_CONTROLS (census.testkit.tsx) so it is refused before the press, or find what else called it.`,
  )
}

/** Stubs for what jsdom lacks, and the fixed clock. Call once per file, before the first mount. */
export function installCensusEnvironment(): void {
  // Every timer is fake and moves only in `settle`: what a run reads never depends on how fast the
  // machine ran it.
  vi.useFakeTimers({ now: CENSUS_NOW })
  watchListeners(window)
  watchListeners(document)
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

/** LETTING GO OF THE COPY BEFORE. Every mount imports the app afresh, and three things outside the app's
 *  modules would each keep every copy before it, whole: the listeners its modules put on the window and the
 *  document as they load (in the app a module loads once and its listener stays for good), the resets they
 *  register for the test runner (test-setup.ts), and the mocked toasts' record of the callbacks they were
 *  passed. A long job held over a hundred dead copies, 2 GB, and a dead copy's listener still answered the
 *  live one's writes. What was there before the first mount stays. */
const MODULE_LISTENERS = new Set(['storage', 'visibilitychange'])
const copyListeners: (() => void)[] = []
export function watchListeners(target: EventTarget): void {
  const add = target.addEventListener
  target.addEventListener = function (...args: Parameters<EventTarget['addEventListener']>) {
    add.apply(target, args)
    if (MODULE_LISTENERS.has(args[0])) copyListeners.push(() => target.removeEventListener(...args))
  }
}
const moduleResets = (globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets
const firstResets = new Set(moduleResets)
export function letGoOfLastCopy(): void {
  for (const remove of copyListeners.splice(0)) remove()
  for (const reset of moduleResets ?? []) if (!firstResets.has(reset)) moduleResets?.delete(reset)
  vi.clearAllMocks()
}

async function mount(job: Job): Promise<void> {
  cleanup()
  letGoOfLastCopy()
  localStorage.clear()
  sessionStorage.clear()
  const f = selectCensusFixture(job.fixture, SECTIONS)
  localStorage.setItem('nexus.workspace', job.section === 'chat' ? 'msg' : 'dx')
  localStorage.setItem('nexus.locale', 'en')
  for (const [k, v] of Object.entries(f.storage)) localStorage.setItem(k, v)
  window.location.hash = `#${job.section}`
  doing = `mounting ${job.section}`
  // Every mount starts from freshly imported app modules, so a module's own state (the memories store,
  // the durable-storage cache, a feed's last answer) cannot carry from one job to the next, and make a
  // job's census depend on which jobs ran before it in its shard, nor from one press of a job to the
  // next: a press that changed a store (a group deleted) would otherwise leave every later press of
  // the job a screen the fixture never drew, and what those presses show unread.
  vi.resetModules()
  // The toast module is the one the shards mock, and a mocked module outlives the reset: a toast a
  // previous job raised would still be up when this one mounts. Put every one away first.
  const toast = await import('../toast')
  let left: readonly { id: number }[] = []
  toast.subscribeToasts((l) => (left = l))()
  for (const { id } of left) toast.dismissToast(id)
  // main.tsx's boot step, on a launch with NEXUS_MAIL_DEV=1 (the boot answers'): Mail is hidden from
  // every other launch, and the census counts its controls as that launch shows them.
  await (await import('../features/mailDev')).loadMailDev((await import('../api')).mailDev)
  const App = (await import('../App')).default
  render(<App />)
  for (let i = 0; i < 100 && document.querySelector('.app.loading'); i++) await settle(1)
  if (document.querySelector('.app.loading')) throw new Error(`census: ${job.section} never finished loading in the ${job.fixture} fixture`)
  await settle(8)
  const crash = crashCard()
  if (crash) throw new Error(`census: ${job.section} crashed in the ${job.fixture} fixture — ${clean(crash.textContent ?? '').slice(0, 400)}`)
  // App names the window after the section on screen; a section that fell back to another one (it is
  // switched off, or its hash is not honoured) would otherwise be read as itself.
  const label = job.section === 'connect' ? t('features.connect.windowTitle') : featureById(job.section as FeatureId)?.label
  const section = label ?? job.section
  const own = (await f.answers.getOwnLogbook?.()) as { profile: string } | undefined
  const title = own ? t('shell.windowTitle.ownLogbook', { section, name: own.profile }) : t('shell.windowTitle', { section })
  if (document.title !== title) throw new Error(`census: #${job.section} did not open ${job.section} in the ${job.fixture} fixture (the window reads "${document.title}")`)
  // Settings' list keeps the mode pages in a fold until the operator is on one or opens it. It is opened here, by its
  // own key, so those pages are walked as deep as the others; the key itself is counted with the rest.
  if (job.section === 'settings') {
    const fold = document.querySelector<HTMLElement>('.settings-tabfold[aria-expanded="false"]')
    if (!fold) throw new Error('census: Settings has no shut fold of mode pages')
    await act(async () => fold.click())
  }
}

/** The screen's at-rest signature: what must come back after a surface is closed. */
const restSig = () => controls().map(sig).join('\n')

/** Elements whose click the walk does not try: section switches (each is its own job) and fields. */
function clickable(el: Element): boolean {
  // A section's own button, and an area of one screen (which is that screen's button).
  if (el.matches('.shell-sections .shell-section, .shell-areas .shell-area[aria-label]')) return false
  if (el.matches('input, select, textarea, [contenteditable="true"], a[href]')) return false
  if (el.getAttribute('aria-disabled') === 'true' || (el as HTMLButtonElement).disabled) return false
  if (transmitRefusal(el)) return false
  return true
}

/**
 * THE TRANSMIT RULE: the census never presses a control whose press would key the transmitter. A
 * control whose accessible name, title or id says so in words is refused BEFORE the press, wherever it
 * is (the screen at rest, a menu, a dialog): it is read, never pressed. The rule goes by words, not
 * by a list of known controls, so a keying control added later is refused the day it is added. A
 * control with innocent words whose press reaches a transmit command anyway fails the job, named
 * (census.api.ts's mock throws and records it; `checkTransmit`), so it is found, never pressed
 * silently, and then named in TRANSMIT_CONTROLS.
 */
const TRANSMIT_WORDS = /\b(?:tx|ptt|tun(?:e|es|ing)|send(?:s|ing)?|cq|key(?:s|ed|ing)?|transmit(?:s|ting)?|beacons?|heartbeats?|live|sign[\s-]?off)\b/i
/** Controls the words refuse that cannot key the transmitter, each with why. An exception that is
 *  wrong is caught all the same: its press reaches a transmit command and the job fails. */
const TRANSMIT_EXCEPTIONS: readonly { name: RegExp; why: string }[] = [
  // Stopping, and looking: these end a transmission or change only what the screen shows.
  { name: /^Stop TX$/, why: 'stops a transmission (haltTx)' },
  { name: /^(?:Show|Hide)\b|^hiding this stops a voice message/, why: 'shows or hides a pane, a meter or a filter' },
  { name: /^Drag, or use the arrow keys, to resize\b|^Tx messages height$/, why: 'resizes a pane' },
  { name: /^Sort by\b|^Shift-click to add this column as the next sort key$/, why: 'sorts a list' },
  { name: /^Show\/hide the color \+ type key$/, why: 'shows the color legend' },
  { name: /\(live-confirmed\)$|^Globe, need-colored, live openings$|^Chase this expedition\b/, why: 'a DXpedition card, the globe or an alert: selects or watches, never works' },
  { name: /^Heartbeat menu$|^Edit keys$|^Edit the F\d+ macro\b/, why: 'opens a menu or an editor; its items are under the rule themselves' },
  { name: /^Open the contest logger\b|^Contest mode is on\b|^Opens QO-100 on the Satellites screen\b/, why: 'opens a window or another screen' },
  // Tuning the receiver: a QSY, a frequency digit, the scope, a memory or a channel (hardware, no key).
  { name: /^Tune (?:up|down) \d|^Tune to \d+\.\d+$|^Re-tune$|^Scroll a digit to tune it\b|^Scope: /, why: 'moves the dial (hardware), keys nothing' },
  { name: /^(?:Tight|HiDef|Fast) — /, why: "sets the scope's resolution" },
  // Settings of the transmit path that key nothing when changed.
  { name: /^tx (?:1st|2nd)\b|^Hold Tx$|^Auto-cycle \(FT8-style\)|^Skip Tx1\b|^Enter Sends Message$/i, why: 'sets which slot or message a later transmission uses (outward), keys nothing' },
  { name: /^TX \d+ kHz (?:lower|higher)$|^(?:Tx→Rx|Rx→Tx)$|^Work split\b/, why: 'moves the TX or RX offset or sets split (hardware), keys nothing' },
  { name: /^Transmit at (?:Slow|Normal|Fast|JS8 40|JS8 60)\b/, why: "sets JS8's transmit speed (js8SetSpeed), keys nothing" },
  { name: /^SSB transmit bandwidth\b|^Speech Compressor\b|^CW speed match\b/, why: 'a rig or keyer setting (hardware), keys nothing' },
  { name: /^(?:Q65|MSK144|JT65|FT2|FST4) — /, why: 'picks an operating mode (setMode); a beacon mode (WSPR, FST4W) stays refused' },
  { name: /— click to change who is at the key$/, why: 'picks the operator at the key (Field Day seat), keys nothing' },
  // Receiving: arming a decoder or probing a port, each says it never transmits.
  { name: /^RX armed —|^Arm — auto-decode\b|^Armed automatically when you opened APRS\b|^Start decoding now\b|^Auto — arm the RTTY auto-sequencer\b|^Probe each USB port\b/, why: 'arms a receiver or probes ports; its own words say it never transmits' },
  // Names that hold a transmit word as data: a contest, a column, a wizard step, a logbook service.
  { name: /^CQ World-Wide\b|^CQ zone$|^\d\dLicense class/, why: 'a contest, a field or a wizard step named with CQ or transmit' },
  { name: /^Cards to send\b/, why: "opens the paper QSL cards' queue" },
  { name: /^Send this QSO with .+ to |^Push .+ to HRDLog\.net\b|^Fetch your online QRZ Logbook\b/, why: 'uploads to or fetches from a logbook service (outward); nothing goes on the air' },
]
/** Controls whose words do not say so but whose press keys the transmitter, each with the command
 *  it reaches. */
const TRANSMIT_CONTROLS: readonly { name: RegExp; why: string }[] = [
  { name: /^F\d{1,2}(?!\(empty\))(?=\S)/, why: "is an F-key macro, which sends its message (sendCw and each mode's send); an empty one opens its editor" },
  { name: /^(?:▶\s*)?Work\b(?! split)/, why: 'works the station or spot (callStation, workSpot)' },
  { name: /^Hunt\b/, why: 'works the activator (workSpot)' },
  { name: /, needed\b/, why: 'is a needed spot, which a press works (workSpot)' },
  { name: /^⇄ Roam\b/, why: 'turns on coordinated QSY, announced on the air (qsySetEnabled)' },
  { name: /^QRZ\?$/, why: 'broadcasts QRZ? on frequency (broadcast)' },
]

/** Controls the rule knows by where they are, not by their words (a macro's text, a memory's name,
 *  a bare "Enable"), each with the command its press reaches. */
const TRANSMIT_PLACES: readonly { selector: string; why: string }[] = [
  { selector: '.quick-replies', why: 'is a one-tap reply chip, which sends its text (sendMessage, broadcast)' },
  { selector: '.tempo-keys', why: "is a key of Tempo's dock (a quick reply or a band key), which sends its text (sendMessage, broadcast)" },
  { selector: '.mem-chip, .mv-row-main, .mv-row-tune', why: "recalls a memory, which works it on its screen (workSpot arms Phone's and CW's Enable TX)" },
  { selector: '.roam-enable button, .roam-controls button:first-child', why: 'turns on coordinated QSY or announces a move, on the air (qsySetEnabled, qsyMoveNow)' },
  { selector: '.gd-call-btn, .gd-answer', why: "is the Guided board's Call or Answer, which works the station as a roster double-click does (callStation)" },
]

/** Whether `el` is one of the shell's own area buttons: in the global bar's nav, carrying a real
 *  area's id, and drawn with exactly that area's word. Anything else standing in that place is not
 *  one, whatever it is marked as. */
function isShellArea(el: Element): boolean {
  if (!el.matches('.shell-areas > .shell-area')) return false
  const area = areas().find((a) => a.id === el.getAttribute('data-area'))
  return area !== undefined && clean(el.querySelector(':scope > .shell-area-label')?.textContent ?? '') === areaLabel(area)
}

/** Why the transmit rule refuses `el`, or null. Exported for its own test. */
export function transmitRefusal(el: Element): string | null {
  const name = clean(computeAccessibleName(el))
  const place = TRANSMIT_PLACES.find((p) => el.closest(p.selector))
  if (place) return `${JSON.stringify(name)} ${place.why}`
  const title = el.getAttribute('title') ?? ''
  // The controls named for what their press works (Work, Hunt, a needed spot): an area button of the
  // shell's global bar is not one of them, though the Hunt area shares the Hunt buttons' word. It is
  // a section switch and opens a section of its area. That is all the area buttons are let off: the
  // places above and the transmit words below read them as they read every control, so a button in
  // the areas' place that says Tune, TX or PTT is refused. And it is wrong only loudly: a press that
  // reached a transmit command would fail the job, as any exception's does.
  const named = isShellArea(el) ? undefined : TRANSMIT_CONTROLS.find((c) => c.name.test(name) || c.name.test(title))
  if (named) return `${JSON.stringify(name)} ${named.why}`
  // An exception names the control by its accessible name or its title (a tooltip often carries the
  // words the rule reads).
  if (TRANSMIT_EXCEPTIONS.some((x) => x.name.test(name) || x.name.test(title))) return null
  for (const text of [name, title, el.id]) {
    const m = TRANSMIT_WORDS.exec(text)
    if (m) return `${JSON.stringify(text)} says ${JSON.stringify(m[0])}`
  }
  return null
}

async function press(el: Element, where = ''): Promise<void> {
  const name = clean(computeAccessibleName(el))
  const refused = transmitRefusal(el)
  if (refused) throw new Error(`census: the walk was about to press ${JSON.stringify(name)}${where ? ` in ${where}` : ''}, which the transmit rule refuses (${refused})`)
  doing = `pressing ${JSON.stringify(name)}${where ? ` in ${where}` : ''}`
  try {
    await act(async () => {
      if (el.getAttribute('aria-haspopup') === 'menu' && el.hasAttribute('data-state')) {
        fireEvent.pointerDown(el, { button: 0, ctrlKey: false, pointerType: 'mouse' })
      } else {
        fireEvent.click(el)
      }
    })
  } catch (e) {
    // The mock throws when a transmit command is reached; the record names the press.
    checkTransmit()
    throw e
  }
  await settle()
}

/** Close whatever is open: Esc on the focused element and the surface, then a Close/Cancel button. */
async function closeSurfaces(): Promise<void> {
  for (let i = 0; i < 3 && surfaces().length; i++) {
    const s = surfaces()[surfaces().length - 1]
    doing = 'pressing Escape to put a surface away'
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? s, { key: 'Escape' })
    })
    await settle()
    if (!s.isConnected) continue
    const close = controls(s).find((c) => DISMISS.test(clean(computeAccessibleName(c))))
    if (close) await press(close)
  }
}

/** The controls on screen now, each with its data-free signature, read before a press so that
 *  `newControls` can tell afterwards what the press added. Exported for its own test. */
export function snapshot(): Map<Element, string> {
  return new Map(controls().map((el) => [el, dataFreeSig(el)]))
}

/** The controls on screen now that were not on it in `before` (a `snapshot`). An element that was on
 *  screen before and still is, is that control, whatever other controls look like it: a menu's
 *  checkboxes are never taken for the screen's own because they look alike. Only the elements that
 *  are new to the screen are compared with the ones that left it, by their data-free signatures, the
 *  leaving ones as they read while still on screen (taken out, a field can lose the label that names
 *  it): a control drawn again as a fresh element (a re-rendered row, a row control drawn for another
 *  row once a sort or a filter brings a different contact into view) reads the same as one that left
 *  and is not new. Exported for its own test. */
export function newControls(before: Map<Element, string>): Element[] {
  const now = controls()
  const still = new Set(now)
  const left = new Map<string, number>()
  for (const [el, s] of before) if (!still.has(el)) left.set(s, (left.get(s) ?? 0) + 1)
  return now.filter((el) => {
    if (before.has(el)) return false
    const s = dataFreeSig(el)
    const n = left.get(s) ?? 0
    left.set(s, n - 1)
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

/** Whether pressing `el` one level down reads what it changed in place: only a collapsed disclosure
 *  does (a Settings tab's Advanced group, read as `› open:`), because what it shows is controls the
 *  screen holds. What any other item changes in place is its effect, not its surface's (the filter
 *  chip a menu item adds), and is not read. Exported for its own test. */
export function readsWhatItShows(el: Element): boolean {
  return el.getAttribute('aria-expanded') === 'false'
}

/** What a press did: the surface it opened, the tab or disclosure it showed, or (`after`) whatever it
 *  changed in place. */
function pressResult(before: Set<Element>, trigger: Element, triggerName: string, kind: 'tab' | 'disclosure' | 'press'): Omit<Opened, 'els'> {
  const opened = surfaces().filter((s) => !before.has(s) && shown(s))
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
const find = (ref: Ref, root: Element = document.body) => controls(root).filter((el) => sig(el) === ref.s)[ref.n] ?? null

/** The app frame around every section: the shell's global bar and its second row. */
const FRAME = '.shell-bar, .shell-row'
/** An area of the global bar, and the row of section buttons the area it opens shows. */
const AREA = '.shell-areas .shell-area'
const AREA_SECTIONS = '.shell-sections'
/** The jobs that walk the frame's surfaces one level down: FT in every fixture for the frame a cockpit
 *  wears (a menu of its second row can fold a control away in one fixture and not another, and a
 *  fold must not hide a capability), Logbook for the one every other section wears. Elsewhere the
 *  frame's surfaces are read at the first level only; walking them again in every section of every
 *  fixture would double the census's cost and add nothing (stated in the manifest's notes). */
const FRAME_DESCENT = new Set(['operate|bare', 'operate|capable', 'operate|contest', 'operate|transmitting', 'logbook|capable'])

/** A surface that opens from a gesture on something that is not a control (no button to press). */
interface Gesture {
  section: string
  selector: string
  name: string
}
/** The Logbook's contact card opens on a double-click on a row (or Enter on it), never from a button. */
const GESTURES: readonly Gesture[] = [{ section: 'logbook', selector: '.logbook-row:not(.head):not(.placeholder)', name: 'double-click a row' }]

/** Controls that repeat by name on rows whose press shows a different surface by the row's kind: the
 *  walk presses one per kind (`kind` names the row and the attribute its kind is in), not one per name,
 *  so every variant of the surface is read. The fixture holds a row of each kind. */
const ROW_VARIED: readonly { selector: string; row: string; kind: string }[] = [
  // The memory editor: a net's schedule for a net; the offset, tone and callsign for a repeater, a
  // simplex or a calling channel; neither for the other kinds.
  { selector: '.mv-row-edit', row: '.mv-row', kind: 'data-kind' },
]

/** What the walk presses once of: a control's role, name and shortcut, and for a row-varied control
 *  (ROW_VARIED) its row's kind. Exported for its own test. */
export function pressKey(el: Element): string {
  const d = describe(el)
  const v = ROW_VARIED.find((r) => el.matches(r.selector))
  return `${d.role}|${d.name}|${d.shortcut}${v ? `|${el.closest(v.row)?.getAttribute(v.kind) ?? ''}` : ''}`
}

/** One press on the way from the screen at rest to a surface: a control found again by its Ref, on the
 *  whole screen or in the topmost open surface, or a gesture. */
type Hop = { ref: Ref; within: 'body' | 'surface' } | { gesture: Gesture }

/** How deep the walk goes inside dialogs: the controls of a dialog are pressed, and of a dialog (or
 *  menu) one of them opens; a dialog opened from that one is read, not walked. Steps, tabs and
 *  disclosures inside a dialog do not add a level. */
const DIALOG_DEPTH = 2

/** The controls that put a surface away, pressing them shows nothing to read: a name that is exactly a
 *  close or cancel action (Close, Cancel, Done, No, Not now, ×, ✕). Anything longer ("Close contest",
 *  "No, keep it") may do more and is pressed like any other control, under the transmit rule. */
const DISMISS = /^(?:close|cancel|done|no|not now|×|✕)$/i

/** A surface's contents without its data: the roles and names of its controls, each once, leaving out
 *  the rows of a list (a row's name is its data: the contact card drawn for another contact lists other
 *  contacts). Two dialogs that share a title but differ in this are two surfaces, and each is walked. */
const contentSig = (root: Element) =>
  [
    ...new Set(
      controls(root)
        .map((el) => describe(el))
        .filter((d) => d.role !== 'row')
        .map((d) => `${d.role}|${d.name}`),
    ),
  ]
    .sort()
    .join('\n')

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
export async function censusJob(job: Job): Promise<{ entries: Entry[]; gaps: string[] }> {
  const out = new Map<string, Entry>()
  jobNow = `${job.section} in the ${job.fixture} fixture`
  // What the walk meant to press or replay and could not find again: listed in the manifest's notes by
  // the generator, so a regeneration that walks less than the last one leaves a trace.
  const gaps: string[] = []
  const gap = (state: string, what: string) => gaps.push(`${job.section} · ${state}: ${what}`)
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
    const crash = crashCard()
    if (crash) throw new Error(`census: ${job.section} crashed in the ${job.fixture} fixture after pressing ${after} — ${clean(crash.textContent ?? '').slice(0, 400)}`)
  }

  await mount(job)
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
    const before = new Set(surfaces())
    const prior = snapshot()
    const section = document.title
    dirty = false
    await press(el, prefix ?? undefined)
    crashed(JSON.stringify(name))
    // A press that took the operator to another section (Hunt, Work this contest in CW, Open in
    // Settings) added that section's screen, which is that section's own job: nothing to read here,
    // except behind an area of the global bar, whose row of section buttons is that area's state.
    if (document.title !== section) {
      const row = el.matches(AREA) ? document.querySelector(AREA_SECTIONS) : null
      if (row && prefix !== null) tally(job.section, `${prefix} › area: ${name}`, controls(row), out)
      return null
    }
    const r = pressResult(before, el, name, kind)
    const els = r.roots ? r.roots.flatMap((root) => controls(root)) : dirty && !surfacesOnly ? newControls(prior) : []
    if (els.length && prefix !== null) tally(job.section, `${prefix} › ${r.kind}: ${r.label}`, els, out)
    return els.length || r.roots ? { ...r, els } : null
  }

  /** The controls to press of `els`: the clickable ones, one per name (a repeated row's controls are
   *  pressed on its first row only, so a 40-row list costs what one row costs), and a row-varied one
   *  once per kind of row (`pressKey`). */
  const firstOfEach = (els: Element[], seen = new Set<string>()) =>
    els.filter((el) => {
      if (!clickable(el)) return false
      const k = pressKey(el)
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
      const pick = firstOfEach(r.els)
      const items = pick.map((el) => all[inScope.indexOf(el)])
      const names = pick.map((el) => normalise(clean(computeAccessibleName(el))))
      // The surface is re-opened only when the next item cannot be found on screen any more (a menu
      // closes on a choice; a press moved away). Otherwise the items are pressed one after another,
      // the screen as the last press left it: a toggle's new state does not hide its neighbours.
      const reopen = async (): Promise<boolean> => {
        await restore()
        const trigger = find(ref)
        const again = trigger && clickable(trigger) ? await pressAndRead(trigger, null) : null
        if (!again) return false
        root = again.roots ? again.roots[0] : document.body
        return true
      }
      for (const [i, item] of items.entries()) {
        let it = root.isConnected ? find(item, root) : null
        if (!it) {
          if (!(await reopen())) {
            gap(state, `could not be opened again; ${items.length - i} item(s) not pressed, from ${JSON.stringify(names[i])}`)
            break
          }
          it = find(item, root)
          if (!it) {
            gap(state, `${JSON.stringify(names[i])} not found again`)
            continue
          }
        }
        // Found again by its signature, its name may now say transmit (a label that changed with the
        // screen): the rule is checked at every press, not only when the item was picked.
        if (!clickable(it)) continue
        const opened = await pressAndRead(it, state, !readsWhatItShows(it))
        if (opened?.kind === 'dialog') {
          const at = `${state} › dialog: ${opened.label}`
          if (!dialogs.has(at)) dialogs.set(at, [{ ref, within: 'body' }, { ref: item, within: r.roots ? 'surface' : 'body' }])
        }
        await closeSurfaces()
      }
    }
    await restore()
  }

  // ── the areas' quick lists ─────────────────────────────────────────────────────────────────────
  // An area of the global bar with more than one section opens a list of them (shell/AreaMenu). The
  // list is READ, never pressed: each item is a section switch, which is its own job, and its press
  // is the section button's. It is opened the keyboard's way (↓ on the area), which presses nothing,
  // and closed with Esc; the walk refuses to go on if a transmit command was reached either way.
  for (const area of [...document.querySelectorAll(`${AREA}[aria-haspopup="menu"]`)]) {
    const name = normalise(clean(computeAccessibleName(area))) || describe(area).role
    doing = `opening the list of the ${JSON.stringify(name)} area with the down arrow`
    await act(async () => {
      fireEvent.keyDown(area, { key: 'ArrowDown' })
    })
    await settle()
    checkTransmit()
    const list = document.querySelector('.shell-area-menu[role="menu"]')
    if (!list) {
      gap(`${job.fixture} › menu: ${name}`, 'the list did not open')
      continue
    }
    tally(job.section, `${job.fixture} › menu: ${name}`, controls(list), out)
    doing = `closing the list of the ${JSON.stringify(name)} area with Escape`
    await act(async () => {
      fireEvent.keyDown(document.activeElement && list.contains(document.activeElement) ? document.activeElement : area, { key: 'Escape' })
    })
    await settle()
    checkTransmit()
    if (document.querySelector('.shell-area-menu')) throw new Error(`census: the list of the ${JSON.stringify(name)} area stayed open after Escape in ${jobNow}`)
  }
  await restore()

  // ── inside dialogs ─────────────────────────────────────────────────────────────────────────────
  for (const g of GESTURES) if (g.section === job.section) dialogs.set(`${job.fixture} › dialog: (${g.name})`, [{ gesture: g }])

  /** A surface by its title and contents without their data. */
  const dialogKey = (root: Element) => `${normalise(clean(computeAccessibleName(root)))}\n${contentSig(root)}`

  /** The topmost open surface: the one a press inside a dialog acts on. */
  const topSurface = (): Element | null => surfaces().filter(shown).pop() ?? null

  /** From the screen at rest, press `route` again to reach the surface it ends on. False if a hop is
   *  not on screen any more, or a hop moved to another section. */
  const replay = async (route: Hop[]): Promise<boolean> => {
    await restore()
    for (const hop of route) {
      const section = document.title
      if ('gesture' in hop) {
        const el = document.querySelector(hop.gesture.selector)
        if (!el) return false
        doing = `opening a dialog by its gesture (${hop.gesture.name})`
        await act(async () => {
          fireEvent.doubleClick(el)
        })
        await settle()
      } else {
        const el = find(hop.ref, hop.within === 'surface' ? (topSurface() ?? document.body) : document.body)
        if (!el || !clickable(el)) return false
        await press(el, `a route to a dialog (${route.length} presses)`)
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
    doing = `typing into ${boxes.map((el) => JSON.stringify(clean(computeAccessibleName(el)))).join(', ')}`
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
   * was reached from. Each state is read and walked once, by the first route that reaches it; a dialog
   * opened in the same state with the same title but other controls is a second dialog, walked too,
   * its controls counted in that state. `chain` holds the surfaces this one was opened from and the
   * pages it has shown (title and contents without their data).
   */
  const walkSurface = async (route: Hop[], state: string, base: string, depth: number, seen: Set<string>, chain: Set<string>): Promise<void> => {
    let root = topSurface()
    if (!root) return
    const surfaceName = clean(computeAccessibleName(root))
    chain.add(dialogKey(root))
    // The page a dialog opens on is the dialog's own state, never one of its steps.
    const first = state === base ? stepOf(root) : null
    if (first) seen.add(`${base} › step: ${first}`)
    const inScope = controls(root)
    const refs = refsOf(inScope)
    const pick = firstOfEach(inScope).filter((el) => !DISMISS.test(clean(computeAccessibleName(el))))
    const items = pick.map((el) => refs[inScope.indexOf(el)])
    const names = pick.map((el) => normalise(clean(computeAccessibleName(el))) || describe(el).role)
    // Whether the screen still shows this surface as the last press left it; a press that opened,
    // stepped or switched to something else leaves it stale, and the next item replays the route.
    let stale = false
    for (const [i, item] of items.entries()) {
      let it = !stale && root.isConnected && topSurface() === root ? find(item, root) : null
      if (!it) {
        if (!(await replay(route))) {
          gap(state, `its route could not be replayed; ${items.length - i} control(s) not pressed, from ${JSON.stringify(names[i])}`)
          return
        }
        root = topSurface()!
        it = find(item, root)
        stale = false
        if (!it || !clickable(it)) {
          gap(state, `${JSON.stringify(names[i])} ${it ? 'could not be pressed' : 'was not found'} after its route was replayed`)
          continue
        }
      }
      if (!clickable(it)) continue
      const name = normalise(clean(computeAccessibleName(it))) || describe(it).role
      const kind = getRole(it) === 'tab' && it.getAttribute('aria-selected') !== 'true' ? 'tab' : it.getAttribute('aria-expanded') === 'false' ? 'open' : 'press'
      const before = new Set(surfaces())
      const prior = snapshot()
      const page = stepOf(root)
      const section = document.title
      dirty = false
      await press(it, state)
      crashed(`${JSON.stringify(name)} in ${state}`)
      if (document.title !== section) {
        stale = true
        continue
      }
      // A dialog opened over this one, or this one turned into another dialog in place (its title
      // changed: the contest wizard's Build your own contest replaces the wizard's contents).
      const added = surfaces().filter((s) => !before.has(s) && shown(s))
      const title = root.isConnected ? clean(computeAccessibleName(root)) : surfaceName
      const retitled = !added.length && normalise(title) !== normalise(surfaceName)
      const opened = retitled ? [root] : added
      const hop: Hop = { ref: item, within: 'surface' }
      if (opened.length) {
        stale = true
        // This surface, or one it was opened from, again: the same title and the same controls without
        // their data (the contact card drawn again for another contact, the builder's Back to the
        // wizard's page). Nothing new to read.
        const key = dialogKey(opened[0])
        if (chain.has(key)) continue
        const role = opened[0].getAttribute('role') ?? 'dialog'
        const label = normalise(clean(computeAccessibleName(opened[0]))) || name
        const sub = `${state} › ${role === 'menu' ? 'menu' : 'dialog'}: ${label}`
        if (seen.has(`${sub}\n${key}`)) continue
        seen.add(`${sub}\n${key}`)
        const els = opened.flatMap((s) => controls(s))
        if (els.length) tally(job.section, sub, els, out)
        if (depth < DIALOG_DEPTH) await walkSurface([...route, hop], sub, sub, depth + 1, seen, new Set(chain))
        continue
      }
      if (!root.isConnected || !dirty) {
        stale ||= !root.isConnected
        continue
      }
      const now = stepOf(root)
      const stepped = now !== null && now !== page
      if (stepped) {
        chain.add(dialogKey(root))
        await fillBoxes()
      }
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
        await walkSurface([...route, hop], sub, base, depth, seen, chain)
        continue
      }
      const els = newControls(prior).filter((el) => root!.contains(el))
      if (els.length) tally(job.section, `${state} › after: ${name}`, els, out)
    }
  }

  // A dialog two routes open (Set up Nexus from Settings' App tab and its Radio tab) is walked once
  // per job, under the first route's state: its insides are the same dialog's either way. Two dialogs
  // that share a title but show different controls are two dialogs, and each is walked.
  const walked = new Set<string>()
  for (const [state, route] of dialogs) {
    await mount(job)
    touched = false
    if (!(await replay(route))) {
      gap(state, 'its route could not be replayed; not walked')
      continue
    }
    const top = topSurface()!
    if (walked.has(dialogKey(top))) continue
    walked.add(dialogKey(top))
    let at = state
    if ('gesture' in route[0]) {
      // A surface no control opens: it was not read above, so it is read here.
      at = `${job.fixture} › dialog: ${normalise(clean(computeAccessibleName(top))) || route[0].gesture.name}`
      tally(job.section, at, controls(top), out)
    }
    await walkSurface(route, at, at, 1, new Set([at]), new Set())
  }
  watch.disconnect()
  cleanup()
  return { entries: sortEntries([...out.values()]), gaps }
}

// ── the contract ─────────────────────────────────────────────────────────────────────────────────

/** Where the generator collects each shard's entries (set by census/generate.mjs). */
const OUT_DIR = process.env.NEXUS_CENSUS_OUT
/** A regeneration from scratch (NEXUS_CENSUS_REBASE=drops:<n>, checked by the generator): only when
 *  the census itself changes how it reads the UI (census.ledger.ts says when). */
const REBASE = OUT_DIR != null && /^drops:\d+$/.test(process.env.NEXUS_CENSUS_REBASE ?? '')

/** The census presses controls whose commands drive hardware or reach outward only because the api the
 *  app imports answers every command from the fixture: checked here, export by export, before the
 *  first press (census.commands.test.ts proves the mock itself reaches no backend). */
async function proveApiMocked(): Promise<void> {
  const api = (await import('../api')) as Record<string, unknown>
  const real = Object.keys(api).filter((k) => typeof api[k] === 'function' && !/^class\b/.test(Function.prototype.toString.call(api[k])))
  const unmocked = real.filter((k) => !(api[k] as Record<symbol, unknown>)[CENSUS_MOCK])
  expect(unmocked, 'api exports this shard did not replace with census.api.ts (its vi.mock is missing or changed)').toEqual([])
}

/** Run one shard: hold its entries to the manifest through the ledger (census.ledger.ts states the
 *  contract). In generate mode the same check runs first, and the shard writes the entries the
 *  manifest is to hold only if the UI meets it, so a regeneration can add a control, never lose one.
 *  In a rebase the losses are printed and counted instead of failed (the generator refuses the
 *  rebase unless its count is exact); every other failure still fails. */
export async function runShard(shard: number, jobs: Job[]): Promise<void> {
  await proveApiMocked()
  const got: Entry[] = []
  const gaps: string[] = []
  for (const job of jobs) {
    const r = await censusJob(job)
    got.push(...r.entries)
    gaps.push(...r.gaps)
  }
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
    writeFileSync(join(OUT_DIR, `shard-${shard}.json`), JSON.stringify({ entries: v.manifest, lost: v.lost, jobs: [...mine], gaps }))
  }
}
