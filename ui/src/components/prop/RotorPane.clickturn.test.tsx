// @vitest-environment jsdom
//
// CLICK-TO-TURN: a click on the rose turns the antenna to the bearing the click points at. The rotor
// moves hardware, so this file pins the exact bearing a click sends at every compass point and at the
// rose's edges (north up, clockwise, measured from the centre of the face's own drawing, rounded to a
// whole degree, 360 wrapped to 0), whatever face the pane draws. A click beside the face (its caption,
// its readings) turns nothing.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { RotorPane } from './RotorPane'
import type { RotatorState } from '../../types'

const G5500: RotatorState = { azDeg: 123, reading: 'position', elDeg: 45, elRange: [0, 180] }

const api = vi.hoisted(() => ({
  readRotator: vi.fn((): Promise<number | null> => Promise.resolve(123)),
  readRotatorState: vi.fn((): Promise<RotatorState | null> => Promise.resolve(null)),
  getMoonStatus: vi.fn(async () => null),
  startMoonTrack: vi.fn(async () => ({ state: 'following', elevation: true, azDeg: null, elDeg: null })),
  pointRotator: vi.fn((..._args: number[]) => Promise.resolve()),
  pointRotatorElevation: vi.fn((..._args: number[]) => Promise.resolve()),
  stopRotator: vi.fn(() => Promise.resolve()),
  getDeclination: vi.fn((): Promise<number | null> => Promise.resolve(null)),
  getSettings: vi.fn(() => Promise.resolve({ rotatorModel: 603, rotatorHost: '' } as never)),
  getSatTrackStatus: vi.fn(() => Promise.resolve(null)),
  stopSatTrack: vi.fn(() => Promise.resolve()),
}))
vi.mock('../../api', () => api)
vi.mock('../../toast', () => ({ pushToast: vi.fn() }))

beforeEach(() => {
  vi.clearAllMocks()
  api.readRotatorState.mockImplementation(() => Promise.resolve(G5500))
  api.pointRotator.mockImplementation(() => Promise.resolve())
  api.stopSatTrack.mockImplementation(() => Promise.resolve())
  api.getSatTrackStatus.mockImplementation(() => Promise.resolve(null))
  api.getSettings.mockImplementation(() => Promise.resolve({ rotatorModel: 603, rotatorHost: '' } as never))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** The face's drawing laid out at a known box: 200 px square, its corner at (10, 20). */
const BOX = { left: 10, top: 20, width: 200, height: 200 }
const CX = BOX.left + BOX.width / 2
const CY = BOX.top + BOX.height / 2

/** The rose's drawing: the svg the pane draws its face in, whichever face that is. */
const face = () =>
  document.querySelector<SVGSVGElement>('svg.rotor-rose') ?? document.querySelector<SVGSVGElement>('.rotor-rose svg')

async function shownAt() {
  render(<RotorPane />)
  await waitFor(() => expect(screen.queryByText('123°T')).not.toBeNull())
  const svg = face()!
  expect(svg, 'the rose draws a face').not.toBeNull()
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
    ...BOX,
    x: BOX.left,
    y: BOX.top,
    right: BOX.left + BOX.width,
    bottom: BOX.top + BOX.height,
    toJSON: () => ({}),
  } as DOMRect)
  return svg
}

/** Click at (x, y) on `el` and return the bearing the rotator was sent, or null for none. */
async function clickSends(el: Element, x: number, y: number): Promise<number | null> {
  api.pointRotator.mockClear()
  api.stopSatTrack.mockClear()
  fireEvent.click(el, { clientX: x, clientY: y })
  // slew halts any track first, then points: both promises have settled after two turns.
  await new Promise((r) => setTimeout(r, 0))
  await new Promise((r) => setTimeout(r, 0))
  const calls = api.pointRotator.mock.calls
  expect(calls.length, 'at most one command per click').toBeLessThanOrEqual(1)
  return calls.length ? (calls[0][0] as number) : null
}

/** The point at `deg` and radius `r` from the face's centre (north up, clockwise). */
const at = (deg: number, r: number): [number, number] => {
  const a = (deg * Math.PI) / 180
  return [CX + r * Math.sin(a), CY - r * Math.cos(a)]
}

