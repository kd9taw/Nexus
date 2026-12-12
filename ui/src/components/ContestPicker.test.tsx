// @vitest-environment jsdom
//
// The contest picker (ContestPicker): the field, its floating list, how it opens and closes, where
// the keyboard goes, the lock, and the rule that places the box (`placePicker`, pure). Geometry in a
// real browser is the probe's: `scripts/browser-probe --desktop contestpick`.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { useState } from 'react'
import { render, screen, cleanup, fireEvent, createEvent } from '@testing-library/react'
import { ContestPicker, placePicker } from './ContestPicker'

afterEach(cleanup)

const field = () => document.querySelector<HTMLButtonElement>('.contest-picker-trigger')!
const list = () => document.querySelector<HTMLElement>('.contest-picker-box')
const search = () => screen.getByRole('textbox', { name: 'Search contests' }) as HTMLInputElement
const row = (name: string) => screen.getByRole('radio', { name })

function mount(props: Partial<Parameters<typeof ContestPicker>[0]> = {}, startOpen = false) {
  const onPick = vi.fn()
  const onBuild = vi.fn()
  function Host() {
    const [open, setOpen] = useState(startOpen)
    const [value, setValue] = useState(props.value ?? 'ilqp')
    return (
      <div>
        <button type="button">elsewhere</button>
        <ContestPicker
          windows={[]}
          exclude={['arrlfd', 'wfd']}
          open={open}
          onOpenChange={setOpen}
          onBuild={onBuild}
          {...props}
          value={value}
          onPick={(id) => {
            onPick(id)
            setValue(id)
          }}
        />
      </div>
    )
  }
  render(<Host />)
  return { onPick, onBuild }
}

