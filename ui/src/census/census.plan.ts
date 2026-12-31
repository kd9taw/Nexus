// THE CONTROL CENSUS'S PLAN AND MANIFEST FORMAT: which sections render in which fixture, how the jobs
// are split into shards, and the manifest's entries, order and text layout. No App import, so the
// manifest's own checks (census.manifest.test.ts) run without rendering anything.
//
// The manifest (ui/census/manifest.json) is the contract later redesign steps are held to: every entry
// must be found in the UI in the same state. An entry is identified by `entryKey` (section, state,
// role, name, shortcut); a later ledger may map a missing entry by that key to where it went
// (moved, renamed, merged, folded), so the key's fields and their order are part of the format.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { sectionFeatures } from '../features/registry'
import { FIXTURE_CALLS, FIXTURE_IDS, type FixtureId } from './census.fixtures'

// ── the plan: which sections render in which fixture ─────────────────────────────────────────────

/** Every nav section, from the feature registry: a section added later enters the census by itself. */
export const SECTIONS: readonly string[] = sectionFeatures().map((f) => f.id)

const COCKPITS = ['operate', 'chat', 'phone', 'cw', 'rtty', 'psk', 'jtty', 'sstv', 'aprs', 'js8']
/** The sections each fixture is rendered on. `capable` covers every section; the others cover the
 *  sections whose controls their state adds or changes. (The cockpits read neither the activation nor
 *  the satellite track as controls: rendered in those fixtures they matched `capable` entry for entry,
 *  so they are not run there.) */
export const PLAN: Record<FixtureId, readonly string[]> = {
  capable: SECTIONS,
  bare: COCKPITS,
  contest: ['fieldDay', 'operate', 'phone', 'cw', 'rtty'],
  activation: ['pota'],
  satpass: ['sats'],
  transmitting: ['operate', 'phone', 'cw'],
  issPath: ['aprs'],
  ownLog: ['awards'],
}

export interface Job {
  section: string
  fixture: FixtureId
}
/** Every (section, fixture) job, in a fixed order. */
export function allJobs(): Job[] {
  const jobs: Job[] = []
  for (const fixture of FIXTURE_IDS) for (const section of PLAN[fixture]) jobs.push({ section, fixture })
  return jobs
}
/** The census runs in shards (one test file each) so vitest spreads it across workers. Sixteen: the
 *  census's ~2500 s of work (all sixteen at once, machine load ~10) then splits into shards no longer
 *  than its dearest single job (logbook|capable, ~200 s), and more shards buy nothing past that floor.
 *  CI is the tighter budget: there the census shares a four-core runner with half the UI suite, and a
 *  shard has run up to 2.1 times its local time, so the slowest shard is held near 200 s locally to
 *  stay under half of the 900 s timeout each shard file sets. (On 2026-12-02 the dearest job, Settings,
 *  had grown to ~470 s alone, ~900 s on CI, and timed out; reading the controls was made cheaper rather
 *  than the timeout raised: see `controls` in census.testkit.tsx.) */
export const SHARDS = 16

/** Each job's cost in seconds, as one census run measured it on the real clock (`npm run census`, all
 *  sixteen shards at once, machine load ~10). It decides only which shard runs a job, never what a job
 *  reads, so a stale figure costs balance, not correctness; a job it does not list (a new section)
 *  counts as JOB_COST_UNKNOWN. Re-measure (wall-clock time around each censusJob in runShard; the
 *  census fakes the clock, so read it through vi.getRealSystemTime) when the slowest shard drifts well
 *  past the dearest job. */
const JOB_COST: Readonly<Record<string, number>> = {
  'logbook|capable': 200, 'settings|capable': 183, 'operate|capable': 139, 'fieldDay|contest': 120,
  'operate|contest': 115, 'operate|transmitting': 109, 'operate|bare': 105, 'connect|capable': 92,
  'cw|transmitting': 86, 'cw|capable': 83, 'cw|contest': 77, 'phone|contest': 64,
  'phone|transmitting': 63, 'phone|bare': 59, 'cw|bare': 59, 'phone|capable': 54, 'rtty|contest': 53,
  'rtty|capable': 49, 'jtty|capable': 47, 'rtty|bare': 46, 'js8|capable': 46, 'fieldDay|capable': 44,
  'js8|bare': 44, 'psk|capable': 43, 'psk|bare': 36, 'memories|capable': 35, 'pota|capable': 33,
  'sats|satpass': 33, 'jtty|bare': 29, 'spots|capable': 28, 'pota|activation': 28, 'program|capable': 27,
  'sstv|capable': 24, 'needed|capable': 24, 'sats|capable': 24, 'aprs|issPath': 22, 'sstv|bare': 21,
  'chat|capable': 21, 'aprs|capable': 21, 'aprs|bare': 20, 'chat|bare': 19, 'awards|capable': 17,
  'dxped|capable': 17, 'stats|capable': 17, 'mail|capable': 16, 'awards|ownLog': 17,
}
const JOB_COST_UNKNOWN = 15

/** The jobs of one shard: every job, dearest first, goes to the shard with the least cost so far (the
 *  lowest-numbered on a tie), so the shards finish close together. Fixed by the plan and JOB_COST, so
 *  every run splits the jobs the same way. */
