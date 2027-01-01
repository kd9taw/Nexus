// @vitest-environment jsdom
//
// TWO WINDOWS, ONE LIST. A screen in a window of its own is a page of its own: its own copy of every module, and so its
// own copy of the durable store in memory, over one browser storage and one file on disk. Here two such pages stand side
// by side, and a storage event goes to the one that did not write, as a browser sends it. What the operator changes in
// one window must be what the other shows, and adds to.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const disk = vi.hoisted(() => ({ file: {} as Record<string, string>, full: false }))
vi.mock('../api', () => ({
  uiStateLoad: async () => ({ ...disk.file }),
  uiStateSave: async (s: Record<string, string>) => {
    if (disk.full) return false
    disk.file = { ...s }
    return true
  },
}))

const modules = async () => ({
  store: await import('./durableStore'),
  memories: await import('./memories'),
  dxped: await import('./dxpedChase'),
  dxpedAlarm: await import('./dxpedAlarm'),
  sats: await import('./satChase'),
  satAlarm: await import('./satAlarm'),
  watch: await import('../watchlist'),
  boards: await import('./widgets/boardHost'),
  library: await import('./boards/boardLibrary'),
})
type Modules = Awaited<ReturnType<typeof modules>>
type Hear = (e: Event) => void
interface Win {
  /** Do something in this window. */
  do: <T>(act: (m: Modules) => T) => T
  /** The quarter of a second after a change: this window saves. */
  save: () => Promise<boolean>
  hears: Map<string, Set<Hear>>
  close: () => void
}
let windows: Win[] = []
/** Every window a test opened, closed after it: its own save, still to come, would write into the next test's file. */
const opened: Win[] = []
/** The window whose code runs now: it gets its own events and is not sent its own writes. */
let acting: Win | null = null

const real = {
  setItem: Storage.prototype.setItem,
  removeItem: Storage.prototype.removeItem,
}
function within<T>(win: Win, run: () => T): T {
  const before = acting
  acting = win
  try {
    return run()
  } finally {
    acting = before
  }
}
function wrote(key: string, newValue: string | null) {
  const by = acting
  if (!by) return
  const e = new StorageEvent('storage', { key, newValue })
  for (const other of windows) if (other !== by) within(other, () => [...(other.hears.get('storage') ?? [])].forEach((h) => h(e)))
}

async function openWindow(): Promise<Win> {
  vi.resetModules()
  const hears = new Map<string, Set<Hear>>()
  const win = { hears } as Win
  acting = win
  const m = await modules()
  await m.store.loadDurable()
  acting = null
  win.do = (act) => within(win, () => act(m))
  win.save = () => m.store.flushDurable()
  win.close = () => m.store.__resetDurableForTest()
  opened.push(win)
  windows.push(win)
  return win
}

// The first window loads every module, the boards' catalogue among them.
vi.setConfig({ testTimeout: 60_000 })

beforeEach(() => {
  windows = []
  acting = null
  localStorage.clear()
  disk.file = {}
  disk.full = false
  vi.spyOn(window, 'addEventListener').mockImplementation(((type: string, fn: Hear) => {
    if (acting) acting.hears.set(type, (acting.hears.get(type) ?? new Set()).add(fn))
  }) as typeof window.addEventListener)
  vi.spyOn(window, 'removeEventListener').mockImplementation(((type: string, fn: Hear) => {
    acting?.hears.get(type)?.delete(fn)
  }) as typeof window.removeEventListener)
  vi.spyOn(window, 'dispatchEvent').mockImplementation((e: Event) => {
    for (const h of [...(acting?.hears.get(e.type) ?? [])]) h(e)
    return true
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    real.setItem.call(this, key, value)
    wrote(key, value)
  })
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key: string) {
    real.removeItem.call(this, key)
    wrote(key, null)
  })
})

afterEach(() => {
  for (const w of opened.splice(0)) w.close()
  vi.restoreAllMocks()
})

