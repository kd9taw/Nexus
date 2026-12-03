// @vitest-environment jsdom
//
// REPORT A PROBLEM — the dialog's promises that jsdom can see (the design's acceptance list, the window's half).
// Rust's half (the scrubber, the allow-list, the files it may open, save == preview) is problem_report/tests.rs;
// what reaches the screen and the browser is here:
//   12  opening it and ticking every box writes nothing and sends nothing: no save, no Downloads write, no fetch,
//       no browser. A file exists only after Save.
//   14  the bug form's address holds only version, platform, OS version and radio, is under 2,000 characters,
//       holds no log line, callsign, grid or path, and goes through openExternalUrl and nothing else.
//   20  a tick-box per item with its size in its name; unticking removes the section from what Save receives;
//       "Include my callsign" starts off.
//   23  a section that fails to gather shows its reason, and the others still save.
// (21, focus on open and back to the opener from each entry point, is App.reportProblem.test.tsx and
// ErrorBoundary.test.tsx; 17, the notice, is useCrashReportNotice.test.tsx.)
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { EN } from '../i18n'
import type { ProblemReport, ReportOptions, ReportSection } from '../api'
import * as api from '../api'
import { BUG_FORM_BASE, BUG_FORM_MAX } from '../features/problemReport'
import { ReportProblemDialog } from './ReportProblemDialog'

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    problemReportBuild: vi.fn(),
    problemReportRender: vi.fn(),
    problemReportSave: vi.fn(),
    openExternalUrl: vi.fn(async () => {}),
    revealInDownloads: vi.fn(async () => true),
    saveTextToDownloads: vi.fn(async () => ''),
    saveTextAs: vi.fn(async () => null),
  }
})

// What only the scrubbed text and sections hold: none of it may reach the bug form's address.
const MARKS = {
  call: 'QZ9XYZ',
  grid: 'FN31pr',
  path: '/home/qzxacct/.config',
  logLine: '2026-12-02 21:12:03Z  INFO   startup: marker-log-line',
}
const SECTION_TEXT: Record<string, string> = {
  summary: '==== SUMMARY ====\nnexus-version: 1.26.0-beta.3\n',
  crash: '==== CRASH ====\nkind: panic\n',
  logRecent: `==== LOG (recent: this session and the one before) ====\n${MARKS.logLine}\nrx ${MARKS.call} ${MARKS.grid} ${MARKS.path}\n`,
  logFull: '==== LOG (whole: both files) ====\nwhole\n',
  settings: '==== SETTINGS (summary) ====\ndebug-log: no\n',
  audioDevices: '==== AUDIO DEVICES ====\naudio-in: Line In\n',
}

/** The report Rust would answer for `o`: each ticked section's text, in file order, and nothing else. */
function reportFor(o: ReportOptions, broken: string | null = null): ProblemReport {
  const ids = ['summary', 'crash', 'logRecent', 'logFull', 'settings', 'audioDevices'] as const
  const sections: ReportSection[] = ids.map((id) => {
    const ticked = id === 'logRecent' ? o.logRecent && !o.logFull : o[id]
    const error = id === broken ? 'the file could not be opened' : null
    const included = ticked && error == null
    return { id, included, lines: id === 'logFull' && !o.logFull ? null : 2, bytes: 3_250_000, text: included ? SECTION_TEXT[id] : null, error }
  })
  return {
    id: 7,
    fileName: 'nexus-report-2026-12-02-2140Z.txt',
    text: `==== NEXUS PROBLEM REPORT ====\n${sections.map((s) => s.text ?? '').join('')}==== END ====\n`,
    sections,
    removed: { myCallsign: 6, otherCallsigns: 14, userPaths: 3, gridShortened: 2, coordinates: 0, credentials: 0, emailAddresses: 0, networkAddresses: 1, hardwareAddresses: 0 },
    form: { version: '1.26.0-beta.3', platform: 'windows x86_64', osVersion: 'Windows 11 (build 26100)', package: 'installer', radio: 'Icom IC-7300' },
    lastRun: { kind: 'clean', crashed: false, marker: null },
    options: { ...o },
  }
}

