// @vitest-environment jsdom
//
// THE VFO B PANEL (#649): with split on it is the transmit dial; with split off it is the radio's
// own VFO B, and it says the radio transmits on VFO A. No reading is a dash with the reason in words.
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { VfoBPanel } from './VfoBPanel'
import type { AppSnapshot } from '../types'

afterEach(cleanup)

type Radio = AppSnapshot['radio']
function panel(radio: Partial<Radio>) {
  const { container } = render(
    <VfoBPanel radio={{ dialMhz: 7.03, catOk: true, splitTxMhz: null, ...radio } as Radio} splitMode="LSB" splitTitle="split title">
      <i data-testid="strip" />
    </VfoBPanel>,
  )
  const q = (s: string) => container.querySelector(s)
  return {
    digits: q('.radio-vfo-read')!.firstChild!.textContent,
    off: q('.radio-vfo-read')!.hasAttribute('data-off'),
    title: q('.radio-vfo-read')!.getAttribute('title'),
    tags: [...container.querySelectorAll('.radio-vfo-tag')].map((e) => e.textContent),
    note: q('.radio-vfo-note')?.textContent ?? null,
    why: q('.radio-vfo-why')?.textContent ?? null,
    strip: q('[data-testid="strip"]'),
  }
}
const SPLIT_OFF = 'Split off: TX on VFO A'

describe('the VFO B panel', () => {
  it('split on: the transmit dial, as it always was, whatever VFO B last read', () => {
    const p = panel({ splitTxMhz: 7.1, vfoB: { mhz: 7.0251, mode: 'CW', unreadable: false } })
    expect(p.digits).toBe('7.1000')
    expect(p.tags).toEqual(['LSB'])
    expect(p.note).toBe('TX when split')
    expect(p.title).toBe('split title')
    expect(p.why).toBeNull()
    expect(p.strip).not.toBeNull()
  })

  it('split off: the radio’s VFO B and its own mode, and that the radio transmits on VFO A', () => {
    const p = panel({ vfoB: { mhz: 7.0251, mode: 'CW', unreadable: false } })
    expect(p.digits).toBe('7.0251')
    expect(p.off).toBe(false)
    expect(p.tags).toEqual(['CW'])
    expect(p.note).toBe(SPLIT_OFF)
  })

  it('a VFO B whose mode the radio does not give shows none, never VFO A’s', () => {
    const p = panel({ vfoB: { mhz: 7.0251, unreadable: false } })
    expect(p.digits).toBe('7.0251')
    expect(p.tags).toEqual([])
  })

  it('a split set at the radio itself is never called VFO A transmit', () => {
    const p = panel({ vfoB: { mhz: 7.0251, unreadable: false, maybeSplit: true } })
    expect(p.digits).toBe('7.0251')
    expect(p.note).toBe('TX when split')
    expect(p.title).toBeNull()
  })

  it.each([
    ['cannot be read', { vfoB: { unreadable: true } }, 'Nexus can’t read VFO B on this radio or connection'],
    ['not read yet', {}, 'Not read yet'],
    ['no CAT', { catOk: null }, 'No CAT connection'],
    ['on VFO B', { activeVfo: 'B' }, 'The radio is on VFO B'],
  ])('no reading (%s): a dash and the reason in words', (_, radio, why) => {
    const p = panel(radio as Partial<Radio>)
    expect(p.digits).toBe('—')
    expect(p.off).toBe(true)
    expect(p.why).toBe(why)
    expect(p.title).toBe(why)
    expect(p.tags).toEqual([])
  })

  it('on VFO B, nothing says the radio transmits on A', () => {
    const p = panel({ activeVfo: 'B', vfoB: { mhz: 7.0251, unreadable: false } })
    expect(p.digits).toBe('—')
    expect(p.note).toBeNull()
    expect(p.title).not.toContain('VFO A')
  })
})
