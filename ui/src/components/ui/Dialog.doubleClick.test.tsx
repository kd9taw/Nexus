// @vitest-environment jsdom
//
// The second click of a double click on a dialog's button must not press what lies under the dialog. Real stacking is
// `scripts/browser-probe --desktop stopabove`; here the second click is aimed at the page by hand, as the browser
// aims it once the dialog has gone. Held as firmly: what must never be swallowed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { Dialog } from './Dialog'

vi.setConfig({ testTimeout: 15_000 })
afterEach(() => {
  cleanup()
  // A press elsewhere ends the last case's watch: these cases run within one double-click time of each other.
  fireEvent(document.body, new MouseEvent('pointerdown', { bubbles: true, clientX: 900, clientY: 900 }))
})

const KINDS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']

/** One press and release on `el` as the browser sends it: `count` is its click count, which pointer events lack. */
function press(el: Element, count: number, at: { x?: number; y?: number } = {}) {
  for (const type of KINDS) {
    if (type === 'dblclick' && count !== 2) continue
    fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: at.x ?? 100, clientY: at.y ?? 100, detail: type.startsWith('pointer') ? 0 : count }))
  }
}

function Page({ heard, stays }: { heard: (what: string) => void; stays?: boolean }) {
  const [open, setOpen] = useState(true)
  const hear = (name: string) => ({
    onPointerDown: () => heard(`${name} pointerdown`),
    onMouseDown: () => heard(`${name} mousedown`),
    onClick: () => heard(`${name} click`),
    onDoubleClick: () => heard(`${name} dblclick`),
  })
  return (
    <>
      <button type="button" {...hear('tune')}>Tune</button>
      <button type="button" data-stop-control="stop-tx" {...hear('stop')}>Stop TX</button>
      <Dialog open={open} onOpenChange={setOpen} title="Post this spot?">
        <button type="button" onClick={() => (stays ? heard('step') : setOpen(false))}>Post</button>
      </Dialog>
    </>
  )
}

/** The page with its question just answered by one click. */
async function answered() {
  const heard: string[] = []
  render(<Page heard={(w) => heard.push(w)} />)
  press(screen.getByText('Post'), 1)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  return heard
}

describe('a double click on a dialog’s button', () => {
  it('presses nothing on the page under it', async () => {
    const heard = await answered()
    press(screen.getByText('Tune'), 2)
    expect(heard).toEqual([])
  })

  it('lets the next click through: a new one, elsewhere, or a later one in the same place', async () => {
    let heard = await answered()
    press(screen.getByText('Tune'), 1, { x: 140 })
    expect(heard).toEqual(['tune pointerdown', 'tune mousedown', 'tune click'])
    cleanup()
    heard = await answered()
    press(screen.getByText('Tune'), 2)
    press(screen.getByText('Tune'), 1, { x: 140 })
    expect(heard).toEqual(['tune pointerdown', 'tune mousedown', 'tune click'])
    cleanup()
    heard = await answered()
    await new Promise((r) => setTimeout(r, 550))
    press(screen.getByText('Tune'), 1)
    expect(heard).toEqual(['tune pointerdown', 'tune mousedown', 'tune click'])
  })

  it('lets a click through that the browser counts as a new one, even at the same place and time', async () => {
    const heard = await answered()
    press(screen.getByText('Tune'), 1)
    expect(heard).toEqual(['tune mousedown', 'tune click'])
  })

  it('never keeps a press from a stop control, not even the second of a double click', async () => {
    const heard = await answered()
    press(screen.getByText('Stop TX'), 2)
    expect(heard).toEqual(['stop pointerdown', 'stop mousedown', 'stop click', 'stop dblclick'])
  })

  it('never touches a key', async () => {
    await answered()
    const keys: string[] = []
    const on = (e: Event) => keys.push(`${e.type} ${(e as KeyboardEvent).key}`)
    for (const type of ['keydown', 'keyup']) document.body.addEventListener(type, on)
    for (const key of ['Escape', ' ']) for (const type of ['keyDown', 'keyUp'] as const) fireEvent[type](document.body, { key })
    for (const type of ['keydown', 'keyup']) document.body.removeEventListener(type, on)
    expect(keys).toEqual(['keydown Escape', 'keyup Escape', 'keydown  ', 'keyup  '])
  })

  it('leaves quick clicks on a button of a dialog that stays open alone', () => {
    const heard: string[] = []
    render(<Page heard={(w) => heard.push(w)} stays />)
    for (const n of [1, 2, 3]) press(screen.getByText('Post'), n)
    expect(heard).toEqual(['step', 'step', 'step'])
  })
})
