// Tests for scripts/gen-cty.mjs, the weekly fetch of AD1C's country file.
//
// The script asks country-files.com under Nexus's own name. It once borrowed a browser's, and on
// 2026-12-29 the site answered that with an HTML page. A fake curl stands in for the network: it
// records what it was asked for and hands back a file of the test's choosing.
//
// Run: node --test scripts/gen-cty.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { scratchDir } from './scratch-dir.mjs'

const SCRIPT = fileURLToPath(new URL('./gen-cty.mjs', import.meta.url))
const SEED = readFileSync(new URL('../crates/propagation/data/cty.dat', import.meta.url))

// One argument per line into `calls`; the answer is copied to the path after -o.
const FAKE_CURL = `#!/usr/bin/env bash
printf '%s\\n' "$@" >> "$FAKE_DIR/calls"
while [ $# -gt 0 ]; do [ "$1" = -o ] && cp "$FAKE_DIR/answer" "$2"; shift; done
`

/** Run `--download` with a curl that answers `answer`; returns the run, curl's arguments and the output folder. */
function download(answer) {
  const dir = scratchDir('gen-cty-')
  const out = join(dir, 'out')
  mkdirSync(out)
  writeFileSync(join(dir, 'curl'), FAKE_CURL, { mode: 0o755 })
  writeFileSync(join(dir, 'answer'), answer)
  const r = spawnSync(process.execPath, [SCRIPT, '--download', out], {
    encoding: 'utf8',
    // TMPDIR: the script's own download folder goes away with this one.
    env: { ...process.env, PATH: dir + delimiter + process.env.PATH, FAKE_DIR: dir, TMPDIR: dir },
  })
  assert.ok(existsSync(join(dir, 'calls')), `the fake curl was asked: ${r.stderr}`)
  return { r, out, args: readFileSync(join(dir, 'calls'), 'utf8').trimEnd().split('\n') }
}

test('the request names Nexus, and never a browser or a person', () => {
  const { r, args } = download(SEED)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(args.filter((a) => a === '-A').length, 1)
  assert.equal(args[args.indexOf('-A') + 1], 'Nexus (+https://github.com/kd9taw/Nexus)')
  // The whole request, so a second header cannot bring the borrowed name back.
  assert.doesNotMatch(args.join('\n'), /mozilla|applewebkit|khtml|gecko|chrome|chromium|safari|firefox|edg|opera/i)
  assert.doesNotMatch(args.join('\n'), /@/, 'no e-mail address')
})

test('the file is written byte for byte, with its manifest', () => {
  const { r, out } = download(SEED)
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(readFileSync(join(out, 'cty.dat')), SEED)
  assert.equal(JSON.parse(readFileSync(join(out, 'cty.json'), 'utf8')).bytes, SEED.length)
})

test('an HTML page or a short file is refused, and nothing is written', () => {
  for (const [answer, why] of [
    ['<!DOCTYPE html><html><body>One moment</body></html>', /got HTML, not cty\.dat/],
    [SEED.subarray(0, 20_000), /refusing a short file/],
    ['', /refusing a short file/],
  ]) {
    const { r, out } = download(answer)
    assert.equal(r.status, 1)
    assert.match(r.stderr, why)
    assert.deepEqual(readdirSync(out), [])
  }
})
