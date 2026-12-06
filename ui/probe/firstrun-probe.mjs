// The first-run wizard's About-you question and its Look and feel step, the first-contact walk, Settings'
// folding and the welcome screen in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop firstrun`.
//
// The probe serves the REAL app (index.html, main.tsx, App) with the app's own Vite config and src/api.ts
// swapped for probe/firstrun-api.ts: a fresh install, so the wizard opens by itself. At the
// representative screens (probe/sizes.mjs SAFETY_CORE: 1366×768 at 175 %, under the comfort floor, and the floor up to 4K at 200 %), in the dark
// theme, it asserts:
//   1. ABOUT YOU: the wizard opens on "How much have you done?", inside the window, with the three answers
//      and Next each the topmost thing where they stand, and nothing in the dialog or page sideways;
//   1b. LOOK AND FEEL: one Next on, the wizard shows the looks, inside the window: every card (Light, Dark,
//      System and each built-in theme) reachable, Next the topmost thing where it stands, nothing sideways.
//      EVERY PICTURE PAINTS ITS OWN THEME: each card's picture has the page colour of the theme it shows
//      (features/skins.ts, read in the page) on a dark page and on a light one, which is the claim jsdom
//      cannot check: the pictures are painted by the stylesheet, not by the component. PICKING REPAINTS: a
//      card pressed changes the dialog's own background to that theme's panel colour, at once. Its control:
//      a picture stripped of its theme must stop matching, or the comparison proves nothing;
//   1c. STOP TX NEVER LIES OVER A CHOICE ON LOOK AND FEEL: Stop TX stays clickable above every dialog at its
//      own place (StopLayer's mirror), and over the FT screen a first run opens on, that place is the box's
//      left side. At every scroll position of the step, the mirror's box meets no theme card, no Text size
//      chip and no wizard button. Its control: the side column's floor taken away
//      (`.wizard-look-side { flex-basis: 0 }`) must put a card under the mirror. OVER SIMPLE, where Stop TX
//      stands elsewhere, the same check at 1366×768 at 175 %: a first run over Simple FT (control: the box
//      held at its full height) and a re-run from Settings, Back to Look and feel (control: the floor taken away);
//   2. FINISH: after "New to the hobby" and Next through the steps, the guide and walk offers are ticked and
//      Finish is reachable; Finish writes the answer (newToHobby) through its writer;
//   3. GUIDE, THEN WALK: the Getting started guide opens first; closed, the first-contact walk opens, its
//      four lines and Got it on screen, nothing sideways;
//   5. THE WELCOME SCREEN (shell/Welcome.tsx): an install set up under the previous layout (the marks of
//      having seen it removed, a UI scale of 110 % stored) opens on "Welcome to the new Nexus", ONE dialog,
//      inside the window: the keyboard on Start operating; "Changed on this computer" with the scale line
//      and Keep; all six groups and every row of the table; every button and link reachable with the
//      keyboard's own scroll; Start operating on screen at the top, the middle and the end of the scroll
//      (the foot stays); nothing sideways. STOP TX LIES OVER NO BUTTON at any scroll position (its
//      control, over Simple's Settings: the buttons' column forced onto the mirror's side must put one
//      under it). "Choose a theme" lands on the theme gallery in Settings and the welcome does
//      not come back. AT THE FLOOR, IN ALL NINE LANGUAGES: the same reach, foot and sideways checks.
//      OVER SIMPLE, where Stop TX stands elsewhere (the foot of Simple FT, the top right of Simple's Settings):
//      the same at 1366×768 at 175 % and at the floor;
//   6. THE OPEN SPOTTING NETWORK STEP (shell/OsnStep.tsx): a new install meets it ALONE once the walk has
//      closed, and an install set up under the previous layout meets it as the welcome's FIRST page (in all
//      nine languages at the floor, and over Simple): inside the window, one dialog, the keyboard on its box,
//      the box TICKED and reachable with its words at least 24 px tall, Continue on screen at the top, the
//      middle and the end of the scroll, Stop TX over neither at any scroll, nothing sideways. Its Continue
//      with the box ticked saves both settings on (and nothing is saved before it); then the welcome goes on
//      as it was. Its control: an unbreakable line planted in its last paragraph must be seen;
//   4. SETTINGS FOLDED: reopened (as a station reloads), Settings ▸ Appearance shows the fold note with
//      Show all reachable and its sections folded to their headings; Show all opens them.
// THE CONTROL, run at every size: the same pages with a 2400 px unbreakable line planted in an About-you
// answer and in the walk's list. The probe must see both overflow; if it does not, the check cannot fail
// and the probe says so instead of passing.
//
// exit: 0 every size clear · 1 a red, or a control that could not fail · 2 a page never drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FLOOR, SAFETY_CORE, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'firstrun-api.ts')
// Served under a name with no file behind it, beside the source, as the waterfalls probe does.
const STUB_API = join(UI, 'probe', '__firstrun-api.ts')
const SIZES = SAFETY_CORE
const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const HELPERS = `
  const reach = (el) => {
    if (!el) return false
    el.scrollIntoView({ block: 'nearest' })
    const q = el.getBoundingClientRect()
    if (q.width < 1 || q.height < 1 || q.top < 0 || q.left < 0 || q.bottom > innerHeight || q.right > innerWidth) return false
    const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return t != null && (t === el || el.contains(t))
  }
  const wider = (el) => (el ? el.scrollWidth - el.clientWidth : null)
  const plant = (el) => {
    if (!el || el.querySelector('.probe-wide')) return
    const s = document.createElement('span')
    s.className = 'probe-wide'
    s.textContent = 'W'.repeat(240)
    Object.assign(s.style, { whiteSpace: 'nowrap', overflowWrap: 'normal', display: 'inline-block', fontSize: '16px' })
    el.appendChild(s)
  }
  const buttonNamed = (root, re) => [...(root?.querySelectorAll('button') ?? [])].find((b) => re.test(b.textContent.trim()))
`


const dialogNamed = (re) => `[...document.querySelectorAll('.ui-dialog')].find((d) => ${re}.test(d.textContent))`

const ABOUT = (control) => `(() => { ${HELPERS}
  const d = ${dialogNamed('/How much have you done\\?/')}
  if (!d) return null
  // The experience question's answers: the first group (the radio count below it is the journeys probe's).
  const answers = [...(d.querySelector('.wizard-modes')?.querySelectorAll('.wizard-mode') ?? [])]
  if (${control}) plant(answers[0]?.querySelector('.wizard-mode-blurb'))
  const r = d.getBoundingClientRect()
  return {
    inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
    box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
    answers: answers.map((b) => [b.querySelector('.wizard-mode-label')?.textContent, reach(b)]),
    next: reach(buttonNamed(d, /^Next/)),
    // The dialog's screen-reader title is a 1 px clipped box (.sr-only): wider by design, never seen.
    dialog: Math.max(wider(d) ?? 0, ...[...d.querySelectorAll('*:not(.sr-only)')].map((e) => (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' ? e.scrollWidth - e.clientWidth : 0))),
    page: wider(document.scrollingElement),
  }
})()`