const MEM = 'nexus.memory.bank.v2'
const names = (w: Win) => w.do((m) => m.memories.memoriesStore.get().memories.map((x) => x.name))
const onDisk = () => (JSON.parse(disk.file[MEM]).memories as { name: string }[]).map((x) => x.name)
const add = (w: Win, name: string, rxMhz: number) => w.do((m) => m.memories.memoriesStore.update((b) => m.memories.addMemory(b, { name, rxMhz, mode: 'FM', id: name })))

/** Main and a pop-out, both opened on a bank of two channels saved on an earlier day. */
async function twoOnMemories(): Promise<[Win, Win]> {
  const first = await openWindow()
  add(first, 'Hill', 146.94)
  add(first, 'Lake', 147.12)
  await first.save()
  windows = []
  return [await openWindow(), await openWindow()]
}

describe('memories changed in two windows', () => {
  it('added, renamed, moved and deleted, in both directions: each window adds to the other', async () => {
    const [main, popped] = await twoOnMemories()
    const both = async (by: Win, now: string[]) => {
      expect([names(main), names(popped)]).toEqual([now, now])
      await by.save()
      expect(onDisk()).toEqual(now)
    }
    for (const [a, b, x, y] of [[popped, main, 'Ridge', 'Farm'], [main, popped, 'Tower', 'Mill']] as const) {
      const was = names(main)
      add(a, x, 145.11 + was.length)
      await both(a, [...was, x])
      add(b, y, 145.33 + was.length)
      await both(b, [...was, x, y])
      a.do((m) => m.memories.memoriesStore.update((k) => m.memories.updateMemory(k, x, { name: `${x} 2` })))
      await both(a, [...was, `${x} 2`, y])
      b.do((m) => m.memories.memoriesStore.update((k) => m.memories.moveMemory(k, y, -1)))
      await both(b, [...was, y, `${x} 2`])
      a.do((m) => m.memories.memoriesStore.update((k) => m.memories.deleteMemory(k, y)))
      await both(a, [...was, `${x} 2`])
    }
  })

  it('a channel saved in one window is still there after a recall in the other, and is recalled from both as it was saved', async () => {
    const [main, popped] = await twoOnMemories()
    const repeater = { id: 'Ridge', name: 'Ridge', rxMhz: 145.11, mode: 'NFM', offsetDir: 'minus', offsetMhz: 0.6, toneMode: 'tone', ctcssEncHz: 100, favorite: true } as const
    popped.do((m) => m.memories.memoriesStore.update((b) => m.memories.addMemory(b, repeater)))
    await popped.save()
    // What a recall saves: when the channel was last used.
    main.do((m) => m.memories.memoriesStore.update((b) => m.memories.markRecalled(b, 'Hill', 1_800_000_000)))
    await main.save()
    expect(onDisk()).toEqual(['Hill', 'Lake', 'Ridge'])
    const plan = (w: Win) => w.do((m) => m.memories.planRecall(m.memories.memoriesStore.get().memories.find((x) => x.id === 'Ridge')!))
    expect(plan(main)).toEqual(plan(popped))
    expect(plan(main)).toEqual({
      view: 'phone',
      freqMhz: 145.11,
      mode: 'NFM',
      settingsPatch: { phoneMode: 'fm', rptrShift: 'minus', rptrOffsetOverrideHz: 600_000, ctcssToneHz: 100, rptrMemoryMhz: 145.11 },
    })
  })

  it('a save of something else in the other window, before this one has saved, puts nothing back', async () => {
    const [main, popped] = await twoOnMemories()
    add(popped, 'Ridge', 145.11)
    // The main window saves a pane of its own, and reads the file, where the new channel is not yet.
    main.do((m) => m.store.durableSet('nexus.panels.phone.main', '{}'))
    await main.save()
    expect(names(main)).toEqual(['Hill', 'Lake', 'Ridge'])
    add(main, 'Farm', 145.33)
    await main.save()
    await popped.save()
    expect(onDisk()).toEqual(['Hill', 'Lake', 'Ridge', 'Farm'])
    expect(disk.file['nexus.panels.phone.main']).toBe('{}')
  })

  it('a window whose own save failed does not write its older list later', async () => {
    const [main, popped] = await twoOnMemories()
    add(main, 'Ridge', 145.11)
    disk.full = true
    await main.save()
    disk.full = false
    add(popped, 'Farm', 145.33)
    await popped.save()
    await main.save()
    expect(onDisk()).toEqual(['Hill', 'Lake', 'Ridge', 'Farm'])
  })

  it('a change saved from a paired computer after that still reaches this window with its next save', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const [main, popped] = await twoOnMemories()
      add(popped, 'Ridge', 145.11)
      await popped.save()
      vi.setSystemTime(Date.now() + 60_000)
      const bank = JSON.parse(disk.file[MEM])
      disk.file = { ...disk.file, [MEM]: JSON.stringify({ ...bank, memories: bank.memories.slice(1) }) }
      main.do((m) => m.store.durableSet('nexus.panels.phone.main', '{}'))
      await main.save()
      expect(main.do((m) => JSON.parse(m.store.durableGet(MEM)!).memories)).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })
})

