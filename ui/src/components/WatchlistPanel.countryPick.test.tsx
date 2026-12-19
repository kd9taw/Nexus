// @vitest-environment jsdom
//
// A COUNTRY ON THE WATCH LIST IS PICKED, NEVER TYPED (an operator's report, 2026-12: "One of my needs
// is the Republic of Kosovo, but that's not listed ... I haven't found a way to tell Nexus that's one I
// want"). A country entry matches a station by its entity's name, whole, so the plain box saved
// "Kosovo" and "Z6" and neither ever matched. Now the box finds the entity by a part of its name, a
// prefix or its DXCC number, and saves the country file's own name; nothing else can be saved. An
// entry saved before, under a name no entity has, says so on its row and offers the obvious entity —
// never rewritten behind the operator's back.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { WatchlistPanel } from './WatchlistPanel'
import { t } from '../i18n'
import { loadWatchlist, saveWatchlist, type WatchFilter } from '../watchlist'
import { resetCountryTable } from '../features/countryPick'
import type { DxccEntityOption } from '../types'

const ENTITIES: DxccEntityOption[] = [
  { code: 24, name: 'Bouvet', deleted: false },
  { code: 230, name: 'Fed. Rep. of Germany', deleted: false },
  { code: 291, name: 'United States', deleted: false },
  { code: 296, name: 'Serbia', deleted: false },
  { code: 522, name: 'Republic of Kosovo', deleted: false },
  { code: 229, name: 'GERMAN DEMOCRATIC REPUBLIC', deleted: true },
]

vi.mock('../api', () => ({
  getDxccEntities: vi.fn(async () => ENTITIES),
  // Every name the station places calls in: the entities, and an area the country file keeps apart.
  getDxccEntityContinents: vi.fn(async () => [...ENTITIES.filter((e) => !e.deleted).map((e) => [e.name, 'EU']), ['Sicily', 'EU']]),
  // Where the station places a call that starts so: Z6 is Kosovo's; nothing else is asked here.
  resolveEntity: vi.fn(async (call: string) => (call === 'Z6' ? 'Republic of Kosovo' : null)),
}))

beforeEach(() => {
  localStorage.clear()
  resetCountryTable()
})
afterEach(cleanup)

const kindSelect = () => screen.getByRole('combobox', { name: t('watchlist.add.kind.aria') })
const countryBox = () => screen.getByRole('textbox', { name: t('watchlist.add.country.aria') }) as HTMLInputElement
const addButton = () => screen.getByRole('button', { name: t('watchlist.add.submit') }) as HTMLButtonElement
const countryMode = () => fireEvent.change(kindSelect(), { target: { value: 'dxcc' } })

