// The Satellites Log box across the board's frame lines, in the real app in real Chrome: `scripts/browser-probe --desktop satblur`.
//
// THE GUARANTEE. A call half-typed in the Satellites section's Log this QSO box comes through the window crossing the
// board's frame lines (the Log place standing and going: 1,100 and 1,800 px of frame) unchanged and UNCOMMITTED: the
// same text, the caret still in the box, and the box's blur never heard. The call box's blur is a commit: during Field
// Day it binds a contest serial to the call (contest_working), otherwise it may start a callbook lookup. Chromium fires
// focusout on a focused box whose node is re-inserted, and the strip's host moves between the Log place and the lead's
// body (components/SatellitesView `logHost`), so this is the engine where a move could be a blur; jsdom cannot see it.
// Run with Field Day on (contest_working must not be called) and off (no lookup may start on a crossing).
//
// THE STUB. realapp.mjs's real app, with a Field Day running (the NYQP fixture) or none, and contest_working and the
// callbook lookup recorded on the page. Nothing is logged and nothing keys: the probe types into the Call box and
// resizes the window, nothing else.
//
// THE CONTROL, run every time: a real blur of the box (Field Day on) must reach contest_working with the typed call.
// If it does not, the recorder cannot see a commit and the probe says so instead of passing.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 the screen never drew
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, sleep, UI } from './realapp.mjs'
import { offMatrix } from './sizes.mjs'

const fd = JSON.parse(await readFile(join(UI, 'src/components/__fixtures__/nyqpFieldDay.json'), 'utf8'))
const stub = (fieldDay) => `
export async function getSnapshot(): Promise<any> { ${fieldDay ? `snapshot.fieldDay = ${JSON.stringify(fd)};` : 'snapshot.fieldDay = null;'} return snapshot }
export async function getSettings(): Promise<any> { return { ...settingsFixture, fdActive: ${fieldDay}, mycall: 'KD9TAW', mygrid: 'EN52' } }
export async function contestRemoved(): Promise<any> { return [] }
export async function contestUnmerged(): Promise<any> { return [] }
export async function getFdRuleset(): Promise<any> { return null }
export async function contestWorking(call: string): Promise<any> { ((window as any).__cw ??= []).push(call); return snapshot }
export async function qrzLookup(...a: any[]): Promise<any> { ((window as any).__qrz ??= []).push(String(a[0])); return null }
`
const BOX = `document.querySelector('.sats-log input.le-fd-input-call, .sats-log input.le-call')`
const STATE = `(() => { const box = ${BOX}
  return { box: !!box, value: box?.value ?? null, focused: document.activeElement === box,
    place: box ? (box.closest('[data-sat-place]') ? 'Log place' : box.closest('.sats-lead-body') ? 'lead body' : 'elsewhere') : null,
    vp: document.documentElement.getAttribute('data-viewport'), cw: window.__cw ?? [], qrz: (window.__qrz ?? []).length,
    n: document.querySelectorAll('.sats-log').length } })()`
// Across both frame lines and back: Log place (lg) → the lead's body (sm) → Log place (xl, the widest board) →
// Log place (md, the laptop board) → the lead's body → Log place.
const WALK = [offMatrix(1920, 1080), offMatrix(1000, 800), offMatrix(2600, 1440), offMatrix(1500, 1000), offMatrix(1000, 800), offMatrix(1920, 1080)]

let failed = 0
let drew = true
for (const fieldDay of [true, false]) {
  const tag = fieldDay ? 'Field Day' : 'no contest'
  const app = await startApp(`satblur-${fieldDay ? 'fd' : 'plain'}`, { stub: stub(fieldDay) })
  try {
    const p = await app.openPage('sats', WALK[0], { 'nexus-ui-scale-mode': '100' })
    try {
      const first = await app.settle(p, `(${BOX}) ? 1 : null`, 80, 250)
      if (!first) { drew = false; console.log(`NEVER DREW  ${tag}`, JSON.stringify(await p.evaluate(STATE))); continue }
      await p.evaluate(`(() => { ${BOX}.focus(); return 1 })()`)
      await p.call('Input.insertText', { text: 'W1A' })
      // Past every debounce the strip has: a lookup typing starts on its own is counted before the walk, not in it.
      await sleep(2500)
      const start = await p.evaluate(STATE)
      console.log(`${tag.padEnd(10)} start                     ${JSON.stringify(start)}`)
      if (start.value !== 'W1A' || !start.focused) { failed++; console.log(`RED  ${tag}: the call was not typed into a focused box`) }
      const places = new Set([start.place])
      for (const size of WALK.slice(1)) {
        await p.resize(size)
        await sleep(1200)
        const s = await p.evaluate(STATE)
        places.add(s.place)
        const ok = s.n === 1 && s.value === 'W1A' && s.focused && s.cw.length === 0 && s.qrz === start.qrz
        if (!ok) failed++
        console.log(`${ok ? 'ok ' : 'RED'}  ${tag.padEnd(10)} ${size.name.padEnd(22)} ${JSON.stringify(s)}`)
      }
      // The walk must really have moved the box between the Log place and the lead's body, or it proved nothing.
      if (!(places.has('Log place') && places.has('lead body'))) {
        failed++
        console.log(`RED  ${tag}: the walk never moved the box between the Log place and the lead's body (${[...places].join(', ')})`)
      }
      // THE CONTROL: a real blur commits the call (Field Day on): the recorder must hear it.
      if (fieldDay) {
        const before = (await p.evaluate(STATE)).cw.length
        await p.evaluate(`(() => { ${BOX}.blur(); return 1 })()`)
        await sleep(300)
        const c = await p.evaluate(STATE)
        if (c.cw.length === before + 1 && c.cw.at(-1) === 'W1A') console.log('control ok: a real blur of the box reached contest_working with the typed call')
        else { failed++; console.log(`CONTROL FAILED: a real blur did not reach contest_working ${JSON.stringify(c)}`) }
      }
    } finally { await p.close() }
  } finally { await app.stop() }
}
if (!drew) { console.log('satblur: the Satellites Log box never drew'); process.exit(2) }
console.log(failed ? `satblur: ${failed} red` : 'satblur: a half-typed call crosses every frame line unchanged, focused and uncommitted')
process.exit(failed ? 1 : 0)
