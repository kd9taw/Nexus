// @vitest-environment jsdom
// BAND ACTIVITY ON A VFO'S BAND DISPLAY (Phone and CW): the band's spotted stations as markers on the band-plan
// bar under a dial's digits, in place of the Band activity pane.
//
// What is held here: a marker stands at its station's frequency in that station's need colour; a click is the
// pane's own handler with the same spot (a program's spot only tunes); the lane is one Tab stop the arrows walk;
// stations too close to tell apart are one marker with their count, which lists them and works the one picked;
// VFO B's display is the band the rig transmits on in split; CW's display is the CW segment while the dial is
// in it; and with the ⊞ Panels tick off the bar stands alone.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'
import { render, fireEvent, cleanup, screen, waitFor, within } from '@testing-library/react'
import type { NeedTag, RadioStatus, SpotRow } from '../types'

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  getPrivilegeSpans: vi.fn().mockResolvedValue(null),
  resolveEntity: vi.fn().mockResolvedValue(null),
}))
import { VfoBandActivity, groupMarkers, MARKER_GAP_PX } from './VfoBandActivity'
import { saveWatchlist } from '../watchlist'
import { EN } from '../i18n/en'

// The lane is 700 px wide here: 20 m (350 kHz) at 2 px a kHz, so a marker's width is 9 kHz.
const LANE_PX = 700
const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => LANE_PX })
afterAll(() => {
  if (width) Object.defineProperty(HTMLElement.prototype, 'clientWidth', width)
})

const spot = (over: Partial<SpotRow>): SpotRow =>
  ({ call: 'K1ABC', entity: '', zone: 0, band: '20m', mode: 'Phone', freqMhz: 14.2, spotter: 'W9XYZ', corroborators: [], ageSecs: 30, comment: '', licensed: true, ...over }) as SpotRow
const radio = (over: Partial<RadioStatus> = {}) => ({ band: '20m', dialMhz: 14.25, sideband: 'USB', txAllowed: true, operatingMode: 'phone', splitTxMhz: null, ...over }) as RadioStatus

const onWorkSpot = vi.fn()
const onTciSpot = vi.fn()
const base = { markers: true, onWorkSpot, onTciSpot }
const marks = (root: HTMLElement) => [...root.querySelectorAll<HTMLButtonElement>('.vfo-act-mark')]
const markFor = (root: HTMLElement, call: string) => marks(root).find((b) => b.querySelector('.vfo-act-call')?.textContent?.startsWith(call))!
const left = (el: HTMLElement) => parseFloat(el.style.left)

beforeEach(() => {
  cleanup()
  onWorkSpot.mockClear()
  onTciSpot.mockClear()
})

