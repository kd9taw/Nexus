import { describe, it, expect } from 'vitest'
import { boardFormOf, clampForm, formOf } from './formOption'
import { DECODE_OPTIONS, FORM_OPTION, FORM_OPTIONS, FORM_WIDGETS } from './palette'
import { WIDGETS, boardSpecOf } from './registry'
import { factoryBoardsFor } from './factoryBoards'
import { FT_CLASSIC_BOARD, FT_ROSTER_BOARD, FT_SIMPLE_BOARD } from './ft/ftBoards'
import { CW_BOARD, CW_SIMPLE_BOARD, PHONE_BOARD, PHONE_SIMPLE_BOARD } from './radio/radioBoards'
import { WIDGET_CATALOG } from './registry'
import { coerceBoard } from '../boards/boardSchema'

// A PANEL'S FORM: FULL OR COMPACT. Declared on six panels, read through the declaration, its default never stored.

describe('the declaration', () => {
  it('is one choice option, portable, defaulting to full', () => {
    expect({ ...FORM_OPTION, label: undefined }).toEqual({ key: 'form', kind: 'choice', default: 'full', choices: ['full', 'compact'], portable: true, label: undefined })
    expect(typeof FORM_OPTION.label?.()).toBe('string')
  })

  it('exactly the six panels declare it, each as the one constant', () => {
    const declaring = WIDGETS.filter((w) => w.options.some((o) => o.key === 'form'))
    expect(declaring.map((w) => w.id).sort()).toEqual([...FORM_WIDGETS].sort())
    const decodes = ['bandActivity', 'rxfreq'] // …which declare their rows' text beside it (ft/decodeText.test.tsx)
    for (const w of declaring) expect(w.options, w.id).toBe(decodes.includes(w.id) ? DECODE_OPTIONS : FORM_OPTIONS)
    // …and the board engine is handed it, so the gate clamps by it.
    for (const w of declaring) expect(boardSpecOf(w).options!.filter((o) => decodes.includes(w.id) ? o.key === 'form' : true), w.id).toEqual([{ key: 'form', kind: 'choice', default: 'full', choices: ['full', 'compact'], portable: true }])
  })

  it('no panel that declares it may start a transmission by its form: it is display only on every one (two of them are senders by their rows, never by this)', () => {
    // The option reaches the panel's own drawing. The strip and the dock have no entry here at all.
    for (const id of FORM_WIDGETS) expect(/stop|ptt|tune|txenable|dock|strip/i.test(id), id).toBe(false)
  })
})

describe('a stored value is held to the declaration', () => {
  it('only compact is compact', () => {
    expect(clampForm('compact')).toBe('compact')
    for (const v of ['full', 'COMPACT', '', 1, true, null, undefined, {}, ['compact']]) expect(clampForm(v), JSON.stringify(v)).toBe('full')
  })

  it('a panel that does not declare the option is full whatever its record says', () => {
    expect(formOf('callRoster', { form: 'compact' })).toBe('full')
    expect(formOf('txMetersPane', { form: 'compact' })).toBe('full')
    for (const id of FORM_WIDGETS) expect(formOf(id, { form: 'compact' }), id).toBe('compact')
  })

  it('no record, or a record without the key (an inherited one too), is full', () => {
    expect(formOf('waterfall', undefined)).toBe('full')
    expect(formOf('waterfall', {})).toBe('full')
    expect(formOf('waterfall', Object.create({ form: 'compact' }))).toBe('full')
  })

  it('a board’s own record is read by the placement’s key', () => {
    expect(boardFormOf(FT_SIMPLE_BOARD, 'waterfall')).toBe('compact')
    expect(boardFormOf(FT_ROSTER_BOARD, 'waterfall')).toBe('full')
    expect(boardFormOf(null, 'waterfall')).toBe('full')
    expect(boardFormOf({ settings: { other: { form: 'compact' } } }, 'waterfall')).toBe('full')
  })
})

describe('the default is never stored', () => {
  const FULL = [FT_ROSTER_BOARD, FT_CLASSIC_BOARD, PHONE_BOARD, CW_BOARD]
  const SIMPLE = [FT_SIMPLE_BOARD, CW_SIMPLE_BOARD, PHONE_SIMPLE_BOARD]

  it('no Full factory board stores anything for a placement: its record is as it was', () => {
    for (const b of FULL) expect(b.settings, b.id).toBeUndefined()
  })

  it('a Simple board stores the form only where it is compact, and only on panels that declare it', () => {
    for (const b of SIMPLE) {
      for (const [key, rec] of Object.entries(b.settings ?? {})) {
        expect(rec, `${b.id} ${key}`).toEqual({ form: 'compact' })
        expect(FORM_WIDGETS, `${b.id} ${key}`).toContain(key)
      }
    }
  })

  it('the record survives the board gate and a round trip through JSON', () => {
    for (const b of SIMPLE) {
      const again = coerceBoard(JSON.parse(JSON.stringify(b)), WIDGET_CATALOG, { factory: true })
      expect(again.ok, b.id).toBe(true)
      if (again.ok) expect(again.board.settings, b.id).toEqual(b.settings)
    }
  })

  it('the gate drops a stored default, a value that is no choice, and a key the panel does not declare', () => {
    const raw = { ...JSON.parse(JSON.stringify(FT_SIMPLE_BOARD)), settings: { radioLine: { form: 'full' }, waterfall: { form: 'tiny', other: 1 }, bandActivity: { form: 'compact' } } }
    const got = coerceBoard(raw, WIDGET_CATALOG, { factory: true })
    expect(got.ok).toBe(true)
    if (got.ok) expect(got.board.settings).toEqual({ bandActivity: { form: 'compact' } })
  })

  it('in Simple each of the three homes lists its Simple board first, and Full lists the same boards with the stock one first', () => {
    for (const [home, simple, stock] of [['ft', FT_SIMPLE_BOARD, FT_ROSTER_BOARD], ['cw', CW_SIMPLE_BOARD, CW_BOARD], ['phone', PHONE_SIMPLE_BOARD, PHONE_BOARD]] as const) {
      expect(factoryBoardsFor(home, 'simple')[0]).toBe(simple)
      expect(factoryBoardsFor(home, 'full')[0]).toBe(stock)
      expect([...factoryBoardsFor(home, 'full')].map((b) => b.id).sort()).toEqual([...factoryBoardsFor(home, 'simple')].map((b) => b.id).sort())
    }
  })
})
