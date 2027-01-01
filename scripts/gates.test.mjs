// Tests for scripts/gates.
//
// The property under test is the ONE the tool rests on: the gate list is DERIVED
// from .github/workflows/ci.yml, not remembered. A step added to the workflow has
// to appear with no edit to the script — because the moment it doesn't, `gates`
// is just another stale transcription, which is the defect it was written to
// kill.
//
// Every "it appeared" assertion here is paired with a control that MUST fail if
// the check is broken: the planted step is asserted ABSENT from the unmodified
// workflow first. A green run of an assertion that cannot go red proves nothing.
//
// Run: node --test scripts/gates.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { scratchDir } from './scratch-dir.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GATES = path.join(ROOT, 'scripts', 'gates');
const CI = path.join(ROOT, '.github', 'workflows', 'ci.yml');

const tmp = scratchDir('gates-test-');
const scratch = (name, text) => {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, text);
  return p;
};

// Every run writes its logs and summary.txt; the scratch runs here keep theirs
// out of the tree's target/gates, and each test reads its own back from `logs`.
const logs = path.join(tmp, 'logs');
// NODE_TEST_CONTEXT is how this file's own runner marks its children; a
// `node --test` planted in a gate below must not inherit it, or it reports to a
// parent it does not have and exits 0 with its failures unspoken.
const env = { ...process.env, GATES_LOG_DIR: logs };
delete env.NODE_TEST_CONTEXT;
function gates(args) {
  const r = spawnSync(GATES, args, { encoding: 'utf8', cwd: ROOT, env });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: `${r.stdout}${r.stderr}` };
}

// The summary.txt a run just wrote — named in its own output, so this reads the
// file the run claims to have left, not a guess at its path.
function summaryOf(out) {
  const m = out.match(/^summary: (\/\S+)$/m);
  assert.ok(m, `the run did not say where its summary is:\n${out}`);
  assert.ok(fs.existsSync(m[1]), `the summary the run named does not exist: ${m[1]}`);
  return fs.readFileSync(m[1], 'utf8');
}

// The summary line, not the per-job banners — they use the same words. Takes the whole run (gates()), so a run that
// printed no summary line fails with its exit code and what it printed. Seen intermittently with exit 0 until the
// script was made to wait for its output to be read before exiting (the slow-reader tests at the end of this file).
const gateCount = (r) => {
  const m = r.out.match(/(\d+) gate\(s\); \d+ cannot run here/);
  assert.ok(m, `no gate summary line in the run (exit ${r.code})\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}`);
  return Number(m[1]);
};

// CONTROL for gateCount's own failure: a run that printed no summary line must fail with the run's exit code and
// what it printed, so an intermittent miss can be read from the failure alone.
test('gateCount: a run with no summary line fails naming its exit code and output', () => {
  assert.throws(
    () => gateCount({ code: 0, stdout: 'stdout-marker\n', stderr: 'stderr-marker\n', out: 'stdout-marker\nstderr-marker\n' }),
    (e) => /exit 0/.test(e.message) && /stdout-marker/.test(e.message) && /stderr-marker/.test(e.message)
  );
});

const MINIMAL = `name: scratch
on: [push]
jobs:
  alpha:
    name: Alpha
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v7
      - name: alpha gate
        run: echo alpha-ran
`;

// ---------------------------------------------------------------------------
// The derivation property, with its control.
// ---------------------------------------------------------------------------

// The compiled-browser sweep is sharded across a matrix, and the shard COUNT is stated
// twice in ci.yml: once as the matrix length, once as the NEXUS_BROWSER_SHARDS the job
// passes to the suite. It has to be stated twice — `strategy.job-total` would derive it,
// but this script cannot expand a runtime context, so using it marked the step BLOCKED and
// the sweep stopped running here at all.
//
// Two statements of one number is a desync waiting to happen, and the failure is silent in
// the worst direction: say the matrix grows to four shards while the env still says three,
// and every scenario with index % 4 == 3 runs in NO job while all four go green. So the
// two are pinned against each other here rather than trusted to stay in step.
test('the browser shard matrix and the shard count it passes agree', () => {
  const yaml = fs.readFileSync(CI, 'utf8');
  const job = yaml.slice(yaml.indexOf('\n  remote-browser:'));
  const matrix = job.match(/shard:\s*\[([^\]]*)\]/);
  assert.ok(matrix, 'remote-browser must declare a `shard:` matrix');
  const shards = matrix[1].split(',').map(v => Number(v.trim()));
  const declared = job.match(/NEXUS_BROWSER_SHARDS:\s*"?(\d+)"?/);
  assert.ok(declared, 'remote-browser must pass NEXUS_BROWSER_SHARDS');
  assert.equal(
    shards.length,
    Number(declared[1]),
    `the matrix declares ${shards.length} shard(s) but passes NEXUS_BROWSER_SHARDS=${declared[1]} — ` +
      'scenarios would run in no job at all, with every shard green',
  );
  assert.deepEqual(
    shards,
    shards.map((_, index) => index),
    'shards must be 0..n-1 with no gaps: the suite partitions by `index % SHARDS === SHARD`',
  );
});

// The desktop probes are dealt over a matrix the same way (scripts/browser-probe --desktop-shard
// <n> <of> runs list n of its DESKTOP_SHARDS, and refuses an <of> other than their number or 1),
// with the same two statements of one count (three, with the table's length) and the same
// silent failure if they drift: a matrix of three passing <of> 2 runs shard 0 twice and a matrix
// of two passing <of> 3 runs a third of the probes in no job.
test('the desktop probe shard matrix and the shard count it passes agree', () => {
  const yaml = fs.readFileSync(CI, 'utf8');
  const start = yaml.indexOf('\n  desktop-probes:');
  assert.ok(start >= 0, 'ci.yml must have the desktop-probes job');
  const rest = yaml.slice(start + 1);
  const next = rest.search(/\n  [A-Za-z0-9_-]+:\n/);
  const job = next < 0 ? rest : rest.slice(0, next);
  const matrix = job.match(/shard:\s*\[([^\]]*)\]/);
  assert.ok(matrix, 'desktop-probes must declare a `shard:` matrix');
  const shards = matrix[1].split(',').map(v => Number(v.trim()));
  const runs = [...job.matchAll(/--desktop-shard\s+\$\{\{\s*matrix\.shard\s*\}\}\s+(\d+)/g)];
  assert.equal(runs.length, 1, 'desktop-probes must run `scripts/browser-probe --desktop-shard ${{ matrix.shard }} <of>` once');
  assert.equal(
    shards.length,
    Number(runs[0][1]),
    `the matrix declares ${shards.length} shard(s) but passes --desktop-shard <of> ${runs[0][1]} — ` +
      'probes would run in no job, or twice',
  );
  assert.deepEqual(shards, shards.map((_, index) => index), 'shards must be 0..n-1 with no gaps');
  assert.equal(
    desktopDeal(fs.readFileSync(PROBE, 'utf8')).shards.length,
    shards.length,
    'scripts/browser-probe DESKTOP_SHARDS must hold one list of scenario names per matrix shard',
  );
});

