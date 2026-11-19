// Regenerates ui/census/manifest.json, the control census contract (src/census/census.testkit.tsx
// says what it holds and guarantees). Run from ui/: `npm run census`.
//
// It runs the census shards in generate mode (NEXUS_CENSUS_OUT names a fresh directory), then merges,
// sorts and writes the manifest. Each shard first holds the UI to the current manifest and the ledger
// (ui/census/ledger.json) and writes only if the UI meets them: a regeneration adds new controls and
// raised counts and keeps every entry a ledger row maps, but never drops a control the operator lost.
// `NEXUS_CENSUS_REBASE=1 npm run census` writes exactly what the UI shows instead, for a change in how
// the census reads the UI (src/census/census.ledger.ts says when). The
// same tree always writes the same bytes, in the layout census.testkit.tsx's formatManifest gives
// (the census.manifest test fails if the two ever disagree).
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = mkdtempSync(join(tmpdir(), 'nexus-census-'))
try {
  // Extra arguments go to vitest (`npm run census -- --maxWorkers=4`).
  const run = spawnSync('npx', ['vitest', 'run', 'src/census/census.shard', ...process.argv.slice(2)], {
    cwd: UI,
    stdio: 'inherit',
    env: { ...process.env, NEXUS_CENSUS_OUT: out },
  })
  if (run.status !== 0) {
    console.error('census: a shard failed (a crash, or a control lost from the manifest with no ledger row); the manifest is unchanged')
    process.exit(run.status ?? 1)
  }
  const parts = readdirSync(out).filter((f) => /^shard-\d+\.json$/.test(f))
  const entries = parts.flatMap((f) => JSON.parse(readFileSync(join(out, f), 'utf8')))
  const FIELDS = ['section', 'state', 'role', 'name', 'shortcut']
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  entries.sort((a, b) => FIELDS.reduce((c, f) => c || cmp(a[f], b[f]), 0) || a.count - b.count)
  // The notes are prose kept in the manifest itself; a regeneration keeps them as they are.
  const path = join(UI, 'census', 'manifest.json')
  const notes = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).notes : []
  const head = JSON.stringify({ version: 1, notes }, null, 2).replace(/\n}$/, '')
  const body = entries.map((e) => '    ' + JSON.stringify(e)).join(',\n')
  writeFileSync(path, `${head},\n  "entries": [\n${body}\n  ]\n}\n`)
  console.log(`census: wrote ${entries.length} entries from ${parts.length} shards to census/manifest.json`)
} finally {
  rmSync(out, { recursive: true, force: true })
}
