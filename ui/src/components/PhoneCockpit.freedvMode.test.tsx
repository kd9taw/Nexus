// @vitest-environment jsdom
//
// FREEDV AS A MODE OF THE PHONE SCREEN, against the REAL panel record (`usePanelLayout(PHONE_PANELS)`, as App builds
// it): what the mode shows, what it writes, and that a station without it leaves the screen exactly as it was.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { PhoneCockpit } from './PhoneCockpit'
import { PHONE_PANELS, panelStorageKey, usePanelLayout } from '../features/panelState'
import { freedvStates, idleFreedv } from './freedvNative.testkit'
import { ShellSlotHost } from '../shell/shellSlots'
import { PHONE_SIMPLE_BOARD } from '../features/widgets/radio/radioBoards'
import { __resetBoardHostForTests, boardLibraryState, changeBoardLibrary, showBoard } from '../features/widgets/boardHost'
import { boardHas } from '../features/boards/boardEdit'
import type { Board } from '../features/boards/boardSchema'
import { pushToast } from '../toast'
import * as realApi from '../api'
import type { FreedvActions } from '../features/freedvNative'
import type { AppSnapshot, FreedvNative } from '../types'

vi.setConfig({ testTimeout: 15_000 })

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))

const scope = vi.hoisted(() => ({ freedv: undefined as unknown }))
vi.mock('./PhoneScope', () => ({
  PhoneScope: ({ freedv }: { freedv?: unknown }) => {
    scope.freedv = freedv
    return <div data-testid="scope-stub" />
  },
}))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./VoiceKeyer', () => ({ VoiceKeyer: () => <div data-testid="vk-stub" /> }))
const logStrip = vi.hoisted(() => ({ work: [] as Array<{ call: string } | null | undefined> }))
vi.mock('./LogEntry', () => ({
  LogEntry: ({ pendingWork, mode }: { pendingWork?: { call: string } | null; mode?: string }) => {
    logStrip.work.push(pendingWork)
    return <div data-testid="log-stub">{`${pendingWork?.call ?? ''}|${mode ?? ''}`}</div>
  },
}))
vi.mock('../remote-web/RemoteRecall', () => ({ RemoteRecallEntry: () => <div data-testid="recall-stub" /> }))
const spotDialog = vi.hoisted(() => ({ comment: undefined as string | undefined }))
vi.mock('./SpotDialog', () => ({ SpotDialog: ({ defaultComment }: { defaultComment?: string }) => ((spotDialog.comment = defaultComment), null) }))

const api = realApi as unknown as Record<string, ReturnType<typeof vi.fn>>
/** jsdom has no ResizeObserver; the region and its dividers each register one. */
beforeEach(() => {
  const live = new Set<() => void>()
  globalThis.ResizeObserver = class {
    cb: () => void
    constructor(cb: () => void) {
      this.cb = cb
      live.add(cb)
    }
    observe() {}
    disconnect() {
      live.delete(this.cb)
    }
    unobserve() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  for (const f of Object.values(api)) if (vi.isMockFunction(f)) f.mockClear()
})

function makeSnap(band = '20m', dialMhz = 14.25): AppSnapshot {
  return {
    mycall: 'KD9TAW',
    mygrid: 'EN52',
    radio: {
      dialMhz,
      band,
      catOk: true,
      sideband: 'USB',
      sidebandOverride: null,
      rigMode: 'USB',
      transmitting: false,
      txEnabled: true,
      txAllowed: true,
      qsoRecording: false,
      rfPower: null,
      micGain: null,
      nrLevel: null,
      agc: null,
      nb: null,
      nr: null,
      notch: null,
      comp: null,
      vox: null,
      filterWidthHz: null,
      splitTxMhz: null,
      smeterDb: null,
      rxLevel: 0,
      phoneSegLo: null,
      phoneSegHi: null,
    },
  } as unknown as AppSnapshot
}

const NOW = () => Math.floor(Date.now() / 1000)
/** What App would pass once the station answers these. */
const actions = {
  select: vi.fn(async () => {}),
  setSquelch: vi.fn(async () => {}),
  setHearBand: vi.fn(async () => {}),
  turnSpeakerOn: vi.fn(async () => {}),
  startAgain: vi.fn(async () => {}),
}

interface Shown {
  native?: Partial<FreedvNative> | null
  radio?: Record<string, unknown>
  asks?: FreedvActions | null
  framed?: boolean
  offered?: boolean
}
/** The cockpit with the REAL panel record, as App passes it on the desktop. */
function Live({ native = null, radio = {}, asks = actions, framed = false, offered = true }: Shown) {
  const panels = usePanelLayout(PHONE_PANELS)
  const base = makeSnap()
  const snap = { ...base, radio: { ...base.radio, ...radio }, ...(native ? { freedvNative: { ...idleFreedv(NOW()), ...native } } : {}) } as AppSnapshot
  return (
    <>
      <ShellSlotHost name="boardTools" className="shell-group board-tools" />
      <PhoneCockpit snap={snap} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panels} freedvPane={offered} freedvActions={asks ?? undefined} framed={framed} />
    </>
  )
}
const PHONE_KEY = panelStorageKey('phone')
const pane = () => document.querySelector<HTMLElement>('[data-pane="freedv"]')
const nativePane = () => screen.queryByTestId('freedv-native')
const modeButton = (name: string) => screen.getAllByRole('button', { name }).find((b) => b.classList.contains('ph-mode-btn')) as HTMLButtonElement
const log = () => screen.getByTestId('log-stub').textContent
/** The screen's HTML with React's generated ids made alike. */
const html = (c: HTMLElement) => c.innerHTML.replace(/[:_«]r[0-9a-z]+[:_»]/g, 'ID')
function openMenu() {
  const btn = screen.getByRole('button', { name: /Panels/ })
  if (btn.getAttribute('aria-expanded') !== 'true') fireEvent.click(btn)
  return screen.getByRole('group', { name: /panels on this screen/i })
}
const TRANSMIT = ['setPtt', 'setTune', 'setTxEnabled', 'haltTx', 'playVoiceMessage', 'stopVoice'] as const
beforeEach(() => {
  logStrip.work.length = 0
  scope.freedv = undefined
  for (const f of Object.values(actions)) f.mockClear()
})