describe('click-to-turn: the bearing a click on the rose sends', () => {
  it('every compass point, near the hub and near the rim, sends that bearing', async () => {
    const svg = await shownAt()
    for (const deg of [0, 45, 90, 135, 180, 225, 270, 315])
      for (const r of [20, 60, 95]) {
        const [x, y] = at(deg, r)
        expect(await clickSends(svg, x, y), `${deg}° at r=${r}`).toBe(deg)
      }
  })

  it('the rose’s edges and corners send the bearing they point at', async () => {
    const svg = await shownAt()
    const { left: l, top: t, width: w, height: h } = BOX
    const cases: [string, number, number, number][] = [
      ['top edge, centre', CX, t, 0],
      ['right edge, centre', l + w, CY, 90],
      ['bottom edge, centre', CX, t + h, 180],
      ['left edge, centre', l, CY, 270],
      ['top-right corner', l + w, t, 45],
      ['bottom-right corner', l + w, t + h, 135],
      ['bottom-left corner', l, t + h, 225],
      ['top-left corner', l, t, 315],
    ]
    for (const [where, x, y, deg] of cases) expect(await clickSends(svg, x, y), where).toBe(deg)
  })

  it('rounds to a whole degree, and just west of north wraps to 0', async () => {
    const svg = await shownAt()
    const cases: [number, number][] = [
      [359.6, 0],
      [0.4, 0],
      [359.4, 359],
      [180.6, 181],
      [12.3, 12],
    ]
    for (const [deg, sent] of cases) {
      const [x, y] = at(deg, 90)
      expect(await clickSends(svg, x, y), `${deg}°`).toBe(sent)
    }
  })

  it('a click on something drawn on the face turns the antenna as the face does', async () => {
    const svg = await shownAt()
    // Whatever the face draws (the needle, a tick, the ring), the bearing is the click's.
    const drawn = [...svg.querySelectorAll('line, circle, path, text')]
    expect(drawn.length).toBeGreaterThan(4)
    const [x, y] = at(270, 50)
    for (const el of drawn.slice(0, 6)) expect(await clickSends(el, x, y)).toBe(270)
  })

  it('each click is one command: the station ends a satellite track as part of it', async () => {
    const svg = await shownAt()
    const [x, y] = at(90, 50)
    expect(await clickSends(svg, x, y)).toBe(90)
    // A stop sent first, and waited for, would make the point younger than a STOP pressed meanwhile.
    expect(api.stopSatTrack).not.toHaveBeenCalled()
    expect(api.pointRotator).toHaveBeenCalledTimes(1)
  })
})

describe('where a click sent the antenna is drawn on the face', () => {
  it('the dashed commanded needle stands at the bearing sent, and goes when the antenna reads within 2° of it', async () => {
    const svg = await shownAt()
    expect(document.querySelector('.rw-compass-commanded'), 'nothing commanded yet').toBeNull()
    const [x, y] = at(200, 60)
    expect(await clickSends(svg, x, y)).toBe(200)
    await waitFor(() => expect(document.querySelector('.rw-compass-commanded')?.getAttribute('data-deg')).toBe('200'))
    // The same as the "→ 200°" line beside the rose.
    expect(screen.queryByText('→ 200°')).not.toBeNull()
    api.readRotatorState.mockImplementation(() => Promise.resolve({ ...G5500, azDeg: 198.5 }))
    await waitFor(() => expect(document.querySelector('.rw-compass-commanded')).toBeNull(), { timeout: 6_000 })
    expect(screen.queryByText('→ 200°')).toBeNull()
  }, 15_000)
})

describe('a click off the face turns nothing', () => {
  it('the caption and the readings beside the face send nothing', async () => {
    await shownAt()
    const rose = document.querySelector('.rotor-rose')!
    const beside = [...rose.querySelectorAll(':scope > *:not(svg) , :scope > * > *:not(svg)')].filter(
      (el) => !el.closest('svg'),
    )
    expect(beside.length, 'the face has a caption or readings beside its drawing').toBeGreaterThan(0)
    for (const el of beside) expect(await clickSends(el, CX, BOX.top + 5), el.className).toBeNull()
  })

  it('the bearing readout, the entry and the hint beside the rose send nothing', async () => {
    await shownAt()
    for (const sel of ['.rotor-az', '.rotor-hint', '.rotor-side'])
      expect(await clickSends(document.querySelector(sel)!, CX, CY), sel).toBeNull()
  })
})
