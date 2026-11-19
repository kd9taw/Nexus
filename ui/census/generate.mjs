// Regenerates ui/census/manifest.json, the control census contract (src/census/census.testkit.tsx
// says what it holds and guarantees). Run from ui/: `npm run census`.
//
// It runs the census shards in generate mode (NEXUS_CENSUS_OUT names a fresh directory; each shard
// writes its entries there instead of comparing), then merges, sorts and writes the manifest. The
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
    console.error('census: the shards did not all finish; the manifest is unchanged')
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