// The desktop probes are dealt BY NAME: scripts/browser-probe's DESKTOP_SHARDS is one list of scenario names per
// shard, and DESKTOP_ALL is every scenario --desktop admits. A scenario in no list runs in no CI job with every shard
// green; one in two lists runs twice; a name in a list that DESKTOP_ALL does not admit is refused by --desktop and
// turns its shard red. So the lists must hold every admitted scenario exactly once, and nothing else.
const PROBE = path.join(ROOT, 'scripts', 'browser-probe');
function desktopDeal(text) {
  const all = text.match(/^DESKTOP_ALL=\(([^)]*)\)/m);
  const table = text.match(/^DESKTOP_SHARDS=\(([^)]*)\)/m);
  assert.ok(all, 'scripts/browser-probe must declare DESKTOP_ALL=( ... )');
  assert.ok(table, 'scripts/browser-probe must declare DESKTOP_SHARDS=( ... )');
  const body = table[1].split('\n').map(l => l.replace(/#.*/, '')).join('\n');
  return {
    all: all[1].split(/\s+/).filter(Boolean),
    shards: [...body.matchAll(/"([^"]*)"/g)].map(m => m[1].split(/\s+/).filter(Boolean)),
  };
}
function dealProblems({ all, shards }) {
  const seen = new Map();
  shards.forEach((names, i) => names.forEach(n => seen.set(n, [...(seen.get(n) ?? []), i])));
  return [
    ...all.filter(n => !seen.has(n)).map(n => `${n} is in no shard`),
    ...[...seen].filter(([, at]) => at.length > 1).map(([n, at]) => `${n} is in shards ${at.join(' and ')}`),
    ...[...seen.keys()].filter(n => !all.includes(n)).map(n => `${n} is dealt but not in DESKTOP_ALL`),
    ...shards.flatMap((names, i) => (names.length ? [] : [`shard ${i} is empty`])),
  ];
}
test('the desktop shard table deals every scenario exactly once', () => {
  const text = fs.readFileSync(PROBE, 'utf8');
  const deal = desktopDeal(text);
  assert.deepEqual(dealProblems(deal), []);
  // The controls, each on a copy of the real table: the check must name an omission, a duplicate and a stranger.
  const [first, second] = [deal.shards[0][0], deal.shards[1][0]];
  const omit = { all: deal.all, shards: deal.shards.map(s => s.filter(n => n !== first)) };
  assert.ok(dealProblems(omit).includes(`${first} is in no shard`), `an omitted ${first} must be named: ${dealProblems(omit)}`);
  const twice = { all: deal.all, shards: deal.shards.map((s, i) => (i === 1 ? [...s, first] : s)) };
  assert.ok(dealProblems(twice).includes(`${first} is in shards 0 and 1`), `a duplicated ${first} must be named: ${dealProblems(twice)}`);
  const stranger = { all: deal.all.filter(n => n !== second), shards: deal.shards };
  assert.ok(dealProblems(stranger).includes(`${second} is dealt but not in DESKTOP_ALL`), dealProblems(stranger).join('; '));
});

// CI runs the stop-visibility probe as two halves by view: scripts/browser-probe hands stopvisible1 and stopvisible2
// each a STOPVIS_VIEWS list typed by hand, and the probe runs whatever of its VIEWS those name, refusing none. So a view
// added to VIEWS, or one renamed there, would run in neither half with both still PASS. The two lists are one fact
// stated twice: together they must be VIEWS, each view in exactly one half. VIEWS is imported, not parsed out of the
// probe's text, so no way of writing an entry can hide it from this test; the probe itself starts a browser as it
// loads, so the list lives in a module of its own, and the probe must take it from there.
const STOPVIS = path.join(ROOT, 'ui', 'probe', 'stopvisible-probe.mjs');
const STOPVIS_VIEWS = path.join(ROOT, 'ui', 'probe', 'stopvisible-views.mjs');
async function stopvisSplit(probeText, stopvisText) {
  const halves = [...probeText.matchAll(/^\s*\[ "\$DESKTOP" = (stopvisible\d+) \] && STOPVIS_VIEWS='([^']*)'/gm)]
    .map(m => ({ name: m[1], views: m[2].split(',').map(s => s.trim()) }));
  assert.match(stopvisText, /^import \{ VIEWS \} from '\.\/stopvisible-views\.mjs'$/m,
    'ui/probe/stopvisible-probe.mjs must take its VIEWS from ./stopvisible-views.mjs');
  assert.doesNotMatch(stopvisText, /\b(?:const|let|var)\s+VIEWS\b/,
    'ui/probe/stopvisible-probe.mjs must not declare a VIEWS of its own beside the imported one');
  const { VIEWS } = await import(pathToFileURL(STOPVIS_VIEWS).href);
  return { halves, views: VIEWS.map(v => v[0]) };
}
function splitProblems({ halves, views }) {
  const seen = new Map();
  halves.forEach(h => h.views.forEach(v => seen.set(v, [...(seen.get(v) ?? []), h.name])));
  return [
    ...(halves.length === 2 ? [] : [`${halves.length} stopvisible halves, not 2`]),
    ...views.filter(v => !seen.has(v)).map(v => `view ${v} is in no stopvisible half`),
    ...[...seen].filter(([, at]) => at.length > 1).map(([v, at]) => `view ${v} is in ${at.join(' and ')}`),
    ...[...seen.keys()].filter(v => !views.includes(v)).map(v => `view ${v} is not in the probe's VIEWS`),
  ];
}
test('the two stop-visibility halves run every view of the probe exactly once', async () => {
  const split = await stopvisSplit(fs.readFileSync(PROBE, 'utf8'), fs.readFileSync(STOPVIS, 'utf8'));
  assert.ok(split.views.length > 1, `the probe's VIEWS parsed to ${split.views.length} label(s)`);
  assert.deepEqual(splitProblems(split), []);
  // The controls, each on a copy of the real lists: a view dropped from a half, a view the probe does not have
  // (a rename), and a view in both halves must each be named.
  const [h1, h2] = split.halves;
  const dropped = h2.views[h2.views.length - 1];
  const omit = { views: split.views, halves: [h1, { ...h2, views: h2.views.slice(0, -1) }] };
  assert.ok(splitProblems(omit).includes(`view ${dropped} is in no stopvisible half`), `a dropped ${dropped} must be named: ${splitProblems(omit)}`);
  const bogus = { views: split.views, halves: [h1, { ...h2, views: [...h2.views, 'Bogus'] }] };
  assert.ok(splitProblems(bogus).includes("view Bogus is not in the probe's VIEWS"), `a bogus view must be named: ${splitProblems(bogus)}`);
  const twice = { views: split.views, halves: [h1, { ...h2, views: [...h2.views, h1.views[0]] }] };
  assert.ok(splitProblems(twice).includes(`view ${h1.views[0]} is in ${h1.name} and ${h2.name}`), splitProblems(twice).join('; '));
  // And a view added to the probe's VIEWS (a new cockpit) with neither half updated.
  const added = { views: [...split.views, 'New'], halves: split.halves };
  assert.ok(splitProblems(added).includes('view New is in no stopvisible half'), splitProblems(added).join('; '));
});

// The menu-over-stops probe the same way, by screen: scripts/browser-probe hands menustop1 and menustop2 each a
// MENUSTOP_SCREENS list, and the checks that are not per screen run in the half that has `operate`. So together the
// two lists must be the probe's ALL_COVER_SCREENS, each screen in exactly one half (operate's included, or those checks
// would run twice or never). The probe refuses a name that is not a screen, but a screen in neither half would run
// nowhere with both halves PASS. The list is imported from its own module for the reason given above.
const MENUSTOP = path.join(ROOT, 'ui', 'probe', 'menustop-probe.mjs');
const MENUSTOP_SCREENS = path.join(ROOT, 'ui', 'probe', 'menustop-screens.mjs');
async function menustopSplit(probeText, menustopText) {
  const halves = [...probeText.matchAll(/^\s*\[ "\$DESKTOP" = (menustop\d+) \] && MENUSTOP_SCREENS='([^']*)'/gm)]
    .map(m => ({ name: m[1], screens: m[2].split(',').map(s => s.trim()) }));
  assert.match(menustopText, /^import \{ ALL_COVER_SCREENS \} from '\.\/menustop-screens\.mjs'$/m,
    'ui/probe/menustop-probe.mjs must take its ALL_COVER_SCREENS from ./menustop-screens.mjs');
  assert.doesNotMatch(menustopText, /\b(?:const|let|var)\s+ALL_COVER_SCREENS\b/,
    'ui/probe/menustop-probe.mjs must not declare an ALL_COVER_SCREENS of its own beside the imported one');
  const { ALL_COVER_SCREENS } = await import(pathToFileURL(MENUSTOP_SCREENS).href);
  return { halves, screens: ALL_COVER_SCREENS };
}
function menustopProblems({ halves, screens }) {
  const seen = new Map();
  halves.forEach(h => h.screens.forEach(s => seen.set(s, [...(seen.get(s) ?? []), h.name])));
  return [
    ...(halves.length === 2 ? [] : [`${halves.length} menustop halves, not 2`]),
    ...screens.filter(s => !seen.has(s)).map(s => `screen ${s} is in no menustop half`),
    ...[...seen].filter(([, at]) => at.length > 1).map(([s, at]) => `screen ${s} is in ${at.join(' and ')}`),
    ...[...seen.keys()].filter(s => !screens.includes(s)).map(s => `screen ${s} is not in the probe's ALL_COVER_SCREENS`),
  ];
}
test('the two menu-over-stops halves run every screen of the probe exactly once', async () => {
  const split = await menustopSplit(fs.readFileSync(PROBE, 'utf8'), fs.readFileSync(MENUSTOP, 'utf8'));
  assert.ok(split.screens.includes('operate'), `the probe's ALL_COVER_SCREENS parsed to ${split.screens}`);
  assert.deepEqual(menustopProblems(split), []);
  // The controls, each on a copy of the real lists: operate dropped (the checks that are not per screen would then
  // run nowhere), a screen the probe does not have, operate in both halves, and a screen added to the probe alone.
  const [h1, h2] = split.halves;
  const ftHalf = split.halves.find(h => h.screens.includes('operate'));
  const other = ftHalf === h1 ? h2 : h1;
  const omit = { screens: split.screens, halves: [{ ...ftHalf, screens: ftHalf.screens.filter(s => s !== 'operate') }, other] };
  assert.ok(menustopProblems(omit).includes('screen operate is in no menustop half'), `a dropped operate must be named: ${menustopProblems(omit)}`);
  const bogus = { screens: split.screens, halves: [h1, { ...h2, screens: [...h2.screens, 'bogus'] }] };
  assert.ok(menustopProblems(bogus).includes("screen bogus is not in the probe's ALL_COVER_SCREENS"), menustopProblems(bogus).join('; '));
  const twice = { screens: split.screens, halves: [ftHalf, { ...other, screens: [...other.screens, 'operate'] }] };
  assert.ok(menustopProblems(twice).includes(`screen operate is in ${ftHalf.name} and ${other.name}`), menustopProblems(twice).join('; '));
  const added = { screens: [...split.screens, 'new'], halves: split.halves };
  assert.ok(menustopProblems(added).includes('screen new is in no menustop half'), menustopProblems(added).join('; '));
});

// The shell probe the same way, by part: scripts/browser-probe hands shell1 and shell2 each a SHELL_PARTS list, and every
// part carries its own controls. So together the two lists must be the probe's ALL_PARTS, each part in exactly one half.
// The probe refuses a name that is not a part, but a part in neither half would run nowhere with both halves PASS. The
// list is imported from its own module because the probe starts a dev server and a browser as it loads.
const SHELL = path.join(ROOT, 'ui', 'probe', 'shell-probe.mjs');
const SHELL_PARTS = path.join(ROOT, 'ui', 'probe', 'shell-parts.mjs');
async function shellSplit(probeText, shellText) {
  const halves = [...probeText.matchAll(/^\s*\[ "\$DESKTOP" = (shell\d+) \] && SHELL_PARTS='([^']*)'/gm)]
    .map(m => ({ name: m[1], parts: m[2].split(',').map(s => s.trim()) }));
  assert.match(shellText, /^import \{ ALL_PARTS \} from '\.\/shell-parts\.mjs'$/m,
    'ui/probe/shell-probe.mjs must take its ALL_PARTS from ./shell-parts.mjs');
  assert.doesNotMatch(shellText, /\b(?:const|let|var)\s+ALL_PARTS\b/,
    'ui/probe/shell-probe.mjs must not declare an ALL_PARTS of its own beside the imported one');
  // Every part the probe runs is a want('<part>') block, and every such block is a part of ALL_PARTS: a block added to
  // the probe and not to the list would otherwise run in neither half.
  const blocks = [...shellText.matchAll(/\bwant\('([^']*)'\)/g)].map(m => m[1]);
  const { ALL_PARTS } = await import(pathToFileURL(SHELL_PARTS).href);
  return { halves, parts: ALL_PARTS, blocks };
}
function shellProblems({ halves, parts, blocks }) {
  const seen = new Map();
  halves.forEach(h => h.parts.forEach(s => seen.set(s, [...(seen.get(s) ?? []), h.name])));
  return [
    ...(halves.length === 2 ? [] : [`${halves.length} shell halves, not 2`]),
    ...parts.filter(s => !seen.has(s)).map(s => `part ${s} is in no shell half`),
    ...[...seen].filter(([, at]) => at.length > 1).map(([s, at]) => `part ${s} is in ${at.join(' and ')}`),
    ...[...seen.keys()].filter(s => !parts.includes(s)).map(s => `part ${s} is not in the probe's ALL_PARTS`),
    ...blocks.filter(b => !parts.includes(b)).map(b => `the probe's want('${b}') block is not in ALL_PARTS`),
    ...parts.filter(p => !blocks.includes(p)).map(p => `part ${p} has no want('${p}') block in the probe`),
  ];
}
test('the two shell halves run every part of the probe exactly once', async () => {
  const split = await shellSplit(fs.readFileSync(PROBE, 'utf8'), fs.readFileSync(SHELL, 'utf8'));
  assert.ok(split.parts.includes('nav') && split.blocks.includes('still'), `the probe's parts parsed to ${split.parts} / ${split.blocks}`);
  assert.deepEqual(shellProblems(split), []);
  // The controls, each on a copy of the real lists: a part dropped, a part the probe does not have, a part in both
  // halves, a part added to the list alone, and a block added to the probe alone.
  const [h1, h2] = split.halves;
  const drop = { ...split, halves: [{ ...h1, parts: h1.parts.slice(1) }, h2] };
  assert.ok(shellProblems(drop).includes(`part ${h1.parts[0]} is in no shell half`), shellProblems(drop).join('; '));
  const bogus = { ...split, halves: [h1, { ...h2, parts: [...h2.parts, 'bogus'] }] };
  assert.ok(shellProblems(bogus).includes("part bogus is not in the probe's ALL_PARTS"), shellProblems(bogus).join('; '));
  const twice = { ...split, halves: [h1, { ...h2, parts: [...h2.parts, h1.parts[0]] }] };
  assert.ok(shellProblems(twice).includes(`part ${h1.parts[0]} is in ${h1.name} and ${h2.name}`), shellProblems(twice).join('; '));
  const added = { ...split, parts: [...split.parts, 'new'] };
  assert.ok(shellProblems(added).includes('part new is in no shell half'), shellProblems(added).join('; '));
  const block = { ...split, blocks: [...split.blocks, 'newblock'] };
  assert.ok(shellProblems(block).includes("the probe's want('newblock') block is not in ALL_PARTS"), shellProblems(block).join('; '));
});

// One job's text out of ci.yml, from its id to the next job's.
const jobText = (yaml, id) => {
  const start = yaml.indexOf(`\n  ${id}:\n`);
  assert.ok(start >= 0, `ci.yml must have the ${id} job`);
  const rest = yaml.slice(start + 1);
  const next = rest.search(/\n  [A-Za-z0-9_-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
};

// Vitest is sharded the same way, by its own `--shard=<i>/<of>`, which counts from 1: a matrix of
// two passing `/3` leaves a third of the files in no job, and a matrix of three passing `/2` runs
// half of them twice, with every shard green either way.
test('the Vitest shard matrix and the shard count it passes agree', () => {
  const job = jobText(fs.readFileSync(CI, 'utf8'), 'ui-vitest');
  const matrix = job.match(/shard:\s*\[([^\]]*)\]/);
  assert.ok(matrix, 'ui-vitest must declare a `shard:` matrix');
  const shards = matrix[1].split(',').map(v => Number(v.trim()));
  const runs = [...job.matchAll(/--shard=\$\{\{\s*matrix\.shard\s*\}\}\/(\d+)/g)];
  assert.equal(runs.length, 1, 'ui-vitest must run vitest with `--shard=${{ matrix.shard }}/<of>` once');
  assert.equal(
    shards.length,
    Number(runs[0][1]),
    `the matrix declares ${shards.length} shard(s) but passes --shard=<i>/${runs[0][1]} — ` +
      'test files would run in no job, or twice',
  );
  assert.deepEqual(shards, shards.map((_, index) => index + 1), 'shards must be 1..n with no gaps');
});

// The workspace's tests are split over three jobs: two name their crates with `-p`, and the third
// runs `--workspace` with exactly those crates `--exclude`d, so a crate added later is covered with
// no edit. The two lists are one fact stated twice. A crate excluded there and named nowhere would
// have its tests run by no job at all, with all three green.
test('the crates the split test jobs name are exactly the ones the workspace job excludes', () => {
  const yaml = fs.readFileSync(CI, 'utf8');
  const testRuns = (id) =>
    [...jobText(yaml, id).matchAll(/^\s*run: (cargo test .*)$/gm)].map((m) => m[1]);
  const named = [];
  for (const id of ['test-sstv', 'test-audio-app']) {
    const runs = testRuns(id);
    assert.equal(runs.length, 1, `${id} must run one \`cargo test\``);
    assert.doesNotMatch(runs[0], /--workspace|--features|--all-features/, `${id} must name its crates with -p alone`);
    named.push(...[...runs[0].matchAll(/-p\s+(\S+)/g)].map((m) => m[1]));
  }
  const rest = testRuns('test');
  assert.equal(rest.length, 1, 'the test job must run one `cargo test`');
  assert.match(rest[0], /--workspace/, 'the test job must run the whole workspace, less the split crates');
  const excluded = [...rest[0].matchAll(/--exclude\s+(\S+)/g)].map((m) => m[1]);
  assert.ok(named.length > 0, 'the split jobs name no crate');
  assert.equal(new Set(named).size, named.length, `a crate is named by two split jobs: ${named.join(', ')}`);
  assert.deepEqual([...excluded].sort(), [...named].sort(), 'the excluded crates and the named crates differ');
});

// tempo-audio's tests with its real-radio features run in two parts: part 1 takes the tests that the filters of PART_1
// name, part 2 every other one, by handing the same list to --skip. This runs the job's own steps over a stand-in
// cargo that picks tests as cargo's test harness does (a name containing any filter, and no --skip), and holds that
// each test runs in exactly one part, and that a filter naming no test is red: otherwise a renamed module would leave
// part 1 running less and less, and at last nothing, with both parts green.
const AUDIO_TESTS = [
  'civ::frame::a_frame_round_trips',
  'service::tests::an_own_test',
  'service::tests::flex_audio::over',
  'service::tests::left_in_split::holds::waits',
  'service::tests::level_hold::power',
  'service::tests::repeater_tone::shift',
  'service::tests::smeter_reader_roads::press',
  'service::tests::split_on::not_the_overs',
  'service::tests::split_overs::walk',
  'service::tests::uplink_tone::joined::tune',
  'service::tests::vfo_b_satellites::bird',
  'service::tests::vfo_search::ways_out',
  'tci::tests::stall',
];
const fakeCargo = path.join(tmp, 'audio-parts-bin');
fs.mkdirSync(fakeCargo);
fs.writeFileSync(
  path.join(fakeCargo, 'cargo'),
  `#!${process.execPath}
const args = process.argv.slice(process.argv.indexOf('--') + 1);
const only = [], skip = [];
let list = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--list') list = true;
  else if (args[i] === '--skip') skip.push(args[++i]);
  else only.push(args[i]);
}
if (skip.includes(undefined)) { console.error('--skip needs a value'); process.exit(1); }
for (const t of ${JSON.stringify(AUDIO_TESTS)}) {
  if (only.length && !only.some((f) => t.includes(f))) continue;
  if (skip.some((f) => t.includes(f))) continue;
  console.log(list ? t + ': test' : 'RAN ' + t);
}
`,
  { mode: 0o755 }
);
function audioParts(yaml) {
  const r = spawnSync(GATES, ['--job', 'test-audio-device', '--workflow', scratch('audio-parts.yml', yaml)], {
    encoding: 'utf8',
    cwd: ROOT,
    env: { ...env, PATH: `${fakeCargo}${path.delimiter}${process.env.PATH}` },
  });
  // One entry for each time a test ran, so a test in both parts shows twice.
  const ran = [...r.stdout.matchAll(/^RAN (\S+)$/gm)].map((m) => m[1]).sort();
  return { code: r.status, ran, out: `${r.stdout}${r.stderr}` };
}
test("the two parts of tempo-audio's real-radio tests run every test exactly once, and a filter naming none is red", () => {
  const yaml = fs.readFileSync(CI, 'utf8');
  const both = audioParts(yaml);
  assert.equal(both.code, 3, both.out); // green, scoped to one job
  assert.deepEqual(both.ran, AUDIO_TESTS, 'a test ran in no part, or in two');

  // The controls, each on a copy of the real workflow.
  const change = (from, to) => {
    const job = jobText(yaml, 'test-audio-device');
    assert.ok(job.includes(from), `the job has no ${from}`);
    return audioParts(yaml.replace(job, () => job.replace(from, () => to)));
  };
  assert.ok(change('part: [1, 2]', 'part: [1]').ran.length < AUDIO_TESTS.length, 'a missing part must leave tests unrun here');
  assert.ok(change('part: [1, 2]', 'part: [1, 2, 3]').ran.length > AUDIO_TESTS.length, 'a third part must show tests twice here');
  assert.equal(change('service::tests::uplink_tone::', 'service::tests::no_such_module::').code, 1, 'a filter that names no test must be red');
  assert.equal(change(/PART_1: .*/.exec(jobText(yaml, 'test-audio-device'))[0], 'PART_1: ""').code, 1, 'an empty list must be red');
});

// The job that runs the real-daemon tests with the Hamlib the installers ship. Its own steps are run here over a
// stand-in Hamlib and a stand-in cargo: it must be green with the shipped version and passing tests, and red when the
// Hamlib is another version, when a run passed no test, when a test stepped aside, and when a run is red.
const SHIPPED_JOB = 'hamlib-as-shipped';
const shippedHamlib = /^VER=(\S+)$/m.exec(fs.readFileSync(path.join(ROOT, 'scripts/fetch-hamlib-unix.sh'), 'utf8'))[1];
let shippedRuns = 0;
function shippedJob({ version = shippedHamlib, oneTool = version, cargo }) {
  const dir = path.join(tmp, `hamlib-${shippedRuns++}`);
  fs.mkdirSync(path.join(dir, 'hamlib'), { recursive: true });
  const script = (name, body) => fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  for (const tool of ['rigctld', 'rigctl', 'rotctld']) script(`hamlib/${tool}`, `echo '${tool} Hamlib ${version} 2026 64-bit'`);
  // rotctl's own words, which name it otherwise and go on for more lines.
  script('hamlib/rotctl', `printf 'rotctl(d), Hamlib ${oneTool} 2026 64-bit\\n\\nCopyright\\n'`);
  script('cargo', cargo);
  let yaml = fs.readFileSync(CI, 'utf8');
  for (const [from, to] of [
    ['HAMLIB: src-tauri/resources/hamlib', `HAMLIB: ${path.relative(ROOT, path.join(dir, 'hamlib'))}`],
    ['run: bash scripts/fetch-hamlib-unix.sh', 'run: echo not built in this test'],
  ]) {
    const job = jobText(yaml, SHIPPED_JOB);
    assert.ok(job.includes(from), `the job has no ${from}`);
    yaml = yaml.replace(job, () => job.replace(from, () => to));
  }
  const r = spawnSync(GATES, ['--job', SHIPPED_JOB, '--workflow', scratch(`hamlib-${shippedRuns}.yml`, yaml)], {
    encoding: 'utf8',
    cwd: ROOT,
    env: { ...env, GITHUB_ACTIONS: 'true', PATH: `${dir}${path.delimiter}${process.env.PATH}` },
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
test('the job with the shipped Hamlib is red on another version, on no test run, and on a test that stepped aside', () => {
  const passed = "echo 'test result: ok. 10 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 1s'";
  const good = shippedJob({ cargo: passed });
  assert.equal(good.code, 3, good.out); // green, scoped to one job
  assert.equal(good.out.match(/^test result: /gm).length, 6, 'three runs, and the last step reads each');

  const old = shippedJob({ version: '4.5.5', cargo: passed });
  assert.equal(old.code, 1, old.out);
  assert.match(old.out, new RegExp(`rigctld is not Hamlib ${shippedHamlib.replaceAll('.', '\\.')}, the version we ship`));
  assert.equal(shippedJob({ oneTool: '4.5.5', cargo: passed }).code, 1, 'one tool of another version must be red');

  for (const [what, cargo, said] of [
    ['a run that passed no test', "case \"$*\" in *wfview*) echo 'test result: ok. 0 passed; 0 failed; 9 filtered out';; *) " + passed + ';; esac', /run has a part that tested nothing/],
    ['a cargo that ran nothing', ':', /run has a part that tested nothing/],
    ['a test that stepped aside', `echo '!! NOT RUN, and NOT A PASS: planted' >&2; ${passed}`, /a test of the suites run stepped aside/],
    ['a red first run', `${passed}; case "$*" in *rigctld_dummy*) exit 101;; esac`, /FAIL {2}exit 1 {2}hamlib-as-shipped :: tempo-audio's/],
    ['a red src-tauri run', `${passed}; case "$*" in *src-tauri*) exit 101;; esac`, /FAIL {2}exit 101 {2}hamlib-as-shipped :: src-tauri's/],
  ]) {
    const r = shippedJob({ cargo });
    assert.equal(r.code, 1, `${what} must be red:\n${r.out}`);
    assert.match(r.out, said, what);
  }
});

// The suites are named in the job, so a new one has to be added there. A suite is one that asks for a real daemon
// through the shared helper, and the two module filters must still name something: a name cargo does not know selects
// nothing, and beside one that does the run stays green.
test('the job with the shipped Hamlib names every suite that asks for a real daemon', () => {
  const job = jobText(fs.readFileSync(CI, 'utf8'), SHIPPED_JOB);
  const named = [...job.matchAll(/--test (\S+)/g)].map((m) => m[1]).sort();
  const dir = path.join(ROOT, 'crates/tempo-audio/tests');
  const asking = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.rs') && fs.readFileSync(path.join(dir, f), 'utf8').includes('common::require_daemon('))
    .map((f) => f.replace(/\.rs$/, ''))
    .sort();
  assert.ok(asking.length > 0, 'no suite asks for a real daemon: the helper was renamed, so this test reads nothing');
  assert.deepEqual(named, asking, 'the suites the job names and the suites that ask for a real daemon differ');

  for (const [filter, file, text] of [
    ['service::tests::wfview::', 'crates/tempo-audio/src/service/tests/wfview.rs', 'if !hamlib_rigctld_here()'],
    ['no_model_is_ever_given_the_line_its_backend_keys_with', 'crates/tempo-audio/src/rigctld_proc.rs', 'fn no_model_is_ever_given_the_line_its_backend_keys_with()'],
    ['rotctld_supervisor_tests::', 'src-tauri/src/lib.rs', 'mod rotctld_supervisor_tests {'],
  ]) {
    assert.ok(job.includes(`${filter} \\`), `the job has no filter ${filter}`);
    assert.ok(fs.readFileSync(path.join(ROOT, file), 'utf8').includes(text), `${file} no longer has \`${text}\``);
  }
});

test('a step added to the workflow appears in --list, with no edit to the script', () => {
  const original = fs.readFileSync(CI, 'utf8');

  // CONTROL: the planted text must be absent before it is planted. If this
  // assertion cannot fail, the one after it means nothing.
  const before = gates(['--list']);
  assert.equal(before.code, 0);
  assert.ok(
    !before.out.includes('planted-gate-marker'),
    'control failed: the marker was already in the real workflow listing'
  );

  // Plant a step at the end of the `test` job — same indentation as its siblings.
  const anchor = '      - name: cargo clippy src-tauri --features radio\n';
  assert.ok(original.includes(anchor), 'the anchor step moved; update this test');
  const planted = original.replace(
    anchor,
    '      - name: planted-gate-marker\n        run: echo planted-gate-marker\n' + anchor
  );
  const file = scratch('planted-step.yml', planted);

  const after = gates(['--list', '--workflow', file]);
  assert.equal(after.code, 0);
  assert.ok(after.out.includes('planted-gate-marker'), 'the added step did NOT appear in --list');
  assert.ok(
    after.out.includes('echo planted-gate-marker'),
    'the added step appeared without its exact command'
  );

  // And it is counted as a gate, not swallowed as setup.
  assert.equal(
    gateCount(after),
    gateCount(before) + 1,
    'the gate count did not go up by exactly one'
  );
});

test('a whole new job added to the workflow appears in --list', () => {
  const original = fs.readFileSync(CI, 'utf8');
  const file = scratch(
    'planted-job.yml',
    `${original}\n  planted-job:\n    name: Planted\n    runs-on: ubuntu-latest\n` +
      `    steps:\n      - name: planted job gate\n        run: echo planted-job-ran\n`
  );
  const out = gates(['--list', '--workflow', file]).out;
  assert.ok(out.includes('planted-job'), 'the added job did not appear');
  assert.ok(out.includes('echo planted-job-ran'), 'the added job\'s command did not appear');
});

test('every job in the real workflow is listed', () => {
  // Read the job ids straight out of the YAML by a different route than the
  // script uses, so this cannot agree with it by sharing a bug.
  const lines = fs.readFileSync(CI, 'utf8').split('\n');
  const start = lines.findIndex((l) => l === 'jobs:');
  const ids = lines
    .slice(start + 1)
    .filter((l) => /^ {2}[a-z][\w-]*:\s*$/.test(l))
    .map((l) => l.trim().replace(':', ''));
  assert.ok(ids.length >= 8, `expected the workflow to have several jobs, found ${ids.length}`);
  const out = gates(['--list']).out;
  for (const id of ids) assert.ok(out.includes(id), `job ${id} is missing from --list`);
});

// ---------------------------------------------------------------------------
// LOUD, NEVER SILENT — rule 1 of the script's header.
//
// Every test below was written from a shape that made the tool report success
// while having run LESS than it claimed. That is the exact failure the tool
// exists to eliminate, so each one asserts BOTH halves: the missing work is
// visible, AND the run does not print the full-coverage line.
// ---------------------------------------------------------------------------

const FLUSH_STEPS = `name: scratch
on: [push]
jobs:
  bravo:
    runs-on: ubuntu-latest
    steps:
    - name: flush-shape-marker
      run: echo flush-shape-ran
  alpha:
    runs-on: ubuntu-latest
    steps:
      - name: alpha gate
        run: echo alpha-ran
`;

test('a `steps:` sequence flush with its own key keeps every gate', () => {
  // Flush-indented block sequences are legal YAML. This shape used to end the
  // parse at the dash: the job vanished from --list, its gates never ran, and
  // the run still printed ALL GATES PASSED and exited 0. With the flush job
  // FIRST, as here, ZERO gates ran under that same green line.
  const flush = gates(['--list', '--workflow', scratch('flush-steps.yml', FLUSH_STEPS)]);
  assert.equal(flush.code, 0);
  assert.ok(flush.out.includes('flush-shape-marker'), 'the flush-indented job lost its step');
  assert.ok(flush.out.includes('echo flush-shape-ran'), 'the step appeared without its command');
  assert.ok(flush.out.includes('alpha gate'), 'the job AFTER the flush one was dropped');

  // CONTROL: the identical workflow written the ordinary way must give the same
  // count. Equality is the assertion — a number that agreed for the wrong reason
  // would have to be wrong in both files.
  const indented = FLUSH_STEPS.replace(
    '    steps:\n    - name: flush-shape-marker\n      run: echo flush-shape-ran\n',
    '    steps:\n      - name: flush-shape-marker\n        run: echo flush-shape-ran\n'
  );
  assert.notEqual(indented, FLUSH_STEPS, 'the re-indent did nothing; update this test');
  const plain = gates(['--list', '--workflow', scratch('indented-steps.yml', indented)]);
  assert.equal(gateCount(flush), gateCount(plain), 'the two indent styles disagree');

  const run = gates(['--workflow', scratch('flush-steps-run.yml', FLUSH_STEPS)]);
  assert.equal(run.code, 0);
  assert.ok(run.out.includes('flush-shape-ran'), "the flush job's gate never ran");
  assert.ok(run.out.includes('alpha-ran'), 'the job after the flush one never ran');
});

test('a region the YAML reader cannot account for is refused, never quietly dropped', () => {
  // The general form of the bug above: a construct that ends the parse early.
  // The reader only moves forward, so "did we reach the end of the file" is a
  // complete answer to "did we read all of it" — and anything less than the
  // whole file must not become a shorter gate list under a green summary.
  const stranded = `name: scratch
on: [push]
jobs:
  alpha:
    runs-on: ubuntu-latest
    steps:
      - name: alpha gate
        run: echo alpha-ran
  - a-shape-the-reader-cannot-place: 1
  bravo:
    runs-on: ubuntu-latest
    steps:
      - name: bravo gate
        run: echo bravo-ran
`;
  const r = gates(['--workflow', scratch('stranded.yml', stranded)]);
  assert.equal(r.code, 2, 'an unreadable workflow must not exit 0');
  assert.ok(/the YAML reader stopped at line 9/.test(r.out), `the stopping point was not named:\n${r.out}`);
  assert.ok(!r.out.includes('ALL GATES PASSED'), 'it claimed full coverage over an unread file');
  assert.ok(!r.out.includes('alpha-ran'), 'it ran gates out of a file it could not finish reading');

  // CONTROL: the same file without the stray line reads fine, so the refusal is
  // about that construct and not about the workflow in general.
  const ok = gates(['--workflow', scratch('unstranded.yml', stranded.replace('  - a-shape-the-reader-cannot-place: 1\n', ''))]);
  assert.equal(ok.code, 0);
  assert.ok(ok.out.includes('bravo-ran'));
});

test('YAML constructs the reader does not implement are refused BY NAME', () => {
  // An alias read as the literal string `*common` parses fine and means
  // something else: bravo's gate would run with none of the env CI gives it.
  const anchored = `name: scratch
on: [push]
jobs:
  alpha:
    runs-on: ubuntu-latest
    env: &common
      RUSTFLAGS: -D warnings
    steps:
      - name: alpha gate
        run: echo alpha-ran
`;
  const anchors = gates(['--workflow', scratch('anchors.yml', anchored)]);
  assert.equal(anchors.code, 2);
  assert.ok(/YAML anchor/.test(anchors.out), 'the construct was not named');
  assert.ok(!anchors.out.includes('ALL GATES PASSED'));

  // A flow mapping read as a string has "entries" that are its characters.
  const flow = gates([
    '--workflow',
    scratch('flowmap.yml', anchored.replace('env: &common\n      RUSTFLAGS: -D warnings\n', 'env: { RUSTFLAGS: -D warnings }\n')),
  ]);
  assert.equal(flow.code, 2);
  assert.ok(/flow mapping/.test(flow.out), 'the construct was not named');

  // CONTROL: the same env written as a block map is read, not refused.
  const ok = gates(['--workflow', scratch('blockmap.yml', anchored.replace('env: &common', 'env:'))]);
  assert.equal(ok.code, 0);
  assert.ok(ok.out.includes('alpha-ran'));
});

test('being loud does not mean refusing the ordinary — `workflow_dispatch: {}` is read', () => {
  // The EMPTY flow map carries no entries to misread. A blanket refusal on `{`
  // rejected four of this repo's ten workflows, which is how a strict tool gets
  // dropped rather than fixed.
  const r = gates([
    '--workflow',
    scratch('empty-flow-map.yml', MINIMAL.replace('on: [push]\n', 'on:\n  push:\n  workflow_dispatch: {}\n')),
  ]);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes('alpha-ran'), 'an empty flow map stopped the workflow being read');
});

test('every workflow in this repo can be read end to end', () => {
  // The breadth check that caught the over-broad `{` refusal above. A refusal
  // here is a real signal — someone pointing scripts/gates at that workflow
  // would get one — so the fix is to teach the reader the construct, or to
  // simplify the construct, never to loosen this test.
  const dir = path.join(ROOT, '.github', 'workflows');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
  assert.ok(files.length >= 5, `expected several workflows, found ${files.length}`);
  for (const f of files) {
    const r = gates(['--list', '--workflow', path.join(dir, f)]);
    assert.equal(r.code, 0, `.github/workflows/${f} could not be read:\n${r.out}`);
  }
});

test('a step that mixes provisioning with a gate keeps the gate, and never runs the installer', () => {
  // `isProvisioning` matched per LINE, so one `&&` was enough to classify a real
  // gate as setup: it left the count, never ran, and the run said ALL GATES
  // PASSED. Neither side is a fix on its own — running it installs system
  // packages behind the operator, dropping it deletes a gate — so it is a gate
  // that cannot run HERE, with the reason named.
  const mixed = MINIMAL.replace(
    '        run: echo alpha-ran\n',
    '        run: sudo apt-get install -y mixed-step-marker && echo alpha-ran\n'
  );
  const file = scratch('mixed-provisioning.yml', mixed);
  const list = gates(['--list', '--workflow', file]);
  assert.equal(gateCount(list), 1, 'the gate was swallowed as a provisioning step');
  assert.ok(/mixes machine provisioning with a gate/.test(list.out), 'no reason was given');

  const run = gates(['--workflow', file]);
  assert.notEqual(run.code, 0, 'a dropped gate must not leave a green exit');
  assert.ok(!run.out.includes('ALL GATES PASSED'));
  assert.ok(!run.out.includes('alpha-ran'), 'the mixed step was executed');
  assert.ok(!run.out.includes('mixed-step-marker\n'), 'apt-get was invoked');

  // CONTROL: `set -euo pipefail` opens half the real workflow's steps and is
  // shell bookkeeping, not provisioning — it must NOT make a step mixed.
  const setE = gates([
    '--list',
    '--workflow',
    scratch('set-e.yml', MINIMAL.replace('        run: echo alpha-ran\n', '        run: |\n          set -euo pipefail\n          echo alpha-ran\n')),
  ]);
  assert.equal(gateCount(setE), 1);
  assert.ok(!/mixes machine provisioning/.test(setE.out), '`set -e` was read as an installer');
});

test('dropping one apt source before apt-get update is provisioning, and any other rm is not', () => {
  // ci.yml removes the runner image's Microsoft apt source in front of `apt-get update`. That
  // must stay a setup step (never run here, never a mixed step), while the pattern stays narrow
  // enough that an `rm` anywhere else still counts as a gate.
  const step = (body) =>
    MINIMAL.replace(
      '      - name: alpha gate\n',
      `      - name: provision\n        run: |\n${body}\n      - name: alpha gate\n`
    );
  const file = scratch(
    'apt-source.yml',
    step('          sudo rm -f /etc/apt/sources.list.d/scratch-marker.list\n          sudo apt-get update')
  );
  const setup = gates(['--list', '--workflow', file]);
  assert.equal(gateCount(setup), 1, `the apt-source step was counted as a gate:\n${setup.out}`);
  assert.ok(!/mixes machine provisioning/.test(setup.out), 'the apt-source step was read as mixed');
  const run = gates(['--workflow', file]);
  assert.equal(run.code, 0, run.out);
  assert.ok(/^ran 1 /m.test(run.out), `only the real gate may run:\n${run.out}`);
  assert.ok(run.out.includes('alpha-ran'), 'the real gate did not run');

  // CONTROL: an rm outside sources.list.d is not provisioning — the step is mixed.
  const other = gates([
    '--list',
    '--workflow',
    scratch('rm-other.yml', step('          sudo rm -f /tmp/scratch-marker\n          sudo apt-get update')),
  ]);
  assert.equal(gateCount(other), 2, `an rm outside sources.list.d was swallowed as setup:\n${other.out}`);
  assert.ok(/mixes machine provisioning/.test(other.out), 'no reason was given');

  // CONTROL: a glob is not one named source.
  const glob = gates([
    '--list',
    '--workflow',
    scratch('rm-glob.yml', step('          sudo rm -f /etc/apt/sources.list.d/*\n          sudo apt-get update')),
  ]);
  assert.equal(gateCount(glob), 2, `a glob rm was swallowed as setup:\n${glob.out}`);
});

test('standing a file over the default serial port is provisioning, and any other mount or install is not', () => {
  const list = (name, body) =>
    gates(['--list', '--workflow', scratch(name, MINIMAL.replace(
      '      - name: alpha gate\n',
      `      - name: provision\n        run: |\n${body}\n      - name: alpha gate\n`
    ))]);
  const port = '          sudo install -m 666 /dev/null /run/scratch-port\n          sudo mount --bind /run/scratch-port /dev/ttyS0';
  assert.equal(gateCount(list('port.yml', port)), 1, 'the serial-port step was counted as a gate');

  // CONTROLS: each of the two commands, aimed elsewhere, is a command of its own.
  assert.equal(gateCount(list('port-mount.yml', port.replace('/dev/ttyS0', '/etc/scratch'))), 2, 'another mount was swallowed as setup');
  assert.equal(gateCount(list('port-install.yml', port.replace('666 /dev/null /run/', '755 /dev/null /usr/bin/'))), 2, 'another install was swallowed as setup');
});

test('workflow-level and job-level env, and working-directory, reach the gate', () => {
  // Dropped without a word before this. A job-level RUSTFLAGS or feature var
  // makes the local gate STRICTLY WEAKER than CI's while looking identical.
  const file = scratch(
    'env-layers.yml',
    `name: scratch
on: [push]
env:
  WORKFLOW_LEVEL: wf-value
jobs:
  alpha:
    runs-on: ubuntu-latest
    env:
      RUSTFLAGS: -D warnings
    defaults:
      run:
        working-directory: ui
    steps:
      - name: alpha gate
        run: echo "seen [$WORKFLOW_LEVEL] [$RUSTFLAGS] $(basename "$(pwd)")"
`
  );
  const r = gates(['--workflow', file]);
  assert.equal(r.code, 0, r.out);
  assert.ok(
    r.out.includes('seen [wf-value] [-D warnings] ui'),
    `the gate did not run with CI's environment or directory:\n${r.out}`
  );
  const list = gates(['--list', '--workflow', file]).out;
  assert.ok(/RUSTFLAGS=-D warnings/.test(list), 'the job-level env was not shown');
  assert.ok(/working-directory: ui/.test(list), 'the working-directory was not shown');
});

test("the link-profile expression is evaluated against this checkout's ref, and nothing else is guessed", () => {
  // ci.yml picks the Windows and Pi link profile from github.ref. Left unresolved, it held the
  // Windows cross gate back on every box, including the ones that can run it.
  const pick = "(github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/heads/release/') || startsWith(github.ref, 'refs/tags/'))";
  const file = scratch(
    'ref-choice.yml',
    MINIMAL.replace(
      '      - name: alpha gate\n',
      `      - name: profile gate\n        env:\n          PICK: \${{ ${pick} && 'true' || 'false' }}\n        run: echo "picked [$PICK]"\n      - name: alpha gate\n`
    )
  );
  const as = (ref, args) => {
    const r = spawnSync(GATES, args, { encoding: 'utf8', cwd: ROOT, env: { ...env, GATES_GITHUB_REF: ref } });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  for (const [ref, want] of [
    ['refs/heads/land/some-batch', 'false'],
    ['refs/pull/12/merge', 'false'],
    ['refs/heads/mainline', 'false'],
    ['refs/heads/main', 'true'],
    ['refs/heads/release/1.2.3', 'true'],
    ['refs/tags/v1.2.3', 'true'],
  ]) {
    const r = as(ref, ['--workflow', file]);
    assert.equal(r.code, 0, `${ref}:\n${r.out}`);
    assert.ok(r.out.includes(`picked [${want}]`), `${ref} should pick ${want}:\n${r.out}`);
  }
  // CONTROL: any other shape that reads github.ref is still unresolved and holds the gate back.
  const other = scratch('ref-other.yml', MINIMAL.replace('      - name: alpha gate\n',
    "      - name: other gate\n        env:\n          WHERE: ${{ github.ref }}\n        run: echo \"where [$WHERE]\"\n      - name: alpha gate\n"));
  const o = as('refs/heads/main', ['--workflow', other]);
  assert.notEqual(o.code, 0, o.out);
  assert.ok(o.out.includes('unexpanded workflow expression'), o.out);
  assert.ok(!o.out.includes('where ['), 'an unresolved ref was run anyway');
  // CONTROL: with no ref to read (a detached checkout), the expression is not guessed either.
  const d = spawnSync(GATES, ['--list', '--unrunnable', '--workflow', file], {
    encoding: 'utf8', cwd: ROOT, env: { ...env, GATES_GITHUB_REF: '', GIT_DIR: path.join(tmp, 'no-such-git-dir') },
  });
  assert.ok(`${d.stdout}${d.stderr}`.includes('unexpanded workflow expression'), `${d.stdout}${d.stderr}`);
});

test('`if:` is shown, and one that cannot be evaluated blocks the step instead of guessing', () => {
  const file = scratch(
    'conditional.yml',
    MINIMAL.replace(
      '      - name: alpha gate\n',
      "      - name: conditional gate\n        if: github.event_name == 'push'\n        run: echo conditional-ran\n      - name: alpha gate\n"
    )
  );
  const list = gates(['--list', '--workflow', file]).out;
  assert.ok(/if: github\.event_name == 'push'/.test(list), 'the `if:` was not shown at all');

  const run = gates(['--workflow', file]);
  assert.notEqual(run.code, 0, 'a step that could not be evaluated must not leave a green exit');
  assert.ok(!run.out.includes('conditional-ran'), 'an unevaluable `if:` was guessed as true');
  assert.ok(!run.out.includes('ALL GATES PASSED'));
  assert.ok(run.out.includes('SKIPPED'), 'the skipped step was not reported');

  // CONTROL: an `if:` this script CAN evaluate does not block anything.
  const always = gates([
    '--workflow',
    scratch('always.yml', MINIMAL.replace('      - name: alpha gate\n', '      - name: alpha gate\n        if: always()\n')),
  ]);
  assert.equal(always.code, 0, always.out);
  assert.ok(always.out.includes('alpha-ran'));
});

test('`if: ${{ !cancelled() }}` runs here, where nothing cancels a run, and every neighbour still blocks', () => {
  const at = (name, expr) =>
    scratch(name, MINIMAL.replace('      - name: alpha gate\n', `      - name: alpha gate\n        if: ${expr}\n`));
  const run = gates(['--workflow', at('not-cancelled.yml', '${{ !cancelled() }}')]);
  assert.equal(run.code, 0, run.out);
  assert.ok(run.out.includes('alpha-ran'), '`!cancelled()` was not run');

  // CONTROL: the near misses are not this expression, and are refused as before.
  for (const expr of [
    '${{ !failure() }}',
    "${{ !cancelled() && github.event_name == 'push' }}",
    '${{ !cancelled() || failure() }}',
    '${{ cancelled() }}',
  ]) {
    const near = gates(['--workflow', at('near-miss.yml', expr)]);
    assert.notEqual(near.code, 0, `${expr} left a green exit:\n${near.out}`);
    assert.ok(!near.out.includes('alpha-ran'), `${expr} was guessed as true`);
  }
});

test('a step key this script does not implement is reported, not ignored', () => {
  const file = scratch(
    'strange-key.yml',
    MINIMAL.replace('        run: echo alpha-ran\n', '        run: echo alpha-ran\n        some-future-github-key: matters\n')
  );
  const list = gates(['--list', '--workflow', file]).out;
  assert.ok(/some-future-github-key/.test(list), 'the unimplemented key was dropped in silence');
  assert.ok(list.includes('UNKNOWN'));
  const run = gates(['--workflow', file]);
  assert.notEqual(run.code, 0);
  assert.ok(!run.out.includes('ALL GATES PASSED'));

  // A `shell:` that is not bash is the same class: this script runs bash.
  const pwsh = gates([
    '--list',
    '--workflow',
    scratch('pwsh.yml', MINIMAL.replace('        run: echo alpha-ran\n', '        shell: pwsh\n        run: Write-Host hi\n')),
  ]).out;
  assert.ok(/shell: pwsh/.test(pwsh), 'a non-bash shell was run as if it were bash');
});

// ---------------------------------------------------------------------------
// Exit codes. The 1.10.3 defect was a gate whose failure was swallowed by a pipe.
// ---------------------------------------------------------------------------

test('a passing gate exits 0 and says so', () => {
  const file = scratch('pass.yml', MINIMAL);
  const r = gates(['--workflow', file]);
  assert.equal(r.code, 0);
  assert.ok(r.out.includes('alpha-ran'), 'the gate did not actually run');
  assert.ok(r.out.includes('ALL GATES PASSED'));
});

test('a failing gate is reported with its REAL exit code and stops success', () => {
  const file = scratch(
    'fail.yml',
    MINIMAL.replace('        run: echo alpha-ran\n', '        run: exit 7\n')
  );
  const r = gates(['--workflow', file]);
  assert.equal(r.code, 1, 'a red gate must make the script exit non-zero');
  assert.ok(r.out.includes('exit 7'), 'the gate exit code was not reported verbatim');
  assert.ok(r.out.includes('GATES FAILED'));
  assert.ok(!r.out.includes('ALL GATES PASSED'));
});

test('one red gate among several still fails the run', () => {
  const file = scratch(
    'mixed.yml',
    `${MINIMAL}      - name: bravo gate
        run: exit 3
      - name: charlie gate
        run: echo charlie-ran
`
  );
  const r = gates(['--workflow', file]);
  assert.equal(r.code, 1);
  assert.ok(r.out.includes('charlie-ran'), 'a gate after the red one was skipped');
  assert.ok(/passed 2 {2}failed 1/.test(r.out), `summary line wrong:\n${r.out}`);
});

test('a multi-line gate stops at its first failure (GitHub `bash -e` semantics)', () => {
  // A marker on disk, not in the output: the runner echoes each command before
  // running it, so the text of the second line is in stdout either way.
  const marker = path.join(tmp, 'second-line-ran');
  const file = scratch(
    'multiline.yml',
    MINIMAL.replace('        run: echo alpha-ran\n', `        run: |\n          false\n          touch ${marker}\n`)
  );
  const r = gates(['--workflow', file]);
  assert.equal(r.code, 1);
  assert.ok(!fs.existsSync(marker), 'the step continued past a failing line');
});

// ---------------------------------------------------------------------------
// A RED NAMES ITS TEST — rule 3 of the script's header. Five red runs in one
// day left no test name behind. Each test here plants a failure and asserts
// the NAME comes out — under the FAIL line, and in the summary.txt the run
// leaves on disk — and each has its control: the same run green names nothing.
// ---------------------------------------------------------------------------

// A step that prints a transcript verbatim and exits red. A heredoc, so the
// scanner reads none of the transcript's punctuation as shell.
const transcript = (text, exit) =>
  `        run: |\n          cat <<'TRANSCRIPT'\n${text.split('\n').map((l) => `          ${l}`).join('\n')}\n          TRANSCRIPT\n          exit ${exit}\n`;

test('a real `node --test` failure is named, with its nesting and its error', () => {
  // The real tool, end to end, through node's own runner in TAP.
  // ⚠️ THE REPORTER IS FORCED, and that is the point. This used to rely on TAP being
  // node's default off a TTY — true through Node 22, false from Node 24, which emits
  // spec. So the same assertions exercised a different shape depending on the box,
  // passed on a Node 22 machine, and failed on CI's Node 24 against nesting that spec
  // does not carry. A test whose SUBJECT depends on the runtime version cannot tell
  // you which shape broke. The spec shape is pinned in its own test below.
  const suite = scratch(
    'named.test.mjs',
    `import test from 'node:test';\n` +
      `test('outer group', async (t) => { await t.test('the inner one that fails', () => { throw new Error('planted-boom'); }); });\n` +
      `test('a flat one that fails', () => { throw new Error('planted-nope'); });\n` +
      `test('one that passes', () => {});\n`
  );
  const red = gates(['--workflow', scratch('node-red.yml', MINIMAL.replace('        run: echo alpha-ran\n', `        run: node --test --test-reporter=tap ${suite}\n`))]);
  assert.equal(red.code, 1);
  assert.ok(red.out.includes('failing test(s), 2:'), `the count was not stated:\n${red.out}`);
  assert.ok(red.out.includes('outer group > the inner one that fails'), 'the nested failure was not named with its path');
  assert.ok(red.out.includes('a flat one that fails'), 'the flat failure was not named');
  assert.ok(red.out.includes("error: 'planted-boom'"), 'the error message was not carried as context');
  // Negatives are asserted on summary.txt: the terminal output also carries the
  // raw TAP stream, where every name appears whatever the verdict.
  const summary = summaryOf(red.out);
  assert.ok(summary.includes('outer group > the inner one that fails'), 'the name did not reach summary.txt');
  assert.ok(summary.includes('a flat one that fails'));
  assert.ok(!/^\s+outer group$/m.test(summary), 'the PARENT of a failing subtest was reported as if it were the failing test');
  assert.ok(!summary.includes('one that passes'), 'a passing test was named as failing');

  // CONTROL: the same suite with the failures removed names nothing, and the
  // summary says so by having no failing-test block at all.
  const green = gates(['--workflow', scratch('node-green.yml', MINIMAL.replace('        run: echo alpha-ran\n', `        run: node --test --test-reporter=tap ${scratch('green.test.mjs', "import test from 'node:test';\ntest('one that passes', () => {});\n")}\n`))]);
  assert.equal(green.code, 0, green.out);
  assert.ok(!green.out.includes('failing test(s)'), 'a green run reported failing tests');
  assert.ok(!summaryOf(green.out).includes('failing test(s)'));
});

// ⚠️ THE SAME SUITE, READ THROUGH THE SPEC REPORTER. Node 24 emits spec off a TTY
// where Node 22 emitted TAP, so the test above exercises whichever shape the local
// runtime happens to produce — it passed on a Node 22 box and failed on CI's Node 24,
// which is exactly the divergence a version-dependent test cannot show you. Forcing
// the reporter pins BOTH shapes on ANY Node.
// Two things spec gets wrong if read naively, and both are asserted here: the body
// carries `✖ outer group` for a parent that only failed because its child did, and
// the trailing summary is headed by `✖ failing tests:`, which matches the same shape
// as a test name. Reading the body counted four where the answer is two.
test('a `node --test` failure is named the same through the spec reporter', () => {
  const suite = scratch(
    'named-spec.test.mjs',
    `import test from 'node:test';\n` +
      `test('outer group', async (t) => { await t.test('the inner one that fails', () => { throw new Error('planted-boom'); }); });\n` +
      `test('a flat one that fails', () => { throw new Error('planted-nope'); });\n` +
      `test('one that passes', () => {});\n`
  );
  const red = gates(['--workflow', scratch('node-spec.yml', MINIMAL.replace('        run: echo alpha-ran\n', `        run: node --test --test-reporter=spec ${suite}\n`))]);
  assert.equal(red.code, 1);
  assert.ok(red.out.includes('failing test(s), 2:'), `spec: the count was not stated as 2:\n${red.out}`);
  assert.ok(red.out.includes('the inner one that fails'), 'spec: the nested failure was not named');
  assert.ok(red.out.includes('a flat one that fails'), 'spec: the flat failure was not named');
  const summary = summaryOf(red.out);
  assert.ok(!/^\s+outer group$/m.test(summary), 'spec: the PARENT of a failing subtest was reported as if it were the failing test');
  assert.ok(!/failing tests:/.test(summary.replace(/failing test\(s\)/g, '')), "spec: the reporter's own summary header was counted as a test");
  assert.ok(!summary.includes('one that passes'), 'spec: a passing test was named as failing');

  // CONTROL: green through the same reporter names nothing.
  const green = gates(['--workflow', scratch('node-spec-green.yml', MINIMAL.replace('        run: echo alpha-ran\n', `        run: node --test --test-reporter=spec ${scratch('green-spec.test.mjs', "import test from 'node:test';\ntest('one that passes', () => {});\n")}\n`))]);
  assert.equal(green.code, 0, green.out);
  assert.ok(!green.out.includes('failing test(s)'), 'spec: a green run reported failing tests');
});

test("cargo's transcript is read: the test name and its panic line", () => {
  // The exact shape libtest prints. Pinned here so a change in the reader is
  // caught against a known-good transcript.
  const cargo = [
    'running 3 tests',
    'test engine::tests::a_good_one ... ok',
    'test engine::tests::planted_cargo_failure ... FAILED',
    'test engine::tests::another_planted_failure ... FAILED',
    '',
    'failures:',
    '',
    '---- engine::tests::planted_cargo_failure stdout ----',
    "thread 'engine::tests::planted_cargo_failure' panicked at crates/x/src/engine.rs:42:9:",
    'assertion `left == right` failed: the planted message',
    '  left: 1',
    ' right: 2',
    'note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace',
    '',
    '---- engine::tests::another_planted_failure stdout ----',
    "thread 'engine::tests::another_planted_failure' panicked at crates/x/src/engine.rs:50:9:",
    'second planted message',
    '',
    '',
    'failures:',
    '    engine::tests::another_planted_failure',
    '    engine::tests::planted_cargo_failure',
    '',
    'test result: FAILED. 1 passed. 2 failed. 0 ignored. 0 measured. 0 filtered out. finished in 0.01s',
  ].join('\n');
  const r = gates(['--workflow', scratch('cargo-red.yml', MINIMAL.replace('        run: echo alpha-ran\n', transcript(cargo, 101)))]);
  assert.equal(r.code, 1);
  assert.ok(r.out.includes('exit 101'));
  assert.ok(r.out.includes('failing test(s), 2:'), `the count was wrong:\n${r.out}`);
  assert.ok(/^\s+engine::tests::planted_cargo_failure$/m.test(r.out), 'the failing test was not named on its own line');
  assert.ok(/^\s+engine::tests::another_planted_failure$/m.test(r.out));
  assert.ok(r.out.includes('assertion `left == right` failed: the planted message'), 'the panic message was not carried as context');
  assert.ok(r.out.includes("panicked at crates/x/src/engine.rs:42:9"), 'the panic location was not carried');
  // Negatives on summary.txt — the terminal output also carries the transcript itself.
  const summary = summaryOf(r.out);
  assert.ok(summary.includes('engine::tests::planted_cargo_failure'));
  assert.ok(summary.includes('the planted message'));
  assert.ok(!summary.includes('a_good_one'), 'a passing test was named');
  assert.ok(!summary.includes('RUST_BACKTRACE'), 'the backtrace hint is noise, not context');

  // CONTROL: the same transcript with the failures made green, exit 0, names nothing.
  const green = cargo
    .replace(/ \.\.\. FAILED/g, ' ... ok')
    .replace(/\n---- [\s\S]*$/, '\ntest result: ok. 3 passed');
  const g = gates(['--workflow', scratch('cargo-green.yml', MINIMAL.replace('        run: echo alpha-ran\n', transcript(green, 0)))]);
  assert.equal(g.code, 0, g.out);
  assert.ok(!g.out.includes('failing test(s)'));
});

test("vitest's transcript is read: file > suite > name, the assertion and the frame", () => {
  // From a real `CI=true npx vitest run` (vitest 4.1.8) with ANSI colour left in,
  // as vite's own logger writes it even to a pipe.
  const vitest = [
    '\x1b[2m10:58:52 PM\x1b[22m \x1b[33m[vite]\x1b[39m warning: something about esbuild',
    '',
    ' RUN  v4.1.8 /somewhere/ui',
    '',
    ' ❯ src/planted.test.ts (3 tests | 2 failed) 5ms',
    '     × fails on purpose 4ms',
    '   × top-level fails too 0ms',
    '',
    '⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯',
    '',
    ' FAIL  src/planted.test.ts > probe suite > fails on purpose',
    'AssertionError: expected 1 to be 2 // Object.is equality',
    '',
    '- Expected',
    '+ Received',
    '',
    '- 2',
    '+ 1',
    '',
    ' ❯ src/planted.test.ts:3:44',
    '      1| import { describe, it, expect } from "vitest";',
    '',
    '⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/2]⎯',
    '',
    ' FAIL  src/planted.test.ts > top-level fails too',
    'Error: boom',
    ' ❯ src/planted.test.ts:6:41',
    '',
    '⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯',
    '',
    ' Test Files  1 failed (1)',
    '      Tests  2 failed | 1 passed (3)',
  ].join('\n');
  const r = gates(['--workflow', scratch('vitest-red.yml', MINIMAL.replace('        run: echo alpha-ran\n', transcript(vitest, 1)))]);
  assert.equal(r.code, 1);
  assert.ok(r.out.includes('failing test(s), 2:'), `the count was wrong:\n${r.out}`);
  assert.ok(r.out.includes('src/planted.test.ts > probe suite > fails on purpose'), 'the suite path was not named');
  assert.ok(r.out.includes('src/planted.test.ts > top-level fails too'));
  assert.ok(r.out.includes('AssertionError: expected 1 to be 2'), 'the assertion was not carried as context');
  assert.ok(r.out.includes('❯ src/planted.test.ts:3:44'), 'the frame was not carried as context');
  const summary = summaryOf(r.out);
  assert.ok(summary.includes('probe suite > fails on purpose'));
  assert.ok(!summary.includes('- Expected'), 'the diff body is noise, not context');
});

test('a red that names no test says so and shows the log, never a bare "1 failed"', () => {
  const r = gates(['--workflow', scratch('nameless.yml', MINIMAL.replace('        run: echo alpha-ran\n', '        run: |\n          echo the-nameless-explosion\n          exit 1\n'))]);
  assert.equal(r.code, 1);
  assert.ok(r.out.includes('NO TEST NAME could be read'), 'a nameless red was not called out');
  assert.ok(r.out.includes('| the-nameless-explosion'), "the log's tail was not shown");
  const m = r.out.match(/^\s+log: (\/\S+\.log)$/m);
  assert.ok(m, 'the log path was not printed');
  assert.ok(fs.readFileSync(m[1], 'utf8').includes('the-nameless-explosion'), 'the log does not hold the output');

  // A compile error is the common nameless red: its `error:` lines are what is shown.
  const compile = gates(['--workflow', scratch('compile.yml', MINIMAL.replace('        run: echo alpha-ran\n', transcript(
    'Compiling x v0.1.0\nerror[E0425]: cannot find value `planted` in this scope\n --> src/lib.rs:3:5\nerror: could not compile `x` (lib test) due to 1 previous error', 101)))]);
  assert.equal(compile.code, 1);
  assert.ok(compile.out.includes('error[E0425]: cannot find value `planted`'), 'the compile error was not surfaced');
});

test('every gate that ran, green or red, is listed in summary.txt with its exit code', () => {
  const file = scratch(
    'ledger.yml',
    `${MINIMAL}      - name: bravo gate
        run: exit 3
`
  );
  const summary = summaryOf(gates(['--workflow', file]).out);
  assert.ok(/PASS {2}exit 0 {2}alpha :: alpha gate/.test(summary), `the green gate is missing from the ledger:\n${summary}`);
  assert.ok(/FAIL {2}exit 3 {2}alpha :: bravo gate/.test(summary), `the red gate is missing from the ledger:\n${summary}`);
  assert.ok(/^scripts\/gates — /.test(summary), 'the summary does not say what it is');
});

// ---------------------------------------------------------------------------
// Classification: what runs, what does not, and what is never silently dropped.
// ---------------------------------------------------------------------------

test('a machine-provisioning step is listed but never executed', () => {
  const file = scratch(
    'provision.yml',
    MINIMAL.replace(
      '      - name: alpha gate\n',
      '      - name: install things\n        run: sudo apt-get install -y cowsay-marker\n' +
        '      - name: alpha gate\n'
    )
  );
  const r = gates(['--workflow', file]);
  assert.ok(!r.out.includes('=== RUN   alpha[install things]'), 'a provisioning step was run');
  assert.ok(!r.out.includes('cowsay-marker\n'), 'apt-get was invoked');
  // NOT a green. The step is skipped, so `cowsay-marker` is absent here while CI
  // has it — and a gate that quietly self-skips on a missing dependency passes
  // either way. That is incomplete coverage (exit 3), and the run must say which
  // package it could not confirm rather than hand `scripts/gates && git push` a 0.
  // The rigctld/rotctld suites are the live instance: without `libhamlib-utils`
  // they report every test passed having opened no socket.
  assert.equal(r.code, 3, 'an unconfirmable CI dependency must cost the run its full-coverage claim');
  assert.ok(/UNCONFIRMED DEPENDENCY/.test(r.out), 'the run did not name the unconfirmed dependency');
  assert.ok(/cowsay-marker/.test(r.out), 'the run did not name WHICH package');
  assert.ok(!r.out.includes('ALL GATES PASSED'), 'incomplete coverage read as full coverage');
  const list = gates(['--list', '--workflow', file]).out;
  assert.ok(/setup\s+install things/.test(list), 'the provisioning step vanished from --list');
});

test('an action with no local equivalent is reported, never silently dropped', () => {
  const file = scratch(
    'unknown-action.yml',
    MINIMAL.replace(
      '      - name: alpha gate\n',
      '      - name: mystery step\n        uses: some-vendor/mystery-action@v1\n      - name: alpha gate\n'
    )
  );
  const list = gates(['--list', '--workflow', file]).out;
  assert.ok(list.includes('mystery step'), 'the unknown action disappeared from --list');
  assert.ok(list.includes('UNKNOWN'), 'the unknown action was not flagged as unknown');
  const run = gates(['--workflow', file]);
  assert.ok(run.out.includes('UNKNOWN  alpha :: mystery step'), 'the run did not report it');
});

test('a macOS job is named unrunnable here, and says CI is the gate for it', () => {
  const file = scratch('mac.yml', MINIMAL.replace('ubuntu-latest', 'macos-14'));
  const list = gates(['--list', '--unrunnable', '--workflow', file]).out;
  assert.ok(/needs a macOS runner/.test(list));
  assert.ok(/PUSHING AND READING\n\s+THE CI RUN IS THE GATE/.test(list));
  const run = gates(['--workflow', file]);
  assert.equal(run.code, 3, 'incomplete coverage must not exit 0 — `gates && git push` reads it');
  assert.ok(!run.out.includes('alpha-ran'), 'a gate for another platform was executed');
  assert.ok(run.out.includes('PARTIAL'), 'a partial run must not read as full coverage');
  assert.ok(!run.out.includes('ALL GATES PASSED'));
});

test('PARTIAL exits 3, and only --allow-partial turns that back into 0', () => {
  // `scripts/gates && git push` is the real calling convention; 29-of-39 must
  // not hand that `&&` a green light. 3 is distinct from a red gate's 1 so a
  // caller can tell "something failed" from "I did not run them all".
  const file = scratch(
    'partial.yml',
    `${MINIMAL}  mac:
    runs-on: macos-14
    steps:
      - name: mac gate
        run: echo mac-ran
`
  );
  const strict = gates(['--workflow', file]);
  assert.equal(strict.code, 3, 'a run with unrunnable gates exited as if it were green');
  assert.ok(/EXIT 3 — not a green light/.test(strict.out), 'the exit code was not explained');

  const accepted = gates(['--allow-partial', '--workflow', file]);
  assert.equal(accepted.code, 0, '--allow-partial must let a caller accept partial coverage');
  assert.ok(/--allow-partial/.test(accepted.out), 'the opt-in was not stated in the output');
  assert.ok(!accepted.out.includes('ALL GATES PASSED'), 'opting in must not fake full coverage');

  // CONTROL: with the unrunnable job gone, the same run is genuinely complete
  // and exits 0 with no flag — so the 3 above is about coverage, not a constant.
  const whole = gates(['--workflow', scratch('whole.yml', MINIMAL)]);
  assert.equal(whole.code, 0);
  assert.ok(whole.out.includes('ALL GATES PASSED'));
});

test('a gate whose program is missing is skipped with a named reason, not run blind', () => {
  const file = scratch(
    'missing-tool.yml',
    MINIMAL.replace('        run: echo alpha-ran\n', '        run: definitely-not-a-real-binary-xyz --go\n')
  );
  const r = gates(['--workflow', file]);
  assert.equal(r.code, 3, 'a skipped gate is incomplete coverage, not a green run');
  assert.ok(r.out.includes('`definitely-not-a-real-binary-xyz` is not on PATH'));
  assert.ok(r.out.includes('SKIPPED'));
});

test('a cargo gate for a Rust target this box lacks is skipped by name, never run blind', () => {
  // CI adds the phone checks' targets in its toolchain step; a box without one would fail such a
  // gate on nothing a change did. The triple planted here is no real target, so no toolchain has it.
  const planted = (target) => scratch(`target-${target}.yml`, MINIMAL.replace('        run: echo alpha-ran\n',
    `        run: echo planted-target-ran; cargo check --target ${target}\n`));
  const r = gates(['--workflow', planted('x86_64-nexus-planted')]);
  assert.equal(r.code, 3, 'a skipped gate is incomplete coverage, not a green run');
  assert.ok(r.out.includes('the Rust target x86_64-nexus-planted is not installed here'), r.out);
  assert.ok(r.out.includes('SKIPPED'));
  assert.ok(!r.out.includes('planted-target-ran'), 'the gate ran on a box without its target');
  // CONTROL: the host's own target is installed wherever rustc runs, so the same step is a gate.
  const host = /^host: (\S+)$/m.exec(spawnSync('rustc', ['-vV'], { encoding: 'utf8' }).stdout)[1];
  const list = gates(['--list', '--workflow', planted(host)]).out;
  assert.ok(list.includes('  gate     alpha gate'), list);
  assert.ok(!list.includes('is not installed here'), list);
});

test('--job scopes the run, and an unknown job id is an error not a silent empty run', () => {
  const file = scratch(
    'two-jobs.yml',
    `${MINIMAL}  beta:
    name: Beta
    runs-on: ubuntu-latest
    steps:
      - name: beta gate
        run: echo beta-ran
`
  );
  const scoped = gates(['--job', 'beta', '--workflow', file]);
  assert.equal(scoped.code, 3, 'a scoped run left a whole job unrun; that is not a green light');
  assert.ok(scoped.out.includes('beta-ran'));
  assert.ok(!scoped.out.includes('alpha-ran'), '--job did not scope the run');

  const bad = gates(['--job', 'nope', '--workflow', file]);
  assert.equal(bad.code, 2, 'an unknown job id must be an error');
  assert.ok(bad.out.includes('no such job'));
});

test('a scoped run never reads as full coverage', () => {
  const file = scratch(
    'scope.yml',
    `${MINIMAL}  beta:
    runs-on: ubuntu-latest
    steps:
      - name: beta gate
        run: echo beta-ran
`
  );
  const scoped = gates(['--job', 'alpha', '--workflow', file]);
  assert.equal(scoped.code, 3);
  assert.ok(
    !scoped.out.includes('ALL GATES PASSED'),
    'a run that skipped a whole job claimed every gate passed'
  );
  assert.ok(/SCOPED to --job alpha/.test(scoped.out), 'the scope was not stated');
  assert.ok(/beta/.test(scoped.out), 'the job that was not run was not named');

  // Control: unscoped, the same workflow DOES get the full-coverage line and 0.
  const full = gates(['--workflow', file]);
  assert.equal(full.code, 0);
  assert.ok(full.out.includes('ALL GATES PASSED'));
});

test('a matrix job is expanded to one entry per combination', () => {
  const file = scratch(
    'matrix.yml',
    `name: scratch
on: [push]
jobs:
  m:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        base: [one, two]
    steps:
      - name: build \${{ matrix.base }}
        run: echo built-\${{ matrix.base }}
`
  );
  const out = gates(['--list', '--workflow', file]).out;
  assert.ok(out.includes('m[base=one]') && out.includes('m[base=two]'), 'matrix was not expanded');
  assert.ok(out.includes('echo built-one') && out.includes('echo built-two'), 'matrix not substituted');
});

// ---------------------------------------------------------------------------
// The derived traps. Each is a question asked of the workflow, so each must
// change its answer when the workflow changes — both directions.
// ---------------------------------------------------------------------------

test('the "no fmt gate for src-tauri" trap is derived, and fires when CI drops the gate', () => {
  const original = fs.readFileSync(CI, 'utf8');

  // CI gained `cargo fmt --manifest-path src-tauri/Cargo.toml --check`, so the
  // real workflow must NOT report the trap any more. That direction is the one
  // that would go stale if the trap were remembered rather than derived.
  assert.ok(
    !/NO fmt gate covers src-tauri\/Cargo\.toml/.test(gates(['--list']).out),
    'the trap fires against a workflow that DOES cover src-tauri — it is remembered, not derived'
  );

  // CONTROL: take the gate away again and the trap must come back. Without this
  // the assertion above passes just as happily on a broken trap.
  // NOTE: `--all`. Two branches independently added this gate on 2026-09-07 and the
  // merge kept the `--all` form — src-tauri is a single-package workspace today, so the
  // two are equivalent, but the bare form would silently stop covering a member if one
  // were ever added. If the gate's wording moves again, this control must move with it;
  // the assertion below says so out loud rather than failing cryptically.
  const gate = '      - name: cargo fmt --check src-tauri\n' +
    '        run: cargo fmt --manifest-path src-tauri/Cargo.toml --all --check\n';
  assert.ok(original.includes(gate), 'the src-tauri fmt gate moved; update this test');
  const stripped = original.replace(gate, '');
  const out = gates(['--list', '--workflow', scratch('fmt-dropped.yml', stripped)]).out;
  assert.ok(
    /NO fmt gate covers src-tauri\/Cargo\.toml/.test(out),
    'control failed: dropping the fmt gate did not bring the trap back'
  );
});

test('the src-tauri workspace trap escalates when no CI step names the manifest', () => {
  const original = fs.readFileSync(CI, 'utf8');
  // Strip every reference to the manifest — the `run:` steps AND the cargo-deny
  // action's `manifest-path:` input, which the script translates into the same
  // flag.
  const stripped = original
    .split('\n')
    .filter((l) => !l.includes('src-tauri/Cargo.toml'))
    .join('\n');
  const out = gates(['--list', '--workflow', scratch('no-tauri.yml', stripped)]).out;
  assert.ok(
    /NO CI step names it. Everything in it is ungated/.test(out),
    'a workflow with no src-tauri coverage was not called out'
  );
  // Control: the real workflow DOES cover it, so it must not say that.
  assert.ok(!/Everything in it is ungated/.test(gates(['--list']).out));
});

test('the real workflow reports the src-tauri feature requirement with the traps', () => {
  const out = gates(['--list']).out;
  assert.ok(/EXCLUDES src-tauri\/Cargo\.toml/.test(out));
  assert.ok(/--features radio/.test(out), 'the radio feature requirement was not surfaced');
});

// ---------------------------------------------------------------------------
// One process, one step-script directory. This is a CORRECTNESS property, not
// tidiness: several agents run this script at once in different worktrees, bash
// reads a script file incrementally, and a fixed path let a sibling rewrite the
// file under a running step. The visible half is a false RED (2026-09-15: the
// `npm --prefix remote test` gate reported FAIL exit 127 moments after passing
// 62 of its 63 subtests, because the file beneath it had become another job's
// `npm audit` line). The dangerous half is the false GREEN a short sibling
// command produces when it overwrites a heavy gate's script.
// ---------------------------------------------------------------------------

test('two runs never share a step-script path', () => {
  // `$0` inside the step IS the script path — bash is handed the file by name.
  const probe = MINIMAL.replace('        run: echo alpha-ran\n', '        run: echo "SCRIPT=$0"\n');
  const file = scratch('script-path-probe.yml', probe);
  // Anchor on a leading `/`: the tool ECHOES the command before running it, so an
  // unanchored match finds the literal `SCRIPT=$0"` from that banner, not the
  // expanded path. (It did, the first time this test was written.)
  const pathOf = (out) => {
    const m = out.match(/SCRIPT=(\/\S+)/);
    return m ? m[1] : null;
  };

  const a = pathOf(gates(['--workflow', file, '--allow-partial']).out);
  const b = pathOf(gates(['--workflow', file, '--allow-partial']).out);

  // Control: the probe must actually observe a path, or "they differ" is vacuous.
  assert.ok(a, 'the probe never saw a step-script path — the check cannot trip');
  assert.ok(b, 'the probe never saw a step-script path on the second run');

  assert.notEqual(
    a,
    b,
    `two runs wrote their step scripts to the same path (${a}) — a concurrent run ` +
      'can rewrite the file under a running step, which reports the wrong verdict for the wrong gate'
  );
  // And the directory itself must not be the old fixed name, whatever else changes.
  assert.ok(
    !a.includes('nexus-gates-runner-temp/'),
    'the step-script directory is back to a fixed shared name'
  );
});

// ---------------------------------------------------------------------------
// The step-script directory goes away however the run ends. Nothing removed it
// once, and a RAM-disk /tmp filled with thousands of them. Each case first sees
// the directory exist while its step runs, so "nothing left" cannot pass by the
// directory never having been made.
// ---------------------------------------------------------------------------

test('a run leaves no step-script directory behind: green, red, or stopped by a signal', async () => {
  const box = fs.mkdtempSync(path.join(tmp, 'runner-temp-'));
  const boxEnv = { ...env, TMPDIR: box };
  const left = () => fs.readdirSync(box).filter((n) => n.startsWith('nexus-gates-runner-'));
  const step = (body) => MINIMAL.replace('        run: echo alpha-ran\n', `        run: |\n          ${body.join('\n          ')}\n`);

  for (const [name, exit, want] of [['green', 'exit 0', 'PASS'], ['red', 'exit 1', 'FAIL']]) {
    const r = spawnSync(GATES, ['--workflow', scratch(`runner-temp-${name}.yml`, step(['test -d "$RUNNER_TEMP" && echo runner-temp-was-there', exit]))], { encoding: 'utf8', cwd: ROOT, env: boxEnv });
    assert.match(r.stdout, /runner-temp-was-there/, `${name}: the step never saw its directory, so the check below is vacuous`);
    assert.match(r.stdout, new RegExp(`=== ${want}  exit`), `${name}: the step did not end as planted`);
    assert.deepEqual(left(), [], `${name}: the run left its step-script directory behind`);
  }

  // Ctrl-C, a closed terminal and `timeout` all signal the whole process group, so the run is
  // given a group of its own and the signal goes to all of it, step included.
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    const file = scratch(`runner-temp-${signal}.yml`, step(['touch "$RUNNER_TEMP/started"', 'sleep 60']));
    const child = spawn(GATES, ['--workflow', file], { cwd: ROOT, env: boxEnv, stdio: 'ignore', detached: true });
    const closed = new Promise((resolve) => child.once('close', (code, sig) => resolve({ code, sig })));
    const deadline = Date.now() + 30_000;
    while (!left().some((d) => fs.existsSync(path.join(box, d, 'started')))) {
      assert.ok(Date.now() < deadline, `${signal}: the step never started`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    process.kill(-child.pid, signal);
    const { code } = await closed;
    assert.equal(code, 128 + os.constants.signals[signal], `${signal}: the run must exit as a shell reports that signal`);
    assert.deepEqual(left(), [], `${signal}: the run left its step-script directory behind`);
  }
});

// ---------------------------------------------------------------------------
// Every way out delivers the whole output. A pipe is written asynchronously, so
// an exit that does not wait for the reader drops whatever the pipe had no room
// for, and still reports its code: `--list` came out with its end missing and
// exit 0, now and then, on a busy machine. Here the reader is slow on purpose and
// the output is far larger than any pipe, so a script that does not wait is cut
// every time.
// ---------------------------------------------------------------------------

const FLOOD = 12_000; // lines of ~100 bytes: over 1 MB, where a pipe holds well under 300 KB
const floodGate = (after) =>
  MINIMAL.replace(
    '        run: echo alpha-ran\n',
    `        run: |\n          seq -f 'flood-%06.0f ${'x'.repeat(86)}' 1 ${FLOOD}\n          ${after.join('\n          ')}\n`
  );

// Run the script and read nothing until it has either exited or had a second
// and a half since its first output. `started` runs at that first output.
async function slowlyRead(args, { extraEnv = {}, started = () => {} } = {}) {
  const child = spawn(GATES, args, { cwd: ROOT, env: { ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const closed = new Promise((resolve) => child.once('close', resolve));
  const streams = [child.stdout, child.stderr];
  const got = [[], []];
  // Read one chunk, then stop. The listener stays on, so nothing is lost here: what is missing
  // at the end was never written.
  const first = streams.map(
    (s, i) =>
      new Promise((resolve) => {
        s.on('data', (chunk) => got[i].push(chunk));
        s.once('data', () => resolve(s.pause()));
      })
  );
  await Promise.race([exited, ...first]);
  await started(child);
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 1500))]);
  for (const s of streams) s.resume();
  const code = await closed;
  const [stdout, stderr] = got.map((chunks) => Buffer.concat(chunks).toString());
  return { code, stdout, stderr };
}
const floodLines = (text) => (text.match(/^flood-\d{6} x+$/gm) || []).length;

const longList = () => {
  const steps = Array.from({ length: FLOOD }, (_, i) => `          echo line-${i} ${'x'.repeat(80)}`).join('\n');
  return scratch('slow-list.yml', MINIMAL.replace('        run: echo alpha-ran\n', `        run: |\n${steps}\n`));
};

test('a slow reader gets all of --list, and exit 0', async () => {
  const r = await slowlyRead(['--list', '--workflow', longList()]);
  assert.equal(r.code, 0);
  assert.match(r.stdout.slice(-200), /\d+ gate\(s\); \d+ cannot run here \(see --list --unrunnable\)\.\n$/, 'the end of --list is missing');
  assert.ok(r.stdout.length > 1_000_000, `the list is too small to overfill a pipe: ${r.stdout.length} bytes`);
});

test('a slow reader gets all of a run, with each exit code unchanged', async () => {
  const mac = '  beta:\n    runs-on: macos-latest\n    steps:\n      - name: mac gate\n        run: echo never\n';
  for (const [name, text, want] of [
    ['green', floodGate(['exit 0']), 0],
    ['red', floodGate(['exit 7']), 1],
    ['partial', floodGate(['exit 0']) + mac, 3],
  ]) {
    const r = await slowlyRead(['--workflow', scratch(`slow-${name}.yml`, text)]);
    assert.equal(r.code, want, `${name}: wrong exit code\n${r.stderr}`);
    assert.equal(floodLines(r.stdout), FLOOD, `${name}: the gate's own output was cut`);
    assert.match(r.stdout.slice(-500), /\nsummary: \/\S+\n$/, `${name}: the end of the run is missing`);
  }
});

test('a slow reader gets all of a usage error, and exit 2', async () => {
  // The error names every job the workflow has, so many jobs make it long.
  const jobs = Array.from({ length: 6000 }, (_, i) => `  job-${i}-${'x'.repeat(180)}:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ${i}\n`);
  const file = scratch('slow-usage.yml', `name: scratch\non: [push]\njobs:\n${jobs.join('')}`);
  const r = await slowlyRead(['--job', 'no-such-job', '--workflow', file]);
  assert.equal(r.code, 2);
  assert.match(r.stderr.slice(-300), /job-5999-x+\n$/, 'the end of the error is missing');
  assert.ok(r.stderr.length > 1_000_000, `the error is too small to overfill a pipe: ${r.stderr.length} bytes`);
});

test('a slow reader gets what a run printed before it crashed, and exit 1', async () => {
  // The second gate's log cannot be opened: the first one removed the directory.
  const box = path.join(tmp, 'slow-crash-logs');
  const file = scratch('slow-crash.yml', `${floodGate([`rm -r '${box}'`])}      - name: second gate\n        run: echo never\n`);
  const r = await slowlyRead(['--workflow', file], { extraEnv: { GATES_LOG_DIR: box } });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /ENOENT/, 'the crash did not say why');
  assert.equal(floodLines(r.stdout), FLOOD, "the first gate's output was cut");
  assert.match(r.stdout, /=== RUN {3}alpha :: second gate/, 'the last thing printed before the crash is missing');
});

test('a slow reader gets what a run printed before a signal, and nothing runs after it', async () => {
  const mark = path.join(tmp, 'slow-signal-flooded');
  const told = path.join(tmp, 'slow-signal-told');
  // A signal to the whole group can end the step before the script has read its own, and the script then rightly goes on
  // to the next gate for a moment. So the script is signalled first, and the group once the step, which outlives one
  // signal, has been told by the script: from there on nothing may start.
  const step = [`trap "trap - TERM; touch '${told}'" TERM`, `touch '${mark}'`, 'for i in $(seq 600); do sleep 0.1; done'];
  const file = scratch('slow-signal.yml', `${floodGate(step)}      - name: second gate\n        run: echo never\n`);
  const r = await slowlyRead(['--workflow', file], {
    started: async (child) => {
      const seen = async (what, why) => {
        const deadline = Date.now() + 30_000;
        while (!fs.existsSync(what)) {
          assert.ok(Date.now() < deadline, why);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      };
      await seen(mark, 'the step never finished printing');
      process.kill(child.pid, 'SIGTERM');
      await seen(told, 'the script never passed the signal on to its step');
      process.kill(-child.pid, 'SIGTERM');
    },
  });
  assert.equal(r.code, 128 + os.constants.signals.SIGTERM);
  assert.equal(floodLines(r.stdout), FLOOD, 'the output before the signal was cut');
  assert.doesNotMatch(r.stdout, /second gate/, 'the run went on to the next gate after the signal');
});

test('a reader that goes away does not hang the script or change its exit code', async () => {
  const child = spawn(GATES, ['--list', '--workflow', longList()], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'ignore'] });
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
  await new Promise((resolve) => child.stdout.once('readable', resolve));
  child.stdout.destroy();
  const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
  assert.deepEqual(await exited, { code: 0, signal: null });
  clearTimeout(timer);
});
