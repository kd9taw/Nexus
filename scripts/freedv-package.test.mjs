// Does every package get the FreeDV helper, and would its absence be seen?
//
//   node --test scripts/freedv-package.test.mjs
//
// The check on a finished package (check-freedv-package.sh) is run here on made-up packages, because
// a check that has never refused anything is no check: one right, and one for each way to be wrong.
// Their helper is a shell script with 10 MB behind it that answers as the real one does. That the
// real one is in a real package is checked where packages are built, by the same script.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(path.join(REPO, file), 'utf8');
const VERSION = read('crates/freedv-helper/Cargo.toml').match(/^version = "(.*)"$/m)[1];

/** A program that says `version` and, half a second after a HELLO, a frame of type 0x81 (or `answer`).
 *  Like the real one it ends without an answer when its input has closed by then. */
function helper(file, { version = `nexus-radev2 ${VERSION}, protocol 1, RADE V2 (rade_c 2.5), callsign`, answer = '\\201', bytes = 11_000_000 } = {}) {
  const script = `#!/bin/bash\nif [ "$1" = --version ]; then echo '${version}'; exit 0; fi\nhead -c 11 >/dev/null; if IFS= read -t 0.5 -r _; then exit 1; elif [ $? -le 128 ]; then exit 1; fi; printf '${answer}'; exit 0\n`;
  writeFileSync(file, script + '\n'.repeat(bytes));
  chmodSync(file, 0o755);
}

