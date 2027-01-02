// @vitest-environment jsdom
//
// TWO WINDOWS, ONE LIST. A screen in a window of its own is a page of its own: its own copy of every module, and so its
// own copy of the durable store in memory, over one browser storage and one file on disk. Here two such pages stand side
// by side, and a storage event goes to the one that did not write, as a browser sends it. What the operator changes in
// one window must be what the other shows, and adds to.
//
// TWO PROGRAMS, TWO LISTS. A window for each radio is a Nexus of its own, with a file of its own, over the SAME browser
// storage on Windows: the storage event reaches it too, and its lists must stay as they are. An event of the shell stays
// inside one program. A browser page (Remote) has no shell, and only the storage event.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** One program: its file. `disk` is the station's own. */
interface Program {
  file: Record<string, string>
  full: boolean
  unreadable?: boolean
}
const disk: Program = { file: {}, full: false }
const apiOf = (program: Program) => () => ({
  isTauri: () => road === 'the app',
  uiStateLoad: async () => {
    if (program.unreadable) throw new Error('unreadable')
    return { ...program.file }
  },
  uiStateSave: async (s: Record<string, string>) => {
    if (program.full) return false
    program.file = { ...s }
    return true
  },
})

const modules = async () => ({
  store: await import('./durableStore'),
  link: await import('../programWindows'),
  memories: await import('./memories'),
  dxped: await import('./dxpedChase'),
  dxpedAlarm: await import('./dxpedAlarm'),
  sats: await import('./satChase'),
  satAlarm: await import('./satAlarm'),
  watch: await import('../watchlist'),
  boards: await import('./widgets/boardHost'),
  library: await import('./boards/boardLibrary'),
  calendar: await import('./calendar'),
})
type Modules = Awaited<ReturnType<typeof modules>>
type Hear = (e: Event) => void
type HearShell = (e: { payload: unknown }) => void
interface Win {
  program: Program
  /** What this window has of the shell; undefined in a browser page. */
  shell?: { event?: object }
  hearsShell: Map<string, HearShell[]>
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
/** Whether the windows are the app's, or pages of a browser. */
const ROADS = ['the app', 'a browser page'] as const
let road: (typeof ROADS)[number] = 'the app'
/** Events on their way, while a test holds them. */
let held: (() => void)[] | null = null
const deliver = (event: () => void) => void (held ? held.push(event) : event())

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
  for (const other of windows) if (other !== by) deliver(() => within(other, () => [...(other.hears.get('storage') ?? [])].forEach((h) => h(e))))
}
/** The shell's events: to every window of the same program, the one that raised it too. */
const shellOf = (win: Win) => ({
  event: {
    listen: async (name: string, hear: HearShell) => {
      win.hearsShell.set(name, [...(win.hearsShell.get(name) ?? []), hear])
      return () => {}
    },
    emit: async (name: string, payload: unknown) => {
      for (const w of windows) if (w.program === win.program) deliver(() => within(w, () => w.hearsShell.get(name)?.forEach((h) => h({ payload }))))
    },
  },
})

async function openWindow(program = disk, { drivesAnother = false, whileOpening = () => {} } = {}): Promise<Win> {
  vi.resetModules()
  vi.doMock('../api', apiOf(program))
  const win = { program, hears: new Map<string, Set<Hear>>(), hearsShell: new Map<string, HearShell[]>() } as Win
  if (road === 'the app') win.shell = shellOf(win)
  acting = win
  const m = await modules()
  win.do = (act) => within(win, () => act(m))
  win.close = () => m.store.__resetDurableForTest()
  opened.push(win)
  windows.push(win)
  m.link.linkProgramWindows()
  m.store.setRemoteStation(drivesAnother)
  const loading = m.store.loadDurable()
  whileOpening()
  await loading
  acting = null
  win.save = () => m.store.flushDurable()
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
  road = 'the app'
  held = null
  Object.defineProperty(window, '__TAURI__', { configurable: true, get: () => acting?.shell })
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
    const same = this.getItem(key) === value
    real.setItem.call(this, key, value)
    if (!same) wrote(key, value)
  })
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key: string) {
    real.removeItem.call(this, key)
    wrote(key, null)
  })
})

afterEach(() => {
  for (const w of opened.splice(0)) w.close()
  vi.restoreAllMocks()
  vi.doUnmock('../api')
  Reflect.deleteProperty(window, '__TAURI__')
})

const MEM = 'nexus.memory.bank.v2'
const names = (w: Win) => w.do((m) => m.memories.memoriesStore.get().memories.map((x) => x.name))
const onDisk = () => (JSON.parse(disk.file[MEM]).memories as { name: string }[]).map((x) => x.name)
const addMemory = (m: Modules, name: string, rxMhz: number) => m.memories.memoriesStore.update((b) => m.memories.addMemory(b, { name, rxMhz, mode: 'FM', id: name }))
const add = (w: Win, name: string, rxMhz: number) => w.do((m) => addMemory(m, name, rxMhz))

