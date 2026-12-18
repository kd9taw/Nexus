// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { useState } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { JtdxDecoderFields, PRESET_KNOBS, autoThreads, ludicrousThreads } from './JtdxDecoderFields'
import type { Settings } from '../types'

/** The engine's automatic thread table (`adaptive::auto_threads`); its Rust test reads the same file. */
const AUTO_THREADS = (
  JSON.parse(
    readFileSync(resolve(process.cwd(), '../crates/tempo-app/tests/fixtures/auto_threads.json'), 'utf8'),
  ) as { coresToThreads: [number, number][] }
).coresToThreads

/** The fields over a live form, the way SettingsPanel holds it; `seen` gets every form. */
function Harness({ start, seen, cores }: { start: Partial<Settings>; seen: Settings[]; cores: number }) {
  const [form, setForm] = useState<Settings | null>(start as Settings)
  if (form) seen.push(form)
  return form ? (
    <JtdxDecoderFields form={form} setForm={setForm} markDirty={() => {}} locked={() => false} cores={cores} />
  ) : null
}

const last = (seen: Settings[]) => seen[seen.length - 1]

describe('Settings ▸ FT8 decoder', () => {
  it('defaults to the JTDX-style decoder on Easy', () => {
    render(<Harness start={{}} seen={[]} cores={8} />)
    expect(screen.getByRole('button', { name: 'JTDX-style (multithreaded)' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Easy' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('picks the standard decoder, and offers no preset once FT4 is standard too', () => {
    const seen: Settings[] = []
    render(<Harness start={{}} seen={seen} cores={8} />)
    const ft8 = screen.getByRole('group', { name: 'FT8 decoder' })
    fireEvent.click(within(ft8).getByRole('button', { name: 'Standard (WSJT-X)' }))
    expect(last(seen).ft8Decoder).toBe('standard')
    // FT4's decoder is still JTDX-style, and the preset is still its.
    expect(screen.getByRole('button', { name: 'Ludicrous' })).toBeTruthy()
    const ft4 = screen.getByRole('group', { name: 'FT4 decoder' })
    fireEvent.click(within(ft4).getByRole('button', { name: 'Standard (WSJT-X)' }))
    expect(last(seen).ft4Decoder).toBe('standard')
    expect(screen.queryByRole('button', { name: 'Ludicrous' })).toBeNull()
  })

  it('warns, plainly, how many cores Ludicrous may take against what this computer has', () => {
    const seen: Settings[] = []
    const { container } = render(<Harness start={{}} seen={seen} cores={4} />)
    expect(container.querySelector('[data-ludicrous-warning]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ludicrous' }))
    expect(last(seen).jtdxPreset).toBe('ludicrous')
    expect(container.querySelector('[data-ludicrous-warning]')?.textContent).toBe(
      'Ludicrous decodes on up to 3 cores; this computer has 4. On a Raspberry Pi or a small laptop, decodes may arrive too late to answer.',
    )
  })

  it('counts Ludicrous’s cores as the decoder takes them: one kept free up to 8 cores, two above, up to 12, never none', () => {
    // The engine's room budget with cores free automatic (`adaptive::budgets`).
    expect([1, 2, 4, 8, 9, 12, 13, 14, 32].map(ludicrousThreads)).toEqual([1, 1, 3, 7, 7, 10, 11, 12, 12])
    const { container } = render(<Harness start={{ jtdxPreset: 'ludicrous' }} seen={[]} cores={32} />)
    expect(container.querySelector('[data-ludicrous-warning]')?.textContent).toMatch(/^Ludicrous decodes on up to 12 cores; this computer has 32\./)
  })

  it('warns on Keen too, with the threads WSJT-X picks for this computer', () => {
    const { container } = render(<Harness start={{ jtdxPreset: 'keen' }} seen={[]} cores={4} />)
    expect(container.querySelector('[data-cpu-warning]')?.textContent).toBe(
      'Keen decodes on 2 cores (WSJT-X picks the count from this computer); this computer has 4. On a Raspberry Pi or a small laptop, decodes may arrive too late to answer.',
    )
  })

  it("counts Keen's cores by the engine's automatic table, the one the decode-load readout reports", () => {
    expect(AUTO_THREADS.length).toBeGreaterThan(0)
    for (const [cores, threads] of AUTO_THREADS) expect(autoThreads(cores), `${cores} cores`).toBe(threads)
  })

  it('shows the CPU warning on Keen and Ludicrous and none on Easy', () => {
    for (const [preset, warns] of [['easy', false], ['keen', true], ['ludicrous', true]] as const) {
      const { container, unmount } = render(<Harness start={{ jtdxPreset: preset }} seen={[]} cores={8} />)
      expect(container.querySelector('[data-cpu-warning]') !== null, preset).toBe(warns)
      unmount()
    }
  })

  it('turns a knob under a preset into Custom, starting from what that preset runs', () => {
    const seen: Settings[] = []
    render(<Harness start={{ jtdxPreset: 'keen' }} seen={seen} cores={8} />)
    const cycles = screen.getByRole('group', { name: 'Decoding cycles' })
    fireEvent.click(within(cycles).getByRole('button', { name: '2' }))
    expect(last(seen).jtdxPreset).toBe('custom')
    expect(last(seen).jtdxCustom).toEqual({ ...PRESET_KNOBS.keen, cycles: 2 })
  })
})

describe('Settings ▸ FT4 decoder', () => {
  it('defaults to the JTDX-style decoder, sharing FT8\'s preset', () => {
    render(<Harness start={{}} seen={[]} cores={8} />)
    const ft4 = screen.getByRole('group', { name: 'FT4 decoder' })
    expect(within(ft4).getByRole('button', { name: 'JTDX-style' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps the preset on offer for FT4 alone when FT8 runs the standard decoder', () => {
    const seen: Settings[] = []
    render(<Harness start={{ ft8Decoder: 'standard' }} seen={seen} cores={8} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ludicrous' }))
    expect(last(seen).jtdxPreset).toBe('ludicrous')
    expect(last(seen).ft8Decoder).toBe('standard')
    expect(last(seen).ft4Decoder ?? 'jtdx').toBe('jtdx')
  })
})
