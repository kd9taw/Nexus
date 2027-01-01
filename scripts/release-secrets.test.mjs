// Tests for .github/workflows/release.yml: no step that builds or runs third-party code can
// see a secret.
//
// WHY. The release compiles and runs code nobody here wrote: FFTW and Hamlib from their
// release tarballs, every crates.io build script and proc macro, npm's install scripts, the
// AppImage tooling. Until this file existed it did so in the same steps that held the updater
// signing key, the Apple notarization key and the ClubLog key, with the Apple signing identity
// already unlocked in a keychain, so a tampered tarball or dependency could read a key straight
// out of its own environment. The operator's ruling (2026-09-29): third-party builds run before
// the key is loaded, and the key only touches the finished installer. This file holds that down.
//
// WHAT IT CHECKS, all of it read out of the workflow at run time:
//   1. No secret sits in a workflow- or job-level `env:`. Those reach every step of the job,
//      the actions and the builds included.
//   2. SEEN below is the complete list of which step sees which secret's value, and no step
//      that builds or runs third-party code sees one, except CLUBLOG_API_KEY in the steps that
//      compile it into the app (see COMPILED_IN).
//   3. No third-party step runs while the Apple signing identity is in a keychain: it is
//      imported after every build and deleted once the bundle is signed.
//   4. A step that holds a secret does not hand it on through $GITHUB_ENV or $GITHUB_OUTPUT.
//   5. No JOB that builds or runs third-party code holds a signing secret, whichever of its steps
//      holds it: the updater key signs the Windows and Linux installers in a job of its own, on a
//      runner that builds nothing. macOS is the one exception (see SIGNS_IN_BUNDLER).
//   6. Every artifact a job downloads is uploaded by a job it needs, so splitting a job cannot
//      leave a later step reading a file nothing hands it. And it is downloaded by its exact
//      name, never by a pattern or merged with others: any job in the run holds a token that can
//      upload an artifact, and the builds run third-party code, so a pattern would take in
//      whatever such code uploaded under a matching name and smoke or publish it.
//   7. The updater signing step's script, run against a stand-in signer, signs both installers
//      and refuses every signature a client would reject (see "The signing step's own checks").
//
// WHAT IT CANNOT CHECK. Step scoping keeps a key out of a build's environment. It is not a
// boundary against code that sets out to find the key: a hosted runner is handed the secrets
// its job references when the job starts, and every step on it has passwordless sudo, which is
// how the tj-actions/changed-files compromise (March 2025) read secrets out of the runner's
// memory. Only a separate job, on a separate machine, is that boundary. Nor can a test over the
// YAML see inside the scripts a step runs: a step counts as third-party by the commands it
// names, listed in THIRD_PARTY.
//
// Every "no violation" here is paired with a planted violation that MUST be reported, so a
// reader that stopped seeing steps cannot pass by seeing nothing.
//
// Run: node --test scripts/release-secrets.test.mjs
// RELEASE_WORKFLOW=<path> reads a different copy of the workflow.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOW =
  process.env.RELEASE_WORKFLOW || path.join(ROOT, '.github', 'workflows', 'release.yml');
const TEXT = fs.readFileSync(WORKFLOW, 'utf8');
// BUILD_LINUX=<path> reads a different copy of scripts/build-linux.sh (the pinned-download checks).
const BUILD_LINUX = process.env.BUILD_LINUX || path.join(ROOT, 'scripts', 'build-linux.sh');
// CI_WORKFLOW and DOCKERFILE_PI do the same for ci.yml and scripts/Dockerfile.pi, which the pinned-download
// checks read too: ci.yml gates every push, and Dockerfile.pi builds the Pi packages that ship.
const CI_WORKFLOW = process.env.CI_WORKFLOW || path.join(ROOT, '.github', 'workflows', 'ci.yml');
const DOCKERFILE_PI = process.env.DOCKERFILE_PI || path.join(ROOT, 'scripts', 'Dockerfile.pi');
// STREET_MAPS_WORKFLOW does the same for street-maps.yml, whose bucket job holds a write token for the
// street-map host and runs what it downloads.
const STREET_MAPS_WORKFLOW = process.env.STREET_MAPS_WORKFLOW || path.join(ROOT, '.github', 'workflows', 'street-maps.yml');

// Which step sees which secret's VALUE: every one of them, so this table is the map. A presence
// test (`secrets.X != ''`, which the Verify steps use to decide whether a signature is required)
// hands a step one bit rather than the key, and is not listed.
const DEEPCW = 'Stage the DeepCW model (not committed — AGPL-3.0 (c) e04)';
const IMPORT = 'Import the signing certificate into an ephemeral keychain';
const BUNDLE = 'Bundle, sign and notarize the DMG';
const SIGN_STEP = 'Sign the NSIS installer and the AppImage';
const SIGN = [
  ['sign-updaters', SIGN_STEP],
  ['macos', BUNDLE],
];
const SEEN = {
  TAURI_SIGNING_PRIVATE_KEY: SIGN,
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD: SIGN,
  APPLE_CERTIFICATE: [['macos', IMPORT]],
  APPLE_CERTIFICATE_PASSWORD: [['macos', IMPORT]],
  APPLE_API_KEY_ID: [['macos', BUNDLE]],
  APPLE_API_ISSUER_ID: [['macos', BUNDLE]],
  APPLE_API_KEY_CONTENT: [['macos', BUNDLE]],
  // The step that compiles the key in, one per official build (the Linux and Pi rows since #388);
  // COMPILED_IN lets such a step be third-party.
  CLUBLOG_API_KEY: [
    ['linux-x86', 'Build .deb + AppImage'],
    ['windows', 'Cross-build the NSIS installer'],
    ['macos', 'Compile the app'],
    ['pi', 'Build .deb in a debian:${{ matrix.base }} container'],
  ],
  // `${{ github.token }}`: read-only in the build jobs, contents: write in the two publish jobs.
  GITHUB_TOKEN: [
    ['ci-evidence', 'Require a completed, successful ci.yml run on this exact commit'],
    ['linux-x86', DEEPCW],
    ['windows', DEEPCW],
    ['macos', DEEPCW],
    ['pi', DEEPCW],
    ['publish', 'Create the GitHub Release'],
    ['publish', 'Hand off to the downstream publish (SourceForge + site)'],
    ['publish-pi', 'Upload to the release + extend SHA256SUMS'],
  ],
};

// The one exception to "a third-party step sees no secret". CLUBLOG_API_KEY is baked into the
// binary by option_env! (src-tauri/src/lib.rs, crates/propagation/src/live/dxped.rs), so the
// cargo run that compiles Nexus has to see it, and that same run compiles every crates.io build
// script and proc macro. The key can be read out of any shipped binary anyway, so a build that
// reads it learns nothing a download does not. No signing secret gets this exception. Another
// key compiled in by option_env! joins this set in the change that wires it, not before.
const COMPILED_IN = new Set(['CLUBLOG_API_KEY']);

// Rule 5's exception. Apple's codesign and notarization run inside tauri's bundler, which makes
// and signs the macOS updater tarball in the same run, so the macOS job cannot hand its keys to a
// job of its own. It keeps them at step scope instead: every compile first, the certificate
// imported after the last build, the keychain deleted once the bundle is signed (rule 3).
//
// The job is a matrix of two legs, Apple Silicon and Intel (operator decision and credential
// approval, 2026-10-27: the Intel build uses the same secrets in the same steps as the Apple
// Silicon one). Each leg runs every step of the job, so every `macos` row in SEEN, and every rule
// here, holds for both legs at once; MACOS_LEGS below holds the matrix to exactly those two, so a
// third runner holding these keys is a change to this file, not only to the workflow.
const SIGNS_IN_BUNDLER = new Set(['macos']);
const MACOS_LEGS = [
  { runner: 'macos-15', target: 'aarch64-apple-darwin' },
  { runner: 'macos-15-intel', target: 'x86_64-apple-darwin' },
];

// Every secret but these is signing-grade for rule 5: the compiled-in keys, and the job token
// (read-only in the build jobs).
const signingGrade = (secret) => !COMPILED_IN.has(secret) && secret !== 'GITHUB_TOKEN';

// GitHub's own checkout and artifact actions. They are the platform the runner already is, so they
// do not make a JOB third-party for rule 5; a step running one is still never handed a secret.
const PLATFORM = /^actions\/(?:checkout|download-artifact|upload-artifact)@/;

