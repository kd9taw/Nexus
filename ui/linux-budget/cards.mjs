#!/usr/bin/env node
// ui/linux-budget/cards.mjs (`scripts/webkit-probe`): no Settings card is torn in WebKitGTK, the engine Nexus runs in on
// Linux.
//
// WHY THIS EXISTS. A card taller than most of the page used to go on in the next column. Chrome broke it between two
// settings; WebKitGTK, which keeps none of the rules that hold a setting whole inside a grid, broke it through a line of
// text, with no border at the break (26 December 2026). Every other layout check here drives Chrome and was green.
//
// WHAT IT ASKS (probe/settings-cards.mjs, which the Settings probe asks of Chrome too): on every page, at 1366×768,
// 1920×1080 and 2560×1440, with the help shut (English, French) and open (German): no card stands in two columns, and its
// "?" stands in it; nor does one stand off the page, there, in two windows a third of a pixel too narrow for another column, or
// on any page a quarter of one under each such width or narrowed past it after a press. Then on every page every "?" and
// Radio's split choice is pressed: nothing pressed leaves its place, no card is split by it. And in windows where a scrollbar
// would take the width of a column, at the heights where that column decides whether the page needs one: opened and left
// alone, no page changes its width or its columns in a second.
//
// THE CONTROLS, every run: with the rules taken away a card must read as split, and with the page pushed down at every
// press the pressed must read as moved; with every card made to open a column some must read as off the page; with the
// scrollbar let come and go a page must read as restless.
//
// usage: scripts/webkit-probe [--shots DIR]     (pictures of Radio, at each size)
// exit: 0 whole · 1 a card torn or off the page, a "?" astray, a press that moved or a page that never rests · 2 could not measure (which is red too)
// needs: npm --prefix ui ci, and from the distribution: python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1 xvfb xauth
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { ALL_FEATURES, UI, stubApi } from '../probe/realapp.mjs'
import { CROWD, HAIR, LOOSEN, NARROW, PAGES, SPLIT, TIGHTEN, atRest, page, pressAll } from '../probe/settings-cards.mjs'

const args = process.argv.slice(2)
const shots = args[0] === '--shots' && args[1] ? resolve(args[1]) : null
if (args.length && !shots) {
  console.error('usage: scripts/webkit-probe [--shots DIR]')
  process.exit(2)
}
const SIZES = [[1366, 768], [1920, 1080], [2560, 1440]]
const SEEN = ['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen']
const storage = (more) => ({ 'nexus.workspace': 'dx', 'nexus.features.v1': ALL_FEATURES, 'tempo-theme': 'dark', 'nexus.locale': 'en', 'nexus-ui-scale-mode': '100',
  ...Object.fromEntries(SEEN.map((k) => [k, '1'])), ...more })
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' }

