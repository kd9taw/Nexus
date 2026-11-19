// @vitest-environment jsdom
//
// Settings ▸ Appearance ▸ Decode highlighting: the preset chips, one row per meaning in priority
// order, and what each control stores (features/signalHighlights.ts).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { EN } from '../i18n/en'
import { rowsOf } from '../features/signalHighlights'
import { DEFAULT_PRESET, SIGNAL_PRESETS } from '../tokens/signals'
import { SettingsHighlights } from './SettingsHighlights'

const stored = () => JSON.parse(localStorage.getItem('nexus-signal-highlights') ?? 'null')
const rowNames = () => within(screen.getByRole('list', { name: EN['signals.list.label'] })).getAllByRole('listitem').map((li) => li.querySelector('.signal-name')!.textContent)

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('the decode highlighting list', () => {
  it('starts on the Nexus standard, in its priority order, storing nothing', () => {
    render(<SettingsHighlights />)
    const chips = within(screen.getByRole('group', { name: EN['signals.list.presets'] })).getAllByRole('button')
    expect(chips).toHaveLength(SIGNAL_PRESETS.length)
    expect(chips[0].getAttribute('aria-pressed')).toBe('true')
    expect(rowNames()[0]).toBe(EN['signals.meaning.myCall'])
    expect(rowNames()).toHaveLength(DEFAULT_PRESET.order.length)
    expect(stored()).toBeNull()
  })

  it('a preset brings its own order and switches; the standard again stores nothing', () => {
    render(<SettingsHighlights />)
    fireEvent.click(screen.getByRole('button', { name: EN['signals.preset.wsjtx2'] }))
    expect(stored()).toEqual({ preset: 'wsjtx-2' })
    expect(rowNames()[0]).toBe(EN['signals.meaning.lotw'])
    fireEvent.click(screen.getByRole('button', { name: EN['signals.preset.nexus'] }))
    expect(stored()).toBeNull()
  })

  it('switches a meaning, moves it and colours it, and stores exactly that', () => {
    render(<SettingsHighlights />)
    const cq = EN['signals.meaning.cq']
    fireEvent.click(screen.getByRole('checkbox', { name: EN['signals.list.enable'].replace('{{meaning}}', cq) }))
    expect(stored().enabled).not.toContain('cq')
    const before = rowNames().indexOf(cq)
    fireEvent.click(screen.getByRole('button', { name: EN['signals.list.up'].replace('{{meaning}}', cq) }))
    expect(rowNames().indexOf(cq)).toBe(before - 1)
    fireEvent.change(screen.getByLabelText(EN['signals.list.colour'].replace('{{meaning}}', cq)), { target: { value: '#00aa00' } })
    expect(stored().colours).toEqual({ cq: '#00aa00' })
  })

  it('renders from a corrupt stored list: a non-array order, a string enabled and an array of colours fall back to the preset', () => {
    for (const bad of [
      { preset: 'wsjtx', order: 'cq,my-call', enabled: 'cq', colours: ['#ff0000'] },
      { preset: 42, order: { 0: 'cq' }, enabled: null, colours: 'red' },
      ['not', 'an', 'object'],
      'just a string',
    ]) {
      localStorage.setItem('nexus-signal-highlights', JSON.stringify(bad))
      render(<SettingsHighlights />)
      const preset = typeof (bad as { preset?: unknown }).preset === 'string' ? SIGNAL_PRESETS.find((p) => p.id === 'wsjtx')! : DEFAULT_PRESET
      expect(rowNames(), JSON.stringify(bad)).toHaveLength(preset.order.length)
      // Every row's switch is the preset's own, and no colour is anyone's but the preset's.
      const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
      expect(boxes.filter((b) => b.checked)).toHaveLength(preset.enabled.length)
      cleanup()
    }
  })

  it('reads a stored list defensively: an unknown meaning is dropped, a missing one joins at its place', () => {
    const rows = rowsOf({ preset: 'nexus', order: ['cq', 'no-such' as never, 'my-call'], colours: { cq: 'red' } })
    const ids = rows.map((r) => r.id)
    expect(ids[0]).toBe('cq')
    expect(ids).toHaveLength(DEFAULT_PRESET.order.length)
    expect(ids.indexOf('cq')).toBeLessThan(ids.indexOf('my-call'))
    // Each missing meaning joins right after the one it follows in the preset.
    expect(ids.indexOf('watch')).toBe(ids.indexOf('my-call') + 1)
    expect(ids.indexOf('my-tx')).toBe(ids.indexOf('cq') + 1)
    // A colour that is not a plain hex is ignored.
    expect(rows[0]).toMatchObject({ colour: '#66ff66', own: false })
    expect(rowsOf({ preset: 'no-such' as never }).map((r) => r.id)).toEqual([...DEFAULT_PRESET.order])
  })
})
