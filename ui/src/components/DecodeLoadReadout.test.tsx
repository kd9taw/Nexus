// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { DecodeLoadReadout, decodeLoadParts } from './DecodeLoadReadout'
import { JtdxDecoderFields } from './JtdxDecoderFields'
import type { DecodeHeadroom, DecodeLoad, Settings } from '../types'

const load = (over: Partial<DecodeLoad> = {}): DecodeLoad => ({
  tier: 'FT8',
  preset: 'keen',
  threads: 6,
  cores: 16,
  medianMs: 912,
  lastMs: 880,
  budgetMs: 2100,
  passes: 8,
  headroom: 'roomToSpare',
  lateCount: 0,
  droppedCount: 0,
  ...over,
})

const line = () => document.querySelector('[data-decode-load-line]')?.textContent

describe('Settings ▸ Digital ▸ Decoder: the decoding readout', () => {
  it('reads what ran, the cores, the typical time and the headroom, in that order', () => {
    render(<DecodeLoadReadout load={load()} />)
    expect(screen.getByText('Decoding')).toBeTruthy()
    expect(line()).toBe('Keen (manual) · 6 of 16 cores · 0.9 s · room to spare')
  })

  it('names a stepped-down preset and the standard decoder', () => {
    expect(decodeLoadParts(load({ preset: 'easy', steppedDown: true, threads: 1 })).parts.slice(0, 2)).toEqual([
      'Easy (stepped down)',
      '1 of 16 cores',
    ])
    expect(decodeLoadParts(load({ preset: undefined, threads: 1, cores: 1 })).parts.slice(0, 2)).toEqual([
      'Standard decoder',
      '1 of 1 core',
    ])
  })

  it('says each headroom in words', () => {
    const words: Record<DecodeHeadroom, string> = {
      roomToSpare: 'room to spare',
      comfortable: 'comfortable',
      tight: 'tight',
      runningLate: 'running late',
    }
    for (const [h, w] of Object.entries(words)) {
      expect(decodeLoadParts(load({ headroom: h as DecodeHeadroom })).headroom).toBe(w)
    }
  })

  it('colours only the headroom word, and only when running late or a period was just dropped', () => {
    const states: { over: Partial<DecodeLoad>; warn: boolean }[] = [
      { over: { headroom: 'roomToSpare' }, warn: false },
      { over: { headroom: 'comfortable' }, warn: false },
      { over: { headroom: 'tight' }, warn: false },
      { over: { headroom: 'runningLate' }, warn: true },
      { over: { headroom: 'roomToSpare', droppedCount: 1, droppedRecently: true }, warn: true },
      { over: { headroom: 'comfortable', droppedCount: 3, droppedRecently: false }, warn: false },
    ]
    for (const { over, warn } of states) {
      const { container, unmount } = render(<DecodeLoadReadout load={load(over)} />)
      const coloured = [...container.querySelectorAll('[class]')].filter((el) => /settings-(warn|error|ok)/.test(el.className))
      if (warn) {
        expect(coloured.map((el) => el.getAttribute('data-headroom'))).toEqual([over.headroom])
      } else {
        expect(coloured).toEqual([])
      }
      unmount()
    }
  })

  it('counts skipped periods once there are any', () => {
    render(<DecodeLoadReadout load={load({ droppedCount: 2, droppedRecently: true })} />)
    expect(line()).toBe('Keen (manual) · 6 of 16 cores · 0.9 s · room to spare · 2 periods skipped')
  })

  it('says the budget it is measured against', () => {
    render(<DecodeLoadReadout load={load()} />)
    expect(screen.getByText(/against the 2\.1 s a reply can wait/)).toBeTruthy()
  })

  it('shows FT4 and FT2 with the time alone: they have no budget yet', () => {
    const { container } = render(
      <DecodeLoadReadout load={load({ tier: 'FT4', preset: 'easy', threads: 1, medianMs: 310, budgetMs: undefined, headroom: undefined })} />,
    )
    expect(line()).toBe('Easy (manual) · 1 of 16 cores · 0.3 s')
    expect(container.querySelector('[data-headroom]')).toBeNull()
    expect(screen.queryByText(/a reply can wait/)).toBeNull()
  })

  it('still colours nothing but a skip count for FT4 with a recent dropped period', () => {
    const { container } = render(
      <DecodeLoadReadout load={load({ tier: 'FT4', budgetMs: undefined, headroom: undefined, droppedCount: 1, droppedRecently: true })} />,
    )
    expect(line()).toBe('Keen (manual) · 6 of 16 cores · 0.9 s · 1 period skipped')
    expect(container.querySelectorAll('.settings-warn').length).toBe(0)
  })

  it('sits in the decoder fields when there is a measurement, and is absent before one', () => {
    const props = { form: {} as Settings, setForm: () => {}, markDirty: () => {}, locked: () => false, cores: 16 }
    const { unmount } = render(<JtdxDecoderFields {...props} />)
    expect(document.querySelector('[data-field="decode-load"]')).toBeNull()
    unmount()
    render(<JtdxDecoderFields {...props} decodeLoad={load()} />)
    expect(line()).toBe('Keen (manual) · 6 of 16 cores · 0.9 s · room to spare')
  })

  it('shows for the standard decoder too, with the time alone: its full-pass job includes the rescue pass, so it has no budget', () => {
    const form = { ft8Decoder: 'standard', ft4Decoder: 'standard' } as Settings
    render(
      <JtdxDecoderFields
        form={form}
        setForm={() => {}}
        markDirty={() => {}}
        locked={() => false}
        cores={16}
        decodeLoad={load({ preset: undefined, threads: 1, budgetMs: undefined, headroom: undefined })}
      />,
    )
    expect(line()).toBe('Standard decoder · 1 of 16 cores · 0.9 s')
    expect(document.querySelector('[data-headroom]')).toBeNull()
    expect(screen.queryByText(/a reply can wait/)).toBeNull()
  })
})
