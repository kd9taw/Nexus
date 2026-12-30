// @vitest-environment jsdom
//
// WHAT THE PALETTE SAYS OF EACH WIDGET (features/widgets/palette, the registry's `group`, `describe`, `options`), and
// what a board keeps of a placement's options (features/boards/boardSchema `clampOptions`, the gate; boardEdit
// `setWidgetOptions`; features/widgets/WidgetView reading them):
//   · none is missing: every registry entry has its row, and every row an entry;
//   · every line is said in all nine languages;
//   · the options a board stores are held to what the widget declares, wherever the board is read, and round-trip.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { setWidgetOptions } from '../boards/boardEdit'
import { clampOptions, coerceBoard, type Board, type BoardOptionSpec } from '../boards/boardSchema'
import { EN } from '../../i18n/en'
import { DE } from '../../i18n/de'
import { ES } from '../../i18n/es'
import { FR } from '../../i18n/fr'
import { IT } from '../../i18n/it'
import { JA } from '../../i18n/ja'
import { RU } from '../../i18n/ru'
import { ZH } from '../../i18n/zh'
import { ZH_HANT } from '../../i18n/zh-hant'
import { BOX_OPTIONS, FORM_WIDGETS, TEXT_SIZE_OPTION, WIDGET_GROUPS, WIDGET_GROUP_LABEL, WIDGET_PALETTE } from './palette'
import { WIDGETS, WIDGET_CATALOG } from './registry'
import { WidgetView } from './WidgetView'
import { FULL_LENT, resetWidgetStores } from './widgets.testkit'

afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

describe('none is missing', () => {
  it('every registry entry has a palette row and every row an entry: a group of the fixed list, and one line', () => {
    expect(WIDGETS.map((w) => w.id).sort()).toEqual(Object.keys(WIDGET_PALETTE).sort())
    for (const w of WIDGETS) {
      expect(WIDGET_GROUPS as readonly string[], `${w.id}: group "${w.group}"`).toContain(w.group)
      expect(w.group, w.id).toBe(WIDGET_PALETTE[w.id].group)
      expect(w.describe.trim().length, `${w.id} has no line`).toBeGreaterThan(8)
      // The line says what it is, not its name again.
      expect(w.describe.trim().toLowerCase(), w.id).not.toBe(w.title.trim().toLowerCase())
    }
    for (const g of WIDGET_GROUPS) {
      expect(WIDGET_GROUP_LABEL[g]().length, g).toBeGreaterThan(2)
      expect(WIDGETS.some((w) => w.group === g), `the group "${g}" lists nothing`).toBe(true)
    }
  })

  it('every line and every group heading is in all nine catalogues, and no two widgets of one screen read the same', () => {
    const keys = [...WIDGETS.map((w) => `palette.describe.${w.id}`), ...WIDGET_GROUPS.map((g) => `palette.group.${g}`), 'palette.option.textSize', 'palette.option.form']
    for (const [lang, cat] of Object.entries({ EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT })) {
      for (const k of keys) expect(((cat as Record<string, string>)[k] ?? '').trim().length, `${lang} lacks ${k}`).toBeGreaterThan(1)
    }
  })

  const DECODES = ['bandActivity', 'rxfreq']
  it('every entry declares its options and whether it is drawn on the remote page: the text size where it is drawn in the shared box frame and on the two decode windows, none where it draws itself', () => {
    for (const w of WIDGETS) {
      expect(Array.isArray(w.options), w.id).toBe(true)
      expect(typeof w.remote, `${w.id}: remote`).toBe('boolean')
      // A shared box: its text size, and what a Conditions board stores for it. The Conditions map: its goal and pins.
      // The panels a Simple board holds compact: their form, full or compact. The two decode windows: their rows' text too.
      // The callsign card: its height, set by its edge, and whether it closes up with nobody picked, on its ⚙.
      const own = DECODES.includes(w.id) ? ['form', 'textScale', 'bold'] : FORM_WIDGETS.includes(w.id) ? ['form'] : []
      expect(w.options.map((o) => o.key), w.id).toEqual(w.source === 'box' ? ['textScale', 'tabs', 'shown'] : w.id === 'conditionsMap' ? ['intent', 'pins'] : w.id === 'recall' ? ['height', 'closeUp'] : own)
      // What a panel's ⚙ offers has a name; what its screen sets for itself has none.
      expect(w.options.filter((o) => o.label).map((o) => o.key), w.id).toEqual(w.source === 'box' ? ['textScale'] : w.id === 'recall' ? ['closeUp'] : own)
      for (const o of w.options) if (o.label) expect(o.label().length, `${w.id}.${o.key}`).toBeGreaterThan(2)
      // The engine's copy is the same declaration without its name and the screens whose ⚙ offers it.
      expect(WIDGET_CATALOG.get(w.id)!.options, w.id).toEqual(w.options.map(({ label: _l, frames: _f, ...spec }) => spec))
    }
    expect(BOX_OPTIONS[0]).toBe(TEXT_SIZE_OPTION)
    expect(TEXT_SIZE_OPTION).toMatchObject({ key: 'textScale', kind: 'scale', min: 0.8, max: 1.6, default: 1, portable: true })
  })
})

const OPTS: BoardOptionSpec[] = [
  { key: 'textScale', kind: 'scale', default: 1, min: 0.8, max: 1.6, step: 0.1, portable: true },
  { key: 'rows', kind: 'int', default: 5, min: 1, max: 20, portable: false },
  { key: 'compact', kind: 'bool', default: false, portable: true },
  { key: 'sort', kind: 'choice', default: 'time', choices: ['time', 'snr', 'call'], portable: true },
]

