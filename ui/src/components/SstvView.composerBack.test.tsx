// @vitest-environment jsdom
//
// ✎ AND ⧉ BRING THE TRANSMIT PANE BACK (2026-12-28). Both put a gallery picture into the composer, and the composer is
// a pane that can be closed: with it closed the picture was loaded where nobody could see it, and the click seemed to
// do nothing. Each case runs the real panel record and the real board library, in the board frame and without it:
//   · a closed pane comes back by the ⊞ Panels tick's own way, with the picture DRAWN in it (its canvas is a new one)
//     and scrolled to once it is there; Send then sends that picture, never the one before it;
//   · a pane on screen is only scrolled to: nothing stored changes and no Undo step is made;
//   · a picture that cannot be loaded says why and brings no pane;
//   · no stop control moves, and none is any less operable.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../api', async (importOriginal) => (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>, failed: string) => {
    try {
      return await action()
    } catch {
      ;(await import('../toast')).pushToast(failed, 'error')
      return null
    }
  }),
}))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => null }))
vi.mock('./RotorStrip', () => ({ RotorStrip: () => null }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div /> }))

import { SstvView } from './SstvView'
import { sstvFramed, stopsOnScreen } from './stop-line.testkit'
import * as api from '../api'
import { pushToast } from '../toast'
import { t } from '../i18n'
import { SSTV_PANELS, usePanelLayout } from '../features/panelState'
import { __resetDurableForTest } from '../features/durableStore'
import { __resetBoardHostForTests, boardLibraryState } from '../features/widgets/boardHost'
import { widgetsOf } from '../features/boards/boardSchema'
import { moveWidget, removeWidget } from '../features/boards/boardEdit'
import { editOwnBoard } from './boardActions'
import type { AppSnapshot, SstvState } from '../types'

vi.setConfig({ testTimeout: 30_000 })

const snapOf = (over: Record<string, unknown> = {}, more: Record<string, unknown> = {}) =>
  ({
    mycall: 'KD9TAW',
    radio: { dialMhz: 14.23, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, tuning: false, txAllowed: true, operatingMode: 'phone', ...over },
    ...more,
  }) as unknown as AppSnapshot

const entry = (name: string) => ({ path: `/pics/${name}.png`, mode: 'Scottie 1', finishedUtc: '2026-11-08T12:00:00Z', freqMhz: 14.23, lines: 256, fskId: null })
const STATE = {
  armed: false, mode: null, linesDone: 0, linesTotal: 0, previewRgbBase64: null, previewWidth: 0, previewHeight: 0, hedrShiftHz: 0,
  health: { armed: false, audioPeak: 0, lastAudioUnix: null, drains: 0, visSeen: 0, lastVisUnix: null, unknownVis: 0, lastUnknownVisCode: null, lastUnknownVisUnix: null, images: 0, lastImageUnix: null, transmitting: false },
  sending: false, txMode: null, txProgress: 0, txElapsedSecs: 0, txTotalSecs: 0,
  gallery: [entry('p1'), entry('p2'), entry('broken')],
} as unknown as SstvState

/** Each picture is one flat grey, told by its file name, so what is drawn and what is sent can be read back. */
const GREY: Record<string, number> = { 'p1.png': 11, 'p2.png': 22 }
const w = window as unknown as { __TAURI_INTERNALS__?: { convertFileSrc: (p: string) => string } }
const realScroll = Element.prototype.scrollIntoView
let scrolled: Element[] = []

beforeEach(() => {
  localStorage.clear()
  __resetDurableForTest()
  __resetBoardHostForTests()
  vi.mocked(pushToast).mockClear()
  vi.mocked(api.getSstvState).mockReset().mockResolvedValue(STATE)
  vi.mocked(api.sstvAutoArm).mockReset().mockResolvedValue(STATE)
  vi.mocked(api.sstvSend).mockReset().mockResolvedValue(STATE)
  w.__TAURI_INTERNALS__ = { convertFileSrc: (p: string) => `asset://localhost${p}` }
  vi.stubGlobal('fetch', vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(8) })))
  vi.stubGlobal('createImageBitmap', async (f: File) => {
    if (!(f.name in GREY)) throw new Error('not a picture')
    return { width: 320, height: 256, grey: GREY[f.name] }
  })
  // A picture the decoder refuses is tried as an <img>, which fails too.
  vi.stubGlobal('Image', class { onerror: (() => void) | null = null; set src(_: string) { queueMicrotask(() => this.onerror?.()) } })
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
  // One context per canvas, as a real one has: a canvas that is mounted again is blank.
  const contexts = new WeakMap<HTMLCanvasElement, unknown>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!contexts.has(this)) {
      let grey = 0
      contexts.set(this, {
        clearRect: () => {}, save: () => {}, restore: () => {}, setTransform: () => {}, fillRect: () => {}, fillText: () => {}, strokeRect: () => {},
        measureText: () => ({ width: 10 }),
        drawImage: (img: { grey?: number }) => void (grey = grey || (img.grey ?? 0)),
        getImageData: (_x: number, _y: number, iw: number, ih: number) => ({ data: new Uint8ClampedArray(iw * ih * 4).fill(grey) }),
      })
    }
    return contexts.get(this) as CanvasRenderingContext2D
  } as unknown as HTMLCanvasElement['getContext'])
  scrolled = []
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this) }
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete w.__TAURI_INTERNALS__
  Element.prototype.scrollIntoView = realScroll
})

