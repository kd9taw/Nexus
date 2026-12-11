// @vitest-environment jsdom
//
// The roving-focus reveal path (census CLASS-6 #5): a bare focus() makes the
// browser walk the WHOLE ancestor chain revealing the row — panning
// overflow:hidden cockpit boxes that have no scrollbar and no wheel path back,
// so the cockpit stays offset until a view switch remounts it. The contract
// pinned here: focus moves SILENTLY (preventScroll) and the reveal is an
// explicit scrollIntoView({ block: 'nearest' }), which stops the walk at the
// first scroller.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { useRovingList } from './useRovingList'

function List({ n }: { n: number }) {
  const roving = useRovingList(n, () => {})
  return (
    <div role="listbox" aria-label="rows" onKeyDown={roving.containerProps.onKeyDown}>
      {Array.from({ length: n }, (_, i) => (
        <div
          key={i}
          role="option"
          aria-selected={i === roving.active}
          tabIndex={roving.rowProps(i).tabIndex}
          ref={roving.rowProps(i).ref as (el: HTMLDivElement | null) => void}
          onFocus={roving.rowProps(i).onFocus}
        >
          row {i}
        </div>
      ))}
    </div>
  )
}

// jsdom has no Element.scrollIntoView at all — install one so the call is
// observable (and so the hook's optional call actually fires).
const sivSpy = vi.fn()
const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus')

beforeEach(() => {
  sivSpy.mockClear()
  focusSpy.mockClear()
  ;(HTMLElement.prototype as unknown as { scrollIntoView: typeof sivSpy }).scrollIntoView = sivSpy
})
afterEach(() => {
  delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
  cleanup()
})

describe('useRovingList keyboard focus', () => {
  it('moves focus with preventScroll and reveals via scrollIntoView(nearest)', () => {
    render(<List n={3} />)
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' })
    const row1 = screen.getByRole('option', { name: 'row 1' })
    expect(document.activeElement).toBe(row1)
    // The focus that moved the roving tab stop must NOT let the browser
    // auto-reveal (that is the ancestor-chain walk)…
    expect(focusSpy).toHaveBeenLastCalledWith({ preventScroll: true })
    // …the reveal is the explicit nearest-block scroll on the same row.
    expect(sivSpy).toHaveBeenCalledWith({ block: 'nearest' })
    expect(sivSpy.mock.contexts[sivSpy.mock.contexts.length - 1]).toBe(row1)
  })
})

// THE KEYBOARD ACTS ON THE ROW IT IS ON. Rows come and go above the focused one while DOM focus stays
// on the row's element; Enter used to act on the remembered INDEX, so it worked another station.
function Keyed({ rows, act = () => {} }: { rows: string[]; act?: (row: string, shift: boolean) => void }) {
  const roving = useRovingList(rows.length, (i, mods) => act(rows[i], mods.shift))
  return (
    <>
      <input aria-label="box" />
      <div role="listbox" aria-label="rows" onKeyDown={roving.containerProps.onKeyDown}>
        <button type="button">sort</button>
        {rows.map((r, i) => {
          const rp = roving.rowProps(i)
          return (
            <div key={r} role="option" aria-selected={false} tabIndex={rp.tabIndex} ref={rp.ref} onFocus={rp.onFocus}>
              {r}
            </div>
          )
        })}
      </div>
    </>
  )
}

/** A key as a browser sends it: to whatever has the keyboard. */
const press = (key: string, init = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init })
const row = (name: string) => screen.getByRole('option', { name })
const tabStops = () => screen.queryAllByRole('option').filter((o) => o.tabIndex === 0).map((o) => o.textContent)

function mount(start: string[], on: string) {
  const act = vi.fn()
  const view = render(<Keyed rows={start} act={act} />)
  fireEvent.focus(row(on))
  row(on).focus()
  return { act, feed: (rows: string[]) => view.rerender(<Keyed rows={rows} act={act} />), view }
}

