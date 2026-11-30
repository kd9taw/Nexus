// @vitest-environment jsdom
//
// THE VOICE KEYER'S FOLD (features/keyerFold): the dock's own key, and the one look at the old panel record.
import { beforeEach, describe, expect, it } from 'vitest'
import { KEYER_FOLD_KEY, loadKeyerFold, migrateKeyerFold, saveKeyerFold } from './keyerFold'
import { PHONE_PANELS, coercePanelLayout, loadPanelLayout, panelStorageKey, savePanelLayout } from './panelState'
import { surfaceKey } from './windowScope'

const RECORD = panelStorageKey('phone')
const own = () => localStorage.getItem(surfaceKey(KEYER_FOLD_KEY))
const oldRecord = (state: Record<string, string>) => localStorage.setItem(RECORD, JSON.stringify({ v: 2, state, share: {} }))

beforeEach(() => localStorage.clear())

describe('the fold survives an upgrade', () => {
  it('a keyer hidden in the old panel record opens folded; one shown there opens open', () => {
    oldRecord({ voiceKeyer: 'removed', receiver: 'removed' })
    expect(loadKeyerFold()).toBe('folded')
    expect(own(), 'the choice was not carried to the dock’s own key').toBe('folded')
    localStorage.clear()
    oldRecord({ voiceKeyer: 'docked' })
    expect(loadKeyerFold()).toBe('open')
    expect(own()).toBe('open')
  })

  it('a record that says nothing of it, no record, and junk are all the keyer open, and nothing is written', () => {
    for (const raw of [null, JSON.stringify({ v: 2, state: { receiver: 'removed' }, share: {} }), '{not json', JSON.stringify(null), JSON.stringify({ state: 7 }), JSON.stringify({ state: { voiceKeyer: 'sideways' } })]) {
      localStorage.clear()
      if (raw != null) localStorage.setItem(RECORD, raw)
      expect(loadKeyerFold(), String(raw)).toBe('open')
      expect(own(), String(raw)).toBeNull()
    }
  })

  it('the old record is read ONCE: after the key is written, the record no longer decides', () => {
    oldRecord({ voiceKeyer: 'removed' })
    expect(loadKeyerFold()).toBe('folded')
    saveKeyerFold('open')
    // The old record still says hidden; the dock's key wins from now on.
    expect(loadKeyerFold()).toBe('open')
    oldRecord({ voiceKeyer: 'docked' })
    saveKeyerFold('folded')
    expect(loadKeyerFold()).toBe('folded')
  })

  it('carried at start-up BEFORE the panel record is rewritten, the choice outlives the record’s gate dropping the id', () => {
    oldRecord({ voiceKeyer: 'removed', receiver: 'removed' })
    migrateKeyerFold()
    // The record's gate no longer knows the id: loading and saving the record drops it.
    const loaded = loadPanelLayout(PHONE_PANELS)
    expect(JSON.stringify(loaded)).not.toContain('voiceKeyer')
    expect(loaded.state.receiver).toBe('removed')
    savePanelLayout(RECORD, loaded)
    expect(localStorage.getItem(RECORD)).not.toContain('voiceKeyer')
    expect(loadKeyerFold(), 'the fold was lost with the old record').toBe('folded')
  })

  it('FIRES: without the start-up carry, a rewritten record has nothing left to read (which is why the carry runs first)', () => {
    oldRecord({ voiceKeyer: 'removed' })
    savePanelLayout(RECORD, coercePanelLayout(PHONE_PANELS, JSON.parse(localStorage.getItem(RECORD)!)))
    expect(loadKeyerFold()).toBe('open')
  })
})

describe('the key is the dock’s own', () => {
  it('open unless folded: junk under the key is the keyer open', () => {
    for (const v of ['', 'removed', 'true', '0', 'FOLDED']) {
      localStorage.setItem(surfaceKey(KEYER_FOLD_KEY), v)
      expect(loadKeyerFold(), v).toBe('open')
    }
    saveKeyerFold('folded')
    expect(loadKeyerFold()).toBe('folded')
  })

  it('writing it touches no panel record', () => {
    oldRecord({ receiver: 'removed' })
    const before = localStorage.getItem(RECORD)
    saveKeyerFold('folded')
    saveKeyerFold('open')
    expect(localStorage.getItem(RECORD)).toBe(before)
    expect(KEYER_FOLD_KEY.startsWith('nexus.panels.')).toBe(false)
  })
})
