// A NEW MODE IS NAMED. The panel's first sentence said only "A new mode for you." above a "Standard
// FT8" calling hint, which read as if FT8 were the new one when the operation's new mode was FT4.
import { describe, it, expect } from 'vitest'
import type { CalendarEntry, NeedKind } from '../../types'
import { pickSentences } from './DxpedDetail'

const NOW = Date.UTC(2026, 10, 25, 15, 11) / 1000

function entry(need: NeedKind, newModes?: string[]): CalendarEntry {
  return {
    call: 'C5R', entity: 'The Gambia', region: 'Africa', startUnix: NOW + 86_400, endUnix: NOW + 3 * 86_400,
    bands: ['20m'], modes: ['FT8', 'FT4'], octant: 'E', bearingDeg: 90, distanceKm: 6000, outlook: [], best: '', need, newModes,
  }
}
const first = (e: CalendarEntry) => pickSentences({ call: e.call, entry: e, row: null, window: undefined }, NOW)[0]

describe('what the panel says of a new mode', () => {
  it('names the new mode, and never FT8 when FT4 is the new one', () => {
    const s = first(entry('NewMode', ['FT4']))
    expect(s).toBe('A new mode for you: FT4.')
    expect(s).not.toContain('FT8')
  })
  it('names every new mode', () => {
    expect(first(entry('NewMode', ['CW', 'FT4']))).toBe('A new mode for you: CW/FT4.')
  })
  it('says a bare new mode when the station named none (an older station)', () => {
    expect(first(entry('NewMode'))).toBe('A new mode for you.')
    expect(first(entry('NewMode', []))).toBe('A new mode for you.')
  })
  it('leaves every other need as it was', () => {
    expect(first(entry('NewBand', []))).toBe('A new band for you.')
    expect(first(entry('Satisfied', []))).toBe('Already worked on every announced band.')
  })
})
