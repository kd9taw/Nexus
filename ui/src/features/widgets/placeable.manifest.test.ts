// THE PLACEABLE MANIFEST (features/widgets/placeable.manifest) AND THE REGISTRY IT GATES:
//   · the registry equals the manifest, exactly and in order: every placeable panel is a line there, and
//     every line is a panel;
//   · a panel the manifest lacks, or whose transmit class or frames differ from its line, is LEFT OUT of
//     the registry (so of the board catalogue, every import and every stored board), never thrown;
//   · every sender in it is on its frame's closed list, and every listed sender is in it as a sender of
//     exactly the frames that list it;
//   · no line, and no id of any pane vocabulary, is named for a transmit control.
// Each rule is shown to FIRE on a planted breach.
import { describe, expect, it, vi } from 'vitest'
import { ALL_PANEL_VOCABULARIES } from '../panelState'
import { SHARED_PANES } from '../sharedPanes'
import { boardCatalog, namesTxControl, widgetAllowed } from '../boards/boardSchema'
import { FRAME_IDS, FRAME_SENDERS, OPERATING_FRAME_IDS, isFrameSender } from '../boards/frames'
import { COCKPIT_WIDGETS } from './cockpitWidgets'
import { PLACEABLE, matchesManifest, type PlaceableEntry } from './placeable.manifest'
import { WIDGETS, WIDGET_CATALOG, boardSpecOf, buildWidgets, excludedWidgetIds, isStopControlId } from './registry'

const line = (w: { id: string; transmits: string; frames: 'any' | readonly string[] }) => ({ id: w.id, transmits: w.transmits, frames: w.frames === 'any' ? 'any' : [...w.frames].sort() })

describe('the registry equals the placeable manifest', () => {
  it('every widget is a manifest line with the same transmit class and frames, in the same order, and nothing is left out', () => {
    expect(PLACEABLE.length, 'the manifest is empty: every check below would be reading nothing').toBeGreaterThan(90)
    expect(WIDGETS.map(line)).toEqual(PLACEABLE.map(line))
    expect(excludedWidgetIds()).toEqual([])
    expect(WIDGET_CATALOG.ids).toEqual(PLACEABLE.map((e) => e.id))
  })

  it('lists no id twice, and cannot be added to at run time', () => {
    const ids = PLACEABLE.map((e) => e.id)
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([])
    expect(Object.isFrozen(PLACEABLE)).toBe(true)
    for (const e of PLACEABLE) expect(Object.isFrozen(e) && (e.frames === 'any' || Object.isFrozen(e.frames)), e.id).toBe(true)
    expect(() => (PLACEABLE as PlaceableEntry[]).push({ id: 'stopTx', transmits: 'never', frames: 'any' })).toThrow()
  })
})

