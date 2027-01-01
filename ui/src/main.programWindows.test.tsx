// @vitest-environment jsdom
//
// THE ENTRY LINKS THIS WINDOW TO THE OTHERS OF ITS PROGRAM BEFORE IT READS A LIST (programWindows.ts). Without that line
// a window for another radio, a program of its own over the same browser storage, would have its lists taken for ours.
import { expect, it, vi } from 'vitest'
import { waitFor } from '@testing-library/react'

const order = vi.hoisted(() => [] as string[])
/** The shell's first answer, which the entry waits for: given once another program has written. */
const shell = vi.hoisted(() => {
  let answer = () => {}
  const asked = new Promise<null>((done) => (answer = () => done(null)))
  return { asked, answer: () => answer() }
})
vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return {
    ...auto,
    isTauri: () => true,
    clientStatus: () => shell.asked,
    uiStateLoad: async () => (order.push('reads the file'), { 'nexus.watchlist': '[]' }),
    mailDev: async () => false,
  }
})
vi.mock('./App', () => ({ default: () => <p data-testid="up" /> }))
vi.mock('./DetachedPanel', () => ({ DetachedPanel: () => null }))
vi.mock('./features/contestTable', () => ({ reloadContestTable: vi.fn(async () => {}), followContestTableChanges: vi.fn() }))
vi.mock('./remote-native/stream-input', () => ({ installStreamInput: vi.fn() }))

const heard = new Map<string, (e: { payload: unknown }) => void>()
const LIST = 'nexus.watchlist'
const other = (newValue: string) => window.dispatchEvent(new StorageEvent('storage', { key: LIST, newValue }))
window.__TAURI__ = {
  event: { listen: async (name, hear) => (order.push(`hears ${name}`), heard.set(name, hear as never), () => {}), emit: async () => {} },
}
document.body.innerHTML = '<div id="root"></div>'
const { durableGet } = await import('./features/durableStore')
await import('./main')
// Another program writes while this window is still starting.
other('["starting"]')
shell.answer()

it('hears its own program before the file is read, and never another one', async () => {
  await waitFor(() => expect(document.querySelector('[data-testid="up"]')).not.toBeNull())
  expect(order.slice(0, 2)).toEqual(['hears nexus-list-changed', 'reads the file'])
  other('["running"]')
  expect(durableGet(LIST)).toBe('[]')
  heard.get('nexus-list-changed')!({ payload: { from: 'another window', key: LIST, value: '["ours"]' } })
  expect(durableGet(LIST)).toBe('["ours"]')
})
