// @vitest-environment jsdom
// The strip that says contacts from other programs are logged nowhere now (#738): only in a window on its profile's own
// logbook, only while the station says so, and gone by itself or, by its one button, until the next start.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { OwnLogbook } from '../types'

const getOwnLogbook = vi.hoisted(() => vi.fn())
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<object>()), getOwnLogbook }))

import { OwnLogbookWarning, UNLOGGED_EVERY_MS } from './OwnLogbookWarning'
import { forgetOwnLogbook } from '../features/ownLogbook'
import { t } from '../i18n'

const own = (over: Partial<OwnLogbook> = {}): OwnLogbook => ({
  profile: 'EVENT-2026', open: true, next: true, folder: '/own', stationFolder: '/station', waiting: null, stationPort: 2239, unloggedPort: 2239, ...over,
})
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const words = (port: number) => t('ownLogbook.unlogged', { port })

beforeEach(() => {
  vi.useFakeTimers()
  forgetOwnLogbook()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  getOwnLogbook.mockReset()
})

it('comes when the station’s window goes, and goes when it is back', async () => {
  getOwnLogbook.mockResolvedValue(own({ unloggedPort: null }))
  const { container } = render(<OwnLogbookWarning />)
  await pass(0)
  expect(container.innerHTML).toBe('')
  getOwnLogbook.mockResolvedValue(own())
  await pass(UNLOGGED_EVERY_MS)
  expect(screen.getByRole('status').textContent).toBe(words(2239))
  expect(words(2239)).toContain('2239')
  await pass(5 * UNLOGGED_EVERY_MS)
  expect(screen.getAllByRole('status'), 'one, however long it lasts').toHaveLength(1)
  getOwnLogbook.mockResolvedValue(own({ unloggedPort: null }))
  await pass(UNLOGGED_EVERY_MS)
  expect(container.innerHTML).toBe('')
})

it('is there at the start, at once', async () => {
  getOwnLogbook.mockResolvedValue(own())
  render(<OwnLogbookWarning />)
  await pass(0)
  expect(screen.getByRole('status').textContent).toBe(words(2239))
})

it.each([
  ['the station’s own windows', null],
  ['a named profile on the station’s logbook', own({ open: false, next: false, unloggedPort: null })],
])('never comes in %s, which are asked once and no more', async (_, answer) => {
  getOwnLogbook.mockResolvedValue(answer)
  const { container } = render(<OwnLogbookWarning />)
  await pass(10 * UNLOGGED_EVERY_MS)
  expect(container.innerHTML).toBe('')
  expect(getOwnLogbook).toHaveBeenCalledTimes(1)
})

/** A start of Nexus: nothing kept in memory from the one before. */
const start = async () => {
  cleanup()
  vi.resetModules()
  const { OwnLogbookWarning: Strip } = await import('./OwnLogbookWarning')
  const { container } = render(<Strip />)
  await pass(0)
  return { container, Strip }
}

it('Hide puts it away until the next start: not back by itself, nor when the station’s window closes again', async () => {
  getOwnLogbook.mockResolvedValue(own())
  const kept = JSON.stringify(localStorage) + JSON.stringify(sessionStorage)
  const { container, Strip } = await start()
  const hide = screen.getByRole('button', { name: 'Hide until the next start' })
  hide.focus()
  expect(document.activeElement, 'the keyboard reaches it').toBe(hide)
  fireEvent.click(hide)
  expect(container.innerHTML).toBe('')
  await pass(2 * UNLOGGED_EVERY_MS)
  getOwnLogbook.mockResolvedValue(own({ unloggedPort: null }))
  await pass(UNLOGGED_EVERY_MS)
  getOwnLogbook.mockResolvedValue(own())
  await pass(2 * UNLOGGED_EVERY_MS)
  expect(container.innerHTML).toBe('')
  cleanup()
  const again = render(<Strip />)
  await pass(2 * UNLOGGED_EVERY_MS)
  expect(again.container.innerHTML, 'the screen drawn again is no new start').toBe('')
  expect(JSON.stringify(localStorage) + JSON.stringify(sessionStorage), 'nothing is written down').toBe(kept)

  await start()
  expect(screen.getByRole('status').textContent, 'the next start says it again').toBe(words(2239))
})
