// A NEW SPOT IS ON THE SCREEN WITHIN ABOUT A SECOND, AND A BUSY CLUSTER LEAVES THE ROW UNDER THE POINTER ALONE, in the
// real app in real Chrome: `scripts/browser-probe --desktop spotrev`.
//
// The window reads the Spots list and the needs when the station's state says the spots changed (features/spotFeed).
// The jsdom twins hold the pacing (src/features/spotFeed.test.tsx, src/App.spotsRev.test.tsx); held here, through the
// app's own 300 ms polls of a station whose spots the probe makes:
//   NEW      a spot is drawn on Spots within SPOT_MS of the station having it, a needed one on Needed within NEED_MS;
//   QUIET    with no new spot, the list is read by its 15 s timer alone;
//   FLOOD    with twenty spots a second, at most one read of the list a second and of the needs every 5 s (to 50 ms), never two at once;
//   POINTER  with a real mouse on a row and the flood running, that row stays under it (the old pace); the pointer moved
//            off the list, the list catches up.
// CONTROL: the same row with the pointer elsewhere must be seen to move, or POINTER could not fail.
import { startApp, sleep } from './realapp.mjs'
import { FHD } from './sizes.mjs'

/** A poll, the gap and drawing it. */
const SPOT_MS = 1_800
const NEED_MS = 6_000
const STUB = `
const W = globalThis as any
W.__s = { rev: 1, calls: Array.from({ length: 400 }, (_, i) => 'K' + (i % 10) + 'A' + String.fromCharCode(65 + (i % 26), 65 + (Math.floor(i / 26) % 26))), reads: { spots: [], needs: [] }, out: { spots: 0, needs: 0 }, most: 0, n: 0 }
W.__spot = (call?: string) => { W.__s.n++; W.__s.calls.unshift(call ?? 'W' + (W.__s.n % 10) + 'F' + String.fromCharCode(65 + (W.__s.n % 26), 65 + (Math.floor(W.__s.n / 26) % 26))); W.__s.rev++ }
const read = async (what: 'spots' | 'needs', rows: () => unknown[]) => {
  W.__s.reads[what].push(performance.now()); W.__s.most = Math.max(W.__s.most, ++W.__s.out[what])
  const answer = JSON.stringify(rows())
  await new Promise((ok) => setTimeout(ok, 30))
  W.__s.out[what]--
  return JSON.parse(answer)
}
export async function getAllSpots(): Promise<any> {
  return read('spots', () => W.__s.calls.map((call: string, i: number) => ({ call, entity: 'Entity', zone: 5, state: null, band: '20m', freqMhz: 14.02 + i / 1e5, mode: 'CW',
    submode: 'CW', spotter: 'W3LPL', corroborators: [], ageSecs: i, comment: 'cq', licensed: true, spotterLocal: true })))
}
export async function getNeedAlerts(): Promise<any> {
  return read('needs', () => W.__s.calls.map((call: string, i: number) => ({ call, entity: 'Entity', band: '20m', zone: 5, tags: ['NewBand'], priority: 9000 - i, headline: 'New band', mode: 'CW',
    freqMhz: 14.02, admittedAt: Math.floor(Date.now() / 1000), evidence: 'heard by W3LPL' })))
}
export function subscribeSnapshot(fn: (s: any) => void): () => void {
  const id = setInterval(() => fn({ ...structuredClone(snapshot), spotsRev: W.__s.rev }), 300)
  return () => clearInterval(id)
}
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen',
  'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen'].map((k) => [k, '1']))

const reds = []
const red = (why) => { reds.push(why); console.error(`spotrev: RED — ${why}`) }
const say = (s) => console.log(`spotrev: ${s}`)
const app = await startApp('spotrev', { stub: STUB })
let code = 0
try {
  for (const { route, what, rows, within, gap } of [
    { route: 'spots', what: 'spots', rows: '.sp-grid .sp-row', within: SPOT_MS, gap: 1000 },
    { route: 'needed', what: 'needs', rows: '.np-grid:not(.sp-grid) .np-row:not(.np-header)', within: NEED_MS, gap: 5000 },
  ]) {
    const p = await app.openPage(route, FHD, SEEN)
    const shown = `[...document.querySelectorAll('${rows}')].filter((r) => r.getClientRects().length)`
    for (const t0 = Date.now(); !(await p.evaluate(`${shown}.length > 20`)); await sleep(250)) if (Date.now() - t0 > 60_000) throw new Error(`the ${route} list never drew`)
    const mouse = (x, y) => p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
    const reads = () => p.evaluate(`window.__s.reads.${what}`)
    const at = ([x, y]) => p.evaluate(`document.elementFromPoint(${x}, ${y})?.closest('.np-row')?.querySelector('.np-call')?.textContent ?? null`)
    const flood = (on) => p.evaluate(on ? `(window.__f = setInterval(() => window.__spot(), 50), 1)` : `(clearInterval(window.__f), 1)`)
    await mouse(2, 2)
    await sleep(gap + 1000)
    // The dev build's StrictMode mounts App twice at the start, so two first reads are out at once then.
    await p.evaluate('(window.__s.most = 0, 1)')

    // NEW, five of them, each after a quiet spell.
    const took = []
    for (let i = 0; i < 5; i++) {
      took.push(await p.evaluate(`new Promise((ok) => { const call = 'ZL${i}NEW', t0 = performance.now(); window.__spot(call)
        const look = () => ${shown}.some((r) => r.textContent.includes(call)) ? ok(Math.round(performance.now() - t0)) : performance.now() - t0 > 20000 ? ok(null) : requestAnimationFrame(look); look() })`))
      await sleep(i % 2 ? 100 : gap + 500)
    }
    say(`${route}: a new spot drawn after ${took.join(', ')} ms`)
    if (took.some((ms) => ms === null || ms > within)) red(`${route}: a new spot took ${took.join(', ')} ms, over ${within}`)

    // QUIET.
    await sleep(gap + 1000)
    const before = (await reads()).length
    await sleep(20_000)
    const quiet = (await reads()).length - before
    say(`${route}: ${quiet} reads in 20 s with no new spot`)
    if (quiet > 2) red(`${route}: ${quiet} reads in 20 s with no new spot`)

    // FLOOD, the pointer elsewhere: the rate, and the CONTROL for POINTER.
    const row = await p.evaluate(`(() => { const r = ${shown}[8].getBoundingClientRect(); return [r.left + r.width * 0.45, r.top + r.height / 2] })()`)
    const still = await at(row)
    const from = await p.evaluate('performance.now()')
    await flood(true)
    await sleep(15_000)
    if ((await at(row)) === still) red(`CONTROL FAILED — ${route}: the flood moved no row: the check under the pointer cannot fail`)
    const times = (await reads()).filter((t) => t >= from)
    const least = Math.round(Math.min(...times.slice(1).map((t, i) => t - times[i])))
    const most = await p.evaluate('window.__s.most')
    say(`${route}: ${times.length} reads in 15 s of flood, ${least} ms apart at the least, ${most} at once at the most`)
    // A few ms of slack: the app keeps the gap by the time it took at the top of its look, and the stub records the read
    // later, after the app's own checks (a `:hover` match can force a style recalculation), so a recorded interval lands
    // a few ms either side of the gap (998.8 ms, 4993 ms seen). Reads at the poll's pace are 300 ms apart and still red.
    if (least < gap - 50) red(`${route}: two reads ${least} ms apart in a flood, the gap is ${gap} ms`)
    if (most !== 1) red(`${route}: ${most} reads at once`)

    // POINTER. The timer behind the reads may come round once meanwhile, as it always did.
    await mouse(...row)
    await sleep(400)
    let under = await at(row)
    const moves = []
    for (const t0 = Date.now(); Date.now() - t0 < 12_000; await sleep(100)) {
      const now = await at(row)
      if (now !== under) (moves.push(now), (under = now))
    }
    say(`${route}: the row under the pointer changed ${moves.length} times in 12 s of flood`)
    if (moves.length > 1) red(`${route}: the row under the pointer changed ${moves.length} times in 12 s of flood`)
    const held = (await reads()).length
    await mouse(2, 2)
    await sleep(gap + 1000)
    if ((await reads()).length === held) red(`${route}: the pointer left the list, and it was not read again`)
    await flood(false)
    await p.close()
  }
  code = reds.length ? 1 : 0
  if (!code) say('PASS — a new spot is drawn in time, a quiet band reads nothing, a flood is paced, and the row under the pointer stays')
} catch (e) {
  console.error(`spotrev: could not judge: ${e.message}`)
  code = reds.length ? 1 : 2
} finally {
  await app.stop()
}
process.exit(code)
