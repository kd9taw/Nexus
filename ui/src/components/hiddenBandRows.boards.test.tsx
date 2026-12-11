// @vitest-environment jsdom
//
// A BAND HIDDEN IN MY BANDS TAKES ITS ROWS OFF THE NEEDED, SPOTS AND POTA/SOTA BOARDS, AND EACH BOARD SAYS SO.
// The rule is features/myBands `hiddenBandRows`; the note that counts the rows and brings them back is
// components/HiddenBandsNote. Proved on each board, as the view and as a pane:
//   · a hidden band's rows leave; the radio's band, a band picked on the board and an unknown band never do;
//   · the note counts the rows every OTHER filter lets through, and is not there at zero;
//   · a click shows them and a click puts them back; it lasts the session and never edits the hidden list;
//   · the head's count is the rows drawn, and a board with every row hidden says why it is empty.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AppSnapshot, NeedAlert, OtaSpot, SpotRow } from '../types'
import { t } from '../i18n'
import { BAND_LABELS } from '../band'
import { getHiddenBands, setHiddenBandsMirror, setRigBand } from '../features/myBands'

const api = vi.hoisted(() => ({
  getOtaSpots: vi.fn(async (_program: string, _cached?: boolean): Promise<OtaSpot[]> => []),
  getActivation: vi.fn(async () => ({ program: null, reference: null, qsoCount: 0 })),
  parksCount: vi.fn(async () => 0),
  huntedParksCount: vi.fn(async () => 0),
  setSettings: vi.fn(async () => ({})),
}))
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  return { ...auto, ...api }
})

import { PotaSotaView } from './PotaSotaView'
import { SpotsPanel } from './SpotsPanel'
import { NeededPanel } from './NeededPanel'

/** A row to feed a board: its call, its band ('' = unknown), and whether the board's own filter (the one named in the
 *  kit) would drop it. */
interface Fed { call: string; band: string; dropped?: boolean }
const MHZ: Record<string, number> = { '160m': 1.85, '40m': 7.2, '20m': 14.25, '10m': 28.4, '70cm': 432.1, '': 13.5 }

const ota = ({ call, band, dropped }: Fed, i: number): OtaSpot => ({
  program: 'POTA', reference: `US-000${i}`, name: 'Test park', activator: call, freqKhz: MHZ[band] * 1000, mode: 'SSB',
  spotter: null, comment: null, grid: null, newPark: false, bandOpen: false, huntedToday: dropped === true,
})
const spot = ({ call, band, dropped }: Fed): SpotRow =>
  ({
    call, entity: 'United States', zone: 5, state: null, band, freqMhz: MHZ[band], mode: 'CW', submode: 'CW',
    spotter: 'W3LPL', corroborators: [], ageSecs: 60, comment: '', licensed: true, spotterLocal: true,
    ...(dropped ? { workedAgoSecs: 60, workedTodayUtc: true } : {}),
  }) as SpotRow
const alert = ({ call, band, dropped }: Fed): NeedAlert =>
  ({ call, entity: 'United States', band, zone: 5, tags: ['NewBand'], priority: 50, headline: 'x', mode: dropped ? 'Phone' : 'CW', freqMhz: null }) as NeedAlert

const snap = { hunt: null, radio: { dialMhz: 14.285 }, logTick: 1 } as unknown as AppSnapshot

