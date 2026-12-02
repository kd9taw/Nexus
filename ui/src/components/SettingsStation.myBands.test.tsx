// @vitest-environment jsdom
//
// My bands from a computer DRIVING another station: shown, and set at the station only, as the
// "My station" profiles beside it are. The row saves on change through its own writer, outside the
// form's disabled groups, so it takes the read-only state itself.
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import type { Settings } from '../types'
import { t } from '../i18n'

const driving = vi.hoisted(() => ({ on: false }))
vi.mock('../features/durableStore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../features/durableStore')>()
  return { ...real, drivesAnotherStation: () => driving.on }
})

import { SettingsStation } from './SettingsStation'

afterEach(() => {
  cleanup()
  driving.on = false
})

const form = {
  mycall: 'KD9TAW', mygrid: 'EN52', opName: 'Op', licenseClass: 'general',
  units: 'auto', dialMhz: 14.074, band: '20m', sideband: 'USB',
} as unknown as Settings

const bands = () =>
  within(screen.getByRole('group', { name: t('settings.station.myBands.label') })).getAllByRole('button') as HTMLButtonElement[]

it('from a computer driving the station the row is read-only, and says it is set at the station', () => {
  driving.on = true
  render(<SettingsStation form={form} error={null} bandPlan={[]} onUpdate={vi.fn()} onSetFreq={vi.fn()} />)
  expect(bands().every((b) => b.disabled)).toBe(true)
  expect(screen.getByText(t('settings.stationProfiles.atStation'))).not.toBeNull()
})

it('CONTROL: at the station the row is editable', () => {
  render(<SettingsStation form={form} error={null} bandPlan={[]} onUpdate={vi.fn()} onSetFreq={vi.fn()} />)
  expect(bands().some((b) => !b.disabled)).toBe(true)
  expect(screen.queryByText(t('settings.stationProfiles.atStation'))).toBeNull()
})
