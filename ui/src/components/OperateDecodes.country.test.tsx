// @vitest-environment jsdom
//
// Band Activity under the country exclusion. The four behaviours that make this a filter an
// experienced chaser can trust rather than a why-is-the-band-empty trap:
//   1. an excluded entity's CQ goes away,
//   2. the station we are IN A QSO WITH never does,
//   3. a genuinely needed one still surfaces (needed outranks excluded),
//   4. the hiding is VISIBLE and one click from off.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { OperateDecodes } from './OperateDecodes'
import { COUNTRY_EXCLUDE_KEY, COUNTRY_EXCLUDE_SPOTS_KEY } from '../features/countryExclude'
import type { DecodeRow } from '../types'

vi.mock('../api', () => ({ openQrzPage: vi.fn() }))

const decode = (over: Partial<DecodeRow> = {}): DecodeRow => ({
  from: 'W1AW',
  snr: -12,
  dtSec: 0.2,
  freqHz: 1200,
  message: 'CQ W1AW FN31',
  isCq: true,
  directedToMe: false,
  worked: false,
  tier: 'FT8',
  rv: 0,
  ...over,
})

/** A German CQ — the entity `cty.dat` calls "Fed. Rep. of Germany", not "Germany". */
const dl = (over: Partial<DecodeRow> = {}) =>
  decode({
    from: 'DL1ABC',
    message: 'CQ DL1ABC JO31',
    freqHz: 800,
    country: 'Fed. Rep. of Germany',
    ...over,
  })

const fr = (over: Partial<DecodeRow> = {}) =>
  decode({ from: 'F5XYZ', message: 'CQ F5XYZ JN18', freqHz: 1500, country: 'France', ...over })

function mount(props: Partial<React.ComponentProps<typeof OperateDecodes>> = {}) {
  return render(
    <OperateDecodes
      decodes={[dl(), fr()]}
      slot={100}
      rxOffsetHz={1200}
      band="20m"
      tier="FT8"
      harqRescues={0}
      onCall={() => {}}
      {...props}
    />,
  )
}

/** The decode rows actually on screen, by the callsign each one shows. */
const callsShown = () =>
  screen
    .queryAllByRole('option')
    .map((r) => r.textContent ?? '')
    .filter(Boolean)

const showsCall = (call: string) => callsShown().some((t) => t.includes(call))

/** Germany ticked, as the operator would leave it. */
const excludeGermany = () => localStorage.setItem(COUNTRY_EXCLUDE_KEY, '["dl"]')

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('an excluded country leaves Band Activity', () => {
  it('shows both CQs when nothing is excluded', () => {
    mount()
    expect(showsCall('DL1ABC')).toBe(true)
    expect(showsCall('F5XYZ')).toBe(true)
  })

  it('drops the excluded entity and keeps everyone else', () => {
    excludeGermany()
    mount()
    expect(showsCall('DL1ABC')).toBe(false)
    expect(showsCall('F5XYZ')).toBe(true)
  })

  it('matches the RESOLVED entity, never a prefix of the callsign', () => {
    // `DL` as a text prefix would also swallow this US call, and would MISS a German
    // operator signing DA/DB/DJ/DK. The row's `country` is what cty.dat resolved.
    excludeGermany()
    mount({ decodes: [decode({ from: 'DL7ZZ', country: 'United States', message: 'CQ DL7ZZ FN31' })] })
    expect(showsCall('DL7ZZ')).toBe(true)
  })

  it('keeps a decode whose callsign never resolved to an entity', () => {
    excludeGermany()
    mount({ decodes: [decode({ from: '1ABC', country: null, message: 'CQ 1ABC' })] })
    expect(showsCall('1ABC')).toBe(true)
  })
})

