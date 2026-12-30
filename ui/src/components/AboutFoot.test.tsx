// @vitest-environment jsdom
//
// About Nexus at the foot of the two pages a Nexus serves (components/AboutFoot.tsx): the TV page and Stations on
// this network. The same legal texts as Help ▸ About Nexus, closed, and nothing asked for until the license is opened.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'

vi.mock('./ConnectView', () => ({ ConnectView: () => <div data-testid="connect-view" /> }))

import { LanApp, type PageSocket } from '../lan/LanApp'
import { COPYRIGHT, HOW_TO_READ, LICENSE_NAME, MAY_CONVEY, MODIFIED_WORK, NO_WARRANTY, WSJTX_NOTICE } from '../legalNotices'
import { ConnectTv } from '../tv/ConnectTv'

const COPYING = readFileSync('../COPYING', 'utf8')
const asked: string[] = []
let license = { ok: true, body: COPYING }
beforeEach(() => {
  asked.length = 0
  license = { ok: true, body: COPYING }
  window.__NEXUS_TV_RPC__ = '/connect/rpc'
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith('/connect/rpc/')) return { ok: false, status: 404, text: async () => '' }
    asked.push(url)
    return { ok: license.ok, status: license.ok ? 200 : 404, headers: new Headers({ 'content-type': 'text/plain' }), text: async () => license.body }
  })
})
afterEach(() => {
  cleanup()
  delete window.__NEXUS_TV_RPC__
  vi.unstubAllGlobals()
})

const socket: PageSocket = { send() {}, close() {}, onopen: null, onmessage: null, onclose: null }
const PAGES = [
  ['the TV page', () => <ConnectTv />],
  ['Stations on this network', () => <LanApp page={`http://127.0.0.1:42076/${'5e'.repeat(32)}/lan.html`} open={() => socket} />],
] as const

describe.each(PAGES)('%s', (_name, page) => {
  const about = () => screen.getByText('About Nexus').closest('details') as HTMLDetailsElement
  const openLicense = () => { about().open = true; about().querySelector('details')!.open = true }

  it('has About Nexus closed, last on the page, with every legal notice', () => {
    const { container } = render(page())
    expect(about().open).toBe(false)
    for (const text of [COPYRIGHT, MODIFIED_WORK, WSJTX_NOTICE, NO_WARRANTY, MAY_CONVEY, HOW_TO_READ]) expect(about().textContent).toContain(text)
    expect(about().querySelector('a')?.href).toMatch(/^https:\/\/github\.com\/kd9taw\/Nexus/)
    const after = [...container.querySelectorAll('*')].filter((e) => about().compareDocumentPosition(e) === Node.DOCUMENT_POSITION_FOLLOWING)
    expect(after, 'nothing stands under it').toEqual([])
  })

  it('asks for nothing until the license is opened, then shows it whole', async () => {
    render(page())
    about().open = true
    await new Promise((r) => setTimeout(r, 20))
    expect(asked).toEqual([])
    openLicense()
    await waitFor(() => expect(about().querySelector('pre')?.textContent).toBe(COPYING))
    expect(asked, 'one of the page’s own files: the station window serves nothing outside assets/').toEqual(['assets/COPYING.txt'])
    expect(about().querySelector('details')?.querySelector('summary')?.textContent).toBe(LICENSE_NAME)
  })

  it('says where to read the license when its text is not there', async () => {
    license = { ok: false, body: '' }
    render(page())
    openLicense()
    await waitFor(() => expect(about().textContent).toContain('https://www.gnu.org/licenses/gpl-3.0.txt'))
  })
})