// The colour a CSS colour string paints, as "r,g,b" (the page's own parser: a canvas pixel).
const LOOK_HELPERS = `
  const rgb = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = '#000'; x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3).join(',') }
  // Any point of the control its own (a card is lost only when none of it can be pressed). That Stop TX lies over
  // no part of a choice is its own, stricter check: STOP below.
  const pressable = (el) => {
    if (!el) return false
    el.scrollIntoView({ block: 'nearest' })
    const q = el.getBoundingClientRect()
    if (q.width < 1 || q.height < 1) return false
    for (const fx of [0.5, 0.15, 0.85]) for (const fy of [0.5, 0.15, 0.85]) {
      const x = q.left + q.width * fx, y = q.top + q.height * fy
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue
      const t = document.elementFromPoint(x, y)
      if (t != null && (t === el || el.contains(t))) return true
    }
    return false
  }
`
const LOOK = (control) => `(async () => { ${HELPERS} ${LOOK_HELPERS}
  const d = document.querySelector('.ui-dialog.setup-wizard-look')
  if (!d || !d.querySelector('.theme-gallery-big')) return null
  const { SKINS } = await import('/src/features/skins.ts')
  const cards = [...d.querySelectorAll('.theme-card')]
  if (${control}) plant(cards[0]?.querySelector('.theme-card-line'))
  const r = d.getBoundingClientRect()
  // Each built-in theme's picture against the table: its page colour, and its dial's digits (the readout).
  const wrong = []
  for (const s of SKINS) {
    const t = d.querySelector('.theme-thumb[data-skin="' + s.id + '"]')
    if (!t) { wrong.push(s.id + ': no picture'); continue }
    if (${control} && s.id === SKINS[0].id) { t.removeAttribute('data-skin'); t.removeAttribute('data-theme') }
    const bg = rgb(getComputedStyle(t).backgroundColor), ink = rgb(getComputedStyle(t.querySelector('.theme-thumb-dial')).color)
    if (bg !== rgb(s.day['--bg'])) wrong.push(s.id + ': page ' + bg + ', not ' + rgb(s.day['--bg']))
    if (ink !== rgb(s.day['--readout'])) wrong.push(s.id + ': digits ' + ink + ', not ' + rgb(s.day['--readout']))
  }
  return {
    inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
    box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
    cards: cards.map((b) => [b.querySelector('.theme-card-name')?.textContent, pressable(b)]),
    builtIn: SKINS.length,
    wrong,
    sizes: [...d.querySelectorAll('.wizard-look-size .theme-chip')].map((b) => pressable(b)),
    next: (d.scrollTo(0, 0), reach(buttonNamed(d, /^Next/))),
    pageTheme: document.documentElement.getAttribute('data-theme'),
    dialog: Math.max(wider(d) ?? 0, ...[...d.querySelectorAll('*:not(.sr-only)')].map((e) => (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' ? e.scrollWidth - e.clientWidth : 0))),
    page: wider(document.scrollingElement),
  }
})()`
// Press a card by its theme's name; what the page and the dialog paint afterwards, against the table.
const PICK = (name) => `(async () => { ${LOOK_HELPERS}
  const d = document.querySelector('.ui-dialog.setup-wizard-look')
  const b = [...d.querySelectorAll('.theme-card')].find((c) => c.querySelector('.theme-card-name')?.textContent === ${JSON.stringify(name)})
  if (!b) return null
  b.click()
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  const { SKINS } = await import('/src/features/skins.ts')
  const s = SKINS.find((x) => x.id === document.documentElement.getAttribute('data-skin'))
  return {
    theme: document.documentElement.getAttribute('data-theme'),
    skin: document.documentElement.getAttribute('data-skin'),
    panel: rgb(getComputedStyle(d).backgroundColor),
    want: s ? rgb(s.day['--panel']) : null,
    pressed: [...d.querySelectorAll('.theme-card[aria-pressed="true"]')].map((c) => c.querySelector('.theme-card-name')?.textContent),
  }
})()`
// The marks of having seen the welcome (and of the two dialogs it replaced), removed: the next launch is an
// upgrader's first on this layout. In Full, with a UI scale it chose on the previous layout (the wizard run
// before it may have ended on Simple, which keeps a scale of its own).
const UNSEE = `for (const k of ['nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen', 'nexus.shell.zoomResetDone', 'nexus-layout']) localStorage.removeItem(k); localStorage.setItem('nexus-ui-scale-mode', '110'); 1`
// What forces the body's buttons onto the side Stop TX's mirror is on: the control of the stop check.
const WELCOME_PLANT = `.ui-dialog.shell-welcome:not([data-stop-side='right']) .shell-welcome-line { flex-direction: row-reverse !important } .ui-dialog.shell-welcome[data-stop-side='right'] .shell-welcome-line { flex-direction: row !important }`
const WELCOME = (control) => `(async () => { ${HELPERS}
  const d = document.querySelector('.ui-dialog.shell-welcome')
  if (!d) return null
  if (${control}) plant(d.querySelector('.shell-welcome-boards'))
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const go = [...d.querySelectorAll('.shell-welcome-foot .wizard-go')][0]
  const onScreen = (el) => {
    const q = el.getBoundingClientRect()
    if (q.width < 1 || q.height < 1 || q.top < 0 || q.left < 0 || q.bottom > innerHeight || q.right > innerWidth) return false
    const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return t != null && (t === el || el.contains(t))
  }
  const focus = document.activeElement === go
  const max = d.scrollHeight - d.clientHeight
  // The foot stays: Start operating on screen at the top, the middle and the end of the scroll.
  const footAt = []
  for (const f of [0, 0.5, 1]) { d.scrollTop = Math.round(f * max); await frame(); footAt.push(go ? onScreen(go) : false) }
  // STOP TX OVER NO BUTTON: every scroll position, 24 px at a time; a mirror's box against every button and link.
  const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  const b0 = d.getBoundingClientRect()
  const overBox = [...document.querySelectorAll('.stop-layer [data-stop-mirror]')].some((m) => meets(m.getBoundingClientRect(), b0))
  let style = null
  if (${control}) { style = document.createElement('style'); style.textContent = ${JSON.stringify(WELCOME_PLANT)}; document.head.appendChild(style); await frame() }
  const under = new Set()
  for (let y = 0; ; y += 24) {
    d.scrollTop = Math.min(y, max); await frame()
    const mirrors = [...document.querySelectorAll('.stop-layer [data-stop-mirror]')].map((m) => m.getBoundingClientRect()).filter((q) => q.width > 0 && q.height > 0)
    const box = d.getBoundingClientRect()
    for (const el of d.querySelectorAll('button, a')) {
      const q = el.getBoundingClientRect()
      // Only what is drawn inside the box's own scrollport can be pressed, or covered.
      if (q.bottom <= box.top || q.top >= box.bottom) continue
      if (mirrors.some((m) => meets(m, q))) under.add(el.textContent.trim())
    }
    if (y >= max) break
  }
  style?.remove()
  d.scrollTop = 0; await frame()
  const r = d.getBoundingClientRect()
  return {
    inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
    box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
    dialogs: document.querySelectorAll('.ui-dialog').length,
    focus,
    start: go?.textContent.trim() ?? null,
    scrolls: max > 1,
    footAt,
    overBox,
    layout: document.documentElement.getAttribute('data-layout'),
    maxH: d.style.getPropertyValue('--welcome-max-h') || null,
    side: d.dataset.stopSide ?? null,
    under: [...under],
    changed: [...d.querySelectorAll('[data-change="scale"] li')].map((li) => li.textContent),
    groups: [...d.querySelectorAll('[data-group]')].map((g) => g.dataset.group),
    rows: d.querySelectorAll('tbody tr').length,
    holes: /\{\{|\}\}/.test(d.textContent),
    // Each button and link, brought into view the way the keyboard brings it (scrollIntoView nearest).
    presses: [...d.querySelectorAll('button, a')].map((el) => [el.textContent.trim(), reach(el), Math.round(el.getBoundingClientRect().height)]),
    dialog: Math.max(wider(d) ?? 0, ...[...d.querySelectorAll('*:not(.sr-only)')].map((e) => (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' ? e.scrollWidth - e.clientWidth : 0))),
    page: wider(document.scrollingElement),
  }
})()`

