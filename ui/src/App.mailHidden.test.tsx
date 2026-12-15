// @vitest-environment jsdom
//
// MAIL IS HIDDEN UNTIL IT WORKS. Winlink's production server refuses client software it has not
// registered, so the Mail screen could not work for anyone. Mounts the REAL App and pins:
//   · a fresh install, and a station whose saved features had Mail on, see no Mail screen: the deep
//     link does not open it, and Networks keeps its greyed place in the bar (the place it had before
//     Mail existed), never a lit area with nothing in it;
//   · the saved choice is left exactly as it was, and no mailbox or keychain command runs at launch;
//   · `NEXUS_MAIL_DEV=1` at launch (the backend's `mail_dev`) brings the screen back as before, deep
//     link included. It is asked once, at boot, and its answer is written to no store.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'

const dev = vi.hoisted(() => ({ on: false }))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers } = await import('./appCockpits.testkit')
  return {
    ...auto,
    ...appApiAnswers(),
    getCredentialsStatus: vi.fn(async () => []),
    winlinkInbox: vi.fn(async () => []),
    winlinkFolder: vi.fn(async () => []),
    winlinkSessionStatus: vi.fn(async () => null),
    mailDev: vi.fn(async () => dev.on),
  }
})
vi.mock('./toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))
vi.mock('./components/MapView', () => ({ MapView: () => <div data-testid="map" /> }))

import * as api from './api'
import App from './App'
import { loadMailDev } from './features/mailDev'

vi.setConfig({ testTimeout: 30_000 })

const FEATURES_KEY = 'nexus.features.v1'
const SAVED_ON = JSON.stringify({ profile: 'custom', enabled: { mail: true, logbook: true }, dismissedReveals: [] })

beforeEach(() => {
  localStorage.clear()
  dev.on = false
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

/** The element matching `sel` that is on screen: hidden keep-alive hosts stay mounted. */
const shown = (sel: string) =>
  [...document.querySelectorAll<HTMLElement>(sel)].find((el) => el.closest('[hidden]') == null) ?? null
const networks = () => document.querySelector<HTMLElement>('.shell-area[data-area="networks"]')

async function launchOnMail(): Promise<void> {
  localStorage.setItem('nexus.workspace', 'dx')
  window.location.hash = '#mail'
  // main.tsx's boot step, before the first render.
  await loadMailDev(api.mailDev)
  render(<App />)
  await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
  // The flag's answer and every effect it starts.
  await act(async () => {})
  await act(async () => {})
}

/** The mailbox and keychain commands: none may run while Mail is hidden. */
const MAILBOX_CALLS = [
  'winlinkInbox', 'winlinkFolder', 'winlinkMessage', 'winlinkFolderMessage', 'winlinkMarkRead', 'winlinkCompose',
  'winlinkCancel', 'winlinkConnect', 'winlinkDisconnect', 'winlinkSessionStatus', 'setWinlinkPassword', 'clearWinlinkPassword',
] as const
const mailboxCalls = () =>
  MAILBOX_CALLS.filter((k) => vi.mocked((api as unknown as Record<string, () => unknown>)[k]).mock.calls.length > 0)

function expectMailHidden(): void {
  expect(shown('main.mail-view'), 'the Mail screen is drawn').toBeNull()
  expect(document.title).not.toMatch(/^Mail —/)
  const area = networks()
  expect(area, 'control: Networks stands in the bar').not.toBeNull()
  expect(area!.classList.contains('reserved'), 'Networks is greyed in its place, not a lit empty area').toBe(true)
  expect(area!.getAttribute('aria-disabled')).toBe('true')
}

describe('Mail is hidden until it works', () => {
  it('a fresh install: no Mail screen, Networks greyed in its place', async () => {
    await launchOnMail()
    expectMailHidden()
    expect(mailboxCalls()).toEqual([])
  })

  it('a station whose saved features had Mail on: no Mail screen either, and the saved choice is kept', async () => {
    localStorage.setItem(FEATURES_KEY, SAVED_ON)
    await launchOnMail()
    expectMailHidden()
    expect(mailboxCalls(), 'a mailbox or keychain command ran at launch').toEqual([])
    expect(JSON.parse(localStorage.getItem(FEATURES_KEY)!).enabled.mail, 'the saved choice was rewritten').toBe(true)
  })

  it('NEXUS_MAIL_DEV=1 at launch: the screen is reachable as before, asked once and stored nowhere', async () => {
    dev.on = true
    localStorage.setItem(FEATURES_KEY, SAVED_ON)
    await launchOnMail()
    await waitFor(() => expect(shown('main.mail-view'), 'control: Mail drew its own content').not.toBeNull())
    expect(networks()!.classList.contains('reserved')).toBe(false)
    expect(networks()!.getAttribute('aria-current')).toBe('page')
    expect(vi.mocked(api.mailDev)).toHaveBeenCalledTimes(1)
    // Nothing the window keeps carries the flag.
    const stored = Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k)}`).join('\n')
    expect(stored).not.toMatch(/mail_?dev/i)
    const saved = vi.mocked(api.uiStateSave).mock.calls.map((c) => JSON.stringify(c)).join('\n')
    expect(saved).not.toMatch(/mail_?dev/i)
  })
})
