// The station behind the Linux budget check, appended to the probes' stub API (probe/realapp.mjs `stubApi`): a busy
// FT8 band, 3,000 stations needed and 500 spots, the same on every run. Counters of what happened are on `__lb`.
//
// THE SPOTS ARE A CONTEST'S FLOOD: the snapshot says they changed (`spotsRev`) on every poll, so the app reads them as
// fast as it ever will (features/spotFeed), and each read finds one new spot and one gone; a spot held keeps its call,
// frequency and mode, and only its age moves, as a cluster's do.
const lb: any = ((globalThis as any).__lb = { snaps: 0, rows: 0, needs: 0, spots: 0, inserts: 0, created: 0, errors: [] as string[] })
addEventListener('error', (e) => { lb.errors.push(String(e.message)) })
addEventListener('unhandledrejection', (e) => { lb.errors.push(String((e as any).reason)) })

// THE WORK IS COUNTED IN POLLS, NOT IN SECONDS, so a slow machine does the same work over a longer time. The app's own
// 30 s and 15 s timers (the needs and the spots among them) run on every 36th poll, about every 11 s, so that a short
// check sees several refreshes; a decode period ends on every 18th.
const REFRESH = 36, PERIOD = 18, SETTLED = 6
const realSetInterval = globalThis.setInterval, realClearInterval = globalThis.clearInterval
const onRefresh = new Map<number, () => void>()
let lastId = -1
;(globalThis as any).setInterval = (fn: any, ms: any, ...a: any[]) => {
  if (ms !== 30_000 && ms !== 15_000) return realSetInterval(fn, ms, ...a)
  onRefresh.set(--lastId, () => fn(...a))
  return lastId
}
;(globalThis as any).clearInterval = (id: any) => { if (!onRefresh.delete(id)) realClearInterval(id) }

// Every element made and every element put into (or moved within) the page.
for (const name of ['createElement', 'createElementNS'] as const) {
  const real: any = (Document.prototype as any)[name]
  ;(Document.prototype as any)[name] = function (...a: any[]) { lb.created++; return real.apply(this, a) }
}
for (const name of ['insertBefore', 'appendChild'] as const) {
  const real: any = (Node.prototype as any)[name]
  ;(Node.prototype as any)[name] = function (...a: any[]) { lb.inserts++; return real.apply(this, a) }
}

const lbCall = (i: number) => 'K' + (i % 10) + String.fromCharCode(65 + (i % 26), 65 + (Math.floor(i / 26) % 26), 65 + (Math.floor(i / 676) % 26))
export function subscribeSnapshot(fn: any): () => void {
  let all: any[] = []
  const id = realSetInterval(() => {
    const n = lb.snaps++
    if (n % PERIOD === 0) {
      const slot = 1 + n / PERIOD
      const fresh = Array.from({ length: 30 }, (_, i) => ({ from: lbCall(i * 7 + slot), snr: -20 + ((i * 7 + slot) % 30), dtSec: 0.1, freqHz: 200 + ((i * 137 + slot * 53) % 2700),
        message: i % 3 ? 'CQ ' + lbCall(i * 7 + slot) + ' EM' + (10 + i) : 'KD9TAW ' + lbCall(i * 7 + slot) + ' -' + (10 + (i % 10)), isCq: i % 3 !== 0, directedToMe: false, worked: false,
        country: 'United States', tier: 'FT8', rv: 0, slot }))
      all = all.concat(fresh).slice(-300)
      snapshot.recentDecodes = all
      snapshot.radio.slot = slot
      snapshot.stations = Array.from({ length: 40 }, (_, i) => ({ call: lbCall(i * 7), grid: 'EM' + (10 + i), snr: -20 + ((i * 7 + slot) % 30), lastHeardSlot: slot - (i % 3), heardCount: 1 + (slot % 5),
        presence: 'heard', worked: false, freqHz: 300 + i * 60, calling: null, country: 'United States' }))
    }
    fn({ ...snapshot, spotsRev: 1 + n, radio: { ...snapshot.radio } })
    if (n % REFRESH === 0) for (const refresh of [...onRefresh.values()]) refresh()
  }, 300)
  return () => realClearInterval(id)
}
export async function getSpectrumRow(): Promise<any> {
  const n = lb.rows++
  const row = Array.from({ length: 512 }, (_, i) => 0.1 + 0.05 * (((i * 7919 + n * 104729) % 1000) / 1000) + ((i > 190 && i < 194) || (i > 300 && i < 303) ? 0.6 : 0))
  return { row, loHz: 0, hiHz: 4000, source: 'audio' }
}
export async function getNeedAlerts(): Promise<any> {
  const tick = ++lb.needs
  const BANDS = ['160m', '80m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m']
  return Array.from({ length: 3000 }, (_, i) => ({ call: lbCall(i), entity: 'Entity ' + (i % 300), band: BANDS[i % 10], zone: 1 + (i % 40), tags: ['NewBand'],
    priority: 10 + ((i * 7919 + tick * 104729) % 100), headline: 'New band', mode: ['Digital', 'CW', 'Phone'][i % 3], freqMhz: 14 + (i % 350) / 1000, admittedAt: Math.floor(Date.now() / 1000) - (i % 900), evidence: 'heard by K9LC' }))
}
export async function getAllSpots(): Promise<any> {
  lb.spots++
  return Array.from({ length: 500 }, (_, i) => ({ call: lbCall(i + lb.spots), entity: 'Entity ' + ((i + lb.spots) % 300), zone: 5, state: null, band: '20m',
    freqMhz: 14.07 + ((i + lb.spots) % 100) / 10000, mode: 'Digital', submode: ['RTTY', 'PSK', 'FT8', 'JTTY', 'JS8'][(i + lb.spots) % 5], spotter: 'W3LPL',
    corroborators: [], ageSecs: i, comment: 'cq', licensed: true, spotterLocal: true }))
}