describe('the exclusion never reaches the QSO', () => {
  it('keeps the station we are working, mid-exchange', () => {
    excludeGermany()
    mount({
      decodes: [dl({ message: 'KD9TAW DL1ABC -12', isCq: false })],
      // The Tx panel's DX call — OperateCockpit passes `selectedCall={dxCall || null}`.
      selectedCall: 'DL1ABC',
    })
    expect(showsCall('DL1ABC')).toBe(true)
  })

  it('keeps a message addressed to us from an excluded country', () => {
    excludeGermany()
    mount({ decodes: [dl({ message: 'KD9TAW DL1ABC JO31', isCq: false, directedToMe: true })] })
    expect(showsCall('DL1ABC')).toBe(true)
  })

  it('keeps our OWN transmission', () => {
    excludeGermany()
    mount({
      decodes: [dl({ from: 'KD9TAW', message: 'DL1ABC KD9TAW EN61', mine: true, isCq: false })],
    })
    expect(showsCall('KD9TAW')).toBe(true)
  })
})

describe('needed outranks excluded', () => {
  it('still shows an all-time new entity from an excluded country', () => {
    excludeGermany()
    mount({ decodes: [dl({ newDxcc: true })] })
    expect(showsCall('DL1ABC')).toBe(true)
  })

  it('still shows a new band slot from an excluded country', () => {
    excludeGermany()
    mount({ decodes: [dl({ newBand: true })] })
    expect(showsCall('DL1ABC')).toBe(true)
  })

  it('does NOT keep a merely-new GRID — that would defeat the filter in a dense country', () => {
    // The operator's constraint was density: in a country you have worked for years, an
    // unworked GRID is routine, so exempting it would leave the pane exactly as full as
    // before. New ENTITY and new BAND SLOT are the claims worth interrupting an exclusion.
    excludeGermany()
    mount({ decodes: [dl({ newGrid: true })] })
    expect(showsCall('DL1ABC')).toBe(false)
  })
})

describe('the hiding is visible, and one click from off', () => {
  it('says nothing when nothing is hidden', () => {
    mount()
    expect(screen.queryByTestId('od-hidden')).toBeNull()
  })

  it('counts the COUNTRIES hidden, not the rows', () => {
    localStorage.setItem(COUNTRY_EXCLUDE_KEY, '["dl","f","ea"]')
    mount()
    expect(screen.getByTestId('od-hidden').textContent).toContain('3 countries hidden')
  })

  it('says "1 country hidden" for a single one', () => {
    excludeGermany()
    mount()
    expect(screen.getByTestId('od-hidden').textContent).toContain('1 country hidden')
  })

  it('clears every exclusion in one click, and the rows come straight back', () => {
    excludeGermany()
    mount()
    expect(showsCall('DL1ABC')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: /clear country filter/i }))
    expect(showsCall('DL1ABC')).toBe(true)
    expect(screen.queryByTestId('od-hidden')).toBeNull()
    expect(localStorage.getItem(COUNTRY_EXCLUDE_KEY)).toBe('[]')
  })

  it('keeps the per-pane heard count honest — it counts what is SHOWN', () => {
    excludeGermany()
    mount()
    expect(screen.getByText('1 heard')).toBeTruthy()
  })

})

describe('the Rx Frequency pane is deliberately NOT filtered', () => {
  // Band Activity answers "who is on the band that I want to work" — a chase list, and the
  // right place to thin out countries. The Rx Frequency pane answers "what is happening on
  // MY operating frequency", which is situational awareness: an excluded-country station
  // sitting on top of us is exactly the thing we must see to understand why we are being
  // covered up. Hiding it would make our own frequency read as clear when it is not.
  const rxPane = { compact: true as const, lockedFilter: 'rx' as const, title: 'Rx Frequency' }

  it('shows an excluded country that is on our RX frequency', () => {
    excludeGermany()
    mount({ ...rxPane, rxOffsetHz: 800, hideExcludedCountries: false })
    expect(showsCall('DL1ABC')).toBe(true)
  })

  it('shows no hidden-count chip, because it hides nothing', () => {
    excludeGermany()
    mount({ ...rxPane, rxOffsetHz: 800, hideExcludedCountries: false })
    expect(screen.queryByRole('button', { name: 'All' })).toBeNull()
    expect(screen.queryByTestId('od-hidden')).toBeNull()
  })
})