interface Kit {
  name: string
  mount: (rows: Fed[]) => Promise<void>
  rowSel: string
  /** The board's filter chips shown (a pane opens them on its Filter button). */
  openFilters: () => void
  /** The count in the board's head, or null where it has none. */
  head: () => string | null
  /** Set the board's own filter that drops a `dropped` row (Hide worked is on as it ships). */
  dropFilter: () => void
}
const headCount = () => document.querySelector('.np-count')!.textContent
const openBar = () => {
  if (!document.querySelector('.np-filters')) fireEvent.click(document.querySelector('.np-filter-toggle')!)
}
const noop = () => {}
const neededKit = (name: string, pane?: { filterKey: string }): Kit => ({
  name,
  rowSel: '.np-grid [role="row"]:not(.np-header)',
  mount: async (rows) => {
    render(<NeededPanel alerts={rows.map(alert)} bandPlan={[]} selectedCall={null} onQsy={noop} onSelect={noop} pane={pane} />)
  },
  openFilters: openBar,
  head: headCount,
  dropFilter: () => {
    openBar()
    fireEvent.click(screen.getByRole('button', { name: 'Phone' }))
  },
})
const spotsKit = (name: string, pane?: { scope: string }): Kit => ({
  name,
  rowSel: '[role="row"].sp-row',
  mount: async (rows) => {
    render(<SpotsPanel spots={rows.map(spot)} bandPlan={[]} selectedCall={null} onSelect={noop} onWork={noop} pane={pane} />)
  },
  openFilters: openBar,
  head: headCount,
  dropFilter: noop,
})
const otaKit = (name: string, pane: boolean): Kit => ({
  name,
  rowSel: '.pota-spot',
  mount: async (rows) => {
    api.getOtaSpots.mockImplementation(async (program: string) => (program === 'POTA' ? rows.map(ota) : []))
    const { container } = render(<PotaSotaView snap={snap} pane={pane} />)
    await waitFor(() => expect(container.querySelector('.pota-spot, .hidden-bands-note')).not.toBeNull())
  },
  openFilters: () => {
    const toggle = screen.queryByTitle(t('ota.filter.toggle.title'))
    if (toggle?.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle)
  },
  head: () => null,
  dropFilter: noop,
})
const KITS: Kit[] = [
  neededKit('Needed'),
  neededKit('Needed, as a pane', { filterKey: 'nexus.cw.neededFilters' }),
  spotsKit('Spots'),
  spotsKit('Spots, as a pane', { scope: 'connect' }),
  otaKit('POTA/SOTA', false),
  otaKit('POTA/SOTA, as a pane', true),
]

const note = () => screen.queryByRole('button', { name: /on hidden bands/ })

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  setHiddenBandsMirror([])
  setRigBand('')
})
afterEach(cleanup)