describe('where a marker stands and what colour it is', () => {
  it('each station is at its own frequency along the bar, in its need colour; a station nothing colours has none', () => {
    const needByCall = new Map<string, NeedTag>([['VP8LP', 'NewEntity'], ['DL5QQ', 'NewBand'], ['G4AAA', 'Confirm']])
    const spots = [spot({ call: 'VP8LP', freqMhz: 14.14 }), spot({ call: 'DL5QQ', freqMhz: 14.21 }), spot({ call: 'G4AAA', freqMhz: 14.28 }), spot({ call: 'N4ZZZ', freqMhz: 14.315 })]
    const { container } = render(<VfoBandActivity {...base} radio={radio()} spots={spots} needByCall={needByCall} />)
    expect(marks(container)).toHaveLength(4)
    expect(left(markFor(container, 'VP8LP'))).toBeCloseTo(40, 3)
    expect(left(markFor(container, 'DL5QQ'))).toBeCloseTo(60, 3)
    expect(left(markFor(container, 'G4AAA'))).toBeCloseTo(80, 3)
    expect(left(markFor(container, 'N4ZZZ'))).toBeCloseTo(90, 3)
    expect(markFor(container, 'VP8LP').className).toContain('need-entity')
    expect(markFor(container, 'DL5QQ').className).toContain('need-band')
    expect(markFor(container, 'G4AAA').className).toContain('need-confirm')
    expect(markFor(container, 'N4ZZZ').className).not.toMatch(/need-/)
  })

  it('#634 a watched station’s marker wears its watch entry’s colour; an entry with none keeps the lime', () => {
    saveWatchlist([{ id: 'w-pink', kind: 'call', value: 'W6E', color: 'pink' }, { id: 'w-plain', kind: 'call', value: 'K1ABC' }])
    const needByCall = new Map<string, NeedTag>([['W6E', 'Wanted'], ['K1ABC', 'Wanted']])
    const { container } = render(<VfoBandActivity {...base} radio={radio()} spots={[spot({ call: 'W6E', freqMhz: 14.14 }), spot({ call: 'K1ABC', freqMhz: 14.28 })]} needByCall={needByCall} />)
    expect(markFor(container, 'W6E').className).toContain('need-watch')
    expect(markFor(container, 'W6E').style.getPropertyValue('--need-watch')).toBe('var(--watch-pink)')
    expect(markFor(container, 'K1ABC').className).toContain('need-watch')
    expect(markFor(container, 'K1ABC').style.getPropertyValue('--need-watch')).toBe('')
    saveWatchlist([])
  })

  it('the dial’s caret names a memory channel where that is what locks transmit, and the licence where it is', () => {
    const title = (over: Partial<RadioStatus>) => {
      const { container } = render(<VfoBandActivity {...base} radio={radio({ txAllowed: false, ...over })} spots={[]} />)
      const said = container.querySelector('.rw-plan-caret')?.getAttribute('title')
      cleanup()
      return said
    }
    expect(title({ txLockedOnMemory: true })).toBe(`You: 14.250 MHz\n${EN['txLock.onMemory']}`)
    expect(title({})).toBe('You: 14.250 MHz — transmit blocked (outside your privileges)')
  })

  it('only this band’s stations of this screen’s mode are drawn; the bar keeps its three named segments and the dial’s caret', () => {
    const spots = [spot({ call: 'K1ABC' }), spot({ call: 'W1CW', mode: 'CW', freqMhz: 14.03 }), spot({ call: 'K4FORTY', band: '40m', freqMhz: 7.2 })]
    const { container } = render(<VfoBandActivity {...base} radio={radio()} spots={spots} />)
    expect(marks(container).map((m) => m.getAttribute('aria-label'))).toEqual(['K1ABC'])
    expect([...container.querySelectorAll('.rw-plan-seg')].map((s) => s.getAttribute('data-kind'))).toEqual(['cw', 'data', 'phone'])
    expect(left(container.querySelector<HTMLElement>('.rw-plan-caret')!)).toBeCloseTo(((14.25 - 14) / 0.35) * 100, 3)
  })

  it('with the ⊞ Panels tick off there is the bar and no marker, no key and no count', () => {
    const { container } = render(<VfoBandActivity {...base} markers={false} radio={radio()} spots={[spot({})]} />)
    expect(marks(container)).toHaveLength(0)
    expect(container.querySelector('.vfo-act-lane')).toBeNull()
    expect(container.querySelector('.rw-plan-segs')).not.toBeNull()
    expect(container.querySelector('.bandstrip-legend-toggle')).toBeNull()
  })
})

