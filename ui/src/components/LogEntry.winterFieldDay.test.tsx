// @vitest-environment jsdom
//
// ⭐ THE FIELD DAY LOG LINE, WINTER AND JUNE, as every screen with that line draws it: DX and MX (and
// the sponsor's YT) log in winter and DX in June, an unknown section is still refused, and a class of
// the other event warns and never blocks. And the Contest screen's line over SSTV: a digital contact.
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { LogEntry } from './LogEntry'
import { ContestLargeEntry } from './ContestLogger'
import type { AppSnapshot, FieldDayStatus } from '../types'

const { logged } = vi.hoisted(() => ({ logged: vi.fn(() => Promise.resolve({})) }))
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const mod: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) mod[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  return { ...mod, contestLogManual: logged }
})

const fieldDay = (event: string, own: string) =>
  ({
    event,
    running: false,
    state: '',
    qsoCount: 0,
    sections: 0,
    points: 0,
    log: [],
    receives: [
      { key: 'CLASS', kind: 'pattern', required: true },
      { key: 'SECTION', kind: 'enum', required: true, domain: 'fd_sections' },
    ],
    composing: [
      { key: 'CLASS', raw: own },
      { key: 'SECTION', raw: 'WI', domain: 'fd_sections' },
    ],
    composingText: `${own} WI`,
  }) as unknown as FieldDayStatus
const WINTER = fieldDay('wfd', '2O')
const JUNE = fieldDay('arrlfd', '3A')
const snap = (radio: object = {}) =>
  ({ radio: { band: '20m', dialMhz: 14.23, ...radio }, link: { tier: 'FT8' }, hunt: null }) as unknown as AppSnapshot

const strip = (fd: FieldDayStatus) =>
  render(<LogEntry snap={snap()} mode="PH" defaultRst="59" exchange="terrestrial" fieldDay={fd} fdMode="PH" />)
const call = () => document.querySelector('input.le-fd-input-call') as HTMLInputElement
const type = (who: string, cls: string, section: string) => {
  fireEvent.change(call(), { target: { value: who } })
  fireEvent.change(screen.getByLabelText(/^Class/), { target: { value: cls } })
  fireEvent.change(screen.getByLabelText(/^Section/), { target: { value: section } })
}
const press = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Log/ }))
  })
}
const hints = () => [...document.querySelectorAll('.le-fd-verdicts .le-fd-hint')].map((h) => h.textContent)

afterEach(() => {
  cleanup()
  logged.mockClear()
})
// The suggestion list a left box closes 150 ms later, from a timer the strip does not clear.
afterAll(() => new Promise((done) => setTimeout(done, 200)))

describe('a station outside the ARRL and RAC sections', () => {
  it.each([
    ['wfd', 'G4ABC', '1H', 'DX'],
    ['wfd', 'XE1ABC', '1H', 'MX'],
    ['wfd', 'VY1AA', '1O', 'YT'],
    ['arrlfd', 'G4ABC', '2A', 'DX'],
  ])('%s: %s %s %s is logged as sent', async (event, who, cls, section) => {
    strip(event === 'wfd' ? WINTER : JUNE)
    type(who, cls, section)
    expect(hints()).toEqual([])
    await press()
    expect(logged).toHaveBeenCalledTimes(1)
    expect((logged.mock.calls[0] as unknown[]).slice(0, 2)).toEqual([who, [['CLASS', cls], ['SECTION', section]]])
  })

  it.each([
    ['wfd', 'ZZ'],
    ['arrlfd', 'MX'],
    ['arrlfd', 'YT'],
  ])('%s: %s is still refused, and says so', async (event, section) => {
    strip(event === 'wfd' ? WINTER : JUNE)
    type('K1ABC', event === 'wfd' ? '1H' : '2A', section)
    expect(hints()[0]).toContain(`"${section}"`)
    await press()
    expect(logged).not.toHaveBeenCalled()
  })
})

describe('a class of the other event', () => {
  it.each([
    ['wfd', '3A', 'Winter Field Day has no class 3A (H, I, O, M). Check it; you can still log it.'],
    ['arrlfd', '2O', 'ARRL Field Day has no class 2O (A, B, C, D, E, F). Check it; you can still log it.'],
  ])('%s: %s warns, and logs', async (event, cls, words) => {
    strip(event === 'wfd' ? WINTER : JUNE)
    type('K1ABC', cls, 'CT')
    expect(hints()).toEqual([words])
    await press()
    expect(logged).toHaveBeenCalledTimes(1)
  })

  it('CONTROL: a class the event has says nothing', () => {
    strip(WINTER)
    type('K1ABC', '2M', 'CT')
    expect(hints()).toEqual([])
  })
})

describe('the Contest screen’s line over SSTV', () => {
  const large = (radio: object) =>
    render(
      <ContestLargeEntry
        {...({
          snap: snap(radio),
          fieldDay: WINTER,
          fdActive: true,
          fdRuleset: null,
          operator: '',
          onSaveOperator: vi.fn(),
          entryOnly: true,
        } as unknown as Parameters<typeof ContestLargeEntry>[0])}
      />,
    )
  const mode = () => (logged.mock.calls[0] as unknown[]).slice(2, 4)

  it('logs digital, named SSTV', async () => {
    large({ operatingMode: 'phone', sstv: true })
    type('K1ABC', '1H', 'CT')
    await press()
    expect(mode()).toEqual(['DIG', 'SSTV'])
  })

  it('CONTROL: on Phone it logs voice', async () => {
    large({ operatingMode: 'phone' })
    type('K1ABC', '1H', 'CT')
    await press()
    expect(mode()[0]).toBe('PH')
  })
})
