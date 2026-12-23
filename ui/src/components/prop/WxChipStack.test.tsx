// @vitest-environment jsdom
//
// The space-weather chip stack on a narrow map: at most two chips, the rest behind one "+N more"
// chip that opens them all in a list (a portaled dialog), and no such chip when everything fits.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const api = vi.hoisted(() => ({ getArrivalOutlook: vi.fn() }))
vi.mock('../../api', () => api)

import { WxChipStack, WX_STACK_NARROW_SHOWN } from './WxChipStack'
import { t } from '../../i18n'
import { CLOSED_KEY, type CardNow } from '../../features/wxCardsClosed'
import type { ArrivalOutlook } from '../../types'

const T0 = 1_793_404_800 // 2026-10-31 00:00 UTC
const NONE: ArrivalOutlook = { watch: null, model: null, l1: null, rationale: null }
const WATCH = {
  serial: 1134,
  code: 'WATA20',
  issued: T0 - 5 * 3600,
  days: [],
  comment: null,
  window: [T0, T0 + 2 * 86_400] as [number, number],
  maxG: 1,
}
const MODEL = {
  runAt: T0 - 3600,
  fetchedAt: T0 - 1800,
  peak: { at: T0 + 20 * 3600, speed: 517.4, density: 3, cloud: false },
  arrival: null,
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.useRealTimers()
  api.getArrivalOutlook.mockReset()
})

const chip = (name: string) => ({ key: name, node: <div className="test-chip">{name}</div> })
const FOUR = [chip('flare'), chip('cap'), chip('aurora'), chip('extra')]

async function mount(compact: boolean, chips: Parameters<typeof WxChipStack>[0]['chips'], outlook: ArrivalOutlook = NONE) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime((T0 - 21 * 3600) * 1000)
  api.getArrivalOutlook.mockResolvedValue(outlook)
  const r = render(<WxChipStack compact={compact} chips={chips} />)
  await act(async () => {})
  return r
}

const stack = (c: HTMLElement) => c.querySelector('.wx-chip-stack') as HTMLElement
const inStack = (c: HTMLElement) => [...stack(c).querySelectorAll('.test-chip')].map((e) => e.textContent)
const moreChip = (c: HTMLElement) => stack(c).querySelector('.wx-chip-more') as HTMLButtonElement | null

describe('WxChipStack on a narrow map', () => {
  it('shows the first two chips and counts the rest on one "+N more" chip', async () => {
    const { container } = await mount(true, FOUR)
    expect(WX_STACK_NARROW_SHOWN).toBe(2)
    expect(inStack(container)).toEqual(['flare', 'cap'])
    const more = moreChip(container)
    expect(more, 'the overflow chip').not.toBeNull()
    expect(more!.textContent).toBe(t('map.wx.more', { n: 2 }))
    expect(more!.getAttribute('aria-label')).toBe(t('map.wx.more.aria', { n: 2 }))
    // It is the last of the cards, under the chips it stands for.
    expect(stack(container).querySelector('.wx-chip-cards')!.lastElementChild).toBe(more)
  })

  it('opens the chips it hides in a portaled list, and gives the keyboard back when closed', async () => {
    const { container } = await mount(true, FOUR)
    const more = moreChip(container)!
    expect(more.getAttribute('aria-haspopup')).toBe('dialog')
    expect(more.getAttribute('aria-expanded')).toBe('false')
    act(() => more.focus())
    fireEvent.click(more)
    const dialog = await screen.findByRole('dialog')
    expect(container.contains(dialog), 'the list is portaled out of the map').toBe(false)
    expect(dialog.classList.contains('wx-more-dialog')).toBe(true)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    const listed = [...dialog.querySelectorAll('.test-chip')].map((e) => e.textContent)
    expect(listed).toEqual(['aurora', 'extra'])
    expect(dialog.textContent).toContain(t('map.wx.more.title'))
    // Escape closes it, and the keyboard goes back to the chip that opened it.
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(more))
  })

  it('a mouse open that did not focus the chip (macOS WebKit) still gives the keyboard back to it', async () => {
    const { container } = await mount(true, FOUR)
    const more = moreChip(container)!
    // WebKit does not focus a button on click: the keyboard is still on the page when it opens.
    expect(document.activeElement).toBe(document.body)
    fireEvent.click(more)
    await screen.findByRole('dialog')
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(more))
  })

  it('shows no "+N more" chip when everything fits', async () => {
    const { container } = await mount(true, FOUR.slice(0, 2))
    expect(inStack(container)).toEqual(['flare', 'cap'])
    expect(moreChip(container)).toBeNull()
  })

  it('skips the chips that are not showing (false / null) before it counts', async () => {
    const { container } = await mount(true, [chip('flare'), false, null, chip('cap')])
    expect(inStack(container)).toEqual(['flare', 'cap'])
    expect(moreChip(container)).toBeNull()
  })

  it('counts the storm-watch chip when it has something to say, and lists it whole', async () => {
    const { container } = await mount(true, FOUR.slice(0, 2), { ...NONE, watch: WATCH, model: MODEL })
    // Still two chips on the map; the watch is the one behind "+1 more".
    expect(inStack(container)).toEqual(['flare', 'cap'])
    expect(stack(container).querySelector('.arrival-chip')).toBeNull()
    const more = moreChip(container)!
    expect(more.textContent).toBe(t('map.wx.more', { n: 1 }))
    fireEvent.click(more)
    const dialog = await screen.findByRole('dialog')
    const arrival = dialog.querySelector('.arrival-chip')!
    expect(arrival.textContent).toContain('G1 watch')
    // In the list it is the full chip (every line), not the narrow map's headline only.
    expect(arrival.classList.contains('compact')).toBe(false)
    expect(arrival.textContent).toContain('517 km/s')
  })

  it('a quiet storm-watch feed adds nothing to the count', async () => {
    const { container } = await mount(true, FOUR.slice(0, 2), NONE)
    expect(moreChip(container)).toBeNull()
  })
})

