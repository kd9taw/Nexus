// Settings ▸ Logbook (operator, 2026-10-25): the logbook's own settings — its display, how long it
// keeps a deleted contact, the callbook lookups and the reference data a logged contact is checked
// against — left Logging & Connectors, Appearance and Config for one tab. Logging & Connectors kept
// the service sign-ins, the uploads and the programs that log through Nexus.
//
// An operator who learned the old place still searches with the old words, and a pointer written
// against the old place must still land on the control. Both are checked here.
//
// POSITIVE CONTROL: words that never moved still reach the sections that kept them, so a green run
// cannot mean the search itself stopped matching.
import { describe, it, expect } from 'vitest'
import { resolveTarget, searchSettings, sectionsForTab } from './registry'

const ids = (q: string) => searchSettings(q).map((h) => h.section.id)

describe('Settings ▸ Logbook', () => {
  it('holds the logbook sections, in the order the panel renders them', () => {
    expect(sectionsForTab('logbook').map((s) => s.id)).toEqual([
      'logbook-display',
      'log-line',
      'connections-b4',
      'log-copy',
      'shared-log',
      'logbook-history',
      'lotw-users',
      'callsign-state',
      'country-file',
      'iota-list',
      'data-folder',
      'qso-recording',
    ])
  })

  it('keeps the sign-ins and lookups on Uploads and lookups, and the logging programs on Other programs', () => {
    expect(sectionsForTab('uploads').map((s) => s.id)).toEqual(['connections', 'confirmations', 'callbook'])
    for (const id of ['dxkeeper', 'adif-tcp', 'n3fjp', 'n1mm'])
      expect(sectionsForTab('programs').map((s) => s.id)).toContain(id)
  })
})

describe('the old search words find the new place', () => {
  it.each([
    ['logbook columns', 'logbook-display'],
    ['column width', 'logbook-display'],
    ['station card', 'logbook-display'],
    ['hover', 'logbook-display'],
    ['recently deleted', 'logbook-history'],
    ['keep deleted', 'logbook-history'],
    ['retention', 'logbook-history'],
    ['log backup', 'log-copy'],
    ['cloud backup', 'log-copy'],
    ['automatic export', 'log-copy'],
    ['callbook cache', 'callbook'],
    ['callook', 'callbook'],
    ['hamqth', 'callbook'],
    ['offline lookup', 'callbook'],
    ['clear cache', 'callbook'],
  ])('"%s" reaches %s first', (q, id) => {
    expect(ids(q)[0]).toBe(id)
  })

  it('no longer sends those words to the sections they left', () => {
    expect(ids('logbook columns')).not.toContain('map-globe')
    expect(ids('station card')).not.toContain('workspace')
    expect(ids('recently deleted')).not.toContain('data-folder')
    expect(ids('callbook cache')).not.toContain('confirmations')
  })

  it('positive control — words that did not move still land where they were', () => {
    expect(ids('logbook globe')[0]).toBe('map-globe')
    expect(ids('text size')[0]).toBe('workspace')
    expect(ids('nas')[0]).toBe('data-folder')
    expect(ids('tqsl')[0]).toBe('confirmations')
    expect(ids('qrz')).toContain('confirmations')
  })
})

describe('a pointer written against the old place lands on the control', () => {
  it.each([
    ['Settings ▸ Appearance ▸ Map & globe ▸ Logbook columns', 'logbook-display'],
    ['Settings ▸ Logging & Connectors ▸ Country file (DXCC)', 'country-file'],
    ['Settings ▸ Logging & Connectors ▸ Worked-before (B4) & dupes', 'connections-b4'],
  ])('%s', (raw, section) => {
    expect(resolveTarget(raw)).toEqual({ tab: 'logbook', section })
  })

  it.each([
    'Settings ▸ Logging & Connectors ▸ Confirmations ▸ Callbook cache',
    'Settings ▸ Logbook & QSL ▸ HamQTH',
    'Settings ▸ Logbook ▸ Callbook lookups',
  ])('%s: the lookups are with the uploads now', (raw) => {
    expect(resolveTarget(raw)).toMatchObject({ tab: 'uploads', section: 'callbook' })
  })

  it('a bare "Logbook" is the new tab', () => {
    expect(resolveTarget('Settings ▸ Logbook')).toEqual({ tab: 'logbook' })
  })

  it('positive control — the QRZ Logbook key lands with the uploads', () => {
    expect(resolveTarget('Settings ▸ Logging & Connectors ▸ Confirmations')).toEqual({
      tab: 'uploads',
      section: 'confirmations',
    })
  })
})
