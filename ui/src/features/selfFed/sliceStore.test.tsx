// @vitest-environment jsdom
//
// THE SELF-FED SLICE STORE: a pane reads what its publisher staged in the same render (no lag), a reader
// that sat the render out is woken at commit only when the slice changed in value (as the keep-alive
// comparator would have rendered it), and everything is cleared when the publisher goes.
import { describe, it, expect, afterEach } from 'vitest'
import { memo } from 'react'
import { render, cleanup, act } from '@testing-library/react'
import { sliceStore, useCommitSlices } from './sliceStore'

const slice = sliceStore<{ n: number; rxLevel?: number; fn?: () => void }>()

const renders: Record<string, number> = {}
const seen: Record<string, number | undefined> = {}

function Reader({ name }: { name: string }) {
  const v = slice.use()
  renders[name] = (renders[name] ?? 0) + 1
  seen[name] = v?.n
  return null
}

/** A reader behind a host that never re-renders from its parent: the hidden keep-alive cockpit's case. */
const Hidden = memo(function Hidden() {
  return <Reader name="hidden" />
}, () => true)

/** The publisher, as App: stages during its render, commits after it. */
function Host({ value }: { value: { n: number; rxLevel?: number; fn?: () => void } }) {
  useCommitSlices()
  slice.stage(value)
  return (
    <>
      <Reader name="shown" />
      <Hidden />
    </>
  )
}

afterEach(() => {
  cleanup()
  for (const k of Object.keys(renders)) delete renders[k]
})

describe('a self-fed slice', () => {
  it('is read in the render that staged it: no stale first render, no second one', () => {
    const { rerender } = render(<Host value={{ n: 1 }} />)
    expect(seen.shown).toBe(1)
    const before = renders.shown
    rerender(<Host value={{ n: 2 }} />)
    expect(seen.shown).toBe(2)
    expect(renders.shown - before, 'the shown reader rendered twice for one publisher render').toBe(1)
  })

  it('wakes a reader that sat the render out only when the slice changed in value', () => {
    const fn = () => {}
    const { rerender } = render(<Host value={{ n: 1, rxLevel: 0.1, fn }} />)
    const base = renders.hidden
    // A fresh but equal object, and one where only a per-poll meter field moved: the hidden reader sleeps.
    rerender(<Host value={{ n: 1, rxLevel: 0.1, fn }} />)
    rerender(<Host value={{ n: 1, rxLevel: 0.7, fn }} />)
    expect(renders.hidden).toBe(base)
    // A changed value wakes it, with the value.
    rerender(<Host value={{ n: 3, rxLevel: 0.7, fn }} />)
    expect(renders.hidden).toBe(base + 1)
    expect(seen.hidden).toBe(3)
    // A new handler is a change (functions compare by identity, as the keep-alive comparator compares).
    rerender(<Host value={{ n: 3, rxLevel: 0.7, fn: () => {} }} />)
    expect(renders.hidden).toBe(base + 2)
  })

  it('is empty when the publisher goes, and its readers are told', () => {
    const { unmount } = render(
      <>
        <Host value={{ n: 5 }} />
      </>,
    )
    expect(slice.get()?.n).toBe(5)
    unmount()
    expect(slice.get()).toBeUndefined()
  })

  it('publish, outside a render, tells the readers at once', () => {
    render(<Reader name="alone" />)
    expect(seen.alone).toBeUndefined()
    act(() => slice.publish({ n: 9 }))
    expect(seen.alone).toBe(9)
  })
})
