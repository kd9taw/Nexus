// @vitest-environment jsdom
//
// THE SATELLITES WINDOW STOPS A TRANSMISSION (the pop-out, often on a second monitor with the keyboard in it). Its
// Stop TX, at the right end of its header line, and Esc each ask for the main window's halt (`halt_tx`), once a press:
// Esc from a text box, from a control that keeps the key to itself, and with the arm confirm open, which it closes on
// the same press. Neither ever stops the satellite TRACK, and the amber ■ stop never asks for the halt. The window is a
// document of its own that calls the station itself, so nothing here goes through the main window.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AppSnapshot } from './types'

const { push, NOW } = vi.hoisted(() => ({ push: { fn: null as ((s: AppSnapshot) => void) | null }, NOW: Math.floor(Date.now() / 1000) }))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers, APP_SNAPSHOT } = await import('./appCockpits.testkit')
  const pass = { name: 'RS-44', norad: 44909, aosUnix: NOW + 2400, losUnix: NOW + 3000, maxElDeg: 41, aosAzDeg: 205, losAzDeg: 38, status: 'alive', earn: null }
  return {
    ...auto,
    ...appApiAnswers(),
    subscribeSnapshot: vi.fn((fn: (s: AppSnapshot) => void) => {
      push.fn = fn
      return () => {}
    }),
    haltTx: vi.fn(async () => APP_SNAPSHOT),
    stopSatTrack: vi.fn(async () => null),
    getSatellites: vi.fn(async () => null),
    getSatPassNeeds: vi.fn(async () => [pass]),
    // Elements twenty days old: arming a pass asks first (the arm confirm, this window's dialog).
    getSatDetail: vi.fn(async () => ({ name: 'RS-44', norad: 44909, status: 'alive', transmitters: [], dataFetchedAt: null, pass, passTrack: [], elementAgeDays: 20 })),
    getSatTransponder: vi.fn(async () => null),
    getSatSked: vi.fn(async () => null),
    getSatTrackStatus: vi.fn(async () => ({
      name: 'RS-44', state: 'tracking', mode: 'rotor+doppler', dopplerDownlink: true, dopplerUplink: true, uplinkOffer: 'none', uplinkOfferMap: null,
      uplinkRadio: 'IC-9700', uplinkRadioId: 1, azDeg: 141, elDeg: 46, aosAzDeg: 100, maxElDeg: 45, satAzDeg: 143, satElDeg: 47, downlinkHz: 435_643_320,
      uplinkHz: 145_962_680, transponder: null, transponderIndex: null, inverting: false, offsetHz: 0, halfWidthHz: 0, elementAgeDays: 1.2,
      elementEpochUnix: NOW - 100_000, aosUnix: NOW - 300, losUnix: NOW + 300,
    })),
    qrzLookup: vi.fn(async () => null),
  }
})
vi.mock('./toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))

import { DetachedPanel } from './DetachedPanel'
import { haltTx, stopSatTrack } from './api'
import { APP_SNAPSHOT } from './appCockpits.testkit'
import { t } from './i18n'

vi.setConfig({ testTimeout: 15_000 })

const halts = () => vi.mocked(haltTx).mock.calls.length
const tracksStopped = () => vi.mocked(stopSatTrack).mock.calls.length
const esc = (on: Element) => act(() => void fireEvent.keyDown(on, { key: 'Escape' }))

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.sats.chasing', JSON.stringify(['RS-44']))
  vi.mocked(haltTx).mockClear()
  vi.mocked(stopSatTrack).mockClear()
})
afterEach(cleanup)

async function openWindow() {
  render(<DetachedPanel panel="sats" />)
  await waitFor(() => expect(push.fn).toBeTruthy())
  act(() => push.fn!({ ...APP_SNAPSHOT, radio: { ...APP_SNAPSHOT.radio, transmitting: true } } as unknown as AppSnapshot))
}

describe('the Satellites window', () => {
  it('Stop TX is at the right end of its header line, enabled, and one press asks for the halt once and leaves the track alone', async () => {
    await openWindow()
    const stop = screen.getByRole('button', { name: /^stop tx$/i }) as HTMLButtonElement
    expect(document.querySelector('.sats-head')!.lastElementChild!.contains(stop), 'Stop TX is not the header’s last item').toBe(true)
    expect(stop.dataset.stopControl).toBe('stop-tx')
    expect(stop.disabled).toBe(false)
    act(() => void fireEvent.click(stop))
    expect([halts(), tracksStopped()]).toEqual([1, 0])
  })

  it('…from the moment the window opens, before the station has answered anything', () => {
    push.fn = null
    render(<DetachedPanel panel="sats" />)
    const stop = screen.getByRole('button', { name: /^stop tx$/i }) as HTMLButtonElement
    expect(stop.disabled).toBe(false)
    act(() => void fireEvent.click(stop))
    expect(halts()).toBe(1)
  })

  it('the amber ■ stop stops the track and never asks for the halt', async () => {
    await openWindow()
    const stop = await waitFor(() => {
      const b = document.querySelector<HTMLButtonElement>('.sats-track-stop')
      expect(b, 'control: a track runs').not.toBeNull()
      return b!
    })
    await act(async () => void fireEvent.click(stop))
    expect([halts(), tracksStopped()]).toEqual([0, 1])
  })

  it('Esc asks for the same halt, once a press: on the page, in a text box, and on a control that keeps the key', async () => {
    await openWindow()
    esc(document.body)
    expect(halts(), 'Esc on the page').toBe(1)
    const box = document.querySelector<HTMLInputElement>('.sats-view input:not([type="checkbox"]):not([disabled])')
    expect(box, 'control: a text box in the window').not.toBeNull()
    box!.focus()
    esc(box!)
    expect(halts(), 'Esc in a text box').toBe(2)
    const button = document.querySelector<HTMLButtonElement>('.sats-view button:not([disabled])')!
    button.addEventListener('keydown', (e) => e.stopPropagation())
    esc(button)
    expect(halts(), 'Esc on a control that stops the key').toBe(3)
    act(() => void fireEvent.keyDown(document.body, { key: 'Enter' }))
    expect([halts(), tracksStopped()], 'any other key stops nothing, and Esc never stops the track').toEqual([3, 0])
  })

  it('Esc with the arm confirm open: the halt is asked for and the dialog closes, on the one press', async () => {
    await openWindow()
    const work = await waitFor(() => {
      const b = document.querySelector<HTMLButtonElement>('.sat-work, .sat-track')
      expect(b, 'control: a pass to work').not.toBeNull()
      return b!
    })
    await act(async () => void fireEvent.click(work))
    const dialog = await waitFor(() => screen.getByRole('dialog', { name: t('sat.armConfirm.title') }))
    esc(dialog)
    expect(halts()).toBe(1)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
