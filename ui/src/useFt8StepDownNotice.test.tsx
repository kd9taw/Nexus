// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useFt8StepDownNotice } from './useFt8StepDownNotice'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import type { Ft8StepDown } from './types'

let toasts: Toast[] = []
subscribeToasts((ts) => (toasts = ts))
afterEach(() => {
  for (const x of toasts) dismissToast(x.id)
})

const step = (
  seq: number,
  from: Ft8StepDown['from'],
  to: Ft8StepDown['to'],
  chosen: Ft8StepDown['chosen'] = 'ludicrous',
): Ft8StepDown => ({
  seq,
  chosen,
  from,
  to,
  decodeMs: 2900,
  budgetMs: 2100,
})

function mount(first?: Ft8StepDown) {
  const hook = renderHook((p: { sd?: Ft8StepDown }) => useFt8StepDownNotice({ ft8StepDown: p.sd }), {
    initialProps: { sd: first },
  })
  return (sd?: Ft8StepDown) => hook.rerender({ sd })
}

describe('the FT8 decoder step-down notice', () => {
  it('says each step once, and why', () => {
    const next = mount()
    next(step(1, 'ludicrous', 'keen'))
    expect(toasts.map((t) => t.message)).toEqual([
      'FT8 decoding took too long: 2900 ms, past the 2100 ms limit. The JTDX-style decoder now runs Keen instead of Ludicrous until decoding keeps up again.',
    ])
    next(step(1, 'ludicrous', 'keen'))
    expect(toasts).toHaveLength(1)
  })

  it('says a step from Custom as any other', () => {
    const next = mount()
    next(step(1, 'custom', 'easy', 'custom'))
    expect(toasts[0].message).toBe(
      'FT8 decoding took too long: 2900 ms, past the 2100 ms limit. The JTDX-style decoder now runs Easy instead of Custom until decoding keeps up again.',
    )
  })

  it('says the floor', () => {
    const next = mount()
    next(step(3, 'easy', null))
    expect(toasts[0].message).toBe(
      'FT8 decoding took 2900 ms on Easy, past the 2100 ms limit for an on-time reply. A late decode may change your message partway through your transmission, or its reply may go out one turn later. Easy is the lightest JTDX-style preset; the Standard decoder (Settings ▸ FT8 and FT4) is lighter still.',
    )
  })

  it('says a late pass that keeps the preset, and what a lighter one is for', () => {
    const next = mount()
    next(step(4, 'ludicrous', null))
    expect(toasts.map((t) => t.message)).toEqual([
      'FT8 decoding took 2900 ms on Ludicrous, past the 2100 ms limit for an on-time reply. A late decode may change your message partway through your transmission, or its reply may go out one turn later. Ludicrous keeps running; a lighter preset (Settings ▸ FT8 and FT4) decodes faster.',
    ])
  })

  it('treats a step made before the window opened as history', () => {
    const next = mount(step(2, 'keen', 'easy'))
    next(step(2, 'keen', 'easy'))
    expect(toasts).toHaveLength(0)
  })
})
