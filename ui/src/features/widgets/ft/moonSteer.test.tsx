// @vitest-environment jsdom
//
// THE RECEIVER FOLLOWING THE MOON, on the FT screen (moonSteer.ts):
//   · the big dial shows where the radio is, and every way to tune it from there works on the Sked frequency;
//   · another DX grid goes to the station while Full Doppler is picked, and at no other time.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'

vi.mock('../../../api', async (importOriginal) => (await import('../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import * as api from '../../../api'
import { CockpitDial } from '../../../components/CockpitHeader'
import { t } from '../../../i18n'
import type { RadioStatus } from '../../../types'
import { FULL_FT } from '../widgets.testkit'
import { useMoonDxGrid } from './moonSteer'

const pick = vi.mocked(api.setMoonDoppler)
const steer = (method: 'none' | 'constant' | 'full') => ({ moonSteer: { method, rxHz: 212, dialMhz: 144.12021, state: 'follows' } })

beforeEach(() => void pick.mockReset().mockResolvedValue(null as never))
afterEach(cleanup)

describe('the big dial', () => {
  const dial = (over: Partial<RadioStatus>) => {
    const onCommitDial = vi.fn()
    render(<CockpitDial radio={{ ...FULL_FT.radio, band: '2m', dialMhz: 144.12, catOk: true, ...over } as RadioStatus} onCommitDial={onCommitDial} digitTune wheelSensitivity={1} />)
    return onCommitDial
  }
  const open = () => {
    fireEvent.click(document.querySelector('.readout')!)
    return screen.getByRole('textbox') as HTMLInputElement
  }

  it('shows where the radio is, and the entry field opens on the Sked frequency and commits one', () => {
    const onCommit = dial(steer('constant'))
    expect(document.querySelector('.readout-val')!.textContent).toBe('144.12021')
    const field = open()
    expect(field.value).toBe('144.12000')
    // Opened and left alone: no QSY to the steered frequency or away from it.
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onCommit).not.toHaveBeenCalled()
    const again = open()
    fireEvent.change(again, { target: { value: '144.125' } })
    fireEvent.keyDown(again, { key: 'Enter' })
    expect(onCommit.mock.calls.map((c) => c[0])).toEqual([144.125])
  })

  it('is the dial itself with None', () => {
    dial(steer('none'))
    expect(document.querySelector('.readout-val')!.textContent).toBe('144.12000')
    expect(t('moon.sked')).toBe('Sked')
  })
})

describe('the DX grid while Full Doppler is picked', () => {
  const follow = (method: 'none' | 'constant' | 'full') =>
    renderHook(({ grid }: { grid: string }) => useMoonDxGrid(steer(method), grid), { initialProps: { grid: 'JN02' } })

  it('each whole one goes to the station once; a cleared or half typed one does not', () => {
    const { rerender } = follow('full')
    for (const grid of ['', 'I', 'IO9', 'io91', 'IO91', 'IO91w', 'IO91wm', 'nowhere']) rerender({ grid })
    expect(pick.mock.calls).toEqual([['full', 'JN02'], ['full', 'IO91'], ['full', 'IO91WM']])
  })

  it.each(['none', 'constant'] as const)('nothing goes with %s', (method) => {
    const { rerender } = follow(method)
    rerender({ grid: 'IO91' })
    expect(pick).not.toHaveBeenCalled()
  })
})