/** Main and a pop-out, both opened on a bank of two channels saved on an earlier day. */
async function twoOnMemories(): Promise<[Win, Win]> {
  const first = await openWindow()
  add(first, 'Hill', 146.94)
  add(first, 'Lake', 147.12)
  await first.save()
  windows = []
  return [await openWindow(), await openWindow()]
}

describe.each(ROADS)('memories changed in two windows of %s', (where) => {
  beforeEach(() => void (road = where))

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
  ['contest stars', (m, x) => m.calendar.starContest(x, true), (m) => [...m.calendar.starredContests()]],
]
it('a star set in another window is told to every screen of this one that draws the birds', async () => {
  const main = await openWindow()
  const popped = await openWindow()
  const told = vi.fn()
  within(main, () => window.addEventListener('nexus:satchase-changed', told))
  popped.do((m) => m.sats.toggleSatChasing('RS-44'))
  expect(told).toHaveBeenCalled()
})

describe.each(ROADS.flatMap((where) => LISTS.map((list) => [where, ...list] as const)))('%s: %s changed in two windows', (where, _name, change, read) => {
  beforeEach(() => void (road = where))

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

describe.each(ROADS)('what another window of %s writes', (where) => {
  beforeEach(() => void (road = where))

  it('reaches every window, a third one too', async () => {
    const all = [await openWindow(), await openWindow(), await openWindow()]
    for (const [i, w] of all.entries()) {
      add(w, `M${i}`, 145.11 + i)
      await w.save()
    }
    add(all[0], 'Last', 146.5)
    await all[0].save()
    expect(all.map(names)).toEqual(all.map(() => ['M0', 'M1', 'M2', 'Last']))
    expect(onDisk()).toEqual(['M0', 'M1', 'M2', 'Last'])
  })

  it('is taken over as removed when it was removed', async () => {
    disk.file = { 'nexus.watchlist': '[{"id":"a","kind":"call","value":"K1ABC"}]' }
    const [main, popped] = [await openWindow(), await openWindow()]
    const list = () => main.do((m) => m.store.durableGet('nexus.watchlist'))
    expect(list()).toContain('K1ABC')
    popped.do((m) => m.store.durableRemove('nexus.watchlist'))
    expect(list()).toBeNull()
  })

  it("is not taken for the station's on a computer that drives another station", async () => {
    disk.file = { [MEM]: JSON.stringify({ version: 2, memories: [], groups: [] }), 'nexus.boards.library': '{"v":2,"homes":{}}' }
    const driving = await openWindow(disk, { drivesAnother: true })
    const here = await openWindow()
    add(here, 'Mine', 145.11)
    expect(names(driving)).toEqual([])
    // A list that stays on this computer does follow.
    here.do((m) => m.store.durableSet('nexus.boards.library', '{"v":2,"homes":{"phone":{}}}'))
    expect(driving.do((m) => m.store.durableGet('nexus.boards.library'))).toContain('phone')
  })
})

it('a window of the app that cannot hear its own program takes nothing over', async () => {
  const main = await openWindow()
  add(main, 'Hill', 146.94)
  await main.save()
  const deaf = await openWindow()
  // The shell's event is not there for it; the browser's is, and could be any program's.
  deaf.shell = {}
  deaf.hearsShell.clear()
  add(main, 'Lake', 147.12)
  expect(names(deaf)).toEqual(['Hill'])
})

const MEMORIES: (typeof LISTS)[number] = [
  'memories',
  (m, x) => addMemory(m, x, 145 + x.charCodeAt(0) / 100),
  (m) => m.memories.memoriesStore.get().memories.map((x) => x.name),
]
describe.each([MEMORIES, ...LISTS])('%s in two windows of the app', (_name, change, read) => {
  it('is the same in both, whichever event comes first', async () => {
    const [main, popped] = [await openWindow(), await openWindow()]
    expect(main.do(read)).toEqual([]) // read before the change, so a copy kept by the screen would be old
    held = []
    popped.do((m) => change(m, 'A1A'))
    // The screen reads again after each of them.
    const seen = held.splice(0).reverse().map((arrive) => (arrive(), main.do(read)))
    expect(seen[seen.length - 1]).toEqual(['A1A'])
  })

  it('a window is not set back by its own earlier change', async () => {
    const [main, popped] = [await openWindow(), await openWindow()]
    held = []
    main.do((m) => change(m, 'A1A'))
    main.do((m) => change(m, 'B2B'))
    const [first, ...rest] = held.splice(0)
    first()
    expect(main.do(read)).toEqual(['A1A', 'B2B'])
    for (const arrive of rest) arrive()
    expect([main.do(read), popped.do(read)]).toEqual([['A1A', 'B2B'], ['A1A', 'B2B']])
  })

  it('the same list saved again is told to nobody, so two windows never answer each other for ever', async () => {
    const main = await openWindow()
    await openWindow()
    main.do((m) => change(m, 'A1A'))
    held = []
    main.do((m) => {
      for (const [key, value] of Object.entries({ ...localStorage })) m.store.durableSet(key, value)
    })
    expect(held).toEqual([])
  })

  it('is read from the browser storage while the file cannot be read', async () => {
    const main = await openWindow()
    main.do((m) => change(m, 'A1A'))
    expect((await openWindow({ file: {}, full: false, unreadable: true })).do(read)).toEqual(['A1A'])
  })

  it('a change made while another window opens is there', async () => {
    const main = await openWindow()
    main.do((m) => change(m, 'A1A'))
    await main.save()
    const popped = await openWindow(disk, { whileOpening: () => main.do((m) => change(m, 'B2B')) })
    expect(popped.do(read)).toEqual(['A1A', 'B2B'])
  })
})

describe.each([MEMORIES, ...LISTS])('%s of two programs, the station and a radio window', (_name, change, read) => {
  /** Each opened on a list of its own saved on an earlier day, in two windows each. */
  async function twoPrograms() {
    const radio: Program = { file: {}, full: false }
    const open: Win[][] = []
    for (const [program, mine] of [[disk, ['A1A', 'B2B']], [radio, ['X7X', 'Y8Y', 'Z9Z']]] as const) {
      localStorage.clear()
      windows = []
      const before = await openWindow(program)
      for (const x of mine) before.do((m) => change(m, x))
      await before.save()
      windows = []
      open.push([await openWindow(program), await openWindow(program)])
    }
    windows = open.flat()
    const lists = () => open.map(([main, popped]) => [main.do(read), popped.do(read)])
    const files = async () => {
      windows = []
      return [(await openWindow(disk)).do(read), (await openWindow(radio)).do(read)]
    }
    return { station: open[0], radio: open[1], lists, files }
  }
  const same = (x: string[]) => [x, x]

  it('each keeps its own, whichever changes first', async () => {
    const { station, radio, lists, files } = await twoPrograms()
    const a = ['A1A', 'B2B']
    const b = ['X7X', 'Y8Y', 'Z9Z']
    expect(lists()).toEqual([same(a), same(b)])
    for (const [by, mine, x] of [[station[0], a, 'C3C'], [radio[1], b, 'W6W'], [radio[0], b, 'V5V'], [station[1], a, 'D4D']] as const) {
      by.do((m) => change(m, x))
      mine.push(x)
      expect(lists()).toEqual([same(a), same(b)])
      await by.save()
    }
    expect(await files()).toEqual([a, b])
  })

  it('each keeps its own when both write at the same moment', async () => {
    const { station, radio, lists, files } = await twoPrograms()
    held = []
    station[0].do((m) => change(m, 'C3C'))
    radio[0].do((m) => change(m, 'W6W'))
    station[0].do((m) => change(m, 'D4D'))
    for (const arrive of held.splice(0)) arrive()
    held = null
    const [a, b] = [['A1A', 'B2B', 'C3C', 'D4D'], ['X7X', 'Y8Y', 'Z9Z', 'W6W']]
    expect(lists()).toEqual([same(a), same(b)])
    await Promise.all([station[0].save(), radio[0].save()])
    expect(await files()).toEqual([a, b])
  })

  it('a change at the station while a radio window opens is not taken for its own', async () => {
    const { station, radio } = await twoPrograms()
    const late = await openWindow(radio[0].program, { whileOpening: () => station[0].do((m) => change(m, 'C3C')) })
    expect(late.do(read)).toEqual(['X7X', 'Y8Y', 'Z9Z'])
    late.do((m) => change(m, 'W6W'))
    expect(late.do(read)).toEqual(['X7X', 'Y8Y', 'Z9Z', 'W6W'])
  })

  it('a radio window with none of its own yet does not get the other one', async () => {
    const radio: Program = { file: { 'nexus.navOrder': '[]' }, full: false }
    const [station, other] = [await openWindow(), await openWindow(radio)]
    station.do((m) => change(m, 'A1A'))
    expect(other.do(read)).toEqual([])
    other.do((m) => change(m, 'X7X'))
    expect([station.do(read), other.do(read)]).toEqual([['A1A'], ['X7X']])
  })
})
