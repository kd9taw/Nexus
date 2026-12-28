// Tests for scripts/osn-parity, against a stand-in OSN repository built here with git: no
// network. Each verdict is shown both ways: a change to a contract file is reported and exits 1,
// and a change elsewhere, or none, exits 0. A pin or target that cannot be read exits 2, never 0.
//
// Run: node --test scripts/osn-parity.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scratchDir } from './scratch-dir.mjs'

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), 'osn-parity')

function git(dir, ...args) {
  return execFileSync(
    'git',
    ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim()
}

/** Writes `files` into `dir` and commits them; the new commit's hash. */
function commit(dir, files, message) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  git(dir, 'add', '-A')
  git(dir, 'commit', '--quiet', '-m', message)
  return git(dir, 'rev-parse', 'HEAD')
}

/** A stand-in OSN repository with every contract file, and a Nexus checkout pinned to it. */
function setup() {
  const base = scratchDir('osn-parity-test-')
  const osn = join(base, 'osn')
  mkdirSync(osn)
  git(osn, 'init', '--quiet', '-b', 'main')
  const first = commit(
    osn,
    {
      'README.md': 'readme\n',
      'src/index.ts': 'routes\n',
      'src/intake.ts': 'checks\n',
      'src/outcomes.ts': 'store\n',
      'companion/src-tauri/src/core.rs': 'core\n',
      'companion/src-tauri/src/score.rs': 'score\n',
      'companion/src-tauri/src/outbox.rs': 'outbox\n',
      'companion/src-tauri/src/settings.rs': 'settings\n',
      'companion/src-tauri/src/http.rs': 'http\n',
      'companion/src-tauri/src/listener.rs': 'not contract\n',
      'companion/ui/index.html': 'consent\n',
      'crates/osn-outcome/src/lib.rs': 'rules\n',
      'src/bands-now.ts': 'bands\n',
      'src/reach.ts': 'reach\n',
      'src/dxcc-next.ts': 'entities\n',
      'src/cards.ts': 'cards\n',
    },
    'first',
  )
  const nexus = join(base, 'nexus')
  pin(nexus, first, first)
  return { osn, nexus, first }
}

/** Points the Nexus checkout's pins at `fixture`, `crate`, `figures` and `card` (as `fixture` by default). */
function pin(nexus, fixture, crate, figures = fixture, card = fixture) {
  mkdirSync(join(nexus, 'crates/tempo-app/tests/fixtures/osn'), { recursive: true })
  writeFileSync(join(nexus, 'crates/tempo-app/tests/fixtures/osn/contract.json'), JSON.stringify({ osnCommit: fixture }))
  writeFileSync(
    join(nexus, 'crates/tempo-app/tests/fixtures/osn/figures.json'),
    JSON.stringify({ osnCommit: figures, apiChangesRev: 48 }),
  )
  writeFileSync(join(nexus, 'crates/tempo-app/tests/fixtures/osn/card.json'), JSON.stringify({ osnCommit: card }))
  writeFileSync(
    join(nexus, 'crates/tempo-app/Cargo.toml'),
    `[dependencies]\nserde = "1"\nosn-outcome = { git = "https://example.invalid/osn", rev = "${crate}" }\n`,
  )
}

function run(t, ...args) {
  const r = spawnSync(SCRIPT, ['--repo', t.osn, '--root', t.nexus, ...args], { encoding: 'utf8' })
  return { status: r.status, out: r.stdout + r.stderr }
}

test('no change since the pins exits 0', () => {
  const t = setup()
  const r = run(t)
  assert.equal(r.status, 0, r.out)
  assert.match(r.out, /No contract drift/)
})

test('known differences are printed on every run and are not drift', () => {
  const t = setup()
  writeFileSync(
    join(t.nexus, 'crates/tempo-app/tests/fixtures/osn/contract.json'),
    JSON.stringify({
      osnCommit: t.first,
      knownDifferences: [{ what: 'the cap on records', companion: 'stops at 100', nexus: 'no cap', why: 'intended' }],
    }),
  )
  let r = run(t)
  assert.equal(r.status, 0, r.out)
  assert.match(r.out, /Known, intended differences[\s\S]*the cap on records: companion stops at 100; Nexus no cap/)
  // Still drift when a contract file changes.
  commit(t.osn, { 'companion/src-tauri/src/outbox.rs': 'no cap any more\n' }, 'drop the cap')
  r = run(t)
  assert.equal(r.status, 1, r.out)
  assert.match(r.out, /the cap on records/)
})

test('a change outside the contract exits 0', () => {
  const t = setup()
  commit(t.osn, { 'README.md': 'more\n', 'companion/src-tauri/src/listener.rs': 'changed\n' }, 'docs')
  const r = run(t)
  assert.equal(r.status, 0, r.out)
})

test('a change to the server checks is drift, named with its file and commit', () => {
  const t = setup()
  commit(t.osn, { 'src/intake.ts': 'checks, tighter\n' }, 'Tighten the station checks')
  const r = run(t)
  assert.equal(r.status, 1, r.out)
  assert.match(r.out, /DRIFT {2}server routes and checks/)
  assert.match(r.out, /src\/intake\.ts/)
  assert.match(r.out, /Tighten the station checks/)
  assert.match(r.out, /ok {5}consent text/)
  assert.match(r.out, /Contract drift in 1 of 6 parts/)
  // --diff prints the change itself.
  assert.match(run(t, '--diff').out, /\+checks, tighter/)
})

