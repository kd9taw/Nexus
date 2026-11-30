// EVERY PANE VOCABULARY IS ITS LINE IN THE MANIFEST (features/paneVocabulary.manifest): an allow-list, so an id
// named for a transmit control cannot enter a vocabulary by being spelled in a way a word guard does not read.
import { describe, expect, it } from 'vitest'
import { ALL_PANEL_VOCABULARIES, STOP_CONTROL_WORDS } from './panelState'
import { PANE_VOCABULARY } from './paneVocabulary.manifest'
import { namesTxControl } from './boards/boardSchema'

const byView = () => Object.fromEntries(ALL_PANEL_VOCABULARIES.map((v) => [v.view, [...v.panelIds]]))

describe('the pane vocabularies equal the manifest', () => {
  it('every vocabulary, id for id and in order, and no vocabulary the manifest lacks or has to spare', () => {
    expect(ALL_PANEL_VOCABULARIES.length, 'no vocabulary read').toBeGreaterThanOrEqual(9)
    expect(new Set(ALL_PANEL_VOCABULARIES.map((v) => v.view)).size, 'two vocabularies share a view').toBe(ALL_PANEL_VOCABULARIES.length)
    expect(byView()).toEqual(Object.fromEntries(Object.entries(PANE_VOCABULARY).map(([k, v]) => [k, [...v]])))
  })

  it('FIRES: an id added to a vocabulary alone is caught, however it is spelled', () => {
    // The ids a whole-word guard walks past: compounds that hold a transmit control's name.
    for (const planted of ['pttButton', 'txMacros', 'stopTxRow', 'tuneButton', 'cqKey', 'sendRow']) {
      expect(namesTxControl(planted) || (STOP_CONTROL_WORDS as readonly string[]).includes(planted.toLowerCase()), `${planted} is caught by the word guard: pick another plant`).toBe(false)
      const withPlant = { ...byView(), operate: [...byView().operate, planted] }
      expect(withPlant).not.toEqual(Object.fromEntries(Object.entries(PANE_VOCABULARY).map(([k, v]) => [k, [...v]])))
      expect(PANE_VOCABULARY.operate.includes(planted), planted).toBe(false)
    }
  })

  it('the manifest cannot be added to at run time, and lists no id twice in a vocabulary', () => {
    expect(Object.isFrozen(PANE_VOCABULARY)).toBe(true)
    for (const [view, ids] of Object.entries(PANE_VOCABULARY)) expect(ids.filter((id, i) => ids.indexOf(id) !== i), view).toEqual([])
  })

  it('the transmit parts that once had a pane id have none', () => {
    const all = Object.values(PANE_VOCABULARY).flat()
    for (const id of ['txmsgs', 'voiceKeyer']) expect(all.includes(id), id).toBe(false)
  })
})