describe('a marker does what the pane’s flag did', () => {
  it('a click works that station through the pane’s own handler; a program’s spot only tunes', () => {
    const cluster = spot({ call: 'W1AW', freqMhz: 14.29 })
    const program = spot({ call: 'K7TCI', freqMhz: 14.16, tci: 2 })
    const { container } = render(<VfoBandActivity {...base} radio={radio()} spots={[cluster]} tciSpots={[program]} />)
    fireEvent.click(markFor(container, 'W1AW'))
    expect(onWorkSpot).toHaveBeenCalledTimes(1)
    expect(onWorkSpot.mock.calls[0][0]).toBe(cluster)
    expect(onTciSpot).not.toHaveBeenCalled()
    fireEvent.click(markFor(container, 'K7TCI'))
    expect(onTciSpot).toHaveBeenCalledTimes(1)
    expect(onTciSpot.mock.calls[0][0]).toBe(program)
    expect(onWorkSpot, 'never the Work for a program’s spot').toHaveBeenCalledTimes(1)
    expect(markFor(container, 'K7TCI').className).toContain('from-tci')
    expect(markFor(container, 'K7TCI').querySelector('.type-tci')?.textContent, 'its source beside the call').toBe('TCI 2')
    expect(markFor(container, 'K7TCI').title).toMatch(/click to tune/)
  })

  it('the pointer or the keyboard on a marker spells the station out under the bar, and its tooltip is the strip’s', () => {
    const { container } = render(<VfoBandActivity {...base} radio={radio()} spots={[spot({ call: 'VP8LP', freqMhz: 14.153, comment: 'up 5' })]} needByCall={new Map([['VP8LP', 'NewEntity' as NeedTag]])} />)
    const read = container.querySelector('.vfo-act-read')!
    expect(read.textContent).toMatch(/1 SSB spot/)
    fireEvent.mouseEnter(markFor(container, 'VP8LP'))
    expect(read.textContent).toContain('VP8LP')
    expect(read.textContent).toContain('14.153 MHz')
    expect(read.textContent).toContain('up 5')
    fireEvent.mouseLeave(markFor(container, 'VP8LP'))
    expect(read.textContent).toMatch(/1 SSB spot/)
    fireEvent.focus(markFor(container, 'VP8LP'))
    expect(read.textContent).toContain('de W9XYZ')
    expect(markFor(container, 'VP8LP').title).toMatch(/click to work/)
  })

  it('the lane is one Tab stop; Left, Right, Home and End walk the markers in frequency order, and each is a button (Enter is its click)', () => {
    const spots = [spot({ call: 'C3', freqMhz: 14.3 }), spot({ call: 'A1', freqMhz: 14.15 }), spot({ call: 'B2', freqMhz: 14.22 })]
    const { container } = render(<VfoBandActivity {...base} radio={radio()} spots={spots} />)
    const all = marks(container)
    expect(all.map((m) => m.getAttribute('aria-label'))).toEqual(['A1', 'B2', 'C3'])
    expect(all.map((m) => m.tabIndex)).toEqual([0, -1, -1])
    for (const m of all) expect(m.tagName === 'BUTTON' && m.type === 'button').toBe(true)
    all[0].focus()
    const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k })
    key('ArrowRight')
    expect(document.activeElement).toBe(all[1])
    expect(marks(container).map((m) => m.tabIndex), 'the Tab stop follows the keyboard').toEqual([-1, 0, -1])
    key('End')
    expect(document.activeElement).toBe(all[2])
    key('ArrowRight')
    expect(document.activeElement, 'it stops at the band’s edge').toBe(all[2])
    key('Home')
    expect(document.activeElement).toBe(all[0])
    key('ArrowLeft')
    expect(document.activeElement).toBe(all[0])
  })
})

describe('stations too close to tell apart', () => {
  it('groupMarkers: stations within a marker’s width are one marker; two markers are never nearer than that width', () => {
    const at = [0.1, 0.105, 0.11, 0.2, 0.5, 0.501, 0.53]
    const g = groupMarkers(at, (x) => x, LANE_PX)
    expect(g.map((m) => m.members)).toEqual([[0.1, 0.105, 0.11], [0.2], [0.5, 0.501], [0.53]])
    expect(g[1].at, 'one station stands at its own frequency').toBe(0.2)
    for (let i = 1; i < g.length; i++) expect((g[i].at - g[i - 1].at) * LANE_PX).toBeGreaterThanOrEqual(MARKER_GAP_PX / 2)
    // However busy the band, the lane holds no more markers than fit side by side.
    const busy = groupMarkers(Array.from({ length: 600 }, (_, i) => i / 600), (x) => x, LANE_PX)
    expect(busy.length).toBeLessThanOrEqual(Math.ceil(LANE_PX / MARKER_GAP_PX))
    expect(busy.reduce((n, m) => n + m.members.length, 0)).toBe(600)
  })

  it('they stand as one marker with their count, in the most wanted one’s colour; it lists them and works the one picked', async () => {
    const a = spot({ call: 'ZL2AA', freqMhz: 14.2 })
    const b = spot({ call: 'W7POT', freqMhz: 14.2015 })
    const c = spot({ call: 'EA8DX', freqMhz: 14.203 })
    const needByCall = new Map<string, NeedTag>([['W7POT', 'NewBand'], ['EA8DX', 'NewEntity']])
    const { container } = render(<VfoBandActivity {...base} radio={radio()} spots={[a, b, c, spot({ call: 'FAR', freqMhz: 14.3 })]} needByCall={needByCall} />)
    expect(marks(container)).toHaveLength(2)
    const cluster = container.querySelector<HTMLButtonElement>('.vfo-act-mark.is-cluster')!
    expect(cluster.textContent).toBe('3')
    expect(cluster.className).toContain('need-entity')
    expect(cluster.getAttribute('aria-label')).toBe('3 · ZL2AA · W7POT · EA8DX')
    cluster.focus()
    fireEvent.keyDown(cluster, { key: 'Enter' })
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((i) => i.querySelector('.ui-menu-label')?.textContent)).toEqual(['EA8DX', 'W7POT', 'ZL2AA'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: /W7POT/ }))
    expect(onWorkSpot).toHaveBeenCalledTimes(1)
    expect(onWorkSpot.mock.calls[0][0]).toBe(b)
  })
})

