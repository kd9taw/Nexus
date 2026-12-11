// @vitest-environment jsdom
// Where the flag stands: Recent contacts, the Logbook's Country cell, the lookup card and the station
// card. The art is a stand-in.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { CallHistory } from '../features/callHistory'
import type { AppSnapshot, LoggedQso } from '../types'
import { emptyAnswer } from '../features/logAnswers'

const art = vi.hoisted(() => ({ FLAG_ART: {} as Record<string, string> }))
const row = vi.hoisted(() => ({ id: '1', call: 'EA4RCK', entity: 'Spain', country: 'SPAIN', band: '20m', mode: 'SSB', whenUnix: 1 }))
const { resolveEntity, qrzLookup } = vi.hoisted(() => ({
  resolveEntity: vi.fn(async (): Promise<string | null> => null),
  qrzLookup: vi.fn(async (): Promise<unknown> => null),
}))
vi.mock('../api', async (real) => ({ ...(await real<object>()), resolveEntity, qrzLookup }))
vi.mock('../features/flagArt', () => art)
vi.mock('../features/logSource', async (real) => ({
  ...(await real<object>()),
  useLogAnswer: (q: { kind?: string } | null) => (q?.kind === 'callHistory' || q?.kind === 'entity' ? undefined : { rows: [row], total: 1 }),
}))

import { RecentQsos } from './RecentQsosPane'
import { LogCountryPicker } from './LogCountryPicker'
import { RecallPanel } from './RecallPanel'
import { OperateRecall } from './OperateRecall'
import { CallCardView, type CallCardData } from './CallCard'

const hist = emptyAnswer({ kind: 'callHistory', call: 'EA4RCK', band: '20m', mode: 'SSB', matchMode: false }) as CallHistory
const card = {
  call: 'EA4RCK', book: null, hist: null, needs: [], spot: null, aim: undefined, band: '20m', mode: 'SSB', nowMs: 0,
  stats: { dxcc: { label: 'Spain', code: 281, rows: [] } },
} as unknown as CallCardData

const places: [string, () => JSX.Element, string][] = [
  ['Recent contacts', () => <RecentQsos />, '.recent-qso-call'],
  ["the Logbook's Country cell", () => <LogCountryPicker q={row as unknown as LoggedQso} onPick={() => {}} />, '.log-country-pick'],
  ['the lookup card', () => <RecallPanel call="EA4RCK" entity="Spain" hist={hist} />, '.recall-name-row'],
  ['the lookup card on one line', () => <RecallPanel call="EA4RCK" entity="Spain" hist={hist} bounded line onRemove={() => {}} />, '.recall-name-row'],
  ['the station card', () => <CallCardView data={card} onClose={() => {}} />, '.callcard-title'],
]

beforeEach(() => {
  art.FLAG_ART = {}
})
afterEach(cleanup)

describe.each(places)('%s', (_name, view, at) => {
  it("shows the contact's flag", () => {
    art.FLAG_ART = { ES: 'es.svg' }
    const { container } = render(view())
    expect(container.querySelector(`${at} .flag-mark > img`)?.getAttribute('src')).toBe('es.svg')
  })

  it('shows none where the app has no picture of it', () => {
    const { container } = render(view())
    expect(container.querySelector(at)).not.toBeNull()
    expect(container.querySelector('.flag-mark')).toBeNull()
  })
})

// The COUNTRY text is whatever the callbook or another program wrote: no evidence of where the station was.
describe.each(places.slice(0, 2))('%s, for a contact with no entity', (_name, view, at) => {
  it.each([
    ['a call that resolves to nothing', { call: '1B1AB', entity: null, country: 'Spain' }],
    ['a maritime mobile', { call: 'EA4RCK/MM', entity: 'Spain', country: 'Spain' }],
    ['a rover', { call: 'EA4RCK/R', entity: 'Spain', country: 'Spain' }],
  ])('flies none: %s', (_what, over) => {
    art.FLAG_ART = { ES: 'es.svg' }
    const was = { ...row }
    Object.assign(row, over)
    try {
      const { container } = render(view())
      expect(container.querySelector(at)).not.toBeNull()
      expect(container.querySelector('.flag-mark')).toBeNull()
    } finally {
      Object.assign(row, was)
    }
  })

  it('flies the one its logged DXCC number names', () => {
    art.FLAG_ART = { ES: 'es.svg' }
    const was = { ...row }
    Object.assign(row, { call: 'EA4RCK/R', dxcc: 281 })
    try {
      expect(render(view()).container.querySelector('.flag-mark')).not.toBeNull()
    } finally {
      Object.assign(row, { ...was, dxcc: undefined })
    }
  })
})

describe('the lookup card', () => {
  it('names the country to a screen reader where the callbook says another', () => {
    art.FLAG_ART = { US: 'us.svg' }
    const { getByRole } = render(<RecallPanel call="KH6/VE3ABC" entity="Hawaii" country="Canada" hist={hist} />)
    expect(getByRole('img', { name: 'Hawaii' })).not.toBeNull()
  })
})

describe("FT's lookup card", () => {
  const card = (call: string) => (
    <OperateRecall call={call} snap={{ stations: [], radio: { band: '20m', dialMhz: 14.074 }, mygrid: 'EN52' } as unknown as AppSnapshot} mode="FT8" fdActive={false} />
  )
  const flag = (c: HTMLElement) => c.querySelector('.recall-name-row .flag-mark > img')?.getAttribute('src')

  it('never leaves one station the flag of the one before it', async () => {
    art.FLAG_ART = { ES: 'es.svg' }
    resolveEntity.mockResolvedValueOnce('Spain')
    const { container, rerender } = render(card('EA4RCK'))
    await vi.waitFor(() => expect(flag(container)).toBe('es.svg'))
    resolveEntity.mockRejectedValueOnce(new Error('no answer'))
    rerender(card('JA1NUT'))
    expect(flag(container)).toBeUndefined()
    await act(async () => {})
    expect(flag(container)).toBeUndefined()
  })

  it("never flies the callbook's country", async () => {
    art.FLAG_ART = { ES: 'es.svg' }
    resolveEntity.mockResolvedValueOnce(null)
    qrzLookup.mockResolvedValue({ call: '1B1AB', country: 'Spain' })
    const { container, findByText } = render(card('1B1AB'))
    await findByText(/Spain/)
    expect(flag(container)).toBeUndefined()
  })
})
