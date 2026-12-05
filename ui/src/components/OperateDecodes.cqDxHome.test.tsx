// @vitest-environment jsdom
//
// #618 — BAND ACTIVITY'S ROW MENU HIDES (OR KEEPS ONLY) THE STATIONS CALLING CQ DX FROM MY OWN
// COUNTRY. "My country" is the cty.dat entity my callsign resolves to, compared with each decode's
// own resolved entity, so it is any operator's country, not one. What this holds:
//   · Hide takes away exactly the CQ DX rows from my entity: a plain CQ from my country and a CQ DX
//     from another country stay;
//   · Show only keeps exactly those rows, and a message addressed to me still shows;
//   · the choice is persisted, the status row says it is on, and its Clear shows everything again;
//   · with no entity for my call, the menu offers the choice disabled and says why;
//   · a pane that does not apply it (Rx Frequency) neither offers it nor applies a stored choice;
//   · display only: a double-click on a row still on screen works that row's station;
//   · the same choice by my CONTINENT (a European hides CQ DX from all of Europe): the continent is
//     cty.dat's, looked up for my entity and for each decode's entity in the same table, so a WAE
//     area's caller (IT9, "Sicily") counts as on my continent; it shares the one stored value with the
//     country choice, and a value #618 stored still means my country.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { OperateDecodes } from './OperateDecodes'
import { CQ_DX_HOME_KEY } from '../features/cqDxHome'
import type { DecodeRow } from '../types'

vi.mock('../api', () => ({
  getDeclination: vi.fn(() => Promise.resolve(0)),
  openQrzPage: vi.fn(),
  setBlockedCalls: vi.fn(),
  resolveEntity: vi.fn((call: string) =>
    Promise.resolve(call === 'KD9TAW' ? 'United States' : call === 'IT9ABC' ? 'Italy' : null),
  ),
  getDxccEntityContinents: vi.fn(() =>
    Promise.resolve([
      ['United States', 'NA'],
      ['Canada', 'NA'],
      ['Fed. Rep. of Germany', 'EU'],
      ['Italy', 'EU'],
      ['Sicily', 'EU'],
      ['Japan', 'AS'],
    ]),
  ),
}))

const decode = (from: string, freqHz: number, message: string, country: string, over: Partial<DecodeRow> = {}): DecodeRow => ({
  from,
  snr: -12,
  dtSec: 0.2,
  freqHz,
  message,
  isCq: message.startsWith('CQ '),
  directedToMe: false,
  worked: false,
  tier: 'FT8',
  rv: 0,
  country,
  ...over,
})

const DECODES: DecodeRow[] = [
  decode('W1AW', 1000, 'CQ DX W1AW FN31', 'United States'),
  decode('K2DEF', 1200, 'CQ K2DEF FN20', 'United States'),
  decode('DL1ABC', 1500, 'CQ DX DL1ABC JO62', 'Fed. Rep. of Germany'),
  decode('N3XYZ', 1800, 'KD9TAW N3XYZ -10', 'United States', { isCq: false, directedToMe: true }),
]

function mount(props: { myCall?: string; rx?: boolean; onCall?: (c: string) => void; decodes?: DecodeRow[]; selectedCall?: string } = {}) {
  return render(
    <OperateDecodes
      decodes={props.decodes ?? DECODES}
      selectedCall={props.selectedCall}
      slot={100}
      rxOffsetHz={1200}
      band="20m"
      tier="FT8"
      harqRescues={0}
      onCall={props.onCall ?? (() => {})}
      myCall={props.myCall}
      {...(props.rx ? { hideExcludedCountries: false } : {})}
    />,
  )
}

const row = (call: string): HTMLElement | null =>
  (screen.queryAllByText(new RegExp(`\\b${call}\\b`))[0]?.closest('.decode-row') as HTMLElement | null | undefined) ?? null

async function openMenu(call: string): Promise<HTMLElement> {
  fireEvent.contextMenu(row(call)!)
  return screen.findByRole('menu')
}

