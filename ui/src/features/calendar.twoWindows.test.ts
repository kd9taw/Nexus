// @vitest-environment jsdom
//
// THE STARS WITH THE CALENDAR IN A WINDOW OF ITS OWN. Two windows, each with its own copy of the modules (and so its own
// durable store in memory), one browser storage and one file on disk, as a pop-out has beside the main window. A storage
// event goes to every window but the one that wrote, as a browser sends it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const disk = vi.hoisted(() => ({ file: {} as Record<string, string> }))
vi.mock('../api', () => ({
  uiStateLoad: async () => ({ ...disk.file }),
  uiStateSave: async (s: Record<string, string>) => {
    disk.file = { ...s }
    return true
  },
}))

const KEY = 'nexus.contests.starred'
type Hear = (e: StorageEvent) => void
interface Win {
  star: (id: string, on: boolean) => void
  stars: () => string[]
  /** How often this window's screens were told that a star changed. */
  told: () => number
  /** Another durable change of this window's, saved at once. */
  saveOther: (value: string) => Promise<void>
  save: () => Promise<boolean>
  hears: Hear[]
}
let windows: Win[] = []

async function openWindow(): Promise<Win> {
  vi.resetModules()
  const hears: Hear[] = []
  const add = vi.spyOn(window, 'addEventListener').mockImplementation(((type: string, fn: Hear) => {
    if (type === 'storage') hears.push(fn)
  }) as typeof window.addEventListener)
  const store = await import('./durableStore')
  const calendar = await import('./calendar')
  await store.loadDurable()
  let told = 0
  calendar.onStars(() => told++)
  add.mockRestore()
  const win: Win = {
    star: (id, on) => {
      calendar.starContest(id, on)
      const event = new StorageEvent('storage', { key: KEY, newValue: localStorage.getItem(KEY) })
      for (const other of windows) if (other !== win) for (const hear of other.hears) hear(event)
    },
    stars: () => [...calendar.starredContests()],
    told: () => told,
    saveOther: async (value) => {
      store.durableSet('nexus.navOrder', value)
      await store.flushDurable()
    },
    save: store.flushDurable,
    hears,
  }
  windows.push(win)
  return win
}

beforeEach(() => {
  localStorage.clear()
  // A star from an earlier day: both windows load it into their own copy.
  disk.file = { [KEY]: '["old"]' }
  windows = []
})
afterEach(() => localStorage.clear())

describe('a star set in one window', () => {
  it('reaches the other, both ways, set and taken away, and neither puts back what it had', async () => {
    const main = await openWindow()
    const popped = await openWindow()
    expect([main.stars(), popped.stars()]).toEqual([['old'], ['old']])

    const both = async (by: Win, id: string, on: boolean, now: string[]) => {
      by.star(id, on)
      expect([main.stars(), popped.stars()]).toEqual([now, now])
      await by.save()
      expect(JSON.parse(disk.file[KEY])).toEqual(now)
    }
    await both(popped, 'a', true, ['old', 'a'])
    expect(main.told()).toBe(1)
    await both(main, 'b', true, ['old', 'a', 'b'])
    await both(popped, 'old', false, ['a', 'b'])
    await both(main, 'a', false, ['b'])
    await both(popped, 'b', false, [])
    await both(main, 'c', true, ['c'])
  })

  it('is not lost to a save of the other window before this one has saved', async () => {
    const main = await openWindow()
    const popped = await openWindow()
    popped.star('a', true)
    // The main window saves something of its own and reads the file again, where the star is not yet.
    await main.saveOther('["cw"]')
    expect(main.stars()).toEqual(['old', 'a'])
    await popped.save()
    main.star('b', true)
    await main.save()
    expect(JSON.parse(disk.file[KEY])).toEqual(['old', 'a', 'b'])
    expect(disk.file['nexus.navOrder']).toBe('["cw"]')
  })

  it('is there for a window opened after it', async () => {
    const main = await openWindow()
    main.star('a', true)
    await main.save()
    expect((await openWindow()).stars()).toEqual(['old', 'a'])
  })
})
