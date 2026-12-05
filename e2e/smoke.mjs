#!/usr/bin/env node
// Nexus E2E smoke — launches the REAL app binary through tauri-driver
// (WebDriver) and proves the three things unit tests structurally cannot:
// the app starts, the UI renders, and the panels that crashed in the field
// still open. Plain Node + fetch — no test framework, no npm dependencies —
// so it runs anywhere Node 18+ and tauri-driver exist.
//
//   NEXUS_E2E_BINARY   path to the built app binary (required)
//   TAURI_DRIVER       tauri-driver binary        (default: from PATH)
//   NATIVE_DRIVER      WebKitWebDriver binary     (default: tauri-driver's own lookup)
//   E2E_PORT           tauri-driver port          (default: 4444)
//
// Run headless:  xvfb-run -a dbus-run-session -- node e2e/smoke.mjs
// ALWAYS isolate the profile (HOME/XDG_*) — a run on a real profile would
// mutate the operator's actual app state; see e2e/README.md.

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const BINARY = process.env.NEXUS_E2E_BINARY
if (!BINARY) {
  console.error('NEXUS_E2E_BINARY is required (path to the built Nexus binary)')
  process.exit(2)
}
const PORT = Number(process.env.E2E_PORT ?? 4444)
const BASE = `http://127.0.0.1:${PORT}`