// THE OPEN SPOTTING NETWORK STEP: the welcome's first page, or the whole of it on its own.
const OSN_STEP = (control) => `(async () => { ${HELPERS}
  const d = document.querySelector('.ui-dialog.shell-welcome')
  const step = d?.querySelector('.shell-osn')
  if (!step) return null
  if (${control}) plant([...step.querySelectorAll('p')].pop())
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const box = step.querySelector('.shell-osn-join input')
  const label = step.querySelector('.shell-osn-join')
  const go = d.querySelector('.shell-welcome-foot .wizard-go')
  const onScreen = (el) => {
    const q = el.getBoundingClientRect()
    if (q.width < 1 || q.height < 1 || q.top < 0 || q.left < 0 || q.bottom > innerHeight || q.right > innerWidth) return false
    const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return t != null && (t === el || el.contains(t))
  }
  const focus = document.activeElement === box
  const max = d.scrollHeight - d.clientHeight
  const footAt = []
  for (const f of [0, 0.5, 1]) { d.scrollTop = Math.round(f * max); await frame(); footAt.push(go ? onScreen(go) : false) }
  const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  const under = new Set()
  for (let y = 0; ; y += 24) {
    d.scrollTop = Math.min(y, max); await frame()
    const mirrors = [...document.querySelectorAll('.stop-layer [data-stop-mirror]')].map((m) => m.getBoundingClientRect()).filter((q) => q.width > 0 && q.height > 0)
    const area = d.getBoundingClientRect()
    for (const el of [label, go]) {
      const q = el.getBoundingClientRect()
      if (q.bottom <= area.top || q.top >= area.bottom) continue
      if (mirrors.some((m) => meets(m, q))) under.add(el.textContent.trim())
    }
    if (y >= max) break
  }
  d.scrollTop = 0; await frame()
  const r = d.getBoundingClientRect()
  return {
    inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
    box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
    dialogs: document.querySelectorAll('.ui-dialog').length,
    // Alone, the dialog's title is the step's and the page draws no heading of its own.
    alone: !step.querySelector('#shell-osn-title'),
    title: d.querySelector('.ui-dialog-title')?.textContent.trim() ?? null,
    focus,
    ticked: box?.checked ?? null,
    go: go?.textContent.trim() ?? null,
    footAt,
    under: [...under],
    holes: /\{\{|\}\}/.test(d.textContent),
    presses: [[label?.textContent.trim(), reach(box), Math.round(label?.getBoundingClientRect().height ?? 0)], [go?.textContent.trim(), reach(go), Math.round(go?.getBoundingClientRect().height ?? 0)]],
    dialog: Math.max(wider(d) ?? 0, ...[...d.querySelectorAll('*:not(.sr-only)')].map((e) => (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' ? e.scrollWidth - e.clientWidth : 0))),
    page: wider(document.scrollingElement),
  }
})()`
// Its Continue, as the operator presses it (the box left as it is).
const OSN_CONTINUE = `(() => { const d = document.querySelector('.ui-dialog.shell-welcome'); if (!d?.querySelector('.shell-osn')) return false; d.querySelector('.shell-welcome-foot .wizard-go').click(); return true })()`

// Every scroll position of the Look and feel step, from the top to the end, 4 px at a time: the choices
// under a Stop TX mirror at any of them. With `control`, the side column's floor is taken away first.
// The plant is the floor taken away, unless a check names another.
const FLOOR_PLANT = '.wizard-look-side { flex-basis: 0 !important }'
const STOP = (control, plant = FLOOR_PLANT) => `(async () => {
  const d = document.querySelector('.ui-dialog.setup-wizard-look')
  if (!d) return null
  const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  const planted = document.createElement('style')
  if (${control}) { planted.textContent = ${JSON.stringify(plant)}; document.head.appendChild(planted); await frame() }
  const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  const name = (e) => (e.querySelector('.theme-card-name')?.textContent ?? e.getAttribute('aria-label') ?? e.textContent).trim().slice(0, 40)
  const PRESSABLE = 'button, a[href], input, select, textarea, [role=button], [role=radio], [role=tab], [role=checkbox], [role=link], [tabindex]:not([tabindex="-1"])'
  const under = new Set()
  let mirrors = 0
  // Whether a mirror stands over the box at all: on a wide window the box is clear of Stop TX by its place alone.
  const box = d.getBoundingClientRect()
  let overBox = false
  const max = Math.max(0, d.scrollHeight - d.clientHeight)
  for (let y = 0; ; y = Math.min(max, y + 4)) {
    d.scrollTop = y
    await frame()
    const stops = [...document.querySelectorAll('.stop-layer [data-stop-mirror]')].map((m) => m.getBoundingClientRect()).filter((q) => q.width > 0)
    mirrors = Math.max(mirrors, stops.length)
    overBox ||= stops.some((m) => meets(m, box))
    // Everything in the box that can be pressed (the step dots, the cards, Text size, the Settings link, the foot
    // row), by the part of it the operator can see: clipped by every box it is in, the dialog's own included.
    for (const c of d.querySelectorAll(PRESSABLE)) {
      const r = c.getBoundingClientRect()
      let q = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
      for (let e = c.parentElement; e && e !== document.body; e = e.parentElement) {
        if (e !== d && getComputedStyle(e).overflow === 'visible') continue
        const k = e.getBoundingClientRect()
        q = { left: Math.max(q.left, k.left), top: Math.max(q.top, k.top), right: Math.min(q.right, k.right), bottom: Math.min(q.bottom, k.bottom) }
      }
      if (q.right > q.left && q.bottom > q.top && stops.some((m) => meets(q, m))) under.add(name(c) + ' at scroll ' + Math.round(d.scrollTop))
    }
    if (y >= max) break
  }
  d.scrollTop = 0
  planted.remove()
  await frame()
  return { mirrors, overBox, under: [...under] }
})()`
function stopFaults(m) {
  if (!m) return ['Look and feel was not on screen for the Stop TX check']
  const f = []
  // No mirror at all would pass the check by measuring nothing: over the FT screen there is always one.
  if (m.mirrors < 1) f.push('no Stop TX mirror stands over Look and feel, so nothing was measured')
  for (const u of m.under) f.push(`Stop TX lies over the choice "${u}"`)
  return f
}

