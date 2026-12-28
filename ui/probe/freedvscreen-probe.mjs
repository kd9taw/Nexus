// FREEDV AS A MODE OF THE PHONE SCREEN, in the real app in real Chrome: `scripts/browser-probe --desktop freedvscreen`.
//
// WHY A BROWSER. jsdom lays nothing out, and what FreeDV must not do to Phone is a matter of boxes: move PTT, Stop TX,
// Tune or the scope, or put a sixth mode button outside its group. The station does not answer FreeDV yet, so the app
// draws none of it; the probe serves the REAL app with that answer made up (components/freedvNative.testkit.ts) and
// the app's empty `FREEDV_ACTIONS` filled with ones that change only the made-up answer.
//   (a) NOTHING MOVES: a real click on RADEV2 (its mode button), and PTT, Lock, Stop TX, Tune, the transmit strip, the dock and the
//       scope's picture keep their boxes, SSB against FreeDV; and against an over on the air in each. A window shorter
//       than its board scrolls, so the boxes are read from the board's own top there.
//   (b) THE PANE IS THERE, in front, with its status line in view.
//   (c) SIX MODE BUTTONS, each wholly inside the group and none cut, at every size and text size; the group never
//       scrolls sideways.
//   (d) NO LABEL IS CUT OR LAID OVER ANOTHER in the pane, in every language, and nothing in it runs past its sides.
//       With Larger text at 1366×768, where the board shows one line of the pane, the status and the signal are both
//       whole on screen, in every language (above the parked dock, not only inside the pane).
//       The pane's title keeps RADEV2; the rest of it is whole or not drawn.
//   (e) STOP TX is the topmost thing where it is drawn, in FreeDV, at every size.
// THE CONTROLS, run every time: a dock made one line taller in FreeDV must be caught by (a), the mode group made to
// hold its six in one line by (c), a label held to 3em by (d), and a title that cannot drop its rest by (d).
//
// FREEDV_SHOTS=<dir> also writes the pictures a reader looks at (and FREEDV_SHOTS_ONLY=1 writes only those).
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a page never drew
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pool, sleep, startApp } from './realapp.mjs'
import { BELOW_FLOOR, FHD, FLOOR, MID, QHD, css } from './sizes.mjs'

const SHOTS = process.env.FREEDV_SHOTS
const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const RADIO = { dialMhz: 14.236, band: '20m', txEnabled: true, txAllowed: true }

// Every snapshot the stub hands out carries the page's made-up answer, and the page hears a change of it as it would
// from the station: on the snapshot's own subscription.
const stub = `
const madeUp = () => { const made = localStorage.getItem('probe.freedv'); return made ? JSON.parse(made) : undefined }
Object.defineProperty(snapshot, 'freedvNative', { get: madeUp, enumerable: true })
export function subscribeSnapshot(fn: any): () => void {
  let last = ''
  const t = setInterval(() => { const now = localStorage.getItem('probe.freedv') ?? ''; if (now !== last) { last = now; fn({ ...snapshot }) } }, 200)
  return () => clearInterval(t)
}
`
const actions = {
  name: 'freedvscreen-actions', enforce: 'pre',
  transform(_code, id) {
    if (!id.split('?')[0].endsWith('/src/features/freedvActions.ts')) return null
    return `const put = (o) => { const n = { ...JSON.parse(localStorage.getItem('probe.freedv')), ...o }; localStorage.setItem('probe.freedv', JSON.stringify(n)) }
export const FREEDV_ACTIONS = { select: async (on) => put({ selected: on }), setSquelch: async (d) => put({ squelchDb: d }), setHearBand: async (b) => put({ hearBand: b }), turnSpeakerOn: async () => put({ speakerOn: true }), startAgain: async () => put({ helper: 'starting' }) }`
  },
}

let red = 0
const check = (ok, what, more = '') => { if (!ok) red++; console.log(`${ok ? '  ok ' : '  RED'} ${what}${ok ? '' : ` ${more}`}`) }

const app = await startApp(process.env.PROBE_TAG ?? 'freedvscreen', { stub, plugins: [actions] })
const kit = await app.server.ssrLoadModule('/src/components/freedvNative.testkit.ts')
/** A state as of the moment it is asked for (an over's clock runs from then). */
const native = (name, over = {}) => { const now = Math.floor(Date.now() / 1000); return { ...kit.idleFreedv(now), ...kit.freedvStates(now)[name], ...over } }
const STATES = kit.freedvStates(0)