describe('placeable means listed: the registry takes nothing the manifest does not say', () => {
  const build = (manifest: readonly PlaceableEntry[]) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const built = buildWidgets(SHARED_PANES, COCKPIT_WIDGETS, manifest)
    const reported = errors.mock.calls.map((c) => String(c[0]))
    errors.mockRestore()
    return { ...built, reported }
  }

  it('FIRES: a panel whose line is taken out of the manifest is left out of the registry and reported, never thrown', () => {
    for (const gone of ['clock', 'callRoster', 'waterfall', 'conditionsMap']) {
      const built = build(PLACEABLE.filter((e) => e.id !== gone))
      expect(built.excluded, gone).toEqual([gone])
      expect(built.widgets.map((w) => w.id), gone).toEqual(PLACEABLE.filter((e) => e.id !== gone).map((e) => e.id))
      expect(built.reported, gone).toEqual([expect.stringMatching(/not in the placeable manifest/)])
      // So a catalogue built from what was kept does not have it, and a board cannot name it.
      expect(boardCatalog(built.widgets.map(boardSpecOf)).get(gone), gone).toBeUndefined()
    }
  })

  it('FIRES: with an empty manifest nothing at all is placeable', () => {
    const built = build([])
    expect(built.widgets).toEqual([])
    expect(built.excluded.length).toBe(PLACEABLE.length)
  })

  it('FIRES: a panel whose transmit class differs from its line is left out (a sender cannot be relabelled, nor a panel made a sender)', () => {
    const relabelled = build(PLACEABLE.map((e) => (e.id === 'clock' ? { ...e, transmits: 'starts' as const, frames: ['ft'] as const } : e)))
    expect(relabelled.excluded).toEqual(['clock'])
    expect(relabelled.reported).toEqual([expect.stringMatching(/differ from its line/)])
    const softened = build(PLACEABLE.map((e) => (e.id === 'bandActivity' ? { ...e, transmits: 'never' as const } : e)))
    expect(softened.excluded).toEqual(['bandActivity'])
  })

  it('FIRES: a panel whose frames differ from its line is left out (a mode\'s panel cannot be widened to another frame, or to a free board)', () => {
    const widened = build(PLACEABLE.map((e) => (e.id === 'vfoA' ? { ...e, frames: ['phone', 'cw', 'free'] as const } : e)))
    expect(widened.excluded).toEqual(['vfoA'])
    const narrowed = build(PLACEABLE.map((e) => (e.id === 'recall' ? { ...e, frames: ['ft'] as const } : e)))
    expect(narrowed.excluded).toEqual(['recall'])
    // The order of a frame list carries no meaning; `any` is not a list.
    expect(matchesManifest({ id: 'x', transmits: 'never', frames: ['cw', 'phone'] }, { transmits: 'never', frames: ['phone', 'cw'] })).toBe(true)
    expect(matchesManifest({ id: 'x', transmits: 'never', frames: 'any' }, { transmits: 'never', frames: [...FRAME_IDS] })).toBe(false)
    expect(matchesManifest({ id: 'x', transmits: 'never', frames: ['phone'] }, { transmits: 'never', frames: ['phone', 'phone'] })).toBe(false)
  })
})

describe('the senders in the manifest are the frames\' closed lists', () => {
  it('every sender line is on the list of each frame it names, and stands nowhere else', () => {
    const senders = PLACEABLE.filter((e) => e.transmits === 'starts')
    expect(senders.map((e) => e.id).sort()).toEqual(OPERATING_FRAME_IDS.flatMap((f) => [...FRAME_SENDERS[f]]).sort())
    for (const e of senders) {
      expect(e.frames, e.id).not.toBe('any')
      const spec = WIDGET_CATALOG.get(e.id)!
      for (const f of OPERATING_FRAME_IDS) expect(widgetAllowed(spec, f), `${e.id} in ${f}`).toBe(FRAME_SENDERS[f].includes(e.id))
      expect(widgetAllowed(spec, 'free'), `${e.id} on a free board`).toBe(false)
    }
  })

  it('no line that never transmits is a frame\'s sender', () => {
    expect(PLACEABLE.filter((e) => e.transmits === 'never' && isFrameSender(e.id)).map((e) => e.id)).toEqual([])
  })
})

describe('no placeable panel and no pane vocabulary names a transmit control', () => {
  it('by the word guards, the second net under the allow-list', () => {
    expect(PLACEABLE.filter((e) => namesTxControl(e.id) || isStopControlId(e.id)).map((e) => e.id)).toEqual([])
    const vocabulary = ALL_PANEL_VOCABULARIES.flatMap((v) => v.panelIds.map((id) => `${v.view}/${id}`))
    expect(vocabulary.length, 'no vocabulary read').toBeGreaterThan(60)
    expect(vocabulary.filter((id) => namesTxControl(id.split('/')[1]))).toEqual([])
  })

  it('the parts of the transmit chrome that once had a pane id have none now: the Tx1 to Tx6 machine and the voice keyer', () => {
    const everyId = new Set([...ALL_PANEL_VOCABULARIES.flatMap((v) => [...v.panelIds]), ...PLACEABLE.map((e) => e.id)])
    for (const id of ['txmsgs', 'voiceKeyer']) expect(everyId.has(id), id).toBe(false)
    // …nor the dead radio chains, one of which held VOX in the cockpit before the frame.
    for (const id of ['transmitter', 'receiver', 'rigControls']) expect(PLACEABLE.some((e) => e.id === id), id).toBe(false)
  })
})
