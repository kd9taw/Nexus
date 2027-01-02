// The pop-up corner in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop toastcorner`.
//
// #445. A toast's own buttons (Work →, ✕) take pointer events, so a toast standing over a transmit control
// takes that control's clicks: with the column pinned 16 px from its corner, ONE toast in the bottom-left
// corner put its ✕ on Phone's PTT, a burst grew up over Stop TX, and the bottom-right corner (as on main
// before the setting) covered CW's and PSK's Send. The column now takes the room of its corner that touches
// no transmit surface (features/toastRoom.ts, measured by Toasts.tsx).
//
// The probe serves the REAL app (index.html, main.tsx, App) with the app's own Vite config and src/api.ts
// swapped for probe/toastcorner-api.ts. For each screen (FT, Phone, CW, PSK: the docks and strips the corners meet), at the ends of
// the screens (probe/sizes.mjs: BELOW_FLOOR, 1366×768 at 175 %; 1920×1080; 4K at 200 %; a page per corner per screen is this probe's
// cost, so not the whole representative set), and Phone and CW again at the app's pinned 65 % on 1366×768 and 1920×1080, at
// the effective windows of 175 % on 1366×768, 1920×1080 and 900×600 (xs) at 100 %, and at 175 % on 2560×1440, in each of the four corners, with a burst of nine (its newest toast stands where a lone
// toast would, so the burst covers the one-toast case too; PROBE_BURSTS=1,9 runs both), it pushes the
// toasts through the real toast bus and asserts:
//   1. NO TOAST COVERS A TRANSMIT CONTROL: no toast's box (inside the column's box) meets any button of the
//      window's transmit surfaces (`TX_AVOID`: the TX strip, the TX dock, FT's QSO strip, the top bar's
//      cluster, any Stop button);
//   2. the column is inside the window, stands in the corner chosen, and is never shorter than one toast.
// Then the first visits: FT with a burst of twenty up, switched to PSK and to JTTY, in each corner at each size.
// Then THE FOLDED DOCK: RTTY at 900×600 and 700×800 and JTTY at 900×600, all at 175 % (drawn at their effective windows), where the dock folds
// (cockpit-panes.css `.cockpit-txdock[data-fold='on']`: the dock has no box and only its keep row — Send, PTT,
// Esc/Stop and the TX latch — stays parked at the foot). One LARGE sticky notice with a long action label, in each
// corner: check 1 holds for the keep row's buttons too, and a page whose dock did not fold is a red (the case
// would not be tested). A notice that size once stood over Esc/Stop and the latch: the column measured the
// folded dock, which has no box, and not the keep row. RTTY at 900×600 and 700×800 again WITH AN AUTO QSO RUNNING:
// the sequencer's Abort is a stop control in a dock row outside the keep row, so folded it scrolls with the panes.
// On the folded pages the check runs at every scroll position of the shell for every stop control (`data-stop-control`)
// and the keep row; the notice once stood over Abort at the end of the scroll.
// THE CAT NOTICE (#666): FT and Phone at the floor (1366×768), the radio configured and not answering CAT from the
// launch (`catOk: false`), the default corner. Nothing is pushed by the probe: the page waits for the app's own notice
// (features/connectionNotices.ts, raised after its 20 s grace), then check 1 holds for it — it covers neither Stop TX nor
// any other transmit control. PROBE_SHOTS=<dir> also saves each page, dark and light, there.
// THE PLUG-IN MESSAGE (usePlugInMessage.ts): the app's own again, for a plain cable (its longest words, three buttons), on
// every operating screen at the floor in the default corner: check 1 holds, and the message is whole and has not taken
// the focus, and through an over that begins then the same message stays and covers no transmit control either. PROBE_SET=plugin runs it in every corner, and at 1920×1080 and below the floor as well
// (there the layout is best effort: a message with less room than it needs scrolls, and only check 1 holds). And with Large
// text on Phone and CW in the bottom corners, 1366×768 and 1920×1080, where the gap over the dock is lower than the message.
// THE RECEIVE LEVEL LINE (components/RxLevelLine): the app's own too, in its longest words (German, an IC-905), on every
// screen that decodes at the floor, with normal and Large text. Every control, pane, strip and dock is measured with a good
// level and again with the line up: none may have moved. The line is whole, covers no transmit control, has one button and
// its ✕, takes no focus, and is gone once an over begins. Its minute of receiving is run through in seconds (the page's
// 1 s timers tick every 50 ms). A strip pushed down by hand must be seen to move, or the check could not fail.
// PROBE_SET=level runs it alone; PROBE_SHOTS saves its pages.
// THE CONTROL, at one page: Phone, the floor, bottom left, one toast, with the column forced back to the bare
// corner (16 px, no height cap). The probe must see the toast over PTT; if it does not, the check cannot
// fail and the probe says so instead of passing.
//
// exit: 0 every page clear · 1 a red, or a control that could not fail · 2 a page never drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FHD, LAPTOP, QHD, UHD_200, metrics, offMatrix } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'toastcorner-api.ts')
// Served under a name with no file behind it, beside the source, as the other desktop probes do.
const STUB_API = join(UI, 'probe', '__toastcorner-api.ts')
const SIZES = [BELOW_FLOOR, FHD, UHD_200]
const SCREENS = ['operate', 'phone', 'cw', 'psk']
const CORNERS = ['bottom-right', 'bottom-left', 'top-right', 'top-left']
const BURSTS = (process.env.PROBE_BURSTS ?? '9').split(',').map(Number)
// The pinned zooms the UI offers at its ends (65 % and 175 %), on the two screens whose dock a bottom
// corner meets (Phone's PTT, CW's Send): the column's room is window px divided by the zoom, and a wrong
// division is exactly a toast on PTT at 65 %. PROBE_SET=base, =zoom or =switch runs one part (a loaded
// box's foreground budget); =fold runs the folded-dock pages alone; =notice the CAT notice's. Unset, all five.
// The app's own 175 % now stops at the comfort-floor ceiling (useScale.ts `scaleCeiling`: 100 % on 1366×768 and
// 900×600, 125 % on 1920×1080), so those rows are drawn at their EFFECTIVE windows at the app's 100 %: 1366×768 at 175 %
// is 780×438 (sm), 1920×1080 at 175 % is 1097×617, and 900×600 at 175 % is 514×342 — the row that keeps the xs layout
// here. 2560×1440 at 175 % keeps one real zoom above 100 %, where the ceiling still allows it.
const ZOOMED = [[LAPTOP, '65'], [FHD, '65'], [offMatrix(780, 438), '100'], [offMatrix(1097, 617), '100'], [offMatrix(514, 342), '100'], [QHD, '175']]
const SET = process.env.PROBE_SET ?? 'all'
const PAGES = [
  ...(SET === 'all' || SET === 'base' ? SIZES.map((size) => [size, 'auto', SCREENS]) : []),
  ...(SET === 'all' || SET === 'zoom' ? ZOOMED.map(([size, scale]) => [size, scale, ['phone', 'cw']]) : []),
]
// The folded-dock pages: [screen, size, app zoom]. Each folds its dock there (measured in the digishell probe).
// The fourth field, where there is one, is RTTY's state over the stub's idle one: an auto QSO calling CQ, so the
// sequencer's Abort (a stop control in a dock row OUTSIDE the keep row) is drawn and scrolls with the panes.
const AUTO_QSO = { auto: true, seqState: 'calling_cq' }
// Each at its EFFECTIVE window at the app's 100 % (the app's own 175 % stops at the comfort-floor ceiling on these
// windows): 900×600 at 175 % is 514×342, 700×800 at 175 % is 400×457. JTTY at 514×342: under the shell's two bars JTTY's
// dock fits whole at 1280×720 at 175 % (strip 38 + dock 216 + 2em of room in a 291 px scrollport) and rightly does not
// fold there, so its folded case is held where it folds.
const FOLDED = [['rtty', offMatrix(514, 342), '100'], ['rtty', offMatrix(400, 457), '100'], ['jtty', offMatrix(514, 342), '100'],
  ['rtty', offMatrix(514, 342), '100', AUTO_QSO], ['rtty', offMatrix(400, 457), '100', AUTO_QSO]]