/** Open the row's menu, step into "CQ DX from …" and pick one of its choices. */
async function pick(call: string, sub: RegExp, choice: RegExp) {
  const menu = await openMenu(call)
  const trigger = await waitFor(() => within(menu).getByRole('menuitem', { name: sub }))
  fireEvent.keyDown(trigger, { key: 'ArrowRight' })
  const subMenu = await waitFor(() => {
    const menus = screen.getAllByRole('menu')
    expect(menus.length).toBeGreaterThan(1)
    return menus[menus.length - 1]
  })
  fireEvent.click(within(subMenu).getByRole('menuitemradio', { name: choice }))
}

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('#618 CQ DX from my own country, from Band Activity’s row menu', () => {
  it('Hide takes away only the CQ DX rows from my entity, persists, and the chip’s Clear brings them back', async () => {
    mount({ myCall: 'KD9TAW' })
    await pick('W1AW', /CQ DX from United States/, /^Hide them$/)
    await waitFor(() => expect(row('W1AW')).toBeNull())
    expect(row('K2DEF'), 'a plain CQ from my country').not.toBeNull()
    expect(row('DL1ABC'), 'a CQ DX from another country').not.toBeNull()
    expect(row('N3XYZ'), 'a message to me').not.toBeNull()
    expect(localStorage.getItem(CQ_DX_HOME_KEY)).toBe('hide')
    const chip = screen.getByTestId('od-cqdx-home')
    expect(chip.textContent).toContain('United States')
    fireEvent.click(within(chip).getByRole('button'))
    await waitFor(() => expect(row('W1AW')).not.toBeNull())
    expect(localStorage.getItem(CQ_DX_HOME_KEY)).toBe('show')
  })

  it('Show only keeps exactly those rows, and a message to me', async () => {
    mount({ myCall: 'KD9TAW' })
    await pick('W1AW', /CQ DX from United States/, /^Show only them$/)
    await waitFor(() => expect(row('K2DEF')).toBeNull())
    expect(row('DL1ABC')).toBeNull()
    expect(row('W1AW')).not.toBeNull()
    expect(row('N3XYZ'), 'a message to me always shows').not.toBeNull()
  })

  it('a stored choice applies on the next start', async () => {
    localStorage.setItem(CQ_DX_HOME_KEY, 'hide')
    mount({ myCall: 'KD9TAW' })
    await waitFor(() => expect(row('W1AW')).toBeNull())
    expect(row('DL1ABC')).not.toBeNull()
  })

  it('with no entity for my call the choice is offered disabled, says why, and hides nothing', async () => {
    localStorage.setItem(CQ_DX_HOME_KEY, 'hide')
    mount({ myCall: '' })
    expect(row('W1AW')).not.toBeNull()
    const menu = await openMenu('W1AW')
    const item = within(menu).getByRole('menuitem', { name: /CQ DX from your country/ })
    expect(item.getAttribute('aria-disabled')).toBe('true')
    expect(item.textContent).toMatch(/callsign/i)
  })

  it('a pane that does not apply it (Rx Frequency) neither offers it nor applies a stored choice', async () => {
    localStorage.setItem(CQ_DX_HOME_KEY, 'hide')
    mount({ myCall: 'KD9TAW', rx: true })
    const menu = await openMenu('W1AW')
    expect(within(menu).queryByText(/CQ DX from/)).toBeNull()
    expect(row('W1AW')).not.toBeNull()
  })

  it('display only: a double-click on a row still on screen works that row’s station', async () => {
    localStorage.setItem(CQ_DX_HOME_KEY, 'hide')
    const onCall = vi.fn()
    mount({ myCall: 'KD9TAW', onCall })
    await waitFor(() => expect(row('W1AW')).toBeNull())
    const r = row('DL1ABC')!
    fireEvent.click(r, { detail: 1 })
    fireEvent.doubleClick(r, { detail: 2 })
    expect(onCall).toHaveBeenCalledTimes(1)
    expect(onCall.mock.calls[0][0]).toBe('DL1ABC')
  })
})

const CONTINENT_DECODES: DecodeRow[] = [
  ...DECODES,
  decode('VE3ABC', 2000, 'CQ DX VE3ABC FN03', 'Canada'),
  decode('JA1XYZ', 2200, 'CQ DX JA1XYZ PM95', 'Japan'),
]

