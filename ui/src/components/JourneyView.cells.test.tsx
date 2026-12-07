// @vitest-environment jsdom
//
// #623 — the Journey award boards name their squares. The Worked All States board (50 cells) and
// the CQ-zone board (40) drew unlabelled squares in code order, so an operator read the third
// square as Arizona when it is AR (Arkansas): the states run in postal-code order, AK, AL, AR, AZ.
// Every square of every board now shows its code; the small boards (continents, band × mode) keep
// the wider labelled cells they had. Whether the codes FIT is geometry, which jsdom cannot see:
// `scripts/browser-probe --desktop journeygrid` measures it in real Chrome.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, waitFor } from '@testing-library/react'
import type { JourneySummary } from '../types'

const STATES = ['AK', 'AL', 'AR', 'AZ', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'IA', 'ID', 'IL', 'IN', 'KS',
  'KY', 'LA', 'MA', 'MD', 'ME', 'MI', 'MN', 'MO', 'MS', 'MT', 'NC', 'ND', 'NE', 'NH', 'NJ', 'NM',
  'NV', 'NY', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VA', 'VT', 'WA', 'WI',
  'WV', 'WY']
const ZONES = Array.from({ length: 40 }, (_, i) => String(i + 1))
const CONTINENTS = ['AF', 'AN', 'AS', 'EU', 'NA', 'OC', 'SA']

const board = (id: string, title: string, labels: string[]) => ({
  id,
  title,
  meaning: '',
  // AZ worked and confirmed, AR still needed: the reporter's board.
  cells: labels.map((l) => ({ key: l, label: l, worked: l === 'AZ', confirmed: l === 'AZ' })),
  worked: labels.includes('AZ') ? 1 : 0,
  total: labels.length,
})

const summary = {
  level: 1,
  xp: 0,
  xpIntoLevel: 0,
  xpForLevel: 100,
  totalQsos: 0,
  nextMilestone: null,
  firsts: [],
  ladders: [],
  collections: [
    board('states', 'Worked All States', STATES),
    board('continents', 'Worked All Continents', CONTINENTS),
    board('zones', 'CQ Zones', ZONES),
  ],
  feats: [],
  bests: [],
  streak: { enabled: false, weeks: 0, bestWeeks: 0, activeThisWeek: false },
} as unknown as JourneySummary

vi.mock('../api', () => ({
  getJourney: vi.fn(async () => summary),
  getSettings: vi.fn(async () => ({ mycall: 'KD9TAW' })),
}))

import { JourneyView } from './JourneyView'

afterEach(cleanup)

async function cellsOf(title: string): Promise<HTMLElement[]> {
  render(<JourneyView />)
  let card: Element | null = null
  await waitFor(() => {
    card = [...document.querySelectorAll('.jy-collection')].find((c) => c.querySelector('strong')?.textContent === title) ?? null
    expect(card).not.toBeNull()
  })
  return [...card!.querySelectorAll<HTMLElement>('.jy-cell')]
}

describe('every square on a Journey award board shows its code (#623)', () => {
  it('Worked All States: 50 squares, each naming its state, AR third', async () => {
    const cells = await cellsOf('Worked All States')
    expect(cells.map((c) => c.textContent)).toEqual(STATES)
    expect(cells[2].textContent).toBe('AR')
    expect(cells[3].textContent).toBe('AZ')
  })

  it('CQ Zones: 40 squares, each naming its zone', async () => {
    const cells = await cellsOf('CQ Zones')
    expect(cells.map((c) => c.textContent)).toEqual(ZONES)
  })

  it('hover still names the square, and its state is unchanged', async () => {
    const cells = await cellsOf('Worked All States')
    expect(cells[2].title).toContain('AR')
    expect(cells[2].classList.contains('worked')).toBe(false)
    expect(cells[3].title).toContain('AZ')
    expect(cells[3].classList.contains('confirmed')).toBe(true)
  })

  it('control: a small board keeps its wide labelled cells', async () => {
    const cells = await cellsOf('Worked All Continents')
    expect(cells.map((c) => c.textContent)).toEqual(CONTINENTS)
    expect(cells[0].parentElement!.classList.contains('labelled')).toBe(true)
  })
})
