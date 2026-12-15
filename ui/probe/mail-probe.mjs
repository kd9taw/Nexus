// The Mail screen in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop mail`
//
// At each size and UI zoom the probe serves src/probe/mail.tsx (the real MailView) with the app's own
// Vite config and asserts that the folders, a message row, the account form, the session button and
// the log can each be brought on screen, and that the screen never scrolls sideways.
//
// THE CONTROL, run every time: the same page with a box laid over the session button, which must come
// back NOT on screen with everything else still on screen.
//
// THE LONG FOLDER: 2,000 messages at the floor size, timed to the painted frame (drawn, re-sorted,
// every row selected, one row ticked). Red over LONG_FOLDER_MS for any of them.
//
// MAIL_BACKEND=<url> MAIL_SHOTS=<dir> walks the real flow instead, against
// crates/tempo-app/examples/mail_harness.rs, and writes a screenshot of each step to look at.
//
// exit: 0 every size held · 1 a red, or a control that could not fail · 2 the page never drew
import { createServer } from 'vite'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, CORE, FLOOR, UWQHD, css, metrics, offMatrix } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
// probe/sizes.mjs: the representative screens at the app's 100 %, the ultra-wide, and under the floor at 100 %
// and at the app's smallest zoom; and the floor screen at the app's largest zoom.
const SIZES = [
  ...CORE.map((size) => ({ size, zoom: 1 })),
  { size: UWQHD, zoom: 1 },
  { size: BELOW_FLOOR, zoom: 1 },
  { size: BELOW_FLOOR, zoom: 0.65 },
  { size: FLOOR, zoom: 1.75 },
]
const STATES = ['read', 'running', 'dropped', 'picked']
// Generous on purpose: the point is "still usable", and a loaded build machine is slower than a desk.
const LONG_FOLDER_MS = 2000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-mail-probe-'))
const server = await createServer({
  root: UI,
  configFile: join(UI, 'vite.config.ts'),
  cacheDir,
  logLevel: 'warn',
  server: { host: '127.0.0.1', port: 0, strictPort: false },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

async function open(size, query) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe/mail.html?${query}` })
  return { targetId, call }
}

async function measure(size, query) {
  const { targetId, call } = await open(size, query)
  let last = null
  for (let i = 0; i < 150; i++) {
    await sleep(150)
    const r = await call('Runtime.evaluate', { expression: 'typeof __mailProbe === "function" ? __mailProbe() : null', returnByValue: true })
    const now = r.exceptionDetails ? null : r.result.value
    if (now && last && JSON.stringify(now) === JSON.stringify(last)) break
    last = now
  }
  await browser.call('Target.closeTarget', { targetId })
  return last
}

/** The real flow against the harness, one screenshot a step. */
async function walk(backend, dir) {
  await mkdir(dir, { recursive: true })
  const post = (cmd, args = {}) =>
    fetch(`${backend}/invoke`, { method: 'POST', body: JSON.stringify({ cmd, args }) }).then((r) => r.json())
  const { targetId, call } = await open(FLOOR, `backend=${encodeURIComponent(backend)}`)
  const run = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(`${expression}: ${JSON.stringify(r.exceptionDetails)}`)
    return r.result.value
  }
  for (let i = 0; i < 300; i++) {
    await sleep(200)
    if (await run(`document.querySelector('main.mail-view') != null`)) break
  }
  await run(`
    window.__click = (text) => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === text || x.textContent.includes(text))
      if (!b) throw new Error('no button ' + text)
      b.click()
    }
    window.__type = (label, value) => {
      const l = [...document.querySelectorAll('label')].find((x) => x.textContent.trim().startsWith(label))
      if (!l) throw new Error('no field ' + label)
      const f = l.querySelector('input,textarea')
      const proto = f.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(f, value)
      f.dispatchEvent(new Event('input', { bubbles: true }))
    }
    null`)
  let n = 0
  const shot = async (name) => {
    await sleep(500)
    const { data } = await call('Page.captureScreenshot', { format: 'png' })
    n += 1
    await writeFile(join(dir, `${String(n).padStart(2, '0')}-${name}.png`), Buffer.from(data, 'base64'))
  }
  const resize = (size) => call('Emulation.setDeviceMetricsOverride', metrics(size))
  const compose = async (to, subject, body) => {
    await run(`__click('New message'); null`)
    await sleep(150)
    await run(`__type('To', ${JSON.stringify(to)}); __type('Subject', ${JSON.stringify(subject)}); __type('Message', ${JSON.stringify(body)}); null`)
  }
  const gotoFolder = async (name) => {
    await run(`__click(${JSON.stringify(name)}); null`)
    await sleep(300)
  }
  const go = async () => {
    await run(`__click('Get and send mail'); null`)
    await sleep(1800)
  }

  await shot('first-open-no-password')
  await run(`__type('Winlink password', 'NOT-A-REAL-PASSWORD'); null`)
  await sleep(100)
  await run(`__click('Save password'); null`)
  await shot('password-saved')
  await compose('W1AW, someone@example.com', 'Hello from the bench', 'Line one.\nLine two.\n73')
  await shot('compose-filled')
  await run(`__type('Message', 'caf\\u00e9 au lait'); null`)
  await sleep(100)
  await run(`__click('Put in Outbox'); null`)
  await shot('compose-refused-non-ascii')
  await run(`__type('Message', 'Line one.\\nLine two.\\n73'); null`)
  await sleep(100)
  await run(`__click('Put in Outbox'); null`)
  await shot('queued')
  await gotoFolder('Outbox')
  await shot('outbox')
  await run(`document.querySelector('.mail-row').click(); null`)
  await shot('outbox-message')
  await go()
  await shot('session-complete-sent-and-received')
  await gotoFolder('Sent')
  await shot('sent')
  await gotoFolder('Inbox')
  await shot('inbox')
  await run(`document.querySelector('.mail-row').click(); null`)
  await shot('reading')
  await run(`__click('Reply'); null`)
  await shot('reply')
  await run(`__click('Discard'); null`)

  await post('harness_scenario', { name: 'drop' })
  await compose('W1AW', 'Lost in the drop', 'This one crosses and the socket goes.')
  await run(`__click('Put in Outbox'); null`)
  await sleep(200)
  await go()
  await shot('dropped-session')
  await gotoFolder('Unconfirmed')
  await shot('unconfirmed')
  await post('harness_scenario', { name: 'held' })
  await go()
  await shot('reoffer-server-has-it')
  await gotoFolder('Sent')
  await shot('sent-after-reoffer')

  await post('harness_scenario', { name: 'refuse' })
  await compose('W1AW', 'Will be refused', 'The server says R.')
  await run(`__click('Put in Outbox'); null`)
  await sleep(200)
  await go()
  await gotoFolder('Declined')
  await shot('declined')

  await post('harness_scenario', { name: 'normal' })
  await run(`__type('Winlink password', 'WRONG-AND-NOT-REAL'); null`)
  await sleep(100)
  await run(`__click('Save password'); null`)
  await sleep(300)
  await go()
  await shot('wrong-password')

  await gotoFolder('Inbox')
  await run(`document.querySelector('.mail-row')?.click(); null`)
  // Under the floor, then a window dragged smaller than any supported screen.
  const SMALL = offMatrix(640, 480)
  for (const size of [BELOW_FLOOR, SMALL]) {
    await resize(size)
    await shot(`window-${css(size)}`)
  }
  await run(`document.querySelector('main.mail-view').scrollTop = 99999; null`)
  await shot(`window-${css(SMALL)}-scrolled`)
  await browser.call('Target.closeTarget', { targetId })
}

let code = 0
try {
  if (process.env.MAIL_BACKEND) {
    await walk(process.env.MAIL_BACKEND, process.env.MAIL_SHOTS ?? join(tmpdir(), 'mail-shots'))
  } else if (process.env.MAIL_SHOTS) {
    await mkdir(process.env.MAIL_SHOTS, { recursive: true })
    for (const { size, zoom } of SIZES) {
      const { targetId, call } = await open(size, `state=read&zoom=${zoom}`)
      await sleep(2000)
      const { data } = await call('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(process.env.MAIL_SHOTS, `fixture-${css(size)}-z${zoom}.png`), Buffer.from(data, 'base64'))
      await browser.call('Target.closeTarget', { targetId })
    }
  } else {
    for (const state of STATES) {
      for (const { size, zoom } of SIZES) {
        const m = await measure(size, `state=${state}&zoom=${zoom}`)
        console.log(`mail-probe: ${state}, ${size.name} at zoom ${zoom}: ${JSON.stringify(m)}`)
        if (!m) {
          console.error(`mail-probe: the screen never drew at ${size.name} (${state})`)
          code = 2
        } else if (!Object.values(m.seen).every(Boolean) || m.sideways) {
          console.error(`mail-probe: RED at ${size.name} zoom ${zoom} (${state}) — a part cannot be reached, or the screen scrolls sideways`)
          code = code || 1
        }
      }
    }
    const c = await measure(FLOOR, 'state=read&control=1')
    console.log(`mail-probe: CONTROL ${FLOOR.name}, the session button covered: ${JSON.stringify(c)}`)
    const { connect, ...rest } = c?.seen ?? {}
    if (!c || connect || !Object.values(rest).every(Boolean)) {
      console.error('mail-probe: CONTROL FAILED — a covered part came back on screen, or an uncovered one did not')
      code = code || 1
    }
    {
      const { targetId, call } = await open(FLOOR, 'state=many')
      let ready = false
      for (let i = 0; i < 200 && !ready; i++) {
        await sleep(150)
        const r = await call('Runtime.evaluate', { expression: `document.querySelectorAll('.mail-row').length >= 2000`, returnByValue: true })
        ready = r.result?.value === true
      }
      const r = ready
        ? await call('Runtime.evaluate', { expression: '__mailTiming()', returnByValue: true, awaitPromise: true })
        : null
      await browser.call('Target.closeTarget', { targetId })
      const m = r && !r.exceptionDetails ? r.result.value : null
      console.log(`mail-probe: LONG FOLDER at ${FLOOR.name}: ${JSON.stringify(m)}`)
      const times = m ? [m.drawnMs, m.sortedMs, m.selectAllMs, m.oneTickMs] : []
      if (!m || m.rows !== 2000 || times.some((x) => x === null || x > LONG_FOLDER_MS)) {
        console.error(`mail-probe: RED — 2,000 messages did not draw, or an action took over ${LONG_FOLDER_MS} ms`)
        code = code || 1
      }
    }
    if (code === 0) console.log('mail-probe: PASS — every part reachable at every size, and the control fails as it must')
  }
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
