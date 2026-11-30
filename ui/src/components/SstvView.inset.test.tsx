// @vitest-environment jsdom
//
// SSTV REPLY INSET (picture-in-picture). A received picture goes into a corner of the reply, so
// the other station sees their own picture come back inside yours. One button on each gallery
// picture puts it in; the composer then says which picture is inset, lets the operator pick the
// corner, and takes it out again. jsdom draws nothing, so what is pinned here is the control path;
// the geometry is sstvInset.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { SstvView } from './SstvView'
import { plateFor } from '../sstvIdOverlay'
import { insetRect } from '../sstvInset'
import * as api from '../api'
import type { AppSnapshot, SstvHealth, SstvState } from '../types'

vi.setConfig({ testTimeout: 15_000 })

vi.mock('./PhoneScope', () => ({ PhoneScope: () => null }))
vi.mock('./Waterfall', () => ({ Waterfall: () => null }))
vi.mock('./RotorStrip', () => ({ RotorStrip: () => null }))
vi.mock('../api', () => ({
  getSstvState: vi.fn(),
  sstvArm: vi.fn(),
  sstvAutoArm: vi.fn(),
  getLicensedBandPlan: vi.fn(async () => []),
  sstvSend: vi.fn(),
  sstvStop: vi.fn(),
  setOperatingMode: vi.fn(),
  setRfPower: vi.fn(async () => {}),
}))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))

const getSstvState = api.getSstvState as ReturnType<typeof vi.fn>

const snap = {
  radio: { dialMhz: 14.23, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, tuning: false, txAllowed: true },
} as unknown as AppSnapshot

const NO_HEALTH: SstvHealth = {
  armed: false, audioPeak: 0, lastAudioUnix: null, drains: 0, visSeen: 0, lastVisUnix: null, unknownVis: 0,
  lastUnknownVisCode: null, lastUnknownVisUnix: null, images: 0, lastImageUnix: null, transmitting: false,
}

const WITH_PICTURE: SstvState = {
  armed: false, mode: null, linesDone: 0, linesTotal: 0, previewRgbBase64: null, previewWidth: 0, previewHeight: 0,
  hedrShiftHz: 0, health: NO_HEALTH, sending: false, txMode: null, txProgress: 0, txElapsedSecs: 0, txTotalSecs: 0,
  gallery: [{ path: '/pics/f4cyh.png', mode: 'Scottie 1', finishedUtc: '2026-11-08T12:00:00Z', freqMhz: 14.23, lines: 256, fskId: 'F4CYH' }],
}

const w = window as unknown as { __TAURI_INTERNALS__?: { convertFileSrc: (p: string) => string } }
const g = globalThis as { createImageBitmap?: unknown }
let realFetch: typeof fetch
let realCib: unknown
const realScroll = Element.prototype.scrollIntoView

beforeEach(() => {
  getSstvState.mockReset().mockResolvedValue(WITH_PICTURE)
  ;(api.sstvAutoArm as ReturnType<typeof vi.fn>).mockReset().mockResolvedValue(WITH_PICTURE)
  w.__TAURI_INTERNALS__ = { convertFileSrc: (p: string) => `asset://localhost${p}` }
  realFetch = globalThis.fetch
  globalThis.fetch = vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(8) })) as unknown as typeof fetch
  realCib = g.createImageBitmap
  g.createImageBitmap = async () => ({ width: 320, height: 256 })
  // jsdom has no scrollIntoView; the inset scrolls the composer into view like ✎ does.
  Element.prototype.scrollIntoView = () => {}
})
afterEach(() => {
  cleanup()
  globalThis.fetch = realFetch
  g.createImageBitmap = realCib
  delete w.__TAURI_INTERNALS__
  Element.prototype.scrollIntoView = realScroll
})

async function renderView() {
  render(<SstvView snap={snap} />)
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 5))
  })
}