describe('WxChipStack on a wide map', () => {
  it('shows every chip and no "+N more" chip', async () => {
    const { container } = await mount(false, FOUR, { ...NONE, watch: WATCH })
    expect(inStack(container)).toEqual(['flare', 'cap', 'aurora', 'extra'])
    expect(stack(container).querySelector('.arrival-chip:not(.compact)')).not.toBeNull()
    expect(moreChip(container)).toBeNull()
  })
})

// CLOSING A CARD: the X on it, the button that holds the closed ones, and the keyboard's way between the two. When a
// closed card comes back by itself: features/wxCardsClosed.test.ts.
describe('closing a card', () => {
  const flare = (flux: number): CardNow => ({ card: 'flare', flux })
  const card = (now: CardNow, name: string) => ({ ...chip(name), now })
  const FLARE = card(flare(1e-5), 'flare')
  const PCA = card({ card: 'pca', level: 1 }, 'cap')
  const AURORA = card({ card: 'aurora', kp: 1, watch: 0 }, 'aurora')
  const x = (name: 'flare' | 'pca' | 'aurora' | 'watch') =>
    screen.getByRole('button', { name: t('map.wx.close.aria', { card: t(`map.wx.card.${name}`) }) })
  const closedButton = (c: HTMLElement) => stack(c).querySelector('.wx-closed') as HTMLButtonElement | null

  it('the X takes the card off, one button counts and names the closed ones, and a press brings them all back', async () => {
    const { container } = await mount(false, [FLARE, PCA], { ...NONE, watch: WATCH })
    expect(closedButton(container), 'no button with nothing closed').toBeNull()
    fireEvent.click(x('flare'))
    fireEvent.click(x('watch'))
    expect(inStack(container)).toEqual(['cap'])
    expect(stack(container).querySelector('.arrival-chip')).toBeNull()
    const button = closedButton(container)!
    expect(button.textContent).toBe('2')
    const cards = `${t('map.wx.card.flare')}, ${t('map.wx.card.watch')}`
    expect(button.getAttribute('aria-label')).toBe(t('map.wx.closed.aria', { n: 2, cards }))
    fireEvent.click(button)
    expect(inStack(container)).toEqual(['flare', 'cap'])
    expect(stack(container).querySelector('.arrival-chip')).not.toBeNull()
    expect(closedButton(container)).toBeNull()
  })

  it('a chip that names no card (the replay bar, a simulated flare) has no X, and stays with the rest closed', async () => {
    const { container } = await mount(false, [chip('replay'), PCA])
    expect(stack(container).querySelectorAll('.wx-card-x').length).toBe(1)
    fireEvent.click(x('pca'))
    expect(inStack(container)).toEqual(['replay'])
  })

  it('every map in the window follows, and a map drawn later', async () => {
    const one = await mount(false, [FLARE, PCA])
    const two = render(<WxChipStack compact={false} chips={[FLARE, PCA]} />)
    fireEvent.click(one.container.querySelector('.wx-card-x')!)
    expect(inStack(two.container)).toEqual(['cap'])
    const three = render(<WxChipStack compact={false} chips={[FLARE, PCA]} />)
    expect(inStack(three.container)).toEqual(['cap'])
  })

  it('another window\'s close and reopen arrive without a reload', async () => {
    const { container } = await mount(false, [FLARE, PCA])
    const elsewhere = (v: string) => act(() => {
      localStorage.setItem(CLOSED_KEY, v)
      window.dispatchEvent(new StorageEvent('storage', { key: CLOSED_KEY, newValue: v }))
    })
    elsewhere(JSON.stringify({ flare: { level: 1e-5, at: Math.floor(Date.now() / 1000) } }))
    expect(inStack(container)).toEqual(['cap'])
    elsewhere('{}')
    expect(inStack(container)).toEqual(['flare', 'cap'])
  })

  describe('storage full or refused', () => {
    const refuse = () => vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    afterEach(() => vi.restoreAllMocks())

    it('each card closed stays closed, also when the operator leaves the map and comes back', async () => {
      const set = refuse()
      const { container, unmount } = await mount(false, [FLARE, PCA, AURORA])
      fireEvent.click(x('flare'))
      fireEvent.click(x('pca'))
      expect(set).toHaveBeenCalled()
      expect(localStorage.getItem(CLOSED_KEY)).toBeNull()
      expect(inStack(container)).toEqual(['aurora'])
      unmount()
      const again = render(<WxChipStack compact={false} chips={[FLARE, PCA, AURORA]} />)
      expect(inStack(again.container)).toEqual(['aurora'])
    })

    it('goes by what was closed and brought back here, not by the older record, and all of it is stored once there is room', async () => {
      const { container } = await mount(false, [FLARE, PCA, AURORA])
      fireEvent.click(x('flare'))
      const set = refuse()
      fireEvent.click(closedButton(container)!)
      fireEvent.click(x('pca'))
      expect(inStack(container)).toEqual(['flare', 'aurora'])
      set.mockRestore()
      fireEvent.click(x('aurora'))
      expect(inStack(container)).toEqual(['flare'])
      expect(Object.keys(JSON.parse(localStorage.getItem(CLOSED_KEY)!)).sort()).toEqual(['aurora', 'pca'])
      // And from then on another window is followed again.
      act(() => {
        localStorage.setItem(CLOSED_KEY, '{}')
        window.dispatchEvent(new StorageEvent('storage', { key: CLOSED_KEY, newValue: '{}' }))
      })
      expect(inStack(container)).toEqual(['flare', 'cap', 'aurora'])
    })
  })

  it('a stronger flare opens the closed card while the map is up, and it stays as the flare weakens', async () => {
    const { container, rerender } = await mount(false, [FLARE])
    fireEvent.click(x('flare'))
    expect(inStack(container)).toEqual([])
    rerender(<WxChipStack compact={false} chips={[card(flare(2e-5), 'flare')]} />)
    expect(inStack(container)).toEqual(['flare'])
    rerender(<WxChipStack compact={false} chips={[FLARE]} />)
    expect(inStack(container)).toEqual(['flare'])
  })

  it('the count is of the cards there are: a closed card whose event is over is not in it', async () => {
    const { container, rerender } = await mount(false, [FLARE, PCA])
    fireEvent.click(x('flare'))
    rerender(<WxChipStack compact={false} chips={[PCA]} />)
    expect(closedButton(container)).toBeNull()
  })

  it('the keyboard goes from the X to the button, and back to the first card', async () => {
    const { container } = await mount(false, [FLARE, PCA])
    act(() => x('flare').focus())
    fireEvent.click(x('flare'))
    expect(document.activeElement).toBe(closedButton(container))
    fireEvent.click(closedButton(container)!)
    expect(document.activeElement).toBe(x('flare'))
  })

  it('on a narrow map a closed card makes room for one behind "+N more", and the list has an X on each', async () => {
    const { container } = await mount(true, [FLARE, PCA, AURORA])
    fireEvent.click(moreChip(container)!)
    const dialog = await screen.findByRole('dialog')
    expect(dialog.querySelectorAll('.wx-card-x').length).toBe(1)
    fireEvent.click(dialog.querySelector('.wx-card-x')!)
    // The last card in the list closes it, and the keyboard goes to the button that has the card now.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(closedButton(container)))
    expect(moreChip(container)).toBeNull()
    fireEvent.click(closedButton(container)!)
    fireEvent.click(x('flare'))
    expect(inStack(container)).toEqual(['cap', 'aurora'])
    expect(moreChip(container)).toBeNull()
  })
})