const CLICK = (re) => `(() => { ${HELPERS}
  const d = document.querySelector('.ui-dialog'); const b = buttonNamed(d, ${re}); if (!b) return false; b.click(); return true })()`

const FINISH = `(() => { ${HELPERS}
  const d = document.querySelector('.ui-dialog')
  const f = buttonNamed(d, /^Finish/)
  if (!f) return null
  const pressed = (re) => buttonNamed(d, re)?.getAttribute('aria-pressed')
  return { finish: reach(f), label: f.textContent, guide: pressed(/^Show me Getting started|Getting started/), walk: pressed(/^Walk me through/) }
})()`

const WALK = (control) => `(() => { ${HELPERS}
  const d = ${dialogNamed('/Your first FT8 contact/')}
  if (!d) return null
  const list = d.querySelector('.first-contact-steps')
  if (${control}) plant(list?.querySelector('li'))
  const r = d.getBoundingClientRect()
  return {
    inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
    box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
    lines: [...(list?.querySelectorAll('li') ?? [])].map((li) => reach(li)),
    gotIt: reach(buttonNamed(d, /^Got it/)),
    dialog: Math.max(wider(d) ?? 0, wider(list) ?? 0, ...[...(list?.querySelectorAll('li') ?? [])].map((e) => e.scrollWidth - e.clientWidth)),
    page: wider(document.scrollingElement),
    guideOpen: !!document.querySelector('.gsg-dialog'),
  }
})()`

const FOLD = `(() => { ${HELPERS}
  const note = document.querySelector('.settings-fold-note')
  if (!note) return null
  const folded = [...document.querySelectorAll('.settings-section[data-folded]')]
  return {
    tab: document.querySelector('.settings-tab.active')?.textContent.trim() ?? null,
    note: reach(note),
    showAll: reach(buttonNamed(note, /^Show all/)),
    folded: folded.map((f) => [f.id, Math.round(f.getBoundingClientRect().height), reach(f.querySelector('legend'))]),
    page: wider(document.scrollingElement),
  }
})()`

function aboutFaults(m) {
  const f = []
  if (!m.inside) f.push(`the wizard is not inside the window (${m.box})`)
  if (m.answers.length !== 3) f.push(`${m.answers.length} answers, not 3`)
  for (const [label, on] of m.answers) if (!on) f.push(`the answer "${label}" is not reachable`)
  if (!m.next) f.push('Next is not reachable')
  if (m.dialog > 0) f.push(`the wizard scrolls sideways by ${m.dialog} px`)
  if (m.page > 0) f.push(`the page scrolls sideways by ${m.page} px`)
  return f
}
function lookFaults(m) {
  const f = []
  if (!m.inside) f.push(`Look and feel is not inside the window (${m.box})`)
  if (m.cards.length !== 3 + m.builtIn) f.push(`${m.cards.length} cards, not ${3 + m.builtIn}`)
  for (const [name, on] of m.cards) if (!on) f.push(`the card "${name}" cannot be pressed`)
  if (m.sizes.length !== 3 || m.sizes.some((on) => !on)) f.push(`Text size: ${JSON.stringify(m.sizes)}`)
  if (!m.next) f.push('Look and feel: Next is not reachable')
  for (const w of m.wrong) f.push(`a picture does not paint its theme on a ${m.pageTheme} page (${w})`)
  if (m.dialog > 0) f.push(`Look and feel scrolls sideways by ${m.dialog} px`)
  if (m.page > 0) f.push(`the page scrolls sideways by ${m.page} px`)
  return f
}
const WELCOME_GROUPS = 6
function welcomeFaults(m, { changed = true } = {}) {
  const f = []
  if (!m.inside) f.push(`the welcome is not inside the window (${m.box})`)
  if (m.dialogs !== 1) f.push(`${m.dialogs} dialogs open, not the welcome alone`)
  if (!m.focus) f.push('the keyboard is not on Start operating')
  if (changed && m.changed.length !== 1) f.push(`the UI scale lines read ${JSON.stringify(m.changed)}`)
  if (m.groups.length !== WELCOME_GROUPS) f.push(`${m.groups.length} groups, not ${WELCOME_GROUPS}`)
  if (m.rows < 20) f.push(`${m.rows} rows in the table`)
  if (m.holes) f.push('a sentence has an unfilled {{word}}')
  m.footAt.forEach((on, i) => { if (!on) f.push(`Start operating is not on screen at the ${['top', 'middle', 'end'][i]} of the scroll`) })
  for (const [name, on, h] of m.presses) {
    if (!on) f.push(`"${name}" cannot be reached`)
    if (h < 24) f.push(`"${name}" is ${h} px tall`)
  }
  for (const name of m.under) f.push(`Stop TX lies over "${name}"`)
  if (m.dialog > 0) f.push(`the welcome scrolls sideways by ${m.dialog} px`)
  if (m.page > 0) f.push(`the page scrolls sideways by ${m.page} px`)
  return f
}
function osnFaults(m, { alone }) {
  const f = []
  if (!m.inside) f.push(`the Open Spotting Network step is not inside the window (${m.box})`)
  if (m.dialogs !== 1) f.push(`${m.dialogs} dialogs open, not the step alone`)
  if (m.alone !== alone) f.push(alone ? 'the step came with the rest of the welcome' : 'the step was not the welcome\'s first page')
  if (!m.focus) f.push('the keyboard is not on the step\'s box')
  if (m.ticked !== true) f.push('the step\'s box is not ticked as it opens')
  if (m.holes) f.push('a sentence of the step has an unfilled {{word}}')
  m.footAt.forEach((on, i) => { if (!on) f.push(`the step\'s Continue is not on screen at the ${['top', 'middle', 'end'][i]} of the scroll`) })
  for (const [name, on, h] of m.presses) {
    if (!on) f.push(`"${name}" cannot be reached`)
    if (h < 24) f.push(`"${name}" is ${h} px tall`)
  }
  for (const name of m.under) f.push(`Stop TX lies over "${name}"`)
  if (m.dialog > 0) f.push(`the step scrolls sideways by ${m.dialog} px`)
  if (m.page > 0) f.push(`the page scrolls sideways by ${m.page} px`)
  return f
}
function walkFaults(m) {
  const f = []
  if (!m.inside) f.push(`the walk is not inside the window (${m.box})`)
  if (m.lines.length !== 4) f.push(`${m.lines.length} lines, not 4`)
  m.lines.forEach((on, i) => { if (!on) f.push(`line ${i + 1} is not on screen`) })
  if (!m.gotIt) f.push('Got it is not reachable')
  if (m.dialog > 0) f.push(`the walk scrolls sideways by ${m.dialog} px`)
  if (m.page > 0) f.push(`the page scrolls sideways by ${m.page} px`)
  if (m.guideOpen) f.push('the walk opened over the guide')
  return f
}