describe.each([false, true])('without FreeDV in the station the Phone screen is exactly as it was (board frame: %s)', (framed) => {
  it('no state from the station, or no way to ask for it, or a host that does not offer it: the same DOM, byte for byte', () => {
    const plain = render(<Live framed={framed} asks={null} />)
    const was = html(plain.container)
    // Five modes in the group's own class, and FreeDV nowhere: the comparisons below hold the other cases to this one.
    expect([...plain.container.querySelectorAll('.ph-mode-pick')].map((g) => [g.className, g.children.length])).toEqual([['ph-mode-pick', 5]])
    expect(plain.container.textContent).not.toMatch(/FreeDV|RADEV2/)
    cleanup()
    localStorage.clear()
    for (const props of [{ native: null }, { native: {}, asks: null }] as Shown[]) {
      const now = render(<Live framed={framed} {...{ asks: actions, ...props }} />)
      expect(html(now.container)).toBe(was)
      cleanup()
      localStorage.clear()
    }
    // The control: with both, it is another screen.
    const on = render(<Live framed={framed} native={{}} />)
    expect(html(on.container)).not.toBe(was)
    cleanup()
    localStorage.clear()
    const remote = render(<Live framed={framed} native={{}} offered={false} />)
    expect(remote.container.textContent).not.toMatch(/FreeDV|RADEV2/)
  })
})