let broken: string | null = null
beforeEach(() => {
  broken = null
  vi.mocked(api.problemReportBuild).mockReset().mockImplementation(async (_c, o) => reportFor(o, broken))
  vi.mocked(api.problemReportRender).mockReset().mockImplementation(async (_id, o) => reportFor(o, broken))
  vi.mocked(api.problemReportSave).mockReset().mockImplementation(async () => ({ path: 'C:/Users/x/Downloads/r.txt', fileName: 'r.txt' }))
  vi.mocked(api.openExternalUrl).mockClear()
  vi.mocked(api.saveTextToDownloads).mockClear()
  vi.mocked(api.saveTextAs).mockClear()
  Element.prototype.scrollIntoView = () => {}
})
afterEach(cleanup)

async function open() {
  render(<ReportProblemDialog onClose={() => {}} screen="Operate / FT8" />)
  const dialog = await screen.findByRole('dialog', { name: EN['report.title'] })
  await waitFor(() => expect(within(dialog).getAllByRole('checkbox').length).toBeGreaterThan(0))
  return dialog
}
const box = (d: HTMLElement, item: string) => within(d).getByRole('checkbox', { name: new RegExp(`^${item},`) })
const saveButton = (d: HTMLElement) => within(d).getByRole('button', { name: EN['report.save'] })

describe('promise 20 — the items, their sizes, and what Save receives', () => {
  it('one tick-box per item, each named with its size; the lean set is ticked; Include my callsign starts off', async () => {
    const d = await open()
    const items = ['report.item.summary', 'report.item.crash', 'report.item.logRecent', 'report.item.logFull', 'report.item.settings', 'report.item.audioDevices'] as const
    for (const k of items) {
      const b = box(d, EN[k])
      // Its size is in its name: lines, or for the whole log before it is read, its size on disk.
      expect(b.getAttribute('aria-label')).toMatch(k === 'report.item.logFull' ? /about 3\.1 MB/ : /2 lines/)
    }
    expect(items.filter((k) => (box(d, EN[k]) as HTMLInputElement).checked).map((k) => k)).toEqual([
      'report.item.summary',
      'report.item.crash',
      'report.item.logRecent',
    ])
    expect((within(d).getByRole('checkbox', { name: EN['report.myCallsign'] }) as HTMLInputElement).checked).toBe(false)
  })

  it('unticking the diagnostic log takes it out of the text that Save writes', async () => {
    const d = await open()
    fireEvent.click(box(d, EN['report.item.logRecent']))
    await waitFor(() => expect(api.problemReportRender).toHaveBeenCalledTimes(1))
    const [, rendered] = vi.mocked(api.problemReportRender).mock.calls[0]
    expect(rendered.logRecent).toBe(false)
    await waitFor(() => expect((saveButton(d) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(saveButton(d))
    await waitFor(() => expect(api.problemReportSave).toHaveBeenCalledTimes(1))
    const [id, saved] = vi.mocked(api.problemReportSave).mock.calls[0]
    expect(id).toBe(7)
    // Save gets exactly the options the text on screen was rendered for, so the file is the preview.
    expect(saved).toEqual(rendered)
    expect(reportFor(saved).text).not.toContain('==== LOG')
  })

  it('the whole file, as saved, is drawn byte for byte', async () => {
    const d = await open()
    fireEvent.click(within(d).getByRole('button', { name: EN['report.item.file'] }))
    const region = within(d).getByRole('region', { name: `Contents of: ${EN['report.item.file']}` })
    expect(region.textContent).toBe(reportFor({ summary: true, crash: true, logRecent: true, logFull: false, settings: false, audioDevices: false, includeMyCallsign: false }).text)
  })
})

describe('promise 12 — nothing is written and nothing is sent until Save', () => {
  it('opening and ticking every box calls no save, writes nothing to Downloads, fetches nothing and opens no browser', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('no network')))
    const realFetch = globalThis.fetch
    globalThis.fetch = fetchSpy as unknown as typeof fetch
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    try {
      const d = await open()
      for (const k of ['report.item.logFull', 'report.item.settings', 'report.item.audioDevices'] as const) {
        const before = vi.mocked(api.problemReportRender).mock.calls.length
        fireEvent.click(box(d, EN[k]))
        await waitFor(() => expect(vi.mocked(api.problemReportRender).mock.calls.length).toBe(before + 1))
      }
      fireEvent.click(within(d).getByRole('checkbox', { name: EN['report.myCallsign'] }))
      await waitFor(() => expect(vi.mocked(api.problemReportRender).mock.calls.slice(-1)[0]?.[1].includeMyCallsign).toBe(true))
      expect(api.problemReportSave).not.toHaveBeenCalled()
      expect(api.saveTextToDownloads).not.toHaveBeenCalled()
      expect(api.saveTextAs).not.toHaveBeenCalled()
      expect(api.openExternalUrl).not.toHaveBeenCalled()
      expect(fetchSpy).not.toHaveBeenCalled()
      expect(openSpy).not.toHaveBeenCalled()
      // …and Save is what writes: once.
      await waitFor(() => expect((saveButton(d) as HTMLButtonElement).disabled).toBe(false))
      fireEvent.click(saveButton(d))
      await waitFor(() => expect(api.problemReportSave).toHaveBeenCalledTimes(1))
      expect(api.saveTextToDownloads).not.toHaveBeenCalled()
    } finally {
      globalThis.fetch = realFetch
      openSpy.mockRestore()
    }
  })
})

