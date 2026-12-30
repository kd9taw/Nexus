// The mode a self-spot names while RADEV2 is Phone's mode: the public sees it, so it must be the mode on the air.
import { expect, it } from 'vitest'
import { spotMeMode } from './SpotsSpotMe'

it('RADEV2 in RADEV2 on Phone, and nowhere else', () => {
  expect(spotMeMode('phone', 'USB', null, undefined, true)).toBe('RADEV2')
  expect(spotMeMode('phone', 'USB', null, undefined, false)).toBe('SSB')
  expect(spotMeMode('phone', 'USB', null)).toBe('SSB')
  // It stays Phone's mode while another section is worked.
  expect(spotMeMode('cw', 'CW', null, undefined, true)).toBe('CW')
})