for (const kit of KITS) {
  const calls = () =>
    [...document.querySelectorAll<HTMLElement>(kit.rowSel)].map((r) => /[A-Z]\d[A-Z]+/.exec(r.querySelector('.np-call, .sp-call, .pota-spot-call')!.textContent!)![0]).sort()
  const expectRows = (want: string[]) => {
    expect(calls()).toEqual([...want].sort())
    if (kit.head() != null) expect(kit.head(), 'the head counts what is drawn').toBe(String(want.length))
  }
  const ROWS: Fed[] = [
    { call: 'W1AA', band: '20m' },
    { call: 'W2BB', band: '40m' },
    { call: 'W3CC', band: '10m' },
    { call: 'W4DD', band: '10m' },
  ]

  describe(`My bands on the ${kit.name} board`, () => {
    it('positive control: nothing hidden, every row is drawn and there is no note', async () => {
      await kit.mount(ROWS)
      expectRows(['W1AA', 'W2BB', 'W3CC', 'W4DD'])
      expect(note()).toBeNull()
    })

    it('a hidden band’s rows leave, and the note counts them', async () => {
      setHiddenBandsMirror(['10m', '40m'])
      await kit.mount(ROWS)
      expectRows(['W1AA'])
      expect(note()!.textContent).toBe('3 on hidden bands')
    })

    it('follows a band hidden and shown while the board is up', async () => {
      await kit.mount(ROWS)
      act(() => setHiddenBandsMirror(['10m']))
      expectRows(['W1AA', 'W2BB'])
      expect(note()!.textContent).toBe('2 on hidden bands')
      act(() => setHiddenBandsMirror([]))
      expectRows(['W1AA', 'W2BB', 'W3CC', 'W4DD'])
      expect(note()).toBeNull()
    })

    it('no note when the hidden band holds nothing here', async () => {
      setHiddenBandsMirror(['160m', '6m'])
      await kit.mount(ROWS)
      expectRows(['W1AA', 'W2BB', 'W3CC', 'W4DD'])
      expect(note()).toBeNull()
    })

    it('the radio’s band keeps its rows, and gives them up when the radio leaves', async () => {
      setHiddenBandsMirror(['10m', '40m'])
      setRigBand('10m')
      await kit.mount(ROWS)
      expectRows(['W1AA', 'W3CC', 'W4DD'])
      expect(note()!.textContent).toBe('1 on hidden bands')
      act(() => setRigBand('20m'))
      expectRows(['W1AA'])
    })

    it('a row on an unknown band always shows', async () => {
      setHiddenBandsMirror([...BAND_LABELS])
      await kit.mount([...ROWS, { call: 'W5EE', band: '' }])
      expectRows(['W5EE'])
      expect(note()!.textContent).toBe('4 on hidden bands')
    })

    it('a band with no chip of its own hides too (70 cm)', async () => {
      setHiddenBandsMirror(['70cm'])
      await kit.mount([...ROWS, { call: 'W5EE', band: '70cm' }])
      expectRows(['W1AA', 'W2BB', 'W3CC', 'W4DD'])
      expect(note()!.textContent).toBe('1 on hidden bands')
    })

    it('a band picked on the board keeps its rows though it is hidden', async () => {
      await kit.mount(ROWS)
      kit.openFilters()
      fireEvent.click(document.querySelector<HTMLElement>('[data-band="10m"]')!)
      expectRows(['W3CC', 'W4DD'])
      act(() => setHiddenBandsMirror(['10m', '40m']))
      expectRows(['W3CC', 'W4DD'])
      expect(note(), '40m is off by the pick, not by My bands').toBeNull()
    })

    it('the note counts only what every other filter lets through', async () => {
      setHiddenBandsMirror(['10m'])
      await kit.mount([...ROWS, { call: 'W5EE', band: '10m', dropped: true }])
      kit.dropFilter()
      expect(note()!.textContent).toBe('2 on hidden bands')
      fireEvent.click(note()!)
      expectRows(['W1AA', 'W2BB', 'W3CC', 'W4DD'])
    })

    it('a click shows them, a click hides them again, and the hidden list is never edited', async () => {
      setHiddenBandsMirror(['10m'])
      await kit.mount(ROWS)
      expect(note()!.tagName).toBe('BUTTON')
      expect(note()!.getAttribute('type')).toBe('button')
      note()!.focus()
      expect(document.activeElement).toBe(note())
      expect(note()!.getAttribute('aria-pressed')).toBe('false')
      fireEvent.click(note()!)
      expectRows(['W1AA', 'W2BB', 'W3CC', 'W4DD'])
      expect(note()!.getAttribute('aria-pressed')).toBe('true')
      expect(note()!.textContent).toBe('2 on hidden bands')
      expect(getHiddenBands()).toEqual(['10m'])
      fireEvent.click(note()!)
      expectRows(['W1AA', 'W2BB'])
      expect(note()!.getAttribute('aria-pressed')).toBe('false')
      expect(getHiddenBands()).toEqual(['10m'])
      expect(api.setSettings).not.toHaveBeenCalled()
    })

    it('the choice outlives a screen switch, for the session only', async () => {
      setHiddenBandsMirror(['10m'])
      await kit.mount(ROWS)
      const stored = () => JSON.stringify({ ...localStorage })
      fireEvent.click(note()!)
      const before = stored()
      cleanup()
      await kit.mount(ROWS)
      expectRows(['W1AA', 'W2BB', 'W3CC', 'W4DD'])
      expect(stored()).toBe(before)
      expect(Object.keys({ ...localStorage }).filter((k) => /hiddenBandRows/.test(k)), 'nothing saved past the session').toEqual([])
      cleanup()
      sessionStorage.clear()
      await kit.mount(ROWS)
      expectRows(['W1AA', 'W2BB'])
    })

    it('every row hidden: the board says so, and the note brings them back', async () => {
      setHiddenBandsMirror([...BAND_LABELS])
      await kit.mount(ROWS)
      expectRows([])
      expect(screen.queryByText(t('myBands.rows.empty'))).not.toBeNull()
      expect(note()!.textContent).toBe('4 on hidden bands')
      fireEvent.click(note()!)
      expectRows(['W1AA', 'W2BB', 'W3CC', 'W4DD'])
    })
  })
}

describe('the count on a Hide worked chip is what one click brings back', () => {
  const worked: Fed[] = [
    { call: 'W1AA', band: '20m' },
    { call: 'W2BB', band: '20m', dropped: true },
    { call: 'W3CC', band: '10m', dropped: true },
  ]
  it('Spots: a worked station on a hidden band is not counted', async () => {
    setHiddenBandsMirror(['10m'])
    await KITS[2].mount(worked)
    expect(screen.queryByText(t('spots.filter.worked.hidden', { count: 1 }))).not.toBeNull()
  })
  it('POTA/SOTA: the same', async () => {
    setHiddenBandsMirror(['10m'])
    await KITS[4].mount(worked)
    expect(screen.queryByText(t('ota.filter.hideWorked.hidden', { count: 1 }))).not.toBeNull()
  })
})

describe('a Spots pane that follows the radio’s band', () => {
  it('keeps the followed band’s rows though it is hidden', () => {
    setHiddenBandsMirror(['10m'])
    render(
      <SpotsPanel
        spots={[spot({ call: 'W3CC', band: '10m' })]}
        bandPlan={[]} selectedCall={null} onSelect={noop} onWork={noop}
        pane={{ scope: 'cw', modes: ['CW'], band: '10m' }}
      />,
    )
    expect(within(document.body).queryByText('W3CC')).not.toBeNull()
    expect(note()).toBeNull()
  })
})
