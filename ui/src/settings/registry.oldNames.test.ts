// EVERY OLD NAME STILL LANDS. The eighteen tabs became 23 pages, and links, the manual, a forum post and an
// operator's memory all still say the old names. The fixture is what the registry held on the day before: every tab,
// section and group by id, by label and by its written path ("Settings ▸ Services ▸ Confirmations"), every alias, and
// every search word. Beside each name stands the place it lands on now, read one by one when the pages were sorted.
import { describe, it, expect } from 'vitest'
import { SETTINGS_SECTIONS, resolveTarget, searchSettings } from './registry'
import old from './__fixtures__/names-of-the-eighteen-tabs.json'

const names = old.names as unknown as Record<string, string[]>
const words = old.words as Record<string, string[]>

/** The sections that held several subjects, and the ones that hold them now. Any other section kept its id. */
const DIVIDED: Record<string, string[]> = {
  'transmit-limits': ['transmit-limits', 'who-may-transmit', 'rig-sharing', 'tci-share', 'other-logs'],
  'digital-ft8-ft4': ['digital-ft8-ft4', 'transmit-limits', 'power', 'amplifier'],
  'integrations-feeds': ['wsjtx-udp', 'hrd-logging', 'spot-sources', 'propagation', 'antenna-gain', 'fault-logs',
    'qso-recording', 'logbook-display'],
  accessibility: ['screen-reader', 'alert-sounds'],
  radios: ['radios', 'radio-routing'],
  audio: ['audio', 'computer-microphone'],
  'rig-control': ['rig-control', 'rig-more', 'rig-advanced', 'power', 'audio', 'rig-sharing'],
  'rig-advanced': ['rig-advanced', 'rig-sharing', 'fault-logs'],
}

describe('the names of the eighteen tabs', () => {
  it('each lands where it was read to land', () => {
    expect(Object.keys(names).length, 'the fixture came through').toBeGreaterThan(200)
    const wrong = Object.entries(names).flatMap(([name, place]) => {
      const at = resolveTarget(name)
      const now = [at?.tab, at?.section, at?.group].filter(Boolean)
      return now.join(' ▸ ') === place.join(' ▸ ') ? [] : [`${name}: ${now.join(' ▸ ') || 'nowhere'}, not ${place.join(' ▸ ')}`]
    })
    expect(wrong).toEqual([])
  })

  it('no old section is without a place, whichever way it was divided', () => {
    const ids = new Set(SETTINGS_SECTIONS.map((s) => s.id))
    const gone = Object.keys(words).flatMap((id) => DIVIDED[id] ?? [id]).filter((id) => !ids.has(id))
    expect(gone).toEqual([])
  })
})

describe('the search words of the eighteen tabs', () => {
  it('each still finds a section that holds what it named', () => {
    expect(Object.values(words).flat().length, 'the fixture came through').toBeGreaterThan(500)
    const lost = Object.entries(words).flatMap(([id, list]) => {
      const heirs = DIVIDED[id] ?? [id]
      return list.filter((w) => !searchSettings(w).some((h) => heirs.includes(h.section.id))).map((w) => `${id}: "${w}"`)
    })
    expect(lost).toEqual([])
  })

  it('control: a word no section declares finds none', () => {
    expect(searchSettings('zzyzx')).toEqual([])
  })
})