describe('the picker', () => {
  // Radix Popper observes its elements with a ResizeObserver jsdom lacks (the shim
  // portal-zoom.test.tsx uses for the same reason).
  beforeAll(() => {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
  })

  /** Open the menu from the keyboard — a Radix trigger opens on pointerdown or Enter, not
   *  on a synthetic click, and the keyboard path is the one worth pinning anyway. */
  const openMenu = () => {
    fireEvent.keyDown(screen.getByRole('button', { name: /countries/i }), { key: 'Enter' })
    return screen.getByRole('menu')
  }

  it('offers the 18 countries, labelled with their prefixes, after the two switches', () => {
    mount()
    const items = within(openMenu()).getAllByRole('menuitemcheckbox')
    expect(items).toHaveLength(20)
    expect(items[0].textContent).toBe("Hide them even when they're new to you")
    expect(items[1].textContent).toBe('Spots too')
    const labels = items.map((i) => i.textContent)
    // The prefix is operator vocabulary; the entity behind it is what matches.
    expect(labels).toContain('Germany (DL)')
    expect(labels).toContain('United States (K/W/N)')
    expect(labels).toContain('Slovenia (S5)')
    expect(labels).toContain('Mexico (XE)')
    expect(labels).toContain('Canada (VE)')
  })

  it('"Spots too" starts off, and ticking it stores the one switch the Spots board reads and changes nothing here', () => {
    excludeGermany()
    mount()
    const item = () => within(screen.getByRole('menu')).getByRole('menuitemcheckbox', { name: 'Spots too' })
    openMenu()
    expect(item().getAttribute('aria-checked')).toBe('false')
    expect(showsCall('DL1ABC')).toBe(false)
    fireEvent.click(item())
    expect(item().getAttribute('aria-checked')).toBe('true')
    expect(localStorage.getItem(COUNTRY_EXCLUDE_SPOTS_KEY)).toBe('1')
    expect(showsCall('DL1ABC')).toBe(false)
  })

  it('ticks a country and hides it, without closing the menu', () => {
    mount()
    const menu = openMenu()
    expect(showsCall('DL1ABC')).toBe(true)
    fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: 'Germany (DL)' }))
    expect(localStorage.getItem(COUNTRY_EXCLUDE_KEY)).toBe('["dl"]')
    expect(showsCall('DL1ABC')).toBe(false)
    // The operator is choosing a SET — a tick must not dismiss the picker.
    expect(screen.queryByRole('menu')).not.toBeNull()
  })

  it('reports the ticked state on the checkbox itself', () => {
    excludeGermany()
    mount()
    const menu = openMenu()
    expect(
      within(menu).getByRole('menuitemcheckbox', { name: 'Germany (DL)' }).getAttribute('aria-checked'),
    ).toBe('true')
    expect(
      within(menu).getByRole('menuitemcheckbox', { name: 'France (F)' }).getAttribute('aria-checked'),
    ).toBe('false')
  })
})

