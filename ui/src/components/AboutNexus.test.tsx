// @vitest-environment jsdom
//
// ABOUT NEXUS. Held here: its first page carries every notice the GPL (sections 0 and 5d) and WSJT-X ask for,
// in English whatever the language, and needs neither a network nor a radio; the license and the notices open
// inside Nexus, whole; a text that is not there is said; and it stands clear of the stop controls, whose click
// it lets through. What it looks like, and that nothing scrolls, is the real browser's matter
// (`scripts/browser-probe --desktop about`).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { AboutButton, AboutNexus, roomClearOf } from './AboutNexus'
import { SetupWizard } from './SetupWizard'
import { setLocale, installCatalog, EN } from '../i18n'
import { DE } from '../i18n/de'
import { BUILT_FROM, COPYRIGHT, HOW_TO_READ, LICENSE_NAME, MAY_CONVEY, MODIFIED_WORK, NO_WARRANTY, WSJTX_NOTICE } from '../legalNotices'
import type { Rect } from './ui/menuClear'

const invoked = vi.hoisted(() => [] as string[])
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return Object.fromEntries(Object.entries(actual).map(([name, value]) => [
    name,
    typeof value !== 'function' ? value : vi.fn(async () => {
      invoked.push(name)
      return name === 'appVersion' ? '1.27.0' : null
    }),
  ]))
})

const root = (file: string) => readFileSync(`../${file}`, 'utf8')
const TEXTS: Record<string, string> = {
  'assets/COPYING.txt': root('COPYING'),
  'NOTICE.txt': root('NOTICE'),
  'THIRD-PARTY.txt': root('licenses/ui/THIRD-PARTY.txt'),
  'rust/THIRD-PARTY.txt': 'the Rust crates',
}
const answer = (body: string, type = 'text/plain', status = 200) =>
  ({ ok: status < 300, status, headers: new Headers({ 'content-type': type }), text: async () => body })
const fetchSpy = vi.fn(async (file: string) => answer(TEXTS[file] ?? '', 'text/plain', file in TEXTS ? 200 : 404))

beforeEach(() => {
  invoked.length = 0
  fetchSpy.mockClear()
  vi.stubGlobal('fetch', fetchSpy)
})
afterEach(() => {
  cleanup()
  setLocale('en')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const LEGAL = [COPYRIGHT, MODIFIED_WORK, WSJTX_NOTICE, NO_WARRANTY, MAY_CONVEY, HOW_TO_READ]
const press = (name: string) => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))

describe('the first page', () => {
  it('carries the version and every legal notice, and asks for nothing but the version', async () => {
    render(<AboutNexus open onClose={vi.fn()} />)
    const page = screen.getByRole('dialog', { name: 'About Nexus' })
    await waitFor(() => expect(page.textContent).toContain('Nexus 1.27.0'))
    for (const text of LEGAL) expect(page.textContent).toContain(text)
    for (const name of BUILT_FROM) expect(page.textContent).toContain(name)
    expect(page.textContent).toContain('Joe Taylor, K1JT, and the WSJT Development Group')
    const source = within(page).getByRole('link')
    expect(source.getAttribute('href')).toMatch(/^https:\/\/github\.com\/kd9taw\/Nexus\/tree\/\w+/)
    expect(source.textContent, 'readable with no browser to open it').toBe(source.getAttribute('href'))
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(new Set(invoked)).toEqual(new Set(['appVersion']))
  })

  it('in German the legal texts are the same English, and the frame is German', () => {
    installCatalog('de', DE)
    setLocale('de')
    render(<AboutNexus open onClose={vi.fn()} />)
    const page = screen.getByRole('dialog', { name: DE['about.title'] as string })
    for (const text of LEGAL) expect(page.textContent).toContain(text)
    expect(within(page).getByRole('button', { name: LICENSE_NAME }), 'the button the English text names').toBeTruthy()
    expect(within(page).getByRole('button', { name: DE['about.notices'] as string })).toBeTruthy()
  })
})

