// @vitest-environment jsdom
//
// A HALF-WRITTEN MESSAGE SURVIVES LEAVING THE MAIL SCREEN. Mounts the REAL App, because it is the App
// that takes the Mail screen down when another area is picked: a test that mounted MailView alone
// would have to pretend that part. The backend's draft is a stand-in that keeps what it is given, as
// the file in the mailbox folder does (crates/tempo-core/src/winlink/drafts.rs).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'

const kept = vi.hoisted(() => ({ draft: null as unknown, files: [] as unknown[] }))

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
    winlinkFolders: vi.fn(async () => []),
    winlinkSessionStatus: vi.fn(async () => null),
    winlinkDraft: vi.fn(async () => ({ ...kept, damaged: [] })),
    winlinkDraftSave: vi.fn(async (draft: object, files?: unknown[]) => {
      kept.draft = draft
      kept.files = files ?? kept.files
    }),
    winlinkDraftRemove: vi.fn(async () => {
      kept.draft = null
    }),
    mailDev: vi.fn(async () => true),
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
import { t } from './i18n'

vi.setConfig({ testTimeout: 30_000 })

beforeEach(() => {
  localStorage.clear()
  kept.draft = null
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const area = (id: string) => document.querySelector<HTMLElement>(`.shell-area[data-area="${id}"]`)!
const mail = () => document.querySelector<HTMLElement>('main.mail-view')
const body = () => within(mail()!).queryByLabelText<HTMLTextAreaElement>(t('mail.compose.body'), { selector: 'textarea' })
const to = () => within(mail()!).getByLabelText<HTMLInputElement>(t('mail.compose.to'))

it('a half-written message is still there after another screen was opened', async () => {
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { mail: true, logbook: true }, dismissedReveals: [] }))
  localStorage.setItem('nexus.workspace', 'dx')
  window.location.hash = '#mail'
  await loadMailDev(api.mailDev)
  render(<App />)
  await waitFor(() => expect(mail()).not.toBeNull())
  await act(async () => {})

  fireEvent.click(within(mail()!).getByRole('button', { name: t('mail.compose.new') }))
  fireEvent.change(to(), { target: { value: 'W1AW' } })
  fireEvent.change(body()!, { target: { value: 'The bridge is out and' } })

  fireEvent.click(area('log'))
  await waitFor(() => expect(mail(), 'control: Mail was left').toBeNull())
  fireEvent.click(area('networks'))
  await waitFor(() => expect(mail(), 'control: Mail is back').not.toBeNull())

  await waitFor(() => expect(body()?.value).toBe('The bridge is out and'))
  expect(to().value).toBe('W1AW')
})