// What makes a step third-party: code nobody here wrote runs in it. Matched against the step's
// commands with its shell comment lines removed. A `uses:` step always counts, because an
// action's code lives in another repository. `cargo tauri bundle` and `cargo tauri signer` are
// deliberately absent: they are the two tauri-cli commands a keyed step runs, and neither
// compiles anything (tauri-cli 2.11.5, src/bundle.rs and src/signer/sign.rs).
// A script counts where it is RUN (at a command position), not where an echo names it.
const RUNS = String.raw`(?:^|[;&|(]|\s)(?:bash\s+|sh\s+)?(?:\.\/)?`;
const THIRD_PARTY = [
  [new RegExp(`${RUNS}scripts/build-(?:linux|windows-cross)\\.sh\\b`, 'm'), 'a platform build script (native libraries, npm, crates.io, the bundler)'],
  [new RegExp(`${RUNS}scripts/fetch-hamlib-unix\\.sh\\b`, 'm'), 'the Hamlib build (configure and make from its release tarball)'],
  [new RegExp(`${RUNS}scripts/fetch-fftw-macos\\.sh\\b`, 'm'), 'the FFTW build (configure and make from its release tarball)'],
  [/\bcargo\s+(?:build|check|clippy|install|run|rustc|test)\b/, 'cargo compiling crates.io code'],
  [/\bcargo\s+tauri\s+(?:build|dev)\b/, '`cargo tauri build` (every crate, and the UI build)'],
  [/\bnpm\s+(?:--prefix\s+\S+\s+)?(?:ci|exec|i|install|run|test)\b|\bnpx\s/, 'npm'],
  [/\bdocker\s+(?:buildx\s+)?build\b/, 'a container build'],
  [/\bbrew\s+install\b/, 'Homebrew'],
  [/\bapt(?:-get)?\s+install\b/, 'apt (package scripts run as root)'],
  [/\bpip3?\s+install\b|\bpython3?\s+-m\s+pip\s+install\b/, 'pip'],
  [/(?:^|[\s;&|(])\.\/configure\b|(?:^|[\s;&|(])make(?:\s|$)/m, 'configure and make'],
  [/--appimage-extract\b/, 'the AppImage runtime'],
  [/\brigctld"?\s+--version\b/, 'rigctld (built from the Hamlib tarball)'],
  [/\bjava\s+-jar\b/, 'a downloaded jar'],
  [/\bcurl\b[^\n]*\|\s*(?:ba)?sh\b/, 'a downloaded install script'],
  [new RegExp(`${RUNS}scripts/build-freedv-helper\\.sh\\b`, 'm'), 'the FreeDV helper build (rade_c and Opus from vendor/)'],
  [new RegExp(`${RUNS}scripts/check-freedv-package\\.sh\\b`, 'm'), 'the FreeDV helper, started'],
];

function thirdParty(step) {
  if (step.uses) return `the action ${step.uses}`;
  const code = (step.run ?? '')
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');
  for (const [re, what] of THIRD_PARTY) if (re.test(code)) return what;
  return null;
}

// A reader for the YAML this repo's workflows are written in: block mappings, block sequences,
// `|` and `>` block scalars, one-line plain or quoted values. Anything else is refused by line
// number rather than guessed at (tabs, anchors and aliases, a flow collection or a quoted value
// that runs onto the next line), because a line it misplaced is a secret it could file under the
// wrong step. Every line it reads becomes one entry: a path (`jobs.windows.steps.3.env.X`), the
// value, and the line number.
function readWorkflow(text, file = path.basename(WORKFLOW)) {
  const lines = text.split('\n');
  const entries = [];
  const items = []; // { job, index, line } for each step item, to check attribution
  const stack = []; // { indent, label, items }
  const refuse = (n, why) => {
    throw new Error(`${file}:${n + 1}: ${why} — this reader does not model it\n  ${lines[n]}`);
  };
  const scalar = (n, value) => {
    if (/^[&*]/.test(value)) refuse(n, 'a YAML anchor or alias');
    if (/^[[{]/.test(value) && !/[\]}]\s*(?:#.*)?$/.test(value)) refuse(n, 'a flow collection that continues');
    if (/^"/.test(value) && !/^"(?:[^"\\]|\\.)*"\s*(?:#.*)?$/.test(value)) refuse(n, 'a quoted value that continues');
    if (/^'/.test(value) && !/^'(?:[^']|'')*'\s*(?:#.*)?$/.test(value)) refuse(n, 'a quoted value that continues');
    return value;
  };
  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n];
    if (/^\s*$/.test(raw)) continue;
    if (/^ *\t/.test(raw)) refuse(n, 'a tab in the indentation');
    if (/^\s*#/.test(raw)) {
      entries.push({ path: ['#'], value: raw, line: n + 1 });
      continue;
    }
    let col = raw.match(/^ */)[0].length;
    let body = raw.slice(col);
    const dash = body.match(/^-( +)/);
    if (dash) {
      while (stack.length && stack.at(-1).indent >= col) stack.pop();
      const parent = stack.at(-1);
      if (!parent) refuse(n, 'a sequence item outside any mapping');
      const index = parent.items++;
      stack.push({ indent: col, label: String(index), items: 0 });
      if (stack.length === 4 && stack[0].label === 'jobs' && stack[2].label === 'steps') {
        items.push({ job: stack[1].label, index, line: n + 1 });
      }
      col += 1 + dash[1].length;
      body = body.slice(1 + dash[1].length);
      if (!/^[A-Za-z0-9_.-]+:(?: |$)/.test(body)) {
        entries.push({ path: stack.map((f) => f.label), value: scalar(n, body), line: n + 1 });
        continue;
      }
    } else if (body === '-') {
      refuse(n, 'a bare sequence dash');
    }
    const kv = body.match(/^([A-Za-z0-9_.-]+):(?: +(.*))?$/);
    if (!kv) refuse(n, 'a line that is not `key:`, `key: value` or `- item`');
    if (kv[1] === '<<') refuse(n, 'a YAML merge key');
    while (stack.length && stack.at(-1).indent >= col) stack.pop();
    stack.push({ indent: col, label: kv[1], items: 0 });
    const pathHere = stack.map((f) => f.label);
    const value = (kv[2] ?? '').trimEnd();
    if (/^[|>][-+]?[0-9]?\s*(?:#.*)?$/.test(value)) {
      const block = [];
      while (n + 1 < lines.length) {
        const next = lines[n + 1];
        if (!/^\s*$/.test(next) && next.match(/^ */)[0].length <= col) break;
        block.push(next);
        n++;
      }
      entries.push({ path: pathHere, value: block.join('\n'), line: n + 1 - block.length });
    } else if (value !== '' && !/^#/.test(value)) {
      // A plain scalar ends where ` #` starts a comment (`uses: x@<sha>  # master, 2026-09-12`).
      // The comment is filed as one, so the accounting of secret expressions still sees it.
      const plain = !/^["'[{|>&*]/.test(value) && value.match(/^(.*?)\s+(#.*)$/);
      if (plain) entries.push({ path: ['#'], value: plain[2], line: n + 1 });
      entries.push({ path: pathHere, value: scalar(n, plain ? plain[1] : value), line: n + 1 });
    }
  }
  return model(entries, items);
}

// Every `${{ … }}` that names a secret or the job token, classified. A plain `secrets.NAME` (or
// `github.token`) hands the value over; `secrets.NAME != ''` hands over one bit. Anything else
// that mentions them (`toJSON(secrets)`, a format() of one, `secrets[...]`) is not something this
// test can reason about and is reported as such.
const EXPR = /\$\{\{([\s\S]*?)\}\}/g;
const MENTIONS = /\bsecrets\b|\bgithub\.token\b/;
function refsIn(value) {
  const out = [];
  for (const [, expr] of value.matchAll(EXPR)) {
    if (!MENTIONS.test(expr)) continue;
    let m;
    if ((m = expr.match(/^\s*secrets\.([A-Za-z_][A-Za-z0-9_]*)\s*$/))) out.push({ secret: m[1], kind: 'value', expr });
    else if (/^\s*github\.token\s*$/.test(expr)) out.push({ secret: 'GITHUB_TOKEN', kind: 'value', expr });
    else if ((m = expr.match(/^\s*secrets\.([A-Za-z_][A-Za-z0-9_]*)\s*[!=]=\s*''\s*$/))) out.push({ secret: m[1], kind: 'presence', expr });
    else out.push({ secret: null, kind: 'unclassified', expr });
  }
  return out;
}

function model(entries, items) {
  const jobs = new Map();
  const job = (id) => {
    if (!jobs.has(id)) jobs.set(id, { id, steps: [], refs: [], needs: [] });
    return jobs.get(id);
  };
  const workflowRefs = [];
  const refs = [];
  for (const e of entries) {
    const [a, b, c, d, f, g] = e.path;
    if (a === 'jobs' && b !== undefined) {
      const j = job(b);
      // `needs: x`, `needs: [x, y]`, or a block list of them.
      if (c === 'needs') j.needs = [...(j.needs ?? []), ...e.value.replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean)];
      if (c === 'steps' && d !== undefined) {
        const s = (j.steps[Number(d)] ??= { index: Number(d), env: new Map(), with: new Map(), entries: [] });
        s.entries.push(e);
        if (f === 'env' && g !== undefined) s.env.set(g, e.value);
        else if (f === 'with' && g !== undefined) s.with.set(g, e.value);
        else if (['name', 'uses', 'run'].includes(f) && g === undefined) s[f] = e.value;
      }
    }
    for (const r of refsIn(e.value)) {
      const ref = { ...r, path: e.path, line: e.line };
      refs.push(ref);
      if (a === '#') ref.scope = 'comment';
      else if (a === 'env' && c === undefined) ref.scope = 'workflow';
      else if (a === 'jobs' && c === 'env' && d !== undefined && f === undefined) ref.scope = 'job';
      else if (a === 'jobs' && c === 'steps' && ['env', 'with', 'run'].includes(f)) ref.scope = 'step';
      else ref.scope = 'elsewhere';
      if (ref.scope === 'workflow') workflowRefs.push(ref);
      if (ref.scope === 'job') job(b).refs.push(ref);
      if (ref.scope === 'step') job(b).steps[Number(d)].refs = [...(job(b).steps[Number(d)].refs ?? []), ref];
    }
  }
  for (const j of jobs.values()) {
    for (const s of j.steps) {
      if (!s) continue;
      s.label = s.name ?? s.uses ?? `step ${s.index}`;
      // What the step can read: the workflow's env, its job's env, and its own env/with/run.
      s.sees = new Set(
        [...workflowRefs, ...j.refs, ...(s.refs ?? [])]
          .filter((r) => r.kind === 'value')
          .map((r) => r.secret),
      );
    }
  }
  return { jobs, refs, entries, items };
}

function violations(wf) {
  const v = [];
  const step = (jobId, name) => wf.jobs.get(jobId)?.steps.find((s) => s?.name === name);
  for (const r of wf.refs) {
    const at = `line ${r.line} (${r.path.join('.')})`;
    if (r.scope === 'comment') continue;
    if (r.kind === 'unclassified') {
      v.push(`${at}: \`\${{${r.expr}}}\` uses a secret in a way this test cannot classify; pass it as a plain \${{ secrets.NAME }} in the env of the step that needs it`);
    } else if (r.kind === 'value' && r.scope === 'workflow') {
      v.push(`${at}: ${r.secret} in the workflow-level env reaches every step of every job; scope it to the step that uses it`);
    } else if (r.kind === 'value' && r.scope === 'job') {
      v.push(`${at}: ${r.secret} in job ${r.path[1]}'s env reaches every step of it, the third-party builds included; scope it to the step that uses it`);
    } else if (r.scope === 'elsewhere') {
      v.push(`${at}: a secret outside any env, with or run, where this test cannot say who reads it`);
    }
  }
  for (const j of wf.jobs.values()) {
    for (const s of j.steps) {
      if (!s) continue;
      const tp = thirdParty(s);
      for (const secret of s.sees) {
        const listed = (SEEN[secret] ?? []).some(([jid, name]) => jid === j.id && name === s.name);
        if (tp && !(COMPILED_IN.has(secret) && listed)) {
          v.push(`job ${j.id}, step "${s.label}": ${tp} runs in a step that is handed ${secret}`);
        } else if (!listed) {
          v.push(`job ${j.id}, step "${s.label}": sees ${secret}, which SEEN does not list for it`);
        }
      }
      // A key re-exported to $GITHUB_ENV or $GITHUB_OUTPUT reaches every later step.
      const held = [...s.env].filter(([, value]) => refsIn(value).some((r) => r.kind === 'value')).map(([k]) => k);
      for (const line of (s.run ?? '').split('\n')) {
        if (!/GITHUB_(?:ENV|OUTPUT|PATH|STEP_SUMMARY)/.test(line)) continue;
        const named = held.find((k) => new RegExp(`\\$\\{?${k}\\b`).test(line));
        if (named || refsIn(line).some((r) => r.kind === 'value')) {
          v.push(`job ${j.id}, step "${s.label}": writes ${named ?? 'a secret'} where the steps after it can read it`);
        }
      }
    }
    // Persistent signing state: an identity imported into a keychain stays usable by every later
    // step until the keychain is deleted, whatever each step's env says.
    let open = null;
    for (const s of j.steps) {
      if (!s) continue;
      const run = s.run ?? '';
      if (/\bsecurity\s+(?:create-keychain|import)\b/.test(run)) {
        open = s;
      } else if (open && thirdParty(s)) {
        v.push(`job ${j.id}, step "${s.label}": ${thirdParty(s)} runs while the signing identity imported by "${open.label}" is still in a keychain`);
      }
      if (/\bsecurity\s+delete-keychain\b/.test(run)) open = null;
    }
    // Rule 5. Step scoping keeps a key out of a build's environment, but code in any step of a job
    // can reach every secret the job references (see WHAT IT CANNOT CHECK), so a job that runs
    // third-party code must not reference a signing secret at all.
    if (!SIGNS_IN_BUNDLER.has(j.id)) {
      const foreign = j.steps.find((s) => s && !PLATFORM.test(s.uses ?? '') && thirdParty(s));
      for (const s of foreign ? j.steps : []) {
        for (const secret of s ? [...s.sees].filter(signingGrade) : []) {
          v.push(`job ${j.id}: step "${s.label}" holds ${secret} on a runner that also runs third-party code (step "${foreign.label}": ${thirdParty(foreign)}); sign in a job that builds nothing`);
        }
      }
    }
  }
  // Rule 6. Every artifact a job downloads comes from a job it needs, directly or through another.
  // A named download of an artifact nothing upstream uploads fails the run; a PATTERN that matches
  // nothing succeeds and leaves the next step without its files, which is the quiet one.
  const uploads = [];
  for (const j of wf.jobs.values()) {
    for (const s of j.steps) {
      if (s && /^actions\/upload-artifact@/.test(s.uses ?? '') && s.with.has('name')) uploads.push({ job: j.id, name: s.with.get('name') });
    }
  }
  const upstream = (id, seen = new Set()) => {
    for (const n of wf.jobs.get(id)?.needs ?? []) if (!seen.has(n)) upstream(n, seen.add(n));
    return seen;
  };
  // An upload named with an expression (`nexus-pi-${{ matrix.base }}`) is one artifact per value,
  // and a download named with one (`nexus-macos-${{ matrix.suffix }}`) is one artifact per leg.
  const EXPR_IN_NAME = /\$\{\{[^}]*\}\}/g;
  const named = (p) => new RegExp(`^${p.split(EXPR_IN_NAME).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`);
  for (const j of wf.jobs.values()) {
    const needed = upstream(j.id);
    for (const s of j.steps) {
      if (!s || !/^actions\/download-artifact@/.test(s.uses ?? '')) continue;
      if (s.with.has('pattern') || s.with.has('merge-multiple')) {
        v.push(`job ${j.id}, step "${s.label}": downloads by pattern; name the one artifact it reads, since any job can upload one a pattern matches`);
        continue;
      }
      const want = s.with.get('name');
      if (!want) {
        v.push(`job ${j.id}, step "${s.label}": downloads every artifact of the run; name the ones it reads`);
        continue;
      }
      const from = uploads.filter((u) => named(u.name).test(want.replace(EXPR_IN_NAME, 'X')));
      if (!from.length) v.push(`job ${j.id}, step "${s.label}": downloads "${want}", which no job uploads`);
      else if (!from.some((u) => needed.has(u.job))) {
        v.push(`job ${j.id}, step "${s.label}": downloads "${want}" from job ${[...new Set(from.map((u) => u.job))].join(', ')}, which job ${j.id} does not need`);
      }
    }
  }
  // The table itself: a stale row is a map that lies.
  for (const [secret, rows] of Object.entries(SEEN)) {
    for (const [jid, name] of rows) {
      const s = step(jid, name);
      if (!s) v.push(`SEEN lists ${secret} for job ${jid}, step "${name}", which does not exist`);
      else if (!s.sees.has(secret)) v.push(`SEEN lists ${secret} for job ${jid}, step "${name}", which does not use it`);
    }
  }
  return v;
}

const WF = readWorkflow(TEXT);
const findStep = (wf, jobId, name) => {
  const s = wf.jobs.get(jobId)?.steps.find((x) => x?.name === name);
  assert.ok(s, `no step "${name}" in job ${jobId}`);
  return s;
};
// Replace text that must occur exactly once: a planted violation that silently matched nothing,
// or matched a second copy of the same block in another job, would test nothing.
function plant(text, from, to) {
  const n = text.split(from).length - 1;
  assert.equal(n, 1, `the anchor for this plant occurs ${n} times, not once:\n${from}`);
  return text.replace(from, to);
}
const reported = (text, needle) => {
  const v = violations(readWorkflow(text));
  assert.ok(
    v.some((x) => x.includes(needle)),
    `a planted violation was not reported. Expected a line containing:\n  ${needle}\ngot:\n  ${v.join('\n  ') || '(nothing)'}`,
  );
};

test('the reader accounts for every step and every secret reference in the workflow', () => {
  // Every secret expression in the raw text, found by a regex that knows nothing of YAML, has to
  // be one the reader filed somewhere. A line the reader skipped would make these differ.
  const raw = [...TEXT.matchAll(EXPR)].filter(([, e]) => MENTIONS.test(e)).length;
  assert.ok(raw > 0, 'the workflow names no secret at all; the test is reading the wrong file');
  assert.equal(WF.refs.length, raw, 'the reader filed a different number of secret expressions than the file holds');
  // Every step item, counted the same way (a step is a mapping, so its item opens with a key; a
  // block-style `needs:` list would not), and every entry of a step inside that step's lines.
  const itemLines = TEXT.match(/^ {6}- [A-Za-z0-9_-]+:/gm)?.length ?? 0;
  assert.equal(WF.items.length, itemLines, 'the reader found a different number of steps than the file has');
  for (const j of WF.jobs.values()) {
    const mine = WF.items.filter((i) => i.job === j.id);
    for (const [k, s] of j.steps.entries()) {
      assert.ok(s, `job ${j.id} has a hole at step ${k}`);
      const from = mine[k].line;
      const to = mine[k + 1]?.line ?? Infinity;
      for (const e of s.entries) {
        assert.ok(e.line >= from && e.line < to, `job ${j.id}: line ${e.line} was filed under step ${k}, which spans ${from}..${to}`);
      }
    }
  }
});

test('the build steps are recognised as third-party, and the signing steps are not', () => {
  // The positive control for THIRD_PARTY: a classifier that recognised nothing would find no
  // third-party step holding a secret, and the test below would pass on any workflow.
  const builds = [
    ['linux-x86', 'Build .deb + AppImage'],
    ['linux-x86', 'Verify artifacts'],
    ['windows', 'Cross-build FFTW + libtempo modem exes'],
    ['windows', 'Cross-build the NSIS installer'],
    ['windows', 'Verify installer'],
    ['macos', 'Install build dependencies'],
    ['macos', 'Build FFTW from source for the app\'s minimum macOS'],
    ['macos', 'Build the web UI'],
    ['macos', 'Stage Hamlib (bundled rigctld — no brew install for the user)'],
    ['macos', 'Stage the FreeDV helper (nexus-radev2)'],
    ['macos', 'Compile the app'],
    ['macos', 'Verify the artifacts'],
    ['pi', 'Build .deb in a debian:${{ matrix.base }} container'],
    ['updater-signer', 'Install tauri-cli'],
  ];
  for (const [j, name] of builds) {
    assert.ok(thirdParty(findStep(WF, j, name)), `job ${j}, step "${name}" is not recognised as third-party`);
  }
  const keyed = [...SIGN, ['macos', IMPORT], ['macos', 'Sign the bundled Hamlib binaries']];
  for (const [j, name] of keyed) {
    const why = thirdParty(findStep(WF, j, name));
    assert.equal(why, null, `job ${j}, step "${name}" holds a signing secret and runs ${why}`);
  }
});

// The macOS job's legs, read out of the workflow: `strategy.matrix.include` items, field by field.
function matrixLegs(wf, jobId) {
  const legs = [];
  for (const e of wf.entries) {
    const [a, b, c, d, f, g, h] = e.path;
    if (a !== 'jobs' || b !== jobId || c !== 'strategy' || d !== 'matrix' || f !== 'include' || g === undefined || h === undefined) continue;
    (legs[Number(g)] ??= {})[h] = e.value.replace(/\s+#.*$/, '');
  }
  return legs;
}

test('the macOS job that holds the Apple keys runs on exactly the two approved legs', () => {
  const legs = matrixLegs(WF, 'macos').map(({ runner, target }) => ({ runner, target }));
  assert.deepEqual(legs, MACOS_LEGS);
  // Every leg-dependent value the job uses comes from the matrix, so neither leg can pick a
  // runner or a target the table above does not name.
  const job = WF.entries.filter((e) => e.path[0] === 'jobs' && e.path[1] === 'macos' && e.path[2] === 'runs-on');
  assert.deepEqual(job.map((e) => e.value), ['${{ matrix.runner }}']);
  // Positive control: a third leg planted in the workflow is seen.
  const planted = plant(
    TEXT,
    '            suffix: x64        # Nexus_<ver>_x64.dmg, matching the Windows _x64-setup.exe\n',
    '            suffix: x64        # Nexus_<ver>_x64.dmg, matching the Windows _x64-setup.exe\n' +
      '          - label: Other\n            runner: self-hosted\n            target: x86_64-apple-darwin\n',
  );
  assert.equal(matrixLegs(readWorkflow(planted), 'macos').length, 3);
});

// The macOS app links Homebrew gcc's static runtime, whose objects are built for the runner's macOS,
// not the app's minimum. The one check on it is what those objects import, held to the reviewed list
// by scripts/check-macho-bundle.mjs --archive, before signing. A report that greps the build log for
// the linker's "built for newer" warning can never fire (rustc hides a successful link's output) and
// printed a false all-clear, so it must not come back. Returns what is wrong; empty when it holds.
const PRESIGN_CHECK = 'Check every Mach-O against the minimum macOS before signing';
const STATIC_RUNTIMES = ['libgfortran.a', 'libquadmath.a', 'libemutls_w.a'];
const IMPORT_LIST = 'scripts/macos-static-runtime-imports.txt';
function staticRuntimeGate(wf) {
  const bad = [];
  const steps = wf.jobs.get('macos')?.steps ?? [];
  const at = steps.findIndex((s) => s?.name === PRESIGN_CHECK);
  const code = (steps[at]?.run ?? '').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  if (at < 0) bad.push(`no step "${PRESIGN_CHECK}" in job macos`);
  if (!code.includes(`--imports ${IMPORT_LIST}`)) bad.push(`"${PRESIGN_CHECK}" does not hold the archives to ${IMPORT_LIST}`);
  for (const a of STATIC_RUNTIMES) {
    // `--archive "<dir>/lib.a"`, or `--archive "$("$fc" -print-file-name=lib.a)"`.
    const arg = new RegExp(`--archive "(?:[^"\\n]*|\\$\\("\\$fc" -print-file-name=)${a.replace('.', '\\.')}`);
    if (!arg.test(code)) bad.push(`"${PRESIGN_CHECK}" does not check ${a}`);
  }
  const imp = steps.findIndex((s) => s?.name === IMPORT);
  if (at >= 0 && !(imp > at)) bad.push(`"${PRESIGN_CHECK}" does not run before "${IMPORT}"`);
  if (!fs.existsSync(path.join(ROOT, IMPORT_LIST))) bad.push(`${IMPORT_LIST} is missing`);
  for (const j of wf.jobs.values()) {
    for (const s of j.steps) if (/built for newer/.test(s?.run ?? '')) bad.push(`job ${j.id}, step "${s.label}" reads the linker's "built for newer" warning, which rustc never shows`);
  }
  return bad;
}

test('the macOS job holds the static gcc runtime to the reviewed import list before signing', () => {
  assert.deepEqual(staticRuntimeGate(WF), []);
  // Positive controls: one archive dropped, the list swapped, and the dead log report put back.
  const dropped = plant(TEXT, ' --archive "$gcc_lib/libquadmath.a"', '');
  assert.deepEqual(staticRuntimeGate(readWorkflow(dropped)), [`"${PRESIGN_CHECK}" does not check libquadmath.a`]);
  const unlisted = plant(TEXT, `--imports ${IMPORT_LIST}`, '--imports /dev/null');
  assert.deepEqual(staticRuntimeGate(readWorkflow(unlisted)), [`"${PRESIGN_CHECK}" does not hold the archives to ${IMPORT_LIST}`]);
  const dead = plant(
    TEXT,
    '            --archive "$("$fc" -print-file-name=libemutls_w.a)"\n',
    '            --archive "$("$fc" -print-file-name=libemutls_w.a)"\n' +
      '          grep -c \'built for newer\' "$RUNNER_TEMP/compile.log" || true\n',
  );
  assert.deepEqual(staticRuntimeGate(readWorkflow(dead)), [
    `job macos, step "${PRESIGN_CHECK}" reads the linker's "built for newer" warning, which rustc never shows`,
  ]);
});

// Homebrew has stopped publishing Intel bottles of gcc and much of what it pulls in, so a plain
// `brew install gcc` on the Intel runner compiles GCC until the job's 6-hour limit. The macOS job
// installs gcc only as the bottle the import list above was reviewed against, by digest, poured
// with flags that cannot build from source, in a step with a short timeout. Returns what is wrong.
const DEPS = 'Install build dependencies';
const GCC_BOTTLES = [
  { arch: 'arm64', gcc_bottle: 'arm64_sequoia', gcc_bottle_sha256: '8c57a4e5c65c93b90b280e3e761833f946b5a7d186f2067d239af44b71c5a577' },
  { arch: 'x86_64', gcc_bottle: 'sequoia', gcc_bottle_sha256: 'd9c228e06901cfdc5c91b01f0119a56ea634ae3ed6504d15a3af03a65ae687f0' },
];
function pinnedToolchain(wf) {
  const bad = [];
  const legs = matrixLegs(wf, 'macos').map(({ arch, gcc_bottle, gcc_bottle_sha256 }) => ({ arch, gcc_bottle, gcc_bottle_sha256 }));
  if (JSON.stringify(legs) !== JSON.stringify(GCC_BOTTLES)) bad.push(`the macOS legs pin gcc bottles ${JSON.stringify(legs)}, not the reviewed ones`);
  const steps = wf.jobs.get('macos')?.steps ?? [];
  const deps = steps.find((s) => s?.name === DEPS);
  if (!deps) return [...bad, `no step "${DEPS}" in job macos`];
  const timeout = deps.entries.find((e) => e.path.length === 5 && e.path[4] === 'timeout-minutes')?.value;
  if (!(Number(timeout) > 0 && Number(timeout) <= 30)) bad.push(`"${DEPS}" has timeout-minutes ${timeout ?? '(none)'}, not 30 or less`);
  const code = (deps.run ?? '').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  if (!code.includes('/blobs/sha256:$GCC_BOTTLE_SHA256"') || !code.includes('echo "$GCC_BOTTLE_SHA256  $bottle" | shasum -a 256 -c -')) {
    bad.push(`"${DEPS}" does not fetch and check the gcc bottle by its pinned digest`);
  }
  for (const s of steps) {
    const run = (s?.run ?? '').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    for (const m of run.matchAll(/\bbrew\s+install\b[^\n]*/g)) {
      const pinned = s === deps && /--force-bottle\b/.test(m[0]) && /--ignore-dependencies\b/.test(m[0]) && /\s"\$bottle"$/.test(m[0]);
      if (!pinned) bad.push(`job macos, step "${s.label}": \`${m[0].trim()}\` can build from source`);
    }
  }
  return bad;
}

test('the macOS job installs gcc only as the reviewed bottle, and cannot spend hours building it', () => {
  assert.deepEqual(pinnedToolchain(WF), []);
  // Positive controls: another digest, no timeout, a formula installed by name, a pour that may build.
  const moved = plant(TEXT, 'gcc_bottle_sha256: d9c228e0', 'gcc_bottle_sha256: 3f961040');
  assert.match(pinnedToolchain(readWorkflow(moved)).join('\n'), /^the macOS legs pin gcc bottles .*"3f961040.*not the reviewed ones$/);
  const unbounded = plant(TEXT, `      - name: ${DEPS}\n        timeout-minutes: 30\n`, `      - name: ${DEPS}\n`);
  assert.deepEqual(pinnedToolchain(readWorkflow(unbounded)), [`"${DEPS}" has timeout-minutes (none), not 30 or less`]);
  const byName = plant(TEXT, '          set -euo pipefail\n          die() {', '          set -euo pipefail\n          brew install cmake ninja gcc boost\n          die() {');
  assert.deepEqual(pinnedToolchain(readWorkflow(byName)), [`job macos, step "${DEPS}": \`brew install cmake ninja gcc boost\` can build from source`]);
  const mayBuild = plant(TEXT, 'brew install --force-bottle --ignore-dependencies', 'brew install --ignore-dependencies');
  assert.deepEqual(pinnedToolchain(readWorkflow(mayBuild)), [
    `job macos, step "${DEPS}": \`brew install --ignore-dependencies "$bottle"\` can build from source`,
  ]);
});

// ci.yml's macos-imports job builds the Apple Silicon app to check its libSystem imports, and must
// pour the same gcc bottle release.yml's Apple Silicon leg ships with, or CI passes a runtime the
// release never links. Both pins are read out of the workflows. Returns what is wrong.
function ciGccBottleDrift(releaseWf, ciWf) {
  const leg = matrixLegs(releaseWf, 'macos').find((l) => l.arch === 'arm64');
  if (!leg) return ['release.yml has no arm64 macOS leg'];
  const deps = ciWf.jobs.get('macos-imports')?.steps.find((s) => s?.name === DEPS);
  if (!deps) return [`no step "${DEPS}" in ci.yml job macos-imports`];
  const bad = [];
  for (const [env, key] of [['GCC_BOTTLE', 'gcc_bottle'], ['GCC_BOTTLE_SHA256', 'gcc_bottle_sha256']]) {
    const ci = deps.env.get(env);
    if (ci !== leg[key]) bad.push(`ci.yml macos-imports pins ${env}=${ci ?? '(none)'}, release.yml's arm64 leg ${key}=${leg[key]}`);
  }
  return bad;
}

test("ci.yml's macos-imports pours the gcc bottle release.yml's Apple Silicon leg pins", () => {
  assert.deepEqual(ciGccBottleDrift(WF, CI_WF), []);
  // Positive controls: the digest moved in ci.yml alone, and the bottle tag moved in release.yml alone.
  const movedCi = plant(CI_TEXT, 'GCC_BOTTLE_SHA256: 8c57a4e5', 'GCC_BOTTLE_SHA256: 3f961040');
  assert.match(ciGccBottleDrift(WF, readWorkflow(movedCi, 'ci.yml')).join('\n'), /^ci\.yml macos-imports pins GCC_BOTTLE_SHA256=3f961040.*arm64 leg gcc_bottle_sha256=8c57a4e5/);
  const movedRelease = plant(TEXT, 'gcc_bottle: arm64_sequoia', 'gcc_bottle: arm64_tahoe');
  assert.deepEqual(ciGccBottleDrift(readWorkflow(movedRelease), CI_WF), [
    "ci.yml macos-imports pins GCC_BOTTLE=arm64_sequoia, release.yml's arm64 leg gcc_bottle=arm64_tahoe",
  ]);
});

test('release.yml: no step or job that builds or runs third-party code can see a secret', () => {
  const v = violations(WF);
  assert.deepEqual(v, [], `\n${v.join('\n')}\n`);
});

// The smoke jobs run the built app and install tools from Homebrew, and a runner is handed every
// secret its job references when the job starts, whether a step reads the value or only asks
// whether it is set (`secrets.X != ''` is evaluated on the runner). So no smoke job references a
// signing secret at all, not even to test for one: what the key decides, the build job enforces.
function smokeSigningRefs(wf) {
  return wf.refs
    .filter((r) => r.scope !== 'comment' && r.path[0] === 'jobs' && /^smoke-/.test(r.path[1] ?? '') && r.secret && signingGrade(r.secret))
    .map((r) => `job ${r.path[1]}, line ${r.line}: references ${r.secret}`);
}

test('no smoke job references a signing secret, not even whether one is set', () => {
  assert.deepEqual(smokeSigningRefs(WF), []);
  const planted = plant(
    TEXT,
    '      - name: Check the artifact holds exactly the expected files\n        run: |\n          set -euo pipefail\n          ver=',
    "      - name: Check the artifact holds exactly the expected files\n        env:\n          SIGNING_KEY_PRESENT: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY != '' }}\n        run: |\n          set -euo pipefail\n          ver=",
  );
  assert.equal(smokeSigningRefs(readWorkflow(planted)).length, 1);
});

test('a signing key planted in a build step is reported', () => {
  const planted = plant(
    TEXT,
    '          CLUBLOG_API_KEY: ${{ secrets.CLUBLOG_API_KEY }}\n        run: bash scripts/build-windows-cross.sh\n',
    '          CLUBLOG_API_KEY: ${{ secrets.CLUBLOG_API_KEY }}\n' +
      '          TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}\n' +
      '        run: bash scripts/build-windows-cross.sh\n',
  );
  reported(planted, 'job windows, step "Cross-build the NSIS installer": a platform build script');
  reported(planted, 'runs in a step that is handed TAURI_SIGNING_PRIVATE_KEY');
});

test('a secret moved back to job scope is reported', () => {
  const planted = plant(
    TEXT,
    '    name: macOS (${{ matrix.label }} .dmg)\n    runs-on: ${{ matrix.runner }}\n',
    '    name: macOS (${{ matrix.label }} .dmg)\n    runs-on: ${{ matrix.runner }}\n' +
      '    env:\n      CLUBLOG_API_KEY: ${{ secrets.CLUBLOG_API_KEY }}\n',
  );
  reported(planted, "CLUBLOG_API_KEY in job macos's env reaches every step");
  reported(planted, 'job macos, step "Build the web UI": npm runs in a step that is handed CLUBLOG_API_KEY');
});

test('a secret written straight into a build command is reported', () => {
  const planted = plant(
    TEXT,
    '          bash scripts/build-linux.sh\n',
    '          bash scripts/build-linux.sh "${{ secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD }}"\n',
  );
  reported(planted, 'job linux-x86, step "Build .deb + AppImage": a platform build script (native libraries, npm, crates.io, the bundler) runs in a step that is handed TAURI_SIGNING_PRIVATE_KEY_PASSWORD');
});

test('the key handed to a Verify step, instead of whether it exists, is reported', () => {
  const planted = plant(
    TEXT,
    "          SIGNING_KEY_PRESENT: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY != '' }}\n        run: |\n          set -euo pipefail\n          bundle=",
    '          SIGNING_KEY_PRESENT: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}\n        run: |\n          set -euo pipefail\n          bundle=',
  );
  reported(planted, 'job macos, step "Verify the artifacts": rigctld (built from the Hamlib tarball) runs in a step that is handed TAURI_SIGNING_PRIVATE_KEY');
});

test('a secret used in an expression the test cannot classify is reported', () => {
  const planted = plant(
    TEXT,
    '        run: |\n          git config --global --add safe.directory "$GITHUB_WORKSPACE"\n',
    '          EVERYTHING: ${{ toJSON(secrets) }}\n        run: |\n          git config --global --add safe.directory "$GITHUB_WORKSPACE"\n',
  );
  reported(planted, 'uses a secret in a way this test cannot classify');
});

test('a key re-exported to $GITHUB_ENV is reported', () => {
  const planted = plant(
    TEXT,
    '          signer/cargo-tauri signer sign --app-version "$ver" "$exe" >/dev/null\n',
    '          signer/cargo-tauri signer sign --app-version "$ver" "$exe" >/dev/null\n' +
      '          echo "K=$TAURI_SIGNING_PRIVATE_KEY" >> "$GITHUB_ENV"\n',
  );
  reported(planted, `job sign-updaters, step "${SIGN_STEP}": writes TAURI_SIGNING_PRIVATE_KEY where the steps after it can read it`);
});

test('the updater key handed to a build job is reported, whichever step holds it', () => {
  // Verify artifacts runs no build, but its job does: rule 5 reports the job, rule 2 the step.
  const planted = plant(
    TEXT,
    '      - name: Verify artifacts\n        run: |\n',
    '      - name: Verify artifacts\n        env:\n          TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}\n        run: |\n',
  );
  reported(planted, 'job linux-x86: step "Verify artifacts" holds TAURI_SIGNING_PRIVATE_KEY on a runner that also runs third-party code (step "');
});

test('a third-party step added to the signing job is reported', () => {
  const planted = plant(
    TEXT,
    `      - name: ${SIGN_STEP}\n`,
    `      - name: Install minisign\n        run: sudo apt-get install -y minisign\n\n      - name: ${SIGN_STEP}\n`,
  );
  reported(planted, `job sign-updaters: step "${SIGN_STEP}" holds TAURI_SIGNING_PRIVATE_KEY on a runner that also runs third-party code (step "Install minisign": apt`);
});

test('an artifact downloaded from a job not needed, or from no job at all, is reported', () => {
  const unneeded = plant(TEXT, 'smoke-windows, sign-updaters, macos', 'smoke-windows, macos');
  reported(unneeded, 'downloads "nexus-updater-sigs" from job sign-updaters, which job publish does not need');
  const typo = plant(TEXT, '          path: artifacts/nexus-updater-sigs\n          name: nexus-updater-sigs\n', '          path: artifacts/nexus-updater-sigs\n          name: nexus-updater-sig\n');
  reported(typo, 'downloads "nexus-updater-sig", which no job uploads');
});

test('an artifact downloaded by pattern, or merged with others, is reported', () => {
  const anchor = '          path: artifacts/nexus-macos-x64\n          name: nexus-macos-x64\n';
  const byPattern = plant(TEXT, anchor, '          path: artifacts/nexus-macos-x64\n          pattern: nexus-macos-*\n');
  reported(byPattern, 'job publish, step "actions/download-artifact@v4": downloads by pattern');
  const merged = plant(TEXT, anchor, `${anchor}          merge-multiple: true\n`);
  reported(merged, 'job publish, step "actions/download-artifact@v4": downloads by pattern');
});

// What each publish job downloads, by name. With a pattern gone, a leg or a Pi base added to a
// build matrix and not downloaded here would build, pass every gate, and never be published.
const downloadedBy = (wf, jobId) =>
  wf.jobs.get(jobId).steps.filter((s) => s && /^actions\/download-artifact@/.test(s.uses ?? '')).map((s) => s.with.get('name'));
function matrixUndownloaded(wf) {
  const v = [];
  const pi = wf.entries.find((e) => e.path.join('.') === 'jobs.pi.strategy.matrix.base')?.value ?? '';
  const bases = pi.replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!bases.length) v.push('no Pi bases read from the pi job matrix');
  for (const b of bases) if (!downloadedBy(wf, 'publish-pi').includes(`nexus-pi-${b}`)) v.push(`publish-pi does not download nexus-pi-${b}`);
  const suffixes = matrixLegs(wf, 'macos').map((l) => l.suffix);
  for (const sfx of suffixes) {
    if (!downloadedBy(wf, 'publish').includes(`nexus-macos-${sfx}`)) v.push(`publish does not download nexus-macos-${sfx}`);
  }
  // And nothing else: publish checks and gathers whatever nexus-macos-* it downloaded.
  for (const n of downloadedBy(wf, 'publish').filter((x) => x?.startsWith('nexus-macos-'))) {
    if (!suffixes.includes(n.slice('nexus-macos-'.length))) v.push(`publish downloads ${n}, which no macos leg builds`);
  }
  return v;
}

test('the publish jobs download every leg and every Pi base the builds upload', () => {
  assert.deepEqual(matrixUndownloaded(WF), []);
  const thirdBase = plant(TEXT, 'base: [bookworm, trixie]', 'base: [bookworm, trixie, forky]');
  assert.deepEqual(matrixUndownloaded(readWorkflow(thirdBase)), ['publish-pi does not download nexus-pi-forky']);
});

// ---- publish, run: what it gathers, and what it verifies before anything is published ----------

// The steps of publish that take the artifacts from the store to dist/, in order. Each one's script
// runs verbatim against a stand-in artifact store; a step missing from the workflow is reported.
const GATHER = 'Check each artifact holds exactly the expected files, and gather them';
const VERIFY_SIGS = 'Verify every updater signature against the key clients trust';
const FIXTURE_SIG = path.join(ROOT, 'scripts', 'fixtures', 'updater-sig');
const FIXTURE_FILE = 'payload.txt'; // not .exe: .gitignore drops those, and the signature covers the bytes, not the name
const VERIFY = path.join(ROOT, 'scripts', 'verify-updater-sigs.mjs');

// A minisign signer in the format tauri writes (prehashed "ED", the whole file base64-wrapped), with
// a key made per run, so a signature is always fresh and a test never ages out. The tauri-cli
// fixture above proves the format against the real signer.
function updaterKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const id = crypto.randomBytes(8);
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(12);
  const pub = `untrusted comment: minisign public key: X\n${Buffer.concat([Buffer.from('Ed'), id, raw]).toString('base64')}\n`;
  const conf = `${JSON.stringify({ plugins: { updater: { pubkey: Buffer.from(pub).toString('base64') } } })}\n`;
  const sign = (data, comment) => {
    const sig = crypto.sign(null, crypto.createHash('blake2b512').update(data).digest(), privateKey);
    const global = crypto.sign(null, Buffer.concat([sig, Buffer.from(comment)]), privateKey);
    const text = `untrusted comment: signature from tauri secret key\n${Buffer.concat([Buffer.from('ED'), id, sig]).toString('base64')}\ntrusted comment: ${comment}\n${global.toString('base64')}\n`;
    return Buffer.from(text).toString('base64');
  };
  return { conf, sign };
}
const now = () => Math.floor(Date.now() / 1000);
// What tauri writes: sign-updaters binds the file's own name; the macOS bundler signs the tarball
// as Nexus.app.tar.gz before the macos job renames it. Both bind the version.
const tauriComment = (name, ver, ts = now()) =>
  `timestamp:${ts}\tfile:${name.endsWith('.app.tar.gz') ? 'Nexus.app.tar.gz' : name}\tversion:${ver}`;

function runPublishGather({ text = TEXT, legs = ['aarch64', 'x64'], key = true, tamper = null, dropSig = null, comments = {}, runStarted = now() - 600, swapMacLegs = false, macShas = null } = {}) {
  const wf = readWorkflow(text);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-gather-'));
  try {
    const at = (...p) => path.join(dir, ...p);
    fs.symlinkSync(path.join(ROOT, 'scripts'), at('scripts'));
    fs.mkdirSync(at('src-tauri'));
    const k = updaterKey();
    fs.writeFileSync(at('src-tauri', 'tauri.conf.json'), k.conf);
    const v = '9.9.9';
    const signed = [];
    const put = (artifact, name, sigIn = null) => {
      fs.mkdirSync(at('artifacts', artifact), { recursive: true });
      fs.writeFileSync(at('artifacts', artifact, name), `stand-in for ${name}`);
      if (sigIn) signed.push({ file: at('artifacts', artifact, name), name, sigDir: at('artifacts', sigIn) });
    };
    put('nexus-linux-x86', `Nexus_${v}_amd64.AppImage`, key && 'nexus-updater-sigs');
    put('nexus-linux-x86', `Nexus_${v}_pc_amd64.deb`);
    put('nexus-windows', `Nexus_${v}_x64-setup.exe`, key && 'nexus-updater-sigs');
    put('nexus-windows', `Nexus_${v}_x64.sym.gz`);
    put('nexus-manual', 'Nexus-Manual.pdf');
    put('nexus-manual', 'Nexus-Manual.epub');
    for (const sfx of legs) {
      put(`nexus-macos-${sfx}`, `Nexus_${v}_${sfx}.dmg`);
      if (key) put(`nexus-macos-${sfx}`, `Nexus_${v}_${sfx}.app.tar.gz`, `nexus-macos-${sfx}`);
    }
    for (const { file, name, sigDir } of signed) {
      fs.mkdirSync(sigDir, { recursive: true });
      if (name !== dropSig) fs.writeFileSync(path.join(sigDir, `${name}.sig`), k.sign(fs.readFileSync(file), comments[name] ?? tauriComment(name, v)));
      if (name === tamper) fs.appendFileSync(file, 'replaced after signing');
    }
    // What the macos legs report as job outputs: the sha256 of the files each one uploaded.
    const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    const outputs = {};
    for (const sfx of legs) {
      const d = at('artifacts', `nexus-macos-${sfx}`);
      outputs[`sha256-${sfx}-dmg`] = sha(path.join(d, `Nexus_${v}_${sfx}.dmg`));
      outputs[`sha256-${sfx}-tar`] = key ? sha(path.join(d, `Nexus_${v}_${sfx}.app.tar.gz`)) : 'none';
    }
    // Another job re-uploads each macOS artifact with the other leg's genuine, signed files under
    // this leg's names: right names, right version, signatures that verify.
    if (swapMacLegs) {
      const [a, b] = legs.map((sfx) => at('artifacts', `nexus-macos-${sfx}`));
      for (const ext of key ? ['.dmg', '.app.tar.gz', '.app.tar.gz.sig'] : ['.dmg']) {
        const fa = path.join(a, `Nexus_${v}_${legs[0]}${ext}`);
        const fb = path.join(b, `Nexus_${v}_${legs[1]}${ext}`);
        const t = fs.readFileSync(fa);
        fs.writeFileSync(fa, fs.readFileSync(fb));
        fs.writeFileSync(fb, t);
      }
    }
    const env = {
      ...process.env,
      MACOS_SHA256: JSON.stringify(macShas ?? outputs),
      GITHUB_REF_NAME: `v${v}`,
      SIGNING_KEY_PRESENT: String(key),
      RUN_STARTED: String(runStarted),
    };
    const missing = [];
    let status = 0;
    let stderr = '';
    for (const name of [GATHER, VERIFY_SIGS]) {
      const step = wf.jobs.get('publish').steps.find((x) => x?.name === name);
      if (!step) { missing.push(name); continue; }
      const r = spawnSync('bash', ['-c', step.run], { cwd: dir, env, encoding: 'utf8' });
      stderr += r.stdout + r.stderr;
      if (r.status !== 0) { status = r.status; break; }
    }
    const dist = fs.existsSync(at('dist')) ? fs.readdirSync(at('dist')).sort() : [];
    return { status, dist, stderr, missing };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const expectedDist = (legs, key) => {
  const v = '9.9.9';
  const f = [`Nexus_${v}_amd64.AppImage`, `Nexus_${v}_pc_amd64.deb`, `Nexus_${v}_x64-setup.exe`, `Nexus_${v}_x64.sym.gz`];
  if (key) f.push(`Nexus_${v}_amd64.AppImage.sig`, `Nexus_${v}_x64-setup.exe.sig`);
  for (const sfx of legs) {
    f.push(`Nexus_${v}_${sfx}.dmg`);
    if (key) f.push(`Nexus_${v}_${sfx}.app.tar.gz`, `Nexus_${v}_${sfx}.app.tar.gz.sig`);
  }
  return f.sort();
};

test('publish gathers exactly the artifacts it always shipped, signed or not', () => {
  for (const key of [true, false]) {
    const r = runPublishGather({ key });
    assert.deepEqual(r.missing, [], `publish has no step(s): ${r.missing.join(', ')}`);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.dist, expectedDist(['aarch64', 'x64'], key));
  }
});

// A third macOS leg, once the matrix builds it and publish downloads it (the matrix test below
// holds those two together), must be checked and published like the others with no further edit:
// a leg that builds but never publishes passes every gate and reaches nobody.
test('publish checks and gathers every macOS leg it downloads, not a list of its own', () => {
  const legs = ['aarch64', 'x64', 'universal'];
  const r = runPublishGather({ legs });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.dist, expectedDist(legs, true));
  const tampered = runPublishGather({ legs, tamper: 'Nexus_9.9.9_universal.app.tar.gz' });
  assert.notEqual(tampered.status, 0, 'the third leg\'s bundle went unverified');
});

test('publish refuses an installer or bundle that is not the one that was signed', () => {
  for (const tamper of ['Nexus_9.9.9_x64-setup.exe', 'Nexus_9.9.9_amd64.AppImage', 'Nexus_9.9.9_x64.app.tar.gz']) {
    const r = runPublishGather({ tamper });
    assert.notEqual(r.status, 0, `publish passed ${tamper} replaced after signing`);
    assert.match(r.stderr, /does not verify/);
  }
  const unsigned = runPublishGather({ dropSig: 'Nexus_9.9.9_aarch64.app.tar.gz' });
  assert.notEqual(unsigned.status, 0, 'publish passed a macOS bundle with no signature');
});

const stepId = (s) => s?.entries.find((e) => e.path.length === 5 && e.path[4] === 'id')?.value;

// The replay window is this run: ci-evidence, the first job, records when it started, and publish
// takes that (less a margin) as the earliest a signature may have been made.
function runStartWiring(wf) {
  const v = [];
  const started = wf.entries.find((e) => e.path.join('.') === 'jobs.ci-evidence.outputs.started')?.value;
  if (started !== '${{ steps.start.outputs.started }}') v.push('ci-evidence does not output started from its start step');
  if (stepId(wf.jobs.get('ci-evidence').steps[0]) !== 'start') v.push("the start time is not ci-evidence's first step");
  const verify = wf.jobs.get('publish').steps.find((s) => s?.name === VERIFY_SIGS);
  if (verify?.env.get('RUN_STARTED') !== '${{ needs.ci-evidence.outputs.started }}') v.push("publish's signature step is not handed the run start as RUN_STARTED");
  return v;
}

// The macOS legs' sha256 outputs: one dmg and one tarball key per matrix leg, each from the step
// that sums what the leg uploads, and publish's gather step is handed all of them.
function macShaWiring(wf) {
  const v = [];
  const outputs = wf.entries.filter((e) => e.path.length === 4 && e.path[0] === 'jobs' && e.path[1] === 'macos' && e.path[2] === 'outputs');
  const want = matrixLegs(wf, 'macos').flatMap(({ suffix }) => [`sha256-${suffix}-dmg`, `sha256-${suffix}-tar`]).sort();
  const have = outputs.map((e) => e.path[3]).sort();
  if (have.join() !== want.join()) v.push(`macos outputs ${have.join(',') || '(none)'}, not ${want.join(',')}`);
  for (const e of outputs) {
    if (e.value !== `\${{ steps.sum.outputs.${e.path[3]} }}`) v.push(`macos output ${e.path[3]} is ${e.value}, not the sum step's`);
  }
  const steps = wf.jobs.get('macos').steps;
  const sum = steps.findIndex((s) => stepId(s) === 'sum');
  const upload = steps.findIndex((s) => /^actions\/upload-artifact@/.test(s?.uses ?? ''));
  if (sum < 0 || sum !== upload - 1) v.push('the sum step is not the step right before the macos upload');
  const gather = wf.jobs.get('publish').steps.find((s) => s?.name === GATHER);
  if (gather?.env.get('MACOS_SHA256') !== '${{ toJSON(needs.macos.outputs) }}') v.push("publish's gather step is not handed the macos outputs as MACOS_SHA256");
  return v;
}

// The job that proves those outputs on EVERY run, the workflow_dispatch dry run included: publish
// runs only on a tag, so without it a matrix-output regression would first show on a real release.
const OUTPUTS_JOB = 'macos-outputs';
function outputsJobWiring(wf) {
  const v = [];
  const j = wf.jobs.get(OUTPUTS_JOB);
  if (!j) return [`no ${OUTPUTS_JOB} job`];
  const at = (...p) => wf.entries.find((e) => e.path.join('\u0000') === ['jobs', OUTPUTS_JOB, ...p].join('\u0000'))?.value;
  if (!j.needs.includes('macos')) v.push(`${OUTPUTS_JOB} does not need macos`);
  if (at('if') !== undefined) v.push(`${OUTPUTS_JOB} has an if:, so some run skips it`);
  const perms = wf.entries.filter((e) => e.path[0] === 'jobs' && e.path[1] === OUTPUTS_JOB && e.path[2] === 'permissions');
  if (perms.length !== 1 || perms[0].path[3] !== 'contents' || perms[0].value !== 'read') v.push(`${OUTPUTS_JOB} is not exactly contents: read`);
  const secrets = wf.refs.filter((r) => r.scope !== 'comment' && r.path[1] === OUTPUTS_JOB);
  if (secrets.length) v.push(`${OUTPUTS_JOB} references ${secrets.map((r) => r.secret).join(', ')}`);
  const step = j.steps.find((s) => s?.run);
  const legs = (step?.env.get('LEGS') ?? '').split(/\s+/).filter(Boolean).sort();
  const matrix = matrixLegs(wf, 'macos').map((l) => l.suffix).sort();
  if (legs.join() !== matrix.join()) v.push(`${OUTPUTS_JOB} checks legs ${legs.join(',') || '(none)'}, not the macos matrix's ${matrix.join(',')}`);
  if (step?.env.get('OUTPUTS') !== '${{ toJSON(needs.macos.outputs) }}') v.push(`${OUTPUTS_JOB} is not handed the macos outputs`);
  if (!wf.jobs.get('publish').needs.includes(OUTPUTS_JOB)) v.push(`publish does not need ${OUTPUTS_JOB}`);
  return v;
}

test('a job on every run proves each macOS leg reported both sha256 outputs', () => {
  assert.deepEqual(outputsJobWiring(WF), []);
  const thirdLeg = plant(TEXT, '            suffix: x64 ', '            suffix: x64b ');
  assert.match(outputsJobWiring(readWorkflow(thirdLeg)).join('\n'), /not the macos matrix's aarch64,x64b/);
  const run = (outputs) => {
    const step = WF.jobs.get(OUTPUTS_JOB).steps.find((s) => s?.run);
    return spawnSync('bash', ['-c', step.run], { env: { ...process.env, LEGS: step.env.get('LEGS'), OUTPUTS: JSON.stringify(outputs) }, encoding: 'utf8' });
  };
  const hex = (c) => c.repeat(64);
  const good = { 'sha256-aarch64-dmg': hex('a'), 'sha256-aarch64-tar': hex('b'), 'sha256-x64-dmg': hex('c'), 'sha256-x64-tar': hex('d') };
  assert.equal(run(good).status, 0, run(good).stderr);
  assert.equal(run({ ...good, 'sha256-aarch64-tar': 'none', 'sha256-x64-tar': 'none' }).status, 0, 'a build with no key reports none');
  for (const [k, value] of [['sha256-x64-dmg', undefined], ['sha256-x64-dmg', ''], ['sha256-aarch64-tar', ''], ['sha256-aarch64-dmg', hex('g')], ['sha256-x64-tar', hex('a').slice(1)], ['sha256-aarch64-dmg', 'none']]) {
    const bad = { ...good, [k]: value };
    if (value === undefined) delete bad[k];
    assert.notEqual(run(bad).status, 0, `passed ${k}=${JSON.stringify(value)}`);
  }
});

test('the macOS sha256 outputs cover every leg, and publish is handed them', () => {
  assert.deepEqual(macShaWiring(WF), []);
  const thirdLeg = plant(TEXT, '            suffix: x64 ', '            suffix: x64b ');
  assert.match(macShaWiring(readWorkflow(thirdLeg)).join('\n'), /not sha256-aarch64-dmg,sha256-aarch64-tar,sha256-x64b-dmg/);
});

test('publish refuses the macOS legs swapped for each other, and a leg its build did not report', () => {
  for (const key of [true, false]) {
    const r = runPublishGather({ key, swapMacLegs: true });
    assert.notEqual(r.status, 0, `publish passed the two macOS legs swapped (key ${key})`);
    assert.match(r.stderr, /is not the file the macos job built/);
  }
  const unreported = runPublishGather({ macShas: {} });
  assert.notEqual(unreported.status, 0, 'publish passed a macOS leg with no sha256 from its build');
});

test('publish is handed the time this run started, from ci-evidence', () => {
  assert.deepEqual(runStartWiring(WF), []);
});

test('publish refuses a signature made before this run started', () => {
  // Inside the old 24 h window but before this run's start: a signature from an earlier run of the
  // same version (a re-pushed tag), which a re-run of publish in THIS run must never accept.
  const exe = 'Nexus_9.9.9_x64-setup.exe';
  const runStarted = now() - 3600;
  const r = runPublishGather({ runStarted, comments: { [exe]: tauriComment(exe, '9.9.9', runStarted - 301) } });
  assert.notEqual(r.status, 0, 'publish passed a signature from before this run');
  const skew = runPublishGather({ runStarted, comments: { [exe]: tauriComment(exe, '9.9.9', runStarted - 299) } });
  assert.equal(skew.status, 0, `publish refused a signature inside the 300 s margin: ${skew.stderr}`);
});

test('publish refuses an older installer swapped in with its own valid signature', () => {
  // Signed by the right key, over exactly these bytes, but for another release: by name, by
  // version, and by age. Each alone must fail publish.
  const exe = 'Nexus_9.9.9_x64-setup.exe';
  for (const comment of [
    `timestamp:${now()}\tfile:Nexus_9.9.8_x64-setup.exe\tversion:9.9.8`,
    `timestamp:${now()}\tfile:${exe}\tversion:9.9.8`,
    `timestamp:${now() - 3 * 86400}\tfile:${exe}\tversion:9.9.9`,
  ]) {
    const r = runPublishGather({ comments: { [exe]: comment } });
    assert.notEqual(r.status, 0, `publish passed ${exe} signed as ${JSON.stringify(comment)}`);
  }
});

test('the signature check reads the trusted comment it verified: file, version and age', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-sig-'));
  try {
    const k = updaterKey();
    const conf = path.join(dir, 'tauri.conf.json');
    fs.writeFileSync(conf, k.conf);
    const notBefore = now() - 86400;
    const check = (name, comment, { sign = true, ver = '9.9.9' } = {}) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, `stand-in for ${name}`);
      fs.rmSync(`${file}.sig`, { force: true });
      if (sign) fs.writeFileSync(`${file}.sig`, k.sign(fs.readFileSync(file), comment));
      return spawnSync('node', [VERIFY, '--version', ver, '--not-before', String(notBefore), conf, file], { encoding: 'utf8' });
    };
    const exe = 'Nexus_9.9.9_x64-setup.exe';
    const tar = 'Nexus_9.9.9_x64.app.tar.gz';
    assert.equal(check(exe, tauriComment(exe, '9.9.9')).status, 0, 'a good signature passes');
    assert.equal(check(tar, tauriComment(tar, '9.9.9')).status, 0, "the bundler's Nexus.app.tar.gz passes for a tarball");
    assert.equal(check(tar, `timestamp:${now()}\tfile:${tar}\tversion:9.9.9`).status, 0, 'its own name passes for a tarball');
    const refused = [
      [exe, `timestamp:${now()}\tfile:Nexus_9.9.9_amd64.AppImage\tversion:9.9.9`, /signed for Nexus_9.9.9_amd64.AppImage/],
      [exe, `timestamp:${now()}\tfile:Nexus.app.tar.gz\tversion:9.9.9`, /signed for Nexus.app.tar.gz/],
      [exe, `timestamp:${now()}\tversion:9.9.9`, /names no file/],
      [exe, `timestamp:${now()}\tfile:${exe}`, /binds no version/],
      [exe, `timestamp:${now()}\tfile:${exe}\tversion:9.9.8`, /version 9.9.8, not 9.9.9/],
      [exe, `timestamp:${notBefore - 1}\tfile:${exe}\tversion:9.9.9`, /older than this run/],
      [exe, `file:${exe}\tversion:9.9.9`, /no timestamp/],
    ];
    for (const [name, comment, why] of refused) {
      const r = check(name, comment);
      assert.notEqual(r.status, 0, `passed ${JSON.stringify(comment)}`);
      assert.match(r.stderr, why);
    }
    assert.match(check(exe, '', { sign: false }).stderr, /has no signature beside it/);
    // An empty or non-numeric --not-before must not switch the age check off.
    check(exe, tauriComment(exe, '9.9.9'));
    for (const bad of ['', '1e9', ' 5', '-1', '0x10']) {
      const r = spawnSync('node', [VERIFY, '--version', '9.9.9', '--not-before', bad, conf, path.join(dir, exe)], { encoding: 'utf8' });
      assert.notEqual(r.status, 0, `--not-before ${JSON.stringify(bad)} was accepted`);
    }
    // An edited trusted comment: the global signature no longer covers it.
    const file = path.join(dir, exe);
    check(exe, tauriComment(exe, '9.9.9'));
    const lines = Buffer.from(fs.readFileSync(`${file}.sig`, 'utf8'), 'base64').toString().split('\n');
    lines[2] = lines[2].replace('version:9.9.9', 'version:9.9.10');
    fs.writeFileSync(`${file}.sig`, Buffer.from(lines.join('\n')).toString('base64'));
    assert.match(spawnSync('node', [VERIFY, '--version', '9.9.10', '--not-before', String(notBefore), conf, file], { encoding: 'utf8' }).stderr, /trusted comment does not verify/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the signature check reads what tauri-cli writes, and checks the key it trusts', () => {
  // The fixture was signed by tauri-cli 2.11.2 as Nexus_9.9.9_x64-setup.exe and stored as payload.txt.
  // The comment is read only after the signature and the comment itself verify, so being refused for
  // its file name is the proof that both did.
  const conf = path.join(FIXTURE_SIG, 'tauri.conf.json');
  const run = (c) => spawnSync('node', [VERIFY, '--version', '9.9.9', '--not-before', '0', c, path.join(FIXTURE_SIG, FIXTURE_FILE)], { encoding: 'utf8' });
  assert.match(run(conf).stderr, /was signed for Nexus_9\.9\.9_x64-setup\.exe, not payload\.txt/);
  assert.match(run(path.join(ROOT, 'src-tauri', 'tauri.conf.json')).stderr, /but clients trust/);
});

// ---- The artifact set check (scripts/check-artifact-set.sh) -------------------------------------

function checkSet(files, expected) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'artifact-set-'));
  try {
    for (const f of files) {
      if (f.endsWith('/')) fs.mkdirSync(path.join(dir, f));
      else fs.writeFileSync(path.join(dir, f), 'x');
    }
    return spawnSync('bash', [path.join(ROOT, 'scripts', 'check-artifact-set.sh'), dir, ...expected], { encoding: 'utf8' }).status;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the artifact set check passes exactly the expected files and refuses anything else', () => {
  const want = ['Nexus_1.25.0_x64-setup.exe', 'Nexus_1.25.0_x64.sym.gz'];
  assert.equal(checkSet(want, want), 0);
  assert.equal(checkSet([...want, 'Nexus_1.25.0_x64-setup.exe.sig'], want), 1, 'an extra file');
  assert.equal(checkSet([want[0]], want), 1, 'a missing file');
  assert.equal(checkSet([...want, 'extra/'], want), 1, 'a subdirectory');
  assert.equal(checkSet(['other.exe', want[1]], want), 1, 'a file swapped for another');
});

test('the signing certificate imported before the builds is reported', () => {
  const start = TEXT.indexOf(`      - name: ${IMPORT}\n`);
  const end = TEXT.indexOf('      - name: Sign the bundled Hamlib binaries\n');
  assert.ok(start > 0 && end > start, 'could not find the import step and the step after it');
  const importStep = TEXT.slice(start, end);
  const planted = plant(
    TEXT.slice(0, start) + TEXT.slice(end),
    '      - name: Build the web UI\n',
    `${importStep}      - name: Build the web UI\n`,
  );
  reported(planted, 'job macos, step "Build the web UI": npm runs while the signing identity');
});

test('the keychain left in place after bundling is reported', () => {
  const planted = plant(TEXT, '          security delete-keychain "$RUNNER_TEMP/nexus-signing.keychain-db"\n', '');
  reported(planted, 'job macos, step "Verify the artifacts": rigctld (built from the Hamlib tarball) runs while the signing identity');
});

test('a stale row in SEEN is reported', () => {
  const planted = plant(TEXT, `      - name: ${SIGN_STEP}\n`, '      - name: Sign the installers\n');
  reported(planted, `SEEN lists TAURI_SIGNING_PRIVATE_KEY for job sign-updaters, step "${SIGN_STEP}", which does not exist`);
});

// Every `signer sign` in the workflow, and whether it binds the app version. tauri-cli 2.11.5's
// bundler puts the version in the signature's trusted comment, which the signature covers;
// `signer sign` does so only with --app-version. A signature without it is accepted today and
// refused by any client whose updater sets `requireSignedVersion`, so it is a trap that waits on
// one config change.
function unboundSignatures(wf) {
  const calls = [];
  for (const j of wf.jobs.values()) {
    for (const s of j.steps) {
      for (const line of (s?.run ?? '').split('\n')) {
        if (!/^\s*#/.test(line) && /\bsigner\s+sign\b/.test(line)) calls.push({ where: `job ${j.id}, step "${s.label}"`, line: line.trim() });
      }
    }
  }
  return { calls, bare: calls.filter((c) => !/\s--app-version\s+"\$[A-Za-z_]+"\s/.test(c.line)) };
}

test('every updater signature the release makes binds the app version', () => {
  const { calls, bare } = unboundSignatures(WF);
  // The positive control: the NSIS and the AppImage signature are both found.
  assert.equal(calls.length, 2, `expected the NSIS and the AppImage signature, found:\n${calls.map((c) => c.line).join('\n')}`);
  assert.deepEqual(bare.map((c) => `${c.where}: ${c.line}`), []);
});

test('a signature made without the version is reported', () => {
  const planted = plant(TEXT, '--app-version "$ver" "$exe"', '"$exe"');
  const { bare } = unboundSignatures(readWorkflow(planted));
  assert.ok(bare.some((c) => c.line.includes('"$exe"')), `the NSIS signature without --app-version was not reported: ${JSON.stringify(bare)}`);
});

// ---- The signing step's own checks, run ----------------------------------------------------------
// The step's script, run as Actions runs it (`bash -e`), against a stand-in signer that writes
// minisign-shaped signatures (tauri base64-wraps the whole minisign file: an untrusted comment, the
// signature line "ED" + 8-byte key id + 64 bytes, the trusted comment, the global signature) and a
// tauri.conf.json carrying a public key of the same shape. No real key is involved.
//
// The runner can start a step with SIGPIPE ignored, so a writer whose reader has already exited
// gets "Broken pipe" back and fails, and `pipefail` fails the step with it: that is how 1.25.0's
// dry run lost this step to "base64: Broken pipe" when `od -N8` stopped reading. A `base64`
// stand-in on PATH reproduces it every time: it ignores SIGPIPE and holds back its last byte for a
// moment, so any reader in the step that stops before end of input is caught writing to a closed
// pipe.
const KEY_ID = Buffer.from('bb5ce776e8c10751', 'hex');
const minisign = (lines) => Buffer.from(lines.join('\n') + '\n').toString('base64');
const pubkeyFor = (id) => minisign(['untrusted comment: minisign public key: X', Buffer.concat([Buffer.from('Ed'), id, Buffer.alloc(32, 7)]).toString('base64')]);

function runSignStep({ signId = KEY_ID, signVersion = '1.25.0', writeSig = true, sigInThePast = false, arrivedSigned = false, pubkey = pubkeyFor(KEY_ID) } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-sign-step-'));
  try {
    const at = (...p) => path.join(dir, ...p);
    for (const d of ['unsigned', 'signer', 'src-tauri', 'bin']) fs.mkdirSync(at(d));
    fs.writeFileSync(at('src-tauri', 'tauri.conf.json'), JSON.stringify({ version: '1.25.0', plugins: { updater: { pubkey } } }, null, 2));
    const past = new Date(Date.now() - 3600e3);
    for (const f of ['Nexus_1.25.0_x64-setup.exe', 'Nexus_1.25.0_amd64.AppImage']) {
      fs.writeFileSync(at('unsigned', f), 'installer');
      fs.utimesSync(at('unsigned', f), past, past);
      if (arrivedSigned) fs.writeFileSync(at('unsigned', `${f}.sig`), 'x');
    }
    // The signature line carries a 0x0a byte, as a real signature often does.
    fs.writeFileSync(at('sig.b64'), minisign([
      'untrusted comment: signature from tauri secret key',
      Buffer.concat([Buffer.from('ED'), signId, Buffer.alloc(30, 1), Buffer.from('\n'), Buffer.alloc(33, 2)]).toString('base64'),
      `trusted comment: timestamp:1763000000\tfile:installer\tversion:${signVersion}`,
      Buffer.alloc(64, 3).toString('base64'),
    ]));
    // `cargo-tauri signer sign --app-version V FILE` writes FILE.sig.
    fs.writeFileSync(at('signer', 'cargo-tauri'), [
      '#!/bin/bash',
      'f="${@: -1}"',
      writeSig ? `cp "${at('sig.b64')}" "$f.sig"` : ':',
      writeSig && sigInThePast ? 'touch -d "2 hours ago" "$f.sig"' : ':',
      '',
    ].join('\n'));
    const real = spawnSync('bash', ['-c', 'command -v base64'], { encoding: 'utf8' }).stdout.trim();
    fs.writeFileSync(at('bin', 'base64'), [
      '#!/bin/bash',
      "trap '' PIPE",
      't=$(mktemp)',
      `"${real}" "$@" > "$t" || exit 1`,
      'n=$(wc -c < "$t")',
      'if [ "$n" -gt 1 ]; then head -c "$((n - 1))" "$t" || exit 1; sleep 0.3; fi',
      'tail -c 1 "$t" || exit 1',
      'rm -f "$t"',
      '',
    ].join('\n'));
    fs.chmodSync(at('bin', 'base64'), 0o755);
    const r = spawnSync('bash', ['-e', '-c', findStep(WF, 'sign-updaters', SIGN_STEP).run], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${at('bin')}:${process.env.PATH}`, TAURI_SIGNING_PRIVATE_KEY: 'stand-in', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '' },
    });
    return { status: r.status, out: `${r.stdout}${r.stderr}`, sigs: fs.existsSync(at('sigs')) ? fs.readdirSync(at('sigs')).sort() : [] };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the signing step signs both installers, even when a pipe writer outlives its reader', () => {
  const r = runSignStep();
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /signed for self-update with key bb5ce776e8c10751 \(version 1\.25\.0\)/);
  assert.deepEqual(r.sigs, ['Nexus_1.25.0_amd64.AppImage.sig', 'Nexus_1.25.0_x64-setup.exe.sig']);
});

test('the signing step refuses every signature clients would not accept', () => {
  const refused = (opts, needle) => {
    const r = runSignStep(opts);
    assert.notEqual(r.status, 0, `accepted ${JSON.stringify(opts)}:\n${r.out}`);
    assert.ok(r.out.includes(needle), `refused ${JSON.stringify(opts)} for the wrong reason. Expected "${needle}", got:\n${r.out}`);
  };
  refused({ signId: Buffer.from('0102030405060708', 'hex') }, 'is signed by key 0102030405060708, but clients trust bb5ce776e8c10751');
  refused({ signVersion: '1.24.0' }, 'does not bind version 1.25.0');
  refused({ writeSig: false }, 'signing produced no .sig beside');
  refused({ sigInThePast: true }, 'the .sig is older than');
  refused({ arrivedSigned: true }, 'arrived with a .sig');
  refused({ pubkey: '' }, 'no updater public key in tauri.conf.json');
  // A public key too short to hold a key id is refused, not read as a shorter id.
  refused({ pubkey: minisign(['untrusted comment: minisign public key: X', Buffer.from('Ed0102').toString('base64')]) }, 'no updater public key in tauri.conf.json');
});

// ---- Pinned downloads --------------------------------------------------------------------------
// Everything the release and CI fetch to build with is pinned to a digest or a commit, or a build can
// change with no commit here: an action by branch, a tool from a `continuous` release, a package at
// whatever version its index serves that day. These checks read what release.yml, ci.yml,
// build-linux.sh and Dockerfile.pi NAME. They cannot see a package manager's choice (apt, apk and
// Homebrew verify what they fetch but float its version), or what a pinned third-party action fetches
// inside itself.
//
// What tauri's AppImage bundler downloads for itself: tauri-bundler 2.9.4 (what tauri-cli 2.11.5
// locks), bundle/linux/appimage/linuxdeploy.rs, `prepare_tools`, each fetched only when absent, plus
// the AppImage runtime its appimage plugin fetches unless LDAI_RUNTIME_FILE hands it one. A new
// tauri-cli can change this list, which is why the tauri-cli pin is checked with it.
const BUNDLER_TOOLS = [
  'AppRun-x86_64',
  'linuxdeploy-x86_64.AppImage',
  'linuxdeploy-plugin-gtk.sh',
  'linuxdeploy-plugin-gstreamer.sh',
  'linuxdeploy-plugin-appimage.AppImage',
  'runtime-x86_64',
];
const MOVING = /\/(?:master|main|HEAD|continuous|latest)\//;
// Downloads that are not something to build with: publish-pi reads back the SHA256SUMS.txt this run
// has just published, to append the Pi sums to it.
const NOT_BUILD_INPUTS = [['release.yml', 'publish-pi', 'Upload to the release + extend SHA256SUMS']];
const FETCH = /\b(?:curl|wget)\b|\bgh\s+release\s+download\b/;
const CHECKSUM = /\b(?:sha256sum|sha512sum)\b(?:\s+--?[a-z-]+)*\s+-c\b|\bshasum\s+-a\s+(?:256|512)\b(?:\s+--?[a-z-]+)*\s+-c\b/;

// The rules every workflow is held to: an action from outside GitHub's own at a commit, every fetch
// checked in its own step, pip by hash, cargo installs exact and locked, npm only from a lockfile.
function unpinnedInWorkflow(wf, file) {
  const v = [];
  for (const j of wf.jobs.values()) {
    for (const s of j.steps) {
      if (!s) continue;
      if (s.uses && !/^actions\//.test(s.uses) && !/@[0-9a-f]{40}$/.test(s.uses)) {
        v.push(`${file}: job ${j.id}: \`${s.uses}\` names a branch or a tag, not a commit`);
      }
      const code = (s.run ?? '').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
      const input = !NOT_BUILD_INPUTS.some(([f, jid, name]) => f === file && jid === j.id && name === s.name);
      // An apt install's package list names curl and wget without running them (the container jobs
      // install both). apt floats the version and checks what it fetches, as said above.
      const fetches = code.replace(/\\\n/g, ' ').replace(/\bapt(?:-get)?\s+install\b[^\n]*/g, '');
      if (input && FETCH.test(fetches) && !CHECKSUM.test(code)) v.push(`${file}: job ${j.id}, step "${s.label}": downloads with no checksum check in the same step`);
      if (/\bpip3?\s+install\b/.test(code) && !/--require-hashes\b/.test(code)) v.push(`${file}: job ${j.id}, step "${s.label}": pip installs without --require-hashes`);
      for (const m of code.matchAll(/\bcargo\s+install\b[^\n]*/g)) {
        if (!/--version\s+"=[0-9.]+"/.test(m[0]) || !/--locked\b/.test(m[0])) v.push(`${file}: job ${j.id}, step "${s.label}": \`${m[0].trim()}\` is not an exact, --locked version`);
      }
      if (/\bnpm\s+(?:install|i|add)\b/.test(code)) v.push(`${file}: job ${j.id}, step "${s.label}": npm install resolves afresh; use npm ci`);
    }
  }
  return v;
}

// A Dockerfile's instructions, continuation lines joined and comment lines dropped, and its parser
// directives (the `# key=value` lines at the top). A RUN heredoc and an escape directive are refused
// rather than read: a fetch inside a heredoc would be invisible here, and another escape character
// would join the wrong lines.
function dockerInstructions(text, file) {
  const out = [];
  const directives = new Map();
  let top = true;
  let cur = null;
  for (const [i, raw] of text.split('\n').entries()) {
    const directive = top && raw.match(/^#\s*([A-Za-z]+)\s*=\s*(\S.*?)\s*$/);
    if (directive) {
      if (directive[1].toLowerCase() === 'escape') throw new Error(`${file}:${i + 1}: an escape directive — this reader does not model it`);
      directives.set(directive[1].toLowerCase(), { value: directive[2], line: i + 1 });
      continue;
    }
    top = false;
    if (/^\s*(?:#.*)?$/.test(raw)) continue;
    const cont = /\\\s*$/.test(raw);
    const line = raw.replace(/\\\s*$/, '').trim();
    if (cur) {
      cur.args += ` ${line}`;
    } else {
      const m = line.match(/^([A-Za-z]+)\s+(.*)$/);
      if (!m) throw new Error(`${file}:${i + 1}: a line that is not an instruction — this reader does not model it\n  ${raw}`);
      cur = { op: m[1].toUpperCase(), args: m[2], line: i + 1 };
    }
    if (!cont) {
      if (cur.op === 'RUN' && /<<-?\s*["']?[A-Za-z_]+/.test(cur.args)) throw new Error(`${file}:${cur.line}: a RUN heredoc — this reader does not model it`);
      out.push(cur);
      cur = null;
    }
  }
  out.directives = directives;
  return out;
}

// The rules a Dockerfile is held to: the frontend (`# syntax=`) and every base image by digest (or a
// stage of this file that is), no download piped into a shell, no RUN that downloads without a
// checksum check in the same RUN, npm packages at exact versions. A download is curl or wget where a
// command starts, so a package list that names them (`apt-get install curl`) is not one.
const DOCKER_FETCH = /(?:^|&&|\|\||[;|(`])\s*(?:sudo\s+)?(?:curl|wget)\b/;
function unpinnedInDockerfile(text, file) {
  const v = [];
  const ins = dockerInstructions(text, file);
  const syntax = ins.directives.get('syntax');
  if (syntax && !/@sha256:[0-9a-f]{64}$/.test(syntax.value)) v.push(`${file}:${syntax.line}: the syntax directive names ${syntax.value}, a tag, not a digest`);
  const argDefaults = new Map();
  const stages = new Set();
  for (const d of ins) {
    if (d.op === 'ARG' && !stages.size) {
      const m = d.args.match(/^(\w+)=(\S+)$/);
      if (m) argDefaults.set(m[1], m[2]);
    }
    if (d.op === 'FROM') {
      const m = d.args.match(/^(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?$/i);
      if (!m) throw new Error(`${file}:${d.line}: a FROM this reader cannot read\n  FROM ${d.args}`);
      const [, image, name] = m;
      // An image named through an ARG must, with the ARG's default, name a stage defined above it.
      const resolved = image.replace(/\$\{(\w+)\}|\$(\w+)/g, (_, a, b) => argDefaults.get(a ?? b) ?? '\0');
      if (image !== resolved) {
        if (!stages.has(resolved)) v.push(`${file}:${d.line}: FROM ${image} does not name a stage of this file (it resolves to ${resolved.replace('\0', '<no default>')})`);
      } else if (image !== 'scratch' && !stages.has(image) && !/@sha256:[0-9a-f]{64}$/.test(image)) {
        v.push(`${file}:${d.line}: FROM ${image} names a tag, not a digest`);
      }
      if (name) stages.add(name);
    }
    if (d.op === 'RUN') {
      if (/\b(?:curl|wget)\b[^|;&]*\|\s*(?:sudo\s+)?(?:ba|da|z)?sh\b/.test(d.args)) v.push(`${file}:${d.line}: pipes a download into a shell`);
      if (DOCKER_FETCH.test(d.args) && !CHECKSUM.test(d.args)) v.push(`${file}:${d.line}: downloads with no checksum check in the same RUN`);
      for (const m of d.args.matchAll(/\bnpm\s+(?:install|i|add)\b([^&;|]*)/g)) {
        for (const spec of m[1].trim().split(/\s+/).filter((t) => t && !t.startsWith('-'))) {
          if (!/^(?:@[^/\s]+\/)?[^@\s]+@\d+\.\d+\.\d+$/.test(spec)) v.push(`${file}:${d.line}: npm installs ${spec}, not an exact version`);
        }
      }
    }
  }
  return v;
}

function unpinnedDownloads(wf, script) {
  const v = unpinnedInWorkflow(wf, 'release.yml');
  // build-linux.sh's pins: `pin_tool <file> <url> <sha256> [<sha256>]`, continuation lines joined.
  const calls = script.replace(/\\\n\s*/g, ' ').split('\n').map((l) => l.trim()).filter((l) => /^pin_tool\s/.test(l)).map((l) => l.split(/\s+/));
  for (const tool of BUNDLER_TOOLS) {
    const c = calls.find((a) => a[1] === tool);
    if (!c) v.push(`build-linux.sh: ${tool} is not pinned, so tauri's bundler fetches it unverified`);
    else if (MOVING.test(c[2] ?? '')) v.push(`build-linux.sh: ${tool} is fetched from a moving ref (${c[2]})`);
    else if (!/^[0-9a-f]{64}$/.test(c[3] ?? '')) v.push(`build-linux.sh: ${tool} has no sha256 pin`);
  }
  if (!/^\s*export LDAI_RUNTIME_FILE="\$tauri_tools\/runtime-x86_64"$/m.test(script)) {
    v.push('build-linux.sh: the pinned runtime is not handed to the appimage plugin (LDAI_RUNTIME_FILE), so appimagetool downloads one');
  }
  if (!/cargo install tauri-cli --version "=2\.11\.5" --locked/.test(script)) {
    v.push("build-linux.sh: tauri-cli is no longer pinned at 2.11.5; re-read that bundler's prepare_tools and update BUNDLER_TOOLS in this test");
  }
  // A pin the artifact does not show is a guess: the Linux Verify step checks the shipped runtime.
  const verify = wf.jobs.get('linux-x86')?.steps.find((s) => s?.name === 'Verify artifacts');
  if (!/^\s*python3 - "\$app" "\$HOME\/\.cache\/tauri\/runtime-x86_64" <<'PY'$/m.test(verify?.run ?? '')) {
    v.push('release.yml: job linux-x86, step "Verify artifacts": does not check that the shipped AppImage carries the pinned runtime');
  }
  return v;
}

const SCRIPT = fs.readFileSync(BUILD_LINUX, 'utf8');
const CI_TEXT = fs.readFileSync(CI_WORKFLOW, 'utf8');
const CI_WF = readWorkflow(CI_TEXT, path.basename(CI_WORKFLOW));
const DOCKERFILE = fs.readFileSync(DOCKERFILE_PI, 'utf8');
const STREET_TEXT = fs.readFileSync(STREET_MAPS_WORKFLOW, 'utf8');
const STREET_WF = readWorkflow(STREET_TEXT, path.basename(STREET_MAPS_WORKFLOW));

test('the readers account for every step of ci.yml and every instruction of Dockerfile.pi', () => {
  // The positive controls for the two other files: a reader that dropped a step or an instruction
  // would find nothing unpinned in it.
  const raw = [...CI_TEXT.matchAll(EXPR)].filter(([, e]) => MENTIONS.test(e)).length;
  assert.equal(CI_WF.refs.length, raw, 'the reader filed a different number of secret expressions than ci.yml holds');
  const steps = [...CI_WF.jobs.values()].reduce((n, j) => n + j.steps.filter(Boolean).length, 0);
  assert.equal(steps, CI_TEXT.match(/^ {6}- [A-Za-z0-9_-]+:/gm)?.length ?? 0, 'the reader found a different number of steps than ci.yml has');
  const ins = dockerInstructions(DOCKERFILE, 'Dockerfile.pi');
  const lines = DOCKERFILE.split('\n');
  const starts = lines.filter((l, i) => /^[A-Za-z]+\s/.test(l) && !/\\\s*$/.test(lines[i - 1] ?? '')).length;
  assert.equal(ins.length, starts, 'the Dockerfile reader found a different number of instructions than Dockerfile.pi has');
  assert.ok(ins.filter((d) => d.op === 'RUN' && /\bcurl\b/.test(d.args)).length >= 2, 'the Dockerfile reader sees no RUN that downloads; it is reading the wrong file');
});

test('everything the release and CI fetch to build with is pinned', () => {
  const v = [
    ...unpinnedDownloads(WF, SCRIPT),
    ...unpinnedInWorkflow(CI_WF, 'ci.yml'),
    ...unpinnedInWorkflow(STREET_WF, 'street-maps.yml'),
    ...unpinnedInDockerfile(DOCKERFILE, 'Dockerfile.pi'),
  ];
  assert.deepEqual(v, [], `\n${v.join('\n')}\n`);
});

test('an unpinned download planted in street-maps.yml is reported', () => {
  const steps = [...STREET_WF.jobs.values()].reduce((n, j) => n + j.steps.filter(Boolean).length, 0);
  assert.equal(steps, STREET_TEXT.match(/^ {6}- [A-Za-z0-9_-]+:/gm)?.length ?? 0, 'the reader found a different number of steps than street-maps.yml has');
  const sha = '02cb101ec7c40f2c49e1d9714d64511d8e1b74de';
  const cases = [
    [plant(STREET_TEXT, `dtolnay/rust-toolchain@${sha}  # master, 2026-09-12`, 'dtolnay/rust-toolchain@master'), 'street-maps.yml: job plan: `dtolnay/rust-toolchain@master` names a branch or a tag'],
    // Two jobs install rclone (the plan job's tests and the bucket job), with the same checksum line, so each plant
    // carries its own job's context: removing the check from either install must be reported for THAT job.
    [plant(STREET_TEXT, "      # The tests copy a build with the rclone the bucket job runs, into a local folder.\n      - name: Install rclone 1.75.1, checked against its published SHA-256\n        run: |\n          curl -fsSLo \"$RUNNER_TEMP/rclone.zip\" https://downloads.rclone.org/v1.75.1/rclone-v1.75.1-linux-amd64.zip\n          echo \"982b5aa772841168f8e380f139e9e787b2a105403e32b94da8676a0e1c0a13ab  $RUNNER_TEMP/rclone.zip\" | sha256sum -c -\n", "      # The tests copy a build with the rclone the bucket job runs, into a local folder.\n      - name: Install rclone 1.75.1, checked against its published SHA-256\n        run: |\n          curl -fsSLo \"$RUNNER_TEMP/rclone.zip\" https://downloads.rclone.org/v1.75.1/rclone-v1.75.1-linux-amd64.zip\n"), "street-maps.yml: job plan, step \"Install rclone 1.75.1, checked against its published SHA-256\": downloads with no checksum check"],
    [plant(STREET_TEXT, "          path: out\n\n      - name: Install rclone 1.75.1, checked against its published SHA-256\n        run: |\n          curl -fsSLo \"$RUNNER_TEMP/rclone.zip\" https://downloads.rclone.org/v1.75.1/rclone-v1.75.1-linux-amd64.zip\n          echo \"982b5aa772841168f8e380f139e9e787b2a105403e32b94da8676a0e1c0a13ab  $RUNNER_TEMP/rclone.zip\" | sha256sum -c -\n", "          path: out\n\n      - name: Install rclone 1.75.1, checked against its published SHA-256\n        run: |\n          curl -fsSLo \"$RUNNER_TEMP/rclone.zip\" https://downloads.rclone.org/v1.75.1/rclone-v1.75.1-linux-amd64.zip\n"), "street-maps.yml: job bucket, step \"Install rclone 1.75.1, checked against its published SHA-256\": downloads with no checksum check"],
  ];
  for (const [text, needle] of cases) {
    const v = unpinnedInWorkflow(readWorkflow(text, 'street-maps.yml'), 'street-maps.yml');
    assert.ok(v.some((x) => x.includes(needle)), `a planted unpinned download was not reported. Expected:\n  ${needle}\ngot:\n  ${v.join('\n  ') || '(nothing)'}`);
  }
});

test('an unpinned download planted in the workflow or build-linux.sh is reported', () => {
  const sha = '02cb101ec7c40f2c49e1d9714d64511d8e1b74de';
  const cases = [
    [plant(TEXT, `dtolnay/rust-toolchain@${sha}  # master, 2026-09-12\n        with:\n          toolchain: 1.93.1\n\n      # Pinned as every other`, `dtolnay/rust-toolchain@master\n        with:\n          toolchain: 1.93.1\n\n      # Pinned as every other`), SCRIPT, 'names a branch or a tag, not a commit'],
    [plant(TEXT, '          echo "$EC_SHA256  /tmp/ec.zip" | sha256sum -c -\n', ''), SCRIPT, 'step "Validate the EPUB (W3C epubcheck — the shipped download must be valid)": downloads with no checksum check'],
    [plant(TEXT, ' --require-hashes -r "$RUNNER_TEMP/manual-requirements.txt"', ' -r "$RUNNER_TEMP/manual-requirements.txt"'), SCRIPT, 'pip installs without --require-hashes'],
    [TEXT, plant(SCRIPT, 'linuxdeploy-plugin-gstreamer/2a2e67491c32995a3f279ad0ecbe77abd512b42a/', 'linuxdeploy-plugin-gstreamer/master/'), 'linuxdeploy-plugin-gstreamer.sh is fetched from a moving ref'],
    [TEXT, plant(SCRIPT, '  export LDAI_RUNTIME_FILE="$tauri_tools/runtime-x86_64"\n', ''), 'the pinned runtime is not handed to the appimage plugin'],
    [plant(TEXT, `"$HOME/.cache/tauri/runtime-x86_64" <<'PY'`, `"$HOME/.cache/tauri/runtime" <<'PY'`), SCRIPT, 'does not check that the shipped AppImage carries the pinned runtime'],
    // The apt package list is set aside, not the step: a real download after it is still seen.
    [plant(TEXT, '            gstreamer1.0-plugins-base gstreamer1.0-plugins-good xdg-utils\n', '            gstreamer1.0-plugins-base gstreamer1.0-plugins-good xdg-utils\n          curl -fsSLo /tmp/x https://example.invalid/x\n'), SCRIPT, 'job linux-x86, step "Install build dependencies": downloads with no checksum check'],
  ];
  for (const [text, script, needle] of cases) {
    const v = unpinnedDownloads(readWorkflow(text), script);
    assert.ok(v.some((x) => x.includes(needle)), `a planted unpinned download was not reported. Expected:\n  ${needle}\ngot:\n  ${v.join('\n  ') || '(nothing)'}`);
  }
});

test('an unpinned download planted in ci.yml is reported', () => {
  const sha = '02cb101ec7c40f2c49e1d9714d64511d8e1b74de';
  const deny = '3c6349835b2b7b196a839186cb8b78e02f7b5f25';
  const cases = [
    [plant(CI_TEXT, `dtolnay/rust-toolchain@${sha}  # master, 2026-09-12\n        with:\n          toolchain: 1.91.0`, 'dtolnay/rust-toolchain@1.91.0\n        with:\n          toolchain: 1.91.0'), 'ci.yml: job msrv: `dtolnay/rust-toolchain@1.91.0` names a branch or a tag'],
    [plant(CI_TEXT, `cargo-deny-action@${deny}  # v2, 2026-07-13\n        with:\n          command: check advisories bans sources licenses\n          manifest-path:`, 'cargo-deny-action@v2\n        with:\n          command: check advisories bans sources licenses\n          manifest-path:'), 'ci.yml: job deny: `EmbarkStudios/cargo-deny-action@v2` names a branch or a tag'],
    [plant(CI_TEXT, ' --require-hashes -r /dev/stdin', ' -r /dev/stdin'), 'ci.yml: job manual-epub, step "Tools (pandoc + pillow; Java is preinstalled)": pip installs without --require-hashes'],
    [plant(CI_TEXT, '          echo "$EC_SHA256  /tmp/ec.zip" | sha256sum -c -\n', ''), 'ci.yml: job manual-epub, step "Validate with W3C epubcheck": downloads with no checksum check'],
    [plant(CI_TEXT, 'cargo install tauri-driver --version "=2.1.0" --locked', 'cargo install tauri-driver --locked'), 'ci.yml: job e2e-linux, step "Install tauri-driver": `cargo install tauri-driver --locked` is not an exact, --locked version'],
  ];
  for (const [text, needle] of cases) {
    const v = unpinnedInWorkflow(readWorkflow(text, 'ci.yml'), 'ci.yml');
    assert.ok(v.some((x) => x.includes(needle)), `a planted unpinned download was not reported. Expected:\n  ${needle}\ngot:\n  ${v.join('\n  ') || '(nothing)'}`);
  }
});

test('an unpinned download planted in Dockerfile.pi is reported', () => {
  const cases = [
    [plant(DOCKERFILE, 'debian:trixie@sha256:9cc080028c43b27d2074d63a5f9caf7166d731494965616c1a6d2827a004585c', 'debian:trixie'), 'FROM debian:trixie names a tag, not a digest'],
    [plant(DOCKERFILE, 'FROM debian-${BASE} AS build', 'FROM debian:${BASE} AS build'), 'FROM debian:${BASE} does not name a stage of this file (it resolves to debian:bookworm)'],
    [plant(DOCKERFILE, 'ENV DEBIAN_FRONTEND=noninteractive\n', 'ENV DEBIAN_FRONTEND=noninteractive\nRUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash -\n'), 'pipes a download into a shell'],
    [plant(DOCKERFILE, '    && echo "15f6e4ce9f583b929c996c91562bad6d4454f3281de858b02cdfdef615fac433  /tmp/rustup-init" | sha256sum -c - \\\n', ''), 'downloads with no checksum check in the same RUN'],
    [plant(DOCKERFILE, 'npm install -g npm@11.21.0', 'npm install -g npm@11'), 'npm installs npm@11, not an exact version'],
    [plant(DOCKERFILE, '# syntax=docker/dockerfile:1.27@sha256:4edf897a3ffa55b89f906fc8cc78afdb3f1834cc9c7083565e611a8a7d5fe99e\n', '# syntax=docker/dockerfile:1\n'), 'Dockerfile.pi:1: the syntax directive names docker/dockerfile:1, a tag, not a digest'],
  ];
  for (const [text, needle] of cases) {
    const v = unpinnedInDockerfile(text, 'Dockerfile.pi');
    assert.ok(v.some((x) => x.includes(needle)), `a planted unpinned download was not reported. Expected:\n  ${needle}\ngot:\n  ${v.join('\n  ') || '(nothing)'}`);
  }
});

test('the Dockerfile reader refuses what it cannot place', () => {
  const heredoc = plant(DOCKERFILE, 'ENV DEBIAN_FRONTEND=noninteractive\n', 'ENV DEBIAN_FRONTEND=noninteractive\nRUN <<EOF\ncurl -fsSL https://example.invalid/x | sh\nEOF\n');
  assert.throws(() => unpinnedInDockerfile(heredoc, 'Dockerfile.pi'), /a RUN heredoc/);
  const escape = plant(DOCKERFILE, '# syntax=', '# escape=`\n# syntax=');
  assert.throws(() => unpinnedInDockerfile(escape, 'Dockerfile.pi'), /an escape directive/);
});

test('the reader refuses what it cannot place', () => {
  const macos = '    name: macOS (${{ matrix.label }} .dmg)\n    runs-on: ${{ matrix.runner }}\n';
  const tab = plant(TEXT, macos, `${macos}\tenv: {}\n`);
  assert.throws(() => readWorkflow(tab), /a tab in the indentation/);
  const alias = plant(
    TEXT,
    '          CLUBLOG_API_KEY: ${{ secrets.CLUBLOG_API_KEY }}\n        run: bash scripts/build-windows-cross.sh\n',
    '          CLUBLOG_API_KEY: *clublog\n        run: bash scripts/build-windows-cross.sh\n',
  );
  assert.throws(() => readWorkflow(alias), /a YAML anchor or alias/);
  const flow = plant(TEXT, macos, `${macos}    needs: [linux-x86,\n      pi]\n`);
  assert.throws(() => readWorkflow(flow), /a flow collection that continues/);
});

// #388. A container build does not pass its environment on to the build inside it: the Pi step's
// `--secret id=clublog_api_key,env=CLUBLOG_API_KEY` only offers the key to BuildKit, and the RUN
// that compiles Nexus has to mount it. Without the mount the build stays green and the Pi packages
// ship with no ClubLog key, as they did before it was wired. The YAML checks above cannot see this.
test('the Pi container build hands the ClubLog key to the RUN that compiles it in', () => {
  const step = findStep(WF, 'pi', 'Build .deb in a debian:${{ matrix.base }} container');
  assert.match(step.run, /--secret id=clublog_api_key,env=CLUBLOG_API_KEY(?:\s|$)/, 'the Pi build step does not offer the ClubLog key to BuildKit');
  const compile = dockerInstructions(DOCKERFILE, 'Dockerfile.pi').filter((d) => d.op === 'RUN' && /\.\/scripts\/build-linux\.sh\b/.test(d.args));
  assert.equal(compile.length, 1, 'expected one RUN in Dockerfile.pi to run build-linux.sh');
  assert.match(compile[0].args, /^(?:--\S+\s+)*--mount=type=secret,id=clublog_api_key,env=CLUBLOG_API_KEY\s/, 'the RUN that compiles Nexus does not mount the ClubLog key');
});

// The IOTA island list is staged by a Node script (`gen-iota-groups.mjs --checked`, from the
// iota-lists job's artifact), and a failure fails the job. So a staging step that runs before the
// job has Node stops every release (the linux-x86 container has no Node until
// actions/setup-node). Every job that stages the list has to set up Node before it.
const IOTA_STAGE = /^Stage the IOTA island list\b/;
function iotaStagedWithoutNode(wf) {
  const bad = [];
  for (const j of wf.jobs.values()) {
    const stage = j.steps.findIndex((s) => IOTA_STAGE.test(s?.name ?? ''));
    if (stage < 0) continue;
    const node = j.steps.findIndex((s) => /^actions\/setup-node@/.test(s?.uses ?? ''));
    if (node < 0 || node > stage) bad.push(j.id);
  }
  return bad;
}

test('every job that stages the IOTA list sets up Node first', () => {
  const staging = [...WF.jobs.values()].filter((j) => j.steps.some((s) => IOTA_STAGE.test(s?.name ?? ''))).map((j) => j.id);
  assert.deepEqual(staging, ['linux-x86', 'windows', 'macos', 'pi'], 'the IOTA list is staged in a different set of jobs than expected');
  assert.deepEqual(iotaStagedWithoutNode(WF), []);
  // Positive control: the Pi job's setup-node removed is reported.
  const planted = plant(
    TEXT,
    "      # The runner image's own Node is whatever version the image carries; pin it as the other\n" +
      '      # build jobs do, for the IOTA staging step below.\n' +
      '      - uses: actions/setup-node@v7\n        with:\n          node-version: 24\n' +
      SETUP_NODE_NO_CACHE,
    '',
  );
  assert.deepEqual(iotaStagedWithoutNode(readWorkflow(planted)), ['pi']);
});

// No release job restores a cache. An Actions cache entry is writable by any workflow run on main
// and is extracted unconfined (`tar -P`), so a restore would let it plant files in a job that
// builds installers or uploads artifacts later jobs trust. That covers actions/cache itself and
// setup-node's own cache: its `cache:` input, and the npm cache it turns on by itself when a root
// package.json declares `packageManager`, which only `package-manager-cache: false` keeps off.
const SETUP_NODE_NO_CACHE =
  '          # No cache restore in a release job, ever (a cache any main run can write); setup-node\n' +
  "          # would start one by itself if a root package.json ever declared `packageManager`.\n" +
  '          package-manager-cache: false\n';
function cacheRestores(wf) {
  const bad = [];
  for (const j of wf.jobs.values()) {
    for (const s of j.steps) {
      const uses = s?.uses ?? '';
      if (/^actions\/cache(?:\/restore)?@/.test(uses)) bad.push(`${j.id}: ${uses}`);
      if (/^actions\/setup-node@/.test(uses) && (s.with.has('cache') || s.with.get('package-manager-cache') !== 'false')) {
        bad.push(`${j.id}: ${s.label} may restore a package-manager cache`);
      }
    }
  }
  return bad;
}

test('no release job restores a cache', () => {
  assert.deepEqual(cacheRestores(WF), []);
  // Positive controls: an actions/cache restore, a setup-node `cache:`, and a setup-node without
  // `package-manager-cache: false` are each reported.
  const pi = "      - uses: actions/setup-node@v7\n        with:\n          node-version: 24\n" + SETUP_NODE_NO_CACHE;
  assert.ok(TEXT.includes(pi), 'the setup-node block this test plants into is gone');
  const restore = plant(TEXT, "      # The runner image's own Node is whatever version the image carries; pin it as the other\n",
    '      - uses: actions/cache/restore@v6\n        with:\n          path: x\n          key: k\n\n' +
      "      # The runner image's own Node is whatever version the image carries; pin it as the other\n");
  assert.deepEqual(cacheRestores(readWorkflow(restore)), ['pi: actions/cache/restore@v6']);
  const npmCache = plant(TEXT, "      # build jobs do, for the IOTA staging step below.\n" + pi,
    "      # build jobs do, for the IOTA staging step below.\n" + pi + "          cache: npm\n");
  assert.equal(cacheRestores(readWorkflow(npmCache)).length, 1);
  const unset = plant(TEXT, "      # build jobs do, for the IOTA staging step below.\n" + pi,
    "      # build jobs do, for the IOTA staging step below.\n      - uses: actions/setup-node@v7\n        with:\n          node-version: 24\n");
  assert.equal(cacheRestores(readWorkflow(unset)).length, 1);
});

// The shipped link. src-tauri's [profile.release] links with fat LTO and one codegen unit. ci.yml's
// land/* and topic runs build the Windows and Pi checks with cargo's ordinary release linking
// instead, through cargo's CARGO_PROFILE_RELEASE_LTO / _CODEGEN_UNITS overrides; its runs on main, a
// release/* branch and a tag keep the profile, and scripts/require-green-ci accepts a release only on
// one of those. A release must never take the branch values, and nothing may move the profile
// behind the manifest's back. The check is per line, with a backslash-newline joined first (shell
// and Dockerfile join one even inside a word), and full-line `#` comments are not read: a comment
// changes no build. It is defence in depth against an edit that moves the profile, not a boundary
// against someone set on hiding one: a name built by indirection (`CARGO_${p}_RELEASE_LTO`) is out
// of its reach. It fails closed on prose, too: a step name, an echo or a trailing comment that names
// an override, a profile table or a rustc link flag is refused; reword it.
//  - no workflow but ci.yml, and neither release build entry point (build-linux.sh,
//    build-windows-cross.sh), has a line that names ANY CARGO_PROFILE_RELEASE_* variable, however
//    it would set it (`env:`, `export`, a `$GITHUB_ENV` line, a prefix on a command);
//  - no workflow, build script, ci.yml or Dockerfile.pi names a profile table to cargo, in any of
//    its spellings (`--config profile.release.lto=…`, `--config "profile.release={…}"`,
//    `[profile.release]`, `[profile]` with `release.lto`, quoted key parts, the inline table
//    `profile = { release = { … } }`);
//  - no line there hands cargo a config FILE (`cargo … --config <path>`): its tables are never
//    read here, so only the `key=value` form is allowed. Cargo is matched in any spelling that
//    names it (`"$CARGO"`, `${CARGO_BIN}`, `~/.cargo/bin/cargo`), and `cross` and the tauri CLI
//    count too; a cargo reached under another name (a shell function, an alias, tauri's
//    `--runner <script>`), arguments built in a variable or a bash array (`cargo build "${ARGS[@]}"`),
//    and tauri-action's `with: args:` (no release path uses it) are indirection, out of reach.
//    The tauri CLI's own `--config`/`-c` (a JSON or TOML file, or inline JSON) is refused as well:
//    its `build.runner.args` go straight onto cargo's command line (`--config ci/thin.toml`,
//    `--profile dev`), from a file this check never reads; inline JSON is refused even with a `=`
//    in it, since cargo's `key=value` never starts with `{`;
//  - no line there, nor a .cargo/config*, passes rustc a codegen-units or LTO flag
//    (`-Ccodegen-units=16` in RUSTFLAGS, `rustflags`, also as two list items `"-C", "lto"`, on one
//    line or on two consecutive ones as a multi-line array writes them, `cargo rustc -- -C lto=off`):
//    rustc takes those over the profile's;
//  - no tauri config in src-tauri (tauri.conf.json, a tauri.<platform>.conf.json the CLI merges over
//    it, or their json5/Tauri.toml forms) carries a `runner` key: its `args` go onto cargo's command
//    line on every `cargo tauri build|bundle` (`{"cmd":"cargo","args":["--profile","dev"]}`), the
//    same route as an inline `--config` that is refused above. A TOML dotted key counts
//    (`runner.args = …` under `[build]`, `build.runner.args = …` at the root); a quoted key part
//    (`[build."runner"]`) or a key split across lines is out of its scope;
//  - no .cargo/config* (repository root or src-tauri) carries any profile table, which cargo
//    would apply over the manifest;
//  - no workflow but ci.yml, no build script and not Dockerfile.pi builds with another profile than
//    release: a command that may run cargo (cut at `;`, `&`, `|`) passes no `--profile <name>` but
//    `release`, quoted or not, and no `--debug` (the tauri CLI's), whichever side of tauri's `--` it
//    is on; in a tauri CLI command (`cargo tauri build`, `cargo-tauri bundle`, `npx tauri build`,
//    `npx @tauri-apps/cli build`, global flags or a quote before the subcommand allowed; not a
//    `src-tauri` path) no short-flag cluster sets `-d` (`-d`, `-vd`, `'-d'`, `-dfradio`, but not
//    `-bdeb` or `-fradio`, whose rest is a value). rustup's own `--profile minimal` names no cargo
//    and passes. This check catches an honest edit in our own files, not a hostile one: a tauri
//    CLI reached through a variable (`"$TAURI" build -d`), `cargo tauri dev` and mobile builds
//    (`cargo tauri android build`), which the release entry points never use, and any further
//    spelling are out of its scope. A plain `cargo build` without `--release` is not refused: it
//    builds dev into target/debug, and every shipped artifact comes from target/…/release/bundle;
//  - in ci.yml and Dockerfile.pi every mention of CARGO_PROFILE_RELEASE_* is one of the exact lines
//    this design needs: the four step-env lines, whose fat value is the profile's on main,
//    release/* and tags; the two bare `--build-arg NAME`s; and the two ARGs, whose defaults (what
//    release.yml builds with, passing neither) are the profile's. So an ENV or a RUN prefix in the
//    Dockerfile, a `$GITHUB_ENV` line or a literal build-arg value in ci.yml, or any other profile
//    key is refused there too.
const CARGO_TAURI = process.env.CARGO_TAURI || path.join(ROOT, 'src-tauri', 'Cargo.toml');
const ANY_OVERRIDE = /CARGO_PROFILE_RELEASE_/;
// TOML allows a key part to be quoted (`["profile".release]`, `'"profile".release.lto=false'`), with
// spaces around the dots.
// And as an inline table (`profile = { release = { lto = false } }`, `--config 'profile={…}'`).
const PROFILE_TABLE = /["']?profile["']?\s*\.\s*["']?release|\[\s*["']?profile["']?\s*[\].]|["']?profile["']?\s*=\s*\{/;
// rustc's own codegen-units and LTO switches, short (`-Ccodegen-units`, `-C lto`) or long
// (`--codegen=lto`), the value also as the next item of a list (`["-C", "lto=off"]`); rustc reads
// `_` as `-` in them. The name must end there, so `git -C lto-src` (a directory) is not one.
const RUSTC_LINK_FLAG = /(?:-C|--codegen)["']?[\s,=]*["']?(?:codegen[-_]units|lto)(?![\w./-])/;
// The argument of each `--config` on a line that may run cargo: `key=value`, or else a file path.
// Cargo in any case or spelling (`cargo`, `"$CARGO"`, `${CARGO_BIN}`, `~/.cargo/bin/cargo`), `cross`,
// or the tauri CLI, which hands cargo whatever follows its `--`, and whose own `--config` can hand
// cargo arguments through `build.runner.args`. A `key=value` never starts with `{`: that is tauri's
// inline JSON, refused whatever it holds.
const CONFIG_ARG = /--config["']?(?:\s+|=)(?:"([^"]*)"|'([^']*)'|(\S+))/g;
const RUNS_CARGO = /cargo|\b(?:cross|tauri)\b/i;
// The tauri CLI's short `-c`, also after its no-value shorts in a cluster (`-vc`), quoted, or with the
// value attached (`-cci/release.json`, `-c'{…}'`), read only when its argument is a config (a JSON or
// TOML file, or inline JSON), so `sh -c '…'` and `sha256sum -c -` are not taken for one.
const TAURI_SHORT_CONFIG = /(?:^|\s)["']?-[vd]*c(?:["']?(?:\s+|=))?(?:"([^"]*)"|'([^']*)'|(\S+))/g;
const configFiles = (line) =>
  RUNS_CARGO.test(line)
    ? [
        ...[...line.matchAll(CONFIG_ARG)].map((m) => m[1] ?? m[2] ?? m[3]).filter((a) => !a.includes('=') || /^\s*\{/.test(a)),
        ...[...line.matchAll(TAURI_SHORT_CONFIG)].map((m) => m[1] ?? m[2] ?? m[3]).filter((a) => /\.(?:json5?|toml)$|^\s*\{/.test(a)),
      ]
    : [];
// A build with another profile than release: cargo's `--profile <name>` (any name but `release`,
// either quoted or not), the tauri CLI's `--debug`, and in a tauri CLI command any short-flag cluster
// that sets `d`. In clap only the no-value `-v` can stand before it; after a value-taking short
// (`-b -c -f -r -t`) the rest of the cluster is that flag's value, so `-dfradio` and
// `-dtx86_64-unknown-linux-gnu` set `-d`, and `-bdeb` and `-fradio` do not. The tauri CLI is the word
// itself (or `@tauri-apps/cli`) before a subcommand, with global flags (`-v`, `--`) or a quote
// allowed between them, so a `src-tauri` path (`install -d "$REPO/src-tauri/x"`, `find … -delete`)
// is not one.
// Read per command, so `test -d x && cargo …` and rustup's `--profile minimal` beside a cargo command
// are not taken for one.
const OTHER_PROFILE = /["']?--profile["']?(?:\s+|=)(?!["']?release["']?(?:\s|$))\S|--debug\b/;
const TAURI_CLI = /(?:^|[\s/"'])(?:(?:cargo-)?tauri|@tauri-apps\/cli)["']?\s+(?:["']?-\S*\s+)*["']?(?:build|bundle|dev)\b/i;
const DEBUG_CLUSTER = /(?:^|\s)["']?-v*d/;
const otherProfile = (line) =>
  line.split(/[;&|]/).some((c) => RUNS_CARGO.test(c) && (OTHER_PROFILE.test(c) || (TAURI_CLI.test(c) && DEBUG_CLUSTER.test(c))));
// rustc's flag on one line and its value on the next, as a multi-line TOML array writes them
// (`"-C",` then `"lto=off",`); a trailing comment on the first line is dropped before joining.
const splitLinkFlag = (lines, i) =>
  i + 1 < lines.length &&
  !RUSTC_LINK_FLAG.test(lines[i]) &&
  !RUSTC_LINK_FLAG.test(lines[i + 1]) &&
  RUSTC_LINK_FLAG.test(`${lines[i].replace(/\s#.*$/, '')} ${lines[i + 1]}`);
// Every format read here (YAML, bash, Dockerfile, TOML) comments with `#` only; `//usr/bin/env` is a
// command in bash, so `//` is not skipped. A line ending in `\` continues on the next, whose indent
// is dropped, so `CARGO_PROFILE_\` + `  RELEASE_LTO=false` reads as the one name it is. A comment
// never continues (bash ends it at the newline), so the line after one is read on its own.
function codeLines(text) {
  const lines = [];
  let open = '';
  for (const raw of text.split('\n')) {
    const l = open + raw.trim();
    open = '';
    if (!l || l.startsWith('#')) continue;
    if (l.endsWith('\\')) open = l.slice(0, -1);
    else lines.push(l);
  }
  if (open) lines.push(open);
  return lines;
}
function releaseProfile(cargoToml) {
  const section = cargoToml.split(/^\[profile\.release\]\s*$/m)[1]?.split(/^\[/m)[0] ?? '';
  const lto = section.match(/^lto\s*=\s*"?([\w]+)"?\s*$/m)?.[1];
  const cgu = section.match(/^codegen-units\s*=\s*(\d+)\s*$/m)?.[1];
  assert.ok(lto && cgu, 'src-tauri/Cargo.toml [profile.release] no longer states lto and codegen-units');
  return { LTO: lto, CODEGEN_UNITS: cgu };
}
const FAT_REFS = "(github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/heads/release/') || startsWith(github.ref, 'refs/tags/'))";
// A tauri config's `runner`, as a JSON key or a TOML key or table (`runner = …`, `[build.runner]`).
// A `.` counts only when a key part follows it, so prose like "runner." is not one.
const TAURI_RUNNER = /["']?\brunner["']?\s*(?:[:=]|\.\s*["']?\w)|\[\s*build\s*\.\s*runner\b/;
function linkProfileFindings({ workflows, buildScripts, cargoConfigs, tauriConfigs, ci, docker, cargo }) {
  const shipped = releaseProfile(cargo);
  const branch = { LTO: 'false', CODEGEN_UNITS: '16' };
  const bad = [];
  for (const [file, text] of [...workflows, ...buildScripts]) {
    for (const l of codeLines(text)) if (ANY_OVERRIDE.test(l)) bad.push(`${file}: names a link-profile override; only ci.yml's branch runs may: ${l}`);
  }
  for (const [file, text] of [...workflows, ...buildScripts, ['Dockerfile.pi', docker]]) {
    for (const l of codeLines(text)) if (otherProfile(l)) bad.push(`${file}: builds with another profile than release: ${l}`);
  }
  for (const [file, text] of [...workflows, ...buildScripts, ['ci.yml', ci], ['Dockerfile.pi', docker]]) {
    const lines = codeLines(text);
    lines.forEach((l, i) => {
      if (PROFILE_TABLE.test(l)) bad.push(`${file}: overrides a cargo profile table: ${l}`);
      for (const f of configFiles(l)) bad.push(`${file}: hands cargo a config file (${f}), whose profile this check cannot read: ${l}`);
      if (RUSTC_LINK_FLAG.test(l)) bad.push(`${file}: passes rustc a link flag over the profile's: ${l}`);
      if (splitLinkFlag(lines, i)) bad.push(`${file}: passes rustc a link flag over the profile's: ${l} ${lines[i + 1]}`);
    });
  }
  for (const [file, text] of tauriConfigs) {
    for (const l of codeLines(text)) if (TAURI_RUNNER.test(l)) bad.push(`${file}: sets a tauri runner, whose args reach cargo on every release build: ${l}`);
  }
  for (const [file, text] of cargoConfigs) {
    const lines = codeLines(text);
    lines.forEach((l, i) => {
      if (PROFILE_TABLE.test(l)) bad.push(`${file}: sets a cargo profile, which cargo applies over the manifest: ${l}`);
      if (RUSTC_LINK_FLAG.test(l)) bad.push(`${file}: passes rustc a link flag over the profile's: ${l}`);
      if (splitLinkFlag(lines, i)) bad.push(`${file}: passes rustc a link flag over the profile's: ${l} ${lines[i + 1]}`);
    });
  }
  const allowedCi = new Set();
  const allowedDocker = new Set();
  for (const key of ['LTO', 'CODEGEN_UNITS']) {
    const want = `\${{ ${FAT_REFS} && '${shipped[key]}' || '${branch[key]}' }}`;
    allowedCi.add(`CARGO_PROFILE_RELEASE_${key}: ${want}`);
    allowedCi.add(`--build-arg CARGO_PROFILE_RELEASE_${key}`);
    allowedDocker.add(`ARG CARGO_PROFILE_RELEASE_${key}=${shipped[key]}`);
    const set = codeLines(ci).filter((l) => l.startsWith(`CARGO_PROFILE_RELEASE_${key}:`));
    if (!set.length) bad.push(`ci.yml: sets no CARGO_PROFILE_RELEASE_${key}`);
    if (!codeLines(docker).includes(`ARG CARGO_PROFILE_RELEASE_${key}=${shipped[key]}`)) {
      const arg = docker.match(new RegExp(`^ARG\\s+CARGO_PROFILE_RELEASE_${key}=(\\S+)\\s*$`, 'm'))?.[1];
      bad.push(`Dockerfile.pi: ARG CARGO_PROFILE_RELEASE_${key} defaults to ${arg ?? '(nothing)'}, not the profile's ${shipped[key]}`);
    }
  }
  for (const l of codeLines(ci)) {
    if (ANY_OVERRIDE.test(l) && !allowedCi.has(l)) bad.push(`ci.yml: a link-profile mention that is not one of the expected lines: ${l}`);
  }
  for (const l of codeLines(docker)) {
    if (ANY_OVERRIDE.test(l) && !allowedDocker.has(l)) bad.push(`Dockerfile.pi: a link-profile mention that is not one of the two ARG defaults: ${l}`);
  }
  return bad;
}
const OTHER_WORKFLOWS = fs
  .readdirSync(path.dirname(WORKFLOW))
  .filter((f) => /\.ya?ml$/.test(f) && f !== path.basename(CI_WORKFLOW) && f !== path.basename(WORKFLOW))
  .map((f) => [f, fs.readFileSync(path.join(path.dirname(WORKFLOW), f), 'utf8')]);
const BUILD_WINDOWS_CROSS = process.env.BUILD_WINDOWS_CROSS || path.join(ROOT, 'scripts', 'build-windows-cross.sh');
const CARGO_CONFIGS = ['.cargo', path.join('src-tauri', '.cargo')].flatMap((dir) =>
  ['config', 'config.toml']
    .map((f) => path.join(dir, f))
    .filter((f) => fs.existsSync(path.join(ROOT, f)))
    .map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]),
);
// Every tauri config the CLI reads from src-tauri: tauri.conf.json, the platform files it merges over
// it, and their json5 / Tauri.toml spellings.
const TAURI_CONFIG_NAME = /^tauri(?:\.\w+)?\.conf\.json5?$|^Tauri(?:\.\w+)?\.toml$/;
const TAURI_CONFIGS = fs
  .readdirSync(path.join(ROOT, 'src-tauri'))
  .filter((f) => TAURI_CONFIG_NAME.test(f))
  .map((f) => [path.join('src-tauri', f), fs.readFileSync(path.join(ROOT, 'src-tauri', f), 'utf8')]);
const LINK = {
  workflows: [[path.basename(WORKFLOW), TEXT], ...OTHER_WORKFLOWS],
  buildScripts: [
    ['build-linux.sh', fs.readFileSync(BUILD_LINUX, 'utf8')],
    ['build-windows-cross.sh', fs.readFileSync(BUILD_WINDOWS_CROSS, 'utf8')],
  ],
  cargoConfigs: CARGO_CONFIGS,
  tauriConfigs: TAURI_CONFIGS,
  ci: CI_TEXT,
  docker: DOCKERFILE,
  cargo: fs.readFileSync(CARGO_TAURI, 'utf8'),
};

test('only ci.yml land/topic runs leave the shipped link profile; release, main, release/* and tags keep it', () => {
  assert.deepEqual(linkProfileFindings(LINK), []);
  const has = (findings, needle) =>
    assert.ok(findings.some((x) => x.includes(needle)), `not reported: ${needle}\ngot:\n  ${findings.join('\n  ') || '(nothing)'}`);
  // Positive controls, one per shape: each planted violation is reported.
  const release = plant(TEXT, '      - name: Build .deb in a debian:${{ matrix.base }} container\n        env:\n',
    '      - name: Build .deb in a debian:${{ matrix.base }} container\n        env:\n          CARGO_PROFILE_RELEASE_LTO: "false"\n');
  has(linkProfileFindings({ ...LINK, workflows: [[path.basename(WORKFLOW), release]] }), 'release.yml: names a link-profile override');
  const [, linux] = LINK.buildScripts[0];
  const [, cross] = LINK.buildScripts[1];
  const scripts = (name, text) => ({ ...LINK, buildScripts: [[name, text]] });
  has(linkProfileFindings(scripts('build-windows-cross.sh', `export CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16\n${cross}`)), 'build-windows-cross.sh: names a link-profile override');
  // Any profile key, not only the two this design uses.
  has(linkProfileFindings(scripts('build-windows-cross.sh', `export CARGO_PROFILE_RELEASE_OPT_LEVEL=0\n${cross}`)), 'CARGO_PROFILE_RELEASE_OPT_LEVEL');
  has(linkProfileFindings(scripts('build-linux.sh', plant(linux, 'cargo tauri build --features', 'cargo tauri build --config profile.release.lto=false --features'))), 'build-linux.sh: overrides a cargo profile table');
  // The inline-table spelling.
  has(linkProfileFindings(scripts('build-linux.sh', plant(linux, 'cargo tauri build --features', `cargo tauri build --config "profile.release={lto=false}" --features`))), 'profile.release={lto=false}');
  has(linkProfileFindings({ ...LINK, cargoConfigs: [['.cargo/config.toml', '[profile.release]\nlto = false\n']] }), 'sets a cargo profile');
  // The dotted-key spelling: [profile] with release.lto under it.
  has(linkProfileFindings({ ...LINK, cargoConfigs: [['src-tauri/.cargo/config.toml', '[profile]\nrelease.lto = false\n']] }), '[profile]');
  const anchor = `out of release.yml and the build scripts.\n          CARGO_PROFILE_RELEASE_LTO: \${{ ${FAT_REFS} && 'true'`;
  has(linkProfileFindings({ ...LINK, ci: plant(CI_TEXT, anchor, anchor.replace(/'true'$/, "'false'")) }), 'ci.yml: a link-profile mention that is not one of the expected lines');
  // The release/* clause itself: without it a release branch's run, the one require-green-ci
  // accepts for a tag, would link thin.
  has(linkProfileFindings({ ...LINK, ci: CI_TEXT.replaceAll(" || startsWith(github.ref, 'refs/heads/release/')", '') }), 'CARGO_PROFILE_RELEASE_CODEGEN_UNITS: ${{');
  // An override written to $GITHUB_ENV inside ci.yml would make main and release/* link thin too.
  const nai = '          python3 scripts/check-no-input-injection.py --self-test\n';
  has(linkProfileFindings({ ...LINK, ci: plant(CI_TEXT, nai, `          echo "CARGO_PROFILE_RELEASE_LTO=false" >> "$GITHUB_ENV"\n${nai}`) }), '>> "$GITHUB_ENV"');
  has(linkProfileFindings({ ...LINK, ci: plant(CI_TEXT, '--build-arg CARGO_PROFILE_RELEASE_LTO\n', '--build-arg CARGO_PROFILE_RELEASE_LTO=false\n') }), '--build-arg CARGO_PROFILE_RELEASE_LTO=false');
  has(linkProfileFindings({ ...LINK, docker: plant(DOCKERFILE, 'ARG CARGO_PROFILE_RELEASE_LTO=true', 'ARG CARGO_PROFILE_RELEASE_LTO=false') }), 'defaults to false');
  // `//` is no comment in bash: this line runs, and the export with it.
  has(linkProfileFindings(scripts('build-windows-cross.sh', `${cross}\n//usr/bin/env true; export CARGO_PROFILE_RELEASE_LTO=false\n`)), '//usr/bin/env true; export CARGO_PROFILE_RELEASE_LTO=false');
  // Quoted TOML key parts, in a config file and on the command line.
  has(linkProfileFindings({ ...LINK, cargoConfigs: [['.cargo/config.toml', '["profile".release]\nlto = false\n']] }), '["profile".release]');
  has(linkProfileFindings(scripts('build-linux.sh', plant(linux, 'cargo tauri build --features', `cargo tauri build --config '"profile".release.lto=false' --features`))), `'"profile".release.lto=false'`);
  // Dockerfile.pi is release.yml's Pi build: an ENV after the ARGs, or a prefix inside the RUN.
  const args = 'ARG CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1\n';
  has(linkProfileFindings({ ...LINK, docker: plant(DOCKERFILE, args, `${args}ENV CARGO_PROFILE_RELEASE_LTO=false\n`) }), 'ENV CARGO_PROFILE_RELEASE_LTO=false');
  has(linkProfileFindings({ ...LINK, docker: plant(DOCKERFILE, '    && ./scripts/build-linux.sh', '    && CARGO_PROFILE_RELEASE_LTO=off ./scripts/build-linux.sh') }), 'CARGO_PROFILE_RELEASE_LTO=off ./scripts/build-linux.sh');
  // The TOML inline table, in a config file and on the command line.
  has(linkProfileFindings({ ...LINK, cargoConfigs: [['.cargo/config.toml', 'profile = { release = { lto = false } }\n']] }), 'profile = { release = { lto = false } }');
  has(linkProfileFindings(scripts('build-linux.sh', plant(linux, 'cargo tauri build --features', `cargo tauri build --config 'profile={release={lto=false}}' --features`))), `'profile={release={lto=false}}'`);
  // A name split by a backslash-newline: shell joins it even mid-word, and so does a Dockerfile.
  has(linkProfileFindings(scripts('build-linux.sh', `${linux}\nexport CARGO_PROFILE_\\\nRELEASE_LTO=false\n`)), 'export CARGO_PROFILE_RELEASE_LTO=false');
  has(linkProfileFindings({ ...LINK, docker: plant(DOCKERFILE, args, `${args}ENV CARGO_PROFILE_\\\n    RELEASE_LTO=false\n`) }), 'ENV CARGO_PROFILE_RELEASE_LTO=false');
  // A comment ends at its newline: the line after `# … \` is a command, and is read.
  has(linkProfileFindings(scripts('build-windows-cross.sh', `${cross}\n# a note \\\nexport CARGO_PROFILE_RELEASE_LTO=false\n`)), 'build-windows-cross.sh: names a link-profile override');
  // A config FILE handed to cargo, in either spelling.
  has(linkProfileFindings(scripts('build-linux.sh', plant(linux, 'cargo tauri build --features', 'cargo tauri build --config "$REPO/scripts/thin.toml" --features'))), 'hands cargo a config file ($REPO/scripts/thin.toml)');
  has(linkProfileFindings({ ...LINK, ci: plant(CI_TEXT, nai, `          cargo build --release --config=ci/thin.toml\n${nai}`) }), 'hands cargo a config file (ci/thin.toml)');
  // Cargo run through a variable, a path, `cross` or the tauri CLI's pass-through after `--`; a
  // `--config` before `tauri` is cargo's own; and a second command on the line is its own. Cargo
  // reads a `.json` path as TOML, so the tauri cases plant one.
  for (const run of [
    '"$CARGO" build --release --config ci/thin.toml',
    '${CARGO} build --release --config ci/thin.toml',
    '$CARGO build --release --config ci/thin.toml',
    '"$CARGO_BIN" build --release --config ci/thin.toml',
    '~/.cargo/bin/cargo build --release --config ci/thin.toml',
    'cross build --release --config ci/thin.toml',
    'npx tauri build -- --config ci/thin.json',
    'cargo tauri build --config src-tauri/tauri.linux.conf.json -- --config ci/thin.json',
    'cargo --config ci/thin.json tauri build',
    'cargo tauri build --features radio; cargo build --release --config ci/thin.json',
    'cargo tauri build --features radio && cargo build --release --config ci/thin.json',
    'cargo build --features tauri --config ci/thin.json',
  ]) {
    const file = [...run.matchAll(/--config (\S+)/g)].at(-1)[1];
    has(linkProfileFindings(scripts('build-linux.sh', `${linux}\n${run}\n`)), `hands cargo a config file (${file}), whose profile this check cannot read: ${run}`);
  }
  // The tauri CLI's own config is refused too: its `build.runner.args` reach cargo's command line,
  // inline or from a file this check never reads, in the long and the short spelling.
  for (const [run, arg] of [
    [`cargo tauri build --config '{"build":{"runner":{"cmd":"cargo","args":["--config","ci/thin.toml"]}}}'`, '{"build":{"runner":{"cmd":"cargo","args":["--config","ci/thin.toml"]}}}'],
    [`cargo tauri build --config '{"build":{"runner":{"cmd":"cargo","args":["--profile","dev"]}}}'`, '{"build":{"runner":{"cmd":"cargo","args":["--profile","dev"]}}}'],
    [`cargo tauri build --config '{"build":{"runner":{"cmd":"cargo","args":["--config=ci/thin.toml"]}}}'`, '{"build":{"runner":{"cmd":"cargo","args":["--config=ci/thin.toml"]}}}'],
    ['cargo tauri build --config ci/release.json', 'ci/release.json'],
    ['cargo tauri build --config src-tauri/tauri.linux.conf.json --features radio', 'src-tauri/tauri.linux.conf.json'],
    ['"$CARGO" tauri build --config=tauri.ci.json', 'tauri.ci.json'],
    ['npx tauri build -c ci/release.json', 'ci/release.json'],
    ['cargo tauri build -c ci/release.toml', 'ci/release.toml'],
    [`cargo-tauri build -c '{"build":{"runner":{"cmd":"cargo","args":["--profile","dev"]}}}'`, '{"build":{"runner":{"cmd":"cargo","args":["--profile","dev"]}}}'],
    [`cargo tauri build -vc '{"build":{"runner":{"cmd":"cargo","args":["--profile","dev"]}}}'`, '{"build":{"runner":{"cmd":"cargo","args":["--profile","dev"]}}}'],
    ['cargo tauri build -c=ci/release.json', 'ci/release.json'],
    ["cargo tauri build '-c' ci/release.json", 'ci/release.json'],
    ["cargo build '--config' ci/thin.toml", 'ci/thin.toml'],
    ['cargo tauri build -cci/release.json', 'ci/release.json'],
    ['cargo tauri build -vcci/release.json', 'ci/release.json'],
    [`cargo tauri build -c'{"build":{"runner":{"cmd":"cargo","args":["--profile","dev"]}}}'`, '{"build":{"runner":{"cmd":"cargo","args":["--profile","dev"]}}}'],
  ]) {
    has(linkProfileFindings(scripts('build-linux.sh', `${linux}\n${run}\n`)), `hands cargo a config file (${arg}), whose profile this check cannot read: ${run}`);
  }
  // rustc's own codegen-units / LTO switches, wherever they ride: RUSTFLAGS, `cargo rustc --`, a
  // cargo config's rustflags.
  const rustflags = 'export RUSTFLAGS="${RUSTFLAGS:+$RUSTFLAGS }--remap-path-prefix=$HOME=~"';
  has(linkProfileFindings(scripts('build-linux.sh', plant(linux, rustflags, `${rustflags}\nexport RUSTFLAGS="$RUSTFLAGS -Ccodegen-units=16"`))), '-Ccodegen-units=16');
  has(linkProfileFindings(scripts('build-windows-cross.sh', plant(cross, rustflags, `${rustflags}\nexport RUSTFLAGS="$RUSTFLAGS -C codegen_units=16"`))), '-C codegen_units=16');
  has(linkProfileFindings({ ...LINK, ci: plant(CI_TEXT, nai, `          cargo rustc --release -- --codegen=lto=off\n${nai}`) }), '--codegen=lto=off');
  has(linkProfileFindings({ ...LINK, cargoConfigs: [['.cargo/config.toml', '[build]\nrustflags = ["-Clto=off"]\n']] }), 'passes rustc a link flag');
  // The flag and its value as two items of the list, on one line or on two (a trailing comment and a
  // comment line between them change nothing), in a cargo config or a heredoc that writes one.
  has(linkProfileFindings({ ...LINK, cargoConfigs: [['.cargo/config.toml', '[build]\nrustflags = ["-C", "codegen-units=16"]\n']] }), 'passes rustc a link flag');
  has(linkProfileFindings({ ...LINK, cargoConfigs: [['.cargo/config.toml', '[build]\nrustflags = [\n  "-C",\n  "lto=off",\n]\n']] }), 'passes rustc a link flag over the profile\'s: "-C", "lto=off",');
  has(linkProfileFindings({ ...LINK, cargoConfigs: [['src-tauri/.cargo/config.toml', "[build]\nrustflags = [\n  '-C', # rustc\n  # thin\n  'codegen-units=16',\n]\n"]] }), "'codegen-units=16',");
  has(linkProfileFindings({ ...LINK, cargoConfigs: [['.cargo/config.toml', '[build]\nrustflags = [\n  "--codegen",\n  "lto=off",\n]\n']] }), '"--codegen", "lto=off",');
  has(linkProfileFindings(scripts('build-linux.sh', `${linux}\ncat > .cargo/config.toml <<'EOF'\n[build]\nrustflags = [\n  "-C",\n  "lto=off",\n]\nEOF\n`)), 'build-linux.sh: passes rustc a link flag');
  has(linkProfileFindings(scripts('build-linux.sh', `${linux}\nexport RUSTFLAGS="-C lto"\n`)), 'RUSTFLAGS="-C lto"');
  // Negative controls: a comment that names each shape, and a key=value `--config` with no profile
  // in it, are not reported.
  assert.deepEqual(linkProfileFindings(scripts('build-linux.sh', `${linux}\n# never: -Ccodegen-units=16, profile = { release = {} }, --config thin.toml\n`)), []);
  assert.deepEqual(linkProfileFindings(scripts('build-linux.sh', plant(linux, 'cargo tauri build --features', "cargo tauri build --config 'net.git-fetch-with-cli=true' --features"))), []);
  // Another profile than release, on either side of tauri's `--`, and tauri's debug build.
  for (const run of [
    'cargo tauri build --debug',
    'npx tauri build -d --features radio',
    'cargo tauri build -- --profile dev',
    'cargo tauri build -- --profile=release-thin',
    '"$CARGO" build --profile "dev"',
    'cross build --profile ci',
    'test -d target && cargo tauri build --debug',
    'cargo tauri build -vd',
    'cargo tauri build -dv',
    'cargo tauri build -db deb',
    "cargo tauri build '-d'",
    'cargo build "--profile" dev',
    "cargo build --profile 'dev'",
    'npm run tauri build -- --debug',
    'cargo tauri build -dtx86_64-unknown-linux-gnu',
    'cargo tauri build -df=radio',
    'cargo tauri build -dfradio,custom-protocol',
    'cargo tauri build -vdbdeb,appimage',
    'cargo tauri -v build -d',
    'cargo tauri --verbose build -d',
    'cargo tauri "build" -d',
    'npx @tauri-apps/cli build -d',
    'npm run tauri -- build -d',
    'cargo tauri bundle -d',
    'cargo-tauri build -d',
    'node_modules/.bin/tauri build -d',
    'cargo "tauri" build -d',
  ]) {
    has(linkProfileFindings(scripts('build-linux.sh', `${linux}\n${run}\n`)), `build-linux.sh: builds with another profile than release: ${run}`);
  }
  has(linkProfileFindings({ ...LINK, workflows: [[path.basename(WORKFLOW), plant(TEXT, '/tmp/rustup-init -y', 'cargo tauri build --debug\n          /tmp/rustup-init -y')]] }), 'release.yml: builds with another profile than release');
  has(linkProfileFindings({ ...LINK, docker: `${DOCKERFILE}\nRUN cargo build --profile dev\n` }), 'Dockerfile.pi: builds with another profile than release');
  // A Dockerfile.pi edit that rewrites the build script into a debug build.
  has(linkProfileFindings({ ...LINK, docker: `${DOCKERFILE}\nRUN sed -i 's/tauri build/tauri build -d/' scripts/build-linux.sh\n` }), "Dockerfile.pi: builds with another profile than release: RUN sed -i 's/tauri build/tauri build -d/'");
  // A tauri runner in any tauri config the CLI reads: the object form in a platform file, the string
  // form in tauri.conf.json, and Tauri.toml's key and table.
  assert.ok(LINK.tauriConfigs.some(([f]) => f === path.join('src-tauri', 'tauri.conf.json')), 'src-tauri/tauri.conf.json is not read');
  for (const f of ['tauri.conf.json', 'tauri.linux.conf.json', 'tauri.windows.conf.json5', 'Tauri.toml', 'Tauri.macos.toml']) {
    assert.ok(TAURI_CONFIG_NAME.test(f), `a tauri config the CLI reads is not read: ${f}`);
  }
  for (const f of ['tauri.conf.json.bak', 'my-tauri.conf.json', 'Cargo.toml']) assert.ok(!TAURI_CONFIG_NAME.test(f), `not a tauri config: ${f}`);
  const [, tauriConf] = LINK.tauriConfigs.find(([f]) => f === path.join('src-tauri', 'tauri.conf.json'));
  for (const [file, text] of [
    ['src-tauri/tauri.linux.conf.json', '{\n  "build": {\n    "runner": { "cmd": "cargo", "args": ["--profile", "dev"] }\n  }\n}\n'],
    ['src-tauri/tauri.conf.json', tauriConf.replace(/"build"\s*:\s*\{/, '"build": {\n    "runner": "ci/thin-cargo",')],
    ['src-tauri/Tauri.toml', '[build]\nrunner = { cmd = "cargo", args = ["--profile", "dev"] }\n'],
    ['src-tauri/Tauri.toml', '[build.runner]\ncmd = "cargo"\nargs = ["--profile", "dev"]\n'],
    ['src-tauri/Tauri.toml', '[build]\nrunner.args = ["--profile", "dev"]\n'],
    ['src-tauri/Tauri.toml', 'build.runner.args = ["--profile", "dev"]\n'],
  ]) {
    has(linkProfileFindings({ ...LINK, tauriConfigs: [...LINK.tauriConfigs, [file, text]] }), `${file}: sets a tauri runner`);
  }
  // A key that only holds the word, and the word as a value or in prose, are not a runner.
  assert.deepEqual(linkProfileFindings({ ...LINK, tauriConfigs: [...LINK.tauriConfigs, ['src-tauri/tauri.linux.conf.json', '{\n  "testRunner": "x",\n  "testrunner": "x",\n  "runnerArgs": "x",\n  "kind": "runner",\n  "note": "the runner."\n}\n']] }), []);
  // The release profile by name (quoted too), rustup's own profile, `-d` outside a tauri CLI command
  // (even one that names `.cargo`, a `src-tauri` path or a `tauri-…` directory), and ci.yml's
  // branch runs, which may build however they like.
  assert.deepEqual(linkProfileFindings(scripts('build-linux.sh', `${linux}\ncargo build --profile release\ncargo tauri build -bdeb\ncargo tauri build -fradio\ncargo tauri build -b deb -t x86_64-unknown-linux-gnu\ncargo build --profile "release"\ncargo build --profile 'release'\ncargo tauri build -- --profile=release\ninstall -d "$REPO/src-tauri/resources/hamlib"\ninstall -d "$REPO/vendor/tauri-plugin-x/res"\ncp -d lib.so src-tauri/resources/\nfind "$REPO/src-tauri/target/release/bundle/appimage" -name '*.AppImage.sig' -delete 2>/dev/null || true\nfind "$REPO/src-tauri/x" -name '*.sig' -delete\nrustup toolchain install 1.93.1 --profile minimal && cargo tauri build\nunzip -d out x.zip; cargo tauri build\ninstall -d "$HOME/.cargo/bin"\n`)), []);
  assert.deepEqual(linkProfileFindings({ ...LINK, ci: plant(CI_TEXT, nai, `          cargo test --profile dev\n${nai}`) }), []);
  // A git `-C <dir>` whose name starts with a flag's word, a shell's `-c` and a checksum's `-c`, and a
  // multi-line list whose `-C` takes another value.
  assert.deepEqual(linkProfileFindings(scripts('build-linux.sh', `${linux}\ngit -C lto-src status\ngit -C codegen-units.d log\n`)), []);
  assert.deepEqual(linkProfileFindings(scripts('build-linux.sh', `${linux}\nsh -c 'cargo tauri build --features radio'\necho "$sha  cargo.tgz" | sha256sum -c -\n`)), []);
  assert.deepEqual(linkProfileFindings({ ...LINK, cargoConfigs: [['.cargo/config.toml', '[build]\nrustflags = [\n  "-C",\n  "target-cpu=native",\n]\n']] }), []);
});

// ---- The contest rules-signing key, read out of the source ---------------------------------------
// Two jobs read `PUBLIC_KEY` from src-tauri/src/fd_rules_feed.rs: release.yml's `rules-key` gate, and
// fd-rules.yml's publish job, where an EMPTY key means "this app reads the file unsigned, publish it
// unsigned". A read that cannot find or parse the line must therefore FAIL, never come out empty: a
// reformatted line read as "" would publish an unsigned file beside the old signature, and every keyed
// install would refuse every update from then on. Both reads run here on copies of the real source
// with the declaration line replaced, and fd-rules.yml's read takes the file through `gh api` at the
// run's commit (a stand-in `gh` serves it), never from the job that ran this repository's code.
const FD_RULES_WORKFLOW = process.env.FD_RULES_WORKFLOW || path.join(ROOT, '.github', 'workflows', 'fd-rules.yml');
const FD_RULES_TEXT = fs.readFileSync(FD_RULES_WORKFLOW, 'utf8');
const FD_RULES_WF = readWorkflow(FD_RULES_TEXT, path.basename(FD_RULES_WORKFLOW));
const FEED_SOURCE = fs.readFileSync(path.join(ROOT, 'src-tauri', 'src', 'fd_rules_feed.rs'), 'utf8');
const KEY_DECL = 'pub(crate) const PUBLIC_KEY: &str = "";';
const GOOD_KEY = `RW${'Ab+/9'.repeat(10)}Zz09`;
const RULES_KEY_STEP = 'Refuse an empty or malformed PUBLIC_KEY';
const FEED_KEY_STEP = 'Read the rules-signing public key at this commit';
// The declaration replaced by `decl`, in a copy of the real file.
// The live declaration line, whatever key it holds, found by its prefix so the key commit cannot strand it.
const LIVE_DECL = FEED_SOURCE.split('\n').find((l) => l.startsWith('pub(crate) const PUBLIC_KEY: &str = '));
const LIVE_KEY = (LIVE_DECL || '').match(/"([^"]*)"/)?.[1] ?? '';
const feedWith = (decl) => plant(FEED_SOURCE, LIVE_DECL, decl);
const KEY_CASES = {
  empty: KEY_DECL,
  keyed: `pub(crate) const PUBLIC_KEY: &str = "${GOOD_KEY}";`,
  // rustfmt or a hand edit wrapping the line after `=`.
  wrapped: `pub(crate) const PUBLIC_KEY: &str =\n    "${GOOD_KEY}";`,
  // A visibility or type change: the value is still "", but the line is not the one this reads.
  reformatted: 'pub const PUBLIC_KEY: &str = "";',
  retyped: `pub(crate) const PUBLIC_KEY: &'static str = "${GOOD_KEY}";`,
  // Renamed away: no declaration at all.
  missing: 'pub(crate) const RULES_PUBLIC_KEY: &str = "";',
  // Two declarations (one per cfg, say): which one the app is built with is not readable here.
  twice: `${KEY_DECL}\n#[cfg(feature = "x")]\npub(crate) const PUBLIC_KEY: &str = "${GOOD_KEY}";`,
  blank: 'pub(crate) const PUBLIC_KEY: &str = " ";',
  short: `pub(crate) const PUBLIC_KEY: &str = "${GOOD_KEY.slice(0, -1)}";`,
  comment: `pub(crate) const PUBLIC_KEY: &str = "untrusted comment: minisign public key ${GOOD_KEY}";`,
};

function runKeyStep(step, source, { ghFails = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-rules-key-'));
  try {
    const at = (...p) => path.join(dir, ...p);
    for (const d of ['src-tauri/src', 'bin', 'tmp']) fs.mkdirSync(at(d), { recursive: true });
    fs.writeFileSync(at('src-tauri', 'src', 'fd_rules_feed.rs'), source);
    fs.writeFileSync(at('served.rs'), source);
    // `gh api -H … repos/<repo>/contents/<path>?ref=<sha>`: serves the file only at the run's commit.
    fs.writeFileSync(at('bin', 'gh'), [
      '#!/bin/bash',
      ghFails ? 'echo "HTTP 502" >&2; exit 1' : ':',
      'url="${@: -1}"',
      'case "$url" in',
      `  "repos/owner/nexus/contents/src-tauri/src/fd_rules_feed.rs?ref=c0ffee") cat "${at('served.rs')}" ;;`,
      '  *) echo "unexpected gh call: $*" >&2; exit 1 ;;',
      'esac',
      '',
    ].join('\n'));
    fs.chmodSync(at('bin', 'gh'), 0o755);
    fs.writeFileSync(at('out.txt'), '');
    const r = spawnSync('bash', ['-e', '-c', step.run], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${at('bin')}:${process.env.PATH}`, RUNNER_TEMP: at('tmp'), GITHUB_OUTPUT: at('out.txt'), GITHUB_SHA: 'c0ffee', GH_REPO: 'owner/nexus', GH_TOKEN: 'x' },
    });
    return { status: r.status, out: `${r.stdout}${r.stderr}`, outputs: fs.readFileSync(at('out.txt'), 'utf8') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const REFUSED_READS = {
  wrapped: 'is not `pub(crate) const PUBLIC_KEY: &str = "<key>";` on one line',
  reformatted: 'is not `pub(crate) const PUBLIC_KEY: &str = "<key>";` on one line',
  retyped: 'is not `pub(crate) const PUBLIC_KEY: &str = "<key>";` on one line',
  missing: 'declares PUBLIC_KEY 0 times, not once',
  twice: 'declares PUBLIC_KEY 2 times, not once',
  blank: 'is not `pub(crate) const PUBLIC_KEY: &str = "<key>";` on one line',
  short: 'is not `pub(crate) const PUBLIC_KEY: &str = "<key>";` on one line',
  comment: 'is not `pub(crate) const PUBLIC_KEY: &str = "<key>";` on one line',
};

test("release.yml's rules-key gate passes a well-formed key and refuses an empty, missing or unreadable one", () => {
  const step = findStep(WF, 'rules-key', RULES_KEY_STEP);
  const ok = runKeyStep(step, feedWith(KEY_CASES.keyed));
  assert.equal(ok.status, 0, ok.out);
  assert.ok(ok.out.includes(`Rules-signing key: ${GOOD_KEY}`), ok.out);
  const refused = (name, needle) => {
    const r = runKeyStep(step, feedWith(KEY_CASES[name]));
    assert.notEqual(r.status, 0, `the ${name} declaration was accepted:\n${r.out}`);
    assert.ok(r.out.includes(needle), `the ${name} declaration was refused for the wrong reason. Expected "${needle}", got:\n${r.out}`);
  };
  refused('empty', 'PUBLIC_KEY is empty');
  for (const [name, needle] of Object.entries(REFUSED_READS)) refused(name, needle);
  // The source as it is today reads: the read itself works on the real line, and the shipped key passes.
  assert.ok(LIVE_DECL, 'fd_rules_feed.rs has no PUBLIC_KEY declaration');
  assert.ok(LIVE_KEY.startsWith('RW'), `the shipped PUBLIC_KEY is not a minisign key: ${LIVE_DECL}`);
  const today = runKeyStep(step, FEED_SOURCE);
  assert.equal(today.status, 0, today.out);
  assert.ok(today.out.includes(`Rules-signing key: ${LIVE_KEY}`), today.out);
});

test("fd-rules.yml publishes unsigned only on an empty key it read, and fails on a key it cannot read", () => {
  const publish = FD_RULES_WF.jobs.get('publish');
  assert.ok(publish, 'fd-rules.yml has no publish job');
  const step = findStep(FD_RULES_WF, 'publish', FEED_KEY_STEP);
  const empty = runKeyStep(step, feedWith(KEY_CASES.empty));
  assert.equal(empty.status, 0, empty.out);
  assert.equal(empty.outputs, 'pubkey=\n');
  const keyed = runKeyStep(step, feedWith(KEY_CASES.keyed));
  assert.equal(keyed.status, 0, keyed.out);
  assert.equal(keyed.outputs, `pubkey=${GOOD_KEY}\n`);
  for (const [name, needle] of Object.entries(REFUSED_READS)) {
    const r = runKeyStep(step, feedWith(KEY_CASES[name]));
    assert.notEqual(r.status, 0, `the ${name} declaration was read as ${JSON.stringify(r.outputs)}:\n${r.out}`);
    assert.ok(r.out.includes(needle), `the ${name} declaration was refused for the wrong reason. Expected "${needle}", got:\n${r.out}`);
    assert.equal(r.outputs, '', `the ${name} declaration still set an output`);
  }
  // The file comes from the API at this commit, not from the checkout a repo-code job staged: a
  // failed fetch fails the step, it does not read as "no key".
  const down = runKeyStep(step, feedWith(KEY_CASES.keyed), { ghFails: true });
  assert.notEqual(down.status, 0, down.out);
  assert.equal(down.outputs, '');
  // The steps that sign take the key from this step, in this job, and never from the validate job.
  const id = stepId(step);
  assert.ok(id, `"${FEED_KEY_STEP}" has no id`);
  const keyIndex = publish.steps.indexOf(step);
  let gated = 0;
  for (const s of publish.steps.filter(Boolean)) {
    const text = s.entries.map((e) => e.value).join('\n');
    assert.ok(!/needs\.validate\.outputs/.test(text), `step "${s.label}" in publish reads an output of the validate job`);
    // The steps that install or run minisign (not one that only mentions it in a comment).
    if (/^\s*minisign -|apt-get install[^\n]*\bminisign\b/m.test(s.run ?? '')) {
      assert.ok(s.index > keyIndex, `step "${s.label}" runs before the key is read`);
      const cond = s.entries.find((e) => e.path.length === 5 && e.path[4] === 'if')?.value;
      assert.equal(cond, `steps.${id}.outputs.pubkey != ''`, `step "${s.label}" is not conditioned on the key this job read`);
      gated++;
    }
  }
  assert.equal(gated, 2, 'expected two minisign steps (install, sign) in publish');
  assert.ok(!/outputs\.pubkey|pubkey:/.test(FD_RULES_TEXT.split(/^  publish:/m)[0]), 'the validate job still hands out a key');
});

// ── RepeaterBook: only the operator's own token, never an access built in ────────────────────────
// Until December 2026 the source held the address of a server of ours that was to fetch
// RepeaterBook's data for everybody, and the name of a key to be compiled in for it. Both are gone, and
// a build can hold neither while no tracked file names them. The names are put together here so that
// this file is not one.
test('no source names a shared RepeaterBook server or a key for one', () => {
  const naming = (needle) => {
    const r = spawnSync(
      'git',
      ['-C', ROOT, 'grep', '-lF', '-e', needle, '--', '.', ':!CHANGELOG.md', ':!docs/RELEASE_NOTES*'],
      { encoding: 'utf8' },
    );
    // git grep: 0 found, 1 found nothing, anything else did not look.
    assert.ok(r.status === 0 || r.status === 1, `git grep failed (${r.status}): ${r.stderr}`);
    return r.stdout.split('\n').filter(Boolean);
  };
  // CONTROL: the address Nexus does ask, with the operator's token, is found.
  assert.ok(naming('www.repeaterbook.com/api/export.php').includes('crates/propagation/src/live/repeaterbook.rs'));
  for (const needle of [['rb', 'hamradiotools', 'io'].join('.'), ['NEXUS', 'RB', 'CLIENT', 'KEY'].join('_')]) {
    assert.deepEqual(naming(needle), [], `${needle} is named again`);
  }
});