describe.each([false, true])('FreeDV as a mode (board frame: %s)', (framed) => {
  it('its pane is there in FreeDV with a fresh record, gone in SSB, and the stored Panels record is byte for byte what it was', () => {
    const rendered = render(<Live framed={framed} native={{ selected: false }} />)
    expect(pane(), 'SSB, fresh record').toBeNull()
    const before = localStorage.getItem(PHONE_KEY)
    rendered.rerender(<Live framed={framed} native={{}} />)
    expect(nativePane(), 'FreeDV, fresh record').not.toBeNull()
    rendered.rerender(<Live framed={framed} native={{ selected: false }} />)
    expect(pane(), 'SSB again').toBeNull()
    expect(localStorage.getItem(PHONE_KEY)).toBe(before)
  })

  it('a record of the operator’s own is not touched either, and its ticked FreeDV pane is FreeDV’s own app again in SSB', () => {
    const own = JSON.stringify({ v: 1, state: { freedv: 'docked', needed: 'removed' }, share: {} })
    localStorage.setItem(PHONE_KEY, own)
    const rendered = render(<Live framed={framed} native={{}} />)
    expect(nativePane()).not.toBeNull()
    rendered.rerender(<Live framed={framed} native={{ selected: false }} />)
    expect(nativePane()).toBeNull()
    expect(localStorage.getItem(PHONE_KEY)).toBe(own)
  })

  it('closed there it stays closed, ⊞ Panels brings it back, and neither writes the Panels record', () => {
    const rendered = render(<Live framed={framed} native={{}} />)
    const before = localStorage.getItem(PHONE_KEY)
    fireEvent.click(within(pane()!).getByRole('button', { name: 'Hide RADEV2' }))
    expect(pane()).toBeNull()
    rendered.unmount()
    render(<Live framed={framed} native={{}} />)
    expect(pane(), 'closed is remembered').toBeNull()
    const box = within(openMenu()).getByRole('checkbox', { name: /^RADEV2$/ }) as HTMLInputElement
    expect(box.checked).toBe(false)
    fireEvent.click(box)
    expect(nativePane()).not.toBeNull()
    expect(localStorage.getItem(PHONE_KEY)).toBe(before)
  })

  it('a click on a heard call fills the call; the log line says FREEDV; nothing is logged, tuned or sent', () => {
    render(<Live framed={framed} native={freedvStates(NOW())['call heard']} />)
    expect(log()).toBe('|FREEDV')
    fireEvent.click(within(pane()!).getByRole('button', { name: 'VE3XYZ' }))
    expect(log()).toBe('VE3XYZ|FREEDV')
    for (const name of [...TRANSMIT, 'setFrequency'] as const) expect(api[name], name).not.toHaveBeenCalled()
  })

  it('the log line follows the mode of the moment: a call taken in RADEV2 and logged after a change to USB is a voice contact', () => {
    const native = freedvStates(NOW())['call heard']
    const { rerender } = render(<Live framed={framed} native={native} />)
    fireEvent.click(within(pane()!).getByRole('button', { name: 'VE3XYZ' }))
    rerender(<Live framed={framed} native={{ ...native, selected: false }} />)
    expect(log()).toBe('VE3XYZ|USB')
  })

  it('no button of the pane, in any state, asks for anything on the transmitter', () => {
    let clicked = 0
    for (const [name, over] of Object.entries(freedvStates(NOW()))) {
      render(<Live framed={framed} native={over} />)
      const root = nativePane()
      if (name === 'not in this build') {
        // Nothing is selected in a build without it; its pane is behind the ⊞ tick.
        cleanup()
        for (const f of TRANSMIT) api[f].mockClear()
        continue
      }
      expect(root, name).not.toBeNull()
      for (const b of within(root!).queryAllByRole('button')) {
        fireEvent.click(b)
        clicked++
      }
      for (const s of within(root!).queryAllByRole('slider')) fireEvent.change(s, { target: { value: '0' } })
      for (const f of TRANSMIT) expect(api[f], `${name}: ${f}`).not.toHaveBeenCalled()
      // Leaving the screen unkeys, as ever: that is the screen's, not the pane's.
      cleanup()
      for (const f of TRANSMIT) api[f].mockClear()
    }
    expect(clicked).toBeGreaterThan(60)
  })
})