/** The unpacked package a .deb makes, right in everything. */
function unpacked(t, options) {
  const root = mkdtempSync(path.join(tmpdir(), 'freedv-package-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'usr/lib/Nexus/resources/freedv');
  mkdirSync(dir, { recursive: true });
  cpSync(path.join(REPO, 'licenses/freedv'), dir, { recursive: true });
  const program = path.join(dir, 'nexus-radev2');
  helper(program, options);
  return { root, dir, program };
}

function check(...args) {
  const run = spawnSync('bash', [path.join(REPO, 'scripts/check-freedv-package.sh'), ...args], { encoding: 'utf8' });
  return { ok: run.status === 0, said: run.stdout + run.stderr };
}

function refused(run, why) {
  assert.equal(run.ok, false, `it went through: ${run.said}`);
  assert.match(run.said, why);
}

test('a right package goes through, and is started', (t) => {
  const { root, program } = unpacked(t);
  const run = check(root, program);
  assert.ok(run.ok, run.said);
  assert.match(run.said, /says nexus-radev2/);
});

test('a package without the helper is refused, or with two, or with one where Nexus does not look', (t) => {
  const { root, dir, program } = unpacked(t);
  const elsewhere = path.join(root, 'usr/lib/Nexus/nexus-radev2');
  cpSync(program, elsewhere);
  refused(check(root), /more than one/);
  rmSync(program);
  refused(check(root), /where Nexus does not look/);
  rmSync(elsewhere);
  assert.ok(existsSync(dir));
  refused(check(root), /there is no nexus-radev2/);
});

test('the helper under the name it had before is no part of a package', (t) => {
  const { root, dir, program } = unpacked(t);
  for (const old of ['nexus-freedv', 'nexus-freedv.exe']) {
    const left = path.join(dir, old);
    cpSync(program, left);
    refused(check(root), /under its old name/);
    rmSync(left);
  }
  assert.ok(check(root).ok, 'CONTROL: without it the package is right');
  // The bundler takes everything in the folder, and a tree that was built in before still holds it.
  const clean = code('scripts/build-freedv-helper.sh').split('\n').filter((l) => l.startsWith('rm -f ')).join('\n');
  for (const old of ['nexus-freedv', 'nexus-freedv.exe']) assert.ok(clean.includes(`"$DEST/${old}"`), `${old} is taken out of the folder before a build`);
});

test('a license text that is missing or changed is refused', (t) => {
  const { root, dir } = unpacked(t);
  const text = path.join(dir, 'COPYING.opus.txt');
  writeFileSync(text, 'other words');
  refused(check(root), /COPYING\.opus\.txt is missing beside it, or is another text/);
  rmSync(text);
  refused(check(root), /COPYING\.opus\.txt is missing beside it, or is another text/);
});

test('another program than the one that was built is refused', (t) => {
  const { root } = unpacked(t);
  const built = path.join(root, 'built');
  helper(built, { bytes: 12_000_000 });
  refused(check(root, built), /not the one that was built/);
});

test('a stand-in, another version, no callsigns, no answer, not executable: each is refused', (t) => {
  const wrong = [
    [{ bytes: 500_000 }, /without the FreeDV library/],
    [{ version: 'nexus-radev2 0.0.9, protocol 1, RADE V2 (rade_c 2.5), callsign' }, /it says/],
    [{ version: `nexus-radev2 ${VERSION}, protocol 9, RADE V2 (rade_c 2.5), callsign` }, /it says/],
    [{ version: `nexus-radev2 ${VERSION}, protocol 1, RADE V2 (rade_c 2.5), no callsign` }, /it says/],
    [{ answer: '\\211' }, /does not answer HELLO/],
    [{ answer: '' }, /does not answer HELLO/],
  ];
  for (const [options, why] of wrong) refused(check(unpacked(t, options).root), why);
  const { root, program } = unpacked(t);
  chmodSync(program, 0o644);
  refused(check(root), /not executable/);
});

test('a Windows program is not started here, and its DLLs must be read', (t) => {
  const { root, program } = unpacked(t);
  renameSync(program, `${program}.exe`);
  // No Windows program at all: where there is an objdump, no DLL name comes out of it.
  const run = check(root);
  if (spawnSync('objdump', ['--version']).status === 0) refused(run, /no DLL names were read/);
  else assert.match(run.said, /not started/);
});

test('the bundler takes the helper, and its license texts, into the folder Nexus looks in', () => {
  const { resources } = JSON.parse(read('src-tauri/tauri.conf.json')).bundle;
  assert.equal(resources['resources/freedv/*'], 'resources/freedv/');
  assert.equal(resources['../licenses/freedv/*'], 'resources/freedv/');
  assert.match(read('crates/tempo-audio/src/freedv_proc.rs'), /replace\("hamlib\/", "freedv\/"\)/);
});

test('every platform the library is built for has the release gate, and the other way round', () => {
  const list = read('crates/freedv-sys/build.rs').match(/let packaged = \[([^\]]*)\]/)[1];
  const built = [...list.matchAll(/"(\w+)-(?:\w+)-(linux|darwin|windows)/g)].map(([, arch, os]) => `${os === 'darwin' ? 'macos' : os} ${arch}`);
  const gate = [...read('src-tauri/freedv_gate.rs').matchAll(/^ {8}\("(\w+)", "(\w+)"\) => Some/gm)].map(([, os, arch]) => `${os} ${arch}`);
  assert.equal(built.length, 5);
  assert.deepEqual(built.sort(), gate.sort());
});

// Code only: a script that merely names the other in a comment does not run it.
const code = (file) => read(file).split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

test('each build script stages the helper before the bundler runs, and looks in the package after', () => {
  const bundler = /cargo tauri build --(?:features|target)/;
  for (const [file, looksAfter] of [
    ['scripts/build-linux.sh', true],
    ['scripts/build-windows-cross.sh', true],
    ['scripts/build-windows.sh', false],
  ]) {
    const text = code(file);
    const [stages, bundles] = [text.search(/bash "\$REPO\/scripts\/build-freedv-helper\.sh"/), text.search(bundler)];
    assert.ok(stages > 0 && bundles > stages, `${file} does not stage it before it bundles`);
    if (looksAfter) assert.ok(text.lastIndexOf('check-freedv-package.sh') > bundles, `${file} does not look in the package`);
  }
  // Both packages of the Linux build: the .deb and the finished AppImage. In the AppImage the program
  // is not byte for byte the built one: linuxdeploy writes a library path into it.
  const linux = code('scripts/build-linux.sh');
  assert.match(linux, /check-freedv-package\.sh" "\$debdir" "\$REPO\/src-tauri\/resources\/freedv\/nexus-radev2"\n/);
  assert.match(linux, /check-freedv-package\.sh" "\$work\/final\/squashfs-root"\n/);
  // The Raspberry Pi's come out of the same script.
  assert.match(code('scripts/Dockerfile.pi'), /\.\/scripts\/build-linux\.sh/);
  assert.match(code('scripts/deb-install-test.sh'), /"\$freedv" --version/);
});

// One step of release.yml, by its name: from its `- name:` line to the next step or job.
function step(name) {
  const text = code('.github/workflows/release.yml');
  const at = text.indexOf(`- name: ${name}\n`);
  assert.ok(at > 0, `release.yml has no step "${name}"`);
  return { at, run: text.slice(at).split(/\n {6}- |\n {2}\w/)[0] };
}

test('the macOS release stages the helper before it compiles, signs it with the others, and looks in the app', () => {
  const [stage, compile, sign, bundle] = [
    'Stage the FreeDV helper (nexus-radev2)', 'Compile the app', 'Sign the bundled Hamlib binaries', 'Bundle, sign and notarize the DMG',
  ].map(step);
  assert.match(stage.run, /bash scripts\/build-freedv-helper\.sh/);
  assert.ok(stage.at < compile.at && compile.at < sign.at && sign.at < bundle.at);
  assert.match(sign.run, /fd=src-tauri\/resources\/freedv\n/);
  assert.match(sign.run, /find "\$hl" "\$fd" -type f/);
  assert.match(step('Check every Mach-O against the minimum macOS before signing').run, /--require nexus-radev2 src-tauri\/resources\/freedv/);
  assert.match(step('Verify the artifacts').run, /check-freedv-package\.sh "\$app"/);
});

test('the release looks for the helper in what it ships on every platform, and starts it on Windows and a clean Mac', () => {
  for (const [name, looks] of [
    ['Verify artifacts', /check-freedv-package\.sh \/tmp\/dc src-tauri\/resources\/freedv\/nexus-radev2\n/],
    ['Verify artifacts', /check-freedv-package\.sh "\$appdir\/squashfs-root"\n/],
    ['Verify installer', /check-freedv-package\.sh \/tmp\/setup src-tauri\/resources\/freedv\/nexus-radev2\.exe/],
    ['The installed FreeDV helper starts and answers', /check-freedv-package\.sh "\$\(dirname "\$exe"\)"/],
    ['Mount the DMG and Gatekeeper-assess the app', /check-freedv-package\.sh "\$RUNNER_TEMP\/Nexus\.app"/],
  ]) assert.match(step(name).run, looks, name);
});

// The step itself, run as GitHub runs it, on a made-up install; `cygpath` is all it needs of Windows.
// `find` ends with 1 when it could not read some folder, also when it found the program.
const root = process.getuid?.() === 0 && 'root can read every folder';
test('smoke-windows goes on past a folder it cannot read, and says so when Nexus is not there', { skip: root }, (t) => {
  let locked = [];
  t.after(() => locked.forEach((dir) => chmodSync(dir, 0o755))); // first, so that the rest can be removed
  const at = unpacked(t).root;
  const local = path.join(at, 'usr/lib');
  const bin = path.join(at, 'bin');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'cygpath'), '#!/bin/sh\necho "$2"\n', { mode: 0o755 });
  // On both sides of Nexus, whatever order the folder is read in.
  locked = Array.from({ length: 40 }, (_, i) => path.join(local, `${i % 2 ? 'A' : 'Z'}${i}`));
  const nexus = path.join(local, 'Nexus/Nexus.exe');
  locked.slice(0, 20).forEach((dir) => mkdirSync(dir, { mode: 0 }));
  writeFileSync(nexus, '');
  locked.slice(20).forEach((dir) => mkdirSync(dir, { mode: 0 }));
  const plain = spawnSync('find', [local, '-maxdepth', '4', '-name', 'Nexus.exe', '-print', '-quit'], { encoding: 'utf8' });
  assert.deepEqual([plain.status, plain.stdout.trim()], [1, nexus], 'find met no locked folder: this proves nothing');

  const script = step('The installed FreeDV helper starts and answers').run.split('run: |\n')[1];
  const run = () => {
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOCALAPPDATA: local };
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], { cwd: REPO, env, encoding: 'utf8' });
    return { ok: r.status === 0, said: r.stdout + r.stderr };
  };
  const found = run();
  assert.ok(found.ok, `it stopped, saying: "${found.said}"`);
  assert.match(found.said, /says nexus-radev2/);
  rmSync(nexus);
  refused(run(), /Nexus\.exe not found under/);
});

test('nothing is downloaded for the helper', () => {
  assert.doesNotMatch(code('scripts/build-freedv-helper.sh'), /curl|wget|https?:|git clone/);
});