describe('#618 CQ DX from my own continent, beside my country', () => {
  it('the menu offers both, named: my country and my continent', async () => {
    mount({ myCall: 'KD9TAW' })
    const menu = await openMenu('W1AW')
    await waitFor(() => within(menu).getByRole('menuitem', { name: /CQ DX from North America/ }))
    within(menu).getByRole('menuitem', { name: /CQ DX from United States/ })
  })

  it('Hide by continent takes away the CQ DX rows from every entity on my continent, and only those', async () => {
    mount({ myCall: 'KD9TAW', decodes: CONTINENT_DECODES })
    await pick('W1AW', /CQ DX from North America/, /^Hide them$/)
    await waitFor(() => expect(row('VE3ABC')).toBeNull())
    expect(row('W1AW')).toBeNull()
    expect(row('K2DEF'), 'a plain CQ from my continent').not.toBeNull()
    expect(row('DL1ABC'), 'a CQ DX from another continent').not.toBeNull()
    expect(row('JA1XYZ'), 'a CQ DX from another continent').not.toBeNull()
    expect(row('N3XYZ'), 'a message to me').not.toBeNull()
    expect(localStorage.getItem(CQ_DX_HOME_KEY)).toBe('hide-continent')
    const chip = screen.getByTestId('od-cqdx-home')
    expect(chip.textContent).toContain('North America')
    fireEvent.click(within(chip).getByRole('button'))
    await waitFor(() => expect(row('VE3ABC')).not.toBeNull())
    expect(localStorage.getItem(CQ_DX_HOME_KEY)).toBe('show')
  })

  it('Show only by continent keeps exactly my continent’s CQ DX, and a message to me', async () => {
    mount({ myCall: 'KD9TAW', decodes: CONTINENT_DECODES })
    await pick('W1AW', /CQ DX from North America/, /^Show only them$/)
    await waitFor(() => expect(row('DL1ABC')).toBeNull())
    expect(row('JA1XYZ')).toBeNull()
    expect(row('K2DEF')).toBeNull()
    expect(row('W1AW')).not.toBeNull()
    expect(row('VE3ABC')).not.toBeNull()
    expect(row('N3XYZ'), 'a message to me always shows').not.toBeNull()
  })

  it('one choice at a time: picking the continent replaces the country choice, and only the one in force is ticked', async () => {
    mount({ myCall: 'KD9TAW', decodes: CONTINENT_DECODES })
    await pick('W1AW', /CQ DX from United States/, /^Hide them$/)
    await waitFor(() => expect(localStorage.getItem(CQ_DX_HOME_KEY)).toBe('hide'))
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryAllByRole('menu')).toHaveLength(0))
    await pick('DL1ABC', /CQ DX from North America/, /^Hide them$/)
    await waitFor(() => expect(localStorage.getItem(CQ_DX_HOME_KEY)).toBe('hide-continent'))
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryAllByRole('menu')).toHaveLength(0))
    // The country submenu no longer claims a choice: neither "Hide them" nor "Show them" is ticked.
    const menu = await openMenu('DL1ABC')
    const trigger = await waitFor(() => within(menu).getByRole('menuitem', { name: /CQ DX from United States/ }))
    fireEvent.keyDown(trigger, { key: 'ArrowRight' })
    const sub = await waitFor(() => {
      const menus = screen.getAllByRole('menu')
      expect(menus.length).toBeGreaterThan(1)
      return menus[menus.length - 1]
    })
    for (const r of within(sub).getAllByRole('menuitemradio')) expect(r.getAttribute('aria-checked')).toBe('false')
  })

  it('a stored continent choice applies on the next start; an unknown stored value shows everything', async () => {
    localStorage.setItem(CQ_DX_HOME_KEY, 'only-continent')
    mount({ myCall: 'KD9TAW', decodes: CONTINENT_DECODES })
    await waitFor(() => expect(row('DL1ABC')).toBeNull())
    expect(row('VE3ABC')).not.toBeNull()
    cleanup()
    localStorage.setItem(CQ_DX_HOME_KEY, 'hide-planet')
    mount({ myCall: 'KD9TAW', decodes: CONTINENT_DECODES })
    expect(row('W1AW')).not.toBeNull()
    expect(row('VE3ABC')).not.toBeNull()
  })

  it('an IT9 operator hiding CQ DX from Europe hides a Sicily row too (a WAE area is on its continent)', async () => {
    localStorage.setItem(CQ_DX_HOME_KEY, 'hide-continent')
    mount({
      myCall: 'IT9ABC',
      decodes: [
        decode('IT9XYZ', 1000, 'CQ DX IT9XYZ JM78', 'Sicily'),
        decode('I1ABC', 1200, 'CQ DX I1ABC JN35', 'Italy'),
        decode('W1AW', 1500, 'CQ DX W1AW FN31', 'United States'),
      ],
    })
    await waitFor(() => expect(row('IT9XYZ')).toBeNull())
    expect(row('I1ABC')).toBeNull()
    expect(row('W1AW')).not.toBeNull()
  })

  it('the station selected in the Tx panel always shows, by continent too', async () => {
    localStorage.setItem(CQ_DX_HOME_KEY, 'hide-continent')
    mount({ myCall: 'KD9TAW', decodes: CONTINENT_DECODES, selectedCall: 'VE3ABC' })
    await waitFor(() => expect(row('W1AW')).toBeNull())
    expect(row('VE3ABC')).not.toBeNull()
  })
})
