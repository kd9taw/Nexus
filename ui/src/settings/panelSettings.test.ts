// THE PANEL-SIDE SETTINGS WRITER (settings/panelSettings): a panel writes the keys on its allow-list and no other.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
  getSettings: vi.fn(),
  setSettings: vi.fn(),
}))
vi.mock('../api', () => ({
  getSettings: api.getSettings,
  setSettings: api.setSettings,
  updateRadioProfile: vi.fn(),
}))

import { PANEL_SETTINGS_KEYS, panelSettingsOnly, patchPanelSettings } from './panelSettings'

beforeEach(() => {
  api.current = { satDopplerOff: true, licenseClass: 'general', txWatchdogMin: 6, pttMethod: 'cat', maxPowerW: 100, beacon: false, js8Autoreply: false, mycall: 'KD9TAW' }
  api.getSettings.mockReset().mockImplementation(async () => ({ ...api.current }))
  api.setSettings.mockReset().mockImplementation(async (s: Record<string, unknown>) => {
    api.current = s
    return {}
  })
})

/** Words a settings key of the transmit path carries. No key a panel may write has one. */
const TX_KEY_WORDS = /licen[cs]e|watchdog|ptt|power|beacon|autoreply|macro|tx|transmit|keyer|vox|esm|cq|privilege|amp/i

describe('a panel writes only the keys on its allow-list', () => {
  it('a listed key is saved over the settings the backend holds now, and nothing else changes', async () => {
    await patchPanelSettings(() => ({ satDopplerOff: false }))
    expect(api.setSettings).toHaveBeenCalledTimes(1)
    expect(api.current).toEqual({ satDopplerOff: false, licenseClass: 'general', txWatchdogMin: 6, pttMethod: 'cat', maxPowerW: 100, beacon: false, js8Autoreply: false, mycall: 'KD9TAW' })
  })

  it('FIRES: a key off the list that reaches the writer anyway is dropped and reported, and every transmit key keeps the backend’s value', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const wide = { satDopplerOff: false, licenseClass: 'extra', txWatchdogMin: 0, pttMethod: 'vox', maxPowerW: 1500, beacon: true, js8Autoreply: true } as never
    await patchPanelSettings(() => wide)
    expect(api.current).toEqual({ satDopplerOff: false, licenseClass: 'general', txWatchdogMin: 6, pttMethod: 'cat', maxPowerW: 100, beacon: false, js8Autoreply: false, mycall: 'KD9TAW' })
    expect(errors).toHaveBeenCalledTimes(1)
    expect(String(errors.mock.calls[0][0])).toMatch(/licenseClass, txWatchdogMin, pttMethod, maxPowerW, beacon, js8Autoreply/)
    errors.mockRestore()
  })

  it('by type: a key off the list does not compile', () => {
    // @ts-expect-error the licence class is not a panel's to write
    void (() => patchPanelSettings(() => ({ licenseClass: 'extra' })))
    // (A wider object that is not written out as a literal still type-checks, which is why the writer filters at run time: the case above.)
    expect(panelSettingsOnly({ satDopplerOff: true, mycall: 'X' })).toEqual({ kept: { satDopplerOff: true }, refused: ['mycall'] })
  })

  it('no key on the list is the transmit path’s, by name', () => {
    expect(PANEL_SETTINGS_KEYS.length).toBeGreaterThan(0)
    expect(PANEL_SETTINGS_KEYS.filter((k) => TX_KEY_WORDS.test(k))).toEqual([])
    // The reading fires on the keys it exists to keep out.
    for (const k of ['licenseClass', 'txWatchdogMin', 'pttMethod', 'maxPowerW', 'beacon', 'js8Autoreply', 'macros', 'ampModel']) expect(TX_KEY_WORDS.test(k), k).toBe(true)
  })
})