test('every part of the contract is watched', () => {
  for (const [path, part] of [
    ['src/index.ts', 'server routes and checks'],
    ['src/outcomes.ts', 'server routes and checks'],
    ['companion/src-tauri/src/core.rs', "reference client's requests and pacing"],
    ['companion/src-tauri/src/http.rs', "reference client's requests and pacing"],
    ['companion/ui/index.html', 'consent text'],
    ['crates/osn-outcome/src/lib.rs', 'shared rules crate'],
    ['crates/osn-outcome/Cargo.toml', 'shared rules crate'],
    ['src/bands-now.ts', 'band-figure routes'],
    ['src/reach.ts', 'band-figure routes'],
    ['src/dxcc-next.ts', 'band-figure routes'],
    ['schema/v0/reach-reply.schema.json', 'band-figure routes'],
    ['src/cards.ts', 'report-card route'],
    ['src/card-shape.ts', 'report-card route'],
    ['schema/v0/card-reply.schema.json', 'report-card route'],
    ['examples/v0/card-reply.json', 'report-card route'],
    ['examples/v0/card-band-reply.json', 'report-card route'],
  ]) {
    const t = setup()
    commit(t.osn, { [path]: 'changed\n' }, `change ${path}`)
    const r = run(t)
    assert.equal(r.status, 1, `${path}\n${r.out}`)
    assert.ok(r.out.includes(`DRIFT  ${part}`), `${path}\n${r.out}`)
  }
})

test('the crate is compared from its own pin, the rest from the fixture', () => {
  const t = setup()
  commit(t.osn, { 'crates/osn-outcome/src/lib.rs': 'rules 2\n' }, 'rules 2')
  const second = commit(t.osn, { 'src/intake.ts': 'checks 2\n' }, 'checks 2')
  // The fixture has followed both commits; the crate pin has not.
  pin(t.nexus, second, t.first)
  const r = run(t)
  assert.equal(r.status, 1, r.out)
  assert.match(r.out, /DRIFT {2}shared rules crate/)
  assert.match(r.out, /ok {5}server routes and checks/)
  // Followed: no drift.
  pin(t.nexus, second, second)
  assert.equal(run(t).status, 0)
})

test('the band figures are compared from their own pin, and the rev they follow is named', () => {
  const t = setup()
  const second = commit(t.osn, { 'src/reach.ts': 'reach 2\n' }, 'reach 2')
  pin(t.nexus, second, t.first, t.first)
  let r = run(t)
  assert.equal(r.status, 1, r.out)
  assert.match(r.out, /DRIFT {2}band-figure routes/)
  assert.match(r.out, /ok {5}server routes and checks/)
  assert.match(r.out, /api-changes\.json rev 48/)
  // Followed: no drift.
  pin(t.nexus, t.first, t.first, second)
  r = run(t)
  assert.equal(r.status, 0, r.out)
  // With no commit of its own it is not read as "no drift".
  writeFileSync(join(t.nexus, 'crates/tempo-app/tests/fixtures/osn/figures.json'), '{}')
  assert.equal(run(t).status, 2)
})

test('the report card is compared from its own pin', () => {
  const t = setup()
  const second = commit(t.osn, { 'src/cards.ts': 'cards 2\n' }, 'cards 2')
  pin(t.nexus, second, second, second, t.first)
  let r = run(t)
  assert.equal(r.status, 1, r.out)
  assert.match(r.out, /DRIFT {2}report-card route/)
  assert.match(r.out, /Contract drift in 1 of 6 parts/)
  // Followed: no drift.
  pin(t.nexus, second, second)
  assert.equal(run(t).status, 0)
  // With no commit of its own it is not read as "no drift".
  writeFileSync(join(t.nexus, 'crates/tempo-app/tests/fixtures/osn/card.json'), '{}')
  assert.equal(run(t).status, 2)
})

test('--to compares to an older commit, --from overrides the pins', () => {
  const t = setup()
  commit(t.osn, { 'src/index.ts': 'routes 2\n' }, 'routes 2')
  assert.equal(run(t, '--to', t.first).status, 0)
  const head = git(t.osn, 'rev-parse', 'HEAD')
  pin(t.nexus, head, head)
  assert.equal(run(t).status, 0)
  assert.equal(run(t, '--from', t.first).status, 1)
})

test('a pin or target that cannot be read exits 2, never 0', () => {
  const t = setup()
  pin(t.nexus, 'f'.repeat(40), t.first)
  let r = run(t)
  assert.equal(r.status, 2, r.out)
  assert.match(r.out, /not a commit in the OSN repository/)

  const u = setup()
  assert.equal(run(u, '--to', 'no-such-ref').status, 2)
  // A target older than the pin is not "no drift".
  const later = commit(u.osn, { 'src/index.ts': 'x\n' }, 'x')
  pin(u.nexus, later, later)
  r = run(u, '--to', u.first)
  assert.equal(r.status, 2, r.out)
  assert.match(r.out, /not an ancestor/)
  // A repository that is not there.
  r = spawnSync(SCRIPT, ['--repo', join(u.nexus, 'nowhere'), '--root', u.nexus], { encoding: 'utf8' })
  assert.equal(r.status, 2, r.stdout + r.stderr)
  // A fixture with no commit.
  writeFileSync(join(u.nexus, 'crates/tempo-app/tests/fixtures/osn/contract.json'), '{}')
  assert.equal(run(u).status, 2)
  assert.equal(run(u, '--bogus').status, 2)
})