describe('the watch list’s country picker', () => {
  for (const typed of ['Kosovo', 'z6', '522']) {
    it(`"${typed}" finds Republic of Kosovo, and saving stores the country file's name`, async () => {
      render(<WatchlistPanel />)
      countryMode()
      fireEvent.change(countryBox(), { target: { value: typed } })
      fireEvent.click(await screen.findByRole('button', { name: 'Republic of Kosovo (522)' }))
      expect(countryBox().value).toBe('Republic of Kosovo')
      fireEvent.click(addButton())
      expect(loadWatchlist().map((f) => [f.kind, f.value])).toEqual([['dxcc', 'Republic of Kosovo']])
    })
  }

  it('Enter picks the best one found, and a second Enter saves it', async () => {
    render(<WatchlistPanel />)
    countryMode()
    fireEvent.change(countryBox(), { target: { value: 'kosovo' } })
    await screen.findByRole('button', { name: 'Republic of Kosovo (522)' })
    fireEvent.keyDown(countryBox(), { key: 'Enter' })
    expect(loadWatchlist(), 'the first Enter only picks').toEqual([])
    expect(countryBox().value).toBe('Republic of Kosovo')
    fireEvent.keyDown(countryBox(), { key: 'Enter' })
    expect(loadWatchlist().map((f) => f.value)).toEqual(['Republic of Kosovo'])
  })

  it('a string that is no entity cannot be saved', async () => {
    render(<WatchlistPanel />)
    countryMode()
    fireEvent.change(countryBox(), { target: { value: 'Atlantis' } })
    expect(await screen.findByText(t('watchlist.add.country.none', { query: 'Atlantis' }))).toBeTruthy()
    expect(addButton().disabled).toBe(true)
    fireEvent.keyDown(countryBox(), { key: 'Enter' })
    fireEvent.click(addButton())
    // A part of a name, found but not picked, is not saved either.
    fireEvent.change(countryBox(), { target: { value: 'Kosovo' } })
    await screen.findByRole('button', { name: 'Republic of Kosovo (522)' })
    expect(addButton().disabled).toBe(true)
    fireEvent.click(addButton())
    expect(loadWatchlist()).toEqual([])
  })

  it('a deleted entity is never offered: it is never heard', async () => {
    render(<WatchlistPanel />)
    countryMode()
    fireEvent.change(countryBox(), { target: { value: 'Democratic' } })
    expect(await screen.findByText(t('watchlist.add.country.none', { query: 'Democratic' }))).toBeTruthy()
  })

  it('a call entry is still typed and saved as typed', () => {
    render(<WatchlistPanel />)
    fireEvent.change(screen.getByRole('textbox', { name: t('watchlist.add.value.aria') }), { target: { value: 'z61dx' } })
    fireEvent.click(addButton())
    expect(loadWatchlist().map((f) => [f.kind, f.value])).toEqual([['call', 'z61dx']])
  })
})

describe('a country entry saved under a name no entity has', () => {
  const OLD: WatchFilter = { id: 'old-z6', kind: 'dxcc', value: 'Kosovo', notes: 'need it on 6m', color: 'cyan' }
  const GOOD: WatchFilter = { id: 'good', kind: 'dxcc', value: 'bouvet' }

  it('says it matches no country, offers the obvious entity, and puts it in place only when asked', async () => {
    saveWatchlist([OLD, GOOD])
    render(<WatchlistPanel />)
    expect(await screen.findByText(t('watchlist.item.noEntity'))).toBeTruthy()
    expect(screen.getAllByText(t('watchlist.item.noEntity')), 'only the dead entry: case aside, bouvet is Bouvet').toHaveLength(1)
    const use = await screen.findByRole('button', { name: t('watchlist.item.useEntity', { entity: 'Republic of Kosovo' }) })
    expect(loadWatchlist(), 'nothing rewritten until asked').toEqual([OLD, GOOD])
    fireEvent.click(use)
    expect(loadWatchlist()).toEqual([{ ...OLD, value: 'Republic of Kosovo' }, GOOD])
    await waitFor(() => expect(screen.queryByText(t('watchlist.item.noEntity'))).toBeNull())
  })

  it('a prefix saved as a country ("Z6") is flagged and offered as its entity too', async () => {
    saveWatchlist([{ id: 'z6', kind: 'dxcc', value: 'Z6' }])
    render(<WatchlistPanel />)
    expect(await screen.findByText(t('watchlist.item.noEntity'))).toBeTruthy()
    expect(
      await screen.findByRole('button', { name: t('watchlist.item.useEntity', { entity: 'Republic of Kosovo' }) }),
    ).toBeTruthy()
  })

  it('an area the station places calls in apart from its entity ("Sicily") matches, and is not flagged', async () => {
    saveWatchlist([{ id: 'it9', kind: 'dxcc', value: 'Sicily' }, { id: 'x', kind: 'dxcc', value: 'Atlantis' }])
    render(<WatchlistPanel />)
    // The control: the table was read, and flags the dead entry beside it.
    expect(await screen.findAllByText(t('watchlist.item.noEntity'))).toHaveLength(1)
    expect(screen.getByTitle(t('watchlist.item.noEntity.title', { value: 'Atlantis' }))).toBeTruthy()
  })

  it('with no obvious entity, only the warning', async () => {
    saveWatchlist([{ id: 'x', kind: 'dxcc', value: 'Atlantis' }])
    render(<WatchlistPanel />)
    expect(await screen.findByText(t('watchlist.item.noEntity'))).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull()
  })
})