// ── tiny WebDriver client ───────────────────────────────────────────────────
let sessionId = null
async function wd(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status}: ${JSON.stringify(json.value ?? json).slice(0, 400)}`)
  }
  return json.value
}
// Every probe runs INSIDE the app's webview: the assertions see exactly what
// the operator would see, not a parallel mock of it.
async function exec(script, args = []) {
  return wd('POST', `/session/${sessionId}/execute/sync`, { script, args })
}
async function waitFor(label, script, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    try {
      last = await exec(script)
      if (last) return last
    } catch (e) {
      last = String(e)
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`TIMEOUT waiting for ${label} (last: ${JSON.stringify(last).slice(0, 300)})`)
}

// On failure, save what the operator would have seen.
async function screenshot(name) {
  try {
    const b64 = await wd('GET', `/session/${sessionId}/screenshot`)
    mkdirSync('e2e/artifacts', { recursive: true })
    writeFileSync(`e2e/artifacts/${name}.png`, Buffer.from(b64, 'base64'))
    console.error(`  screenshot: e2e/artifacts/${name}.png`)
  } catch {
    /* screenshot is best-effort */
  }
}

// ── driver lifecycle ────────────────────────────────────────────────────────
const driverBin = process.env.TAURI_DRIVER ?? 'tauri-driver'
const driverArgs = ['--port', String(PORT), '--native-port', String(PORT + 1)]
if (process.env.NATIVE_DRIVER) driverArgs.push('--native-driver', process.env.NATIVE_DRIVER)
const driver = spawn(driverBin, driverArgs, { stdio: ['ignore', 'inherit', 'inherit'] })
const killDriver = () => {
  try {
    driver.kill()
  } catch {
    /* already gone */
  }
}
process.on('exit', killDriver)

let failed = false
try {
  // Session = tauri-driver launches the app under the native WebDriver.
  for (let attempt = 0; ; attempt++) {
    try {
      const v = await wd('POST', '/session', {
        capabilities: { alwaysMatch: { 'tauri:options': { application: resolve(BINARY) } } },
      })
      sessionId = v.sessionId
      break
    } catch (e) {
      if (attempt >= 20) throw e
      await new Promise((r) => setTimeout(r, 500)) // driver still starting
    }
  }
  console.log(`session ${sessionId} — app launched`)

  // Flow 1 — the app starts and the UI actually renders (DOA gate).
  await waitFor(
    'the app to render',
    `return document.readyState === 'complete' && document.getElementById('root')?.children.length > 0`,
  )
  console.log('PASS 1: app launched, #root rendered')

  // Flow 2 — a fresh profile gets the first-run wizard (release-critical:
  // this is the first thing every new operator sees). Walk it the way a new
  // operator does: answer the experience question, then Next through Look and
  // feel (leaving the look as it is), Station and Rig to the Log step,
  // asserting each step's title on the way.
  const wizardTitle = await waitFor(
    'the setup wizard',
    `return document.querySelector('.wizard-title')?.textContent ?? ''`,
  )
  if (!/how much have you done/i.test(wizardTitle)) {
    throw new Error(`wizard title unexpected: ${JSON.stringify(wizardTitle)}`)
  }
  console.log(`PASS 2a: setup wizard shown (${JSON.stringify(wizardTitle.trim())})`)

  const picked = await exec(
    `const b = [...document.querySelectorAll('.wizard-modes .wizard-mode')]
       .find((el) => /experienced/i.test(el.textContent ?? ''))
     if (!b) return ''
     b.click()
     return b.textContent`,
  )
  if (!picked) throw new Error('experience answer "Experienced" not found on the first wizard step')
  await waitFor(
    'the experience answer to show as picked',
    `return [...document.querySelectorAll('.wizard-modes .wizard-mode')]
       .some((el) => el.getAttribute('aria-pressed') === 'true' && /experienced/i.test(el.textContent ?? ''))`,
    5_000,
  )
  console.log('PASS 2b: experience answer picked')

  // Next, then wait for the NEXT step's own title (the old title is still in
  // the DOM until React re-renders, so a bare title read would race).
  for (const [label, re] of [
    ['Look and feel', /choose your theme/i],
    ['Station', /who.s on the air/i],
    ['Rig', /how does the radio connect/i],
    ['Log', /existing log/i],
  ]) {
    await exec(`document.querySelector('.wizard-go').click()`)
    const t = await waitFor(
      `the wizard ${label} step`,
      `const t = document.querySelector('.wizard-title')?.textContent ?? ''
       return ${re}.test(t) ? t : ''`,
      10_000,
    )
    console.log(`PASS 2c: wizard ${label} step shown (${JSON.stringify(t.trim())})`)
  }

  // Flow 3 — the main UI mounts once the wizard is marked seen, and the
  // Settings panel OPENS. Settings-open is the exact class of the public
  // crash-on-Settings incident; a regression here kills the session and
  // fails loudly instead of reaching users.
  // ⚠️ THE RELOAD RACE. The wizard is an OVERLAY rendered beside the shell, not
  // instead of it, so the top bar's areas nav is ALREADY in the pre-reload document. Waiting on
  // it (or on `readyState`, which is 'complete' for the doomed page until the
  // navigation actually starts) is satisfied INSTANTLY by the old DOM — and the next
  // step then queries a document that is mid-teardown and gets null. That is a flaky
  // failure with no bug behind it, and it cost a red main on 2026-08-02.
  //
  // So: stamp a marker on `window` (dies with the document, unlike localStorage),
  // then wait for it to be GONE — which proves the NEW document — and wait for the
  // BUTTON THIS STEP IS ABOUT TO CLICK rather than a proxy element that also exists
  // on the old page. A wait must assert the next step's own precondition.
  await exec(
    `window.__nexusPreReload = true; localStorage.setItem('nexus.features.wizardSeen', '1'); location.reload()`,
  )
  // The redesigned shell: the top bar's areas nav (`nav.shell-areas`), whose
  // Settings area is a button of its own (`data-area="settings"`).
  const SETTINGS = 'nav.shell-areas button[data-area="settings"]'
  await waitFor(
    'the reloaded main UI, with the Settings button live',
    `return !window.__nexusPreReload
       && document.readyState === 'complete'
       && !!document.querySelector('nav.shell-areas')
       && !!document.querySelector('${SETTINGS}')`,
  )
  console.log('PASS 3a: main UI mounted (areas nav + Settings button present)')

  // The welcome to the new design opens by itself, once, for an install that was
  // in use before this layout. "In use before" is the wizardSeen mark, which this
  // profile carries; and since the mark was written above rather than by the
  // wizard finishing (finishing marks the welcome seen too), the welcome's own
  // mark is absent. Read it and put it away the way an operator does: its
  // "Start operating" button, where the keyboard starts.
  const welcomeTitle = await waitFor(
    'the welcome screen',
    `return document.querySelectorAll('.ui-dialog.shell-welcome').length === 1
       ? document.querySelector('.ui-dialog.shell-welcome .ui-dialog-title')?.textContent ?? 'untitled'
       : ''`,
    15_000,
  )
  // Where this station has a callsign and a locator, the Open Spotting Network step leads the welcome
  // (shell/osnStep.ts). Answer it NO: untick its box, then Continue, so this run never takes part and
  // nothing is sent from CI.
  const osn = await exec(
    `const d = document.querySelector('.ui-dialog.shell-welcome')
     if (!d || !d.querySelector('.shell-osn')) return 'none'
     const box = d.querySelector('.shell-osn-join input')
     if (box.checked) box.click()
     if (box.checked) return 'still ticked'
     d.querySelector('.shell-welcome-foot .wizard-go').click()
     return 'answered no'`,
  )
  if (osn === 'still ticked') throw new Error('the Open Spotting Network box could not be unticked')
  if (osn === 'answered no') {
    await waitFor('the welcome past its first page', `return !document.querySelector('.ui-dialog.shell-welcome .shell-osn')`, 5_000)
    console.log('PASS 3b-osn: the Open Spotting Network step led the welcome; unticked and continued')
  }
  const started = await exec(
    `const b = document.querySelector('.ui-dialog.shell-welcome .shell-welcome-foot .wizard-go')
     if (!b) return ''
     b.click()
     return b.textContent`,
  )
  if (!/start operating/i.test(started ?? '')) throw new Error(`welcome "Start operating" button not found (got ${JSON.stringify(started)})`)
  await waitFor('the welcome screen to close', `return !document.querySelector('.ui-dialog.shell-welcome')`, 5_000)
  console.log(`PASS 3b: welcome screen shown once (${JSON.stringify(welcomeTitle.trim())}) and dismissed with "Start operating"`)

  await exec(`document.querySelector('${SETTINGS}').click()`)
  await waitFor(
    'the Settings panel',
    `return !!document.querySelector('.settings-panel')`,
    15_000,
  )
  // Once means once: closing the welcome marks it seen, and it does not come back over Settings.
  if (await exec(`return !!document.querySelector('.ui-dialog.shell-welcome')`)) {
    throw new Error('welcome screen reopened after "Start operating"')
  }
  console.log('PASS 3c: Settings opened without killing the app')

  // The webview must still be alive and sane after all of it.
  const title = await exec('return document.title')
  console.log(`done — webview alive (title ${JSON.stringify(title)})`)
} catch (e) {
  failed = true
  console.error(`FAIL: ${e.message ?? e}`)
  if (sessionId) await screenshot('failure')
} finally {
  if (sessionId) await wd('DELETE', `/session/${sessionId}`).catch(() => {})
  killDriver()
}
process.exit(failed ? 1 : 0)