// #680: "exclude EU still shows EU because it's a new band". Needed-outranks-excluded stays the
// default; an opt-in tick in the picker lets an operator who means it hide those too. What a
// view filter must never hide (a call to us, our own TX, the station being worked) still shows.
describe('the opt-in "hide them even when they are new to you" tick (#680)', () => {
  const HIDE_NEEDED_KEY = 'nexus.decodes.countryExclude.hideNeeded'
  const openMenu = () => {
    fireEvent.keyDown(screen.getByRole('button', { name: /countries/i }), { key: 'Enter' })
    return screen.getByRole('menu')
  }
  const tick = (menu: HTMLElement) =>
    within(menu).getByRole('menuitemcheckbox', { name: /even when they're new to you/i })

  it('is off by default: a new band slot and a new entity still show', () => {
    excludeGermany()
    mount({ decodes: [dl({ newBand: true }), fr({ newDxcc: true, country: 'Fed. Rep. of Germany' })] })
    expect(showsCall('DL1ABC')).toBe(true)
    expect(showsCall('F5XYZ')).toBe(true)
    expect(tick(openMenu()).getAttribute('aria-checked')).toBe('false')
  })

  it('ticked, hides every row from a hidden country, new or not, and remembers it', () => {
    excludeGermany()
    mount({ decodes: [dl({ newBand: true }), fr({ newDxcc: true, country: 'Fed. Rep. of Germany' })] })
    const menu = openMenu()
    // The note says which new ones still show; ticked, the line under the switch says it, once.
    expect(menu.textContent).toMatch(/new entities or band slots still show/i)
    fireEvent.click(tick(menu))
    expect(localStorage.getItem(HIDE_NEEDED_KEY)).toBe('1')
    expect(showsCall('DL1ABC')).toBe(false)
    expect(showsCall('F5XYZ')).toBe(false)
    expect(tick(screen.getByRole('menu')).getAttribute('aria-checked')).toBe('true')
    const note = screen.getByRole('menu').querySelector('.country-menu-note')?.textContent
    expect(note).toBe('A view filter only — decoding, logging and alerts are untouched.')
    // Unticking restores today's rule.
    fireEvent.click(tick(screen.getByRole('menu')))
    expect(localStorage.getItem(HIDE_NEEDED_KEY)).toBe('0')
    expect(showsCall('DL1ABC')).toBe(true)
  })

  it('still never hides a call to us, our own TX, or the station being worked', () => {
    excludeGermany()
    localStorage.setItem(HIDE_NEEDED_KEY, '1')
    mount({
      decodes: [
        dl({ message: 'KD9TAW DL1ABC JO31', isCq: false, directedToMe: true, newBand: true }),
        dl({ from: 'DL2XYZ', message: 'KD9TAW DL2XYZ -10', isCq: false, freqHz: 900, newDxcc: true }),
        dl({ from: 'KD9TAW', message: 'DL1ABC KD9TAW EN61', mine: true, isCq: false, freqHz: 1000 }),
      ],
      selectedCall: 'DL2XYZ',
    })
    expect(showsCall('DL1ABC')).toBe(true)
    expect(showsCall('DL2XYZ')).toBe(true)
    expect(showsCall('KD9TAW')).toBe(true)
  })

  // #822: the switch used to appear only after a first tick, so an operator looking for it did not find it.
  it('is there before anything is hidden, says what it does, and says nothing is hidden yet', () => {
    mount()
    const menu = openMenu()
    expect(menu.textContent).toContain('Nothing is hidden yet')
    const it = tick(menu)
    expect(it.getAttribute('aria-checked')).toBe('false')
    const says = document.getElementById(it.getAttribute('aria-describedby') ?? '')?.textContent ?? ''
    expect(says).toMatch(/new countries and new band slots then stay hidden too, here and in the Call Roster/i)
    expect(says).toMatch(/calling you, the one you are working and a call whose country is unknown still show/i)
  })

  it('set before anything is hidden, hides nothing by itself and holds for the first country ticked', () => {
    mount({ decodes: [dl({ newBand: true }), fr()] })
    const menu = openMenu()
    fireEvent.click(tick(menu))
    expect(localStorage.getItem(HIDE_NEEDED_KEY)).toBe('1')
    expect(tick(menu).getAttribute('aria-checked')).toBe('true')
    expect(showsCall('DL1ABC')).toBe(true)
    expect(showsCall('F5XYZ')).toBe(true)
    fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: 'Germany (DL)' }))
    expect(showsCall('DL1ABC')).toBe(false)
    expect(showsCall('F5XYZ')).toBe(true)
    // Something is hidden now, so the menu no longer says that nothing is.
    expect(menu.textContent).not.toContain('Nothing is hidden yet')
  })

  it('opening the menu stores nothing: the default stays off', () => {
    mount()
    openMenu()
    expect(localStorage.getItem(HIDE_NEEDED_KEY)).toBeNull()
  })

  it('still shows a call whose country is unknown', () => {
    excludeGermany()
    localStorage.setItem(HIDE_NEEDED_KEY, '1')
    mount({ decodes: [decode({ from: '1ABC', country: null, message: 'CQ 1ABC', newBand: true })] })
    expect(showsCall('1ABC')).toBe(true)
  })
})
