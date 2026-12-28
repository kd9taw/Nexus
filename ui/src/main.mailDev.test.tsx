// @vitest-environment jsdom
//
// MAIL IS HIDDEN UNTIL IT WORKS, and the boot decides it. main.tsx asks the backend once whether this
// launch carries NEXUS_MAIL_DEV=1, BEFORE the first render, so the features hook's first answer is
// already the right one: the deep link or restored view App resolves on its first render can open
// Mail on such a launch, and on any other launch nothing ever reads Mail as on.
import { describe, it, expect, vi } from 'vitest'
import { waitFor } from '@testing-library/react'

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return {
    ...auto,
    isTauri: () => false,
    clientStatus: vi.fn(async () => null),
    uiStateLoad: vi.fn(async () => ({})),
    mailDev: vi.fn(async () => true),
  }
})
// The window's first render, as App's features hook reads it.
vi.mock('./App', async () => {
  const { useFeatures } = await import('./useFeatures')
  return {
    default: function FirstRender() {
      const f = useFeatures()
      return <p data-testid="first">{`${f.mailDev} ${f.enabled.mail}`}</p>
    },
  }
})
vi.mock('./DetachedPanel', () => ({ DetachedPanel: () => null }))
vi.mock('./features/contestTable', () => ({ reloadContestTable: vi.fn(async () => {}), followContestTableChanges: vi.fn() }))
vi.mock('./remote-native/stream-input', () => ({ installStreamInput: vi.fn() }))

// The window boots here, ahead of the test: main.tsx takes in the whole app, and on a busy computer
// loading it can use up the time a test has.
localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { mail: true } }))
document.body.innerHTML = '<div id="root"></div>'
const api = await import('./api')
await import('./main')

describe('the boot asks for the Mail development switch before the first render', () => {
  it('on a NEXUS_MAIL_DEV=1 launch, the first render already reads Mail as the saved features have it', async () => {
    await waitFor(() => expect(document.querySelector('[data-testid="first"]')).not.toBeNull())
    expect(document.querySelector('[data-testid="first"]')!.textContent).toBe('true true')
    expect(vi.mocked(api.mailDev)).toHaveBeenCalledTimes(1)
  })
})
