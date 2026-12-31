// @vitest-environment jsdom
//
// "Show FreeDV stations in Spots?": what it says, when it stays away, and what each answer keeps. In the app, with the
// Phone screen's own keys, it is App.freedvListAsk.test.tsx's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Toasts } from './components/Toasts'
import { EN } from './i18n/en'
import { STREAM_WATCHED_EVENT } from './remote-native/stream-watched'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import { useFreedvListAsk } from './useFreedvListAsk'

const station = vi.hoisted(() => ({ watched: false }))
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getStreamWatched: vi.fn(async () => station.watched),
}))

const ASKED = 'nexus.freedv.listAsked'
const QUESTION = 'Show FreeDV stations in Spots?'
type Props = Parameters<typeof useFreedvListAsk>[0]
const show = vi.fn(async () => {})
let toasts: Toast[] = []
let unsub = () => {}
let watch: (on: boolean) => void = () => {}

beforeEach(() => {
  localStorage.clear()
  station.watched = false
  show.mockReset().mockResolvedValue(undefined)
  unsub = subscribeToasts((t) => (toasts = t))
  ;(window as unknown as { __TAURI__: unknown }).__TAURI__ = {
    event: {
      listen: async (name: string, fn: (e: { payload: boolean }) => void) => {
        if (name === STREAM_WATCHED_EVENT) watch = (on) => fn({ payload: on })
        return () => {}
      },
    },
  }
})
afterEach(() => {
  cleanup()
  for (const t of toasts) dismissToast(t.id)
  unsub()
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__
})

function Host(p: Partial<Props>) {
  useFreedvListAsk({ ready: true, picked: true, on: false, busy: false, onShow: show, ...p })
  return <Toasts />
}
const settle = () => act(async () => {
  await new Promise((r) => setTimeout(r, 0))
})
const open = async (p: Partial<Props> = {}) => {
  const view = render(<Host {...p} />)
  await settle()
  return { to: async (next: Partial<Props>) => (view.rerender(<Host {...next} />), settle()) }
}
const asked = () => toasts.filter((t) => t.message.startsWith(QUESTION))
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}

describe('the question', () => {
  it('is asked when RADEV2 is picked, in the switch’s own words, with Show and Not now', async () => {
    const at = await open({ picked: false })
    expect(asked()).toHaveLength(0)
    await at.to({})
    expect(asked().map((t) => [t.message, t.actionLabel, t.secondaryLabel])).toEqual([
      [`${QUESTION} ${EN['settings.integrations.freedvList.hint']}`, 'Show', 'Not now'],
    ])
    expect(show, 'nothing is turned on by asking').not.toHaveBeenCalled()
    expect(localStorage.getItem(ASKED), 'asking is no answer').toBeNull()
  })

  it('stays until it is answered', async () => {
    vi.useFakeTimers()
    try {
      render(<Host />)
      await act(async () => vi.advanceTimersByTimeAsync(10 * 60_000))
      expect(asked()).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('takes no focus', async () => {
    const button = document.body.appendChild(document.createElement('button'))
    button.focus()
    await open()
    expect(asked()).toHaveLength(1)
    expect(document.activeElement).toBe(button)
    button.remove()
  })
})

describe('the answers', () => {
  it('Show turns the list on, once', async () => {
    const at = await open()
    await press(/^Show/)
    expect(show).toHaveBeenCalledTimes(1)
    await at.to({ on: true })
    expect(asked()).toHaveLength(0)
    expect(localStorage.getItem(ASKED)).toBe('1')
  })

  it('a Show that could not be saved keeps the question, with the reason', async () => {
    show.mockRejectedValueOnce('disk full')
    await open()
    await press(/^Show/)
    expect(asked()).toHaveLength(1)
    expect(screen.getByRole('alert').textContent).toBe('disk full')
    expect(localStorage.getItem(ASKED)).toBeNull()
  })

  const LEAVE: [string, () => Promise<void>][] = [
    ['Not now', () => press('Not now')],
    ['✕', () => press(EN['toast.dismiss'] as string)],
    ['Escape on the page', async () => {
      fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' })
      await settle()
    }],
    ['Escape in the message', async () => {
      const b = screen.getByRole('button', { name: 'Not now' })
      b.focus()
      fireEvent.keyDown(b, { key: 'Escape', code: 'Escape' })
      await settle()
    }],
  ]
  it.each(LEAVE)('%s leaves the list off and is never asked again', async (_, leave) => {
    const at = await open()
    await leave()
    expect(asked()).toHaveLength(0)
    expect(show).not.toHaveBeenCalled()
    await at.to({ picked: false })
    await at.to({})
    expect(asked(), 'the next pick').toHaveLength(0)
    cleanup()
    await open()
    expect(asked(), 'the next start').toHaveLength(0)
  })
})

describe('when it stays away', () => {
  it('with the list on, and after an operator has turned it off again', async () => {
    const at = await open({ on: true })
    expect(asked()).toHaveLength(0)
    await at.to({ on: false })
    expect(asked(), 'turned off').toHaveLength(0)
    cleanup()
    await open()
    expect(asked(), 'the next start').toHaveLength(0)
  })

  it('also when the list was on before RADEV2 was ever picked', async () => {
    const at = await open({ on: true, picked: false })
    await at.to({ on: false, picked: false })
    await at.to({})
    expect(asked()).toHaveLength(0)
  })

  it('during an over or a contest: it waits for the end', async () => {
    const at = await open({ busy: true })
    expect(asked()).toHaveLength(0)
    await at.to({})
    expect(asked()).toHaveLength(1)
  })

  it('an over that begins takes it away unanswered, and it is back at the next pick, not after every over', async () => {
    const at = await open()
    await at.to({ busy: true })
    expect(asked()).toHaveLength(0)
    await at.to({})
    expect(asked(), 'after the over').toHaveLength(0)
    expect(localStorage.getItem(ASKED)).toBeNull()
    await at.to({ picked: false })
    await at.to({})
    expect(asked(), 'the next pick').toHaveLength(1)
  })

  it('while the screen is watched over Remote', async () => {
    station.watched = true
    await open()
    expect(asked()).toHaveLength(0)
    await act(async () => watch(false))
    expect(asked(), 'the last watcher gone').toHaveLength(1)
    await act(async () => watch(true))
    expect(asked(), 'a watcher comes').toHaveLength(0)
    expect(localStorage.getItem(ASKED)).toBeNull()
  })

  it('where the window may not ask (another station’s, a second window)', async () => {
    await open({ ready: false })
    expect(asked()).toHaveLength(0)
  })
})