describe('the mode button, the tag and the scope', () => {
  it('six buttons; FreeDV asks for it and is the one lit once it is the mode', () => {
    const rendered = render(<Live native={{ selected: false }} />)
    expect([...document.querySelectorAll('.ph-mode-six .ph-mode-btn')]).toHaveLength(6)
    fireEvent.click(modeButton('RADEV2'))
    expect(actions.select).toHaveBeenCalledWith(true)
    rendered.rerender(<Live native={{}} />)
    expect([...document.querySelectorAll('.ph-mode-six .ph-mode-btn.active')].map((b) => b.textContent)).toEqual(['RADEV2'])
  })

  it('the pane is named RADEV2, digital voice, its tab and ⊞ entry RADEV2; the log keeps FREEDV', () => {
    render(<Live framed native={{}} />)
    expect(pane()!.getAttribute('aria-label')).toBe('RADEV2 · digital voice')
    expect([...pane()!.querySelectorAll('.pane-title > span')].map((e) => e.textContent)).toEqual(['RADEV2', '· digital voice'])
    expect(within(openMenu()).getByRole('checkbox', { name: 'RADEV2' })).toBeTruthy()
    expect(document.querySelector('.radio-vfo-tag')!.textContent).toBe('RADEV2')
    expect(log()).toBe('|FREEDV')
    // Nothing else on the screen calls the mode FreeDV.
    const left = [...document.querySelectorAll('button, option, .radio-vfo-tag, [role="tab"], [role="status"]')].filter((e) => /FreeDV/.test(e.textContent ?? ''))
    expect(left.map((e) => e.textContent)).toEqual([])
  })

  it('keyed at the radio, by nothing of Nexus’s, the pane says what goes out and the scope drops the signal; in Tune, in SSB and unkeyed it does not', () => {
    const plain = 'Your radio is sending plain USB voice, not RADEV2.'
    const said = (radio: Record<string, unknown>, native: Partial<FreedvNative> = {}) => {
      const { container } = render(<Live framed native={{ ...freedvStates(NOW())['call heard'], refusal: 'notYet', ...native }} radio={radio} />)
      const out = [container.textContent!.includes(plain), (scope.freedv as { signalHz: number | null } | null)?.signalHz ?? null]
      cleanup()
      return out
    }
    expect(said({ rigKeyed: true })).toEqual([true, null])
    expect(said({ rigKeyed: false })).toEqual([false, 1465])
    expect(said({}), 'a radio that does not report its PTT').toEqual([false, 1465])
    expect(said({ rigKeyed: true, tuning: true, txBusyReason: 'Tune' })).toEqual([false, 1465])
    expect(said({ rigKeyed: true }, { selected: false })).toEqual([false, null])
    for (const f of TRANSMIT) if (f !== 'setPtt') expect(api[f], f).not.toHaveBeenCalled()
  })

  it('another mode is that one request: the station leaves RADEV2 by itself', async () => {
    render(<Live native={{}} />)
    for (const [name, mode] of [['FM', 'FM'], ['USB', 'USB'], ['AUTO', null]] as const) {
      api.setSidebandOverride.mockClear()
      fireEvent.click(name === 'AUTO' ? document.querySelector('.ph-mode-six .ph-mode-btn')! : modeButton(name))
      await new Promise((r) => setTimeout(r, 0))
      expect(api.setSidebandOverride.mock.calls, name).toEqual([[mode]])
    }
    expect(actions.select).not.toHaveBeenCalled()
  })

  it('the button says which sideband and which microphone, and so does PTT once it is the mode', () => {
    render(<Live native={{ selected: false }} />)
    expect(modeButton('RADEV2').title).toBe('RADEV2 digital voice: upper sideband on every band, your voice from the computer microphone')
    const mic = () => /You talk on .*$/.exec(document.querySelector<HTMLElement>('.ph-ptt')!.title)?.[0]
    expect(mic()).toBe("You talk on the rig's mic.")
    cleanup()
    render(<Live native={{}} />)
    expect(mic()).toBe('You talk on the computer microphone.')
    cleanup()
    render(<Live native={{}} radio={{ txEnabled: false }} />)
    expect(mic()).toBe('You talk on the computer microphone.')
  })

  it('with a satellite picked that only sends, the panel and the press blame the satellite and not the license', () => {
    render(<Live framed native={{ refusal: 'licence' }} radio={{ txAllowed: false, txSatReceiveOnly: true }} />)
    expect(pane()!.querySelector('[data-notice="refusal"]')!.textContent).toMatch(/^TX locked — the satellite you picked is receive only/)
    expect(document.querySelector<HTMLElement>('.ph-ptt')!.title).toMatch(/^TX locked — the satellite you picked is receive only/)
  })

  it('in a build without FreeDV the button is gray and says why', () => {
    render(<Live native={{ selected: false, helper: 'absent' }} />)
    const b = modeButton('RADEV2')
    expect(b.disabled).toBe(true)
    expect(b.title).toBe('RADEV2 is not part of this build of Nexus.')
  })

  it('the radio on the DATA side of upper sideband is no mode mismatch in FreeDV; lower sideband is', () => {
    const seen = (radio: Record<string, unknown>, native: Partial<FreedvNative>) => {
      render(<Live radio={radio} native={native} />)
      const n = document.querySelectorAll('.ph-mode-mismatch').length
      cleanup()
      return n
    }
    expect(seen({ rigMode: 'PKTUSB' }, {})).toBe(0)
    expect(seen({ rigMode: 'LSB' }, {})).toBe(1)
    expect(seen({ rigMode: 'PKTUSB' }, { selected: false }), 'SSB as before').toBe(1)
  })

  it('the scope gets the band, and the signal only while one is in sync', () => {
    const rendered = render(<Live native={{}} />)
    expect(scope.freedv).toEqual({ loHz: 750, centreHz: 1500, hiHz: 2250, signalHz: null })
    rendered.rerender(<Live native={freedvStates(NOW())['in sync']} />)
    expect(scope.freedv).toEqual({ loHz: 750, centreHz: 1500, hiHz: 2250, signalHz: 1465 })
    rendered.rerender(<Live native={{ selected: false }} />)
    expect(scope.freedv).toBeNull()
  })
})