describe('SSTV reply inset', () => {
  it('each received picture offers to go into the reply, named for the station that sent it', async () => {
    await renderView()
    const btn = document.querySelector<HTMLButtonElement>('.sstv-thumb-inset')
    expect(btn, 'no inset button on the gallery picture').not.toBeNull()
    expect(btn!.getAttribute('aria-label')).toContain('F4CYH')
  })

  it('the inset shows in the composer with its corner and a way to take it out', async () => {
    await renderView()
    expect(document.querySelector('.sstv-inset-row'), 'inset row before any inset').toBeNull()
    fireEvent.click(document.querySelector<HTMLButtonElement>('.sstv-thumb-inset')!)
    await settle()
    const row = document.querySelector<HTMLElement>('.sstv-inset-row')
    expect(row, 'the composer does not show the inset').not.toBeNull()
    expect(row!.closest('[data-pane="txcompose"]'), 'the inset row is not in the composer').not.toBeNull()
    expect(row!.textContent).toContain('F4CYH')
    const corner = screen.getByRole('combobox', { name: 'Inset corner' }) as HTMLSelectElement
    // The ID plate sits top-left, so the inset starts in the opposite corner.
    expect(corner.value).toBe('br')
    fireEvent.change(corner, { target: { value: 'tr' } })
    expect((screen.getByRole('combobox', { name: 'Inset corner' }) as HTMLSelectElement).value).toBe('tr')
    fireEvent.click(screen.getByRole('button', { name: 'Remove inset' }))
    expect(document.querySelector('.sstv-inset-row')).toBeNull()
  })

  it('a picture that cannot be read is not inset, and says so', async () => {
    g.createImageBitmap = async () => ({ width: 0, height: 0 })
    await renderView()
    fireEvent.click(document.querySelector<HTMLButtonElement>('.sstv-thumb-inset')!)
    await settle()
    expect(document.querySelector('.sstv-inset-row')).toBeNull()
    const { pushToast } = await import('../toast')
    expect(pushToast).toHaveBeenCalledWith('Could not read that picture for the inset', 'error')
  })
})

// ---------------------------------------------------------------------------------------------
// THE IDENT AND THE INSET. "My picture already shows my callsign" takes the plate off, so the only
// identification is somewhere in the operator's own artwork, and the inset could be drawn over it.
// With an inset in the picture the plate is drawn anyway, after the inset, and the Send carries the
// same answer so the station burns in the same plate the preview shows.

const SNAP_CALL = { ...snap, mycall: 'KD9TAW' } as unknown as AppSnapshot
type Op = { op: 'fill' | 'image'; args: number[] }