const realSrc = await readFile(REAL_API, 'utf8')
const stubSrc = await readFile(STUB_SRC, 'utf8')
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode =
  stubSrc +
  `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return [] }`).join('\n')
const swap = {
  name: 'firstrun-probe-api',
  enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) {
    return id === STUB_API ? stubCode : null
  },
}

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-firstrun-probe-'))
const server = await createServer({
  root: UI,
  configFile: join(UI, 'vite.config.ts'),
  cacheDir,
  logLevel: 'warn',
  plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()


async function run(size, control) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (expression, tries = 80) => {
    for (let i = 0; i < tries; i++) {
      await sleep(200)
      const v = await evaluate(expression).catch(() => null)
      if (v) return v
    }
    return null
  }
  // Escape where Radix listens for it (the dismissable layer's document listener), from the open dialog.
  const escape = () =>
    evaluate(`(() => { const d = document.querySelector('.gsg-dialog') ?? document.querySelector('.ui-dialog'); (d ?? document).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1 })()`)
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(size))
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    // A fresh install: nothing stored, so the wizard opens by itself.
    await evaluate(`localStorage.clear(); localStorage.setItem('tempo-theme', 'dark'); 1`)
    await call('Page.navigate', { url: `${origin}/#operate` })
    if (!(await until(ABOUT(false)))) return { error: 'the wizard never opened on About you' }
    // Measured once the dialog's open animation has settled.
    await sleep(800)
    const about = await evaluate(ABOUT(control))
    await evaluate(CLICK('/^New to the hobby/'))
    // One Next on: Look and feel. Measured once the wider box has settled.
    await evaluate(CLICK('/^Next/'))
    if (!(await until(LOOK(false)))) return { error: 'the wizard never showed Look and feel after About you' }
    await sleep(500)
    if (control) {
      const stop = await evaluate(STOP(true))
      const look = await evaluate(LOOK(true))
      // Look and feel → station → rig → log → layout → Finish (the Layout step, Full or Simple).
      for (let i = 0; i < 5; i++) { await evaluate(CLICK('/^Next/')); await sleep(250) }
      await evaluate(CLICK('/^Finish/'))
      await until(`!!document.querySelector('.gsg-dialog')`)
      await sleep(500)
      await escape()
      const walk = await until(WALK(true))
      // The welcome, with an unbreakable line planted in it and its buttons forced under Stop TX.
      // (Stored from the blank page: the app, still up, writes its own scale back as it goes.)
      await call('Page.navigate', { url: `${origin}/probe-blank` })
      await sleep(200)
      await evaluate(UNSEE)
      await call('Page.navigate', { url: `${origin}/#operate` })
      await until(`!!document.querySelector('.ui-dialog.shell-welcome')`)
      await sleep(800)
      // The step leads (it was never answered on this run): its control, then on to the welcome.
      const osn = await evaluate(OSN_STEP(true))
      await evaluate(OSN_CONTINUE)
      await sleep(400)
      const welcome = await evaluate(WELCOME(true))
      return { about, look, stop, walk, osn, welcome }
    }
    // The pictures on a dark page, then a pick of each kind, then the pictures again on a light page. It ends
    // on Dark, the theme the rest of this probe is measured in.
    const look = await evaluate(LOOK(false))
    const stop = await evaluate(STOP(false))
    const picks = []
    for (const name of ['Lagoon', 'Amber LCD', 'Paper']) picks.push([name, await evaluate(PICK(name))])
    const lookLight = await evaluate(LOOK(false))
    const backToDark = await evaluate(PICK('Dark'))
    // Look and feel → station → rig → log → layout → Finish (the Layout step, Full or Simple).
    for (let i = 0; i < 5; i++) { await evaluate(CLICK('/^Next/')); await sleep(250) }
    const finish = await until(FINISH)
    await evaluate(`window.__errs = []; addEventListener('error', (e) => __errs.push('E ' + e.message + ' ' + String(e.error?.stack).slice(0, 600))); addEventListener('unhandledrejection', (e) => __errs.push('R ' + String(e.reason))); const ce = console.error; console.error = (...a) => { __errs.push('C ' + a.map(String).join(' ').slice(0, 300)); ce(...a) }; 1`)
    await evaluate(CLICK('/^Finish/'))
    const written = await until(`(() => { const w = window.__probeWritten(); return w.length ? w : null })()`)
    const guide = await until(`!!document.querySelector('.gsg-dialog')`)
    await sleep(500)
    await escape()
    const errs = await evaluate('window.__errs')
    const walk = await until(WALK(false))
    const walkWhy = walk ? null : await evaluate(`[...document.querySelectorAll('.ui-dialog')].map((d) => d.className + ': ' + d.textContent.slice(0, 80))`)
    if (walk) await evaluate(`(() => { ${HELPERS} const d = ${dialogNamed('/Your first FT8 contact/')}; buttonNamed(d, /^Got it/)?.click(); return 1 })()`)
    const walkGone = await until(`![...document.querySelectorAll('.ui-dialog')].some((d) => /Your first FT8 contact/.test(d.textContent))`, 20)
    // The first run ends with the Open Spotting Network step, on its own. Nothing is saved for it until its
    // Continue; with the box ticked, Continue saves both settings on.
    const osnAlone = await until(OSN_STEP(false), 40)
    const osnBefore = await evaluate('JSON.stringify(window.__probeOsn())')
    if (osnAlone) await evaluate(OSN_CONTINUE)
    const osnSaved = await until(`(() => { const s = window.__probeOsn(); return s.length && !document.querySelector('.ui-dialog.shell-welcome') ? JSON.stringify(s) : null })()`, 20)
    // A station reopening: the answer is stored, the wizard seen. Settings, Appearance tab.
    await call('Page.navigate', { url: `${origin}/#operate` })
    await until(`document.querySelector('.app') != null && !document.querySelector('.app.loading')`, 100)
    await sleep(500)
    const navd = await evaluate(`(() => { const b = [...document.querySelectorAll('button, a')].find((x) => [x.getAttribute('aria-label'), x.title, x.textContent].some((v) => (v ?? '').trim() === 'Settings')); b?.click(); return !!b })()`)
    await until(`!!document.querySelector('.settings-tabs')`, 100)
    await evaluate(`(() => { const b = [...document.querySelectorAll('.settings-tab')].find((x) => x.textContent.trim() === 'Appearance'); b?.click(); return !!b })()`)
    const fold = await until(FOLD, 60)
    const foldWhy = fold ? null : await evaluate(`({ navd: ${navd}, hash: location.hash, tabs: [...document.querySelectorAll('.settings-tab')].map((t) => t.textContent.trim()), active: document.querySelector('.settings-tab.active')?.textContent, level: document.querySelector('select[aria-label="Your experience"]')?.value ?? null, stored: localStorage.getItem('probe.level'), dialogs: document.querySelectorAll('.ui-dialog').length, sections: document.querySelectorAll('.settings-section').length })`)
    let opened = null
    if (fold) {
      await evaluate(`(() => { const n = document.querySelector('.settings-fold-note'); [...n.querySelectorAll('button')].find((b) => /^Show all/.test(b.textContent.trim()))?.click(); return 1 })()`)
      opened = await until(`(() => document.querySelector('.settings-fold-note') ? null : { folded: document.querySelectorAll('.settings-section[data-folded]').length, theme: Math.round(document.getElementById('settings-theme')?.getBoundingClientRect().height ?? 0) })()`, 20)
    }
    // An install set up under the previous layout: the same station, without the marks that it saw the welcome,
    // and with a UI scale it chose there.
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(200)
    await evaluate(UNSEE)
    await call('Page.navigate', { url: `${origin}/#operate` })
    let welcome = (await until(`!!document.querySelector('.ui-dialog.shell-welcome')`, 60)) ? true : null
    // Answered once (above), the step does not lead the welcome.
    const osnAgain = welcome ? await evaluate(`!!document.querySelector('.ui-dialog.shell-welcome .shell-osn')`) : null
    let chose = null
    let welcomeAgain = null
    if (welcome) {
      await sleep(800)
      welcome = await evaluate(WELCOME(false))
      await evaluate(`(() => { ${HELPERS} buttonNamed(document.querySelector('.ui-dialog.shell-welcome'), /^Choose a theme/)?.click(); return 1 })()`)
      chose = await until(`(() => { const g = document.querySelector('#settings-theme .theme-gallery'); return g && !document.querySelector('.ui-dialog.shell-welcome') ? { cards: g.querySelectorAll('.theme-card').length, tab: document.querySelector('.settings-tab.active')?.textContent.trim() ?? null, seen: ['nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen'].map((k) => localStorage.getItem(k)).join('') } : null })()`, 60)
      await call('Page.navigate', { url: `${origin}/probe-blank` })
      await sleep(200)
      await call('Page.navigate', { url: `${origin}/#operate` })
      await until(`document.querySelector('.app') != null && !document.querySelector('.app.loading')`, 100)
      await sleep(1200)
      welcomeAgain = await evaluate(`document.querySelectorAll('.ui-dialog').length`)
    }
    return { about, look, stop, picks, lookLight, backToDark, finish, written, guide, errs, walk, walkWhy, walkGone, osnAlone, osnBefore, osnSaved, osnAgain, fold, foldWhy, opened, welcome, chose, welcomeAgain }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

// OVER SIMPLE: Stop TX stands elsewhere there (the foot of Simple FT; the top of Simple's Settings, which a re-run
// opens over), and the Look and feel step reads where (WizardLook useStopClear) rather than assuming Full FT's
// strip. `first`: a first run over Simple FT, where the box ends above Stop TX at its foot (control: the box
// held at its full height). `rerun`: Settings ▸ Re-run setup wizard, then Back to Look and feel (control: the
// floor taken away).
const SIMPLE_PLANT = { first: '.ui-dialog.setup-wizard-look { max-height: 93vh !important }', rerun: FLOOR_PLANT }
async function simpleRun(size, mode, control) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (expression, tries = 80) => {
    for (let i = 0; i < tries; i++) {
      await sleep(200)
      const v = await evaluate(expression).catch(() => null)
      if (v) return v
    }
    return null
  }
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(size))
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    const seen = mode === 'rerun' ? `localStorage.setItem('probe.seen', '1'); localStorage.setItem('probe.level', 'experienced');` : ''
    await evaluate(`localStorage.clear(); localStorage.setItem('tempo-theme', 'dark'); localStorage.setItem('nexus-layout', 'simple'); localStorage.setItem('nexus.shell.lookSeen', '1'); ${seen} 1`)
    if (mode === 'first') {
      await call('Page.navigate', { url: `${origin}/#operate` })
      if (!(await until(ABOUT(false)))) return { error: 'the wizard never opened on About you over Simple' }
      await sleep(800)
      await evaluate(CLICK('/^New to the hobby/'))
      await evaluate(CLICK('/^Next/'))
    } else {
      await call('Page.navigate', { url: `${origin}/#settings` })
      if (!(await until(`!!document.querySelector('.settings-tabs [role=tab]')`))) return { error: 'Settings never drew over Simple' }
      // Re-run lives on the Radio tab: through the tabs until it is drawn.
      const pressed = await until(`(() => { const b = [...document.querySelectorAll('.settings-linkbtn')].find((b) => /Re-run setup wizard/.test(b.textContent)); if (b) { b.click(); return true } const tabs = [...document.querySelectorAll('.settings-tabs [role=tab]')]; window.__ti = ((window.__ti ?? -1) + 1) % Math.max(1, tabs.length); tabs[window.__ti]?.click(); return false })()`, 60)
      if (!pressed) return { error: 'Re-run setup wizard was not found in Settings over Simple' }
      if (!(await until(`!!document.querySelector('.ui-dialog.setup-wizard input')`))) return { error: 'the re-run never opened' }
      await sleep(500)
      await evaluate(CLICK('/Back/'))
    }
    if (!(await until(LOOK(false)))) return { error: `Look and feel never showed (${mode} over Simple)` }
    await sleep(600)
    const layout = await evaluate(`document.documentElement.getAttribute('data-layout')`)
    return { layout, stop: await evaluate(STOP(control, SIMPLE_PLANT[mode])) }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