describe('VFO B and CW', () => {
  it('VFO B’s display is the band the rig transmits on in split, with that band’s stations; with no split it is the dial’s', () => {
    const spots = [spot({ call: 'ON20', freqMhz: 14.2 }), spot({ call: 'ON40', band: '40m', freqMhz: 7.18 })]
    const split = render(<VfoBandActivity {...base} sub radio={radio({ splitTxMhz: 7.15 })} spots={spots} />)
    expect(marks(split.container).map((m) => m.getAttribute('aria-label'))).toEqual(['ON40'])
    fireEvent.click(markFor(split.container, 'ON40'))
    expect(onWorkSpot.mock.calls[0][0]).toBe(spots[1])
    expect(split.container.querySelector('.bandstrip-popout, .bandstrip-legend-toggle'), 'VFO A carries the key and the band map').toBeNull()
    cleanup()
    const none = render(<VfoBandActivity {...base} sub radio={radio()} spots={spots} />)
    expect(marks(none.container).map((m) => m.getAttribute('aria-label'))).toEqual(['ON20'])
  })

  it('CW: while the dial is in the CW segment the display is that segment; tuned above it, the whole band', () => {
    const spots = [spot({ call: 'K3LR', mode: 'CW', freqMhz: 14.035 }), spot({ call: 'SSB1', freqMhz: 14.2 })]
    const inCw = render(<VfoBandActivity {...base} spotMode="CW" radio={radio({ dialMhz: 14.03, operatingMode: 'cw' })} spots={spots} />)
    expect(marks(inCw.container).map((m) => m.getAttribute('aria-label'))).toEqual(['K3LR'])
    expect(left(markFor(inCw.container, 'K3LR'))).toBeCloseTo(50, 3)
    expect([...inCw.container.querySelectorAll('.rw-plan-seg')].map((s) => s.getAttribute('data-kind'))).toEqual(['cw'])
    expect(inCw.container.querySelector('.vfo-act-read')!.textContent).toMatch(/1 CW spot/)
    cleanup()
    const above = render(<VfoBandActivity {...base} spotMode="CW" radio={radio({ dialMhz: 14.2, operatingMode: 'cw' })} spots={spots} />)
    expect(left(markFor(above.container, 'K3LR'))).toBeCloseTo(10, 3)
    expect([...above.container.querySelectorAll('.rw-plan-seg')].map((s) => s.getAttribute('data-kind'))).toEqual(['cw', 'data', 'phone'])
  })
})

