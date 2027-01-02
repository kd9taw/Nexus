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
//   1c. YOUR STATION: callsign, grid, and the antenna type, gain and power under them, each reachable with Next,
//      nothing sideways, at every size. From the floor up, in all nine languages, the page is WHOLE: the dialog has
//      nothing to scroll, also with the type that shows the longest note, and type, gain and power stand on one line, no
//      type's name cut. Its control: a block 300 px tall planted
//      in it must be seen. FIRSTRUN_SHOTS=<dir> keeps its picture at the floor in English and German;
//   2. FINISH: after "New to the hobby" and Next through the steps, the guide and walk offers are ticked and
//      Finish is reachable; Finish writes the answer (newToHobby) through its writer;
//   3. GUIDE, THEN WALK: the Getting started guide opens first; closed, the first-contact walk opens, its
//      four lines and Got it on screen, nothing sideways;
//   5. THE WELCOME SCREEN (shell/Welcome.tsx): an install set up under the previous layout (the marks of
//      having seen it removed, a UI scale of 110 % stored) opens on "Welcome to the new Nexus", ONE dialog,
//      inside the window: the keyboard on Start operating; "Changed on this computer" with the scale line
//      and Keep; all six groups and every row of the table; every button and link reachable with the
//      keyboard's own scroll; Start operating on screen at the top, the middle and the end of the scroll
//      (the foot stays); nothing sideways. "Choose a theme" lands on the theme gallery in Settings and the
//      welcome does not come back. AT THE FLOOR, IN ALL NINE LANGUAGES: the same reach, foot and sideways
//      checks. OVER SIMPLE (Simple FT and Simple's Settings): the same at 1366×768 at 175 % and at the floor;
//   6. THE OPEN SPOTTING NETWORK STEP (shell/OsnStep.tsx): a new install meets it ALONE once the walk has
//      closed, and an install set up under the previous layout meets it as the welcome's FIRST page (in all
//      nine languages at the floor, and over Simple): inside the window, one dialog, the keyboard on its box,
//      the box UNTICKED as it opens (opt-in) and reachable with its words at least 24 px tall, its link to
//      the network's account of your data reachable (a link inside a sentence, so no height floor),
//      Continue AND the whole box (it stands in the foot beside Continue) on screen at the top, the middle
//      and the end of the scroll, nothing sideways. Ticked, its Continue saves both settings on with the
//      consent (and nothing is saved before it); then the welcome goes on as it was, OPENED AT ITS TOP
//      though the step was read to its end (the dialog is one scroller for both pages). Its control: an
//      unbreakable line planted in its last paragraph must be seen.
//   7. THE BAND FIGURES PAGE (shell/OsnStep.tsx OsnFiguresPage): a station already taking part meets it alone. At
//      the LARGEST TEXT SIZE, at the floor in all nine languages and at every size in English: inside the window,
//      the keyboard on its box, the box unticked, the box and Continue whole on screen at the top, the middle and
//      the end of the scroll, and EVERY LINE of every sentence readable (scrolled to, its middle is its own and it
//      is inside the dialog), nothing sideways. Ticked, its Continue saves the figures and changes no switch. Its
//      controls: the last sentence cut short in a box that does not scroll, and a line too wide, must each be seen.
//      FIRSTRUN_SHOTS=<dir> keeps its picture at the floor in English and German.
//   8. THE DECODES PAGE (shell/OsnStep.tsx OsnHeardPage): a station already sharing how its calls end, the band
//      figures in use, meets it alone, held to every check of the band figures page above in the same languages and
//      sizes. Ticked, its Continue saves sharing the decodes and changes nothing else. FIRSTRUN_SHOTS=<dir> keeps
//      its pictures at the floor in English (the top and the end of its scroll), and the step's alone at the floor.
//   9. THE QUESTION ABOUT BETA VERSIONS (shell/BetaAsk.tsx), in the desktop app, for an install past every other launch
//      dialog: the floor in all nine languages and every size in English: one dialog, inside the window, nothing to
//      scroll from the floor up, nothing sideways, both buttons whole on screen, 24 px tall at least and painted alike,
//      and the keyboard on the dialog itself with no ring drawn. A REAL Enter pressed then answers nothing. An over that
//      begins takes the dialog away, and what was under it, Stop TX included, is the topmost thing again. Its control:
//      an unbreakable line planted in it must be seen. FIRSTRUN_SHOTS=<dir> keeps its pictures at the floor and at
//      1920×1080, dark and light, in English, German and Japanese.
//   (No check here holds anything about Stop TX under these dialogs: a dialog covers what is under it, Stop TX
//      included, and nothing is drawn through it — the operator's ruling.)
//   4. SETTINGS FOLDED: reopened (as a station reloads), Settings ▸ Look shows the fold note with
//      Show all reachable and its sections folded to their headings; Show all opens them.
// THE CONTROL, run at every size: the same pages with a 2400 px unbreakable line planted in an About-you
// answer and in the walk's list. The probe must see both overflow; if it does not, the check cannot fail
// and the probe says so instead of passing.
//
// exit: 0 every size clear · 1 a red, or a control that could not fail · 2 a page never drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FHD, FLOOR, SAFETY_CORE, atOrAboveFloor, metrics } from './sizes.mjs'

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