describe('RADEV2 is the mode and its panel is not on the board: one line with a button', () => {
  const line = () => [...document.querySelectorAll<HTMLElement>('[role="status"]')].find((e) => e.textContent?.startsWith('RADEV2 panel is hidden')) ?? null
  const press = () => fireEvent.click(within(line()!).getByRole('button', { name: 'Show' }))
  const SIMPLE = PHONE_SIMPLE_BOARD.id
  /** A board of the operator's own on screen. */
  const ownBoard = (from: Board) => {
    changeBoardLibrary((l) => ({ ...l, homes: { ...l.homes, phone: { ...l.homes.phone, boards: [{ ...from, id: 'mine', name: 'Mine' }] } } }))
    showBoard('phone', 'mine')
  }
  beforeEach(() => __resetBoardHostForTests())
  afterEach(() => __resetBoardHostForTests())

  it('on the Simple board in RADEV2, and there only: not in SSB, not without FreeDV in the station', () => {
    showBoard('phone', SIMPLE)
    const rendered = render(<Live framed native={{}} />)
    expect(pane()).toBeNull()
    expect(line()).not.toBeNull()
    rendered.rerender(<Live framed native={{ selected: false }} />)
    expect(line(), 'SSB').toBeNull()
    rendered.rerender(<Live framed native={null} />)
    expect(line(), 'no FreeDV').toBeNull()
  })

  it('not while the pane is on the board: the factory board, and an own board where it is a tab behind another', () => {
    const rendered = render(<Live framed native={{}} />)
    expect(pane()).not.toBeNull()
    expect(line(), 'factory board').toBeNull()
    rendered.unmount()
    ownBoard(PHONE_SIMPLE_BOARD)
    const bare = render(<Live framed native={{}} />)
    expect(line(), 'own board without it').not.toBeNull()
    bare.unmount()
    __resetBoardHostForTests()
    localStorage.clear()
    const { md } = PHONE_SIMPLE_BOARD.layouts as Record<string, { cells: { items: { key: string; widget: string }[] }[] }>
    const tabbed = { ...md, cells: md.cells.map((c, i) => (i === 0 ? { ...c, items: [...c.items, { key: 'freedv', widget: 'freedv' }] } : c)) }
    ownBoard({ ...PHONE_SIMPLE_BOARD, layouts: { xs: tabbed, sm: tabbed, md: tabbed } } as unknown as Board)
    render(<Live framed native={{}} />)
    expect(screen.getByRole('tab', { name: 'RADEV2' }).getAttribute('aria-selected')).toBe('false')
    expect(line(), 'a tab behind another').toBeNull()
  })

  it('nothing changes the board until the press, and the press does what the tick in Panels does', () => {
    const after = (act: () => void) => {
      __resetBoardHostForTests()
      localStorage.clear()
      showBoard('phone', SIMPLE)
      render(<Live framed native={{}} />)
      expect(boardLibraryState().library.homes.phone?.boards ?? [], 'before').toEqual([])
      act()
      const boards = boardLibraryState().library.homes.phone?.boards ?? []
      expect(boards).toHaveLength(1)
      expect(boardHas(boards[0], 'freedv')).toBe(true)
      expect(line(), 'after').toBeNull()
      cleanup()
      return JSON.stringify({ ...boards[0], id: '' })
    }
    const byLine = after(press)
    const byTick = after(() => fireEvent.click(within(openMenu()).getByRole('checkbox', { name: 'RADEV2' })))
    expect(byLine).toBe(byTick)
    for (const name of TRANSMIT) if (name !== 'setPtt') expect(api[name], name).not.toHaveBeenCalled()
  })

  it('closed on the factory board it stands too, and the press opens the pane again with the Panels record untouched', () => {
    render(<Live framed native={{}} />)
    const before = localStorage.getItem(PHONE_KEY)
    fireEvent.click(within(pane()!).getByRole('button', { name: 'Hide RADEV2' }))
    press()
    expect(nativePane()).not.toBeNull()
    expect(line()).toBeNull()
    expect(localStorage.getItem(PHONE_KEY)).toBe(before)
  })
})

