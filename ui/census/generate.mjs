// Regenerates ui/census/manifest.json, the control census contract (src/census/census.testkit.tsx
// says what it holds and guarantees). Run from ui/: `npm run census`.
//
// It runs the census shards in generate mode (NEXUS_CENSUS_OUT names a fresh directory), then merges,
// sorts and writes the manifest. Each shard first holds the UI to the current manifest and the ledger
// (ui/census/ledger.json) and writes only if the UI meets them: a regeneration adds new controls and
// raised counts and keeps every entry a ledger row maps, but never drops a control the operator lost.
// The manifest is written whole or not at all: a vitest filter (--shard, -t, a file) is refused before
// anything runs, and the write is refused unless every shard file wrote its part in this run. A job the
// current manifest holds that no shard ran (a section gone from the feature registry, a fixture's plan
// cut) loses every control it had: its entries count as lost, refused outside a rebase.
// `NEXUS_CENSUS_REBASE=drops:<n> npm run census` regenerates from scratch for a change in how the census
// reads the UI (src/census/census.ledger.ts says when): the entries it drops or lowers are printed by
// the shards, and the write is refused unless <n> is exactly their number. The
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
let out = null
const refuse = (why) => {
  if (out) rmSync(out, { recursive: true, force: true })
  console.error(`census: ${why}; the manifest is unchanged`)
  process.exit(2)
}
// Only worker counts go to vitest (`npm run census -- --maxWorkers=4`): anything else could run part of
// the shards, and a manifest written from part of them loses every control of the rest.
const args = process.argv.slice(2)
const filters = args.filter((a) => !/^--(max|min)Workers=\d+%?$/.test(a))
if (filters.length) refuse(`refusing vitest argument(s) ${filters.join(' ')}: only --maxWorkers=<n> and --minWorkers=<n> are passed on (a filter such as --shard, -t or a file name would write part of the manifest)`)
const rebaseFlag = process.env.NEXUS_CENSUS_REBASE
const rebase = rebaseFlag === undefined ? null : /^drops:(\d+)$/.exec(rebaseFlag)
if (rebaseFlag !== undefined && !rebase)
  refuse(`NEXUS_CENSUS_REBASE=${rebaseFlag} is not drops:<n>; a rebase names exactly how many manifest entries it drops or lowers (run it with drops:0 to have the shards list them)`)
const shardFiles = readdirSync(join(UI, 'src', 'census')).filter((f) => /^census\.shard\d+\.test\.tsx$/.test(f))
out = mkdtempSync(join(tmpdir(), 'nexus-census-'))
try {
  const run = spawnSync('npx', ['vitest', 'run', 'src/census/census.shard', ...args], {
    cwd: UI,
    stdio: 'inherit',
    env: { ...process.env, NEXUS_CENSUS_OUT: out },
  })
  if (run.status !== 0) {
    console.error('census: a shard failed (a crash, or a control lost from the manifest with no ledger row); the manifest is unchanged')
    process.exit(run.status ?? 1)
  }
  const parts = readdirSync(out).filter((f) => /^shard-\d+\.json$/.test(f))
  const unwritten = shardFiles.map((f) => f.replace(/^census\.shard(\d+)\.test\.tsx$/, 'shard-$1.json')).filter((f) => !parts.includes(f))
  if (unwritten.length || parts.length !== shardFiles.length)
    refuse(`only ${parts.length} of the ${shardFiles.length} census shards wrote their part (missing: ${unwritten.join(', ') || 'none'})`)
  const written = parts.map((f) => JSON.parse(readFileSync(join(out, f), 'utf8')))
  // The current manifest's entries whose job no shard ran this time: every control of that job is lost.
  const path = join(UI, 'census', 'manifest.json')
  const ran = new Set(written.flatMap((w) => w.jobs))
  const before = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).entries : []
  const jobOf = (e) => `${e.section}|${e.state.split(' › ')[0]}`
  const gone = before.filter((e) => !ran.has(jobOf(e)))
  if (gone.length) {
    const jobs = [...new Set(gone.map(jobOf))]
    console.error(`census: ${gone.length} manifest entr${gone.length === 1 ? 'y belongs' : 'ies belong'} to job(s) no census shard runs any more (${jobs.join(', ')}); every control of those jobs is lost:`)
    for (const e of gone) console.error(`  ${e.section} · ${e.state} · ${e.role} "${e.name}"${e.shortcut ? ` [${e.shortcut}]` : ''} ×${e.count}`)
    if (!rebase) refuse('a job left the census; put its section or fixture plan back, or drop it only by an agreed rebase that counts these entries')
  }
  const lost = written.reduce((n, w) => n + w.lost, 0) + gone.length
  if (rebase && lost !== Number(rebase[1]))
    refuse(`this rebase drops or lowers ${lost} manifest entr${lost === 1 ? 'y' : 'ies'} (each listed above), not ${rebase[1]}; once each is agreed, run it again with NEXUS_CENSUS_REBASE=drops:${lost}`)
  if (!rebase && lost) refuse(`the shards report ${lost} lost entries outside a rebase`)
  const entries = written.flatMap((w) => w.entries)
  const FIELDS = ['section', 'state', 'role', 'name', 'shortcut']
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  entries.sort((a, b) => FIELDS.reduce((c, f) => c || cmp(a[f], b[f]), 0) || a.count - b.count)
  // The notes are prose kept in the manifest itself; a regeneration keeps them as they are, except the
  // walk's gaps, which it rewrites: each route the walk could not replay and each control it could not
  // find again, one note each, so a regeneration that walks less than the last leaves a trace in the diff.
  const GAP = 'Walk gap (rewritten by each regeneration): '
  const kept = (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).notes : []).filter((n) => !n.startsWith(GAP))
  const gaps = [...new Set(written.flatMap((w) => w.gaps ?? []))].sort()
  const notes = [...kept, ...gaps.map((g) => GAP + g)]
  const head = JSON.stringify({ version: 1, notes }, null, 2).replace(/\n}$/, '')
  const body = entries.map((e) => '    ' + JSON.stringify(e)).join(',\n')
  writeFileSync(path, `${head},\n  "entries": [\n${body}\n  ]\n}\n`)
  console.log(`census: wrote ${entries.length} entries and ${gaps.length} walk gap(s) from ${parts.length} shards to census/manifest.json`)
} finally {
  rmSync(out, { recursive: true, force: true })
}