// The station step, with the antenna type picked that shows the longest note.
const STATION = (kind, tall) => `(() => { ${HELPERS}
  const d = document.querySelector('.ui-dialog.setup-wizard')
  const boxes = [...(d?.querySelectorAll('.wizard-field input, .wizard-field select') ?? [])]
  const pick = d?.querySelector('.wizard-antenna select')
  if (!pick) return null
  if (pick.value !== '${kind}') {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(pick, '${kind}')
    pick.dispatchEvent(new Event('change', { bubbles: true }))
    return null
  }
  if (${tall} && !d.querySelector('.probe-tall')) {
    const s = document.createElement('div')
    s.className = 'probe-tall'
    s.style.height = '300px'
    d.querySelector('.wizard-antenna').after(s)
  }
  const over = d.scrollHeight - d.clientHeight
  const reached = [...boxes, d.querySelector('.wizard-go')].map((b) => [b.getAttribute('aria-label') ?? b.closest('label')?.querySelector('span')?.textContent ?? b.textContent, reach(b)])
  d.scrollTop = 0
  const r = d.getBoundingClientRect()
  // The longest type's name against the room the list gives it, and the three boxes on one line.
  const cs = getComputedStyle(pick)
  const ink = document.createElement('canvas').getContext('2d')
  ink.font = cs.font
  const names = [...pick.options].map((o) => ink.measureText(o.text).width)
  const tops = [...d.querySelectorAll('.wizard-antenna input, .wizard-antenna select')].map((e) => Math.round(e.getBoundingClientRect().top))
  return {
    cut: Math.ceil(Math.max(...names) - (pick.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))),
    oneLine: new Set(tops).size === 1,
    inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
    height: Math.round(r.height), room: Math.round(parseFloat(getComputedStyle(d).maxHeight)), over, reached,
    sideways: Math.max(wider(d), wider(document.scrollingElement)),
  }
})()`
function stationFaults(m, whole) {
  const f = []
  if (!m.inside) f.push('the station step is not inside the window')
  if (whole && m.over > 0) f.push(`the station step scrolls by ${m.over} px`)
  if (m.cut > 0) f.push(`an antenna type's name is cut by ${m.cut} px`)
  if (whole && !m.oneLine) f.push('the antenna type, gain and power are not on one line')
  if (m.reached.length !== 6) f.push(`${m.reached.length - 1} boxes, not 5`)
  for (const [name, on] of m.reached) if (!on) f.push(`"${name}" cannot be reached`)
  if (m.sideways > 0) f.push(`sideways by ${m.sideways} px`)
  return f
}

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
  // Any point of the control its own (a card is lost only when none of it can be pressed).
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
  // Where it opened: at its top, whatever the page before it (the step) was scrolled to.
  const top = Math.round(d.scrollTop)
  const max = d.scrollHeight - d.clientHeight
  // The foot stays: Start operating on screen at the top, the middle and the end of the scroll.
  const footAt = []
  for (const f of [0, 0.5, 1]) { d.scrollTop = Math.round(f * max); await frame(); footAt.push(go ? onScreen(go) : false) }
  d.scrollTop = 0; await frame()
  const r = d.getBoundingClientRect()
  return {
    inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
    box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
    dialogs: document.querySelectorAll('.ui-dialog').length,
    focus,
    top,
    start: go?.textContent.trim() ?? null,
    scrolls: max > 1,
    footAt,
    layout: document.documentElement.getAttribute('data-layout'),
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
  const box = d.querySelector('.shell-osn-join input')
  const label = d.querySelector('.shell-osn-join')
  const go = d.querySelector('.shell-welcome-foot .wizard-go')
  const more = step.querySelector('.osn-consent a')
  const onScreen = (el) => {
    const q = el.getBoundingClientRect()
    if (q.width < 1 || q.height < 1 || q.top < 0 || q.left < 0 || q.bottom > innerHeight || q.right > innerWidth) return false
    const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
    return t != null && (t === el || el.contains(t))
  }
  const focus = document.activeElement === box
  const max = d.scrollHeight - d.clientHeight
  // Continue AND the box on screen at the top, the middle and the end of the scroll: the box is never
  // below the fold while Continue is in view. The box WHOLE: its top, middle and bottom each its own, so a
  // box half under the foot is not on screen.
  const whole = (el) => {
    const q = el.getBoundingClientRect()
    if (!onScreen(el)) return false
    return [q.top + 2, q.bottom - 2].every((y) => { const t = document.elementFromPoint(q.left + q.width / 2, y); return t != null && (t === el || el.contains(t)) })
  }
  const footAt = []
  const boxAt = []
  for (const f of [0, 0.5, 1]) { d.scrollTop = Math.round(f * max); await frame(); footAt.push(go ? onScreen(go) : false); boxAt.push(label ? whole(label) : false) }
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
    boxAt,
    holes: /\{\{|\}\}/.test(d.textContent),
    presses: [[label?.textContent.trim(), reach(box), Math.round(label?.getBoundingClientRect().height ?? 0)], [go?.textContent.trim(), reach(go), Math.round(go?.getBoundingClientRect().height ?? 0)], [more?.textContent.trim(), reach(more), Math.round(more?.getBoundingClientRect().height ?? 0), 'inline']],
    dialog: Math.max(wider(d) ?? 0, ...[...d.querySelectorAll('*:not(.sr-only)')].map((e) => (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' ? e.scrollWidth - e.clientWidth : 0))),
    page: wider(document.scrollingElement),
  }
})()`
// Its box, ticked as the operator ticks it (it opens unticked).
const OSN_TICK = `(() => { const b = document.querySelector('.ui-dialog.shell-welcome .shell-osn-join input'); if (!b) return false; if (!b.checked) b.click(); return b.checked })()`
// The step read to its end, as an operator reading it scrolls (its Continue comes after).
const OSN_READ = `(() => { const d = document.querySelector('.ui-dialog.shell-welcome'); if (!d?.querySelector('.shell-osn')) return null; d.scrollTop = d.scrollHeight; return Math.round(d.scrollTop) })()`
// Its Continue, as the operator presses it (the box left as it is).
const OSN_CONTINUE = `(() => { const d = document.querySelector('.ui-dialog.shell-welcome'); if (!d?.querySelector('.shell-osn')) return false; d.querySelector('.shell-welcome-foot .wizard-go').click(); return true })()`

// THE BAND FIGURES PAGE, each line of it read. `control`: 'cut' hides the end of its last sentence, 'wide' plants
// an unbreakable line.
const FIGURES = (control) => `(async () => { ${HELPERS}
  const d = document.querySelector('.ui-dialog.shell-welcome')
  const step = d?.querySelector('.shell-osn')
  if (!step) return null
  const last = [...step.querySelectorAll('p')].pop()
  if (${JSON.stringify(control)} === 'cut') Object.assign(last.style, { height: '4px', overflow: 'hidden' })
  if (${JSON.stringify(control)} === 'wide') plant(last)
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const box = d.querySelector('.shell-osn-join input'), label = d.querySelector('.shell-osn-join'), go = d.querySelector('.shell-welcome-foot .wizard-go')
  const focus = document.activeElement === box
  const whole = (el) => {
    const q = el.getBoundingClientRect()
    if (q.width < 1 || q.height < 1 || q.top < 0 || q.left < 0 || q.bottom > innerHeight || q.right > innerWidth) return false
    return [q.top + 2, q.top + q.height / 2, q.bottom - 2].every((y) => { const t = document.elementFromPoint(q.left + q.width / 2, y); return t != null && (t === el || el.contains(t)) })
  }
  const max = d.scrollHeight - d.clientHeight
  const footAt = []
  for (const f of [0, 0.5, 1]) { d.scrollTop = Math.round(f * max); await frame(); footAt.push(whole(label) && whole(go)) }
  const texts = [d.querySelector('.ui-dialog-title'), d.querySelector('.ui-dialog-desc'), ...step.querySelectorAll('p, li'), label.querySelector('strong'), go, d.querySelector('.shell-osn-unticked')]
  const unread = []
  let lines = 0
  for (const el of texts) {
    if (!el?.textContent.trim()) { unread.push('a sentence is missing'); continue }
    const range = document.createRange()
    range.selectNodeContents(el)
    for (let i = 0; i < range.getClientRects().length; i++) {
      lines++
      const at = () => range.getClientRects()[i]
      const b = d.getBoundingClientRect()
      d.scrollTop += at().top - (b.top + b.height / 3)
      await frame()
      const q = at()
      const hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
      if (!(hit && (el === hit || el.contains(hit))) || q.top < b.top || q.bottom > b.bottom || q.left < b.left || q.right > b.right) unread.push('line ' + (i + 1) + ' of "' + el.textContent.trim().slice(0, 40) + '"')
    }
  }
  d.scrollTop = 0; await frame()
  const r = d.getBoundingClientRect()
  return {
    inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
    box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
    dialogs: document.querySelectorAll('.ui-dialog').length,
    title: d.querySelector('.ui-dialog-title')?.textContent.trim() ?? null,
    textSize: document.documentElement.getAttribute('data-text-size'),
    sentences: texts.length, lines, unread, focus, ticked: box?.checked ?? null, footAt,
    scrolls: Math.round(max),
    foot: Math.round(d.querySelector('.shell-welcome-foot').getBoundingClientRect().height),
    heights: [label, go].map((e) => Math.round(e.getBoundingClientRect().height)),
    dialog: Math.max(wider(d) ?? 0, ...[...d.querySelectorAll('*:not(.sr-only)')].map((e) => (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' ? e.scrollWidth - e.clientWidth : 0))),
    page: wider(document.scrollingElement),
  }
})()`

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
  if (m.top > 0) f.push(`the welcome opened ${m.top} px down its scroll, not at its top`)
  if (changed && m.changed.length !== 1) f.push(`the UI scale lines read ${JSON.stringify(m.changed)}`)
  if (m.groups.length !== WELCOME_GROUPS) f.push(`${m.groups.length} groups, not ${WELCOME_GROUPS}`)
  if (m.rows < 20) f.push(`${m.rows} rows in the table`)
  if (m.holes) f.push('a sentence has an unfilled {{word}}')
  m.footAt.forEach((on, i) => { if (!on) f.push(`Start operating is not on screen at the ${['top', 'middle', 'end'][i]} of the scroll`) })
  for (const [name, on, h] of m.presses) {
    if (!on) f.push(`"${name}" cannot be reached`)
    if (h < 24) f.push(`"${name}" is ${h} px tall`)
  }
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
  if (m.ticked !== false) f.push('the step\'s box is not unticked as it opens')
  if (m.holes) f.push('a sentence of the step has an unfilled {{word}}')
  m.footAt.forEach((on, i) => { if (!on) f.push(`the step\'s Continue is not on screen at the ${['top', 'middle', 'end'][i]} of the scroll`) })
  m.boxAt.forEach((on, i) => { if (!on) f.push(`the step\'s box is not on screen at the ${['top', 'middle', 'end'][i]} of the scroll`) })
  for (const [name, on, h, inline] of m.presses) {
    if (!on) f.push(`"${name}" cannot be reached`)
    if (h < 24 && inline !== 'inline') f.push(`"${name}" is ${h} px tall`)
  }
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
function figuresFaults(m, sentences = 12) {
  const f = []
  if (!m.inside) f.push(`the page is not inside the window (${m.box})`)
  if (m.dialogs !== 1) f.push(`${m.dialogs} dialogs open, not the page alone`)
  if (m.textSize !== 'larger') f.push(`measured at text size ${m.textSize}, not the largest`)
  if (m.sentences !== sentences) f.push(`${m.sentences} sentences, not ${sentences}`)
  if (!m.focus) f.push('the keyboard is not on the page\'s box')
  if (m.ticked !== false) f.push('the page\'s box is not unticked as it opens')
  m.footAt.forEach((on, i) => { if (!on) f.push(`the box or Continue is not whole on screen at the ${['top', 'middle', 'end'][i]} of the scroll`) })
  for (const h of m.heights) if (h < 24) f.push(`the box or Continue is ${h} px tall`)
  for (const u of m.unread) f.push(`${u} cannot be read`)
  if (m.dialog > 0) f.push(`the page scrolls sideways by ${m.dialog} px`)
  if (m.page > 0) f.push(`the screen scrolls sideways by ${m.page} px`)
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
      const look = await evaluate(LOOK(true))
      // Look and feel → station → rig → log → layout → Finish (the Layout step, Full or Simple).
      for (let i = 0; i < 5; i++) { await evaluate(CLICK('/^Next/')); await sleep(250) }
      await evaluate(CLICK('/^Finish/'))
      await until(`!!document.querySelector('.gsg-dialog')`)
      await sleep(500)
      await escape()
      const walk = await until(WALK(true))
      // The welcome, with an unbreakable line planted in it.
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
      return { about, look, walk, osn, welcome }
    }
    // The pictures on a dark page, then a pick of each kind, then the pictures again on a light page. It ends
    // on Dark, the theme the rest of this probe is measured in.
    const look = await evaluate(LOOK(false))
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
    // Continue; it opens unticked, and once the operator ticks it, Continue saves both settings on.
    const osnAlone = await until(OSN_STEP(false), 40)
    if (osnAlone && !control && size === FLOOR && process.env.FIRSTRUN_SHOTS) await shoot(call, evaluate, process.env.FIRSTRUN_SHOTS, `step-alone-en-${size.w}x${size.h}`)
    const osnBefore = await evaluate('JSON.stringify(window.__probeOsn())')
    if (osnAlone) {
      await evaluate(OSN_TICK)
      await evaluate(OSN_CONTINUE)
    }
    const osnSaved = await until(`(() => { const s = window.__probeOsn(); return s.length && !document.querySelector('.ui-dialog.shell-welcome') ? JSON.stringify(s) : null })()`, 20)
    // A station reopening: the answer is stored, the wizard seen. Settings, the Look page.
    await call('Page.navigate', { url: `${origin}/#operate` })
    await until(`document.querySelector('.app') != null && !document.querySelector('.app.loading')`, 100)
    await sleep(500)
    const navd = await evaluate(`(() => { const b = [...document.querySelectorAll('button, a')].find((x) => [x.getAttribute('aria-label'), x.title, x.textContent].some((v) => (v ?? '').trim() === 'Settings')); b?.click(); return !!b })()`)
    await until(`!!document.querySelector('.settings-tabs')`, 100)
    await evaluate(`(() => { const b = [...document.querySelectorAll('.settings-tab')].find((x) => x.textContent.trim() === 'Look'); b?.click(); return !!b })()`)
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
    return { about, look, picks, lookLight, backToDark, finish, written, guide, errs, walk, walkWhy, walkGone, osnAlone, osnBefore, osnSaved, osnAgain, fold, foldWhy, opened, welcome, chose, welcomeAgain }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

// THE STATION STEP in one language: a fresh install, two Nexts on (About you, Look and feel).
async function stationRun(size, locale, { tall = false, shot = null } = {}) {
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
    await evaluate(`localStorage.clear(); localStorage.setItem('tempo-theme', 'dark'); localStorage.setItem('nexus.locale', ${JSON.stringify(locale)}); 1`)
    await call('Page.navigate', { url: `${origin}/#operate` })
    const next = `(() => { const b = document.querySelector('.ui-dialog.setup-wizard .wizard-go'); b?.click(); return !!b })()`
    if (!(await until(next))) return { error: 'the wizard never opened' }
    await until(`!!document.querySelector('.ui-dialog.setup-wizard-look')`)
    await evaluate(next)
    if (!(await until(STATION('dipole', false), 40))) return { error: 'the station step never showed its antenna' }
    await sleep(500)
    if (shot) {
      const { data } = await call('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(shot, `wizard-station-${locale}-${size.w}x${size.h}.png`), Buffer.from(data, 'base64'))
    }
    // A beam's note is the longest.
    return (await until(STATION('yagi', tall), 40)) ?? { error: 'the beam was never picked' }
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
    let read = null
    if (osn) {
      read = await evaluate(OSN_READ)
      await sleep(200)
      await evaluate(OSN_CONTINUE)
      await sleep(400)
    }
    const welcome = await evaluate(WELCOME(control))
    return welcome ? { ...welcome, osn, read } : { error: 'the welcome screen never opened' }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

// THE QUESTION ABOUT BETA VERSIONS: an install set up before this version, every other launch dialog behind it.
const BETAS = (control) => `(() => { ${HELPERS}
  const d = document.querySelector('.ui-dialog.shell-betas')
  if (!d) return null
  if (${control}) plant(d.querySelector('.ui-dialog-desc'))
  const r = d.getBoundingClientRect()
  const looks = (b) => { const c = getComputedStyle(b); return [c.color, c.backgroundColor, c.borderColor, c.borderWidth, c.fontWeight, c.fontSize, c.outlineStyle, Math.round(b.getBoundingClientRect().height)].join(' ') }
  const buttons = [...d.querySelectorAll('button')]
  return {
    inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
    box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
    dialogs: document.querySelectorAll('.ui-dialog').length,
    title: d.querySelector('.ui-dialog-title')?.textContent.trim() ?? null,
    over: d.scrollHeight - d.clientHeight,
    focusOnBox: document.activeElement === d,
    ring: getComputedStyle(d).outlineStyle,
    alike: new Set(buttons.map(looks)).size === 1,
    presses: buttons.map((b) => [b.textContent.trim(), reach(b), Math.round(b.getBoundingClientRect().height)]),
    sideways: Math.max(wider(d), wider(document.scrollingElement), ...buttons.map(wider)),
  }
})()`
function betasFaults(m, whole) {
  const f = []
  if (!m.inside) f.push('the dialog is not inside the window')
  if (m.dialogs !== 1) f.push(`${m.dialogs} dialogs`)
  if (whole && m.over > 0) f.push(`it scrolls by ${m.over} px`)
  if (!m.focusOnBox) f.push('the keyboard is not on the dialog itself')
  if (m.ring !== 'none') f.push('a ring is drawn round the dialog')
  if (!m.alike) f.push('its buttons are not painted alike')
  if (m.presses.length !== 2) f.push(`${m.presses.length} buttons`)
  for (const [name, on, h] of m.presses) {
    if (!on) f.push(`"${name}" cannot be reached`)
    if (h < 24) f.push(`"${name}" is ${h} px tall`)
  }
  if (m.sideways > 0) f.push(`sideways by ${m.sideways} px`)
  return f
}
async function betasRun(size, locale, { theme = 'dark', control = false, shot = null } = {}) {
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
    // What the desktop app's webview has before the page's first script.
    await call('Page.enable', {})
    await call('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__TAURI_INTERNALS__ = {}' })
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    const stored = {
      'tempo-theme': theme, 'probe.seen': '1', 'probe.level': 'experienced', 'nexus.locale': locale, 'tempo-onboarded': '1',
      ...Object.fromEntries(['features.wizardSeen', 'shell.welcomeSeen', 'shell.movedSeen', 'shell.lookSeen', 'shell.zoomResetDone', 'shell.osnSeen', 'shell.osnFiguresSeen', 'shell.osnHeardSeen'].map((k) => [`nexus.${k}`, '1'])),
      'nexus-layout-offered': '1',
    }
    await evaluate(`localStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify(stored)})) localStorage.setItem(k, v); 1`)
    await call('Page.navigate', { url: `${origin}/#operate` })
    for (let i = 0; i < 80; i++) {
      await sleep(200)
      if (await evaluate(`!!document.querySelector('.ui-dialog.shell-betas')`).catch(() => false)) break
    }
    await sleep(800)
    const m = await evaluate(BETAS(control))
    if (!m) return { error: 'the question about beta versions never opened' }
    if (control) return m
    if (shot) {
      const { data } = await call('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(shot, `beta-question-${locale}-${size.w}x${size.h}-${theme}.png`), Buffer.from(data, 'base64'))
    }
    for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) })
    await sleep(300)
    const afterEnter = await evaluate(`[!!document.querySelector('.ui-dialog.shell-betas'), localStorage.getItem('nexus.shell.betasAnswered')]`)
    await evaluate('window.__probeKey(true); 1')
    await sleep(500)
    const onAir = await evaluate(`(() => { ${HELPERS}
      const stop = buttonNamed(document, /^(■ *)?Stop TX$/) ?? document.querySelector('.op-btn.stop')
      return { dialogs: document.querySelectorAll('.ui-dialog').length, stop: reach(stop), answered: localStorage.getItem('nexus.shell.betasAnswered') }
    })()`)
    return { ...m, afterEnter, onAir }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

// Pictures of the welcome dialog at the top and at the end of its scroll, for the operator to read.
async function shoot(call, evaluate, dir, name) {
  for (const [at, f] of [['top', 0], ['end', 1]]) {
    await evaluate(`(() => { const d = document.querySelector('.ui-dialog.shell-welcome'); if (d) d.scrollTop = Math.round(${f} * (d.scrollHeight - d.clientHeight)); return 1 })()`)
    await sleep(300)
    const { data } = await call('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(dir, `${name}-${at}.png`), Buffer.from(data, 'base64'))
  }
  await evaluate(`(() => { const d = document.querySelector('.ui-dialog.shell-welcome'); if (d) d.scrollTop = 0; return 1 })()`)
  await sleep(200)
}

// THE BAND FIGURES PAGE: a station already taking part, at the largest text size. THE DECODES PAGE (`page:
// 'heard'`): a station already sharing how its calls end, the band figures in use and their page seen.
const TAKES_PART = { takePart: true, showScores: false, consented: true }
const SHARES_CALLS = { takePart: true, showScores: false, consented: true, figures: true }
async function figuresRun(size, locale, { control = null, shot = null, page = 'figures' } = {}) {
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
    await evaluate(`localStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify({
      'tempo-theme': 'dark', 'probe.seen': '1', 'probe.level': 'experienced', 'nexus-text-size': 'larger', 'nexus.locale': locale,
      'nexus.features.wizardSeen': '1', 'nexus.shell.welcomeSeen': '1', 'nexus.shell.movedSeen': '1', 'nexus.shell.lookSeen': '1', 'nexus.shell.zoomResetDone': '1', 'nexus-layout-offered': '1', 'nexus.shell.osnSeen': '1',
    })})) localStorage.setItem(k, v); localStorage.setItem('probe.osn', ${JSON.stringify(JSON.stringify(page === 'heard' ? SHARES_CALLS : TAKES_PART))}); ${page === 'heard' ? "localStorage.setItem('nexus.shell.osnFiguresSeen', '1'); " : ''}1`)
    await call('Page.navigate', { url: `${origin}/#operate` })
    for (let i = 0; i < 80; i++) {
      await sleep(200)
      if (await evaluate(`!!document.querySelector('.ui-dialog.shell-welcome .shell-osn')`).catch(() => false)) break
    }
    await sleep(800)
    if (shot && page === 'heard') await shoot(call, evaluate, shot, `decodes-page-${locale}-${size.w}x${size.h}-largest-text`)
    else if (shot) {
      const { data } = await call('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(shot, `band-figures-page-${locale}-${size.w}x${size.h}-largest-text.png`), Buffer.from(data, 'base64'))
    }
    const m = await evaluate(FIGURES(control))
    if (!m) return { error: `the ${page === 'heard' ? 'decodes' : 'band figures'} page never opened` }
    if (control) return m
    const before = await evaluate('JSON.stringify(window.__probeOsn())')
    await evaluate(OSN_TICK)
    await evaluate(OSN_CONTINUE)
    await sleep(600)
    const [after, left] = await evaluate(`[JSON.stringify(window.__probeOsn()), document.querySelectorAll('.ui-dialog').length]`)
    return { ...m, before, after, left }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

let code = 0
try {
  // YOUR STATION: every size in English, and every language at the floor.
  for (const [size, locale] of [...SIZES.map((x) => [x, 'en']), ...LOCALES.slice(1).map((l) => [FLOOR, l])]) {
    const shot = size === FLOOR && (locale === 'en' || locale === 'de') ? process.env.FIRSTRUN_SHOTS : null
    const m = await stationRun(size, locale, { shot })
    const red = m.error ? [m.error] : stationFaults(m, size !== BELOW_FLOOR)
    console.log(`firstrun-probe: ${size.name} ${locale}: the station step is ${m.height} px tall of ${m.room}`)
    if (red.length) {
      console.error(`firstrun-probe: RED at ${size.name} ${locale}, the station step — ${red.join('; ')}`)
      code = code || 1
    }
  }
  {
    const c = await stationRun(FLOOR, 'en', { tall: true })
    const caught = c.error ? [] : stationFaults(c, true).filter((f) => f.includes('scrolls by'))
    console.log(`firstrun-probe: CONTROL station step too tall: ${JSON.stringify(caught)}`)
    if (!caught.length) {
      console.error('firstrun-probe: CONTROL FAILED — a station step 300 px too tall was not seen; the check cannot fail')
      code = code || 1
    }
  }
  for (const size of SIZES) {
    const tag = size.name
    const r = await run(size, false)
    console.log(`firstrun-probe: ${tag}: ${JSON.stringify(r)}`)
    if (r.error) {
      console.error(`firstrun-probe: at ${tag} ${r.error}`)
      code = 2
      continue
    }
    const red = [...aboutFaults(r.about), ...lookFaults(r.look), ...lookFaults(r.lookLight)]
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
      else if (r.chose.cards < 14 || r.chose.tab !== 'Look' || r.chose.seen !== '111') red.push(`after Choose a theme: ${JSON.stringify(r.chose)}`)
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
    if (r.osnSaved !== JSON.stringify([{ takePart: true, showScores: true, consented: true, figures: true, sendHeard: true }])) red.push(`the step's Continue with the box ticked saved ${r.osnSaved}`)
    if (r.osnAgain) red.push('the step led the welcome again after it was answered')
    if (!r.fold) red.push('Settings ▸ Look showed no fold note')
    else {
      if (r.fold.tab !== 'Look') red.push(`the ${r.fold.tab} tab, not Look`)
      if (!r.fold.note || !r.fold.showAll) red.push('the fold note or Show all is not reachable')
      if (r.fold.folded.length < 3) red.push(`${r.fold.folded.length} sections folded on Look`)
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
    console.log(`firstrun-probe: CONTROL ${tag}: about ${JSON.stringify(caughtAbout)} look ${JSON.stringify(caughtLook)} paint ${JSON.stringify(caughtPaint)} walk ${JSON.stringify(caughtWalk)} welcome ${JSON.stringify(caughtWelcome)} osn ${JSON.stringify(caughtOsn)}`)
    if (!caughtAbout.length || !caughtWalk.length || !caughtLook.length || !caughtWelcome.length || !caughtOsn.length) {
      console.error(`firstrun-probe: CONTROL FAILED at ${tag} — a planted overflow was not seen; the check cannot fail`)
      code = code || 1
    }
    if (!caughtPaint.length) {
      console.error(`firstrun-probe: CONTROL FAILED at ${tag} — a picture stripped of its theme still matched the table; the paint check cannot fail`)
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
  // THE WELCOME OVER SIMPLE: over Simple FT and over Simple's Settings.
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
  }
  // THE BAND FIGURES PAGE at the largest text size: the floor in every language, then every other size in English.
  const titles = new Set()
  for (const [size, locale] of [...LOCALES.map((l) => [FLOOR, l]), ...SIZES.filter((s) => s !== FLOOR).map((s) => [s, 'en'])]) {
    const tag = `${size.name} in ${locale}`
    const shot = size === FLOOR && (locale === 'en' || locale === 'de') ? process.env.FIRSTRUN_SHOTS : null
    const r = await figuresRun(size, locale, { shot }).catch((e) => ({ error: String(e) }))
    console.log(`firstrun-probe: band figures ${tag}: ${JSON.stringify(r)}`)
    if (r.error) {
      console.error(`firstrun-probe: at ${tag} ${r.error}`)
      code = 2
      continue
    }
    if (size === FLOOR) titles.add(r.title)
    const red = figuresFaults(r)
    if (r.before !== '[]') red.push(`something was saved for the page before its Continue: ${r.before}`)
    if (r.after !== JSON.stringify([{ ...TAKES_PART, figures: true }])) red.push(`the page's Continue with the box ticked saved ${r.after}`)
    if (r.left) red.push(`${r.left} dialog(s) still open after the page's Continue`)
    if (red.length) {
      console.error(`firstrun-probe: RED at ${tag}, the band figures page — ${red.join('; ')}`)
      code = code || 1
    }
  }
  if (titles.size !== LOCALES.length) {
    console.error(`firstrun-probe: RED the band figures page — ${titles.size} titles in ${LOCALES.length} languages`)
    code = code || 1
  }
  // THE DECODES PAGE, the same way: the floor in every language, then every other size in English. Its title,
  // description, heading, seven points, closing line, box, Continue and the line under it: 14 sentences.
  const heardTitles = new Set()
  for (const [size, locale] of [...LOCALES.map((l) => [FLOOR, l]), ...SIZES.filter((s) => s !== FLOOR).map((s) => [s, 'en'])]) {
    const tag = `${size.name} in ${locale}`
    const shot = size === FLOOR && locale === 'en' ? process.env.FIRSTRUN_SHOTS : null
    const r = await figuresRun(size, locale, { shot, page: 'heard' }).catch((e) => ({ error: String(e) }))
    console.log(`firstrun-probe: decodes ${tag}: ${JSON.stringify(r)}`)
    if (r.error) {
      console.error(`firstrun-probe: at ${tag} ${r.error}`)
      code = 2
      continue
    }
    if (size === FLOOR) heardTitles.add(r.title)
    const red = figuresFaults(r, 14)
    if (r.before !== '[]') red.push(`something was saved for the page before its Continue: ${r.before}`)
    if (r.after !== JSON.stringify([{ ...SHARES_CALLS, sendHeard: true }])) red.push(`the page's Continue with the box ticked saved ${r.after}`)
    if (r.left) red.push(`${r.left} dialog(s) still open after the page's Continue`)
    if (red.length) {
      console.error(`firstrun-probe: RED at ${tag}, the decodes page — ${red.join('; ')}`)
      code = code || 1
    }
  }
  if (heardTitles.size !== LOCALES.length) {
    console.error(`firstrun-probe: RED the decodes page — ${heardTitles.size} titles in ${LOCALES.length} languages`)
    code = code || 1
  }
  // THE QUESTION ABOUT BETA VERSIONS: the floor in every language, then every other size in English.
  const betaTitles = new Set()
  for (const [size, locale] of [...LOCALES.map((l) => [FLOOR, l]), ...SIZES.filter((s) => s !== FLOOR).map((s) => [s, 'en'])]) {
    const tag = `${size.name} in ${locale}`
    const r = await betasRun(size, locale).catch((e) => ({ error: String(e) }))
    console.log(`firstrun-probe: beta question ${tag}: ${JSON.stringify(r)}`)
    if (r.error) {
      console.error(`firstrun-probe: at ${tag} ${r.error}`)
      code = 2
      continue
    }
    if (size === FLOOR) betaTitles.add(r.title)
    const red = betasFaults(r, atOrAboveFloor(size))
    if (!r.afterEnter[0] || r.afterEnter[1] !== null) red.push(`Enter answered it: ${JSON.stringify(r.afterEnter)}`)
    if (r.onAir.dialogs || r.onAir.answered !== null) red.push(`an over did not take it away unanswered: ${JSON.stringify(r.onAir)}`)
    if (!r.onAir.stop) red.push('Stop TX is not the topmost thing during the over')
    if (red.length) {
      console.error(`firstrun-probe: RED at ${tag}, the question about beta versions — ${red.join('; ')}`)
      code = code || 1
    }
  }
  if (betaTitles.size !== LOCALES.length) {
    console.error(`firstrun-probe: RED the question about beta versions — ${betaTitles.size} titles in ${LOCALES.length} languages`)
    code = code || 1
  }
  {
    const c = await betasRun(FLOOR, 'en', { control: true })
    const caught = c.error ? [] : betasFaults(c, true).filter((s) => s.includes('sideways'))
    console.log(`firstrun-probe: CONTROL beta question: ${JSON.stringify(caught)}`)
    if (!caught.length) {
      console.error('firstrun-probe: CONTROL FAILED — a line too wide in the question about beta versions was not seen; the check cannot fail')
      code = code || 1
    }
  }
  if (process.env.FIRSTRUN_SHOTS) {
    for (const size of [FLOOR, FHD]) for (const theme of ['dark', 'light']) for (const locale of ['en', 'de', 'ja']) await betasRun(size, locale, { theme, shot: process.env.FIRSTRUN_SHOTS })
  }
  for (const [control, word] of [['cut', 'cannot be read'], ['wide', 'sideways']]) {
    const c = await figuresRun(FLOOR, 'en', { control })
    const caught = c.error ? [] : figuresFaults(c).filter((s) => s.includes(word))
    console.log(`firstrun-probe: CONTROL band figures ${control}: ${JSON.stringify(caught)}`)
    if (!caught.length) {
      console.error(`firstrun-probe: CONTROL FAILED — the band figures page's planted fault (${control}) was not seen; the check cannot fail`)
      code = code || 1
    }
  }
  if (code === 0) console.log(`firstrun-probe: PASS — About you with its three answers and Next on screen, Look and feel with every card pressable, every picture painting its own theme on a dark page and a light one and a pick repainting the dialog, the station step with its antenna and power reachable at every size and whole without scrolling from the floor up and in every language, Finish writes the answer, the guide then the walk with its four lines and Got it on screen, Settings ▸ Look folded with Show all reachable and opening it, the Open Spotting Network step alone after the walk and as the welcome's first page (in every language and over Simple), unticked as it opens, the keyboard on its box, ticked and Continued saving both settings on with the consent and nothing before it, the band figures page and the decodes page each alone at the largest text size with every line readable in every language and its box and Continue on screen, the question about beta versions whole on screen in every language with its two buttons alike, Enter answering nothing and an over taking it away, the welcome screen once, as one dialog, with the keyboard on Start operating, the UI scale line and Keep, every group and row, every button reachable, the foot in view through the scroll and Choose a theme landing on the gallery, nothing sideways, at ${SIZES.map((s) => s.name).join(', ')}, at ${FLOOR.name} in ${LOCALES.join(', ')}, and over Simple FT and Simple's Settings at ${BELOW_FLOOR.name} and ${FLOOR.name}; each control caught`)
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
