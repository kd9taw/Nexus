// @vitest-environment jsdom
//
// THE SECTION WIDGETS' CLICKS: the band map's tag works its spot through the Spots feed's own Work, once, with that
// spot; a Spots or Needed row's click selects its station for the window (the board's own `onSelect`, which the
// section board's detail column reads) and puts nothing on the widgets' window-wide bus.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import type { RadioStatus, SpotRow } from '../../../types'
import { BandMapColumn } from './BandMapWidget'
import { SpotsTable } from './SpotsTableWidget'
import { NeededTable } from './NeededTableWidget'
import { publishRadio } from '../../selfFed/radio'
import { publishFeedBoards } from '../../selfFed/feeds'
import { selectStation, useWidgetSelection } from '../selectionBus'
import { EN } from '../../../i18n/en'

vi.mock('../../../api', () => ({
  readRotator: vi.fn(async () => 135),
  pointRotator: vi.fn(async () => undefined),
  openQrzPage: vi.fn(async () => undefined),
  getSettings: vi.fn(async () => ({})),
  setPounceSpotterFilter: vi.fn(async () => undefined),
}))

afterEach(() => {
  cleanup()
  act(() => {
    publishRadio(undefined)
    publishFeedBoards({ spotsFeed: undefined, otaBoard: undefined, neededBoard: undefined } as never)
    selectStation(null)
  })
})

const SPOT = { call: 'K1CW', entity: 'United States', zone: 5, band: '20m', freqMhz: 14.025, mode: 'CW', spotter: 'W1AW', corroborators: [], ageSecs: 60, comment: '', licensed: true } as unknown as SpotRow
const OTHER = { ...SPOT, call: 'N2XX', freqMhz: 14.035 } as unknown as SpotRow

describe('the band map', () => {
  it('works a tag’s spot through the Spots feed’s Work, once, with that spot', () => {
    const onWork = vi.fn()
    act(() => {
      publishRadio({ band: '20m', dialMhz: 14.03, txAllowed: true, operatingMode: 'cw' } as unknown as RadioStatus)
      publishFeedBoards({ spotsFeed: { rows: [SPOT, OTHER], board: { bandPlan: [], selectedCall: null, onSelect: () => {}, onWork } }, otaBoard: undefined, neededBoard: undefined } as never)
    })
    const { container } = render(<BandMapColumn />)
    const tag = [...container.querySelectorAll<HTMLElement>('.bandmap-spot')].find((b) => b.textContent?.includes('K1CW'))!
    expect(tag).toBeTruthy()
    fireEvent.click(tag)
    expect(onWork).toHaveBeenCalledTimes(1)
    expect(onWork).toHaveBeenCalledWith(SPOT)
  })

  it('names a memory channel on the dial where that is what locks transmit', () => {
    act(() => {
      publishRadio({ band: '20m', dialMhz: 14.03, txAllowed: false, txLockedOnMemory: true, operatingMode: 'cw' } as unknown as RadioStatus)
      publishFeedBoards({ spotsFeed: { rows: [SPOT], board: { bandPlan: [], selectedCall: null, onSelect: () => {}, onWork: () => {} } }, otaBoard: undefined, neededBoard: undefined } as never)
    })
    const { container } = render(<BandMapColumn />)
    expect(container.querySelector('.bandmap-dial')?.getAttribute('title')).toBe(`You: 14.030 MHz\n${EN['txLock.onMemory']}`)
  })

  it('draws nothing while no radio is staged', () => {
    const { container } = render(<BandMapColumn />)
    expect(container.innerHTML).toBe('')
  })
})

describe('a section table’s row selects for the window, never on the bus', () => {
  function Bus({ seen }: { seen: { v: string | null } }) {
    seen.v = useWidgetSelection().station
    return null
  }

  it('Spots: a row click calls the board’s onSelect with its station', () => {
    const onSelect = vi.fn()
    const seen = { v: null as string | null }
    const { container } = render(
      <>
        <Bus seen={seen} />
        <SpotsTable spots={[SPOT]} bandPlan={[]} selectedCall={null} onSelect={onSelect} onWork={() => {}} />
      </>,
    )
    const row = container.querySelector<HTMLElement>('.sp-row')!
    fireEvent.click(row)
    expect(onSelect).toHaveBeenCalledWith('K1CW')
    expect(seen.v).toBeNull()
  })

  it('Needed: a row click calls the board’s onSelect with its station', () => {
    const onSelect = vi.fn()
    const seen = { v: null as string | null }
    const alert = { call: 'JA1ABC', entity: 'Japan', band: '20m', zone: 25, tags: ['NewEntity'], priority: 3, headline: 'New one', mode: 'FT8', freqMhz: 14.074, evidence: '' }
    const { container } = render(
      <>
        <Bus seen={seen} />
        <NeededTable alerts={[alert as never]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={onSelect} />
      </>,
    )
    fireEvent.click(container.querySelector<HTMLElement>('.np-row:not(.np-header)')!)
    expect(onSelect).toHaveBeenCalledWith('JA1ABC')
    expect(seen.v).toBeNull()
  })
})
