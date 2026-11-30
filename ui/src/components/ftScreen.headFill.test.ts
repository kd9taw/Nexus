import { describe, expect, it } from 'vitest'
import { withHeadFill } from './ftScreen'
import type { Board } from '../features/boards/boardSchema'

// THE WINDOW'S OLD HEAD-HEIGHT RECORD (ftScreen `withHeadFill`) is the factory boards': a board of the operator's own
// holds its own heights, set in edit mode, and the record must not stand over them.
const base: Board = { v: 1, id: 'factory:ft-roster', name: '', frame: 'ft', layouts: {}, headFill: { md: 10.5 } }

describe('withHeadFill', () => {
  it('a factory board takes the window’s stored heights over its own', () => {
    expect(withHeadFill(base, { lg: 20, md: 14 }).headFill).toEqual({ md: 14, lg: 20 })
    expect(withHeadFill(base, {})).toBe(base)
  })

  it('a board of the operator’s own ignores the record: it is drawn with the heights it holds', () => {
    const mine: Board = { ...base, id: 'my-roster', name: 'My Roster', base: 'factory:ft-roster', headFill: { lg: 12.5 } }
    expect(withHeadFill(mine, { lg: 20, md: 14 })).toBe(mine)
  })
})