// THE WELCOME IN ONE LANGUAGE: a station set up under the previous layout, launching this one.
async function localeRun(size, locale, { simple = false, hash = '#operate', control = false } = {}) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(size))
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    await evaluate(`localStorage.clear(); localStorage.setItem('tempo-theme', 'dark'); localStorage.setItem('probe.seen', '1'); localStorage.setItem('probe.level', 'experienced'); localStorage.setItem('nexus.features.wizardSeen', '1'); localStorage.setItem('nexus.locale', ${JSON.stringify(locale)}); ${simple ? `localStorage.setItem('nexus-layout', 'simple'); localStorage.setItem('nexus-ui-scale-mode-simple', '110');` : ''} 1`)
    await call('Page.navigate', { url: `${origin}/${hash}` })
    for (let i = 0; i < 80; i++) {
      await sleep(200)
      if (await evaluate(`!!document.querySelector('.ui-dialog.shell-welcome')`).catch(() => false)) break
    }
    await sleep(800)
    // The step leads the welcome here (never answered): measured, then past it, as the operator goes.
    const osn = await evaluate(OSN_STEP(false))
    if (osn) {
      await evaluate(OSN_CONTINUE)
      await sleep(400)
    }
    const welcome = await evaluate(WELCOME(control))
    return welcome ? { ...welcome, osn } : { error: 'the welcome screen never opened' }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

