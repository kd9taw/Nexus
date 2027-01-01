// @vitest-environment jsdom
//
// RADEV2 and FreeDV's own program beside Nexus share one panel: "Add a panel" finds it by either name.
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { WIDGETS } from '../widgets/registry'
import type { BoardEditApi, PaletteEntry } from './boardEditMode'
import { BoardPalette } from './BoardPalette'

afterEach(cleanup)

const entries = WIDGETS.filter((w) => ['spots', 'freedv', 'needed'].includes(w.id)).map(
  (w): PaletteEntry => ({ id: w.id, name: w.title, describe: w.describe, group: w.group, groupLabel: w.group, role: w.role, minWidthEm: w.minWidthEm, on: false }) as PaletteEntry,
)
const palette = { entries, close: () => {}, add: () => {}, find: () => {} } as unknown as BoardEditApi['palette']

it.each(['radev2', 'RADEV2', 'freedv', 'FreeDV'])('finds the panel by "%s"', (q) => {
  render(<BoardPalette palette={palette} />)
  expect(screen.getAllByRole('option')).toHaveLength(3)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: q } })
  expect(screen.getAllByRole('option').map((o) => o.dataset.widget)).toEqual(['freedv'])
})
