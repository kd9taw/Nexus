// The legal texts on About Nexus, held to the files they come from: NOTICE and COPYING at the repository root.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { BUILT_FROM, COPYRIGHT, LICENSE_NAME, MAY_CONVEY, MODIFIED_WORK, NO_WARRANTY, sourceUrl, WSJTX_NOTICE } from './legalNotices'

// Vitest runs from ui/ (menu-stop-click.test.tsx reads the sources the same way).
const root = (file: string) => readFileSync(`../${file}`, 'utf8')
const NOTICE = root('NOTICE')

describe('the legal notices', () => {
  it('the WSJT-X copyright notice is NOTICE’s, word for word', () => {
    const quoted = [...NOTICE.matchAll(/^> "(The algorithms, source code, .*)"$/gm)].map((m) => m[1])
    expect(quoted).toEqual([WSJTX_NOTICE])
  })

  it('the copyright line, the version of the license and the modified work are as NOTICE has them', () => {
    expect(NOTICE.split('\n').some((line) => line.startsWith(COPYRIGHT))).toBe(true)
    expect(NOTICE).toContain('GNU General Public License, version 3')
    expect(MAY_CONVEY).toContain(`${LICENSE_NAME}, version 3.`)
    expect(MAY_CONVEY).not.toMatch(/later/)
    // Section 5a: that it was modified, by whom and when.
    expect(MODIFIED_WORK).toBe('Nexus is a modified work built on WSJT-X. Its modem is built from WSJT-X source code, modified by KD9TAW in 2026. ' +
      'Nexus is a separate program, not a release of WSJT-X.')
    expect(NO_WARRANTY).toContain('NO WARRANTY')
  })

  it('names nobody NOTICE does not', () => {
    // NOTICE writes a holder's call in brackets.
    const plain = NOTICE.replace(/ \(([A-Z0-9]+)\)/g, ', $1')
    expect(BUILT_FROM.filter((name) => !plain.includes(name))).toEqual([])
  })

  it('every package carries the two files the page is read from', () => {
    const resources = JSON.parse(root('src-tauri/tauri.conf.json')).bundle.resources as Record<string, string>
    expect(resources['../COPYING']).toBe('COPYING')
    expect(resources['../NOTICE']).toBe('NOTICE')
  })
})

describe('where the source code of exactly this version is', () => {
  const at = (ref: string) => `https://github.com/kd9taw/Nexus/tree/${ref}`
  it.each([
    ['a release', '2026-12-25 03:04Z · kd9taw/Nexus v1.27.0-beta.2@e5534f3ce', '1.27.0-beta.2', at('e5534f3ce')],
    ['a build with local changes', '2026-12-25 03:04Z · kd9taw/Nexus main@e5534f3-dirty', '1.27.0', at('e5534f3')],
    ['the Remote page', 'e5534f3c', '', at('e5534f3c')],
    ['a build outside git', '2026-12-25 03:04Z · detached@local', '1.27.0', at('v1.27.0')],
    ['neither known', 'remote-pilot', '', 'https://github.com/kd9taw/Nexus'],
  ])('%s', (_name, build, version, url) => {
    expect(sourceUrl(build, version)).toBe(url)
  })
})