const READ = `(() => {
  const fr = document.querySelector('main.board-frame[data-frame="phone"]')
  if (!fr || !fr.querySelector('.ph-ptt') || !fr.querySelector('.board-canvas')) return null
  const top = fr.scrollTop
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top + (e.closest('.cockpit-txdock, .cockpit-txstrip') ? 0 : top), r.width, r.height].map((n) => Math.round(n * 10) / 10) }
  const strip = fr.querySelector(':scope > .cockpit-txstrip')
  return {
    PTT: box(fr.querySelector('.ph-ptt')), Lock: box(fr.querySelector('.ph-lock')), 'Stop TX': box(strip.querySelector('.op-btn.stop')),
    Tune: box([...strip.querySelectorAll('button')].find((b) => /^(Tune|Tuning…)$/.test(b.textContent.trim())) ?? strip.querySelectorAll('button')[1]),
    strip: box(strip), dock: box(fr.querySelector(':scope > .cockpit-txdock')), scope: box(fr.querySelector('.radio-scope-cell canvas') ?? fr.querySelector('.radio-scope-cell')),
  }
})()`
const PANE = `(() => {
  const root = document.querySelector('[data-testid="freedv-native"]')
  if (!root) return null
  const body = root.closest('.pane-body').getBoundingClientRect()
  const dock = document.querySelector('main.board-frame[data-frame="phone"] > .cockpit-txdock').getBoundingClientRect()
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const whole = (e) => { if (!e || !vis(e)) return false; const r = e.getBoundingClientRect(); return r.top >= body.top - 1 && r.bottom <= Math.min(body.bottom, dock.top > body.top ? dock.top : innerHeight) + 1 && r.left >= body.left - 1 && r.right <= body.right + 1 }
  // Every box that holds words of its own: cut (its words wider than it), past the pane's sides, or over another.
  const words = [...root.querySelectorAll('*')].filter((e) => vis(e) && !e.closest('select, .freedv-pane') && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
  const name = (e) => e.textContent.trim().slice(0, 40)
  const textBox = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect() }
  const cut = words.filter((e) => { const t = textBox(e), r = e.getBoundingClientRect(); return e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' || t.right > body.right + 1 || t.left < body.left - 1 || (e.matches('button') && t.width > r.width + 1) }).map(name)
  const over = []
  for (let i = 0; i < words.length; i++) for (let j = i + 1; j < words.length; j++) {
    const a = words[i], b = words[j]
    if (a.contains(b) || b.contains(a)) continue
    const p = textBox(a), q = textBox(b)
    if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 2) over.push(name(a) + ' × ' + name(b))
  }
  // The pane's title: the mode's name whole, and the rest of it whole or not on screen at all.
  const long = root.closest('.pane-frame').querySelector('.pane-title-long'), lr = long.getBoundingClientRect(), more = long.lastElementChild.getBoundingClientRect(), nm = long.firstElementChild.getBoundingClientRect()
  const more2 = more.top >= lr.bottom - 1 ? 'gone' : more.right <= lr.right + 0.5 ? 'whole' : 'CUT'
  const title = nm.right <= lr.right + 0.5 && nm.bottom <= lr.bottom + 1 && long.firstElementChild.textContent === 'RADEV2' ? more2 : 'NAME CUT'
  // The status dot stands beside its sentence, never on a line of its own.
  const dot = root.querySelector('.fdv-dot').getBoundingClientRect(), said = root.querySelector('.fdv-status strong').getBoundingClientRect()
  if (dot.bottom <= said.top || dot.top >= said.bottom) cut.push('DOT ALONE')
  return { title, status: whole(root.querySelector('.fdv-status')), signal: whole(root.querySelector('[role="meter"]')), cut, over, wide: root.scrollWidth > root.clientWidth + 1, body: Math.round(body.height), need: root.scrollHeight }
})()`
const MODES = `(() => {
  const g = document.querySelector('.ph-mode-six')
  if (!g) return null
  const r = g.getBoundingClientRect()
  const bs = [...g.querySelectorAll('.ph-mode-btn')]
  const bad = bs.filter((b) => { const q = b.getBoundingClientRect(); const t = document.createRange(); t.selectNodeContents(b); const w = t.getBoundingClientRect(); return q.width === 0 || q.left < r.left - 0.5 || q.right > r.right + 0.5 || q.top < r.top - 0.5 || q.bottom > r.bottom + 0.5 || w.width > q.width + 0.5 }).map((b) => b.textContent)
  const pane = g.closest('.pane-body')
  // The least room left in a button beside its word, px.
  const room = Math.round(10 * Math.min(...bs.map((b) => { const t = document.createRange(); t.selectNodeContents(b); return b.getBoundingClientRect().width - t.getBoundingClientRect().width }))) / 10
  return { room, n: bs.length, rows: new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top))).size, bad, side: g.scrollWidth > g.clientWidth + 1 || (pane ? pane.scrollWidth > pane.clientWidth + 1 : false) }
})()`
const STOP = `(() => { const b = document.querySelector('main.board-frame[data-frame="phone"] > .cockpit-txstrip .op-btn.stop'); const r = b.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !b.disabled && (at === b || b.contains(at)) })()`