const HOSTS = ['operate', 'rtty', 'psk', 'jtty', 'sstv', 'aprs', 'js8']
// No limit of its own here: page.py gives every step one, and says whether the page was working or waiting.
const until = async (test: () => boolean) => { while (!test()) await new Promise((r) => setTimeout(r, 100)) }
const host = (v: string) => document.querySelector('.' + v + '-host') as HTMLElement | null
/** The stations a screen's Spots and Needed lists hold: the work is the stations fed, not the rows drawn. A list that
 *  draws only the rows in view (the Needed board) says how many it holds in aria-rowcount, its heading row included;
 *  a count it does not give is read off the rows drawn. The others draw every row they hold. */
const ROWS = '.np-row:not(.np-header), .sp-row'
const held = (grid: Element) => {
  const n = Number(grid.getAttribute('aria-rowcount')) - 1
  return Number.isInteger(n) && n >= 0 ? n : grid.querySelectorAll(ROWS).length
}
const listed = (el: Element) => [...el.querySelectorAll(ROWS)].filter((r) => !r.closest('.np-grid[aria-rowcount]')).length
  + [...el.querySelectorAll('.np-grid[aria-rowcount]')].reduce((n, g) => n + held(g), 0)
/** Open a screen with its own button, and wait for it. */
lb.go = async (v: string) => {
  const button = () => document.querySelector('button[data-section="' + v + '"]') as HTMLElement | null
  await until(() => !!button() && !!host(v))
  button()!.click()
  await until(() => !host(v)!.hidden)
}
/** `refreshes` of the needs and the spots, from a few polls after one to a few polls after the last. */
lb.work = async (refreshes: number) => {
  const end = (Math.floor((lb.snaps - SETTLED) / REFRESH) + refreshes) * REFRESH + SETTLED
  await until(() => lb.snaps >= end)
}
/** Anything that covers the screen it is drawn over: a first-start page, a prompt, a modal. */
const DIALOGS = '[role=dialog], [role=alertdialog], [aria-modal=true], .ui-dialog, .ui-dialog-overlay, dialog[open]'
/** What is on the page now. */
lb.look = () => JSON.stringify({
  snaps: lb.snaps, rows: lb.rows, needs: lb.needs, spots: lb.spots, inserts: lb.inserts, created: lb.created, errors: lb.errors.slice(0, 5),
  nodes: document.getElementsByTagName('*').length, width: innerWidth, height: innerHeight,
  hosts: HOSTS.filter((v) => host(v)).map((v) => ({ v, hidden: host(v)!.hidden, nodes: host(v)!.querySelectorAll('*').length,
    list: listed(host(v)!) })),
  decodes: [...document.querySelectorAll('.operate-host .decode-row, .operate-host .od-row, .operate-host [role=row]')].filter((e) => e.getClientRects().length).length,
  canvases: [...document.querySelectorAll('canvas')].filter((c) => c.getBoundingClientRect().width > 50).length,
  dialogs: [...document.querySelectorAll(DIALOGS)].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
    .map((e) => ((e as HTMLElement).innerText || e.getAttribute('aria-label') || e.className || e.tagName).trim().replace(/\s+/g, ' ').slice(0, 80)),
})
