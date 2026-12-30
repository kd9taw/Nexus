// @vitest-environment jsdom
// Settings ▸ Weak signal: the switch for WSJT-X's "VHF and submode features".
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { Settings } from '../types'
import defaults from '../settings/defaults.json'
import { SettingsWeakSignalTab } from './SettingsWeakSignalTab'

it('VHF and submode features is off at first, and a click asks for it on', () => {
  const updateBool = vi.fn()
  const draw = (vhfFeatures: boolean) => (
    <SettingsWeakSignalTab
      fold={() => ({})}
      cards={() => ({})}
      tab="weaksignal"
      form={{ ...(defaults as unknown as Settings), vhfFeatures }}
      updateNum={vi.fn()}
      updateBool={updateBool}
      locked={() => false}
      setAtStation={() => null}
    />
  )
  const { rerender } = render(draw(defaults.vhfFeatures))
  const toggle = screen.getByRole('switch', { name: /^VHF and submode features/ })
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(toggle)
  expect(updateBool).toHaveBeenCalledWith('vhfFeatures', true)
  rerender(draw(true))
  expect(toggle.getAttribute('aria-checked')).toBe('true')
})
