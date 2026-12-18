import { expect, it } from 'vitest'
import {
  NEWER_SETTINGS,
  SETTINGS_KEYS,
  SETTINGS_SHAPES,
  WRITABLE_CONTROL_SETTINGS_KEYS,
  WRITABLE_LOGGING_SETTINGS_KEYS
} from './configuration-schema'

// "Erase decodes after band change" decides whether the FT decode panes keep or empty their rows
// on a band change. A Remote screen draws those panes too, so it must follow the station's switch
// as it follows the sibling WSJT-X option "Clear DX call and grid after logging": both are read off
// the station's settings document, neither is changed from a browser.
it('projects the band-change erase switch beside its sibling, read-only', () => {
  const keys = SETTINGS_KEYS as readonly string[]
  // Positive control: the sibling the list is known to carry.
  expect(keys).toContain('clearDxAfterLog')
  expect(keys).toContain('eraseDecodesAfterBandChange')
  expect(SETTINGS_SHAPES.eraseDecodesAfterBandChange).toBe('boolean')
  const writable: readonly string[] = [...WRITABLE_CONTROL_SETTINGS_KEYS, ...WRITABLE_LOGGING_SETTINGS_KEYS]
  expect(writable).not.toContain('eraseDecodesAfterBandChange')
})

it('reads a station older than the switch as the one that erased the panes on every band change', () => {
  // Before the switch the panes emptied on every band change: the switch on.
  expect(NEWER_SETTINGS.eraseDecodesAfterBandChange).toBe(true)
})