describe.each([false, true])('a press that RADEV2 refuses (board frame: %s)', (framed) => {
  const said = vi.mocked(pushToast)
  const NOT_FROM_HERE = 'RADEV2 sends only with PTT and the computer microphone at the station. To talk from here, choose USB or LSB.'
  const ptt = () => document.querySelector<HTMLElement>('.ph-ptt')!
  const asked = () => api.setPtt.mock.calls.map((c) => c[0])
  const words = () => said.mock.calls.map((c) => c[0])
  const space = (type: 'keyDown' | 'keyUp') => fireEvent[type](window, { code: 'Space', key: ' ' })
  beforeEach(() => {
    __resetBoardHostForTests()
    said.mockClear()
  })
  afterEach(() => __resetBoardHostForTests())
  const begin = (native: Partial<FreedvNative>, radio: Record<string, unknown> = {}) => {
    const view = render(<Live framed={framed} native={native} radio={radio} />)
    said.mockClear()
    api.setPtt.mockClear()
    api.setTxEnabled.mockClear()
    return view
  }
  const onAir = () => /ON AIR/.test(ptt().textContent ?? '') || ptt().getAttribute('aria-pressed') === 'true' || ptt().classList.contains('keyed')

  it('held: the reason, no ON AIR, no key to the radio; the release goes out', () => {
    begin({ refusal: 'notYet' })
    fireEvent.pointerDown(ptt())
    expect([words(), asked(), onAir()]).toEqual([[NOT_FROM_HERE], [], false])
    fireEvent.pointerUp(ptt())
    expect(asked()).toEqual([false])
  })

  it('Space: the same', () => {
    begin({ refusal: 'notYet' })
    space('keyDown')
    expect([words(), asked(), onAir()]).toEqual([[NOT_FROM_HERE], [], false])
    space('keyUp')
    expect(asked().filter(Boolean)).toEqual([])
  })

  it('with Lock on: every press is refused and says why, and none stays drawn as on the air', () => {
    begin({ refusal: 'notYet' })
    fireEvent.click(document.querySelector('.ph-lock input, input.ph-lock')!)
    for (let n = 1; n <= 2; n++) {
      fireEvent.pointerDown(ptt())
      fireEvent.pointerUp(ptt())
      expect([words().length, asked().filter(Boolean), onAir()], `press ${n}`).toEqual([n, [], false])
    }
  })

  it('with TX off: the reason, and TX stays off', () => {
    begin({ refusal: 'notYet' }, { txEnabled: false })
    fireEvent.pointerDown(ptt())
    expect(words()).toEqual([NOT_FROM_HERE])
    expect(api.setTxEnabled).not.toHaveBeenCalled()
  })

  it('an over that was on when RADEV2 came is let go of as ever', () => {
    const view = begin({ selected: false })
    fireEvent.pointerDown(ptt())
    expect([asked(), onAir()]).toEqual([[true], true])
    view.rerender(<Live framed={framed} native={{ refusal: 'notYet' }} />)
    fireEvent.pointerUp(ptt())
    expect([asked(), onAir()]).toEqual([[true, false], false])
  })

  it('each other reason is said and ends the press; none known, or SSB, and the press goes to the radio', () => {
    const talk = (native: Partial<FreedvNative>) => {
      begin(native)
      fireEvent.pointerDown(ptt())
      const out = [words(), asked()]
      cleanup()
      return out
    }
    expect(talk({ refusal: 'noMic' })).toEqual([['Cannot transmit: no microphone.'], []])
    expect(talk({ refusal: 'notRunning' })).toEqual([['Cannot transmit: RADEV2 is not running.'], []])
    expect(talk({ refusal: 'somethingNew' as FreedvNative['refusal'] })).toEqual([['The station refused it.'], []])
    expect(talk({ refusal: null })).toEqual([[], [true]])
    expect(talk({ refusal: 'notYet', selected: false }), 'SSB').toEqual([[], [true]])
  })

  it('with the panel not on the board as well', () => {
    showBoard('phone', PHONE_SIMPLE_BOARD.id)
    begin({ refusal: 'notYet' })
    fireEvent.pointerDown(ptt())
    expect([words(), asked()]).toEqual([[NOT_FROM_HERE], []])
  })
})

it('a spot from the Phone screen names RADEV2 in RADEV2, and the radio’s mode in SSB', () => {
  const comment = (native: Partial<FreedvNative>) => {
    render(<Live framed native={native} />)
    const got = spotDialog.comment
    cleanup()
    return got
  }
  expect(comment({})).toBe('RADEV2')
  expect(comment({ selected: false })).toBe('USB')
})
