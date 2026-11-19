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
import { FIXTURE_IDS, type FixtureId } from './census.fixtures'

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
/** The census runs in shards (one test file each) so vitest spreads it across workers. */
export const SHARDS = 10
export function shardJobs(shard: number): Job[] {
  return allJobs().filter((_, i) => i % SHARDS === shard)
}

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
