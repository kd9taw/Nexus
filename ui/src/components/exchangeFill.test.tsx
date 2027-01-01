// @vitest-environment jsdom
//
// "+ 1H WI" IN JS8, TEMPO AND SSTV (components/ExchangeFill): your contest exchange goes into the text, what was typed
// stays, and NOTHING IS SENT. "Nothing" is measured on the whole api: every function of it is a spy here, and after a
// press none has been called but the screens' own reads. Pressing Send afterwards is the control: the same spies see it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent, screen, waitFor } from '@testing-library/react'
import { Js8Cockpit } from './Js8Cockpit'
import { SstvView } from './SstvView'
import { TempoFrame } from './TempoFrame'
import * as api from '../api'
import { snap } from './stop-line.testkit'
import { js8State, sstvState } from './stop-line.api.testkit'
import { JS8_COMPOSE_DEFAULTS } from '../js8Compose'
import { overlayRect, preset73, presetCq, presetExchange, presetReply } from '../sstvOverlay'
import { plateFor } from '../sstvIdOverlay'
import { frameCount, MAX_FRAMES } from '../freetext'
import type { AppSnapshot, Settings } from '../types'

vi.setConfig({ testTimeout: 15_000 })

vi.mock('../api', async (importOriginal) => {
  const auto = (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>())
  return { ...auto, js8Composer: vi.fn(async () => null), js8LocatorRefusal: vi.fn(async () => null), js8WordCheck: vi.fn(async (w: string[]) => w.map(() => false)), js8TypeaheadState: vi.fn(async () => null) }
})
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()) }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./RotorStrip', () => ({ RotorStrip: () => null }))

/** What the screens ask by themselves, press or no press: reads, and JS8's word to the station that its box holds text. */
const READS = /^(get|read|js8Composer$|js8SelectCall$|js8WordCheck$|js8LocatorRefusal$|js8TypeaheadState$|askLog$|resolveEntity$)/
/** App's own way to TX On, which JS8 and SSTV are handed. */
const onSetTxEnabled = vi.fn()
const calls = () =>
  Object.entries({ ...api, onSetTxEnabled })
    .filter(([name, f]) => vi.isMockFunction(f) && !READS.test(name))
    .flatMap(([name, f]) => (f as unknown as ReturnType<typeof vi.fn>).mock.calls.map(() => name))
const clearCalls = () => Object.values({ ...api, onSetTxEnabled }).forEach((f) => vi.isMockFunction(f) && f.mockClear())

const withExchange = (exchange?: string) => ({ ...snap, chatCq: 'off', ...(exchange ? { contestExchange: exchange } : {}) }) as AppSnapshot
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() })
const fill = () => document.querySelector<HTMLButtonElement>('.exch-fill')
const press = async (b: Element | null) => { expect(b, 'the button is on screen').not.toBeNull(); await act(async () => { fireEvent.click(b!) }); await settle() }
const type = (el: HTMLInputElement, text: string, from = text.length, to = from) => {
  fireEvent.change(el, { target: { value: text } })
  el.setSelectionRange(from, to)
}

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

// ── JS8 ──
const js8 = async (exchange?: string, framed = true) => {
  const el = <Js8Cockpit snap={withExchange(exchange)} compose={JS8_COMPOSE_DEFAULTS} onSetTxEnabled={onSetTxEnabled} framed={framed} />
  const r = render(el)
  await settle()
  clearCalls()
  return r
}
const js8Box = () => document.querySelector<HTMLInputElement>('.js8-compose')!

// ── Tempo ──
const MACROS = { qso: ['RR73', '73'], chat: ['TNX', '73'], band: ['QRZ?'] } as unknown as Settings['macros']
const acts = { onSend: vi.fn(), onBroadcast: vi.fn(), onCallCq: vi.fn(), onSetTxEnabled: vi.fn(), onSetFrequency: vi.fn(), onSetTune: vi.fn(), onTierChange: vi.fn(), onToggleCqRun: vi.fn(), onResumeCqRun: vi.fn(), onToggleBeacon: vi.fn(), onSetTxLevel: vi.fn(), onAtuTune: vi.fn(), onSetHoldTxFreq: vi.fn(), onHaltTx: vi.fn() }
const tempoActs = () => Object.entries(acts).filter(([, f]) => f.mock.calls.length > 0).map(([n]) => n)
const tempo = async (exchange: string | undefined, peer: string | null) => {
  Object.values(acts).forEach((f) => f.mockClear())
  const r = render(<TempoFrame snap={withExchange(exchange)} active tier="TempoFast" bandPlan={[]} conversation={null} peer={peer} macros={MACROS} beaconOn={false}
    waterfall={<div className="waterfall-wrap" />} stations={<aside />} bandActivity={<aside />} {...acts} />)
  await settle()
  clearCalls()
  return r
}
const tempoBox = () => document.querySelector<HTMLInputElement>('.composer-input')!