let canUndo = false
function Host({ framed, snap = snapOf() }: { framed: boolean; snap?: AppSnapshot }) {
  const panels = usePanelLayout(SSTV_PANELS)
  canUndo = panels.canUndo
  return <SstvView snap={snap} panels={panels} onSetTxEnabled={() => {}} framed={framed} />
}
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 5)) })
const show = async (framed: boolean, snap?: AppSnapshot) => { const r = render(<Host framed={framed} snap={snap} />); await settle(); return r }
const pane = () => document.querySelector<HTMLElement>('[data-pane="txcompose"]')
const button = (sel: string, name: string) => [...document.querySelectorAll<HTMLElement>('.sstv-thumb')].find((f) => f.querySelector(`img[src*="${name}"]`) ?? f.innerHTML.includes(name))!.querySelector<HTMLButtonElement>(sel)!
const press = async (sel: string, name = 'p1') => { fireEvent.click(button(sel, name)); await settle() }
const close = async () => { fireEvent.click(pane()!.querySelector<HTMLButtonElement>('button[aria-label^="Hide"]')!); await settle(); expect(pane(), 'the pane did not close').toBeNull() }
const send = () => screen.getByText('Send') as HTMLButtonElement
/** The grey of the picture Send hands to the radio. */
const sentGrey = async () => { fireEvent.click(send()); await settle(); return atob(vi.mocked(api.sstvSend).mock.calls.slice(-1)[0][0]).charCodeAt(0) }
/** The grey on the composer's canvas (0: blank). */
const drawn = () => (pane()!.querySelector('canvas') as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 1, 1).data[0]
const stored = () => JSON.stringify(Object.entries(localStorage).sort())
const own = () => boardLibraryState().library.homes.sstv?.boards ?? []
const said = () => vi.mocked(pushToast).mock.calls.map((c) => c[0])
/** Every stop control, the latch and Tune: which frame part holds it, and whether it is operable. */
const stops = () =>
  [...stopsOnScreen([...sstvFramed.stopControls, ['Stop TX', /^stop tx$/i], ['Tune', /^tune$/i]])].map(
    ([label, els]) => `${label}: ${els.map((e) => `${e.closest('.cockpit-txstrip') ? 'strip' : e.closest('.sstv-tx-bar') ? 'bar' : 'ELSEWHERE'}${e.disabled ? ' off' : ''}`).join(',')}`,
  )

const PEN = '.sstv-thumb-edit'
const INSET = '.sstv-thumb-inset'

describe.each([[true], [false]])('the board frame: %s', (framed) => {
  it('✕, then ✎: the pane is back with the new picture drawn in it, in view, and Send sends that one', async () => {
    await show(framed)
    await press(PEN, 'p1')
    expect(await sentGrey(), 'the first picture is not the one sent: the case is vacuous').toBe(11)
    await close()
    scrolled = []
    await press(PEN, 'p2')
    expect(pane(), 'the pane did not come back').not.toBeNull()
    expect(scrolled.some((e) => e.isConnected && pane()!.contains(e)), 'nothing scrolled to it').toBe(true)
    expect(pane()!.querySelector('.sstv-tx-preview')!.classList.contains('empty')).toBe(false)
    expect(drawn(), 'the preview is blank').toBe(22)
    expect(await sentGrey(), 'Send still held the picture before').toBe(22)
  })

  it('✕, then ⧉: the pane is back with the inset in it, in view', async () => {
    await show(framed)
    await close()
    await press(INSET)
    expect(pane()?.querySelector('.sstv-inset-hint'), 'the inset is not in the pane').not.toBeNull()
    expect(scrolled.some((e) => e.isConnected && pane()!.contains(e)), 'nothing scrolled to it').toBe(true)
  })

  it.each([[PEN], [INSET]])('closed in an earlier session, %s brings it back', async (sel) => {
    await show(framed)
    await close()
    cleanup()
    __resetDurableForTest()
    __resetBoardHostForTests()
    await show(framed)
    expect(pane(), 'the closed pane was not remembered: the case is vacuous').toBeNull()
    await press(sel)
    expect(pane()).not.toBeNull()
  })

  it('a pane on screen is only scrolled to: nothing stored changes, no Undo step', async () => {
    await show(framed)
    const before = stored()
    await press(PEN)
    await press(INSET)
    expect(scrolled.length).toBeGreaterThan(1)
    expect(stored()).toBe(before)
    expect(canUndo).toBe(false)
    expect(own()).toEqual([])
  })

  it('a picture that cannot be loaded says why and brings no pane', async () => {
    await show(framed)
    await close()
    const before = stored()
    vi.mocked(pushToast).mockClear()
    await press(PEN, 'broken')
    expect(said(), 'nothing was said').toHaveLength(1)
    expect(pane()).toBeNull()
    await press(INSET, 'broken')
    expect(said()).toHaveLength(2)
    vi.mocked(fetch).mockRejectedValue(new Error('gone'))
    await press(PEN, 'p1')
    expect(said()).toHaveLength(3)
    expect(pane()).toBeNull()
    expect(stored()).toBe(before)
  })

  it('no stop control, the latch or Tune moves or changes as the pane comes back', async () => {
    await show(framed)
    const before = stops()
    expect(before).toEqual(['Stop: bar off', 'TX-enable latch: strip', 'Stop TX: strip', 'Tune: strip'])
    await close()
    await press(PEN)
    expect(pane()).not.toBeNull()
    expect(stops()).toEqual(before)
  })

  it('closed and brought back by any door, the preview shows the loaded picture again', async () => {
    await show(framed)
    await press(PEN, 'p1')
    await close()
    await press(INSET, 'p2')
    expect(drawn(), 'the preview is blank').toBe(11)
    expect(await sentGrey()).toBe(11)
  })

  it('two quick clicks: the last picture wins, and the pane comes back once', async () => {
    await show(framed)
    await close()
    const boards = own().length
    vi.mocked(pushToast).mockClear()
    fireEvent.click(button(PEN, 'p1'))
    fireEvent.click(button(PEN, 'p2'))
    fireEvent.click(button(INSET, 'p1'))
    await settle()
    expect(document.querySelectorAll('[data-pane="txcompose"]')).toHaveLength(1)
    expect(own()).toHaveLength(boards)
    expect(said(), 'the picture that was passed over was called a failure').toEqual([])
    expect(await sentGrey()).toBe(22)
  })
})

