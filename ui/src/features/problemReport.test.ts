// The bug form's address (what it may carry, as a pure function) and the preview cut. The dialog's own test drives the click.
import { describe, it, expect } from 'vitest'
import { BUG_FORM_BASE, BUG_FORM_MAX, bugFormUrl, formPlatform, previewText, PREVIEW_EDGE_LINES } from './problemReport'

const FORM = { version: '1.26.0-beta.3', platform: 'linux aarch64', osVersion: 'Debian GNU/Linux 13 (trixie)', package: 'system-package', radio: 'Yaesu FT-991A' }

describe('the bug form address', () => {
  it('carries the four short fields, in the form’s own words, and nothing else', () => {
    const q = new URL(bugFormUrl(FORM)).searchParams
    expect(Object.fromEntries(q)).toEqual({
      template: 'bug_report.yml',
      version: '1.26.0-beta.3',
      platform: 'Raspberry Pi (arm64 .deb)',
      os_version: 'Debian GNU/Linux 13 (trixie)',
      rig: 'Yaesu FT-991A',
    })
    // `package` is used only to pick the platform's words; it is never a field of its own.
    expect(q.has('package')).toBe(false)
  })

  it('leaves out a field that is too long or empty rather than cutting it, and stays under the cap', () => {
    const url = bugFormUrl({ ...FORM, osVersion: 'x'.repeat(5000), radio: '' })
    expect(url.length).toBeLessThan(BUG_FORM_MAX)
    const q = new URL(url).searchParams
    expect(q.has('os_version')).toBe(false)
    expect(q.has('rig')).toBe(false)
    expect(url.startsWith(`${BUG_FORM_BASE}?template=bug_report.yml`)).toBe(true)
  })

  it('a value that spans lines is one line in the address', () => {
    expect(new URL(bugFormUrl({ ...FORM, radio: 'Icom\nIC-7300' })).searchParams.get('rig')).toBe('Icom IC-7300')
  })

  it('names the platform as the form does, or not at all', () => {
    expect(formPlatform({ platform: 'windows x86_64', package: 'portable' })).toBe('Windows x64')
    expect(formPlatform({ platform: 'linux x86_64', package: 'appimage' })).toBe('Linux (AppImage)')
    expect(formPlatform({ platform: 'linux x86_64', package: 'system-package' })).toBe('Linux (.deb)')
    expect(formPlatform({ platform: 'macos aarch64', package: 'app' })).toBe('macOS (Apple Silicon .dmg)')
    expect(formPlatform({ platform: 'macos x86_64', package: 'app' })).toBe('macOS (Intel .dmg)')
    expect(formPlatform({ platform: 'linux x86_64', package: 'source' })).toBe('Built from source')
    expect(formPlatform({ platform: 'linux x86_64', package: 'other' })).toBeNull()
  })
})

describe('the preview of a very long section', () => {
  it('draws its first and last lines and counts the rest; a short one whole', () => {
    expect(previewText('a\nb')).toEqual({ head: 'a\nb', tail: '', skipped: 0 })
    const lines = Array.from({ length: PREVIEW_EDGE_LINES * 2 + 37 }, (_, i) => `line ${i}`)
    const p = previewText(lines.join('\n'))
    expect(p.skipped).toBe(37)
    expect(p.head.split('\n').slice(-1)[0]).toBe(`line ${PREVIEW_EDGE_LINES - 1}`)
    expect(p.tail.split('\n')[0]).toBe(`line ${PREVIEW_EDGE_LINES + 37}`)
  })
})