describe('promise 14 — the bug form', () => {
  it('opens through openExternalUrl only, with the four short fields and nothing from the file', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    try {
      const d = await open()
      fireEvent.click(saveButton(d))
      const formButton = await within(d).findByRole('button', { name: EN['report.openForm'] })
      expect(within(d).getByRole('status').textContent).toContain('C:/Users/x/Downloads/r.txt')
      fireEvent.click(formButton)
      await waitFor(() => expect(api.openExternalUrl).toHaveBeenCalledTimes(1))
      expect(openSpy).not.toHaveBeenCalled()
      const url = vi.mocked(api.openExternalUrl).mock.calls[0][0]
      expect(url.startsWith(`${BUG_FORM_BASE}?`)).toBe(true)
      expect(url.length).toBeLessThan(BUG_FORM_MAX)
      const q = new URL(url).searchParams
      expect([...q.keys()].sort()).toEqual(['os_version', 'platform', 'rig', 'template', 'version'])
      expect(Object.fromEntries(q)).toEqual({
        template: 'bug_report.yml',
        version: '1.26.0-beta.3',
        platform: 'Windows x64',
        os_version: 'Windows 11 (build 26100)',
        rig: 'Icom IC-7300',
      })
      const decoded = decodeURIComponent(url)
      for (const m of Object.values(MARKS)) expect(decoded).not.toContain(m)
      expect(decoded).not.toContain('====')
    } finally {
      openSpy.mockRestore()
    }
  })

  it('a browser that will not open says so and opens the no-network help', async () => {
    vi.mocked(api.openExternalUrl).mockRejectedValueOnce(new Error('no browser'))
    const d = await open()
    fireEvent.click(saveButton(d))
    fireEvent.click(await within(d).findByRole('button', { name: EN['report.openForm'] }))
    await waitFor(() => expect((d.querySelector('details.report-disclosure') as HTMLDetailsElement).open).toBe(true))
    expect(within(d).getByRole('button', { name: EN['report.copySummary'] })).toBeTruthy()
    expect(within(d).getByRole('button', { name: EN['report.copyAddress'] })).toBeTruthy()
  })
})

describe('promise 23 — a section that could not be read', () => {
  it('shows its reason, and the rest still saves', async () => {
    broken = 'crash'
    const d = await open()
    fireEvent.click(within(d).getByRole('button', { name: new RegExp(`^${EN['report.item.crash']}`) }))
    expect(within(d).getByRole('alert').textContent).toBe('Could not read this: the file could not be opened')
    fireEvent.click(saveButton(d))
    await waitFor(() => expect(api.problemReportSave).toHaveBeenCalledTimes(1))
    expect(await within(d).findByRole('status')).toBeTruthy()
  })

  it('a report that could not be made at all says why, and offers no Save', async () => {
    vi.mocked(api.problemReportBuild).mockRejectedValueOnce(new Error('the prediction ended without an answer'))
    render(<ReportProblemDialog onClose={() => {}} />)
    const d = await screen.findByRole('dialog', { name: EN['report.title'] })
    const alert = await within(d).findByRole('alert')
    // An internal failure's own wording is not shown; a plain one is.
    expect(alert.textContent).not.toContain('prediction')
    expect((saveButton(d) as HTMLButtonElement).disabled).toBe(true)
  })
})