let code = 0
let stopControls = 0
let welcomeStopControls = 0
try {
  for (const size of SIZES) {
    const tag = size.name
    const r = await run(size, false)
    console.log(`firstrun-probe: ${tag}: ${JSON.stringify(r)}`)
    if (r.error) {
      console.error(`firstrun-probe: at ${tag} ${r.error}`)
      code = 2
      continue
    }
    const red = [...aboutFaults(r.about), ...lookFaults(r.look), ...lookFaults(r.lookLight), ...stopFaults(r.stop)]
    if (r.look.pageTheme !== 'dark' || r.lookLight.pageTheme !== 'light') red.push(`the pictures were read on a ${r.look.pageTheme} page and a ${r.lookLight.pageTheme} one, not dark and light`)
    for (const [name, p] of r.picks) {
      if (!p) red.push(`no card named ${name}`)
      else {
        if (p.pressed.join() !== name) red.push(`after ${name} the pressed card is ${JSON.stringify(p.pressed)}`)
        if (!p.want || p.panel !== p.want) red.push(`picking ${name} did not repaint: the dialog is ${p.panel}, the theme's panel ${p.want} (page ${p.theme}/${p.skin})`)
      }
    }
    if (!r.backToDark || r.backToDark.theme !== 'dark' || r.backToDark.skin !== null) red.push(`Dark did not put the standard dark page back: ${JSON.stringify(r.backToDark)}`)
    if (!r.welcome) red.push('the welcome screen did not open for an install set up under the previous layout')
    else {
      red.push(...welcomeFaults(r.welcome))
      if (!r.chose) red.push('Choose a theme did not land on the theme gallery in Settings')
      else if (r.chose.cards < 14 || r.chose.tab !== 'Appearance' || r.chose.seen !== '111') red.push(`after Choose a theme: ${JSON.stringify(r.chose)}`)
      if (r.welcomeAgain) red.push(`${r.welcomeAgain} dialog(s) on the next launch: the welcome, or one it replaced, came back`)
    }
    if (!r.finish?.finish) red.push('Finish is not reachable')
    if (r.finish && (r.finish.guide !== 'true' || r.finish.walk !== 'true')) red.push(`the guide/walk offers read ${r.finish.guide}/${r.finish.walk}, not ticked`)
    if (JSON.stringify(r.written) !== '["newToHobby"]') red.push(`the answer written was ${JSON.stringify(r.written)}`)
    if (!r.guide) red.push('the guide did not open after Finish')
    if (!r.walk) red.push('the walk did not open after the guide closed')
    else red.push(...walkFaults(r.walk))
    if (!r.walkGone) red.push('Got it did not close the walk')
    if (!r.osnAlone) red.push('the Open Spotting Network step did not open on its own after the walk')
    else red.push(...osnFaults(r.osnAlone, { alone: true }))
    if (r.osnBefore !== '[]') red.push(`something was saved for the step before its Continue: ${r.osnBefore}`)
    if (r.osnSaved !== JSON.stringify([{ takePart: true, showScores: true }])) red.push(`the step's Continue with the box ticked saved ${r.osnSaved}`)
    if (r.osnAgain) red.push('the step led the welcome again after it was answered')
    if (!r.fold) red.push('Settings ▸ Appearance showed no fold note')
    else {
      if (r.fold.tab !== 'Appearance') red.push(`the ${r.fold.tab} tab, not Appearance`)
      if (!r.fold.note || !r.fold.showAll) red.push('the fold note or Show all is not reachable')
      if (r.fold.folded.length < 3) red.push(`${r.fold.folded.length} sections folded on Appearance`)
      for (const [id, h, legend] of r.fold.folded) {
        if (h > 80) red.push(`${id} is ${h} px tall while folded`)
        if (!legend && h > 0) { /* off screen below: reach() needs it scrolled, which it does */ }
      }
      if (r.fold.page > 0) red.push(`the page scrolls sideways by ${r.fold.page} px`)
    }
    if (!r.opened) red.push('Show all did not open the tab')
    else if (r.opened.folded !== 0 || r.opened.theme <= 80) red.push(`after Show all: ${JSON.stringify(r.opened)}`)
    if (r.welcome && r.welcome.layout !== 'full') red.push(`the screen under the welcome was ${r.welcome.layout}, not Full`)
    if (red.length) {
      console.error(`firstrun-probe: RED at ${tag} — ${red.join('; ')}`)
      code = code || 1
    }
    const c = await run(size, true)
    const caughtAbout = c.about ? aboutFaults(c.about).filter((s) => s.includes('sideways')) : []
    const caughtWalk = c.walk ? walkFaults(c.walk).filter((s) => s.includes('sideways')) : []
    const caughtOsn = c.osn ? osnFaults(c.osn, { alone: false }).filter((s) => s.includes('sideways')) : []
    const lookSeen = c.look ? lookFaults(c.look) : []
    const caughtLook = lookSeen.filter((s) => s.includes('sideways'))
    const caughtPaint = lookSeen.filter((s) => s.includes('does not paint'))
    const welcomeSeen = c.welcome ? welcomeFaults(c.welcome) : []
    const caughtWelcome = welcomeSeen.filter((s) => s.includes('sideways'))
    const caughtStop = c.stop ? stopFaults(c.stop).filter((s) => s.startsWith('Stop TX lies over')) : []
    console.log(`firstrun-probe: CONTROL ${tag}: about ${JSON.stringify(caughtAbout)} look ${JSON.stringify(caughtLook)} paint ${JSON.stringify(caughtPaint)} walk ${JSON.stringify(caughtWalk)} welcome ${JSON.stringify(caughtWelcome)} stop ${c.stop?.overBox ? JSON.stringify(caughtStop.slice(0, 2)) : '(Stop TX is clear of the box here)'}`)
    // The floor's control can only fail where Stop TX stands over the box; it must, at least at the smallest window.
    if (c.stop?.overBox) {
      stopControls++
      if (!caughtStop.length) {
        console.error(`firstrun-probe: CONTROL FAILED at ${tag} — the side column's floor taken away put no choice under Stop TX; the check cannot fail`)
        code = code || 1
      }
    }
    // (Over Full FT no button's way through the scroll crosses Stop TX on either side: the buttons are at the
    // box's top and at its end, the mirror part way down. The side is tested over Simple's Settings, below.)
    console.log(`firstrun-probe: CONTROL ${tag}: osn ${JSON.stringify(caughtOsn)}`)
    if (!caughtAbout.length || !caughtWalk.length || !caughtLook.length || !caughtWelcome.length || !caughtOsn.length) {
      console.error(`firstrun-probe: CONTROL FAILED at ${tag} — a planted overflow was not seen; the check cannot fail`)
      code = code || 1
    }
    if (!caughtPaint.length) {
      console.error(`firstrun-probe: CONTROL FAILED at ${tag} — a picture stripped of its theme still matched the table; the paint check cannot fail`)
      code = code || 1
    }
  }
  for (const mode of ['first', 'rerun']) {
    const tag = `${BELOW_FLOOR.name} over Simple (${mode === 'first' ? 'a first run over Simple FT' : 're-run from Settings'})`
    const r = await simpleRun(BELOW_FLOOR, mode, false).catch((e) => ({ error: String(e) }))
    const c = await simpleRun(BELOW_FLOOR, mode, true).catch((e) => ({ error: String(e) }))
    console.log(`firstrun-probe: ${tag}: ${JSON.stringify(r)} CONTROL ${JSON.stringify(c.stop?.under?.slice(0, 2) ?? c)}`)
    if (r.error || c.error) {
      console.error(`firstrun-probe: at ${tag} ${r.error ?? c.error}`)
      code = 2
      continue
    }
    const red = stopFaults(r.stop)
    if (r.layout !== 'simple') red.push(`the screen under the box was ${r.layout}, not Simple`)
    if (red.length) {
      console.error(`firstrun-probe: RED at ${tag} — ${red.join('; ')}`)
      code = code || 1
    }
    if (!stopFaults(c.stop).some((f) => f.startsWith('Stop TX lies over'))) {
      console.error(`firstrun-probe: CONTROL FAILED at ${tag} — ${SIMPLE_PLANT[mode]} put no choice under Stop TX; the check cannot fail`)
      code = code || 1
    }
  }
  // THE WELCOME IN ALL NINE LANGUAGES, at the floor: Russian and German decide the column widths, not English.
  for (const locale of LOCALES) {
    const tag = `${FLOOR.name} in ${locale}`
    const r = await localeRun(FLOOR, locale).catch((e) => ({ error: String(e) }))
    console.log(`firstrun-probe: welcome ${tag}: ${JSON.stringify(r)}`)
    if (r.error) {
      console.error(`firstrun-probe: at ${tag} ${r.error}`)
      code = 2
      continue
    }
    const red = welcomeFaults(r, { changed: false })
    if (locale !== 'en' && r.start === 'Start operating') red.push('the welcome was drawn in English')
    if (!r.osn) red.push('the Open Spotting Network step did not lead the welcome')
    else {
      red.push(...osnFaults(r.osn, { alone: false }))
      if (locale !== 'en' && r.osn.go === 'Continue') red.push('the step was drawn in English')
    }
    if (red.length) {
      console.error(`firstrun-probe: RED at ${tag} — ${red.join('; ')}`)
      code = code || 1
    }
  }
  // THE WELCOME OVER SIMPLE, where Stop TX stands elsewhere: at the foot of Simple FT (the box ends above it), and
  // at the top of the right side of Simple's Settings, where the buttons of "Changed on this computer" would stand
  // (they take the other side). The control, on Settings: the buttons forced back onto Stop TX's side.
  for (const [size, hash] of [[BELOW_FLOOR, '#operate'], [FLOOR, '#operate'], [BELOW_FLOOR, '#settings'], [FLOOR, '#settings']]) {
    const tag = `${size.name} over Simple ${hash === '#operate' ? 'FT' : 'Settings'}`
    const r = await localeRun(size, 'en', { simple: true, hash }).catch((e) => ({ error: String(e) }))
    console.log(`firstrun-probe: welcome ${tag}: ${JSON.stringify(r)}`)
    if (r.error) {
      console.error(`firstrun-probe: at ${tag} ${r.error}`)
      code = 2
      continue
    }
    const red = welcomeFaults(r)
    if (r.layout !== 'simple') red.push(`the screen under the welcome was ${r.layout}, not Simple`)
    if (!r.osn) red.push('the Open Spotting Network step did not lead the welcome')
    else red.push(...osnFaults(r.osn, { alone: false }))
    if (red.length) {
      console.error(`firstrun-probe: RED at ${tag} — ${red.join('; ')}`)
      code = code || 1
    }
    if (hash !== '#settings') continue
    const c = await localeRun(size, 'en', { simple: true, hash, control: true }).catch((e) => ({ error: String(e) }))
    const caught = c.error ? [] : welcomeFaults(c).filter((f) => f.startsWith('Stop TX lies over'))
    console.log(`firstrun-probe: CONTROL welcome ${tag}: side ${c.side} ${JSON.stringify(caught)}`)
    if (caught.length) welcomeStopControls++
  }
  if (!welcomeStopControls) {
    console.error('firstrun-probe: CONTROL FAILED — the welcome\'s buttons forced onto Stop TX\'s side came under it at no size; the check cannot fail')
    code = code || 1
  }
  if (!stopControls) {
    console.error('firstrun-probe: CONTROL FAILED — Stop TX stood over the Look and feel box at no size, so its floor was never tested')
    code = code || 1
  }
  if (code === 0) console.log(`firstrun-probe: PASS — About you with its three answers and Next on screen, Look and feel with every card pressable and Stop TX over nothing pressable at any scroll (over Full, and over Simple on a first run and a re-run from Settings), every picture painting its own theme on a dark page and a light one and a pick repainting the dialog, Finish writes the answer, the guide then the walk with its four lines and Got it on screen, Settings ▸ Appearance folded with Show all reachable and opening it, the Open Spotting Network step alone after the walk and as the welcome's first page (in every language and over Simple), ticked, the keyboard on its box, its Continue saving both settings on and nothing before it, the welcome screen once, as one dialog, with the keyboard on Start operating, the UI scale line and Keep, every group and row, every button reachable, the foot in view through the scroll, Stop TX over no button at any scroll and Choose a theme landing on the gallery, nothing sideways, at ${SIZES.map((s) => s.name).join(', ')}, at ${FLOOR.name} in ${LOCALES.join(', ')}, and over Simple FT and Simple's Settings at ${BELOW_FLOOR.name} and ${FLOOR.name}; each control caught`)
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