let code = 0
const red = (why) => { console.error(`webkit-probe: RED ${why}`); code = 1 }
let stub, dist, server, child, said
try {
  // Said by name before anything is built: without them the window only "ended".
  const has = (cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0
  const missing = [['xvfb-run', ['--help'], 'xvfb'], ['xauth', ['-V'], 'xauth'],
    ['/usr/bin/python3', ['-c', 'import gi'], 'python3-gi'],
    ['/usr/bin/python3', ['-c', "import gi; gi.require_version('Gtk', '3.0')"], 'gir1.2-gtk-3.0'],
    ['/usr/bin/python3', ['-c', "import gi; gi.require_version('WebKit2', '4.1')"], 'gir1.2-webkit2-4.1']].filter(([cmd, args]) => !has(cmd, args)).map((m) => m[2])
  if (missing.length) throw new Error(`this computer lacks ${missing.join(', ')}: install ${missing.length > 1 ? 'them' : 'it'} from the distribution`)
  stub = await stubApi(`webkitcards${process.pid}`)
  dist = await mkdtemp(join(tmpdir(), 'nexus-webkit-cards-'))
  await build({ root: UI, configFile: join(UI, 'vite.config.ts'), logLevel: 'error', plugins: [stub.swap],
    build: { outDir: dist, emptyOutDir: true, rollupOptions: { input: join(UI, 'index.html') } } })
  server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname
    if (path === '/blank') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>blank</title><body>')
    const file = resolve(dist, '.' + decodeURIComponent(path))
    const body = file.startsWith(dist + sep) ? await readFile(file).catch(() => null) : null
    if (body) res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body)
    else res.writeHead(404).end()
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  // X11 alone, on a virtual screen: with WAYLAND_DISPLAY left in, a window could open on the desktop of whoever runs this.
  const env = { ...process.env, GDK_BACKEND: 'x11', WEBKIT_DISABLE_DMABUF_RENDERER: '1', NO_AT_BRIDGE: '1' }
  delete env.WAYLAND_DISPLAY
  // Some versions of xvfb-run join the program's stderr to its stdout, and a warning of the graphics library then stood
  // where an answer is read: stderr goes to a file inside, before xvfb-run can join it. A red prints the end of it.
  said = join(dist, 'stderr.txt')
  child = spawn('xvfb-run', ['-a', '-s', '-screen 0 2560x1440x24', 'sh', '-c', 'exec /usr/bin/python3 "$0" "$1" 2>"$2"', fileURLToPath(new URL('./cards.py', import.meta.url)), `http://127.0.0.1:${server.address().port}/`, said],
    { detached: true, env, stdio: ['pipe', 'pipe', 'ignore'] })
  child.on('error', () => {})
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const answer = async () => {
    const { value, done } = await lines.next()
    if (done) throw new Error('the WebKitGTK window ended')
    const a = JSON.parse(value)
    if (a.broken) throw new Error(a.broken)
    return a.got ?? a
  }
  const ask = (q) => { child.stdin.write(JSON.stringify(q) + '\n'); return answer() }
  console.log(`webkit-probe: ${(await answer()).engine}`)

  const rested = await atRest(async (size, scale) => {
    await ask({ size, storage: storage({ 'nexus-ui-scale-mode': scale }) })
    return { ask: (js) => ask({ js }), resize: (s) => ask({ resize: s }) }
  }, red)

  let looked = 0, pressed = 0, narrowed = 0
  for (const size of SIZES) for (const [locale, help] of [['en', 'off'], ['fr', 'off'], ['de', 'on']]) {
    const where = `${size.join('×')} in ${locale}, help ${help === 'on' ? 'open' : 'shut'}`
    await ask({ size, storage: storage({ 'nexus.locale': locale, 'nexus.settings.helpAlways': help }) })
    const press = locale === 'en' && help === 'off' && size[0] < 2560
    for (let i = 0; i < PAGES.length; i++) {
      const m = await ask({ js: SPLIT(i) })
      looked += m.cards
      if (!m.cards) throw new Error(`${where}: page ${i} drew no card`)
      if (m.split.length) red(`${where}, ${m.page}: torn in two: ${m.split.join(', ')}`)
      if (m.outside.length) red(`${where}, ${m.page}: off the page: ${m.outside.join(', ')}`)
      if (locale === 'en') {
        const n = await ask({ js: NARROW })
        narrowed += n.tried
        if (n.wrong.length) red(`${where}, ${m.page}: ${n.wrong.join('; ')}`)
      }
      if (m.stray.length) red(`${where}, ${m.page}: the "?" stands away from its card: ${m.stray.join(', ')}`)
      if (shots && m.page === 'Radio') {
        await mkdir(shots, { recursive: true })
        await ask({ js: `(() => { document.querySelector('#settings-rig-more').scrollIntoView({ block: 'center' }); return '1' })()` })
        await ask({ js: `new Promise((r) => setTimeout(() => r('1'), 500))` })
        await ask({ picture: join(shots, `radio-${size.join('x')}-${locale}-help-${help}.png`) })
      }
      if (!press) continue
      const p = await pressAll((js) => ask({ js }))
      pressed += p.pressed
      if (p.split.length) red(`${where}, ${m.page}: torn in two by a press: ${p.split.join(', ')}`)
      if (p.moved.length) red(`${where}, ${m.page}: left its place when pressed: ${p.moved.join('; ')}`)
    }
    if (size[0] === 1366 && locale === 'fr') {
      await ask({ js: LOOSEN })
      if (!(await ask({ js: SPLIT(page('radio')) })).split.length) red('control: with the rules taken away no card of Radio read as split, so none could be seen')
      await ask({ js: TIGHTEN })
      await ask({ js: CROWD })
      if (!(await ask({ js: SPLIT(page('ft')) })).outside.length) red('control: with every card at the head of a column none of FT8 read as off the page, so none could be seen')
      await ask({ js: TIGHTEN })
      if (!(await pressAll((js) => ask({ js }), true)).moved.length) red('control: with the page pushed down at every press nothing read as moved, so nothing could be seen to')
    }
  }
  if (!pressed) throw new Error('nothing was pressed')
  if (!narrowed) throw new Error('no page was narrowed past a column')
  for (const [w, scale] of HAIR) {
    await ask({ size: [w, 1000], storage: storage({ 'nexus-ui-scale-mode': scale }) })
    for (let i = 0; i < PAGES.length; i++) {
      const m = await ask({ js: SPLIT(i) })
      if (m.split.length + m.outside.length) red(`${w} px wide at scale ${scale}, ${m.page}: torn or off the page: ${[...m.split, ...m.outside].join(', ')}`)
    }
  }
  console.log(`webkit-probe: ${looked} cards looked at, ${pressed} presses, ${narrowed} widths narrowed past, ${rested} windows watched for a second`)
} catch (e) {
  console.error(`webkit-probe: RED, NOT MEASURED: ${e.stack ?? e}`)
  code = 2
} finally {
  if (child?.pid) try { process.kill(-child.pid, 'SIGKILL') } catch { /* it has ended */ }
  server?.close()
  const last = code && said ? (await readFile(said, 'utf8').catch(() => '')).trim() : ''
  if (last) console.error(`webkit-probe: the end of what the WebKitGTK window wrote on stderr:\n${last.split('\n').slice(-20).join('\n').slice(-4000)}`)
  if (dist) await rm(dist, { recursive: true, force: true })
  if (stub) await rm(stub.STUB_API, { force: true })
}
if (!code) console.log('webkit-probe: PASS: every Settings card is in one piece, nothing pressed left its place and every page comes to rest')
process.exit(code)