describe('every band, busy or empty, on the plan table or off it', () => {
  /** What the display is built of, top to bottom: the same on every band, so a band change never changes its height. */
  const parts = (root: HTMLElement) => [...root.querySelector('.vfo-act')!.children].map((c) => c.className.split(' ')[0])

  it('a band the plan table does not cover (6 m) still shows its stations, to scale across the band’s own edges', () => {
    const six = spot({ call: 'K6SIX', band: '6m', freqMhz: 51 })
    const { container } = render(<VfoBandActivity {...base} radio={radio({ band: '6m', dialMhz: 50.125 })} spots={[six, spot({ call: 'ON20' })]} />)
    expect(marks(container).map((m) => m.getAttribute('aria-label'))).toEqual(['K6SIX'])
    expect(left(markFor(container, 'K6SIX'))).toBeCloseTo(25, 3)
    expect(container.querySelector('.rw-plan-segs'), 'the bar is drawn, with no segment the table does not know').not.toBeNull()
    expect(container.querySelectorAll('.rw-plan-seg')).toHaveLength(0)
    expect(left(container.querySelector<HTMLElement>('.rw-plan-caret')!)).toBeCloseTo(((50.125 - 50) / 4) * 100, 3)
    fireEvent.click(markFor(container, 'K6SIX'))
    expect(onWorkSpot.mock.calls[0][0]).toBe(six)
  })

  it('the display is built of the same parts on a planned band, an unplanned one and off the ham bands (Stop TX never moves on a band change)', () => {
    const on20 = parts(render(<VfoBandActivity {...base} radio={radio()} spots={[spot({})]} />).container)
    cleanup()
    const on6 = parts(render(<VfoBandActivity {...base} radio={radio({ band: '6m', dialMhz: 50.125 })} spots={[]} />).container)
    cleanup()
    const off = render(<VfoBandActivity {...base} radio={radio({ band: '', dialMhz: 9.5 })} spots={[]} />)
    expect(on20).toEqual(['vfo-act-lane', 'rw-plan', 'vfo-act-foot'])
    expect(on6).toEqual(on20)
    expect(parts(off.container)).toEqual(on20)
    expect(off.container.querySelector('.vfo-act-read')!.textContent).toMatch(/off the band plan/)
    cleanup()
    // With the ⊞ Panels tick off it is the bar alone, on every band too.
    for (const r of [radio(), radio({ band: '6m', dialMhz: 50.125 }), radio({ band: '', dialMhz: 9.5 })]) {
      expect(parts(render(<VfoBandActivity {...base} markers={false} radio={r} spots={[]} />).container)).toEqual(['rw-plan'])
      cleanup()
    }
  })

  it('a quiet band says so and keeps its lane; a station on the band’s very edge stands at the bar’s end', () => {
    const quiet = render(<VfoBandActivity {...base} radio={radio()} spots={[]} />)
    expect(marks(quiet.container)).toHaveLength(0)
    expect(quiet.container.querySelector('.vfo-act-lane')).not.toBeNull()
    expect(quiet.container.querySelector('.vfo-act-read')!.textContent).toBe('no SSB spots on 20m yet')
    cleanup()
    const edge = render(<VfoBandActivity {...base} radio={radio()} spots={[spot({ call: 'LOW', freqMhz: 14 }), spot({ call: 'HIGH', freqMhz: 14.35 })]} />)
    expect(left(markFor(edge.container, 'LOW'))).toBe(0)
    expect(left(markFor(edge.container, 'HIGH'))).toBe(100)
  })

  it('CW, zoomed to the CW segment: a CW station above the segment is kept, at the display’s upper edge, and counted', () => {
    const spots = [spot({ call: 'K3LR', mode: 'CW', freqMhz: 14.035 }), spot({ call: 'UPHIGH', mode: 'CW', freqMhz: 14.09 })]
    const { container } = render(<VfoBandActivity {...base} spotMode="CW" radio={radio({ dialMhz: 14.03, operatingMode: 'cw' })} spots={spots} />)
    expect(marks(container).map((m) => m.getAttribute('aria-label'))).toEqual(['K3LR', 'UPHIGH'])
    expect(left(markFor(container, 'UPHIGH'))).toBe(100)
    expect(container.querySelector('.vfo-act-read')!.textContent).toMatch(/^2 CW spots/)
    fireEvent.click(markFor(container, 'UPHIGH'))
    expect(onWorkSpot.mock.calls[0][0]).toBe(spots[1])
  })

  it('the lane says the wheel tunes where it does', () => {
    const tunable = render(<VfoBandActivity {...base} tuneEnabled radio={radio()} spots={[]} />)
    expect(tunable.container.querySelector<HTMLElement>('.vfo-act-lane')!.title).toMatch(/scroll to tune/)
    cleanup()
    const fixed = render(<VfoBandActivity {...base} radio={radio()} spots={[]} />)
    expect(fixed.container.querySelector<HTMLElement>('.vfo-act-lane')!.title).not.toMatch(/scroll to tune/)
  })
})