async function open(size, { freedv, radio = {}, text = 'normal', locale = 'en', theme = 'dark', extra = {} }) {
  const p = await app.openPage('phone', size, { 'nexus.firstrun.done': '1', 'nexus-ui-scale-mode': '100', 'probe.radio': JSON.stringify({ ...RADIO, ...radio }), 'probe.freedv': JSON.stringify(freedv), 'nexus-text-size': text, 'nexus.locale': locale, 'tempo-theme': theme, ...extra })
  const drew = await app.settle(p, READ, 200)
  if (!drew) { console.log(`  never drew: ${size.name} ${text} ${locale}: ${await p.evaluate('document.body.innerText.slice(0, 200)').catch(() => '')}`); throw new Error('never drew') }
  await p.evaluate('document.fonts.ready.then(() => 1)')
  return p
}
/** A real press on the FreeDV button: false where it is not there, or something else would take the press. */
async function press(p, name) {
  const at = await p.evaluate(`(() => { const b = [...document.querySelectorAll('.ph-mode-btn')].find((x) => x.textContent === ${JSON.stringify(name)} && x.closest('.ph-mode-six')); if (!b) return null; for (const block of ['center', 'start', 'end']) { b.scrollIntoView({ block }); const r = b.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; if (b.contains(document.elementFromPoint(x, y))) return [x, y] } return null })()`)
  if (!at) return false
  for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 })
  await p.evaluate(`document.querySelector('main.board-frame').scrollTop = 0`)
  return true
}
const moved = (a, b) => Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${k} ${JSON.stringify(a[k])} -> ${JSON.stringify(b[k])}`)

let code = 0
try {
  if (!process.env.FREEDV_SHOTS_ONLY) {
    console.log('(a) (b) (c) (e): SSB, then a press on RADEV2')
    const grid = [FLOOR, MID, FHD, QHD, BELOW_FLOOR].flatMap((s) => ['normal', 'large', 'larger'].map((t) => [s, t]))
    await pool(grid.map(([size, text]) => async () => {
      const tag = `${css(size)} text ${text}`
      const p = await open(size, { freedv: native('call heard', { selected: false }), text })
      const ssb = await app.settle(p, READ)
      const pressed = await press(p, 'RADEV2')
      check(pressed, `${tag}: the RADEV2 button takes the press`)
      const pane = await app.settle(p, PANE)
      const fdv = await app.settle(p, READ)
      check(moved(ssb, fdv).length === 0, `${tag}: nothing moved`, moved(ssb, fdv).join('; '))
      const m = await p.evaluate(MODES)
      check(m && m.n === 6 && m.bad.length === 0 && !m.side, `${tag}: six mode buttons inside their group (${m?.rows} row(s), least room ${m?.room} px)`, JSON.stringify(m))
      check(pane && pane.cut.length === 0 && pane.over.length === 0 && !pane.wide && !/CUT/.test(pane.title), `${tag}: no label cut`, JSON.stringify(pane))
      if (size !== BELOW_FLOOR) check(pane?.status, `${tag}: the status line is in view`)
      console.log(`       ${tag}: title's rest ${pane?.title}; status ${pane?.status ? 'whole' : 'not in view'}, signal ${pane?.signal ? 'whole' : 'not in view'}; pane ${pane?.body} px of ${pane?.need}`)
      check(await p.evaluate(STOP), `${tag}: Stop TX is topmost and live`)
      await p.close()
    }), 3)

    console.log('(a) on the air')
    for (const size of [FLOOR, FHD]) {
      const a = await open(size, { freedv: native('listening', { selected: false }), radio: { transmitting: true } })
      const b = await open(size, { freedv: native('transmitting'), radio: { transmitting: true } })
      const [x, y] = [await app.settle(a, READ), await app.settle(b, READ)]
      check(moved(x, y).length === 0, `${css(size)}: an over in FreeDV stands as one in SSB`, moved(x, y).join('; '))
      await a.close(); await b.close()
    }

    console.log('(d) every language at the floor, every state')
    await pool(LOCALES.map((locale) => async () => {
      const p = await open(FLOOR, { freedv: native('call heard'), locale })
      for (const name of Object.keys(STATES)) {
        await p.evaluate(`localStorage.setItem('probe.freedv', ${JSON.stringify(JSON.stringify(native(name)))})`)
        await sleep(1200)
        const m = await app.settle(p, PANE)
        check(m && m.cut.length === 0 && m.over.length === 0 && !m.wide && !/CUT/.test(m.title), `${locale}: ${name}`, JSON.stringify(m))
      }
      const six = await p.evaluate(MODES)
      check(six && six.n === 6 && six.bad.length === 0 && !six.side, `${locale}: the mode buttons`, JSON.stringify(six))
      await p.close()
    }), 3)

    console.log('(d) Larger text at the floor, every language: the status and the signal on screen')
    await pool(LOCALES.map((locale) => async () => {
      const p = await open(FLOOR, { freedv: native('call heard'), locale, text: 'larger' })
      const m = await app.settle(p, PANE)
      check(m && m.status && m.signal && !/CUT/.test(m.title) && m.cut.length === 0 && m.over.length === 0, `${locale}: a call heard`, JSON.stringify(m))
      await p.close()
    }), 3)

    console.log('the controls')
    const c = await open(FLOOR, { freedv: native('call heard') })
    const was = await app.settle(c, READ)
    const plant = (css) => c.evaluate(`(() => { document.getElementById('plant')?.remove(); const s = document.createElement('style'); s.id = 'plant'; s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
    await plant('main.board-frame[data-frame="phone"] > .cockpit-txdock { padding-bottom: 1.4em !important }')
    check(moved(was, await app.settle(c, READ)).length > 0, 'control: a taller dock is caught by (a)')
    await plant('.ph-mode-six { grid-template-columns: repeat(6, 5em) !important }')
    const m = await app.settle(c, MODES)
    check(m.side || m.bad.length > 0, 'control: six buttons held in one line are caught by (c)')
    await plant('.fdv-status * { max-width: 3em !important; white-space: nowrap !important; overflow: hidden !important }')
    check((await app.settle(c, PANE)).cut.length > 0, 'control: a cut label is caught by (d)')
    await plant('.pane-title-long { flex: none !important; flex-wrap: nowrap !important; width: 9em !important }')
    check(/CUT/.test((await app.settle(c, PANE)).title), 'control: a title cut through is caught by (d)')
    await c.close()
  }

  if (SHOTS) {
    await mkdir(SHOTS, { recursive: true })
    const small = { w: 780, h: 438, scale: 1, name: '780x438' }
    const name = (s) => `${s.w}x${s.h}`
    const both = [FLOOR, FHD]
    const onAir = { radio: { transmitting: true } }
    const file = (s) => s.replace(/[:']/g, '').replace(/ /g, '-')
    const shots = [
      ...Object.keys(STATES).flatMap((s) => (s === 'call heard' || s === 'listening' || s === 'transmitting' || s === 'helper stopped' ? both : [FLOOR]).map((z) => [file(s), z, s, /transmitting|first seconds/.test(s) ? onAir : {}])),
      ['call-heard-light', FLOOR, 'call heard', { theme: 'light' }], ['call-heard-light', FHD, 'call heard', { theme: 'light' }],
      ['transmitting-light', FLOOR, 'transmitting', { theme: 'light', ...onAir }],
      ['call-heard-larger-text', FLOOR, 'call heard', { text: 'larger' }],
      ['call-heard-german', FLOOR, 'call heard', { locale: 'de' }], ['call-heard-russian', FLOOR, 'call heard', { locale: 'ru' }],
      ['call-heard-german-larger-text', FLOOR, 'call heard', { locale: 'de', text: 'larger' }], ['call-heard-russian-larger-text', FLOOR, 'call heard', { locale: 'ru', text: 'larger' }],
      ['call-heard', small, 'call heard', {}],
      ['ssb-with-the-sixth-button', FLOOR, 'listening', { off: true }],
      ['ssb-build-without-freedv', FLOOR, 'not in this build', { off: true }],
    ]
    await pool(shots.map(([f, size, state, o]) => async () => {
      const p = await open(size, { ...o, freedv: native(state, o.off ? { selected: false } : {}) })
      await sleep(2500)
      check(o.off || (await p.evaluate(PANE)) != null, `${f} ${name(size)}: the pane is in the picture`)
      const { data } = await p.call('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(SHOTS, `${f}-${name(size)}.png`), Buffer.from(data, 'base64'))
      await p.close()
    }), 3)
    console.log(`${shots.length} pictures in ${SHOTS}`)
  }
} catch (e) {
  console.log(String(e?.stack ?? e))
  code = 2
} finally {
  await app.stop()
}
console.log(code === 2 ? 'NO ANSWER' : red ? `${red} red` : 'every check held')
process.exit(code || (red ? 1 : 0))