// A notice as large as the app raises: a sentence that wraps over several lines and a long action label.
const BIG_MESSAGE =
  'The radio stopped answering CAT on COM7 at 9600 baud. Nexus tried the other speeds and the second port and got no reply, so the dial and the band shown here may be stale until it answers again.'
const BIG_LABEL = 'Open the radio setup and test CAT again →'
const PLUG_SCREENS = process.env.PROBE_SCREENS?.split(',') ?? ['operate', 'phone', 'cw', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs', 'chat']
// PROBE_LANG=de (any of the nine) says it in that language; PROBE_SCREENS=aprs,cw runs those screens alone.
const PLUG_LANG = process.env.PROBE_LANG ?? 'en'
const PLUGGED = [{ portName: 'COM9', vid: 0x1a86, pid: 0x7523, product: '', chip: 'CH340', suggestedModel: null, looksLike: [], purposeUnknown: true }]
const LEVEL_SCREENS = (process.env.PROBE_SCREENS?.split(',') ?? ['operate', 'chat', 'cw', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs']).filter((s) => s !== 'phone')
const LEVEL_RADIO = { rigModel: 3090, rigModelName: 'Icom IC-905', rigConn: 'serial', audioIn: 'Microphone (IC-905 USB Audio)' }
/** What must stand still: every control, and every pane, strip and dock, outside the pop-up column. */
const STANDING = 'button, input, select, textarea, canvas, table, [class*="cockpit"], [class*="pane"], [class*="strip"], [class*="dock"], [class*="shell-"]'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// The CAT notice's words as the app says them for the stub's radio, checked against the en catalogue so the two cannot drift.
const CAT_WORDS = 'is not answering CAT'
if (!(await readFile(join(UI, 'src', 'i18n', 'en.ts'), 'utf8')).includes(`'{{rig}} ${CAT_WORDS},`)) {
  console.error(`toastcorner-probe: shell.catNotice.named no longer says "${CAT_WORDS}"`)
  process.exit(1)
}

// The transmit surfaces, as features/txSurfaces.ts names them (read from the source, so the two cannot drift).
const surfacesSrc = await readFile(join(UI, 'src', 'features', 'txSurfaces.ts'), 'utf8')
// TX_AVOID is the surfaces' classes and every stop control (stopControl.ts STOP_CONTROL, `[data-stop-control]`).
const SURFACES = /export const TX_SURFACES = '([^']+)'/.exec(surfacesSrc)?.[1]
const withStops = /export const TX_AVOID = `\$\{TX_SURFACES\}, \$\{STOP_CONTROL\}`/.test(surfacesSrc)
const TX_AVOID = SURFACES && withStops ? `${SURFACES}, [data-stop-control]` : null
if (!TX_AVOID) {
  console.error('toastcorner-probe: could not read TX_AVOID (TX_SURFACES and STOP_CONTROL) from src/features/txSurfaces.ts')
  process.exit(1)
}

// \`then\`: a mode button to press once the toasts are up (a screen's first visit, its TX strip mounted
// after the column was placed), or null.
// \`big\`: the toasts are the large notice (BIG_MESSAGE, BIG_LABEL), not the short call alert, and the check runs
// at every scroll position of the shell for the stop controls and the keep row (a folded dock's rows, RTTY's sequencer
// Abort among them, scroll with the panes); the whole check runs at the resting position, as on every other page.
const MEASURE = (n, control, then = null, big = false) => `(async () => {
  const T = await import('/src/toast.ts')
  ${control ? `const s = document.createElement('style'); s.textContent = '.ui-toast-viewport { bottom: 16px !important; top: auto !important; max-height: none !important; }'; document.head.appendChild(s);` : ''}
  for (let i = 0; i < ${n}; i++) ${big
    ? `T.pushToast(${JSON.stringify(BIG_MESSAGE)}, 'error', 0, { action: () => {}, actionLabel: ${JSON.stringify(BIG_LABEL)} })`
    : `T.pushToast('Toast ' + i + ': W1AW is calling you on 20m at -05 dB', 'info', 0, { action: () => {}, actionLabel: 'Work' })`}
  await new Promise((r) => setTimeout(r, 900))
  ${then ? `const go = [...document.querySelectorAll('.shell-sections > .shell-section')].find((b) => b.textContent.trim() === ${JSON.stringify(then)})
  if (!go) return { error: 'no ${then} mode button' }
  go.click()
  await new Promise((r) => setTimeout(r, 1500))` : ''}
  const box = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] }
  const meet = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
  const vp = document.querySelector('.ui-toast-viewport')
  if (!vp) return { error: 'no toast column' }
  // \`stops\`: check only the stop controls and the parked keep row's buttons. Past the resting scroll position a
  // folded dock's other rows (the macro keys: senders) scroll with the panes like any pane content, and a pop-up may
  // stand over them there; what it may never stand over is a stop, or the row that stays parked.
  const measure = (stops = false) => {
  const v = box(vp)
  // The tallest toast against the column: a column shorter than one toast clips it (CW at 1920×1080,
  // 175 %, once got a 72 px sliver at the bottom for a 74 px toast).
  const tallest = Math.max(0, ...[...vp.querySelectorAll('.ui-toast')].map((t) => t.getBoundingClientRect().height))
  const toasts = [...vp.querySelectorAll('.ui-toast')].map(box)
    .map((t) => [t[0], Math.max(t[1], v[1]), t[2], Math.min(t[3], v[3])]).filter((t) => t[3] > t[1])
  // Every stop control (\`data-stop-control\`: Stop TX, the docks' Esc/Stop, RTTY's sequencer Abort, SSTV's Stop) is
  // checked wherever it sits, whether or not the list names its surface.
  const controls = [...document.querySelectorAll(stops ? '[data-stop-control], .cockpit-txdock-keep' : ${JSON.stringify(TX_AVOID + ', [data-stop-control]')})]
    .flatMap((s) => [s, ...s.querySelectorAll('button, [role="button"], [role="switch"]')])
    .filter((e) => e.matches('button, [role="button"], [role="switch"]'))
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 })
  const covered = [...new Set(controls)].filter((e) => toasts.some((t) => meet(t, box(e))))
    .map((e) => (e.textContent || e.getAttribute('aria-label') || e.className).trim().slice(0, 30) + ' ' + JSON.stringify(box(e).map(Math.round)))
  return {
    corner: vp.dataset.corner,
    column: v.map(Math.round),
    inside: v[0] >= 0 && v[1] >= 0 && v[2] <= innerWidth + 0.5 && v[3] <= innerHeight + 0.5,
    shown: toasts.length,
    clipped: tallest > v[3] - v[1] + 0.5 ? [Math.round(tallest), Math.round(v[3] - v[1])] : null,
    controls: controls.length,
    covered,
    // The shown cockpit's keep row: a hidden keep-alive cockpit's copy has no box.
    fold: [...document.querySelectorAll('.cockpit-txdock-keep')].find((e) => e.getClientRects().length > 0)?.getAttribute('data-fold') ?? null,
  }
  }
  if (!${big}) return measure()
  // THE SCROLL WALK: the shell's scroller (the shown keep row's nearest scrolling ancestor), top to end in steps, each
  // measured after the column has re-placed itself on the scroll.
  const keep = [...document.querySelectorAll('.cockpit-txdock-keep')].find((e) => e.getClientRects().length > 0)
  let sc = keep?.parentElement
  while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement
  const max = sc ? sc.scrollHeight - sc.clientHeight : 0
  const steps = Math.max(1, Math.ceil(max / 40))
  const covered = new Set()
  let abortSeen = 0
  let last = null
  for (let i = 0; i <= steps; i++) {
    if (sc) sc.scrollTop = Math.round((max * i) / steps)
    await new Promise((r) => setTimeout(r, 120))
    last = measure(i > 0)
    for (const c of last.covered) covered.add(c + ' at scroll ' + (sc ? sc.scrollTop : 0))
    const ab = [...document.querySelectorAll('[data-stop-control="sequencer-abort"]')].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight })
    if (ab) abortSeen++
  }
  return { ...last, covered: [...covered], abortSeen, positions: steps + 1 }
})()`

const realSrc = await readFile(REAL_API, 'utf8')
const stubSrc = await readFile(STUB_SRC, 'utf8')
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode =
  stubSrc +
  `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names
    .filter((n) => !own.has(n))
    .map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return (globalThis as any).__DEFAULT_ARR ? [] : {} }`)
    .join('\n')