/** Every other list an operator changes on a screen that also has a window of its own: what one change is, and how the list
 *  reads afterwards. */
const LISTS: [string, (m: Modules, x: string) => unknown, (m: Modules) => string[]][] = [
  ['DXpedition stars', (m, x) => m.dxped.toggleChasing(x), (m) => [...m.dxped.chasingSet()]],
  ['DXpedition alarms', (m, x) => m.dxpedAlarm.toggleAlarm(x), (m) => Object.keys(m.dxpedAlarm.alarmMap())],
  ['satellite stars', (m, x) => m.sats.toggleSatChasing(x), (m) => [...m.sats.satChasingSet()]],
  ['satellite alarms', (m, x) => m.satAlarm.toggleSatAlarm(x), (m) => Object.keys(m.satAlarm.satAlarmMap())],
  ['the watch list', (m, x) => m.watch.addCallToWatchlist(x), (m) => m.watch.loadWatchlist().map((f) => f.value)],
  [
    'boards',
    (m, x) =>
      m.boards.changeBoardLibrary((l) => {
        const made = m.library.createBlank(l, 'phone', x)
        return made.ok ? made.library : null
      }),
    (m) => (m.boards.boardLibraryState().library.homes.phone?.boards ?? []).map((b) => b.name),
  ],
]
it('a star set in another window is told to every screen of this one that draws the birds', async () => {
  const main = await openWindow()
  const popped = await openWindow()
  const told = vi.fn()
  within(main, () => window.addEventListener('nexus:satchase-changed', told))
  popped.do((m) => m.sats.toggleSatChasing('RS-44'))
  expect(told).toHaveBeenCalled()
})

describe.each(LISTS)('%s changed in two windows', (_name, change, read) => {
  it('is added to in both directions, and nothing is put back', async () => {
    const first = await openWindow()
    first.do((m) => change(m, 'A1A'))
    await first.save()
    windows = []
    const main = await openWindow()
    const popped = await openWindow()
    expect([main.do(read), popped.do(read)]).toEqual([['A1A'], ['A1A']])
    popped.do((m) => change(m, 'B2B'))
    // The main window saves a pane of its own first, and reads the file, where the change is not yet.
    main.do((m) => m.store.durableSet('nexus.panels.phone.main', '{}'))
    await main.save()
    await popped.save()
    expect(main.do(read)).toEqual(['A1A', 'B2B'])
    main.do((m) => change(m, 'C3C'))
    await main.save()
    expect([main.do(read), popped.do(read)]).toEqual([['A1A', 'B2B', 'C3C'], ['A1A', 'B2B', 'C3C']])
    popped.do((m) => change(m, 'D4D'))
    await popped.save()
    windows = []
    expect((await openWindow()).do(read)).toEqual(['A1A', 'B2B', 'C3C', 'D4D'])
  })
})