describe('the list of a marker of several stations, and the colour key', () => {
  it('lists the needed stations first, most wanted on top, then the rest by frequency, each row in its need colour; the list is the capped, scrolling one', async () => {
    const calls = ['PLAIN1', 'BAND', 'PLAIN2', 'ENTITY', 'CONFIRM']
    const spots = calls.map((call, i) => spot({ call, freqMhz: 14.2 + i * 0.0005 }))
    const needByCall = new Map<string, NeedTag>([['BAND', 'NewBand'], ['ENTITY', 'NewEntity'], ['CONFIRM', 'Confirm']])
    const { container } = render(<VfoBandActivity {...base} radio={radio()} spots={spots} needByCall={needByCall} />)
    const cluster = container.querySelector<HTMLButtonElement>('.vfo-act-mark.is-cluster')!
    cluster.focus()
    fireEvent.keyDown(cluster, { key: 'Enter' })
    const menu = await screen.findByRole('menu')
    expect(menu.classList.contains('vfo-act-menu')).toBe(true)
    const rows = within(menu).getAllByRole('menuitem')
    expect(rows.map((i) => i.querySelector('.ui-menu-label')?.textContent)).toEqual(['ENTITY', 'BAND', 'CONFIRM', 'PLAIN1', 'PLAIN2'])
    expect(rows.map((i) => i.querySelector('.vfo-act-dot')?.className.replace('vfo-act-dot', '').trim())).toEqual(['is-need need-entity', 'is-need need-band', 'is-need need-confirm', '', ''])
    await waitFor(() => expect(document.activeElement?.querySelector('.ui-menu-label')?.textContent, 'the keyboard is on the first row').toBe('ENTITY'))
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    await waitFor(() => expect(document.activeElement?.querySelector('.ui-menu-label')?.textContent, 'the keyboard walks the list').toBe('PLAIN2'))
  })

  it('the colour key opens outside the dial’s panel (nothing there can clip it) and closes on Escape or a press elsewhere', () => {
    const { container } = render(<VfoBandActivity {...base} radio={radio()} spots={[spot({})]} />)
    const btn = container.querySelector<HTMLButtonElement>('.bandstrip-legend-toggle')!
    expect(document.querySelector('.spot-legend')).toBeNull()
    fireEvent.click(btn)
    const key = document.querySelector('.spot-legend')!
    expect(key).not.toBeNull()
    expect(container.contains(key), 'portaled out of the panel').toBe(false)
    expect(btn.getAttribute('aria-pressed')).toBe('true')
    fireEvent.keyDown(btn, { key: 'Escape' })
    expect(document.querySelector('.spot-legend')).toBeNull()
    fireEvent.click(btn)
    expect(document.querySelector('.spot-legend')).not.toBeNull()
    fireEvent.pointerDown(document.body)
    expect(document.querySelector('.spot-legend')).toBeNull()
    expect(btn.getAttribute('aria-pressed')).toBe('false')
  })

  it('the colour key stands whole beside Stop TX, never over it, like every menu', () => {
    // jsdom lays nothing out: the key's button, the key and a Stop TX under the button are given their boxes.
    const boxOf = (left: number, top: number, width: number, height: number) =>
      ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect
    const real = HTMLElement.prototype.getBoundingClientRect
    const stop = document.createElement('button')
    stop.setAttribute('data-stop-control', 'stop-tx')
    document.body.append(stop)
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this === stop) return boxOf(700, 300, 96, 32)
      if (this.classList.contains('bandstrip-legend-toggle')) return boxOf(760, 200, 28, 24)
      if (this.classList.contains('vfo-act-legend')) return boxOf(0, 0, 240, 180)
      return real.call(this)
    }
    try {
      const { container } = render(<VfoBandActivity {...base} radio={radio()} spots={[spot({})]} />)
      fireEvent.click(container.querySelector<HTMLButtonElement>('.bandstrip-legend-toggle')!)
      const key = document.querySelector<HTMLElement>('.vfo-act-legend')!
      const top = parseFloat(key.style.top)
      const right = window.innerWidth - parseFloat(key.style.right)
      const left = right - 240
      expect(key.style.visibility, 'placed, and shown').toBe('')
      const meets = left < 796 && right > 700 && top < 332 && top + 180 > 300
      expect(meets, `the key at ${left},${top} stands over Stop TX`).toBe(false)
      expect(key.style.maxHeight, 'whole: it has no scroll, so it is never capped').toBe('')
    } finally {
      HTMLElement.prototype.getBoundingClientRect = real
      stop.remove()
    }
  })
})
