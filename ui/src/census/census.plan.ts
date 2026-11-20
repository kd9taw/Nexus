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

// ── names without data ───────────────────────────────────────────────────────────────────────────

/**
 * A control's name, or a state's label, with the fixture's data taken out, so that a manifest key names
 * the control and not the sample it was drawn beside: a callsign of the fixtures reads `<call>`, a grid
 * `<grid>`, a clock time `<time>`, a date `<date>`, a decimal or a number with a unit (a frequency, a
 * level, a distance, a bearing) `<n>`, a count in brackets `(<n>)` and a signed number (a report, an
 * SNR) `-<n>`. Other digits stay: they are part of the control's own words (FT8, Tx1, F6, 20m, Alt+1,
 * CQ+73). Two controls that differ only by their data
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
