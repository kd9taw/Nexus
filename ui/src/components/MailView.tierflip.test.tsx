// @vitest-environment jsdom
//
// A tier flip remounts a pane in another column. Half-typed mail, a half-typed password, the open
// folder, the open message, the ticked rows, the search text and the sort all survive it, because
// their state is MailView's and not the panes' (MailView's header).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { __resetDurableForTest } from '../features/durableStore'
import { t } from '../i18n'
import type { WinlinkRow } from '../types'
import { MailView } from './MailView'

const IDLE = {
  running: false, connected: false, loggedIn: false, bytesIn: 0, bytesOut: 0, lastByteUnix: 0,
  received: [], sent: 0, declined: 0, unconfirmed: 0, traces: [], outcome: null, failed: null,
}
const row = (mid: string, subject: string): WinlinkRow => ({
  mid, from: 'W1AW', to: ['N0CALL'], subject, date: '2026/12/01 12:00', bodyLen: 5, attachments: [],
  blobLen: 100, parsed: true, arrivedUnix: 1, unread: false,
})
const NETS = [row('NNN', 'Beta net'), row('MMM', 'Alpha net'), row('OOO', 'Gamma net')]
const answers: Record<string, unknown> = {
  winlink_mailbox_list: [],
  winlink_folder_list: (a: { folder: string }) => (a.folder === 'u-1' ? NETS : []),
  winlink_folders: [
    { key: 'inbox', name: '', total: 0, unread: 0 },
    { key: 'u-1', name: 'Nets', total: 3, unread: 0 },
  ],
  winlink_search: NETS.slice(0, 2),
  winlink_folder_message: { mid: 'NNN', headers: [], body: 'the open message', attachments: [] },
  winlink_session_status: IDLE,
  get_credentials_status: [
    { id: 'winlink', connector: 'Winlink', stored: true, identity: 'N0CALL', uploads: false, enabled: true },
  ],
}
let fire: (() => void) | null = null
beforeEach(() => {
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    invoke: async (cmd: string, args: unknown) => {
      const a = answers[cmd]
      return typeof a === 'function' ? (a as (x: unknown) => unknown)(args) : a
    },
  }
  localStorage.clear()
  __resetDurableForTest()
  const live = new Set<() => void>()
  fire = () => [...live].forEach((cb) => cb())
  globalThis.ResizeObserver = class {
    cb: () => void
    constructor(cb: () => void) { this.cb = cb; live.add(cb) }
    observe() {}
    disconnect() { live.delete(this.cb) }
    unobserve() {}
  } as unknown as typeof ResizeObserver
})
afterEach(cleanup)

function stubWidth(el: Element, w: number) {
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => w })
}
async function frame() {
  await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))) })
}
async function flipTo(w: number, cols: string) {
  const region = document.querySelector('.cockpit-panes')!
  stubWidth(region, w)
  act(() => fire!())
  await frame()
  expect(region.getAttribute('data-cols')).toBe(cols)
}
const FLIPS = [[1200, '2'], [800, '1'], [1800, '3'], [800, '1'], [1200, '2'], [1800, '3']] as const
const body = () => screen.getByLabelText(t('mail.compose.body'), { selector: 'textarea' }) as HTMLTextAreaElement
const to = () => screen.getByLabelText(t('mail.compose.to')) as HTMLInputElement
const pw = () => screen.getByLabelText(t('mail.account.password')) as HTMLInputElement
const search = () => screen.getByLabelText(t('mail.search.label')) as HTMLInputElement
const sort = () => screen.getByLabelText(t('mail.sort.label')) as HTMLSelectElement
const tick = (subject: string) =>
  screen.getByRole('checkbox', { name: t('mail.select.row', { subject }) }) as HTMLInputElement
const order = () => [...document.querySelectorAll('.mail-row-subject')].map((n) => n.textContent)

describe('a tier flip', () => {
  it('keeps a half-typed draft and password through every flip, though the panes remount', async () => {
    render(<MailView />)
    await screen.findByDisplayValue('N0CALL')
    await flipTo(1800, '3')
    fireEvent.click(screen.getByRole('button', { name: t('mail.compose.new') }))
    fireEvent.change(to(), { target: { value: 'W1AW' } })
    fireEvent.change(body(), { target: { value: 'half typed' } })
    fireEvent.change(pw(), { target: { value: 'secret-in-progress' } })
    let now = '3'
    for (const [w, cols] of FLIPS) {
      const before = body()
      const pwBefore = pw()
      await flipTo(w, cols)
      // control: the flip really remounted the panes it moved (Message moves column iff 3 is involved;
      // Account moves iff 1 is involved)
      if (now === '3' || cols === '3') expect(body().isSameNode(before), `message pane kept on ${now}->${cols}`).toBe(false)
      if (now === '1' || cols === '1') expect(pw().isSameNode(pwBefore), `account pane kept on ${now}->${cols}`).toBe(false)
      now = cols
      expect(body().value).toBe('half typed')
      expect(to().value).toBe('W1AW')
      expect(pw().value).toBe('secret-in-progress')
    }
  })

  it('keeps the open folder, the open message, the ticks, the search text and the sort', async () => {
    render(<MailView />)
    await screen.findByDisplayValue('N0CALL')
    await flipTo(1800, '3')
    fireEvent.click(await screen.findByRole('tab', { name: /Nets/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Beta net/ }))
    await screen.findByText('the open message')
    fireEvent.click(tick('Alpha net'))
    fireEvent.change(sort(), { target: { value: 'subject' } })
    fireEvent.click(screen.getByRole('button', { name: t('mail.sort.descending') }))
    expect(order()).toEqual(['Alpha net', 'Beta net', 'Gamma net'])
    fireEvent.change(search(), { target: { value: 'net' } })
    await waitFor(() => expect(order()).toEqual(['Alpha net', 'Beta net']))

    let now = '3'
    for (const [w, cols] of FLIPS) {
      const before = screen.getByText('the open message')
      await flipTo(w, cols)
      if (now === '3' || cols === '3') {
        expect(screen.getByText('the open message').isSameNode(before), `message pane kept on ${now}->${cols}`).toBe(false)
      }
      now = cols
      expect(screen.getByRole('tab', { name: /Nets/ }).getAttribute('aria-selected')).toBe('true')
      expect(screen.getByText('the open message')).toBeTruthy()
      expect(tick('Alpha net').checked).toBe(true)
      expect(tick('Beta net').checked).toBe(false)
      expect(search().value).toBe('net')
      expect(sort().value).toBe('subject')
      expect(screen.getByRole('button', { name: t('mail.sort.ascending') })).toBeTruthy()
      expect(order()).toEqual(['Alpha net', 'Beta net'])
    }
  })
})