const swap = {
  name: 'toastcorner-probe-api',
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

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-toastcorner-probe-'))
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
const FEATURES = JSON.stringify({ profile: 'custom', enabled: { js8: true, jtty: true, rtty: true, psk: true, sstv: true, aprs: true, chat: true } })

async function run(screen, size, corner, n, control, scale = 'auto', then = null, big = false, rtty = null, cat = null, plug = false, text = 'normal', level = null) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (expression, tries = 100) => {
    for (let i = 0; i < tries; i++) {
      await sleep(200)
      const v = await evaluate(expression).catch(() => null)
      if (v) return v
    }
    return null
  }
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(size))
    if (level) {
      await call('Page.enable')
      await call('Page.addScriptToEvaluateOnNewDocument', { source: 'const every = window.setInterval; window.setInterval = (fn, ms, ...a) => every(fn, ms === 1000 ? 50 : ms, ...a)' })
    }
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    const store = {
      'nexus.workspace': 'dx',
      'nexus.features.v1': FEATURES,
      'tempo-theme': cat?.theme ?? 'dark',
      'nexus.features.wizardSeen': '1',
      // …and has read the "what moved" guide: no dialog over the screens under test.
      'nexus.shell.movedSeen': '1',
      'nexus.shell.lookSeen': '1',
      // …and has answered the Open Spotting Network step.
      'nexus.shell.osnSeen': '1',
      'probe.settings': JSON.stringify({ popupCorner: corner, ...(cat ? { rigModel: 3073, rigModelName: 'Icom IC-7300' } : {}), ...(level ? LEVEL_RADIO : {}) }),
      'nexus-ui-scale-mode': scale,
      'nexus-text-size': text,
      ...(rtty ? { 'probe.rtty': JSON.stringify(rtty) } : {}),
      ...(cat ? { 'probe.catDown': '1' } : {}),
      ...(level ? { 'probe.level': '1', 'nexus.locale': process.env.PROBE_LANG ?? 'de', 'nexus.workspace': screen === 'chat' ? 'msg' : 'dx' } : {}),
      ...(plug ? { 'probe.usb': JSON.stringify(PLUGGED), 'nexus.locale': PLUG_LANG, 'nexus.workspace': screen === 'chat' ? 'msg' : 'dx' } : {}),
    }
    await evaluate(`localStorage.clear(); ${Object.entries(store).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';')}; 1`)
    await call('Page.navigate', { url: `${origin}/#${screen}` })
    const drew = await until(`document.querySelector('.app') != null && document.querySelector('.cockpit-txstrip, .cockpit-qso') != null`)
    if (!drew) return { error: 'the app never drew' }
    // The large notice is raised on a folded dock: wait for the strip to fold it (it decides once the shell has
    // laid out); a page that never folds is measured anyway, and says so.
    if (big) await until(`[...document.querySelectorAll('.cockpit-txdock-keep[data-fold="on"]')].some((e) => e.getClientRects().length > 0)`, 60)
    await sleep(1200)
    // The CAT notice: the app's own, raised once its grace has run (up to 40 s here).
    if (cat) {
      const said = await until(`[...document.querySelectorAll('.ui-toast')].some((e) => e.textContent.includes(${JSON.stringify(CAT_WORDS)}))`, 200)
      if (!said) return { error: 'the CAT notice never appeared' }
      await sleep(600)
      if (cat.shots) {
        const shot = await call('Page.captureScreenshot', { format: 'png' })
        await writeFile(join(cat.shots, `cat-notice-${screen}-${size.name.replace(/[^\w.-]+/g, '_')}-${cat.theme}.png`), Buffer.from(shot.data, 'base64'))
      }
    }
    if (plug) {
      const said = await until(`document.querySelector('.ui-toast.button-row')?.textContent.includes('COM9')`)
      if (!said) return { error: 'the plug-in message never appeared' }
      await sleep(600)
      const m = await evaluate(MEASURE(0, false))
      const more = await evaluate(`(() => { const t = document.querySelector('.ui-toast'); const b = t.getBoundingClientRect()
        const cut = [...t.querySelectorAll('button')].filter((e) => { const r = e.getBoundingClientRect(); return r.left < b.left || r.right > b.right || r.bottom > b.bottom || !e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) })
        return { buttons: t.querySelectorAll('button').length, cut: cut.map((e) => e.textContent), widths: [...t.querySelectorAll('button')].map((e) => Math.round(e.getBoundingClientRect().width)), bar: t.parentElement.offsetWidth - t.parentElement.clientWidth, tall: Math.round(b.height), focused: t.contains(document.activeElement), view: document.querySelector('.shell-section.active')?.dataset.section ?? null } })()`)
      // The over that begins now: the very same message is still there, and covers nothing while the radio is keyed.
      await evaluate(`document.querySelector('.ui-toast.button-row').dataset.before = '1'; window.__probeKey(); 1`)
      await sleep(600)
      const keyed = { ...(await evaluate(MEASURE(0, false))), same: await evaluate(`document.querySelector('.ui-toast.button-row')?.dataset.before === '1'`) }
      return { ...m, ...more, keyed }
    }
    if (level) {
      await evaluate(`window.__stood = [...document.querySelectorAll(${JSON.stringify(STANDING)})].filter((e) => !e.closest('.ui-toast-viewport')).map((e) => [e, e.getBoundingClientRect()])
        window.__moved = () => window.__stood.filter(([e, was]) => { const r = e.getBoundingClientRect(); return !e.isConnected || ['left', 'top', 'width', 'height'].some((k) => Math.abs(r[k] - was[k]) > 0.5) })
          .map(([e]) => (e.className || e.tagName) + ' ' + (e.textContent ?? '').slice(0, 20))
        window.__probeLevel('loud'); 1`)
      const said = await until(`document.querySelector('.ui-toast')?.textContent.includes('IC-905')`)
      if (!said) return { error: 'the level line never appeared' }
      await sleep(600)
      const m = await evaluate(MEASURE(0, false))
      const more = await evaluate(`(() => { const t = document.querySelector('.ui-toast'); const b = t.getBoundingClientRect()
        const cut = [...t.querySelectorAll('button')].filter((e) => { const r = e.getBoundingClientRect(); return r.left < b.left || r.right > b.right || r.bottom > b.bottom || !e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) })
        return { buttons: t.querySelectorAll('button').length, cut: cut.map((e) => e.textContent), stood: window.__stood.length, moved: window.__moved(), tall: Math.round(b.height), focused: t.contains(document.activeElement), view: document.querySelector('.shell-section.active')?.dataset.section ?? null } })()`)
      if (level.shots) {
        const shot = await call('Page.captureScreenshot', { format: 'png' })
        await writeFile(join(level.shots, `level-${screen}-${text}.png`), Buffer.from(shot.data, 'base64'))
      }
      const pushed = await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.cockpit-txstrip, .cockpit-qso { margin-top: 20px !important }'; document.head.append(s); const n = window.__moved().length; s.remove(); return n })()`)
      await evaluate(`window.__probeKey(); 1`)
      await sleep(600)
      return { ...m, ...more, pushed, inOver: await evaluate(`document.querySelectorAll('.ui-toast').length`) }
    }
    return await evaluate(MEASURE(n, control, then, big))
  } finally {
    await browser.call('Target.closeTarget', { targetId }).catch(() => {})
  }
}