describe('in the board frame', () => {
  it.each([
    ['on the air', snapOf({ transmitting: true })],
    ['in a running contest', snapOf({}, { fieldDay: { running: true } })],
  ])('%s the pane comes back too: it stands under the transmit strip, never above it', async (_name, snap) => {
    await show(true)
    await close()
    cleanup()
    await show(true, snap)
    await press(PEN)
    expect(pane(), 'the pane did not come back').not.toBeNull()
    expect(pane()!.closest('.board-canvas')).not.toBeNull()
  })

  it('hidden in the window’s own record under the factory board, it comes back as the ⊞ tick brings it: one board of the operator’s own', async () => {
    await show(false)
    await close()
    cleanup()
    await show(true)
    expect(pane()).toBeNull()
    await press(PEN)
    await press(INSET)
    expect(pane()).not.toBeNull()
    expect(own().map(widgetsOf).map((x) => x.includes('sstvComposer'))).toEqual([true])
  })

  it('the strip’s button still shows and hides the large TX meters on a board of the operator’s own', async () => {
    await show(true)
    await close()
    const meters = () => document.querySelector('[data-pane="txMetersPane"]') != null
    const toggle = async () => { fireEvent.click(document.querySelector('.txmeters-pane-toggle')!); await settle(); return meters() }
    const first = meters()
    expect([await toggle(), await toggle()]).toEqual([!first, first])
  })

  it('a tab behind another is turned to, and the board is not written', async () => {
    await show(true)
    await close()
    await press(PEN)
    act(() => {
      for (const tier of ['xs', 'sm', 'md'] as const)
        editOwnBoard('sstv', own()[0].id, (b, ctx) => moveWidget(b, 'sstvComposer', { to: 'tab', anchor: 'sstvReceive' }, ctx, tier))
    })
    await settle()
    const behind = () => pane()!.closest('[role="tabpanel"]')?.hasAttribute('hidden')
    expect(behind(), 'the composer is not a tab behind another: the case is vacuous').toBe(true)
    const library = JSON.stringify(own())
    await press(PEN, 'broken')
    expect(behind(), 'a picture that failed turned the tab').toBe(true)
    expect(said().slice(-1), 'its reason stands behind the tab, unsaid').toEqual([pane()!.querySelector('.sstv-tx-notice.error')!.textContent])
    await press(PEN, 'p2')
    expect(behind()).toBe(false)
    expect(JSON.stringify(own())).toBe(library)
  })

  it('where the board cannot be changed (a newer Nexus saved the boards meanwhile), one line says so', async () => {
    await show(false)
    await close()
    cleanup()
    await show(true)
    await press(PEN)
    act(() => void editOwnBoard('sstv', own()[0].id, (b, ctx) => removeWidget(b, 'sstvComposer', ctx)))
    await settle()
    expect(pane()).toBeNull()
    const key = Object.keys(localStorage).find((k) => localStorage.getItem(k)!.includes('sstvGallery'))!
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), v: 99 }))
    __resetDurableForTest()
    vi.mocked(pushToast).mockClear()
    await press(PEN)
    expect(pane()).toBeNull()
    expect(said()).toEqual([t('boards.toast.exportFailed')])
  })
})
