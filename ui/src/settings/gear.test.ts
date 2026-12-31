// THE GEAR'S LANDINGS (settings/gear.ts): the button in the shell's second row opens Settings at the
// screen's own settings. Every screen has an answer (a section, or Settings plainly), every answer is
// a live section id (the deep-link rule signposts.test.ts holds every literal to), and on FT the
// answer follows the mode tier, so an operator on Q65 lands on Q65's settings.
import { describe, expect, it } from 'vitest'
import { sectionFeatures } from '../features/registry'
import type { View } from '../features/registry'
import type { Tier } from '../types'
import { SETTINGS_SECTIONS, resolveTarget } from './registry'
import { gearLabel, settingsHomeFor } from './gear'

const VIEWS = sectionFeatures().map((f) => f.id as View)
const TIERS: Tier[] = ['TempoFast', 'TempoDeep', 'FT8', 'FT4', 'FT2', 'FST4', 'FST4W', 'Q65', 'MSK144', 'JT65', 'WSPR', 'JS8']
const isSection = (id: string) => SETTINGS_SECTIONS.some((s) => s.id === id)

describe('settingsHomeFor', () => {
  it('answers every screen, on every tier, with a live section id or null', () => {
    expect(VIEWS.length).toBeGreaterThan(15)
    for (const view of VIEWS)
      for (const tier of TIERS) {
        const home = settingsHomeFor(view, tier)
        if (home !== null) expect(isSection(home), `${view} on ${tier}: ${home}`).toBe(true)
      }
  })

  it('lands each mode screen on its own tab', () => {
    const tabOf = (view: View, tier: Tier = 'FT8') => resolveTarget(settingsHomeFor(view, tier) ?? '')?.tab
    expect(tabOf('operate')).toBe('ft')
    expect(tabOf('chat')).toBe('ft')
    expect(settingsHomeFor('chat', 'TempoFast')).toBe('quick-reply-macros')
    expect(tabOf('phone')).toBe('phone')
    expect(tabOf('cw')).toBe('cw')
    for (const v of ['rtty', 'psk', 'jtty'] as View[]) expect(tabOf(v), v).toBe('keyboard')
    expect(tabOf('js8')).toBe('js8')
    expect(tabOf('sstv')).toBe('sstv')
    expect(tabOf('aprs')).toBe('aprs')
  })

  it('follows the FT tier: the weak-signal modes land on their own section', () => {
    for (const tier of ['FT8', 'FT4', 'FT2', 'TempoFast', 'TempoDeep'] as Tier[])
      expect(settingsHomeFor('operate', tier), tier).toBe('digital-ft8-ft4')
    expect(settingsHomeFor('operate', 'WSPR')).toBe('beacons-wspr-fst4w')
    expect(settingsHomeFor('operate', 'FST4W')).toBe('beacons-wspr-fst4w')
    expect(settingsHomeFor('operate', 'JT65')).toBe('jt65')
    expect(settingsHomeFor('operate', 'MSK144')).toBe('msk144')
    expect(settingsHomeFor('operate', 'FST4')).toBe('fst4')
    expect(settingsHomeFor('operate', 'Q65')).toBe('q65')
    expect(settingsHomeFor('operate', 'JS8')).toBe('js8')
  })

  it('lands the other screens where their own Settings links go, or on Settings plainly', () => {
    expect(settingsHomeFor('sats', 'FT8')).toBe('satellite-doppler')
    expect(settingsHomeFor('logbook', 'FT8')).toBe('logbook-display')
    expect(settingsHomeFor('spots', 'FT8')).toBe('alerts')
    expect(settingsHomeFor('needed', 'FT8')).toBe('pounce')
    expect(settingsHomeFor('fieldDay', 'FT8')).toBe('contest-pick')
    expect(settingsHomeFor('awards', 'FT8')).toBe('confirmations')
    expect(settingsHomeFor('program', 'FT8')).toBe('confirmations')
    for (const v of ['dxped', 'stats', 'pota', 'memories'] as View[]) expect(settingsHomeFor(v, 'FT8'), v).toBeNull()
  })

  it('names where it goes: the tab, or Settings', () => {
    expect(gearLabel('digital-ft8-ft4')).toBe('FT8 and FT4 settings')
    expect(gearLabel('q65')).toBe('Weak signal settings')
    expect(gearLabel('logbook-display')).toBe('Logbook settings')
    expect(gearLabel(null)).toBe('Settings')
  })
})
