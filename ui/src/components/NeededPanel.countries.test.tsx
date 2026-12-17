// @vitest-environment jsdom
//
// THE COUNTRIES YOU WANT, FROM THE NEEDED BOARD: one chip in the filter bar ("Countries") that opens
// a popover where a country is found by name, prefix or DXCC number and added, and each country
// already wanted is a small chip with a ✕. It edits THE watch list — the very entries the Settings
// manager edits and the station ranks the board by — so there is one list and two ways in.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NeededPanel } from './NeededPanel'
import { t } from '../i18n'
import { loadWatchlist, saveWatchlist } from '../watchlist'
import { resetCountryTable } from '../features/countryPick'
import { resolveEntity } from '../api'
import type { DxccEntityOption } from '../types'

vi.setConfig({ testTimeout: 15_000 })

const ENTITIES: DxccEntityOption[] = [
  { code: 24, name: 'Bouvet', deleted: false },
  { code: 291, name: 'United States', deleted: false },
  { code: 522, name: 'Republic of Kosovo', deleted: false },
]

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  getDxccEntities: vi.fn(async () => ENTITIES),
  // Every name the station places calls in: the entities, and an area the country file keeps apart.
  getDxccEntityContinents: vi.fn(async () => [...ENTITIES.filter((e) => !e.deleted).map((e) => [e.name, 'EU']), ['Sicily', 'EU']]),
  resolveEntity: vi.fn(async () => null),
}))

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetCountryTable()
})
afterEach(cleanup)

const panel = () =>
  render(<NeededPanel alerts={[]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} />)
const openBar = () => fireEvent.click(screen.getByRole('button', { name: t('needed.filter.toggle.idle') }))
const chip = () => screen.getByTestId('needed-countries')
async function openPicker(): Promise<HTMLElement> {
  fireEvent.pointerDown(chip(), { button: 0, ctrlKey: false })
  return screen.findByRole('menu')
}

describe('the Needed board’s Countries chip', () => {
  it('says what it does on its tooltip', () => {
    panel()
    openBar()
    expect(chip().getAttribute('title')).toBe(t('needed.countries.title'))
    expect(chip().textContent).toBe(t('needed.countries.label'))
  })

  it('adding Kosovo makes the same watch-list entry the manager makes; its chip’s ✕ removes it', async () => {
    saveWatchlist([{ id: 'keep', kind: 'call', value: 'W1AW' }])
    panel()
    openBar()
    const menu = await openPicker()
    fireEvent.change(within(menu).getByRole('textbox', { name: t('watchlist.add.country.aria') }), {
      target: { value: 'Kosovo' },
    })
    fireEvent.click(
      await within(menu).findByRole('menuitem', { name: t('needed.countries.add', { country: 'Republic of Kosovo (522)' }) }),
    )
    expect(loadWatchlist().map((f) => [f.kind, f.value])).toEqual([
      ['call', 'W1AW'],
      ['dxcc', 'Republic of Kosovo'],
    ])
    // The popover stays open, the country now a chip in it, and the bar's chip counts it.
    const remove = await within(screen.getByRole('menu')).findByRole('button', {
      name: t('needed.countries.remove', { country: 'Republic of Kosovo' }),
    })
    expect(chip().textContent).toBe(`${t('needed.countries.label')} · 1`)
    fireEvent.click(remove)
    expect(loadWatchlist().map((f) => f.value), 'the call entry is kept').toEqual(['W1AW'])
    await waitFor(() => expect(chip().textContent).toBe(t('needed.countries.label')))
  })

  it('a country entry saved under a name no country has is marked on its chip, with the reason', async () => {
    saveWatchlist([{ id: 'k', kind: 'dxcc', value: 'Republic of Kosovo' }, { id: 'old', kind: 'dxcc', value: 'Kosovo' }])
    panel()
    openBar()
    const menu = await openPicker()
    const chipOf = (country: string) =>
      within(menu).getByRole('button', { name: t('needed.countries.remove', { country }) }).closest('li')!
    await waitFor(() => expect(chipOf('Kosovo').getAttribute('title')).toBe(t('watchlist.item.noEntity.title', { value: 'Kosovo' })))
    expect(chipOf('Kosovo').className).toContain('dead')
    expect(chipOf('Republic of Kosovo').className, 'the control: a real country is not').not.toContain('dead')
  })

  it('a country already wanted is not offered again, and an entry made in Settings shows as a chip', async () => {
    saveWatchlist([{ id: 'k', kind: 'dxcc', value: 'Republic of Kosovo' }])
    panel()
    openBar()
    const menu = await openPicker()
    expect(within(menu).getByRole('button', { name: t('needed.countries.remove', { country: 'Republic of Kosovo' }) })).toBeTruthy()
    fireEvent.change(within(menu).getByRole('textbox', { name: t('watchlist.add.country.aria') }), {
      target: { value: '522' },
    })
    // Found, and left out: it is wanted already, and the popover says so.
    expect(await within(menu).findByText(t('needed.countries.already', { country: 'Republic of Kosovo' }))).toBeTruthy()
    expect(within(menu).queryByRole('menuitem', { name: /Republic of Kosovo/ })).toBeNull()
    expect(within(menu).queryByText(t('watchlist.add.country.none', { query: '522' }))).toBeNull()
    fireEvent.change(within(menu).getByRole('textbox', { name: t('watchlist.add.country.aria') }), {
      target: { value: 'Bouvet' },
    })
    expect(await within(menu).findByRole('menuitem', { name: t('needed.countries.add', { country: 'Bouvet (24)' }) })).toBeTruthy()
  })

  // The box's Enter adds the first country found, as the Settings box's does. A capture-phase stop on
  // the box once swallowed the box's own Enter with every other key, so it did nothing.
  for (const typed of ['Kosovo', 'Z6', '522']) {
    it(`typing "${typed}" then Enter adds Republic of Kosovo and clears the box`, async () => {
      vi.mocked(resolveEntity).mockImplementation(async (p: string) => (p === 'Z6' ? 'Republic of Kosovo' : null))
      panel()
      openBar()
      const menu = await openPicker()
      const box = within(menu).getByRole('textbox', { name: t('watchlist.add.country.aria') }) as HTMLInputElement
      fireEvent.change(box, { target: { value: typed } })
      await within(menu).findByRole('menuitem', { name: t('needed.countries.add', { country: 'Republic of Kosovo (522)' }) })
      fireEvent.keyDown(box, { key: 'Enter' })
      expect(loadWatchlist().map((f) => [f.kind, f.value])).toEqual([['dxcc', 'Republic of Kosovo']])
      expect(box.value).toBe('')
    })
  }

  it('keys typed in the box stay in it: none reaches the app’s shortcuts; Esc still closes the menu', async () => {
    panel()
    openBar()
    const menu = await openPicker()
    const box = within(menu).getByRole('textbox', { name: t('watchlist.add.country.aria') })
    const seen: string[] = []
    const listen = (e: KeyboardEvent) => seen.push(e.key)
    window.addEventListener('keydown', listen)
    try {
      for (const key of ['k', ' ', 'Enter']) fireEvent.keyDown(box, { key })
      expect(seen, 'an app shortcut on window never hears them').toEqual([])
      // The control: the same listener hears a key pressed outside the box.
      fireEvent.keyDown(document.body, { key: 'k' })
      expect(seen).toEqual(['k'])
    } finally {
      window.removeEventListener('keydown', listen)
    }
    fireEvent.keyDown(box, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  })
})