// ── SSTV ──
const sstv = async (exchange?: string) => {
  const ctx = { clearRect() {}, drawImage() {}, save() {}, restore() {}, setTransform() {}, fillRect() {}, fillStyle: '', globalAlpha: 1, imageSmoothingEnabled: false,
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }) }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  vi.stubGlobal('Image', class { onload: (() => void) | null = null; naturalWidth = 120; naturalHeight = 90; width = 120; height = 90; set src(_v: string) { queueMicrotask(() => this.onload?.()) } })
  URL.createObjectURL = vi.fn(() => 'blob:mock')
  URL.revokeObjectURL = vi.fn()
  const r = render(<SstvView snap={withExchange(exchange)} onSetTxEnabled={onSetTxEnabled} />)
  await settle()
  const file = new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' })
  fireEvent.change(document.querySelector('input[type=file]') as HTMLInputElement, { target: { files: [file] } })
  await waitFor(() => expect(document.querySelector('.sstv-ov-presets')).not.toBeNull())
  clearCalls()
  return r
}
const pictureTexts = () => [...document.querySelectorAll<HTMLInputElement>('.sstv-ov-text')].map((i) => i.value)

describe('JS8: the exchange goes into the message box', () => {
  for (const framed of [true, false]) {
    it(`${framed ? 'in its board frame' : 'in the plain cockpit'}: into an empty box, sending nothing; Send then sends it (control)`, async () => {
      await js8('1H WI', framed)
      expect(fill()!.textContent).toBe('+ 1H WI')
      await press(fill())
      expect(js8Box().value).toBe('1H WI')
      expect(calls(), 'nothing was sent and nothing changed').toEqual([])
      await press(document.querySelector('.js8-send'))
      expect(api.js8Send).toHaveBeenCalledWith(null, '1H WI')
      expect(calls()).toContain('js8Send')
    })
  }

  it('at the cursor, and what was typed stays, selected or not', async () => {
    await js8('1H WI')
    type(js8Box(), 'GM TNX 73', 6)
    await press(fill())
    expect(js8Box().value).toBe('GM TNX 1H WI 73')
    // Words that are marked are not replaced: the exchange goes in behind them.
    type(js8Box(), 'GM TNX', 0, 6)
    await press(fill())
    expect(js8Box().value).toBe('GM TNX 1H WI')
    expect(calls()).toEqual([])
  })

  it('the call and the command picked stay as they were', async () => {
    await js8('1H WI')
    const to = document.querySelector<HTMLInputElement>('.js8-to')!
    const cmd = document.querySelector<HTMLSelectElement>('.js8-cmd-select')!
    type(to, 'K4JKL')
    fireEvent.change(cmd, { target: { value: '24' } })
    await press(fill())
    expect([to.value, cmd.value, js8Box().value]).toEqual(['K4JKL', '24', '1H WI'])
    expect(calls()).toEqual([])
  })

  it('off while the box’s own message goes out: what is put in the box then goes on the air', async () => {
    vi.mocked(api.js8TypeaheadState).mockResolvedValue({ sent: '', unsent: 'HELLO ALL', locked: false })
    await js8('1H WI')
    type(js8Box(), 'HELLO ALL')
    await press(document.querySelector('.js8-send'))
    expect(js8Box().value).toBe('HELLO ALL')
    clearCalls()
    expect(fill()!.disabled).toBe(true)
    await press(fill())
    expect(js8Box().value).toBe('HELLO ALL')
    expect(calls()).toEqual([])
    vi.mocked(api.js8TypeaheadState).mockResolvedValue(null)
  })

  it('with no exchange the button is not there, and the rest of the screen is what it was', async () => {
    const a = await js8()
    expect(fill()).toBeNull()
    const without = a.container.innerHTML
    a.unmount()
    const b = await js8('1H WI')
    fill()!.remove()
    expect(b.container.innerHTML.replace(/radix-[^"]*/g, '')).toBe(without.replace(/radix-[^"]*/g, ''))
  })
})