describe('the field', () => {
  it('shows the picked contest by its sponsor\'s name and is closed until pressed', () => {
    mount()
    expect(field().textContent).toContain('Illinois QSO Party')
    expect(field().getAttribute('aria-haspopup')).toBe('dialog')
    expect(field().getAttribute('aria-expanded')).toBe('false')
    expect(list()).toBeNull()
  })

  it('asks for a contest when none is chosen', () => {
    mount({ value: '' })
    expect(field().textContent).toContain('Choose a contest…')
    fireEvent.click(field())
    expect(screen.getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true')).toEqual([])
  })

  it('shows the picked contest\'s dates under it when they are known', () => {
    const now = Date.now() / 1000
    mount({ windows: [{ id: 'ilqp', startUnix: now - 60, endUnix: now + 3600 }] })
    expect(document.querySelector('.contest-picker-when')!.textContent).toMatch(/^Running now, until /)
    cleanup()
    mount()
    expect(document.querySelector('.contest-picker-when')).toBeNull()
  })
})

describe('opening and closing', () => {
  it('a press opens the list as a dialog on <body>, the caret in the search box, the picked row ticked', () => {
    mount()
    fireEvent.click(field())
    expect(list()!.parentElement).toBe(document.body)
    expect(screen.getByRole('dialog', { name: 'Choose a contest' })).toBe(list())
    expect(field().getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(search())
    expect(row('Illinois QSO Party').getAttribute('aria-checked')).toBe('true')
    // The two Field Days are left out, as asked.
    expect(screen.queryByRole('radio', { name: 'ARRL Field Day' })).toBeNull()
  })

  it('ArrowDown on the field opens it too', () => {
    mount()
    field().focus()
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    expect(list()).not.toBeNull()
  })

  it('a pick calls onPick once, closes, and the keyboard is back on the field', () => {
    const { onPick } = mount()
    fireEvent.click(field())
    fireEvent.click(row('Ohio QSO Party'))
    expect(onPick.mock.calls).toEqual([['ohqp']])
    expect(list()).toBeNull()
    expect(document.activeElement).toBe(field())
    expect(field().textContent).toContain('Ohio QSO Party')
  })

  it('Esc closes it with no pick, the keyboard back on the field, and the key is left for anyone else', () => {
    const { onPick } = mount()
    fireEvent.click(field())
    const esc = createEvent.keyDown(search(), { key: 'Escape' })
    fireEvent(search(), esc)
    expect(list()).toBeNull()
    expect(onPick).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(field())
    // Never prevented: on a screen where Esc is the stop key, the same press still stops.
    expect(esc.defaultPrevented).toBe(false)
  })

  it('a press outside closes it and does not take the keyboard; a press inside does not close it', () => {
    mount()
    fireEvent.click(field())
    fireEvent.pointerDown(search())
    expect(list()).not.toBeNull()
    const elsewhere = screen.getByRole('button', { name: 'elsewhere' })
    elsewhere.focus()
    fireEvent.pointerDown(elsewhere)
    expect(list()).toBeNull()
    expect(document.activeElement).toBe(elsewhere)
  })

  it('the field again closes it', () => {
    mount()
    fireEvent.click(field())
    fireEvent.pointerDown(field())
    fireEvent.click(field())
    expect(list()).toBeNull()
  })

  it('a window resize closes it', () => {
    mount()
    fireEvent.click(field())
    fireEvent(window, new Event('resize'))
    expect(list()).toBeNull()
  })

  it('a scroll of the Settings scroller closes it; a scroll inside the list does not', () => {
    const onPick = vi.fn()
    function Host() {
      const [open, setOpen] = useState(true)
      return (
        <div className="settings-scroll">
          <ContestPicker value="ilqp" onPick={onPick} windows={[]} open={open} onOpenChange={setOpen} onBuild={() => {}} />
        </div>
      )
    }
    render(<Host />)
    expect(list()).not.toBeNull()
    fireEvent.scroll(list()!.querySelector('.contest-pick-rows')!)
    expect(list()).not.toBeNull()
    fireEvent.scroll(document.querySelector('.settings-scroll')!)
    expect(list()).toBeNull()
  })

  // ⭐ THE TAB ORDER, as a dropdown's: search box → one row (the list is one stop; arrows walk it) →
  // "Build or import your own…" → out. Tab off the end goes on to what follows the field; Shift+Tab off
  // the top goes back to the field. Real Chrome's walk (where a scroller can take focus) is the probe's.
  const foot = () => screen.getByRole('button', { name: 'Build or import your own…' })
  const tab = (el: HTMLElement, shiftKey = false) => {
    const e = createEvent.keyDown(el, { key: 'Tab', shiftKey })
    fireEvent(el, e)
    return e
  }

  it('the rows are ONE Tab stop: the picked contest, or the first row when none is picked; it follows the arrows', () => {
    mount()
    fireEvent.click(field())
    const stops = () => screen.getAllByRole('radio').filter((r) => r.tabIndex === 0)
    expect(stops()).toEqual([row('Illinois QSO Party')])
    fireEvent.keyDown(search(), { key: 'ArrowDown' })
    const first = document.activeElement as HTMLElement
    expect(first.getAttribute('role')).toBe('radio')
    expect(stops()).toEqual([first])
    cleanup()
    mount({ value: '' })
    fireEvent.click(field())
    expect(stops()).toEqual([screen.getAllByRole('radio')[0]])
  })

  it('the rows\' scroller is never a Tab stop of its own (Chrome makes a scroller with no tabbable child one)', () => {
    mount()
    fireEvent.click(field())
    // The attribute, not `.tabIndex`: jsdom answers -1 for any div, which is exactly what Chrome does not do.
    expect(list()!.querySelector<HTMLElement>('.contest-pick-rows')!.getAttribute('tabindex')).toBe('-1')
  })

  it('Tab inside the list never closes it: from the search box, and from a row the arrows reached', () => {
    mount()
    fireEvent.click(field())
    expect(tab(search()).defaultPrevented).toBe(false)
    expect(list()).not.toBeNull()
    fireEvent.keyDown(search(), { key: 'ArrowDown' })
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    const at = document.activeElement as HTMLElement
    expect(at.getAttribute('role')).toBe('radio')
    expect(tab(at).defaultPrevented).toBe(false)
    expect(tab(at, true).defaultPrevented).toBe(false)
    expect(list()).not.toBeNull()
  })

  it('Tab from "Build or import your own…" closes it and carries on from the field (not prevented)', () => {
    mount()
    fireEvent.click(field())
    foot().focus()
    const e = tab(foot())
    expect(list()).toBeNull()
    expect(document.activeElement).toBe(field())
    // The browser's own Tab then moves on from the field to whatever follows it.
    expect(e.defaultPrevented).toBe(false)
  })

  it('Shift+Tab from the search box closes it onto the field', () => {
    mount()
    fireEvent.click(field())
    const e = tab(search(), true)
    expect(list()).toBeNull()
    expect(document.activeElement).toBe(field())
    expect(e.defaultPrevented).toBe(true)
  })
})

describe('building your own', () => {
  it('the foot closes the list and hands over to the host', () => {
    const { onBuild } = mount()
    fireEvent.click(field())
    fireEvent.click(screen.getByRole('button', { name: 'Build or import your own…' }))
    expect(onBuild).toHaveBeenCalledTimes(1)
    expect(list()).toBeNull()
  })

  it('a search nothing matches offers it as well', () => {
    const { onBuild } = mount()
    fireEvent.click(field())
    fireEvent.change(search(), { target: { value: 'zzqx' } })
    expect(screen.getByText('No contest matches "zzqx".')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Build your own…' }))
    expect(onBuild).toHaveBeenCalledTimes(1)
  })
})

describe('locked', () => {
  it('the field is disabled and holds no open list', () => {
    mount({ disabled: true }, true)
    expect(field().disabled).toBe(true)
    expect(list()).toBeNull()
    expect(field().getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(field())
    expect(list()).toBeNull()
  })

  it('CONTROL: the same mount, not locked, is open', () => {
    mount({}, true)
    expect(field().disabled).toBe(false)
    expect(list()).not.toBeNull()
  })
})

describe('placePicker: the box stays inside the scroller', () => {
  // The scroller at 1366x768: under the shell's bars, over Save's bar, right of the two lists.
  const BOUNDS = { left: 340, top: 120, right: 1366, bottom: 700 }
  const inside = (p: ReturnType<typeof placePicker>, viewH: number, zoom = 1) => {
    const top = p.top ?? viewH - p.bottom! - p.maxHeight
    return (
      p.left >= BOUNDS.left &&
      p.left + p.width <= BOUNDS.right &&
      top >= BOUNDS.top &&
      top + p.maxHeight <= BOUNDS.bottom &&
      p.maxHeight <= 440 * zoom + 0.001
    )
  }

  it('opens under the field, as wide as the field within 420 to 560', () => {
    const p = placePicker({ left: 400, top: 200, right: 900, bottom: 230 }, BOUNDS, 768, 1)
    expect(p).toEqual({ left: 400, width: 500, maxHeight: 440, top: 234 })
    expect(inside(p, 768)).toBe(true)
    expect(placePicker({ left: 400, top: 200, right: 500, bottom: 230 }, BOUNDS, 768, 1).width).toBe(420)
    expect(placePicker({ left: 400, top: 200, right: 1300, bottom: 230 }, BOUNDS, 768, 1).width).toBe(560)
  })

  it('takes the room there is under the field when that is less than its full height', () => {
    const p = placePicker({ left: 400, top: 380, right: 900, bottom: 410 }, BOUNDS, 768, 1)
    expect(p.top).toBe(414)
    expect(p.maxHeight).toBe(700 - 8 - 414)
    expect(inside(p, 768)).toBe(true)
  })

  it('opens upward when there is little room under the field and more over it', () => {
    const p = placePicker({ left: 400, top: 600, right: 900, bottom: 630 }, BOUNDS, 768, 1)
    expect(p.top).toBeUndefined()
    expect(p.bottom).toBe(768 - 596)
    expect(p.maxHeight).toBe(440)
    expect(inside(p, 768)).toBe(true)
  })

  it('CONTROL: with less than its full height both ways it stays under the field when that side has more', () => {
    const tight = { left: 340, top: 120, right: 1366, bottom: 360 }
    const p = placePicker({ left: 400, top: 150, right: 900, bottom: 180 }, tight, 768, 1)
    expect(p.top).toBe(184)
    expect(p.maxHeight).toBe(360 - 8 - 184)
  })

  it('with no room for a short list on either side (under the comfort floor) it stands over the field, inside the scroller', () => {
    // 780x438: the scroller is about 230 px tall and the field sits in the middle of it.
    const small = { left: 170, top: 108, right: 780, bottom: 340 }
    const p = placePicker({ left: 184, top: 180, right: 600, bottom: 208 }, small, 438, 1)
    expect(p).toEqual({ left: 184, width: 420, top: 116, maxHeight: 340 - 108 - 16 })
    // CONTROL: one more pixel than a short list under the field, and it is under the field again.
    const room = placePicker({ left: 184, top: 140, right: 600, bottom: 167 }, small, 438, 1)
    expect(room.top).toBe(171)
    expect(room.maxHeight).toBe(340 - 8 - 171)
  })

  it('a field at the right edge: the box moves left to stay inside', () => {
    const p = placePicker({ left: 1200, top: 200, right: 1350, bottom: 230 }, BOUNDS, 768, 1)
    expect(p.left).toBe(1366 - 8 - 420)
    expect(inside(p, 768)).toBe(true)
  })

  it('a scroller narrower than the box: the box takes the scroller\'s width less its margins', () => {
    const narrow = { left: 0, top: 100, right: 380, bottom: 430 }
    const p = placePicker({ left: 10, top: 150, right: 370, bottom: 180 }, narrow, 438, 1)
    expect(p.left).toBe(8)
    expect(p.width).toBe(380 - 16)
  })

  it('sizes follow the app\'s zoom: the widths and the height cap are effective pixels', () => {
    const small = placePicker({ left: 400, top: 200, right: 500, bottom: 230 }, BOUNDS, 768, 0.65)
    expect(small.width).toBeCloseTo(420 * 0.65)
    expect(small.maxHeight).toBeCloseTo(440 * 0.65)
    const big = placePicker({ left: 400, top: 130, right: 500, bottom: 160 }, BOUNDS, 768, 1.75)
    expect(big.width).toBeCloseTo(420 * 1.75)
    expect(big.maxHeight).toBe(700 - 8 - 164)
    expect(inside(big, 768, 1.75)).toBe(true)
  })

  it('never reports a negative height', () => {
    const p = placePicker({ left: 400, top: 690, right: 900, bottom: 720 }, { ...BOUNDS, top: 680 }, 768, 1)
    expect(p.maxHeight).toBeGreaterThanOrEqual(0)
  })
})
