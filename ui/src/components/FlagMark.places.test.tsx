// @vitest-environment jsdom
// Where the flag stands: Recent contacts, the Logbook's Country cell, the lookup card and the station
// card. The art is a stand-in; the app ships none yet, so on screen each draws nothing.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { CallHistory } from '../features/callHistory'
import type { LoggedQso } from '../types'
import { emptyAnswer } from '../features/logAnswers'

const art = vi.hoisted(() => ({ FLAG_ART: {} as Record<string, string> }))
const row = vi.hoisted(() => ({ id: '1', call: 'EA4RCK', entity: 'Spain', country: 'SPAIN', band: '20m', mode: 'SSB', whenUnix: 1 }))
vi.mock('../features/flagArt', () => art)
vi.mock('../features/logSource', async (real) => ({
  ...(await real<object>()),
  useLogAnswer: () => ({ rows: [row], total: 1 }),
}))

import { RecentQsos } from './RecentQsosPane'
import { LogCountryPicker } from './LogCountryPicker'
import { RecallPanel } from './RecallPanel'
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
    expect(container.querySelector(`${at} img.flag-mark`)?.getAttribute('src')).toBe('es.svg')
  })

  it('shows none while the app ships no art', () => {
    const { container } = render(view())
    expect(container.querySelector(at)).not.toBeNull()
    expect(container.querySelector('.flag-mark')).toBeNull()
  })
})