describe('Tempo: the exchange goes into the message box', () => {
  for (const [who, peer, sent] of [['a station', 'K6PQR', 'onSend'], ['the open band', '*', 'onBroadcast']] as const) {
    it(`to ${who}: at the cursor, sending nothing; Send then sends it (control)`, async () => {
      await tempo('1H WI', peer)
      type(tempoBox(), 'GM 73', 2)
      await press(fill())
      expect(tempoBox().value).toBe('GM 1H WI 73')
      expect([...calls(), ...tempoActs()], 'nothing was sent and nothing changed').toEqual([])
      await press(document.querySelector('.send-btn'))
      expect(tempoActs()).toEqual([sent])
      expect(acts[sent]).toHaveBeenCalledWith('GM 1H WI 73')
    })
  }

  it('off with no conversation picked, and where the message has no room left: nothing typed is cut', async () => {
    const r = await tempo('1H WI', null)
    expect(fill()!.disabled).toBe(true)
    r.unmount()
    await tempo('1H WI', 'K6PQR')
    const full = Array.from({ length: MAX_FRAMES }, () => 'ABCDEFGHIJ').join(' ')
    expect(frameCount(full)).toBe(MAX_FRAMES)
    type(tempoBox(), full, 10)
    expect(tempoBox().value).toBe(full)
    expect(fill()!.disabled).toBe(true)
    await press(fill())
    expect(tempoBox().value).toBe(full)
  })

  it('with no exchange the button is not there, and the rest of the screen is what it was', async () => {
    const a = await tempo(undefined, 'K6PQR')
    expect(fill()).toBeNull()
    const without = a.container.innerHTML
    a.unmount()
    const b = await tempo('1H WI', 'K6PQR')
    fill()!.remove()
    expect(b.container.innerHTML.replace(/radix-[^"]*/g, '')).toBe(without.replace(/radix-[^"]*/g, ''))
  })
})

describe('SSTV: the exchange goes on the picture as a text', () => {
  it('beside the texts already there, sending nothing; Send is still to be pressed', async () => {
    await sstv('1H WI')
    await press(screen.getByRole('button', { name: '73' }))
    expect(pictureTexts()).toEqual(['73 DE KD9TAW'])
    await press(fill())
    expect(pictureTexts()).toEqual(['73 DE KD9TAW', '1H WI'])
    expect(calls(), 'nothing was sent and nothing changed').toEqual([])
    // Control: the same spies see a Send.
    await press(screen.getByRole('button', { name: 'Send' }))
    expect(calls()).toContain('sstvSend')
  })

  it('with no exchange the button is not there', async () => {
    await sstv()
    expect(document.querySelector('.sstv-ov-presets')).not.toBeNull()
    expect(fill()).toBeNull()
  })

  it('stands clear of the callsign plate and of the other ready texts, on every size of picture', () => {
    for (const [w, h] of [[320, 256], [320, 240], [640, 496], [800, 616], [512, 400]]) {
      const plate = plateFor(w, h, 'KD9TAW')!
      const rects = [plate, ...[presetCq('KD9TAW'), presetReply('W1AW', 'KD9TAW'), preset73('KD9TAW')].map((o) => overlayRect(o, w, h, () => 0))]
      for (const exchange of ['1H WI', '3A WI', '599 MCHE', 'EN52']) {
        const r = overlayRect(presetExchange(exchange), w, h, () => 0)
        expect(r.x >= 0 && r.x + r.w <= w && r.y + r.h <= h, `${exchange} inside ${w}x${h}`).toBe(true)
        for (const o of rects) expect(r.y >= o.y + o.h || o.y >= r.y + r.h, `${exchange} at ${w}x${h}: ${JSON.stringify([r, o])}`).toBe(true)
      }
    }
  })
})

it('the fixtures are idle: neither screen is sending', () => {
  expect([js8State.sending, sstvState.sending]).toEqual([false, false])
})