describe('a stored record is held to what the widget declares', () => {
  it('a key it does not declare is dropped, a value is brought into range, a wrong kind is dropped, a default is not stored', () => {
    expect(clampOptions({ textScale: 9, rows: 0.2, compact: true, sort: 'snr', nope: 1, __proto__: { x: 1 } }, OPTS)).toEqual({ compact: true, rows: 1, sort: 'snr', textScale: 1.6 })
    expect(clampOptions({ textScale: 1, rows: 5, compact: false, sort: 'time' }, OPTS)).toEqual({})
    expect(clampOptions({ textScale: '1.2', rows: Number.NaN, compact: 'yes', sort: 'size' }, OPTS)).toEqual({})
    expect(clampOptions({ textScale: 1.234567, rows: 7.6 }, OPTS)).toEqual({ rows: 8, textScale: 1.23 })
    expect(clampOptions({ textScale: 1.2 }, [])).toEqual({})
    // A list of ids and an id: short plain names, none twice, and never a name of the transmit chrome.
    const lists: BoardOptionSpec[] = [{ key: 'tabs', kind: 'ids', default: null, max: 4, portable: true }, { key: 'shown', kind: 'id', default: null, portable: true }]
    expect(clampOptions({ tabs: ['chase', 'stopTx', 'PTT', 'tx-dock', 'chase', 'clock', 'has space', 5], shown: 'haltTx' }, lists)).toEqual({ tabs: ['chase', 'clock'] })
    expect(clampOptions({ tabs: [], shown: 'clock' }, lists)).toEqual({ shown: 'clock', tabs: [] })
  })

  const box = WIDGETS.find((w) => w.source === 'box')!.id
  const own = WIDGETS.find((w) => w.source === 'cockpit' && w.frames === 'any')!.id
  const raw = (settings: unknown) => ({ v: 1, id: 'b', name: 'B', frame: 'free', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: box }, { widget: own }] }] } }, settings })
  const read = (settings: unknown): Board => {
    const res = coerceBoard(raw(settings), WIDGET_CATALOG, { home: 'free' })
    if (!res.ok) throw new Error(res.reason)
    return res.board
  }

  it('the gate holds a board’s settings to the real catalogue: clamped on load, and what it keeps reads back unchanged', () => {
    const b = read({ [box]: { textScale: 5, colour: 'red', tabs: ['a', 'a', 3, 'b c'], shown: 'a' }, [own]: { textScale: 1.3, anything: true } })
    // The text size clamped; the box's tabs kept as a list of ids; a key the box does not declare gone; a widget that
    // declares none keeps none.
    expect(b.settings).toEqual({ [box]: { shown: 'a', tabs: ['a'], textScale: 1.6 } })
    expect(coerceBoard(JSON.parse(JSON.stringify(b)), WIDGET_CATALOG, { home: 'free' })).toMatchObject({ ok: true, board: b })
    expect(read({ [box]: { textScale: 1 } }).settings).toBeUndefined()
    expect(read({ [box]: { textScale: 0.1 } }).settings).toEqual({ [box]: { textScale: 0.8 } })
  })

  it('setWidgetOptions changes one placement’s options through the gate; refuses a key the widget does not declare and a value of the wrong kind; null puts the default back', () => {
    const ctx = { catalog: WIDGET_CATALOG, home: 'free' }
    const b0 = read(undefined)
    const res = setWidgetOptions(b0, box, { textScale: 1.3 }, ctx)
    if (!res.ok) throw new Error(res.reason)
    expect(res.board.settings).toEqual({ [box]: { textScale: 1.3 } })
    expect(setWidgetOptions(res.board, box, { textScale: 1.3 }, ctx)).toEqual({ ok: false, reason: 'unchanged' })
    const big = setWidgetOptions(res.board, box, { textScale: 99 }, ctx)
    expect(big.ok && big.board.settings).toEqual({ [box]: { textScale: 1.6 } })
    const back = setWidgetOptions(res.board, box, { textScale: null }, ctx)
    expect(back.ok && back.board.settings).toBeUndefined()
    expect(setWidgetOptions(b0, box, { colour: 'red' }, ctx)).toEqual({ ok: false, reason: 'unknown' })
    expect(setWidgetOptions(b0, own, { textScale: 1.2 }, ctx)).toEqual({ ok: false, reason: 'unknown' })
    expect(setWidgetOptions(b0, box, { textScale: 'big' }, ctx)).toEqual({ ok: false, reason: 'limit' })
    expect(setWidgetOptions(b0, 'nope', { textScale: 1.2 }, ctx)).toEqual({ ok: false, reason: 'missing' })
    // The board handed in is not changed.
    expect(b0.settings).toBeUndefined()
  })

  it('a box drawn on a board reads its text size from the board, clamped again where it is drawn', () => {
    resetWidgetStores(FULL_LENT)
    const scale = (settings: Record<string, unknown> | undefined) => {
      const { container } = render(<WidgetView id={box} instance={`free.${box}`} settings={settings as never} />)
      const v = container.querySelector<HTMLElement>('.pane-body')!.style.getPropertyValue('--box-text-scale')
      cleanup()
      return v
    }
    expect(scale({ textScale: 1.3 })).toBe('1.3')
    expect(scale({ textScale: 40 })).toBe('1.6')
    expect(scale({})).toBe('')
    expect(scale({ textScale: 'huge' })).toBe('')
  })
})
