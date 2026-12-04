// REPORT A PROBLEM — the window's half of the report file (src-tauri/src/problem_report.rs is the rest).
//
// What lives here is pure and small: the tick-boxes a report opens with, the context this window
// adds to the Summary, the bug form's address, the after-crash notice's "don't ask" marker, and the
// preview cut for a very long section. The dialog (components/ReportProblemDialog) draws; Rust
// gathers, scrubs and writes.
//
// THE BUG FORM'S ADDRESS CARRIES FOUR THINGS AND NOTHING ELSE: the version, the platform (as the
// form's own drop-down words it), the OS version and the radio's make and model, each from the
// report's `form` fields, which Rust scrubbed on their own. Never a log line, a callsign, a grid or a
// path, and never more than `BUG_FORM_MAX` characters. It is opened through the app's one checked
// opener (`openExternalUrl`, http/https only), by the operator's own click.
import type { ReportFormFields, ReportOptions, ReportUiContext } from '../api'
import { getLocale } from '../i18n'

/** Lean by default: the summary, any crash, and the log of this session and the one before. */
export const DEFAULT_REPORT_OPTIONS: ReportOptions = Object.freeze({
  summary: true,
  crash: true,
  logRecent: true,
  logFull: false,
  settings: false,
  audioDevices: false,
  includeMyCallsign: false,
})

/** The public tracker's new-issue pages. Addresses, not prose. */
export const BUG_FORM_BASE = 'https://github.com/kd9taw/Nexus/issues/new'
export const BUG_FORM_CHOOSER = 'https://github.com/kd9taw/Nexus/issues/new/choose'
/** The maintainer's public address (.github/ISSUE_TEMPLATE/config.yml). */
export const REPORT_EMAIL = 'contact@hamradiotools.io'
/** The longest address handed to the browser. */
export const BUG_FORM_MAX = 2000
/** The longest a single field may be in the address; a longer value is left out, not cut. */
const FIELD_MAX = 120

/** The form's Platform drop-down, in its own words, or null where none fits. */
export function formPlatform(form: Pick<ReportFormFields, 'platform' | 'package'>): string | null {
  const [os, arch] = form.platform.split(' ')
  if (form.package === 'source') return 'Built from source'
  if (os === 'windows') return 'Windows x64'
  if (os === 'macos') return arch === 'aarch64' ? 'macOS (Apple Silicon .dmg)' : arch === 'x86_64' ? 'macOS (Intel .dmg)' : null
  if (os === 'linux') {
    if (form.package === 'appimage') return 'Linux (AppImage)'
    if (form.package === 'system-package') return arch === 'aarch64' ? 'Raspberry Pi (arm64 .deb)' : 'Linux (.deb)'
  }
  return null
}

/** One line, printable, short: what may stand in a field of the address. */
const fieldValue = (v: string): string | null => {
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  return s && s.length <= FIELD_MAX ? s : null
}

/** The bug form with its short fields filled in: version, platform, OS version, radio. */
export function bugFormUrl(form: ReportFormFields): string {
  const q = new URLSearchParams({ template: 'bug_report.yml' })
  const fields: [string, string | null][] = [
    ['version', fieldValue(form.version)],
    ['platform', formPlatform(form)],
    ['os_version', fieldValue(form.osVersion)],
    ['rig', fieldValue(form.radio)],
  ]
  for (const [k, v] of fields) if (v) q.set(k, v)
  const url = `${BUG_FORM_BASE}?${q.toString()}`
  return url.length <= BUG_FORM_MAX ? url : `${BUG_FORM_BASE}?template=bug_report.yml`
}

/** What this window adds to the Summary: its language, size, zoom, size class, theme and screen. */
export function reportUiContext(screen?: string, uiError?: { message: string; componentStack?: string | null } | null): ReportUiContext {
  const root = document.documentElement
  const zoom = Number.parseFloat(getComputedStyle(root).getPropertyValue('--ui-zoom'))
  return {
    language: getLocale(),
    width: Math.round(window.innerWidth),
    height: Math.round(window.innerHeight),
    zoomPct: Number.isFinite(zoom) && zoom > 0 ? Math.round(zoom * 100) : 100,
    viewport: root.getAttribute('data-viewport') ?? undefined,
    theme: root.getAttribute('data-theme') ?? undefined,
    screen: screen?.slice(0, 80),
    uiError: uiError ? { message: uiError.message, componentStack: uiError.componentStack ?? '' } : null,
  }
}

// ── The after-crash notice's marker ────────────────────────────────────────────────────────────
// The crash the operator answered last ("Report it…" or "Don't ask about this one"): the panic
// line's timestamp or the crash file's date, as Rust names it. Only this one value is kept.
const ACK_KEY = 'nexus.report.crashAnswered'

export function crashAnswered(): string | null {
  try {
    return localStorage.getItem(ACK_KEY)
  } catch {
    return null
  }
}

export function markCrashAnswered(marker: string): void {
  try {
    localStorage.setItem(ACK_KEY, marker)
  } catch {
    /* not stored: the notice may ask about it again next time */
  }
}

// ── The preview of a very long section ─────────────────────────────────────────────────────────
/** Lines drawn at each end of a section longer than twice this; the file has all of it. */
export const PREVIEW_EDGE_LINES = 500

/** The text to draw for a section, and how many lines were left out of the drawing (not the file). */
export function previewText(text: string): { head: string; tail: string; skipped: number } {
  const lines = text.split('\n')
  if (lines.length <= PREVIEW_EDGE_LINES * 2) return { head: text, tail: '', skipped: 0 }
  return {
    head: lines.slice(0, PREVIEW_EDGE_LINES).join('\n'),
    tail: lines.slice(-PREVIEW_EDGE_LINES).join('\n'),
    skipped: lines.length - PREVIEW_EDGE_LINES * 2,
  }
}