describe('the texts', () => {
  it('the license opens in it, whole', async () => {
    render(<AboutNexus open onClose={vi.fn()} />)
    press(LICENSE_NAME)
    await waitFor(() => expect(document.querySelector('pre')?.textContent).toBe(TEXTS['assets/COPYING.txt']))
  })

  it('every notice opens in it, whole: NOTICE, then the packages’ and the crates’ texts', async () => {
    render(<AboutNexus open onClose={vi.fn()} />)
    press(EN['about.notices'])
    await waitFor(() => expect(document.querySelector('pre')?.textContent)
      .toBe([TEXTS['NOTICE.txt'], TEXTS['THIRD-PARTY.txt'], TEXTS['rust/THIRD-PARTY.txt']].join('\n\n')))
  })

  it.each([
    ['is not there', answer('', 'text/plain', 404)],
    ['is empty', answer(' \n')],
    ['is a page instead', answer('<!doctype html>', 'text/html')],
  ])('a license that %s is said, with where to read it', async (_name, got) => {
    fetchSpy.mockResolvedValueOnce(got)
    render(<AboutNexus open onClose={vi.fn()} />)
    press(LICENSE_NAME)
    await waitFor(() => expect(screen.getByRole('dialog').textContent).toContain('This build does not carry the text of the GNU General Public License.'))
    expect(screen.getByRole('dialog').textContent).toContain('https://www.gnu.org/licenses/gpl-3.0.txt')
    expect(document.querySelector('pre')).toBeNull()
  })
})

describe('Stop TX', () => {
  const win = { width: 1366, height: 768 }
  const want = { width: 760, height: 480 }
  const over = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
  const box = (left: number, top: number, width: number, height: number): Rect => ({ left, top, right: left + width, bottom: top + height })

  it.each([
    ['none', []],
    ['the strip’s, at the left', [box(120, 330, 90, 30)]],
    ['the strip’s, in the middle', [box(640, 330, 90, 30)]],
    ['the strip’s and the dock’s', [box(300, 330, 90, 30), box(1200, 720, 90, 30)]],
    ['the bar’s', [box(1250, 60, 90, 30)]],
    // As RTTY's stand at 1366×768: Stop TX and the sequencer's Abort in the strip, Stop in the dock.
    ['RTTY’s three', [box(298, 262, 96, 30), box(868, 260, 64, 34), box(766, 716, 56, 44)]],
  ])('the room it stands in holds no stop control: %s', (_name, stops) => {
    const room = roomClearOf(stops, win, want)
    expect(stops.filter((s) => over(room, s))).toEqual([])
    expect(room.right - room.left).toBeGreaterThan(620)
    expect(room.bottom - room.top).toBeGreaterThan(390)
  })

  it('one click on it stops, and closes the page: nothing is laid over the window', async () => {
    const onStop = vi.fn()
    const onClose = vi.fn()
    render(<><button type="button" data-stop-control="stop-tx" onClick={onStop}>Stop TX</button><AboutNexus open onClose={onClose} /></>)
    // Radix listens for a press outside from the next tick.
    await new Promise((r) => setTimeout(r, 0))
    const stop = screen.getByRole('button', { name: 'Stop TX' })
    // A modal dialog would take the press for itself (`pointer-events: none` on the body) and hide the rest.
    expect(document.body.style.pointerEvents).not.toBe('none')
    fireEvent.pointerDown(stop, { button: 0, pointerType: 'mouse' })
    fireEvent.click(stop)
    expect(onStop).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })
})

it('Page Down scrolls the text, not the CW screen’s speed; Esc still reaches the screen', () => {
  const heard: string[] = []
  const screenKeys = (e: KeyboardEvent) => heard.push(e.key)
  window.addEventListener('keydown', screenKeys)
  render(<AboutNexus open onClose={vi.fn()} />)
  const text = screen.getByRole('region', { name: 'About Nexus' })
  for (const key of ['PageDown', 'PageUp', 'F1', 'Escape']) fireEvent.keyDown(text, { key })
  window.removeEventListener('keydown', screenKeys)
  expect(heard).toEqual(['F1', 'Escape'])
})

describe('before setup is finished', () => {
  it('the setup wizard’s first page has it, and closing it leaves the wizard where it was', async () => {
    const onSkip = vi.fn()
    render(<SetupWizard settings={{} as never} onApply={vi.fn()} onTestCat={vi.fn() as never} onSkip={onSkip} />)
    fireEvent.click(screen.getByRole('button', { name: 'About Nexus' }))
    const about = await screen.findByRole('dialog', { name: 'About Nexus' })
    expect(about.textContent).toContain(WSJTX_NOTICE)
    fireEvent.keyDown(about, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'About Nexus' })).toBeNull())
    expect(onSkip, 'the wizard is still open').not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /^Next/ })).toBeTruthy()
  })
})

it('the button opens it and gets the keyboard back', async () => {
  render(<AboutButton className="x" />)
  const button = screen.getByRole('button', { name: 'About Nexus' })
  button.focus()
  fireEvent.click(button)
  press(EN['about.close'])
  await waitFor(() => expect(document.activeElement).toBe(button))
})
