// @vitest-environment jsdom
//
// EVERY WINDOW LISTENS FOR A FILE BUTTON (#678). main.tsx, which boots the main window and each pop-out alike,
// installs the notice that says what to do when Nexus runs as administrator and no file window opens.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { waitFor } from '@testing-library/react'
import { t } from './i18n'

const admin = vi.hoisted(() => ({ yes: true }))
vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return { ...auto, isTauri: () => true, clientStatus: vi.fn(async () => null), uiStateLoad: vi.fn(async () => ({})), runningAsAdmin: vi.fn(async () => admin.yes) }
})
vi.mock('./App', () => ({ default: () => <input type="file" data-testid="file" /> }))
vi.mock('./DetachedPanel', () => ({ DetachedPanel: () => null }))
vi.mock('./features/contestTable', () => ({ reloadContestTable: vi.fn(async () => {}), followContestTableChanges: vi.fn() }))
vi.mock('./remote-native/stream-input', () => ({ installStreamInput: vi.fn() }))
vi.mock('./toast', async (importOriginal) => ({ ...(await importOriginal<typeof import('./toast')>()), pushToast: vi.fn() }))

afterEach(() => vi.clearAllMocks())

// The window boots here, ahead of the test: main.tsx takes in the whole app, and on a busy computer
// loading it can use up the time a test has.
document.body.innerHTML = '<div id="root"></div>'
const { pushToast } = await import('./toast')
await import('./main')

describe('a file button pressed in a booted window', () => {
  it('says what to do as administrator, and nothing otherwise', async () => {
    const file = await waitFor(() => {
      const el = document.querySelector<HTMLInputElement>('[data-testid="file"]')
      expect(el).not.toBeNull()
      return el!
    })
    file.click()
    await waitFor(() => expect(pushToast).toHaveBeenCalledTimes(1))
    expect(vi.mocked(pushToast).mock.calls[0][0]).toBe(t('filePicker.asAdmin'))
    expect(t('filePicker.asAdmin'), 'it says how to start Nexus').toMatch(/start it normally/)

    admin.yes = false
    file.click()
    await new Promise((ok) => setTimeout(ok, 20))
    expect(pushToast, 'not as administrator').toHaveBeenCalledTimes(1)
  })
})