/** A canvas that records fillRect and drawImage (destination rect) in order: the order is the contract. */
function installRecordingCanvas() {
  const ops: Op[] = []
  const ctx = {
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    fillStyle: '#000',
    globalAlpha: 1,
    imageSmoothingEnabled: false,
    fillRect(x: number, y: number, w: number, h: number) {
      ops.push({ op: 'fill', args: [x, y, w, h] })
    },
    drawImage(...a: unknown[]) {
      const n = a.slice(1) as number[]
      ops.push({ op: 'image', args: n.length === 8 ? n.slice(4) : n })
    },
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  return ops
}

const preview = () => document.querySelector('.sstv-tx-preview') as HTMLCanvasElement
const plateIndex = (ops: Op[]) => {
  const p = plateFor(preview().width, preview().height, 'KD9TAW')!
  return ops.findIndex((o) => o.op === 'fill' && o.args.join() === [p.x, p.y, p.w, p.h].join())
}
const insetIndex = (ops: Op[]) => {
  const r = insetRect(preview().width, preview().height, 320, 256, 'br')
  return ops.findIndex((o) => o.op === 'image' && o.args.join() === [r.x, r.y, r.w, r.h].join())
}

async function loadPicture() {
  const input = document.querySelector('input[type=file]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File([new Uint8Array([1, 2, 3])], 'card.png', { type: 'image/png' })] } })
  const send = (await screen.findByText('Send')) as HTMLButtonElement
  await waitFor(() => expect(send.disabled).toBe(false))
  return send
}

const sstvSend = api.sstvSend as ReturnType<typeof vi.fn>

describe('SSTV reply inset and the identification', () => {
  beforeEach(() => {
    sstvSend.mockReset().mockResolvedValue(WITH_PICTURE)
    // The tick is remembered per picture; each case starts from a picture never ticked.
    localStorage.clear()
  })
  afterEach(() => vi.restoreAllMocks())

  it('with "already shows my callsign" ticked, an inset brings the plate back, drawn after the inset, and the Send agrees', async () => {
    const ops = installRecordingCanvas()
    render(<SstvView snap={SNAP_CALL} />)
    const send = await loadPicture()
    expect(plateIndex(ops), 'positive control: the plate draws before the tick').toBeGreaterThanOrEqual(0)

    const affirm = screen.getByLabelText(/already shows my callsign/i) as HTMLInputElement
    ops.length = 0
    fireEvent.click(affirm)
    expect(affirm.checked).toBe(true)
    expect(plateIndex(ops), 'the tick alone takes the plate off').toBe(-1)

    ops.length = 0
    fireEvent.click(document.querySelector<HTMLButtonElement>('.sstv-thumb-inset')!)
    await settle()
    const inset = insetIndex(ops)
    const plate = plateIndex(ops)
    expect(inset, 'the inset was drawn').toBeGreaterThanOrEqual(0)
    expect(plate, 'the inset could cover the call in the artwork: the plate is drawn anyway').toBeGreaterThan(inset)
    expect(document.querySelector('.sstv-tx-id')!.textContent).toContain('top left')

    fireEvent.click(send)
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    // sstvSend(b64, w, h, mode, idCarried, overlayCalls): not carried, so the station burns the same plate in.
    expect(sstvSend.mock.calls[0][4]).toBe(false)
  })

  it('removing the inset gives the tick its word back', async () => {
    const ops = installRecordingCanvas()
    render(<SstvView snap={SNAP_CALL} />)
    const send = await loadPicture()
    const affirm = screen.getByLabelText(/already shows my callsign/i) as HTMLInputElement
    fireEvent.click(affirm)
    expect(affirm.checked).toBe(true)
    ops.length = 0
    fireEvent.click(document.querySelector<HTMLButtonElement>('.sstv-thumb-inset')!)
    await settle()
    expect(plateIndex(ops), 'positive control: the inset brought the plate').toBeGreaterThanOrEqual(0)
    ops.length = 0
    fireEvent.click(screen.getByRole('button', { name: 'Remove inset' }))
    expect(ops.length, 'the removal redrew').toBeGreaterThan(0)
    expect(plateIndex(ops)).toBe(-1)
    fireEvent.click(send)
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(sstvSend.mock.calls[0][4]).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------
// THE NEWEST CLICK WINS. Decoding a picture for the inset takes time; a Remove or another ⧉ in the
// meantime must not be undone by the older decode landing late. A picture let go is closed.

describe('SSTV reply inset: superseded decodes', () => {
  const TWO: SstvState = {
    ...WITH_PICTURE,
    gallery: [
      WITH_PICTURE.gallery[0],
      { path: '/pics/g0abc.png', mode: 'Scottie 1', finishedUtc: '2026-11-08T12:05:00Z', freqMhz: 14.23, lines: 256, fskId: 'G0ABC' },
    ],
  }
  type Bmp = { width: number; height: number; close: ReturnType<typeof vi.fn> }
  /** createImageBitmap answers held until released, in call order. */
  function heldDecodes() {
    const held: { bmp: Bmp; release: () => void }[] = []
    g.createImageBitmap = () =>
      new Promise((resolve) => {
        const bmp: Bmp = { width: 320, height: 256, close: vi.fn() }
        held.push({ bmp, release: () => resolve(bmp) })
      })
    return held
  }
  const insetButton = (call: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.sstv-thumb-inset')].find((b) => b.getAttribute('aria-label')!.includes(call))!
  const rowText = () => document.querySelector('.sstv-inset-row')?.textContent ?? null

  it('Remove while a decode is in flight keeps the inset removed, and the late picture is closed', async () => {
    getSstvState.mockResolvedValue(TWO)
    const held = heldDecodes()
    await renderView()
    fireEvent.click(insetButton('F4CYH'))
    await settle()
    held[0].release()
    await settle()
    expect(rowText()).toContain('F4CYH')
    fireEvent.click(insetButton('G0ABC'))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Remove inset' }))
    expect(held[0].bmp.close, 'the removed picture is closed').toHaveBeenCalled()
    held[1].release()
    await settle()
    expect(rowText(), 'the older decode brought the inset back').toBeNull()
    expect(held[1].bmp.close, 'a decode nobody wants any more is closed').toHaveBeenCalled()
  })

  it('two quick clicks land as the second, whatever order the decodes finish in', async () => {
    getSstvState.mockResolvedValue(TWO)
    const held = heldDecodes()
    await renderView()
    fireEvent.click(insetButton('F4CYH'))
    await settle()
    fireEvent.click(insetButton('G0ABC'))
    await settle()
    held[1].release()
    await settle()
    expect(rowText()).toContain('G0ABC')
    held[0].release()
    await settle()
    expect(rowText(), 'the first click landed over the second').toContain('G0ABC')
    expect(held[0].bmp.close).toHaveBeenCalled()
    expect(held[1].bmp.close).not.toHaveBeenCalled()
  })

  it('a replaced inset picture is closed', async () => {
    getSstvState.mockResolvedValue(TWO)
    const held = heldDecodes()
    await renderView()
    fireEvent.click(insetButton('F4CYH'))
    await settle()
    held[0].release()
    await settle()
    fireEvent.click(insetButton('G0ABC'))
    await settle()
    held[1].release()
    await settle()
    expect(rowText()).toContain('G0ABC')
    expect(held[0].bmp.close).toHaveBeenCalled()
  })
})
