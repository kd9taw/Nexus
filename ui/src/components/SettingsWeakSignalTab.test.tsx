// @vitest-environment jsdom
// Settings ▸ Weak signal: the switches for WSJT-X's "VHF and submode features" and "Decode after EME delay".
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { Settings } from '../types'
import defaults from '../settings/defaults.json'
import { SettingsWeakSignalTab } from './SettingsWeakSignalTab'

it.each([
  ['vhfFeatures', /^VHF and submode features/],
  ['emeDelay', /^Decode after EME delay/],
] as const)('%s is off at first, and a click asks for it on', (key, name) => {
  const updateBool = vi.fn()
  const draw = (on: boolean) => (
    <SettingsWeakSignalTab
      fold={() => ({})}
      cards={() => ({})}
      tab="weaksignal"
      form={{ ...(defaults as unknown as Settings), [key]: on }}
      updateNum={vi.fn()}
      updateBool={updateBool}
      locked={() => false}
      setAtStation={() => null}
    />
  )
  const { rerender } = render(draw(defaults[key]))
  const toggle = screen.getByRole('switch', { name })
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(toggle)
  expect(updateBool).toHaveBeenCalledWith(key, true)
  rerender(draw(true))
  expect(toggle.getAttribute('aria-checked')).toBe('true')
})
