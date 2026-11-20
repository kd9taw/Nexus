// THE CENSUS MANIFEST'S OWN SHAPE (ui/census/manifest.json): the file is exactly what the generator
// writes for its entries, every entry belongs to a job the census runs, every job has entries, and no
// entry is listed twice. The shards (census.shard*.test.tsx) check the entries against the UI; this
// checks that the file they read is one the generator could have written, so a hand edit or a stale
// plan cannot hide a control from them.
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { readLedger } from './census.ledger'
import { MANIFEST_PATH, SHARDS, allJobs, entryKey, fixtureOf, formatManifest, readManifest } from './census.plan'

describe('ui/census/manifest.json', () => {
  const manifest = readManifest()

  it('is laid out exactly as the generator writes it (sorted, one entry per line)', () => {
    expect(readFileSync(MANIFEST_PATH, 'utf8') === formatManifest(manifest), 'regenerate it with `npm run census`').toBe(true)
  })

  it('lists no entry twice', () => {
    const keys = manifest.entries.map(entryKey)
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([])
  })

  it('is checked by exactly one shard file per shard, so no job goes unrun', () => {
    const files = readdirSync(resolve(process.cwd(), 'src/census')).filter((f) => /^census\.shard\d+\.test\.tsx$/.test(f))
    expect(files.sort()).toEqual(Array.from({ length: SHARDS }, (_, i) => `census.shard${i}.test.tsx`).sort())
  })

  it('holds entries for every job the census runs, and for no other', () => {
    const jobs = new Set(allJobs().map((j) => `${j.section}|${j.fixture}`))
    const seen = new Set(manifest.entries.map((e) => `${e.section}|${fixtureOf(e.state)}`))
    expect([...seen].filter((j) => !jobs.has(j)), 'entries for a job the census no longer runs').toEqual([])
    expect([...jobs].filter((j) => !seen.has(j)), 'jobs with no entries — regenerate with `npm run census`').toEqual([])
  })

  it('keeps every job the last commit\'s manifest has: a job leaves only by an agreed rebase, never with the plan', () => {
    // Checked against the committed manifest, not this one: a section dropped from the feature registry
    // (or a fixture's plan cut) and a manifest regenerated without it agree with each other, and every
    // control of that job would leave unseen. A rebase that drops a job on purpose passes once committed.
    const committed = JSON.parse(execFileSync('git', ['show', 'HEAD:./census/manifest.json'], { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 64 << 20 })) as typeof manifest
    const jobOf = (e: { section: string; state: string }) => `${e.section}|${fixtureOf(e.state)}`
    const now = new Set(manifest.entries.map(jobOf))
    expect([...new Set(committed.entries.map(jobOf))].filter((j) => !now.has(j)), 'jobs the committed manifest has and this one lost').toEqual([])
  })

  it('has a valid ledger: known kinds, a recorded yes on every removal, no stale or duplicate row', () => {
    expect(() => readLedger(manifest.entries)).not.toThrow()
  })
})
