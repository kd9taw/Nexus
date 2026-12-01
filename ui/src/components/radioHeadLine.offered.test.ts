// THE SIMPLE LAYOUT'S ONE-LINE RADIO HEAD IS NEVER OFFERED (`radioHeadLine`, registered `unlisted`).
//
// It stands only where Phone's and CW's Simple boards put it. No Add-panel list names it, on any screen, in either
// layout, with any board on screen, and no ⊞ Panels vocabulary has an entry for it, so Full can never be handed the
// empty Radio box the one-box head was. The edit engine refuses to add it or to put it in another panel's place, so
// nothing reaches it by another road. A board that already holds it keeps it.
import { describe, expect, it } from 'vitest'
import { paletteFor } from './boardEditSession'
import { RADIO_READOUTS } from './radioScreen'
import { WIDGET_CATALOG, widgetById } from '../features/widgets/registry'
import { CW_PANEL_IDS, PHONE_PANEL_IDS } from '../features/panelState'
import { HOME_IDS, homeFrame } from '../features/boards/homes'
import { addWidget, boardHas, replaceWidget, removeWidget } from '../features/boards/boardEdit'
import { coerceBoard } from '../features/boards/boardSchema'
import { factoryBoardsFor, simpleBoard } from '../features/widgets/factoryBoards'

const ID = 'radioHeadLine'
const ctx = { catalog: WIDGET_CATALOG }

describe('the one-line radio head is never offered', () => {
  it('is a registered panel that never transmits, may stand in a head, and stays on a board that holds it', () => {
    const w = widgetById(ID)!
    expect(w.transmits).toBe('never')
    expect([w.head, w.permanent, w.unlisted]).toEqual([true, true, true])
    expect(WIDGET_CATALOG.get(ID)!.unlisted).toBe(true)
  })

  it('stands on Phone’s and CW’s Simple boards, and on no other factory board', () => {
    for (const home of ['phone', 'cw'] as const) expect(boardHas(simpleBoard(home)!, ID), home).toBe(true)
    for (const home of HOME_IDS)
      for (const layout of ['full', 'simple'] as const)
        for (const b of factoryBoardsFor(home, layout)) expect(boardHas(b, ID), `${home} ${b.id}`).toBe((home === 'phone' || home === 'cw') && b === simpleBoard(home))
  })

  it('no Add-panel list names it: any home, any factory board on screen, either layout (and the lists are not empty)', () => {
    for (const home of HOME_IDS) {
      const frame = homeFrame(home)
      for (const layout of ['full', 'simple'] as const)
        for (const b of [undefined, ...factoryBoardsFor(home, layout)]) {
          const ids = paletteFor(frame, home, b).map((e) => e.id)
          expect(ids, `${home} ${b?.id ?? 'no board'}`).not.toContain(ID)
          expect(ids.length, `${home}: the case is vacuous`).toBeGreaterThan(3)
        }
    }
    // Control: the list Phone and CW are offered is the radio panels' (the head's neighbours are in it).
    for (const home of ['phone', 'cw'] as const) expect(paletteFor(home, home, undefined).map((e) => e.id)).toContain('radioScope')
  })

  it('no ⊞ Panels vocabulary of Phone or CW has an entry for it', () => {
    for (const ids of [PHONE_PANEL_IDS, CW_PANEL_IDS, RADIO_READOUTS] as readonly (readonly string[])[]) expect(ids).not.toContain(ID)
    expect(PHONE_PANEL_IDS.length + CW_PANEL_IDS.length).toBeGreaterThan(10)
  })

  it('the edit engine never adds it nor puts it in another panel’s place; it is not taken off the Simple board', () => {
    for (const home of ['phone', 'cw'] as const) {
      const full = factoryBoardsFor(home, 'full')[0]
      expect(addWidget(full, ID, ctx, 'head'), `${home} head`).toEqual({ ok: false, reason: 'unlisted' })
      expect(addWidget(full, ID, ctx, 'canvas'), `${home} canvas`).toEqual({ ok: false, reason: 'unlisted' })
      expect(replaceWidget(full, 'spots', ID, ctx), `${home} replace`).toEqual({ ok: false, reason: 'unlisted' })
      expect(removeWidget(simpleBoard(home)!, ID, ctx), `${home} remove`).toEqual({ ok: false, reason: 'permanent' })
    }
  })

  it('a board that holds it, stored or imported, keeps it', () => {
    const res = coerceBoard(JSON.parse(JSON.stringify({ ...simpleBoard('cw')!, id: 'mine', name: 'Mine' })), WIDGET_CATALOG, { home: 'cw' })
    if (!res.ok) throw new Error(res.reason)
    expect(res.left ?? []).toEqual([])
    expect(boardHas(res.board, ID)).toBe(true)
  })
})
