// @vitest-environment jsdom
//
// SSTV REPLY INSET (picture-in-picture). A received picture goes into a corner of the reply, so
// the other station sees their own picture come back inside yours. One button on each gallery
// picture puts it in; the composer then says which picture is inset, lets the operator pick the
// corner, and takes it out again. jsdom draws nothing, so what is pinned here is the control path;
// the geometry is sstvInset.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act, cleanup, fireEvent, screen } from '@testing-library/react'
import { SstvView } from './SstvView'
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