describe('useRovingList: every key acts on the focused row, wherever the list has moved it', () => {
  it.each([
    ['rows arrive above it', ['X', 'Y', 'A', 'B', 'C', 'D'], 'D', 'B'],
    ['rows leave above it', ['C', 'D'], 'D', 'C'],
    ['the list re-sorts', ['D', 'C', 'B', 'A'], 'B', 'D'],
    ['rows swap round it', ['B', 'C', 'A', 'D'], 'A', 'B'],
  ])('%s', (_, next, below, above) => {
    for (const [key, want] of [['ArrowDown', below], ['ArrowUp', above]] as const) {
      const { act, feed } = mount(['A', 'B', 'C', 'D'], 'C')
      feed(next)
      expect(document.activeElement).toBe(row('C'))
      press('Enter')
      press('Enter', { shiftKey: true })
      press(' ')
      expect(act.mock.calls).toEqual([['C', false], ['C', true], ['C', false]])
      expect(tabStops()).toEqual(['C'])
      press(key)
      // `above` equal to C: it is the first row now, and stays on it.
      expect(document.activeElement).toBe(row(want))
      press('Enter')
      expect(act).toHaveBeenLastCalledWith(want, false)
      cleanup()
    }
  })

  it('the focused row leaves: Enter does nothing, then Down takes the row standing there and Up the one before', () => {
    for (const [key, want] of [['ArrowDown', 'D'], ['ArrowUp', 'B']] as const) {
      const { act, feed } = mount(['A', 'B', 'C', 'D'], 'C')
      feed(['A', 'B', 'D'])
      expect(document.activeElement).toBe(screen.getByRole('listbox'))
      press('Enter')
      press('Enter', { shiftKey: true })
      press(' ')
      expect(act).not.toHaveBeenCalled()
      // Nor later: the place it left is never mistaken for a row.
      feed(['A', 'X', 'B', 'D'])
      feed(['A', 'B', 'D'])
      press('Enter', { shiftKey: true })
      expect(act).not.toHaveBeenCalled()
      press(key)
      expect(document.activeElement).toBe(row(want))
      press('Enter')
      expect(act.mock.calls).toEqual([[want, false]])
      cleanup()
    }
  })

  it('the last row leaves while focused: both arrows take the row that is last now', () => {
    for (const key of ['ArrowDown', 'ArrowUp']) {
      const { act, feed } = mount(['A', 'B', 'C'], 'C')
      feed(['A', 'B'])
      press('Enter')
      expect(act).not.toHaveBeenCalled()
      expect(tabStops()).toEqual(['B'])
      press(key)
      expect(document.activeElement).toBe(row('B'))
      cleanup()
    }
  })

  it('every row leaves and others come: the list is a single Tab stop again, at its first row', () => {
    const { act, feed } = mount(['A', 'B', 'C'], 'C')
    feed([])
    feed(['X', 'Y'])
    press('Enter')
    expect(act).not.toHaveBeenCalled()
    expect(tabStops()).toEqual(['X'])
  })

  it('a row leaving takes the keyboard from nothing else', () => {
    const { feed } = mount(['A', 'B', 'C'], 'C')
    screen.getByLabelText('box').focus()
    feed(['A', 'B'])
    expect(document.activeElement).toBe(screen.getByLabelText('box'))
    cleanup()
    const second = mount(['A', 'B', 'C'], 'C')
    ;(document.activeElement as HTMLElement).blur()
    second.feed(['A', 'B'])
    expect(document.activeElement).toBe(document.body)
  })

  it('an arrow at the end of the list does not leave a focus waiting to be taken', () => {
    const { feed } = mount(['A', 'B'], 'A')
    press('ArrowUp')
    screen.getByLabelText('box').focus()
    feed(['X', 'A', 'B'])
    expect(document.activeElement).toBe(screen.getByLabelText('box'))
  })

  it('a held key acts once: its repeats do nothing, and the next press acts again', () => {
    const { act } = mount(['A', 'B', 'C'], 'C')
    for (const key of ['Enter', ' ']) {
      for (const repeat of [false, true, true, false]) press(key, { repeat, shiftKey: true })
    }
    expect(act.mock.calls).toEqual(Array(4).fill(['C', true]))
  })

  it('Enter with no row focused (a header control, the list itself) works none', () => {
    const { act } = mount(['A', 'B', 'C'], 'C')
    const sort = screen.getByRole('button', { name: 'sort' })
    sort.focus()
    // Not prevented either: the browser goes on to press the button.
    expect(press('Enter')).toBe(true)
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Enter', shiftKey: true })
    expect(act).not.toHaveBeenCalled()
  })
})