let red = 0
let undrawn = 0
try {
  for (const [size, scale, screens] of PAGES)
    for (const screen of screens)
      for (const corner of CORNERS)
        for (const n of BURSTS) {
          const at = `${screen} ${size.name}${scale === 'auto' ? '' : ` at ${scale}%`} ${corner} ×${n}`
          const m = await run(screen, size, corner, n, false, scale)
          if (m.error) {
            undrawn++
            console.log(`NOT DRAWN ${at}: ${m.error}`)
            continue
          }
          const faults = []
          if (m.corner !== corner) faults.push(`the column stands in ${m.corner}, not ${corner}`)
          if (!m.inside) faults.push(`the column is not inside the window (${m.column})`)
          if (m.clipped) faults.push(`a toast ${m.clipped[0]} px tall is clipped by a ${m.clipped[1]} px column`)
          if (m.controls === 0) faults.push('no transmit control found on the page (the probe would see nothing)')
          for (const c of m.covered) faults.push(`a toast covers ${c}`)
          if (faults.length) red++
          console.log(`${faults.length ? 'RED ' : 'ok  '} ${at}: column ${m.column}, ${m.shown} toast(s) shown, ${m.controls} TX controls${faults.length ? '\n     ' + faults.join('\n     ') : ''}`)
        }
  // A FIRST VISIT WITH A BURST UP: FT, then PSK or JTTY, whose TX strip mounts after the column was
  // placed. The column must re-measure on that (it once kept FT's room and lay over PSK's Tune and Stop TX).
  if (SET === 'all' || SET === 'switch')
    for (const size of SIZES)
      for (const then of ['PSK', 'JTTY'])
        for (const corner of CORNERS) {
          const at = `operate → ${then} ${size.name} ${corner} ×20`
          const m = await run('operate', size, corner, 20, false, 'auto', then)
          if (m.error) {
            undrawn++
            console.log(`NOT DRAWN ${at}: ${m.error}`)
            continue
          }
          const faults = []
          if (!m.inside) faults.push(`the column is not inside the window (${m.column})`)
          if (m.clipped) faults.push(`a toast ${m.clipped[0]} px tall is clipped by a ${m.clipped[1]} px column`)
          if (m.controls === 0) faults.push('no transmit control found on the page (the probe would see nothing)')
          for (const c of m.covered) faults.push(`a toast covers ${c}`)
          if (faults.length) red++
          console.log(`${faults.length ? 'RED ' : 'ok  '} ${at}: column ${m.column}, ${m.shown} toast(s) shown, ${m.controls} TX controls${faults.length ? '\n     ' + faults.join('\n     ') : ''}`)
        }
  if (SET === 'all' || SET === 'fold')
    for (const [screen, size, scale, rtty] of FOLDED)
      for (const corner of CORNERS) {
        const at = `${screen} ${size.name} at ${scale}% ${corner}, dock folded${rtty ? ', an auto QSO running' : ''}, one large notice`
        const m = await run(screen, size, corner, 1, false, scale, null, true, rtty)
        if (m.error) {
          undrawn++
          console.log(`NOT DRAWN ${at}: ${m.error}`)
          continue
        }
        const faults = []
        if (rtty && !m.abortSeen) faults.push('the sequencer\'s Abort was never on screen, so the auto-QSO case is not tested')
        if (m.fold !== 'on') faults.push(`the dock did not fold (keep row data-fold ${m.fold}), so the folded case is not tested`)
        if (m.corner !== corner) faults.push(`the column stands in ${m.corner}, not ${corner}`)
        if (!m.inside) faults.push(`the column is not inside the window (${m.column})`)
        if (m.shown === 0) faults.push('the notice is not shown')
        if (m.controls === 0) faults.push('no transmit control found on the page (the probe would see nothing)')
        for (const c of m.covered) faults.push(`a toast covers ${c}`)
        if (faults.length) red++
        console.log(`${faults.length ? 'RED ' : 'ok  '} ${at}: column ${m.column}, ${m.shown} toast(s) shown, ${m.controls} TX controls, ${m.positions} scroll positions${rtty ? `, Abort on screen at ${m.abortSeen}` : ''}${faults.length ? '\n     ' + faults.join('\n     ') : ''}`)
      }
  if (SET === 'all' || SET === 'notice') {
    const shots = process.env.PROBE_SHOTS ?? null
    for (const screen of ['operate', 'phone'])
      for (const theme of shots ? ['dark', 'light'] : ['dark']) {
        const at = `${screen} ${LAPTOP.name} bottom-right, the CAT notice (${theme})`
        const m = await run(screen, LAPTOP, 'bottom-right', 0, false, 'auto', null, false, null, { theme, shots })
        if (m.error) {
          undrawn++
          console.log(`NOT DRAWN ${at}: ${m.error}`)
          continue
        }
        const faults = []
        if (m.shown !== 1) faults.push(`${m.shown} toast(s) shown, not the one notice`)
        if (!m.inside) faults.push(`the column is not inside the window (${m.column})`)
        if (m.clipped) faults.push(`the notice ${m.clipped[0]} px tall is clipped by a ${m.clipped[1]} px column`)
        if (m.controls === 0) faults.push('no transmit control found on the page (the probe would see nothing)')
        for (const c of m.covered) faults.push(`the notice covers ${c}`)
        if (faults.length) red++
        console.log(`${faults.length ? 'RED ' : 'ok  '} ${at}: column ${m.column}, ${m.shown} toast(s) shown, ${m.controls} TX controls${faults.length ? '\n     ' + faults.join('\n     ') : ''}`)
      }
  }
  if (SET === 'all' || SET === 'plugin' || SET === 'pluglarge') {
    const pages = SET === 'pluglarge' ? [] : (SET === 'plugin' ? [LAPTOP, FHD, BELOW_FLOOR] : [LAPTOP]).flatMap((size) =>
      PLUG_SCREENS.flatMap((screen) => (SET === 'plugin' ? CORNERS : ['bottom-right']).map((corner) => [size, screen, corner, 'normal'])))
    for (const size of [LAPTOP, FHD])
      for (const screen of ['phone', 'cw']) for (const corner of ['bottom-right', 'bottom-left']) pages.push([size, screen, corner, 'large'])
    for (const [size, screen, corner, text] of pages) {
          const at = `${screen} ${size.name} ${corner}, the plug-in message${text === 'normal' ? '' : `, ${text} text`}`
          const m = await run(screen, size, corner, 0, false, 'auto', null, false, null, null, true, text)
          if (m.error) {
            undrawn++
            console.log(`NOT DRAWN ${at}: ${m.error}`)
            continue
          }
          const faults = []
          if (m.shown !== 1) faults.push(`${m.shown} toast(s) shown, not the one message`)
          if (!m.inside) faults.push(`the column is not inside the window (${m.column})`)
          if (m.view !== screen) faults.push(`the screen drawn is ${m.view}`)
          if (m.clipped && size !== BELOW_FLOOR) faults.push(`the message ${m.clipped[0]} px tall is clipped by a ${m.clipped[1]} px column`)
          if (m.buttons !== 4) faults.push(`${m.buttons} buttons, not its three and ✕`)
          if (size !== BELOW_FLOOR) for (const c of m.cut) faults.push(`its button "${c}" is cut or covered`)
          if (m.focused) faults.push('it took the focus')
          if (m.controls === 0) faults.push('no transmit control found on the page (the probe would see nothing)')
          for (const c of m.covered) faults.push(`the message covers ${c}`)
          if (m.keyed.shown !== 1 || !m.keyed.same) faults.push('it did not stay through an over')
          for (const c of m.keyed.covered) faults.push(`during an over the message covers ${c}`)
          if (faults.length) red++
          console.log(`${faults.length ? 'RED ' : 'ok  '} ${at}: column ${m.column}, ${m.tall} px tall, buttons ${m.widths.join('+')}, scrollbar ${m.bar}, ${m.controls} TX controls${faults.length ? '\n     ' + faults.join('\n     ') : ''}`)
    }
  }
  if (SET === 'all' || SET === 'level')
    for (const text of ['normal', 'large'])
      for (const screen of LEVEL_SCREENS) {
        const at = `${screen} ${LAPTOP.name} bottom-right, the receive level line${text === 'normal' ? '' : `, ${text} text`}`
        const m = await run(screen, LAPTOP, 'bottom-right', 0, false, 'auto', null, false, null, null, false, text, { shots: process.env.PROBE_SHOTS ?? null })
        if (m.error) {
          undrawn++
          console.log(`NOT DRAWN ${at}: ${m.error}`)
          continue
        }
        const faults = []
        if (m.shown !== 1) faults.push(`${m.shown} toast(s) shown, not the one line`)
        if (!m.inside) faults.push(`the column is not inside the window (${m.column})`)
        if (m.view !== screen) faults.push(`the screen drawn is ${m.view}`)
        if (m.clipped) faults.push(`the line ${m.clipped[0]} px tall is clipped by a ${m.clipped[1]} px column`)
        if (m.buttons !== 2) faults.push(`${m.buttons} buttons, not its one and ✕`)
        for (const c of m.cut) faults.push(`its button "${c}" is cut or covered`)
        if (m.focused) faults.push('it took the focus')
        if (m.controls === 0) faults.push('no transmit control found on the page (the probe would see nothing)')
        for (const c of m.covered) faults.push(`the line covers ${c}`)
        for (const c of m.moved.slice(0, 8)) faults.push(`moved: ${c}`)
        if (m.pushed === 0) faults.push('CONTROL: a strip pushed down by 20 px was not seen to move')
        if (m.inOver !== 0) faults.push('it is still there in an over')
        if (faults.length) red++
        console.log(`${faults.length ? 'RED ' : 'ok  '} ${at}: column ${m.column}, ${m.tall} px tall, ${m.stood} things stood still, ${m.controls} TX controls, control moved ${m.pushed}${faults.length ? '\n     ' + faults.join('\n     ') : ''}`)
      }
  const c = await run('phone', SIZES[0], 'bottom-left', 1, true)
  if (c.error || c.covered.length === 0) {
    red++
    console.log(`RED  CONTROL: the column forced to the bare corner covered nothing it could see (${c.error ?? 'no cover found'}), so the check cannot fail`)
  } else console.log(`ok   CONTROL: the bare corner is caught: a toast covers ${c.covered[0]}`)
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
console.log(red || undrawn ? `toastcorner-probe: ${red} red, ${undrawn} not drawn` : 'toastcorner-probe: every page clear')
process.exit(red ? 1 : undrawn ? 2 : 0)