export function shardJobs(shard: number): Job[] {
  const jobs = allJobs()
  const cost = (j: Job) => JOB_COST[`${j.section}|${j.fixture}`] ?? JOB_COST_UNKNOWN
  const order = jobs.map((j, i) => ({ j, i })).sort((a, b) => cost(b.j) - cost(a.j) || a.i - b.i)
  const load = new Array<number>(SHARDS).fill(0)
  const mine: { j: Job; i: number }[] = []
  for (const o of order) {
    const s = load.indexOf(Math.min(...load))
    load[s] += cost(o.j)
    if (s === shard) mine.push(o)
  }
  // Within a shard, the plan's own order.
  return mine.sort((a, b) => a.i - b.i).map((o) => o.j)
}

// ── names without data ───────────────────────────────────────────────────────────────────────────

/**
 * A control's name, or a state's label, with the fixture's data taken out, so that a manifest key names
 * the control and not the sample it was drawn beside: a callsign of the fixtures reads `<call>`, a grid
 * `<grid>`, a clock time `<time>`, a date `<date>`, a decimal or a number with a unit (a frequency, a
 * level, a distance, a bearing) `<n>`, a count in brackets `(<n>)` and a signed number (a report, an
 * SNR) `-<n>`. Other digits stay: they are part of the control's own words (FT8, Tx1, F6, 20m, Alt+1,
 * CQ+73). The commit in the link to this build's source code (About Nexus) reads `<commit>`: it is another one in
 * every commit. Two controls that differ only by their data
 * (Tune up 100 Hz, Tune up 1000 Hz) become one entry with a count of two. Callsigns come from the
 * fixtures' own list rather than a pattern, because a pattern also takes an F-key caption (F1CQ).
 *
 * A name that is nothing but a whole number and its unit (a UI scale "125%", a span "500 Hz", an ATT
 * step "12 dB") is the control's own label, not data beside it, and is kept as it is: normalised, the
 * three options of a picker read as one entry ×3, and swapping one option for another (110% for 125%)
 * would pass on the count. A measured decimal standing alone (a frequency readout "14.074MHz") is
 * still data and is still normalised.
 */
export function normalise(s: string): string {
  if (OWN_NUMBER_LABEL.test(s)) return s
  return s
    .replace(/(?<=github\.com\/kd9taw\/Nexus\/tree\/)\S+/, '<commit>')
    .replace(CALL_RE, '<call>')
    .replace(/\b[A-R]{2}\d{2}(?:[A-Xa-x]{2}(?:\d{2})?)?\b/g, '<grid>')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, '<date>')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, '<time>')
    .replace(/(?<![\w.])\d+(?:[.,]\d+)?(?=\s?(?:Hz|kHz|MHz|GHz|dB|dBm|km|mi|degrees|hertz|wpm|WPM|ms|s|min|W|px)\b|\s?[°%])/g, '<n>')
    .replace(/(?<![\w.])\d+[.,]\d+(?![\w.])/g, '<n>')
    .replace(/\((\d+)\)/g, '(<n>)')
    .replace(/(?<!Alt|Ctrl|Shift|Cmd|Meta|CQ)([+\-−])\d+(?![\w.])/g, '$1<n>')
}
const OWN_NUMBER_LABEL = /^[+\-−]?\d+\s?(?:Hz|kHz|MHz|GHz|dB|dBm|km|mi|degrees|hertz|wpm|WPM|ms|s|min|W|px|°|%)$/
const CALL_RE = new RegExp(`(?<![A-Z0-9])(?:${[...FIXTURE_CALLS].sort((a, b) => b.length - a.length).join('|')})(?![0-9])`, 'g')

// ── the manifest ─────────────────────────────────────────────────────────────────────────────────

export interface Entry {
  section: string
  state: string
  role: string
  name: string
  shortcut: string
  /** How many controls on the surface share every field above (per-row controls). */
  count: number
}
export interface Manifest {
  version: 1
  notes: string[]
  entries: Entry[]
}

/** The fixture an entry's state was read in: the state up to its first ` › `. */
export const fixtureOf = (state: string): string => state.split(' › ')[0]

export const MANIFEST_PATH = resolve(process.cwd(), 'census/manifest.json')

const FIELDS = ['section', 'state', 'role', 'name', 'shortcut'] as const
/** An entry's identity, without its count. A later ledger maps a missing entry by this key. */
export const entryKey = (e: Omit<Entry, 'count'>): string => FIELDS.map((f) => e[f]).join('␟')

export function sortEntries(entries: Entry[]): Entry[] {
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  return [...entries].sort((a, b) => {
    for (const f of FIELDS) {
      const c = cmp(a[f], b[f])
      if (c) return c
    }
    return a.count - b.count
  })
}

export function readManifest(): Manifest {
  return JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as Manifest
}

/** The manifest's text: one entry per line, so a diff names the control that changed. */
export function formatManifest(m: Manifest): string {
  const head = JSON.stringify({ version: m.version, notes: m.notes }, null, 2).replace(/\n}$/, '')
  const lines = sortEntries(m.entries).map((e) => '    ' + JSON.stringify(e))
  return `${head},\n  "entries": [\n${lines.join(',\n')}\n  ]\n}\n`
}
