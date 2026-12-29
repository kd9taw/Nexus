// @vitest-environment jsdom
//
// THE VFO B PANEL (#649): with split on it is the transmit dial; with split off it is the radio's
// own VFO B. It says that the radio transmits on VFO A only when the radio itself has just said that split
// is off; otherwise nothing about where it transmits. No reading is a dash with the reason in words.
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
    digits: (q('.radio-vfo-read .readout-val') ?? q('.radio-vfo-read')!.firstChild!).textContent,
    off: q('.radio-vfo-read')!.hasAttribute('data-off'),
    title: q('.radio-vfo-read')!.getAttribute('title'),
    tags: [...container.querySelectorAll('.radio-vfo-tag')].map((e) => e.textContent),
    note: q('.radio-vfo-note')?.textContent ?? null,
    why: q('.radio-vfo-why')?.textContent ?? null,
    noteTitle: q('.radio-vfo-note')?.getAttribute('title') ?? null,
    text: container.textContent,
    strip: q('[data-testid="strip"]'),
  }
}
const SPLIT_OFF = 'Split off: TX on VFO A'
const NO_SPLIT = 'No split: the rig transmits on VFO A’s frequency.'

describe('the VFO B panel', () => {
  it('split on: the transmit dial, as it always was, whatever VFO B last read', () => {
    const p = panel({ splitTxMhz: 7.1, vfoB: { mhz: 7.0251, mode: 'CW', unreadable: false } })
    expect(p.digits).toBe('7.10000')
    expect(p.tags).toEqual(['LSB'])
    expect(p.note).toBe('TX when split')
    expect(p.title).toBe('split title')
    expect(p.why).toBeNull()
    expect(p.strip).not.toBeNull()
  })

  it('split off, and the radio has just said so: its VFO B and mode, and that it transmits on VFO A', () => {
    const p = panel({ vfoB: { mhz: 7.0251, mode: 'CW', unreadable: false, splitOff: true } })
    expect(p.digits).toBe('7.02510')
    expect(p.off).toBe(false)
    expect(p.tags).toEqual(['CW'])
    expect(p.note).toBe(SPLIT_OFF)
    expect(p.title).toBe(NO_SPLIT)
    expect(p.noteTitle).toBe(NO_SPLIT)
  })

  it('a VFO B whose mode the radio does not give shows none, never VFO A’s', () => {
    const p = panel({ vfoB: { mhz: 7.0251, unreadable: false } })
    expect(p.digits).toBe('7.02510')
    expect(p.tags).toEqual([])
  })

  // Split set at the radio itself is one Nexus may not see: nothing may say where the radio transmits.
  it.each([
    ['a VFO B read, split not known', { vfoB: { mhz: 7.0251, mode: 'CW', unreadable: false } }],
    ['VFO B unreadable', { vfoB: { unreadable: true } }],
    ['nothing read yet', {}],
    ['CAT not answering', { catOk: false, vfoB: { unreadable: true, splitOff: true } }],
    ['no CAT at all', { catOk: null, vfoB: { unreadable: true, splitOff: true } }],
    ['on VFO B', { activeVfo: 'B', vfoB: { unreadable: false, splitOff: true } }],
  ])('where the radio transmits is not stated: %s', (_, radio) => {
    const p = panel(radio as Partial<Radio>)
    expect(p.note).toBe('TX when split')
    expect(p.noteTitle).toBeNull()
    expect(p.text).not.toContain(SPLIT_OFF)
    expect(p.title ?? '').not.toContain('VFO A')
  })

  it.each([
    ['cannot be read', { vfoB: { unreadable: true } }, 'No VFO B reading here. If it worked before, reconnect CAT'],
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
})
